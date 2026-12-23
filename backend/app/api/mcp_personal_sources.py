"""
MCP tools for personal sources (local markdown wiki, PreSales Loop, Bob Shell)
=========================================================================

Same behaviour as ``api/personal_sources.py``; every tool fails with a clear message while the
feature flag ``personal_sources`` is off.

* ``bublex_get_personal_sources``     configuration and what each source contains (counts)
* ``bublex_get_account_matches``      every account the sources name and the Bublex account it goes to
* ``bublex_import_personal_sources``  write the sources into Bublex (``dry_run`` defaults to true)
* ``bublex_get_presales_loop``        PreSales Loop summary (counts, recent entries, to-dos, planned, review pages)
* ``bublex_get_account_wiki``         the wiki page, people and plays for one account
* ``bublex_check_wiki``               what Bublex reads in the wiki folders: pages, links found and missing, notes
* ``bublex_search_wiki``              search the wiki by words and meaning (a passage per page), or list its pages
* ``bublex_get_wiki_page``            one wiki page with links, backlinks, the matching account and the notes naming it
* ``bublex_get_wiki_topics``         the products and tags that have a wiki page
* ``bublex_get_account_brief``        the account overview (what's going on, topics, plays, organisation)
* ``bublex_ask_account``              a question about an account, answered by the local model
* ``bublex_list_playbooks`` / ``bublex_run_playbook``   the playbook skills (``run`` never saves a note)
* ``bublex_get_account_news``         cached news for an account, or the newest of all feeds without one
* ``bublex_import_activities``        activities from JSON (``dry_run`` defaults to true)

Not in MCP on purpose (see ``ENDPOINTS_NOT_IN_MCP``, checked by test_mcp_parity):
"""
ENDPOINTS_NOT_IN_MCP = {
    "PUT /personal-sources": "settings are paths on this computer; a person changes them in the UI",
    "PUT /personal-sources/monday/token": "an assistant never handles API tokens",
    "DELETE /personal-sources/monday/token": "an assistant never handles API tokens",
    "POST /personal-sources/monday/test": "checks the token a person just saved; UI only",
    "POST /personal-sources/news/check": "tries one feed URL a person is about to add; UI only, an assistant must not make Bublex call a URL",
    "GET /personal-sources/schedule": "the schedule is a UI setting; its last result is in get_personal_sources",
    "POST /personal-sources/schedule/run": "runs the pre-sync commands from the settings file; a person starts that",
    "POST /personal-sources/accounts/{account_id}/playbook (save=true)": "storing model output as a note is a person's decision",
    "GET /personal-sources/news?refresh=true": "an assistant reads the cache; it does not make Bublex fetch feeds",
    "GET /personal-sources/accounts/{account_id}/news?refresh=true": "an assistant reads the cache; it does not make Bublex fetch feeds",
    "GET /personal-sources/wiki/files/{root}/{path:path}": "picture files (binary) for the wiki reader; bublex_get_wiki_page names each picture with its address",
}
ENDPOINT_TOOLS = {
    "GET /personal-sources": "get_personal_sources",
    "GET /personal-sources/account-matches": "get_account_matches",
    "POST /personal-sources/sync": "import_personal_sources",
    "GET /personal-sources/presales-loop": "get_presales_loop",
    "GET /personal-sources/wiki/pages": "search_wiki",
    "GET /personal-sources/wiki/search": "search_wiki",
    "GET /personal-sources/wiki/pages/{slug:path}": "get_wiki_page",
    "GET /personal-sources/wiki/check": "check_wiki",
    "GET /personal-sources/wiki/topics": "get_wiki_topics",
    "GET /personal-sources/accounts/{account_id}/overview": "get_account_brief",
    "POST /personal-sources/accounts/{account_id}/ask": "ask_account",
    "GET /personal-sources/playbooks": "list_playbooks",
    "POST /personal-sources/accounts/{account_id}/playbook": "run_playbook",
    "GET /personal-sources/accounts/{account_id}/news": "get_account_news",
    "GET /personal-sources/news": "get_account_news",
    "POST /personal-sources/activities/import": "import_activities",
    "GET /personal-sources/accounts/{account_id}/wiki": "get_account_wiki",
}
import json
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app.features import is_enabled


def _schema(properties: Dict[str, Any], required: List[str] = None) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


def _require(db: Session) -> None:
    if not is_enabled(db, "personal_sources"):
        raise ValueError("Personal sources are switched off (Settings -> Admin -> Features)")


def _get_account_matches(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import account_matches

    _require(db)
    return account_matches(db)


def _get_personal_sources(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import config_path, load_config, status

    _require(db)
    cfg = load_config()
    return {"config": cfg, "status": status(cfg, db), "config_file": str(config_path())}


def _import_personal_sources(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import build_sync_config
    from app.services.personal_sources_sync import SOURCES, SyncBusy, run_sync

    _require(db)
    sources = args.get("sources")
    unknown = [s for s in sources or [] if s not in SOURCES]
    if unknown:
        raise ValueError(f"Unknown source(s): {', '.join(unknown)}")
    try:
        return run_sync(db, build_sync_config(db), sources, bool(args.get("dry_run", True)))
    except SyncBusy as exc:
        raise ValueError(str(exc))


def _get_presales_loop(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import _loop, load_config

    _require(db)
    if not is_enabled(db, "personal_sources_presales_loop"):
        raise ValueError("The PreSales Loop is switched off (Settings -> Admin -> Features)")
    summary = _loop(load_config()).summary(with_review=True)
    if not args.get("include_pages"):
        summary["pages"] = [{k: p[k] for k in ("kind", "slug", "title")} for p in summary["pages"]]
    return summary


def _get_account_wiki(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import account_wiki

    _require(db)
    return account_wiki(db, int(args["account_id"]))


def _search_wiki(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import wiki_search

    _require(db)
    account_id = args.get("account_id")
    found = wiki_search(db, str(args.get("query") or ""), account_id=int(account_id) if account_id else None,
                        include_private=bool(args.get("include_private")), limit=int(args.get("limit") or 8))
    best = (found.get("pages") or [{}])[0]
    if found.get("query") and best.get("slug") and not best.get("whole_page"):
        found["next_step"] = (f"The passages are excerpts. If the passage does not hold the full answer, open the page with "
                              f"bublex_get_wiki_page (slug \"{best['slug']}\") before you answer.")
    return found


def _check_wiki(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import wiki_check

    _require(db)
    return wiki_check()


def _get_wiki_page(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import wiki_page

    _require(db)
    account_id = args.get("account_id")
    page = wiki_page(db, str(args["slug"]), for_account=int(account_id) if account_id else None,
                     include_private=bool(args.get("include_private")), notes_limit=20)
    page.pop("obsidian_url", None)  # a link for the person at the screen, of no use to a model
    page.pop("obsidian_vault_known", None)
    return page


def _get_wiki_topics(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import wiki_topics

    _require(db)
    return wiki_topics(db)


PERSONAL_SOURCES_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "bublex_get_personal_sources",
        "description": "Show the personal sources configuration (wiki, PreSales Loop, Bob Shell folders) and what each contains.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_get_account_matches",
        "description": "List every account named in the wiki, PreSales Loop and monday.com and the Bublex account it "
                       "goes to: set by the user, matched by name, never synced, or unmatched (state). Read-only; "
                       "the user changes the matches in Settings -> My sources -> Accounts.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_import_personal_sources",
        "description": "Write the personal sources into Bublex: wiki account pages, people, next actions and plays; PreSales Loop "
                       "entries, to-dos, planned items and review pages; open Bob Shell tasks. Never creates accounts. "
                       "dry_run (default true) only counts what would change.",
        "inputSchema": _schema({
            "sources": {"type": "array", "items": {"type": "string", "enum": ["wiki", "presales_loop", "bob", "monday", "documents"]}},
            "dry_run": {"type": "boolean", "default": True},
        }),
    },
    {
        "name": "bublex_get_presales_loop",
        "description": "PreSales Loop summary: entries by type, outcome, account, role and month, recent entries, to-dos, "
                       "planned items and the goals/signals/lessons/metrics pages (titles; include_pages for the text).",
        "inputSchema": _schema({"include_pages": {"type": "boolean", "default": False}}),
    },
    {
        "name": "bublex_get_account_wiki",
        "description": "The wiki page of one account (markdown), its people with org-chart unit and title, and the plays.",
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}}, ["account_id"]),
    },
]

def _get_account_brief(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import account_overview
    from app.models.account import Account as AccountModel

    _require(db)
    account = db.query(AccountModel).filter(AccountModel.id == int(args["account_id"])).first()
    if not account:
        raise ValueError("Account not found")
    return account_overview(db, account)


def _ask_account(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import ask_account
    from app.models.account import Account as AccountModel

    _require(db)
    account = db.query(AccountModel).filter(AccountModel.id == int(args["account_id"])).first()
    if not account:
        raise ValueError("Account not found")
    question = str(args["question"]).strip()
    if not 3 <= len(question) <= 500:
        raise ValueError("The question must be 3 to 500 characters.")
    history = [{"question": str(h.get("question", ""))[:500], "answer": str(h.get("answer", ""))[:4000]}
               for h in (args.get("history") or [])[-20:] if isinstance(h, dict)]
    return ask_account(db, account, question, history)


def _list_playbooks(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import playbook_list

    _require(db)
    return {"playbooks": playbook_list()}


def _run_playbook(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import run_playbook
    from app.models.account import Account as AccountModel

    _require(db)
    account = db.query(AccountModel).filter(AccountModel.id == int(args["account_id"])).first()
    if not account:
        raise ValueError("Account not found")
    return run_playbook(db, account, str(args["skill"]), str(args.get("request") or ""), save=False)


def _get_account_news(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import account_news, all_news
    from app.models.account import Account as AccountModel

    _require(db)
    if not args.get("account_id"):
        return all_news(db, q=str(args.get("query") or ""), include_private=bool(args.get("include_private")), limit=int(args.get("limit") or 20))
    account = db.query(AccountModel).filter(AccountModel.id == int(args["account_id"])).first()
    if not account:
        raise ValueError("Account not found")
    return account_news(db, account, cached_only=True)


def _import_activities(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.personal_sources import build_sync_config
    from app.services.activity_import import run_import
    from app.services.personal_sources_sync import SyncBusy

    _require(db)
    entries = args.get("entries")
    text = entries if isinstance(entries, str) else json.dumps(entries)
    if len(text) > 500000:
        raise ValueError("At most 500,000 characters of activities per call.")
    try:
        return run_import(db, text, bool(args.get("dry_run", True)), build_sync_config(db))
    except SyncBusy as exc:
        raise ValueError(str(exc))


PERSONAL_SOURCES_TOOLS += [
    {
        "name": "bublex_import_activities",
        "description": "Import presales activities (date, account, title, type, outcome, role, notes, next_step, due) as activity notes on existing accounts; same entry again updates instead of duplicating. dry_run (default true) only checks.",
        "inputSchema": _schema({"entries": {"type": "array", "items": {"type": "object"}}, "dry_run": {"type": "boolean", "default": True}}, ["entries"]),
    },
    {
        "name": "bublex_get_account_news",
        "description": "Headlines from the user's public feeds (cached, never downloads). With account_id: those that match its plays and topics. Without: the newest of all feeds with the accounts each is about; query, include_private and limit apply only then.",
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}, "query": {"type": "string"},
                                "include_private": {"type": "boolean"}, "limit": {"type": "integer", "minimum": 1, "maximum": 100}}),
    },
    {
        "name": "bublex_list_playbooks",
        "description": "The user's methodology skills available as playbooks (name, description), from the configured skill folders.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_run_playbook",
        "description": "Apply one playbook (skill) to an account with the local model, e.g. meeting prep or discovery prep; returns the text, saves nothing.",
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}, "skill": {"type": "string", "minLength": 1},
                                "request": {"type": "string"}}, ["account_id", "skill"]),
    },
    {
        "name": "bublex_get_account_brief",
        "description": "What is going on at an account from the personal sources: latest ledger entries, open and planned activities, top topics/products, wiki themes and plays.",
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}}, ["account_id"]),
    },
    {
        "name": "bublex_ask_account",
        "description": "Ask a question about an account (who is responsible for X, who to invite, who works with product Y). Answered by the local model from the org chart, plays, contacts, notes and wiki; returns the sources.",
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}, "question": {"type": "string", "minLength": 3, "maxLength": 500},
                                "history": {"type": "array", "maxItems": 20, "description": "Earlier turns of this conversation, oldest first",
                                            "items": {"type": "object", "properties": {"question": {"type": "string"}, "answer": {"type": "string"}}}}},
                               ["account_id", "question"]),
    },
    {
        "name": "bublex_search_wiki",
        "description": "Search the user's wiki (general knowledge: products, features, methods) by words and meaning: pages with a passage each. No query: list the pages. account_id: only pages usable for that account.",
        "inputSchema": _schema({"query": {"type": "string"}, "account_id": {"type": "integer"}, "include_private": {"type": "boolean"},
                                "limit": {"type": "integer", "minimum": 1, "maximum": 50}}),
    },
    {
        "name": "bublex_get_wiki_page",
        "description": "One page of the personal wiki as markdown (links to other pages as /wiki/<slug>), its file path, the pages linking to it, the matching account id, and named_in: the notes that name its product or tag (titles only).",
        "inputSchema": _schema({"slug": {"type": "string", "minLength": 1}, "account_id": {"type": "integer"}, "include_private": {"type": "boolean"}}, ["slug"]),
    },
    {
        "name": "bublex_get_wiki_topics",
        "description": "The products and note tags that have a wiki page (name matched to a page title): name, slug, title, url.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_check_wiki",
        "description": "What Bublex reads in the wiki folders (any markdown folder): pages by type, links found and missing, notes on what a sync would do. Reads only.",
        "inputSchema": _schema({}),
    },
]

PERSONAL_SOURCES_HANDLERS = {
    "bublex_import_activities": _import_activities,
    "bublex_get_account_news": _get_account_news,
    "bublex_list_playbooks": _list_playbooks,
    "bublex_run_playbook": _run_playbook,
    "bublex_get_account_brief": _get_account_brief,
    "bublex_ask_account": _ask_account,
    "bublex_search_wiki": _search_wiki,
    "bublex_get_wiki_page": _get_wiki_page,
    "bublex_check_wiki": _check_wiki,
    "bublex_get_wiki_topics": _get_wiki_topics,
    "bublex_get_personal_sources": _get_personal_sources,
    "bublex_get_account_matches": _get_account_matches,
    "bublex_import_personal_sources": _import_personal_sources,
    "bublex_get_presales_loop": _get_presales_loop,
    "bublex_get_account_wiki": _get_account_wiki,
}
