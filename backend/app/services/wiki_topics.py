"""
Products and tags linked to wiki pages (issue #100)
===================================================

Notes name products (Settings -> Product highlights, the sky-blue pills) and carry tags. A wiki often has a page for
exactly that product or topic. This module finds that page and, the other way round, the notes that name it.

* **Which page.** A product name or a tag is matched to the *title* of a wiki page with the rules account names use
  (``match_account``): the words of one contain the words of the other, upper and lower case, accents, legal forms and
  the ``account_aliases`` of the settings do not matter; the same words beat a longer title, a title that holds every
  word of the name beats one that holds only some of them (product *Kafka Connect*: the page *Kafka Connect setup*
  before a page *Kafka*), then the shortest title wins, and product, feature and topic pages come before other pages. Works for any markdown folder: the title is the
  first heading, else ``title:``, else the file name. A name made only of numbers or single characters (a tag
  ``2026``) never links to a page.
* **Only general pages.** A page about one account (an account or person page, or a page that belongs to one
  customer by its property, folder or links) is never the page of a product or tag, so a customer's page and a
  personal account's page are never reached this way. Index, log and home pages are left out too.
* **The notes that name it.** Notes whose title or text names the product (whole word, case-insensitive, the rule of
  the product pills and the product heatmap), or that carry the tag or a tag equal to the product name. Archived notes
  and notes of archived accounts are left out; notes of personal accounts only with ``include_private``. A
  **sensitive** note is found by its title and tags only, never by its text, and only its title is returned.

Nothing is stored and nothing is written, in Bublex or in the wiki folder.
"""
from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.note import Note, NoteTag
from app.models.product_highlight import ProductHighlight
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts
from app.services.personal_sources import NAME_STOP, Wiki, alias_words, fold, match_account, name_words
from app.services.wiki_search import _owner, is_meta, page_url

# pages of these types come first when two pages fit a name equally well
TOPIC_TYPES = ("product", "products", "feature", "features", "topic", "topics", "theme", "themes", "concept", "concepts")
NOTES_LIMIT = 50


def topic_pages(db: Session, cfg: Dict[str, Any], wiki: Wiki) -> List[str]:
    """The pages a product or tag may lead to: pages about no single account, no index pages. Kept on the Wiki
    instance (it is read again after a minute)."""
    cached = wiki.__dict__.get("_topic_pages")
    if cached is None:
        owner = _owner(db, cfg, wiki, db.query(Account).all())
        pages = [s for s in wiki.slugs("") if not (wiki.is_account(s) or wiki.is_person(s) or is_meta(wiki, s) or owner(s)[0])]
        kind = {t: i for i, t in enumerate(TOPIC_TYPES)}
        cached = sorted(pages, key=lambda s: (kind.get(wiki.page_type(s).lower(), len(TOPIC_TYPES)), wiki.title(s).lower(), s))
        wiki.__dict__["_topic_pages"] = cached
    return cached


def _telling(word: str) -> bool:
    """A word that can tie a name to a page: not a single character and not only digits. A tag "2026" or "Q4"-like
    number would otherwise open any page with that number in its title."""
    return len(word) > 1 and not word.isdigit()


def match_names(wiki: Wiki, pages: List[str], names: List[str], aliases: Optional[Dict[str, Any]] = None) -> Dict[str, str]:
    """name -> the slug of its page, for the names that have one (see the module text for the rules). A name needs
    at least one telling word (``_telling``); single characters and numbers alone never link to a page."""
    index: Dict[str, List[str]] = {}
    for slug in pages:
        for word in set(fold(wiki.title(slug))) - NAME_STOP:
            if _telling(word):
                index.setdefault(word, []).append(slug)
    order = {s: i for i, s in enumerate(pages)}
    alias = alias_words(aliases)
    out: Dict[str, str] = {}
    for name in names:
        want = name_words(name)
        if not any(_telling(w) for w in want):
            continue
        words = want | {a for w in want for a in alias.get(w, set())}
        # a page can only fit when it shares a word (or an alias of one): look at those pages only
        candidates = sorted({s for w in words for s in index.get(w, [])}, key=order.get)
        # a title that holds every word of the name ("Kafka Connect setup") is about it; one that holds only some of
        # them (a page "Kafka" or "Data") is the fallback, even when its title is shorter
        whole = [s for s in candidates if want <= set(fold(wiki.title(s))) - NAME_STOP]
        hit = (match_account(name, whole, aliases, name_of=wiki.title) if whole else None) \
            or match_account(name, candidates, aliases, name_of=wiki.title)
        if hit:
            out[name] = hit
    return out


def topics(db: Session, cfg: Dict[str, Any], wiki: Wiki) -> Dict[str, Any]:
    """Every product (Settings -> Product highlights) and every tag in use that has a wiki page:
    ``{found, products: [{name, is_competitor, slug, title, url}], tags: [{name, slug, title, url}]}``."""
    if not wiki.ok:
        return {"found": False, "products": [], "tags": []}
    products = db.query(ProductHighlight).order_by(func.lower(ProductHighlight.product_name)).all()
    tags = sorted({(t or "").strip() for (t,) in db.query(NoteTag.tag_name).distinct() if (t or "").strip()}, key=str.lower)
    pages = topic_pages(db, cfg, wiki)
    aliases = cfg.get("account_aliases")
    by_product = match_names(wiki, pages, [p.product_name for p in products if (p.product_name or "").strip()], aliases)
    by_tag = match_names(wiki, pages, tags, aliases)

    def row(name: str, slug: str, **extra: Any) -> Dict[str, Any]:
        return {"name": name, "slug": slug, "title": wiki.title(slug), "url": page_url(slug), **extra}

    return {"found": True,
            "products": [row(p.product_name, by_product[p.product_name], is_competitor=bool(p.is_competitor))
                         for p in products if p.product_name in by_product],
            "tags": [row(t, by_tag[t]) for t in tags if t in by_tag]}


def _day(note: Note) -> Optional[date]:
    if note.due_date:
        return note.due_date
    return note.created_at.date() if isinstance(note.created_at, datetime) else None


def _like(name: str) -> str:
    return "%" + name.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def notes_naming(db: Session, cfg: Dict[str, Any], wiki: Wiki, slug: str, *, include_private: bool = False,
                 account_id: Optional[int] = None, limit: int = NOTES_LIMIT) -> Dict[str, Any]:
    """The products and tags whose page is ``slug`` and the notes that name them, newest first:
    ``{products, tags, notes: [{id, title, date, account_id, account_name, is_sensitive, via}], total}``.
    ``account_id`` (the Account Bubbler, MCP): only that account's notes."""
    found = topics(db, cfg, wiki)
    products = [r["name"] for r in found["products"] if r["slug"] == slug]
    tags = [r["name"] for r in found["tags"] if r["slug"] == slug]
    if not products and not tags:
        return {"products": [], "tags": [], "notes": [], "total": 0}
    # a tag equal to a product name counts for the product, as in the product heatmap
    tag_names = {t.lower() for t in tags} | {p.lower() for p in products}
    tagged: Dict[int, set] = {}
    for note_id, tag in db.query(NoteTag.note_id, NoteTag.tag_name).filter(func.lower(NoteTag.tag_name).in_(tag_names)):
        tagged.setdefault(note_id, set()).add(tag)

    query = exclude_archived_accounts(db.query(Note).filter(Note.is_archived.is_(False)), Note.account_id)
    if account_id is not None:
        query = query.filter(Note.account_id == int(account_id))
    else:
        query = exclude_personal_accounts(query, Note.account_id, include_private)
    named = [func.lower(Note.title).like(_like(p), escape="\\") for p in products]
    # the text of a sensitive note is never searched: it is found by its title and its tags only
    named += [(Note.is_sensitive.is_(False)) & func.lower(Note.content).like(_like(p), escape="\\") for p in products]
    query = query.filter(or_(Note.id.in_(list(tagged) or [0]), *named))

    patterns = [(p, re.compile(rf"\b{re.escape(p)}\b", re.IGNORECASE)) for p in products]
    names = {a.id: a.name for a in db.query(Account.id, Account.name)}
    rows = []
    for note in query.all():
        text = (note.title or "") if note.is_sensitive else f"{note.title or ''}\n{note.content or ''}"
        via = [p for p, rx in patterns if rx.search(text)] + sorted(tagged.get(note.id, set()), key=str.lower)
        if not via:
            continue  # the LIKE found the name inside a longer word
        day = _day(note)
        rows.append({"id": note.id, "title": note.title or "", "date": day.isoformat() if day else None,
                     "account_id": note.account_id, "account_name": names.get(note.account_id, ""),
                     "is_sensitive": bool(note.is_sensitive), "via": list(dict.fromkeys(via))})
    rows.sort(key=lambda r: (r["date"] or "", r["id"]), reverse=True)
    return {"products": products, "tags": tags, "notes": rows[:max(1, int(limit))], "total": len(rows)}
