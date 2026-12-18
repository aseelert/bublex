"""
Personal sources: sync into Bublex
====================================

Writes what the readers in ``personal_sources.py`` find into Bublex, through the same handlers the
MCP tools use (so tags, the search index, validation and positions behave exactly as for any other
note or activity). Nothing is ever written back to the source files.

Rules:

* **Accounts are never created.** A wiki or ledger account is matched to an existing Bublex account
  (``account_map`` in the configuration first, then by name). Unmatched ones are reported as skipped.
* **Idempotent.** Every synced note and activity ends with one line ``Source: <kind> · <key>``; a
  second run finds it by that exact last line and updates the note text instead of adding a copy.
  Activities are never changed after creation (the user owns their status), except Bob tasks, whose
  status follows Bob.
* **The user's changes win.** A small state file remembers a fingerprint of the text the sync wrote. A
  note whose text differs from it was edited by the user and is left alone; a note or activity the sync
  created and the user deleted is not created again.
* **One sync at a time.** Every writing sync holds ``SYNC_LOCK``; a second one gets ``SyncBusy``.
* **One bad item does not stop the run.** Errors are collected per item in ``report["errors"]``.
* **Dry run** (``dry_run=True``) counts what would happen and writes nothing.

What goes in:

* wiki: customers (people pages of a matched account; play people on the account the play names),
  one note per account page ("Wiki · <title>", tag ``wiki``), the numbered next actions, and the
  "Action: ..." groups of the plays as activities;
* PreSales Loop: every ledger entry as a dated note on its account (tag ``presales-ledger``), to-dos
  and planned items as activities, and the goals / signals / lessons / metrics pages as notes on the
  default account (tag ``presales-loop``);
* Bob: one activity per open task ("Bob: <title>") on the default account.
"""
from __future__ import annotations

from app.services.entity_history import as_source
import hashlib
import json
import logging
import threading
from datetime import date
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel
from app.models.customer import Customer as CustomerModel
from app.models.note import Note as NoteModel
from app.services.personal_sources import (BOB_STATUS, PresalesLoop, Wiki, bob_tasks, due_date, expand, match_account,
                                          split_extra)

logger = logging.getLogger(__name__)

MEETING_TYPE = {"discovery": "customer", "workshop": "customer", "poc": "customer", "demo": "customer",
                "deal": "customer", "outreach": "email", "event": "generic"}


MARKER_PREFIX = "Source: "
SYNC_LOCK = threading.Lock()


class SyncBusy(RuntimeError):
    """Another writing sync is running."""


def marker(kind: str, key: str) -> str:
    return f"{MARKER_PREFIX}{kind} · {key}"


def last_line(text: Optional[str]) -> str:
    lines = (text or "").rstrip().splitlines()
    return lines[-1].strip() if lines else ""


def fingerprint(*parts: str) -> str:
    return hashlib.sha256("\x1f".join(p or "" for p in parts).encode("utf-8")).hexdigest()[:16]


class SyncState:
    """What the sync wrote last time, per marker: a fingerprint of the text, and whether it created the item."""

    def __init__(self, path: Optional[Path]):
        self.path = path
        try:
            self.data = json.loads(path.read_text(encoding="utf-8")) if path and path.exists() else {}
        except (OSError, ValueError):
            self.data = {}
        self.data.setdefault("items", {})

    def get(self, line: str) -> Dict[str, Any]:
        return self.data["items"].get(line) or {}

    def put(self, line: str, **values: Any) -> None:
        self.data["items"].setdefault(line, {}).update(values)

    def save(self) -> None:
        if self.path:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")


class Sync:
    def __init__(self, db: Session, config: Dict[str, Any], dry_run: bool = True):
        from app.api import mcp, mcp_manage  # late import: the MCP modules import the API layer

        self.db, self.config, self.dry_run = db, config, dry_run
        self.mcp, self.manage = mcp, mcp_manage
        self.accounts = db.query(AccountModel).all()
        self.by_id = {a.id: a for a in self.accounts}
        self.report: Dict[str, Any] = {"dry_run": dry_run, "matched": {}, "skipped": [], "created": {}, "updated": {},
                                       "kept": {}, "errors": []}
        self.owner_id = config.get("owner_person_id")
        state_file = config.get("_state_file")
        self.state = SyncState(Path(state_file) if state_file else None)
        # every synced note and activity, by its marker line (exact last line; no LIKE, so "_" and "%" are literal)
        self.notes = {last_line(n.content): n for n in db.query(NoteModel).filter(NoteModel.content.contains(MARKER_PREFIX)).all()
                      if last_line(n.content).startswith(MARKER_PREFIX)}
        self.items = {last_line(a.description): a for a in db.query(ActionItemModel).filter(ActionItemModel.description.contains(MARKER_PREFIX)).all()
                      if last_line(a.description).startswith(MARKER_PREFIX)}

    def error(self, where: str, exc: Exception) -> None:
        """Record a failed item and carry on; the session is reset so later items can still be written."""
        self.report["errors"].append({"item": where[:160], "error": f"{type(exc).__name__}: {str(exc)[:200]}"})
        logger.warning("personal sources: %s failed: %s", where[:80], exc)
        try:
            self.db.rollback()
        except Exception:  # pragma: no cover - rollback itself failing leaves nothing else to do
            pass

    # ── bookkeeping ──────────────────────────────────────────────────────────
    def _count(self, what: str, kind: str, n: int = 1) -> None:
        self.report[what][kind] = self.report[what].get(kind, 0) + n

    def account_for(self, key: str, title: str) -> Optional[AccountModel]:
        amap = self.config.get("account_map") or {}
        mapped = amap.get(key, amap.get(title))
        if mapped == -1:  # set to "don't sync" in Settings → My sources → Accounts
            if title not in self.report["skipped"]:
                self.report["skipped"].append(title)
            return None
        try:
            acc = self.by_id.get(int(mapped)) if mapped else None
        except (TypeError, ValueError):  # a hand-edited account_map with a non-numeric id: fall back to the name
            acc = None
        acc = acc or match_account(title, self.accounts, self.config.get("account_aliases"))
        if acc:
            self.report["matched"][title] = acc.name
        elif title not in self.report["skipped"]:
            self.report["skipped"].append(title)
        return acc

    def default_account(self) -> Optional[AccountModel]:
        """The default account (General Activities) for items without an account; never created in a dry run."""
        from app.services.default_account import find_default_account, get_or_create_default_account

        return find_default_account(self.db) if self.dry_run else get_or_create_default_account(self.db)

    # ── writers (all through the MCP handlers) ───────────────────────────────
    def note(self, kind: str, key: str, account: AccountModel, title: str, content: str, tags: List[str],
             meeting_type: str = "internal", note_date: Optional[str] = None) -> None:
        line = marker(kind, key)
        body = f"{content.strip()}\n\n{line}"
        try:
            existing = self.notes.get(line)
            seen = self.state.get(line)
            if existing:
                current = fingerprint(existing.title, existing.content)
                if seen.get("fp") and seen["fp"] != current:
                    self._count("kept", "your edited notes")  # the user changed it since the last sync
                    return
                if (existing.content or "") != body or existing.title != title:
                    self._count("updated", "notes")
                    if not self.dry_run:
                        self.mcp._update_note(self.db, {"note_id": existing.id, "title": title, "content": body})
                if not self.dry_run:
                    self.state.put(line, fp=fingerprint(title, body))
                return
            if seen.get("created"):
                self._count("kept", "notes you deleted")  # created by an earlier sync, deleted by the user
                return
            self._count("created", "notes")
            if not self.dry_run:
                self.mcp._create_note(self.db, {"account_id": account.id, "title": title, "content": body, "tags": tags,
                                                "meeting_type": meeting_type, "due_date": note_date})
                self.state.put(line, fp=fingerprint(title, body), created=True)
        except Exception as exc:
            self.error(f"note {title}", exc)

    def activity(self, kind: str, key: str, account: Optional[AccountModel], title: str, description: str,
                 status: str = "open", due: Optional[str] = None, customer_ids: Optional[List[int]] = None,
                 follow_status: bool = False) -> None:
        line = marker(kind, key)
        try:
            existing = self.items.get(line)
            if existing:
                current = existing.status.value if hasattr(existing.status, "value") else str(existing.status)
                if follow_status and current != status:
                    self._count("updated", "activities")
                    if not self.dry_run:
                        self.mcp._update_action_item(self.db, {"action_item_id": existing.id, "status": status})
                return
            if self.state.get(line).get("created"):
                self._count("kept", "activities you deleted")
                return
            account = account or self.default_account()
            self._count("created", "activities")
            if self.dry_run or account is None:
                return
            args: Dict[str, Any] = {"account_id": account.id, "title": title[:200], "description": f"{description.strip()}\n\n{line}",
                                    "status": status, "due_date": due, "include_in_calendar": bool(due)}
            if customer_ids:
                args["customer_ids"] = customer_ids
            if self.owner_id:
                args["assigned_person_ids"] = [int(self.owner_id)]
            self.mcp._create_action_item(self.db, args)
            self.state.put(line, created=True)
        except Exception as exc:
            self.error(f"activity {title}", exc)

    def customer(self, name: str, title: Optional[str], account: AccountModel) -> Optional[int]:
        """Existing contact with this exact name, or a new one (without e-mail); linked to the account."""
        row = self.db.query(CustomerModel).filter(CustomerModel.name == name).first()
        if not row:
            self._count("created", "customers")
            if self.dry_run:
                return None
            result = self.manage._create_customer(self.db, {"name": name, "title": title, "allow_duplicate": True})
            row = self.db.get(CustomerModel, result["customer"]["id"])
        if row and account and account not in (row.accounts or []):
            self._count("updated", "account contacts")
            if not self.dry_run:
                row.accounts.append(account)
                self.db.commit()
        return row.id if row else None

    # ── sources ──────────────────────────────────────────────────────────────
    def wiki(self) -> None:
        cfg = self.config.get("wiki") or {}
        wiki = Wiki(expand(cfg.get("path")) or Path("/nonexistent"), expand(cfg.get("plays_file")), expand(cfg.get("org_chart_file")))
        if not wiki.ok:
            return
        org = wiki.org_titles()
        acc_of: Dict[str, AccountModel] = {}
        for page in wiki.account_pages():
            acc = self.account_for(page["slug"], page["title"])
            if not acc:
                continue
            acc_of[page["slug"]] = acc
            self.note("wiki", page["slug"], acc, f"Wiki · {page['title']}", wiki.plain(wiki.text(page["slug"])), ["wiki"])
        person_ids: Dict[str, Optional[int]] = {}
        for slug, acc in acc_of.items():
            for p in wiki.people_of(slug):
                person_ids[p["slug"]] = self.customer(p["name"], org.get(p["name"]) or p["org"], acc)
        for item in wiki.next_actions():
            links = item["links"]
            acc = next((acc_of[s] for s in links if s in acc_of), None) or next(
                (acc_of[wiki.person_account(s)] for s in links if wiki.is_person(s) and wiki.person_account(s) in acc_of), None)
            if not acc:
                continue
            cids = [person_ids[s] for s in links if person_ids.get(s)]
            self.activity("wiki", f"next-action-{item['number']}", acc, item["title"], item["text"], customer_ids=cids)
        org_target = cfg.get("org_chart_account") or cfg.get("plays_account")
        org_acc = (acc_of.get(org_target) or self.account_for(org_target, org_target)) if org_target else None
        for play in wiki.plays():
            # a play limited to one account goes there; a general play is noted on the default account, and its
            # people (from the org chart) are contacts of the account the org chart belongs to
            own = play.get("account")
            people_acc = (acc_of.get(own) or self.account_for(own, own)) if own else org_acc
            acc = people_acc if own else self.default_account()
            if not acc:
                continue
            # the play itself as one note, so search and chat can answer "who do we position X to?"
            lines = [f"Play: {play.get('name')}."]
            if play.get("keywords"):
                lines.append("Keywords: " + ", ".join(play["keywords"]) + ".")
            for group in play.get("groups", []):
                people = "; ".join(f"{n} ({org[n]})" if org.get(n) else n for n in group.get("people", []))
                lines.append(f"\n## {group.get('label', '')}\n\n{group.get('why', '')}\n\nPeople: {people}.")
            self.note("wiki", f"play {play.get('name')}", acc, f"Play · {play.get('name')}", "\n".join(lines), ["wiki", "play"])
            play_people: Dict[str, Optional[int]] = {}
            for group in play.get("groups", []):
                for name in group.get("people", []):
                    if name not in play_people:
                        play_people[name] = self.customer(name, org.get(name), people_acc) if people_acc else None
                if group.get("label", "").startswith("Action:"):
                    t = group["label"].split(":", 1)[1].strip()
                    cids = [play_people[n] for n in group.get("people", []) if play_people.get(n)]
                    self.activity("wiki", f"play {play.get('name')}: {t}", people_acc or acc, t, f"{group.get('why', '')}\n(play: {play.get('name')})",
                                  due=due_date(t, date.today().year), customer_ids=cids)

    def presales_loop(self) -> None:
        from app.features import is_enabled

        if not is_enabled(self.db, "personal_sources_presales_loop"):  # the API/schedule already require personal_sources
            return
        cfg = self.config.get("presales_loop") or {}
        loop = PresalesLoop(expand(cfg.get("path")) or Path("/nonexistent"))
        if not loop.ok:
            return
        for e in loop.entries():
            acc = self.account_for(e.get("account", ""), e.get("account", ""))
            if not acc:
                continue
            facts = " · ".join(x for x in (e.get("type"), e.get("outcome"), e.get("role") and f"my role: {e['role']}",
                                           e.get("brand"), e.get("source") and f"source: {e['source']}") if x)
            if not e.get("id"):
                self.error(f"ledger entry {e.get('date', '')} {e.get('title', '')}", ValueError("ledger entry without an id"))
                continue
            self.note("presales-loop", e["id"], acc, f"{e.get('date', '')} · {(e.get('title') or '')[:150]}",
                      f"{e.get('notes') or ''}\n\n{facts}", ["presales-ledger"] + [t for t in (e.get("type"), e.get("outcome")) if t],
                      meeting_type="internal" if (e.get("account") or "").lower() == "internal" else MEETING_TYPE.get(e.get("type"), "internal"),
                      note_date=e.get("date"))
        for t in loop.todos():  # activities that happened but are not logged yet: the task is to log them
            acc = self.account_for(t["account"], t["account"]) if t.get("account") else None
            self.activity("presales-loop", f"todo {t['key']}", acc, t["label"],
                          "Not logged yet in the PreSales Loop: it happened, add it to the ledger with its date.")
        today = date.today().isoformat()
        for p in loop.planned():
            if p.get("date") and p["date"] < today:  # past planned items drop out, as in the PreSales Loop
                continue
            acc = self.account_for(p["account"], p["account"]) if p.get("account") else None
            self.activity("presales-loop", f"planned {p['date']} {p['title'][:60]}", acc, p["title"],
                          "Planned in the PreSales Loop ledger.", due=p["date"])
        default = self.default_account()  # None only in a dry run on a fresh install; still counted
        for page in loop.review_pages() if (default or self.dry_run) else []:
            self.note("presales-loop", f"{page['kind']}/{page['slug']}", default, f"PreSales · {page['title']}", page["markdown"],
                      ["presales-loop", page["kind"]])

    def bob(self) -> None:
        cfg = self.config.get("bob") or {}
        for t in bob_tasks(expand(cfg.get("db_file")) or Path("/nonexistent")):
            where = f" in {t['directory']}" if t["directory"] else ""
            self.activity("bob", t["id"], None, f"Bob: {t['title'][:130]}", f"Bob Shell task{where}.",
                          status=BOB_STATUS.get(t["status"], "open"), follow_status=True)


def _monday(sync: "Sync") -> None:
    """monday.com items -> notes on the mapped account; your own open items with a date -> activities.
    Runs only while the flag personal_sources_monday is on (the API passes that in the config)."""
    from app.services.monday_source import Columns, MondayCache, fetch_board, is_open, item_due, item_markdown, make_client, owners, read_token

    cfg = sync.config.get("monday") or {}
    if not sync.config.get("_monday_enabled") or not cfg.get("boards"):
        return
    token = sync.config.get("_monday_token") or (read_token(cfg.get("token_file")) if cfg.get("token_file") else None)
    if not token:
        sync.report["skipped"].append("monday.com: no API token saved (Settings → My sources → monday.com)")
        return
    run = sync.config.get("_monday_run") or make_client(token)
    me = (cfg.get("me") or "").strip().lower()
    cols = Columns(cfg.get("columns"), team=(sync.config.get("ask") or {}).get("team"))
    boards, errors = [], []
    for b in cfg["boards"]:
        try:
            board = fetch_board(run, str(b["id"]))
        except Exception as exc:  # one board that fails must not stop the others
            errors.append({"board": str(b.get("id")), "error": str(exc)[:200]})
            continue
        for item in board["items"]:
            name = b.get("account") or (item["columns"].get(b.get("account_column") or "") or "").split(",")[0].strip()
            acc = sync.account_for(name, name) if name else None
            item["account"] = acc.name if acc else None
            if not acc:
                continue
            title = f"monday · {item['group']} · {item['name']}" if item["group"] else f"monday · {item['name']}"
            if not is_open(item, cols):  # done, dead, cancelled: say so where people (and the model) see it first
                title += " (closed)"
            sync.note("monday", item["id"], acc, title[:200], item_markdown(item, cols), ["monday"])
            mine = me and any(me == o.lower() for o in owners(item, cols))
            due = item_due(item, cols)
            if mine and due:
                sync.activity("monday", f"task {item['id']}", acc, f"monday: {item['name']}", f"From the monday.com board {board['name']} ({item['group']}).",
                              status="open" if is_open(item, cols) else "completed", due=due, follow_status=True)
        boards.append({"id": board["id"], "name": board["name"], "items": board["items"]})
    sync.report.setdefault("monday", {"boards": len(boards), "items": sum(len(b["items"]) for b in boards), "errors": errors})
    if not sync.dry_run and sync.config.get("_monday_cache"):
        MondayCache(Path(sync.config["_monday_cache"])).save(boards, errors)


def _documents(sync: Sync) -> None:
    """Index the document folders (text stays local; nothing is written into notes)."""
    from app.services.document_folders import DocumentIndex, update_index

    folders = (sync.config.get("documents") or {}).get("folders") or []
    index_file = sync.config.get("_documents_index")
    if not folders or not index_file:
        return
    vectors = sync.config.get("_document_vectors")
    if vectors is None and not sync.dry_run:
        from app.services import vector_store

        if vector_store.enabled():  # off (#114): the files are read for word search, nothing is embedded
            from app.services.document_vectors import DocumentVectors

            vectors = DocumentVectors()
    rep = update_index(folders, lambda name: sync.account_for(name, name), DocumentIndex(Path(index_file)),
                       dry_run=sync.dry_run, vectors=vectors)
    sync.report["documents"] = rep


def _wiki_index(sync: Sync) -> None:
    """Put the wiki pages (main and extra folders) into the vector store as passages, so questions and playbooks
    find them by meaning. Only changed pages are embedded again; pages that are gone are removed. A page belongs
    to the account it is about (its account page, a linked account or person page, or the account set for its
    extra folder); other pages (themes, plays, analyses) belong to every account. Nothing is written into notes."""
    from app.services.document_vectors import GENERAL, OTHER

    cfg = sync.config.get("wiki") or {}
    state_file = sync.config.get("_wiki_index_state")
    if not cfg.get("path") or not state_file:
        return
    extras = [split_extra(x) for x in cfg.get("extra_paths") or [] if x]
    wiki = Wiki(expand(cfg.get("path")) or Path("/nonexistent"), extra_folders=[expand(p) for p, _ in extras])
    if not wiki.ok:
        return
    state = SyncState(Path(state_file))
    rep = {"pages": 0, "embedded": 0, "unchanged": 0, "passages": 0, "embed_errors": 0, "removed": 0}
    sync.report["wiki_index"] = rep
    if sync.dry_run:
        rep["pages"] = len(wiki.slugs(""))
        return
    vectors = sync.config.get("_document_vectors")
    if vectors is None:
        from app.services import vector_store

        if not vector_store.enabled():  # off (#114): the wiki is searched by words; nothing is embedded or removed
            rep["pages"] = len(wiki.slugs(""))
            rep["off"] = vector_store.reason()
            return
        from app.services.document_vectors import DocumentVectors

        vectors = DocumentVectors()
    from app.services.document_folders import _embedded

    accounts: Dict[str, Optional[AccountModel]] = {}

    def account(name: Optional[str]) -> Optional[AccountModel]:
        if name and name not in accounts:
            accounts[name] = sync.account_for(name, wiki.title(name) if wiki.page(name) else name)
        return accounts.get(name) if name else None

    def folder_account(slug: str) -> Optional[AccountModel]:
        """A page inside a folder named like an account (Customers/Acme Motors/meeting.md) belongs to it."""
        root = wiki.folder if not wiki.origin(slug) else expand(extras[wiki.origin(slug) - 1][0])
        try:
            parts = wiki.page(slug).parent.relative_to(root).parts
        except (ValueError, TypeError):
            return None
        return next((acc for acc in (match_account(p, sync.accounts, sync.config.get("account_aliases")) for p in parts) if acc), None)

    extra_accounts = [a for _, a in extras]
    org_account = cfg.get("org_chart_account") or cfg.get("plays_account")

    def page_account(slug: str) -> int:
        owner = wiki.page_owner(slug, extra_accounts, org_account)
        if owner:  # about one account: that account, or OTHER when it is not in Bublex (never shown elsewhere)
            acc = account(owner)
            return acc.id if acc else OTHER
        acc = folder_account(slug)
        return acc.id if acc else GENERAL

    paths = []
    for slug in wiki.slugs(""):
        path = wiki.page(slug)
        try:
            st = path.stat()
        except OSError:
            continue
        key, stamp = str(path), f"{st.st_mtime_ns}:{st.st_size}"
        paths.append(key)
        rep["pages"] += 1
        acc_id = page_account(slug)
        seen = state.get(key)
        if seen.get("stamp") == stamp and seen.get("account_id") == acc_id and _embedded(vectors, seen.get("embedded")):
            rep["unchanged"] += 1
            continue
        try:
            rep["passages"] += vectors.replace(key, acc_id, wiki.title(slug), date.fromtimestamp(st.st_mtime).isoformat(),
                                               wiki.plain(wiki.text(slug)), source="wiki")
            state.put(key, stamp=stamp, account_id=acc_id, embedded=getattr(vectors, "embedded_marker", True))
            rep["embedded"] += 1
        except Exception as exc:  # Ollama not running: try again next sync
            state.put(key, stamp=stamp, account_id=acc_id, embedded=False)
            rep["embed_errors"] += 1
            rep.setdefault("embed_error", f"{type(exc).__name__}: {str(exc)[:160]}")
    try:
        rep["removed"] = vectors.keep_only(paths, source="wiki")
    except Exception as exc:
        rep.setdefault("embed_error", f"{type(exc).__name__}: {str(exc)[:160]}")
    state.data["items"] = {k: v for k, v in state.data["items"].items() if k in set(paths)}
    state.save()


SOURCES: Dict[str, Callable[[Sync], None]] = {"wiki": Sync.wiki, "presales_loop": Sync.presales_loop, "bob": Sync.bob, "monday": _monday,
                                             "documents": _documents, "wiki_index": _wiki_index}
CONFIG_KEY = {"wiki_index": "wiki"}  # the configuration section a source needs


@as_source("import")
def run_sync(db: Session, config: Dict[str, Any], sources: Optional[List[str]] = None, dry_run: bool = True) -> Dict[str, Any]:
    """Sync the given (or every configured) source. A writing run holds SYNC_LOCK; raises SyncBusy if another runs."""
    if not dry_run and not SYNC_LOCK.acquire(blocking=False):
        raise SyncBusy("Another sync is running. Try again when it has finished.")
    try:
        sync = Sync(db, config, dry_run)
        for name in sources or [s for s in SOURCES if (config.get(CONFIG_KEY.get(s, s)) or {}).get("enabled", True)
                                and (config.get(CONFIG_KEY.get(s, s)) or {})]:
            if name in SOURCES:
                try:
                    SOURCES[name](sync)
                except Exception as exc:  # a broken source folder must not stop the other sources
                    sync.error(f"source {name}", exc)
        if dry_run:
            db.rollback()
        else:
            sync.state.save()
        return sync.report
    finally:
        if not dry_run:
            SYNC_LOCK.release()
