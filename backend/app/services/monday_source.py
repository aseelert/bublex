"""
monday.com boards as a personal source (read-only)
==================================================

Reads the boards the user lists in the personal sources configuration through the monday.com GraphQL API
with the user's own API token. The token is read from a file (default ``~/.config/bublex/monday_token``,
mode 600) and is never stored in Bublex's settings or database. Only queries are sent; there is no code
path that sends a mutation.

Each board is mapped to one Bublex account, or per item through a column (e.g. an "Account" tags column).
The result is cached in ``database/personal_sources_monday.json`` so the account overview can show it
without calling monday.com.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from app import branding
from app.services.personal_sources import names_not_emails

API = "https://api.monday.com/v2"
API_VERSION = "2024-10"

ITEMS_QUERY = """query ($board: [ID!], $cursor: String) {
  boards(ids: $board) {
    name
    items_page(limit: 100, cursor: $cursor) {
      cursor
      items {
        id name updated_at
        group { title }
        column_values { type text column { title } }
        subitems { name column_values { type text column { title } } }
        updates(limit: 3) { text_body created_at creator { name } }
      }
    }
  }
}"""
NEXT_QUERY = """query ($cursor: String!) {
  next_items_page(limit: 100, cursor: $cursor) {
    cursor
    items {
      id name updated_at
      group { title }
      column_values { type text column { title } }
      subitems { name column_values { type text column { title } } }
      updates(limit: 3) { text_body created_at creator { name } }
    }
  }
}"""


MAX_TOKEN_BYTES = 2048


def read_token(path: Optional[str]) -> Optional[str]:
    """The API token from its file, or None. The file must be small, hold one line and (on POSIX) be readable by
    its owner only, so a wrong path cannot make Bublex send some other file to monday.com."""
    import os
    import stat

    p = Path(path or branding.config_path("monday_token")).expanduser()
    try:
        st = p.stat()
        if st.st_size > MAX_TOKEN_BYTES or (os.name == "posix" and st.st_mode & (stat.S_IRWXG | stat.S_IRWXO)):
            return None
        tok = p.read_text(encoding="utf-8").strip()
    except (OSError, UnicodeDecodeError):
        return None
    return tok if tok and "\n" not in tok else None


def make_client(token: str, timeout: float = 60.0) -> Callable[[str, Dict[str, Any]], Dict[str, Any]]:
    """A function that runs one GraphQL *query*. Anything that is not a query is refused before it is sent."""
    import httpx

    def run(query: str, variables: Dict[str, Any]) -> Dict[str, Any]:
        head = query.lstrip()
        if not (head.startswith("query") or head.startswith("{")):
            raise ValueError("only queries are sent to monday.com")
        with httpx.Client(timeout=timeout) as client:
            r = client.post(API, json={"query": query, "variables": variables},
                            headers={"Authorization": token, "Content-Type": "application/json", "API-Version": API_VERSION})
            r.raise_for_status()
            data = r.json()
        if data.get("errors"):
            raise RuntimeError("; ".join(str(e.get("message", e)) for e in data["errors"])[:300])
        return data["data"]
    return run


def _columns(values: List[Dict[str, Any]]) -> Dict[str, str]:
    out = {}
    for v in values or []:
        title, text = (v.get("column") or {}).get("title"), (v.get("text") or "").strip()
        if title and text and v.get("type") not in ("subtasks", "creation_log"):
            out[title] = text
    return out


def normalize_item(raw: Dict[str, Any], board: str) -> Dict[str, Any]:
    return {
        "id": str(raw["id"]),
        "board": board,
        "name": (raw.get("name") or "").strip(),
        "group": ((raw.get("group") or {}).get("title") or "").strip(),
        "updated_at": raw.get("updated_at"),
        "columns": _columns(raw.get("column_values")),
        "subitems": [{"name": s.get("name", ""), "columns": _columns(s.get("column_values"))} for s in raw.get("subitems") or []],
        "updates": [{"text": (u.get("text_body") or "").strip()[:600], "date": (u.get("created_at") or "")[:10],
                     "by": (u.get("creator") or {}).get("name")} for u in raw.get("updates") or [] if (u.get("text_body") or "").strip()],
    }


def fetch_board(run: Callable[[str, Dict[str, Any]], Dict[str, Any]], board_id: str, max_items: int = 2000) -> Dict[str, Any]:
    data = run(ITEMS_QUERY, {"board": [str(board_id)]})
    boards = data.get("boards") or []
    if not boards:
        raise RuntimeError(f"board {board_id} not found or not visible to this token")
    name, page = boards[0]["name"], boards[0]["items_page"]
    items = [normalize_item(i, name) for i in page.get("items") or []]
    cursor = page.get("cursor")
    while cursor and len(items) < max_items:
        page = run(NEXT_QUERY, {"cursor": cursor})["next_items_page"]
        items += [normalize_item(i, name) for i in page.get("items") or []]
        cursor = page.get("cursor")
    return {"id": str(board_id), "name": name, "items": items}


class Columns:
    """Which board columns mean what. Boards differ, so every part can be changed in the configuration under
    ``monday.columns`` (any key left out keeps its default):

        "columns": {"status": ["Status"], "due": ["Due date"], "owner": ["Owner"], "done": ["done", "closed"],
                    "labels": {"Owner": "Team owner", "Contact": "Customer contact"}}

    ``labels`` renames columns in the synced note, so colleagues and customer contacts cannot be mixed up. In the
    default labels, "{team}" is your team from the settings (``ask.team``, default your company)."""

    DEFAULTS: Dict[str, Any] = {
        "status": ["Status", "Working Status", "Tech Status", "OppStatus"],
        "due": ["Due date", "Next Review/Due Date", "Due Date", "Date"],
        "owner": ["Owner", "SE"],
        "done": ["done", "erledigt", "closed", "abgeschlossen", "won", "lost", "completed", "cancelled", "canceled", "storniert",
                 "dead", "dropped", "obsolete", "not needed", "on hold - dead"],
        "labels": {"Owner": "{team} owner", "People": "{team} people", "Involved": "{team} involved", "SE": "{team} SE",
                   "PM Assigned": "{team} PM", "Ansprechpartner": "Customer contact (Ansprechpartner)",
                   "with partner": "Customer contact (with partner)"},
    }

    def __init__(self, overrides: Optional[Dict[str, Any]] = None, team: Optional[str] = None):
        team = (team or "").strip()
        if not team or team == "your company":
            team = "Team"  # the placeholder default reads badly in a column label
        defaults = dict(self.DEFAULTS, labels={k: v.replace("{team}", team) for k, v in self.DEFAULTS["labels"].items()})
        merged = {**defaults, **{k: v for k, v in (overrides or {}).items() if k in self.DEFAULTS and v}}
        self.status: List[str] = list(merged["status"])
        self.due: List[str] = list(merged["due"])
        self.owner: List[str] = list(merged["owner"])
        self.done = {str(x).strip().lower() for x in merged["done"]}
        self.labels: Dict[str, str] = dict(merged["labels"])
        self.team = team


DEFAULT_COLUMNS = Columns()
DONE = DEFAULT_COLUMNS.done


def item_status(item: Dict[str, Any], cols: Columns = DEFAULT_COLUMNS) -> str:
    values = item["columns"]
    return next((values[k] for k in cols.status if values.get(k)), "")


def item_due(item: Dict[str, Any], cols: Columns = DEFAULT_COLUMNS) -> Optional[str]:
    values = item["columns"]
    for k in cols.due:
        v = (values.get(k) or "")[:10]
        if len(v) == 10 and v[4] == "-":
            return v
    return None


def is_open(item: Dict[str, Any], cols: Columns = DEFAULT_COLUMNS) -> bool:
    return item_status(item, cols).strip().lower() not in cols.done


def owners(item: Dict[str, Any], cols: Columns = DEFAULT_COLUMNS) -> List[str]:
    values = item["columns"]
    return [names_not_emails(n.strip()) for k in cols.owner for n in (values.get(k) or "").split(",") if n.strip()]


def item_markdown(item: Dict[str, Any], cols: Columns = DEFAULT_COLUMNS) -> str:
    """The item as a note. Team members and customer contacts are labelled so nobody mistakes a colleague for a customer."""
    board = f"**{item['board']}** ({cols.team} team board)"
    lines = [f"{board} · {item['group']}" if item["group"] else board, ""]
    for k, v in item["columns"].items():
        if k != "Name":
            lines.append(f"- **{cols.labels.get(k) or k}:** {v}")
    if item["subitems"]:
        lines += ["", "**Subitems:**"]
        for s in item["subitems"]:
            extra = ", ".join(f"{k}: {v}" for k, v in s["columns"].items() if k in ("Status", "Owner", "Due date", "Date"))
            lines.append(f"- {s['name']}" + (f" ({extra})" if extra else ""))
    if item["updates"]:
        lines += ["", "**Latest updates:**"]
        lines += [f"- {u['date']} {u['by'] or ''}: {u['text']}" for u in item["updates"]]
    return names_not_emails("\n".join(lines)).strip()  # people columns and updates often hold email addresses


class MondayCache:
    def __init__(self, path: Path):
        self.path = path

    def load(self) -> Dict[str, Any]:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"fetched_at": None, "boards": [], "errors": []}

    def save(self, boards: List[Dict[str, Any]], errors: List[Dict[str, str]]) -> Dict[str, Any]:
        data = {"fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "boards": boards, "errors": errors}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return data


def summarize_for_account(cache: Dict[str, Any], account_name: str, board_accounts: Dict[str, str], limit: int = 8,
                          cols: Columns = DEFAULT_COLUMNS) -> List[Dict[str, Any]]:
    """The monday.com groups of the account's boards: items, open items, owners. For the account overview."""
    out = []
    today = date.today().isoformat()
    for b in cache.get("boards") or []:
        items = [i for i in b["items"] if (i.get("account") or board_accounts.get(b["id"])) == account_name]
        groups: Dict[str, List[Dict[str, Any]]] = {}
        for i in items:
            groups.setdefault(i["group"] or "—", []).append(i)
        for g, rows in groups.items():
            open_rows = [r for r in rows if is_open(r, cols)]
            out.append({"board": b["name"], "group": g, "items": len(rows), "open": len(open_rows),
                        "owners": sorted({o for r in rows for o in owners(r, cols)})[:4],
                        "next": sorted(({"name": r["name"], "due": item_due(r, cols)} for r in open_rows
                                        if item_due(r, cols) and item_due(r, cols) >= today),  # past dates are not next
                                       key=lambda x: x["due"])[:2]})
    return sorted(out, key=lambda r: (-r["open"], -r["items"]))[:limit]
