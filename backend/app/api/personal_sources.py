"""
Personal sources API
====================

Local folders a user keeps next to Bublex, read-only: a markdown wiki, the PreSales Loop and
Bob Shell's task database (see ``services/personal_sources.py``). Behind the feature flag
``personal_sources`` (default off).

Endpoints:

* ``GET  /api/personal-sources``                         configuration plus what each source contains (counts)
* ``PUT  /api/personal-sources``                         save the configuration (folder paths, account map, owner)
* ``POST /api/personal-sources/sync``                    write the sources into Bublex; ``dry_run`` (default true) only counts
* ``GET  /api/personal-sources/presales-loop``           the PreSales Loop summary: counts by type, outcome, account,
                                                         role and month, recent entries, to-dos, planned items, review pages
* ``GET  /api/personal-sources/accounts/{id}/wiki``      the wiki page for an account, its people (with org-chart unit and
                                                         title) and, on the plays account, the plays
* ``GET  /api/personal-sources/accounts/{id}/overview``  what is going on: latest ledger entries, open and planned activities,
                                                         top topics/products, wiki themes, plays (no AI)
* ``POST /api/personal-sources/accounts/{id}/ask``       ``{"question": ...}``: answer from org chart, plays, contacts, notes
                                                         and wiki with the local model, plus the sources used
* ``GET  /api/personal-sources/playbooks?all=``         the chosen playbooks (name, description); ``all=true``: every skill found, with ``selected``
* ``POST /api/personal-sources/accounts/{id}/playbook``  ``{"skill", "request", "save"}``: apply a skill to the account with
                                                         the local model; ``save`` keeps the result as a note (tag playbook)
* ``POST /api/personal-sources/news/check``              try one feed URL before it is saved: reachable? readable as RSS/Atom?
                                                         (flag ``personal_sources_news``; one request, same safety rules as the sync)
                                                         a web page answers with the feed it names (``feed_url``)
* ``GET  /api/personal-sources/news?refresh=&q=&include_private=&limit=``  the newest headlines of all feeds, each with the
                                                         accounts it is about; from the cache unless ``refresh``
* ``GET  /api/personal-sources/accounts/{id}/news?refresh=``  public feed items matched to the account's plays and topics
                                                         (flag ``personal_sources_news``; the only outbound requests);
                                                         ``account_feeds`` = feeds that apply to the account, also while the flag is off
* ``GET  /api/personal-sources/schedule``                the schedule, the next run, the pre-sync commands (read-only) and the
                                                         last run's result
* ``POST /api/personal-sources/schedule/run``            run the pre-sync commands and the sync now, in the background
* ``POST /api/personal-sources/activities/import``      ``{"text", "dry_run"}``: pasted activities (JSON, ledger format) as activity
                                                         notes on their accounts; preview with dry_run (default true)
* ``GET  /api/personal-sources/account-matches``         every account named in the sources and the Bublex account it
                                                         goes to (set in account_map, by name, never, or none)
* ``GET  /api/personal-sources/wiki/pages?q=``           every wiki page (slug, title, type, modified), or the pages matching ``q``
* ``GET  /api/personal-sources/wiki/search?q=&account_id=&account_ids=&include_private=&limit=``  pages by words and by
  meaning with a passage each (Search page, My AI Bubbler); ``account_id`` = only pages usable for that account;
  the best hit also has ``passage`` (up to 1,500 characters) and ``whole_page`` (issue #99)
* ``GET  /api/personal-sources/wiki/pages/{slug}``       one page: markdown whose wiki links point to ``/wiki/<slug>``,
                                                         the pages that link to it, and the matching account id; its
                                                         pictures inside the wiki folders point to ``wiki/files/...``;
                                                         inside an Obsidian vault also ``obsidian_url``,
                                                         ``obsidian_vault`` (the folder that holds ``.obsidian``) and
                                                         ``obsidian_vault_known`` (does Obsidian know that vault:
                                                         true / false, null when Obsidian's vault list is not there)
* ``GET  /api/personal-sources/wiki/topics``              the products and tags whose name matches a general wiki page
                                                         (``services/wiki_topics``); the page's ``named_in`` lists the
                                                         notes that name it (``include_private`` for personal accounts)
* ``GET  /api/personal-sources/wiki/files/{root}/{path}`` a picture inside wiki folder ``root`` (0 = main), read-only;
                                                         a path that leaves the folder, hidden and other files: 404

The configuration is a small JSON file next to the database (``database/personal_sources.json``,
gitignored), so this feature needs no database change. ``PERSONAL_SOURCES_CONFIG`` overrides the path.
"""
from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app import config
from app.database import get_db
from app.features import is_enabled
from app.services import secret_store
from app.models.account import Account as AccountModel
from app.models.customer import Customer as CustomerModel
from app.services.personal_sources import PICTURE_TYPES, split_extra, belongs_to, PresalesLoop, Wiki, bob_tasks, expand, match_account
from app.services.personal_sources_sync import SOURCES, run_sync
from app import branding

logger = logging.getLogger(__name__)
router = APIRouter()

FLAG = "personal_sources"
DEFAULT_CONFIG: Dict[str, Any] = {
    "wiki": {"enabled": True, "path": "", "plays_file": "", "default_plays": True, "org_chart_file": "", "org_chart_account": "", "plays_account": "",
             "extra_paths": []},  # more wiki folders, e.g. a deck wiki generated by a local model; read only here
    "presales_loop": {"enabled": True, "path": ""},
    "bob": {"enabled": False, "db_file": "~/.bob/db/bob.db"},  # opt-in: Bob tasks become activities only when turned on
    "account_map": {},  # source account (wiki page slug or name) -> Bublex account id; -1 = never sync it
    "account_aliases": {},  # {"uc": ["umbrella"]}: short forms treated as the same word when matching names
    "ask": {"team": "your company", "role": "seller"},  # who reads the answers: "You help a seller at your company ..."
    "owner_person_id": None,
    "topics": [],  # [{"name": "Sentinel", "keywords": ["Sentinel", "DAM"]}], counted in the account overview
    "skills_folders": [],  # folders with <skill>/SKILL.md (e.g. ~/.claude/skills): playbooks on the account
    "playbook_skills": [],  # skill names shown as playbooks; empty = every skill found
    "builtin_skills": True,  # also offer the sales methods Bublex ships (backend/app/starter/skills)
    # public feeds, fetched only while the flag personal_sources_news is on; accounts: ["*"] or Bublex account names
    "news": {"feeds": [], "max_age_hours": 6},
    # monday.com, flag personal_sources_monday: boards [{"id", "account"} or {"id", "account_column"}],
    # "me" = your name as shown in Owner columns (your open items with a date become activities)
    "monday": {"boards": [], "me": ""},  # the token is in the credential store (secret_store); token_file is a legacy file-only option
    # scheduled sync inside Bublex; day: monday..sunday or "daily"
    "schedule": {"enabled": False, "day": "monday", "time": "06:00"},
    "documents": {"folders": []},
    # shell commands run before a scheduled or manual sync, e.g. a script that refreshes a wiki. Only editable in
    # this file: the API never changes them, so a web page cannot make Bublex run commands.
    "pre_sync_commands": [],
}


# ── configuration file ───────────────────────────────────────────────────────
def config_path() -> Path:
    if os.getenv("PERSONAL_SOURCES_CONFIG"):
        return Path(os.environ["PERSONAL_SOURCES_CONFIG"]).expanduser()
    url = config.DATABASE_URL
    if url.startswith("sqlite:///") and ":memory:" not in url:
        db_file = Path(url[len("sqlite:///"):])
        base = db_file.parent.parent if db_file.parent.name == "structured" else db_file.parent
        return base / "personal_sources.json"
    return Path("personal_sources.json")


def load_config() -> Dict[str, Any]:
    cfg = json.loads(json.dumps(DEFAULT_CONFIG))
    p = config_path()
    if p.exists():
        stored = json.loads(p.read_text(encoding="utf-8"))
        for key, value in stored.items():
            if isinstance(value, dict) and isinstance(cfg.get(key), dict):
                cfg[key].update(value)
            else:
                cfg[key] = value
    cfg["_documents_index"] = str(p.with_name("personal_sources_documents.json"))  # runtime only, never saved
    cfg["_wiki_index_state"] = str(p.with_name("personal_sources_wiki_index.json"))
    return cfg


def save_config(cfg: Dict[str, Any]) -> None:
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    stored = {k: v for k, v in cfg.items() if not k.startswith("_")}
    p.write_text(json.dumps(stored, indent=1, ensure_ascii=False), encoding="utf-8")


def build_sync_config(db: Session) -> Dict[str, Any]:
    """The configuration a sync runs with: the settings file plus the switches and files only the server knows.
    Used by the API, the schedule and MCP, so all three sync exactly the same way."""
    cfg = load_config()
    cfg["_monday_enabled"] = is_enabled(db, "personal_sources_monday")
    cfg["_monday_cache"] = str(monday_path())
    cfg["_state_file"] = str(config_path().with_name("personal_sources_state.json"))
    cfg["_monday_token"] = monday_token(cfg)
    return cfg


def _require_enabled(db: Session) -> None:
    if not is_enabled(db, FLAG):
        raise HTTPException(status_code=403, detail="Personal sources are switched off (Settings → Admin → Features).")


WIKI_CACHE_SECONDS = 60
_wiki_cache: Dict[Any, Any] = {}


def _wiki(cfg: Dict[str, Any], fresh: bool = False) -> Wiki:
    """The configured wiki. Scanning and reading a large wiki takes time, so one instance is reused for a minute
    (an edited page shows up after at most that long). ``fresh`` reads the folders again now (the folder check)."""
    import time

    w = cfg.get("wiki") or {}
    defaults = w.get("default_plays", True) is not False and _flag(DEFAULT_PLAYS_FLAG)
    key = (w.get("path"), w.get("plays_file"), w.get("org_chart_file"), tuple(w.get("extra_paths") or []), defaults)
    hit = None if fresh else _wiki_cache.get(key)
    if hit and time.monotonic() - hit[0] < WIKI_CACHE_SECONDS:
        return hit[1]
    wiki = Wiki(expand(w.get("path")) or Path("/nonexistent"), expand(w.get("plays_file")), expand(w.get("org_chart_file")),
                [expand(split_extra(x)[0]) for x in w.get("extra_paths") or [] if x], default_plays=defaults)
    _wiki_cache.clear()  # only the current configuration is kept
    _wiki_cache[key] = (time.monotonic(), wiki)
    return wiki


LOOP_FLAG = "personal_sources_presales_loop"
DEFAULT_PLAYS_FLAG = "personal_sources_default_plays"
BUILTIN_PLAYBOOKS_FLAG = "personal_sources_builtin_playbooks"
VERIFY_PEOPLE_FLAG = "personal_sources_verify_people"
PLAY_STATUS_FLAG = "personal_sources_play_status"


def _flag(key: str) -> bool:
    """A feature switch where no request session is at hand (the cached wiki, the playbook list)."""
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        return is_enabled(db, key)
    finally:
        db.close()


def loop_enabled(db: Session) -> bool:
    """The PreSales Loop is part of personal sources and has its own feature flag (default on)."""
    return is_enabled(db, FLAG) and is_enabled(db, LOOP_FLAG)


def _loop(cfg: Dict[str, Any]) -> PresalesLoop:
    loop_cfg = cfg.get("presales_loop") or {}
    return PresalesLoop(expand(loop_cfg.get("path")) or Path("/nonexistent"), run_review=bool(loop_cfg.get("run_review")))


def _loop_for(cfg: Dict[str, Any], db: Session) -> PresalesLoop:
    """The reader to use where a database session is at hand: with the PreSales Loop switched off it is an empty
    loop (not found, no entries), so every overview, question and status simply has nothing from it."""
    return _loop(cfg) if loop_enabled(db) else PresalesLoop(Path("/nonexistent"))


# Settings the API can neither set nor change: they make Bublex run a program or send a file's content to a
# third party. They are read from the settings file only (like pre_sync_commands, which is not in the model at all).
FILE_ONLY = {("presales_loop", "run_review"), ("monday", "token_file")}
# Settings that are paths on this computer; through the API they must stay inside the user's home folder.
PATH_KEYS = {("wiki", "path"), ("wiki", "plays_file"), ("wiki", "org_chart_file"), ("presales_loop", "path"), ("bob", "db_file")}
PATH_LIST_KEYS = {("wiki", "extra_paths"), (None, "skills_folders")}


def allowed_roots() -> List[Path]:
    """The home folder, plus any folders in BUBLEX_SOURCE_ROOTS (separated like PATH, e.g. a data drive)."""
    extra = [r for r in branding.env("SOURCE_ROOTS", "").split(os.pathsep) if r.strip()]
    return [Path(r).expanduser().resolve() for r in [str(Path.home())] + extra]


def inside_home(value: str) -> bool:
    try:
        target = Path(value).expanduser().resolve()
    except (OSError, RuntimeError):
        return False
    return any(target == root or root in target.parents for root in allowed_roots())


def check_paths(update: Dict[str, Any]) -> None:
    """422 for any path outside the home folder, so the API cannot point a reader at system files."""
    bad = []
    for section, key in PATH_KEYS:
        value = (update.get(section) or {}).get(key)
        if value and not inside_home(str(value)):
            bad.append(f"{section}.{key}")
    for section, key in PATH_LIST_KEYS:
        values = (update.get(section) or {}).get(key) if section else update.get(key)
        if any(v and not inside_home(split_extra(v)[0]) for v in values or []):
            bad.append(f"{section}.{key}" if section else key)
    if any(f.get("path") and not inside_home(str(f["path"])) for f in (update.get("documents") or {}).get("folders") or []):
        bad.append("documents.folders")
    if bad:
        raise HTTPException(status_code=422, detail=f"Paths must be inside your home folder (or BUBLEX_SOURCE_ROOTS): {', '.join(sorted(bad))}.")


def status(cfg: Dict[str, Any], db: Optional[Session] = None) -> Dict[str, Any]:
    wiki, loop = _wiki(cfg), (_loop_for(cfg, db) if db is not None else _loop(cfg))
    bob = cfg.get("bob") or {}
    # Bob is opt-in: while it is off its database is not even opened
    tasks = bob_tasks(expand(bob.get("db_file")) or Path("/nonexistent")) if bob.get("enabled") else []
    return {
        "wiki": {"found": wiki.ok, "pages": len(wiki.slugs("")), "account_pages": len(wiki.account_pages()), "people_pages": len(wiki.person_slugs()),
                 "next_actions": len(wiki.next_actions()), "plays": len(wiki.plays())},
        "presales_loop": {"found": loop.ok, "entries": len(loop.entries()), "todos": len(loop.todos()),
                          "planned": len(loop.planned()), "review_pages": len(loop.review_pages())},
        "bob": {"found": bool(tasks), "open_tasks": len(tasks)},
        "documents": documents_status(cfg),
        "monday": {"token_set": monday_token(cfg) is not None, "token_stored_in": secret_store.where(config_path().parent)},
    }


def documents_status(cfg: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.document_folders import DocumentIndex

    data = DocumentIndex(Path(cfg["_documents_index"])).load()
    folders = (cfg.get("documents") or {}).get("folders") or []
    return {"folders": len(folders), "found": [Path(str(f.get("path") or "")).expanduser().is_dir() for f in folders],
            "indexed": len(data.get("files") or {}),
            "embedded": sum(1 for f in (data.get("files") or {}).values() if f.get("embedded")),
            "updated_at": data.get("updated_at")}


MONDAY_SECRET = "monday_token"


def monday_token(cfg: Dict[str, Any]) -> Optional[str]:
    """The monday.com token: from the credential store, else from the legacy token file in the settings file."""
    from app.services.monday_source import read_token

    token = secret_store.get_secret(config_path().parent, MONDAY_SECRET)
    token_file = (cfg.get("monday") or {}).get("token_file")
    return token or (read_token(token_file) if token_file else None)


# ── schemas ──────────────────────────────────────────────────────────────────
class SourcesConfig(BaseModel):
    wiki: Optional[Dict[str, Any]] = None
    presales_loop: Optional[Dict[str, Any]] = None
    bob: Optional[Dict[str, Any]] = None
    account_map: Optional[Dict[str, int]] = None
    account_aliases: Optional[Dict[str, List[str]]] = None
    ask: Optional[Dict[str, str]] = None
    owner_person_id: Optional[int] = None
    topics: Optional[List[Dict[str, Any]]] = None
    skills_folders: Optional[List[str]] = None
    playbook_skills: Optional[List[str]] = None
    news: Optional[Dict[str, Any]] = None
    monday: Optional[Dict[str, Any]] = None
    schedule: Optional[Dict[str, Any]] = None  # pre_sync_commands is deliberately not here: file only
    documents: Optional[Dict[str, Any]] = None

    @field_validator("schedule")
    @classmethod
    def _valid_schedule(cls, v: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        from app.services.personal_sources_schedule import DAYS

        if v is None:
            return v
        if "day" in v and str(v["day"]).lower() not in DAYS + ["daily"]:
            raise ValueError("schedule.day must be a weekday (monday..sunday) or daily")
        if "time" in v and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(v["time"])):
            raise ValueError("schedule.time must be HH:MM, e.g. 06:00")
        if "enabled" in v and not isinstance(v["enabled"], bool):
            raise ValueError("schedule.enabled must be true or false")
        return v

    @field_validator("account_map")
    @classmethod
    def _valid_map(cls, v: Optional[Dict[str, int]]) -> Optional[Dict[str, int]]:
        if v is not None and any(i < -1 or not k.strip() or len(k) > 300 for k, i in v.items()):
            raise ValueError("account_map: a source account name -> a Bublex account id, or -1 for never")
        return v

    @field_validator("account_aliases")
    @classmethod
    def _valid_aliases(cls, v: Optional[Dict[str, List[str]]]) -> Optional[Dict[str, List[str]]]:
        if v is None:
            return v
        if len(v) > 500 or any(not k.strip() or len(k) > 60 or len(longs) > 20 or any(not x.strip() or len(x) > 60 for x in longs)
                               for k, longs in v.items()):
            raise ValueError("account_aliases: up to 500 short forms, each with up to 20 names of at most 60 characters")
        return {k.strip().lower(): [x.strip().lower() for x in longs] for k, longs in v.items()}

    @field_validator("ask")
    @classmethod
    def _valid_ask(cls, v: Optional[Dict[str, str]]) -> Optional[Dict[str, str]]:
        if v is not None and (set(v) - {"team", "role"} or any(len(str(x)) > 60 for x in v.values())):
            raise ValueError("ask: team and role, each at most 60 characters")
        return v

    @field_validator("news")
    @classmethod
    def _https_feeds(cls, v: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        bad = [f.get("url") for f in (v or {}).get("feeds") or [] if not str(f.get("url") or "").startswith("https://")]
        if bad:
            raise ValueError(f"feeds must use https: {', '.join(map(str, bad))[:200]}")
        return v


class AskTurn(BaseModel):
    question: str = Field(max_length=500)
    answer: str = Field(default="", max_length=4000)


class AskRequest(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    history: List[AskTurn] = Field(default_factory=list, max_length=20)  # earlier turns of the conversation, oldest first


class PlaybookRequest(BaseModel):
    skill: str = Field(min_length=1, max_length=120)
    request: str = Field(default="", max_length=12000)  # a pasted demo page or one-pager fits, with the form fields
    save: bool = False


class ActivityImportRequest(BaseModel):
    text: str = Field(min_length=2, max_length=500000)
    dry_run: bool = True


class SyncRequest(BaseModel):
    sources: Optional[List[str]] = Field(default=None, description="wiki, presales_loop, bob; default: all enabled")
    dry_run: bool = True


# ── endpoints ────────────────────────────────────────────────────────────────
@router.get("/personal-sources")
def get_personal_sources(db: Session = Depends(get_db)) -> Dict[str, Any]:
    enabled = is_enabled(db, FLAG)
    cfg = load_config()
    return {"enabled": enabled, "config": cfg, "status": status(cfg, db) if enabled else None, "config_file": str(config_path())}


@router.put("/personal-sources")
def update_personal_sources(body: SourcesConfig, db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    update = body.model_dump(exclude_unset=True)
    check_paths(update)
    cfg = load_config()
    kept = {(sec, key): (cfg.get(sec) or {}).get(key) for sec, key in FILE_ONLY}
    for key, value in update.items():
        if isinstance(value, dict) and isinstance(cfg.get(key), dict) and key not in ("account_map", "account_aliases"):
            cfg[key].update(value)
        else:
            cfg[key] = value
    for (sec, key), value in kept.items():  # whatever the request said, file-only settings stay as they were
        section = cfg.setdefault(sec, {}) if isinstance(cfg.get(sec), dict) or cfg.get(sec) is None else None
        if section is None:
            continue
        if value is None:
            section.pop(key, None)
        else:
            section[key] = value
    save_config(cfg)
    return {"enabled": True, "config": cfg, "status": status(cfg, db), "config_file": str(config_path())}


class TokenRequest(BaseModel):
    token: str = Field(min_length=8, max_length=2000)


@router.put("/personal-sources/monday/token")
def set_monday_token(body: TokenRequest, db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Store the monday.com API token. It is written to the credential store and never returned by any endpoint."""
    _require_enabled(db)
    token = body.token.strip()
    if any(c.isspace() for c in token):
        raise HTTPException(status_code=422, detail="A monday.com token is one line without spaces.")
    return {"token_set": True, "stored_in": secret_store.set_secret(config_path().parent, MONDAY_SECRET, token)}


@router.delete("/personal-sources/monday/token")
def delete_monday_token(db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    secret_store.delete_secret(config_path().parent, MONDAY_SECRET)
    return {"token_set": monday_token(load_config()) is not None}


@router.post("/personal-sources/monday/test")
def test_monday_token(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Check the stored token with one read-only query; returns the monday.com user's name."""
    from app.services.monday_source import make_client

    _require_enabled(db)
    token = monday_token(load_config())
    if not token:
        return {"ok": False, "error": "No token saved yet."}
    try:
        me = make_client(token, timeout=20)("query { me { name } }", {})["me"]
    except Exception as exc:
        return {"ok": False, "error": f"monday.com did not accept the token ({type(exc).__name__})."}
    return {"ok": True, "name": (me or {}).get("name")}


@router.post("/personal-sources/sync")
def sync_personal_sources(body: SyncRequest, db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    unknown = [s for s in body.sources or [] if s not in SOURCES]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown source(s): {', '.join(unknown)}")
    from app.services.personal_sources_sync import SyncBusy

    try:
        return run_sync(db, build_sync_config(db), body.sources, body.dry_run)
    except SyncBusy as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.get("/personal-sources/presales-loop")
def get_presales_loop(db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    if not is_enabled(db, LOOP_FLAG):
        raise HTTPException(status_code=403, detail="The PreSales Loop is switched off (Settings → Admin → Features).")
    return _loop(load_config()).summary(with_review=True)


def account_wiki(db: Session, account_id: int) -> Dict[str, Any]:
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise ValueError("Account not found")
    cfg = load_config()
    wiki = _wiki(cfg)
    if not wiki.ok:
        return {"found": False, "reason": "No wiki folder is configured (Settings → My sources)."}
    mapped = {v: k for k, v in (cfg.get("account_map") or {}).items() if wiki.page(str(k)) and wiki.is_account(str(k))}
    pages = wiki.account_pages()
    slug = mapped.get(account.id)
    if not slug:
        hit = match_account(account.name, pages, cfg.get("account_aliases"), name_of=lambda p: p["title"])
        slug = hit["slug"] if hit else None
    if not slug:
        return {"found": False, "reason": f"No wiki page matches {account.name}."}
    org = wiki.org_titles()
    known = {c.name: c.id for c in db.query(CustomerModel).all()}

    def person(name: str, org_name: Optional[str] = None) -> Dict[str, Any]:
        return {"name": name, "org": org_name, "unit_title": org.get(name), "customer_id": known.get(name)}

    w = cfg.get("wiki") or {}
    with_people = belongs_to(w.get("org_chart_account") or w.get("plays_account"), account.name, slug, cfg.get("account_aliases"))
    plays = [{"play": play.get("name"), "label": g.get("label"), "why": g.get("why"),
              "people": [person(n) for n in g.get("people", [])] if (with_people or play.get("account")) else []}
             for play in wiki.plays_for(account.name, slug, cfg.get("account_aliases"))
             if with_people or play.get("account")  # the groups are one customer's org chart: only that account
             for g in play.get("groups", [])]
    return {"found": True, "slug": slug, "title": wiki.title(slug), "markdown": wiki.plain(wiki.text(slug)),
            "people": [person(p["name"], p["org"]) for p in wiki.people_of(slug)], "plays": plays}


def wiki_pages(query: str = "") -> Dict[str, Any]:
    wiki = _wiki(load_config())
    if not wiki.ok:
        return {"found": False, "pages": []}
    return {"found": True, "pages": wiki.search(query) if query.strip() else wiki.pages()}


def _check_notes(rep: Dict[str, Any]) -> List[str]:
    """What the folder check means, in plain sentences (shown in the settings and returned to MCP clients)."""
    def n(count: int, one: str, many: str) -> str:
        return f"{count} {one if count == 1 else many}"

    notes = []
    if rep["account_pages"]:
        notes.append(f"{n(rep['account_pages'], 'account page is', 'account pages are')} matched to your accounts by name; a sync adds "
                     "one note per account page, its people as contacts and the next actions as activities.")
    else:
        notes.append("No account pages: a sync adds no notes, contacts or activities. That is right for a knowledge wiki.")
    for folder in rep["folders"]:
        if folder["kind"] == "knowledge":
            notes.append(f"\"{folder['name']}\" is a knowledge folder (no account or people pages): its {n(folder['pages'], 'page', 'pages')} "
                         "can be used for questions on every account, unless a page names another customer.")
        elif rep["for_every_account"]:
            notes.append(f"\"{folder['name']}\" has account pages: its pages about no single account are used for another account "
                         "only when they are topic pages (type theme, topic, session, series, product, initiative) or name that account.")
    links = rep["links"]
    if links["missing"]:
        notes.append(f"{n(links['missing'], 'link points', 'links point')} to a page that is not in the folder; such a link is shown as plain text.")
    if rep["same_name"]["names"]:
        notes.append(f"{n(rep['same_name']['names'], 'file name is', 'file names are')} used more than once. Every page is read; "
                     "the one nearest to the top of the folder keeps the short name, the others are known by folder and name.")
    if rep["unread_count"]:
        notes.append(f"{n(rep['unread_count'], 'file was', 'files were')} left out: another wiki folder has a page with the same name and path.")
    if rep["meta_pages"]:
        notes.append(f"{n(rep['meta_pages'], 'index, log, home or source page is', 'index, log, home or source pages are')} shown in the Wiki but not used in answers.")
    return notes


def wiki_check() -> Dict[str, Any]:
    """The folder check: what Bublex reads in the configured wiki folders right now. Reads the folders again
    (not the copy kept for a minute) and writes nothing."""
    cfg = load_config()
    w = cfg.get("wiki") or {}
    if not (w.get("path") or "").strip() and not [x for x in w.get("extra_paths") or [] if x]:
        return {"found": False, "reason": "No wiki folder is chosen yet."}
    wiki = _wiki(cfg, fresh=True)
    if not wiki.ok:
        return {"found": False, "reason": "No markdown pages (.md files) were found in the wiki folder."}
    rep = wiki.check([split_extra(x)[1] for x in w.get("extra_paths") or [] if x], w.get("org_chart_account") or w.get("plays_account"))
    rep["notes"] = _check_notes(rep)
    return rep


def wiki_search(db: Session, query: str = "", account_id: Optional[int] = None, account_ids: Optional[List[int]] = None,
                include_private: bool = False, limit: int = 10) -> Dict[str, Any]:
    """Wiki pages by words and by meaning, each with a passage (see ``services/wiki_search``). With ``account_id``
    only the pages that may be used for that account; without a query the pages that may be listed."""
    from app.services import wiki_search as service

    cfg = load_config()
    return service.search(db, cfg, _wiki(cfg), query, account_id=account_id, account_ids=account_ids,
                          include_private=include_private, limit=limit, loop=_loop_for(cfg, db) if account_id is not None else None)


def obsidian_vault(path: Any) -> Optional[str]:
    """The Obsidian vault a file is in: the nearest folder above it that holds ``.obsidian``, else None."""
    from pathlib import Path

    try:
        for folder in Path(path).resolve().parents:
            if (folder / ".obsidian").is_dir():
                return str(folder)
    except OSError:
        pass
    return None


def obsidian_url(path: Any) -> Optional[str]:
    """``obsidian://open?path=...`` for a file inside an Obsidian vault, else None. Opening the link starts Obsidian
    on that note; Bublex itself writes nothing."""
    from pathlib import Path

    return "obsidian://open?path=" + quote(str(Path(path).resolve()), safe="") if obsidian_vault(path) else None


def obsidian_config_files() -> List[Any]:
    """Where Obsidian keeps its list of vaults on this computer: macOS, then Linux (``obsidian.json``)."""
    from pathlib import Path

    home = Path.home()
    return [home / "Library" / "Application Support" / "obsidian" / "obsidian.json", home / ".config" / "obsidian" / "obsidian.json"]


def obsidian_vault_known(path: Any) -> Optional[bool]:
    """Does Obsidian on this computer know a vault that holds this file? ``obsidian://open?path=`` only opens a note
    of a vault Obsidian has opened before; for any other folder Obsidian answers "Vault not found" (#102).
    True or False from Obsidian's own vault list, None when that list is not there (Obsidian not installed, a
    container) or cannot be read. Only reads the list; nothing is written."""
    import json
    from pathlib import Path

    try:
        file = Path(path).resolve()
    except OSError:
        return None
    for config in obsidian_config_files():
        try:
            data = json.loads(Path(config).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        vaults = data.get("vaults") if isinstance(data, dict) else None
        if not isinstance(vaults, dict):
            continue
        for vault in vaults.values():
            folder = vault.get("path") if isinstance(vault, dict) else None
            if not isinstance(folder, str) or not folder:
                continue
            try:
                if file.is_relative_to(Path(folder).expanduser().resolve()):
                    return True
            except OSError:
                continue
        return False
    return None


def wiki_page(db: Session, slug: str, for_account: Optional[int] = None, include_private: bool = False,
              notes_limit: int = 50) -> Dict[str, Any]:
    """One wiki page with links that open other wiki pages (``/wiki/<slug>``), its backlinks and,
    for an account page, the matching Bublex account. A page that shares its file name with another one is
    known by its path below the wiki folder (``topics/Kafka``). With ``for_account`` (the Account Bubbler, MCP)
    the page must be one that may be used for that account, a page about no single account comes without its
    lines about other customers, and only such pages are listed as backlinks.

    ``named_in``: the products and tags whose wiki page this is and the notes that name them (``services/wiki_topics``);
    notes of personal accounts only with ``include_private``, with ``for_account`` only that account's notes."""
    from app.services.wiki_topics import notes_naming

    cfg = load_config()
    wiki = _wiki(cfg)
    if not wiki.page(slug):
        raise ValueError("Wiki page not found")
    if for_account is not None:
        from app.services.account_brief import AccountContext

        account = db.query(AccountModel).filter(AccountModel.id == int(for_account)).first()
        if account is None:
            raise ValueError("Account not found")
        ctx = AccountContext(db, account, cfg, wiki, _loop_for(cfg, db))
        if not ctx.relevant(slug, ""):
            raise ValueError("This wiki page is not available for this account: it is about another customer or names one.")
        return {"slug": slug, "title": wiki.title(slug), "type": wiki.page_type(slug), "path": f"{wiki.path(slug)}.md",
                "modified": wiki.modified(slug), "markdown": ctx.page_text(slug), "url": f"/wiki/{quote(slug, safe='')}",
                "backlinks": [b for b in wiki.backlinks(slug) if ctx.relevant(b["slug"], "")],
                "account_id": account.id if wiki.is_account(slug) else None,
                "named_in": notes_naming(db, cfg, wiki, slug, account_id=account.id, limit=notes_limit)}
    account_id = None
    if wiki.is_account(slug):
        mapped = (cfg.get("account_map") or {}).get(slug)
        if mapped == -1:
            account_id = None
        elif mapped:
            account_id = int(mapped)
        else:
            hit = match_account(wiki.title(slug), db.query(AccountModel).all(), cfg.get("account_aliases"))
            account_id = hit.id if hit else None
    link = obsidian_url(wiki.page(slug))
    return {"slug": slug, "title": wiki.title(slug), "type": wiki.page_type(slug), "path": f"{wiki.path(slug)}.md",
            "modified": wiki.modified(slug),
            # page names often have spaces ("Kim Lee"): an encoded link stays a markdown link
            "markdown": wiki.linked(wiki.text(slug), lambda s: f"/wiki/{quote(s, safe='')}", slug, picture_href=picture_url),
            "backlinks": wiki.backlinks(slug), "account_id": account_id, "url": f"/wiki/{quote(slug, safe='')}",
            "obsidian_url": link, "obsidian_vault": obsidian_vault(wiki.page(slug)),
            "obsidian_vault_known": obsidian_vault_known(wiki.page(slug)) if link else None,
            "named_in": notes_naming(db, cfg, wiki, slug, include_private=include_private, limit=notes_limit)}


def wiki_topics(db: Session) -> Dict[str, Any]:
    """The products and tags that have a wiki page (``services/wiki_topics``)."""
    from app.services import wiki_topics as service

    cfg = load_config()
    return service.topics(db, cfg, _wiki(cfg))


def picture_url(root: int, rel: str) -> str:
    """The address of a picture inside wiki folder ``root`` (0 = the main folder) for the reader."""
    return f"/api/personal-sources/wiki/files/{root}/{quote(rel)}"


def source_accounts(cfg: Dict[str, Any], wiki: Wiki, loop: PresalesLoop) -> List[Tuple[str, str, str]]:
    """(key, title, source) of every account the sources name: wiki account pages, PreSales Loop accounts and
    monday.com board accounts (fixed per board, or the values of the board's account column in the cache)."""
    out: List[Tuple[str, str, str]] = [(s, re.sub(r"^\w+:\s*", "", wiki.title(s)).strip() or s, "wiki") for s in wiki.account_slugs()]
    if loop.ok:
        names = {e.get("account") for e in loop.entries()} | {p.get("account") for p in loop.planned()} | {t.get("account") for t in loop.todos()}
        out += [(n, n, "presales_loop") for n in sorted(n for n in names if n and n.lower() != "internal")]
    boards = (cfg.get("monday") or {}).get("boards") or []
    names = {str(b["account"]) for b in boards if b.get("account")}
    columns = {str(b.get("id")): b.get("account_column") for b in boards if b.get("account_column")}
    if columns:
        from app.services.monday_source import MondayCache

        for board in MondayCache(monday_path()).load().get("boards") or []:
            col = columns.get(str(board.get("id")))
            names |= {(i.get("columns", {}).get(col) or "").split(",")[0].strip() for i in board.get("items") or []} if col else set()
    out += [(n, n, "monday") for n in sorted(n for n in names if n)]
    return out


def account_matches(db: Session) -> Dict[str, Any]:
    cfg = load_config()
    accounts = db.query(AccountModel).order_by(AccountModel.name).all()
    amap, aliases = cfg.get("account_map") or {}, cfg.get("account_aliases")
    by_id = {a.id: a for a in accounts}
    rows, seen = [], set()
    for key, title, source in source_accounts(cfg, _wiki(cfg), _loop_for(cfg, db)):
        if (source, key) in seen:
            continue
        seen.add((source, key))
        mapped = amap.get(key, amap.get(title))
        auto = match_account(title, accounts, aliases)
        if mapped == -1:
            state = "skipped"
        elif mapped is not None and int(mapped) in by_id:
            state = "mapped"
        else:
            mapped, state = None, ("auto" if auto else "unmatched")
        rows.append({"key": key, "title": title, "source": source, "mapped": mapped,
                     "auto": {"id": auto.id, "name": auto.name} if auto else None, "state": state})
    return {"accounts": [{"id": a.id, "name": a.name} for a in accounts], "sources": rows}


@router.get("/personal-sources/account-matches")
def get_account_matches(db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    return account_matches(db)


@router.get("/personal-sources/wiki/pages")
def get_wiki_pages(q: str = "", db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    return wiki_pages(q)


@router.get("/personal-sources/wiki/check")
def get_wiki_check(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """What Bublex reads in the wiki folders: pages by type, links found and missing, files with the same name."""
    _require_enabled(db)
    return wiki_check()


@router.get("/personal-sources/wiki/search")
def get_wiki_search(q: str = Query("", max_length=200), account_id: Optional[int] = None, account_ids: Optional[str] = None,
                    include_private: bool = False, limit: int = Query(10, ge=1, le=50),
                    db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Wiki pages by words and by meaning, each with a passage and why it matched (``match``: title, words,
    some_words, meaning). ``account_ids`` (comma-separated): pages of these accounts and pages about no single
    account. ``account_id``: only pages that may be used for that account's answers. Pages about a personal
    account are left out unless ``include_private`` (or the account is named)."""
    _require_enabled(db)
    try:
        ids = [int(part) for part in (account_ids or "").split(",") if part.strip()]
    except ValueError:
        raise HTTPException(status_code=422, detail="account_ids must be numbers separated by commas")
    try:
        return wiki_search(db, q, account_id=account_id, account_ids=ids, include_private=include_private, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/personal-sources/wiki/topics")
def get_wiki_topics(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """The products (Settings -> Product highlights) and tags in use whose name matches the title of a general wiki
    page (the rules of account names): a product pill or tag with a match opens that page."""
    _require_enabled(db)
    return wiki_topics(db)


@router.get("/personal-sources/wiki/pages/{slug:path}")
def get_wiki_page(slug: str, account_id: Optional[int] = None, include_private: bool = False,
                  db: Session = Depends(get_db)) -> Dict[str, Any]:
    """One wiki page. ``account_id``: only when the page may be used for that account (else 404), without the
    lines about other customers. ``named_in`` lists the notes that name the page's product or tag; notes of personal
    accounts only with ``include_private``."""
    _require_enabled(db)
    try:
        return wiki_page(db, slug, for_account=account_id, include_private=include_private)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/personal-sources/wiki/files/{root}/{path:path}")
def get_wiki_file(root: int, path: str, db: Session = Depends(get_db)) -> FileResponse:
    """A picture from inside a wiki folder (``root``: 0 = the main folder, n = the n-th extra folder), read-only.
    Anything outside the folder, hidden files, files that are no picture and pictures over 20 MB answer 404."""
    _require_enabled(db)
    file = _wiki(load_config()).picture_file(root, path)
    if file is None:
        raise HTTPException(status_code=404, detail="No picture with this path inside the wiki folders")
    return FileResponse(file, media_type=PICTURE_TYPES[file.suffix.lower()], headers={
        "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff",
        # an SVG opened on its own must not run scripts on Bublex's address
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox"})


def _account_or_404(db: Session, account_id: int) -> AccountModel:
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    return account


def account_overview(db: Session, account: AccountModel) -> Dict[str, Any]:
    from app.services.account_brief import overview
    from app.services.monday_source import Columns, MondayCache, summarize_for_account

    cfg = load_config()
    data = overview(db, account, cfg, _wiki(cfg), _loop_for(cfg, db))
    if not is_enabled(db, PLAY_STATUS_FLAG):
        for p in data["plays"]:
            p.pop("status", None)
    if is_enabled(db, "personal_sources_monday"):
        cache = MondayCache(monday_path()).load()
        board_accounts = {str(b.get("id")): b.get("account") for b in (cfg.get("monday") or {}).get("boards") or [] if b.get("account")}
        data["monday"] = {"fetched_at": cache.get("fetched_at"), "groups": summarize_for_account(cache, account.name, board_accounts,
                                                                                                    cols=Columns((cfg.get("monday") or {}).get("columns"), team=(cfg.get("ask") or {}).get("team")))}
    return data


def ask_account(db: Session, account: AccountModel, question: str, history: Optional[List[Dict[str, str]]] = None) -> Dict[str, Any]:
    from app.services.account_brief import ask

    cfg = load_config()
    if is_enabled(db, "personal_sources_news"):  # next-action and news questions use the matched news
        cfg["_news_cache"] = str(news_path())
        ensure_news_cache(cfg)
    return ask(db, account, cfg, _wiki(cfg), _loop_for(cfg, db), question, history=history)


def ensure_news_cache(cfg: Dict[str, Any], get=None) -> None:
    """Download the configured feeds when the cache is missing or older than ``max_age_hours``, so a question does not
    have to wait for someone to open the account's news first. Only the user's own feeds are fetched (https, public
    hosts); a failure is logged and the question is answered without news."""
    from app.services.news_feeds import NewsCache

    news_cfg = cfg.get("news") or {}
    feeds = news_cfg.get("feeds") or []
    if not feeds:
        return
    try:
        NewsCache(news_path()).update(feeds, float(news_cfg.get("max_age_hours") or 6), get=get)
    except Exception as exc:
        logger.info("news refresh for a question failed: %s", exc)


@router.get("/personal-sources/accounts/{account_id}/overview")
def get_account_overview(account_id: int, db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    return account_overview(db, _account_or_404(db, account_id))


@router.post("/personal-sources/accounts/{account_id}/ask")
def post_account_question(account_id: int, body: AskRequest, db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    from app.services.playbooks import ModelUnavailable

    account = _account_or_404(db, account_id)
    try:
        return ask_account(db, account, body.question, [t.model_dump() for t in body.history])
    except ModelUnavailable as exc:  # Ollama down or slow: say so; real bugs stay a 500 in the log
        raise HTTPException(status_code=503, detail=f"The local model did not answer: {exc}")


def playbook_list(all_skills: bool = False) -> List[Dict[str, Any]]:
    """The playbooks: the chosen skills (``playbook_skills``), or every skill found when none is chosen.
    ``all_skills`` lists every skill found, with ``selected``, for the settings page."""
    from app.services.playbooks import list_skills, skill_folders

    cfg = load_config()
    chosen = set(cfg.get("playbook_skills") or [])
    rows = [{"name": s["name"], "description": s["description"], "form": s.get("form", "meeting"), "selected": not chosen or s["name"] in chosen}
            for s in list_skills(skill_folders(dict(cfg, builtin_skills=cfg.get("builtin_skills", True) is not False and _flag(BUILTIN_PLAYBOOKS_FLAG))))]
    return rows if all_skills else [{k: r[k] for k in ("name", "description", "form")} for r in rows if r["selected"]]


def run_playbook(db: Session, account: AccountModel, skill_name: str, request: str = "", save: bool = False, chat=None) -> Dict[str, Any]:
    """Apply one of the user's skills to the account with the local model; optionally keep the result as a note."""
    from datetime import date

    from app.services.account_brief import AccountContext, overview, retrieve
    from app.services.playbooks import account_facts, build_prompt, list_skills, skill_folders

    cfg = load_config()
    skill = next((s for s in list_skills(skill_folders(dict(cfg, builtin_skills=cfg.get("builtin_skills", True) is not False and _flag(BUILTIN_PLAYBOOKS_FLAG)))) if s["name"] == skill_name), None)
    if not skill:
        raise ValueError(f"No skill named {skill_name!r} in the skill folders (Settings → My sources)")
    wiki, loop = _wiki(cfg), _loop_for(cfg, db)
    brief = overview(db, account, cfg, wiki, loop)
    ctx = AccountContext(db, account, cfg, wiki, loop)
    found = retrieve(ctx, request if request.strip() else skill["description"])  # the seller's request decides what is relevant
    contacts = [{"name": c.name, "title": c.title or ""} for c in account.assigned_customers or []]
    wiki_text = wiki.plain(wiki.text(ctx.slug))[:3000] if ctx.slug else ""
    team = [p.name for p in account.assigned_persons or []]
    prompt = build_prompt(skill, account.name, request, account_facts(brief, found, contacts, wiki_text, team), cfg)
    if chat is None:
        from app.services.playbooks import generate as chat
    output = chat(prompt)
    checked: List[Dict[str, str]] = []
    if _flag(VERIFY_PEOPLE_FLAG):  # the model sometimes gives a person somebody else's unit and title
        from app.services.account_brief import org_people
        from app.services.people_check import directory, footnote, verify_people

        known = directory(org_people(wiki) if ctx.has_org else [], contacts)
        output, checked = verify_people(output, known, others=team)
        output += footnote(checked)
    note_id = None
    if save:
        from app.api import mcp

        body = f"{output.strip()}\n\n---\nPlaybook: {skill['name']}" + (f" · Request: {request.strip()}" if request.strip() else "")
        note_id = mcp._create_note(db, {"account_id": account.id, "title": f"Playbook · {skill['name']} · {date.today().isoformat()}",
                                        "content": body, "tags": ["playbook", skill["name"]], "meeting_type": "internal"})["note"]["id"]
    return {"skill": skill["name"], "request": request, "output": output, "note_id": note_id, "checked_people": checked,
            "wiki_pages": [{k: w[k] for k in ("slug", "title")} for w in found.get("wiki_pages", [])]}


@router.get("/personal-sources/playbooks")
def get_playbooks(all: bool = False, db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    return {"playbooks": playbook_list(all_skills=all)}


@router.post("/personal-sources/accounts/{account_id}/playbook")
def post_playbook(account_id: int, body: PlaybookRequest, db: Session = Depends(get_db)) -> Dict[str, Any]:
    from app.services.playbooks import ModelUnavailable

    _require_enabled(db)
    account = _account_or_404(db, account_id)
    try:
        return run_playbook(db, account, body.skill, body.request, body.save)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ModelUnavailable as exc:
        raise HTTPException(status_code=503, detail=f"The local model did not answer: {exc}")


def monday_path() -> Path:
    return config_path().with_name("personal_sources_monday.json")


def news_path() -> Path:
    return config_path().with_name("personal_sources_news.json")


def account_news(db: Session, account: AccountModel, refresh: bool = False, get=None, cached_only: bool = False) -> Dict[str, Any]:
    """Feed items matched to the account's plays and topics. Downloads only while the flag is on and the cache is
    older than ``max_age_hours`` or lacks a feed (or ``refresh``); never with ``cached_only`` (MCP).
    ``account_feeds`` counts the feeds that apply to this account (its own and those for all accounts), also while the
    flag is off, so an empty answer can say what is missing."""
    from app.services.account_brief import AccountContext, topic_terms
    from app.services.news_feeds import NewsCache, match_for_account

    cfg = load_config()
    news_cfg = cfg.get("news") or {}
    feeds = news_cfg.get("feeds") or []
    account_feeds = sum(1 for f in feeds if {"*", account.name} & set(f.get("accounts") or ["*"]))
    if not is_enabled(db, "personal_sources_news"):
        return {"enabled": False, "account_feeds": account_feeds, "reason": "News feeds are switched off (Settings → Admin → Features)."}
    if not feeds:
        return {"enabled": True, "account_feeds": 0, "reason": "No feeds set (Settings → My sources → News feeds).", "plays": {}, "customer": [], "ibm_and_partners": []}
    cache = NewsCache(news_path())
    if not cached_only:
        cache.update(feeds, float(news_cfg.get("max_age_hours") or 6), force=refresh, get=get)
    data = cache.view(feeds)
    ctx = AccountContext(db, account, cfg, _wiki(cfg), _loop_for(cfg, db))
    matched = match_for_account(data.get("items") or [], account.name, ctx.plays, topic_terms(db, cfg, ctx.plays))
    return {"enabled": True, "account_feeds": account_feeds, "fetched_at": data.get("fetched_at"), "errors": data.get("errors") or [],
            "sources": [f.get("name") or f.get("url") for f in feeds], **matched}


def all_news(db: Session, refresh: bool = False, q: str = "", include_private: bool = False, limit: int = 100, get=None) -> Dict[str, Any]:
    """The newest headlines of all feeds, each with the accounts it is about. Answers from the cache; only ``refresh``
    downloads. ``outdated`` says that a refresh would bring something new. Archived and (unless ``include_private``)
    personal accounts and their feeds are left out."""
    from app.services.news_feeds import NewsCache, latest_news

    news_cfg = load_config().get("news") or {}
    feeds = news_cfg.get("feeds") or []
    max_age = float(news_cfg.get("max_age_hours") or 6)
    if not is_enabled(db, "personal_sources_news"):
        return {"enabled": False, "reason": "News feeds are switched off (Settings → Admin → Features).", "items": [], "total": 0}
    if not feeds:
        return {"enabled": True, "reason": "No feeds set (Settings → My sources → News feeds).", "items": [], "total": 0}
    cache = NewsCache(news_path())
    if refresh:
        cache.update(feeds, max_age, force=True, get=get)
    accounts = db.query(AccountModel).all()
    shown = [a for a in accounts if a.archived_at is None and (include_private or not a.is_personal)]
    hidden = {a.name for a in accounts} - {a.name for a in shown}
    feeds_shown = [f for f in feeds if not (f.get("accounts") and all(a in hidden for a in f["accounts"]))]
    data = cache.view(feeds_shown)
    items = latest_news(data["items"], shown, hidden)
    words = q.lower().split()
    if words:
        items = [i for i in items if all(w in " ".join([i["title"], i["summary"] or "", i["source"], *(a["name"] for a in i["accounts"])]).lower()
                                         for w in words)]
    return {"enabled": True, "fetched_at": data["fetched_at"], "outdated": cache.outdated(feeds, max_age), "errors": data["errors"],
            "sources": [f.get("name") or f.get("url") for f in feeds_shown], "items": items[:limit], "total": len(items)}


class FeedCheck(BaseModel):
    url: str = Field(min_length=1, max_length=2000)


def check_feed(url: str, get=None) -> Dict[str, Any]:
    """Try one feed the way the sync would fetch it (https only, public host, size limit, no DOCTYPE) and say whether
    it can be read. For a web page, the feeds it names in its head are tried and the first readable one is returned as
    ``feed_url``. Only our own short messages are returned, plus the newest headline."""
    from app.services.news_feeds import download, feed_links, parse_feed

    get = get or download
    url = url.strip()
    if not url.startswith("https://"):
        return {"ok": False, "error": "Only https feeds are fetched."}

    def read(address: str) -> Tuple[Dict[str, Any], bytes]:
        data = b""
        try:
            data = get(address)
            items = parse_feed(data, address)
        except ValueError as exc:  # our own messages
            return {"ok": False, "error": str(exc)[:200]}, data
        except Exception as exc:  # network, DNS, TLS, timeout: the type is enough
            return {"ok": False, "error": f"Could not be fetched ({type(exc).__name__})."}, data
        if not items:
            return {"ok": False, "error": "Reachable and valid XML, but it has no items. Is this an RSS or Atom feed?"}, data
        first = items[0]
        return {"ok": True, "items": len(items), "latest_title": (first.get("title") or "")[:160], "latest_date": first.get("date")}, data

    result, data = read(url)
    if result["ok"]:
        return result
    links = feed_links(data, url)
    for link in links:
        found, _ = read(link)
        if found["ok"]:
            return {**found, "feed_url": link}
    if b"<html" in data[:5000].lower():
        return {"ok": False, "error": "This is a web page, and the feed it names could not be read." if links
                else "This is a web page, and it does not name an RSS or Atom feed."}
    return result


@router.post("/personal-sources/news/check")
def check_news_feed(body: FeedCheck, db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Pre-check a feed URL in Settings → My sources → News feeds before it is added. One request to that URL."""
    _require_enabled(db)
    if not is_enabled(db, "personal_sources_news"):
        raise HTTPException(status_code=403, detail="News feeds are switched off (Settings → Admin → Features).")
    return check_feed(body.url)


@router.get("/personal-sources/news")
def get_all_news(refresh: bool = False, q: str = Query("", max_length=200), include_private: bool = False,
                 limit: int = Query(100, ge=1, le=500), db: Session = Depends(get_db)) -> Dict[str, Any]:
    """The newest headlines of all feeds with the accounts they are about. ``q``: words in the headline, summary, source
    or account name. Answers from the cache; ``refresh`` downloads the feeds."""
    _require_enabled(db)
    return all_news(db, refresh, q, include_private, limit)


@router.get("/personal-sources/accounts/{account_id}/news")
def get_account_news(account_id: int, refresh: bool = False, db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    return account_news(db, _account_or_404(db, account_id), refresh)


@router.get("/personal-sources/schedule")
def get_schedule(db: Session = Depends(get_db)) -> Dict[str, Any]:
    from datetime import datetime

    from app.services.personal_sources_schedule import load_status, next_slot

    _require_enabled(db)
    cfg = load_config()
    sched = cfg.get("schedule") or {}
    from app.services.personal_sources_schedule import _lock

    nxt = next_slot(sched, datetime.now()) if sched.get("enabled") else None
    status = load_status(config_path())
    status["running"] = _lock.locked()  # the lock is the truth; a "running" left in the file after a crash is stale
    return {"schedule": sched, "next_run": nxt.isoformat(timespec="minutes") if nxt else None,
            "pre_sync_commands": cfg.get("pre_sync_commands") or [], "status": status}


@router.post("/personal-sources/schedule/run")
def run_schedule_now(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Start the pre-sync commands and the sync now, in the background; poll GET /personal-sources/schedule."""
    from app.services.personal_sources_schedule import start_in_background

    _require_enabled(db)
    if not start_in_background("manual"):
        raise HTTPException(status_code=409, detail="A sync is already running.")
    return {"started": True}


@router.post("/personal-sources/activities/import")
def import_activities(body: ActivityImportRequest, db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Pasted activities (JSON in the PreSales Loop ledger format) -> activity notes on their accounts."""
    from app.services.activity_import import run_import

    from app.services.personal_sources_sync import SyncBusy

    _require_enabled(db)
    try:
        return run_import(db, body.text, body.dry_run, build_sync_config(db))
    except SyncBusy as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.get("/personal-sources/accounts/{account_id}/wiki")
def get_account_wiki(account_id: int, db: Session = Depends(get_db)) -> Dict[str, Any]:
    _require_enabled(db)
    try:
        return account_wiki(db, account_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
