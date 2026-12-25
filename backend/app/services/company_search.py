"""
Company search (#278)
=====================

The words of a search, sent to Confluence and SharePoint when the person clicks (or an assistant calls the tool), and the
pages they answer with. Nothing is stored, indexed or added to an AI answer. The pages are what the person may read there.
"""
from __future__ import annotations

import base64
import html
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlsplit

from app.services.connections import microsoft, store
from app.services.connections.http import ConnectionProblem, call

FLAG = "company_search"
TOKEN = "confluence"
MAX_WORDS = 8
MAX_LIMIT = 25
settings = store.Store("company-search")


def status() -> Dict[str, Any]:
    cfg = settings.load().get("confluence") or {}
    return {
        "confluence": {"address": cfg.get("base", ""), "email": cfg.get("email", ""), "connected": bool(cfg) and store.has_token(TOKEN)},
        "sharepoint": microsoft.status(FLAG)["signed_in"],
    }


# --------------------------------------------------------------------------- Confluence


def connect_confluence(address: str, email: str, token: str) -> None:
    """Checks address and token with one search, then keeps both together: a token is never sent to another address."""
    base = _base(address)
    email = email.strip()
    if _cloud(base) and "@" not in email:
        raise ConnectionProblem("Confluence Cloud needs the e-mail address of your Atlassian account next to the token.")
    cfg = {"base": base, "email": email if _cloud(base) else ""}
    _confluence_call(cfg, token.strip(), "type = page", 1)
    settings.update(lambda d: d.pop("confluence", None))
    store.set_token(TOKEN, token.strip())
    settings.update(lambda d: d.update(confluence=cfg))


def disconnect_confluence() -> None:
    settings.update(lambda d: d.pop("confluence", None))
    store.delete_token(TOKEN)


def _cloud(base: str) -> bool:
    return (urlsplit(base).hostname or "").endswith(".atlassian.net")


def _base(address: str) -> str:
    """``https://acme.atlassian.net/wiki`` or the address of an own server, with its folder when it has one."""
    address = address.strip()
    try:
        parts = urlsplit(address if "://" in address else f"https://{address}")
        host = (parts.hostname or "").lower()
        fine = parts.scheme == "https" and not parts.username and parts.port in (None, 443)
    except ValueError:
        host, fine = "", False
    if not fine or not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", host):
        raise ConnectionProblem("Enter the address of your Confluence, for example https://acme.atlassian.net. It has to start with https.")
    if host.endswith(".atlassian.net"):
        return f"https://{host}/wiki"
    folder = re.sub(r"/(index\.action|dashboard\.action|display/.*|spaces/.*|pages/.*)?$", "", parts.path)
    return f"https://{host}{quote(folder)}"


def _confluence_call(cfg: Dict[str, str], token: str, cql: str, limit: int) -> List[Dict[str, Any]]:
    if cfg.get("email"):
        sign_in = "Basic " + base64.b64encode(f"{cfg['email']}:{token}".encode()).decode()
    else:
        sign_in = f"Bearer {token}"
    out = call("Confluence", "GET", f"{cfg['base']}/rest/api/search", hosts=[urlsplit(cfg["base"]).hostname or ""],
               params={"cql": cql, "limit": limit}, headers={"Authorization": sign_in, "Accept": "application/json"})
    if not isinstance(out, dict) or not isinstance(out.get("results"), list):
        raise ConnectionProblem("Confluence sent an answer Bublex does not understand. Check the address.")
    return out["results"]


def _confluence(words: List[str], limit: int) -> Optional[List[Dict[str, Any]]]:
    cfg = settings.load().get("confluence")
    token = store.get_token(TOKEN) if cfg else None
    if not cfg or not token:
        return None
    cql = " AND ".join(['type in ("page", "blogpost")', *(f'text ~ "{w}"' for w in words)])
    pages = []
    for row in _confluence_call(cfg, token, cql, limit):
        path = str(row.get("url") or "")
        if not path.startswith("/") or path.startswith("//"):
            continue
        place = row.get("resultGlobalContainer") or row.get("space") or {}
        pages.append(_page("Confluence", row.get("title"), cfg["base"] + path, row.get("excerpt"), row.get("lastModified"), place.get("title") or place.get("name")))
    return pages


# --------------------------------------------------------------------------- SharePoint


def _sharepoint(words: List[str], limit: int) -> Optional[List[Dict[str, Any]]]:
    state = microsoft.status(FLAG)
    if not state["signed_in"]:
        return None
    kinds = ["driveItem", "listItem"] if state["wide"] else ["driveItem"]  # pages and lists need Sites.Read.All
    out = microsoft.graph(FLAG, "POST", "/search/query", json={"requests": [{"entityTypes": kinds, "query": {"queryString": " ".join(words)}, "from": 0, "size": limit}]}) or {}
    pages, seen = [], set()
    for answer in out.get("value") or []:
        for container in answer.get("hitsContainers") or []:
            for hit in container.get("hits") or []:
                item = hit.get("resource") or {}
                url = str(item.get("webUrl") or "")
                if urlsplit(url).scheme != "https" or url in seen:
                    continue
                seen.add(url)
                title = item.get("name") or (item.get("fields") or {}).get("title") or url.rsplit("/", 1)[-1]
                pages.append(_page("SharePoint", title, url, hit.get("summary"), item.get("lastModifiedDateTime"), urlsplit(url).path.strip("/").split("/")[1:2]))
    return pages


# --------------------------------------------------------------------------- both


def _page(source: str, title: Any, url: str, excerpt: Any, changed: Any, place: Any) -> Dict[str, Any]:
    place = place[0] if isinstance(place, list) and place else place
    return {"source": source, "title": _plain(title)[:300] or "Without a title", "url": url, "excerpt": _plain(excerpt)[:400],
            "changed": str(changed or "")[:10] or None, "place": _plain(place)[:100] if isinstance(place, str) else None}


def _plain(value: Any) -> str:
    text = re.sub(r"@@@(end)?hl@@@", "", str(value or ""))
    text = re.sub(r"<ddd\s*/>", "…", text)
    return " ".join(html.unescape(re.sub(r"</?[a-zA-Z][^>]*>", "", text)).split())


def words_of(query: str) -> List[str]:
    """Plain words only, in lower case, so nothing typed can act as a command of the search languages."""
    words = re.findall(r"\w[\w'-]*", query.lower())
    return list(dict.fromkeys(w.strip("'-") for w in words))[:MAX_WORDS]


def search(query: str, limit: int = 10) -> Dict[str, Any]:
    """``sources`` says per service: found, not connected, or the problem. One failing service does not hide the other."""
    words = words_of(query)
    if not words:
        raise ConnectionProblem("Enter a word to search for.")
    limit = max(1, min(limit, MAX_LIMIT))
    services = {"Confluence": _confluence, "SharePoint": _sharepoint}

    def ask(fn):
        try:
            return fn(words, limit), None
        except ConnectionProblem as problem:
            return [], str(problem)

    with ThreadPoolExecutor(max_workers=len(services)) as pool:
        answers = dict(zip(services, pool.map(ask, services.values())))
    if all(pages is None for pages, _ in answers.values()):
        raise ConnectionProblem("Connect Confluence or SharePoint first (Settings → Connected tools → Company search).")
    return {
        "query": " ".join(words),
        "pages": [page for pages, _ in answers.values() for page in pages or []],
        "sources": [{"name": name, "connected": pages is not None, "count": len(pages or []), "error": error} for name, (pages, error) in answers.items()],
    }
