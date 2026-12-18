"""
Search in the wiki (personal sources)
=====================================

Finds wiki pages for the Search page, My AI Bubbler and MCP. Two sides, like the notes search:

* **words**: pages whose title or text holds the words of the query (a word of the page may be longer:
  "replic" finds "replication"). Every word when a page has them all, else at least half of them. A hit in the
  title comes first; index, log and home pages come after the pages they list.
* **meaning**: the passages closest to the query in the vector store (built by a sync, see
  ``document_vectors``). Used when the store and Ollama are available; without them (or while search by meaning is
  off, #114) the search is words only.
  Index pages are left out here, and a page found by meaning ranks before one that has only some of the words.

Every hit has a short ``snippet``; the best hit also has a longer ``passage`` (up to ``PASSAGE_CHARS``) and
``whole_page`` (True when that passage is the whole page). My AI Bubbler opens the page with
``bublex_get_wiki_page`` when the passage is not the whole page and does not hold the full answer (issue #99).

Who may see a page:

* **all** (no ``account_id``): every page of the wiki, except those about a personal account unless
  ``include_private`` is set. ``account_ids`` narrows this to the pages of these accounts plus the pages about no
  single account.
* **one account** (``account_id``, used by the Account Bubbler and MCP): only pages that may be used for this
  account's answers (``AccountContext.relevant``): its own pages, topic pages, and pages of a knowledge folder
  that name no other customer. One customer's pages never show up for another customer.

Nothing is written, in Bublex or in the wiki folder.
"""
from __future__ import annotations

import logging
import math
import posixpath
import re
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import quote

from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.services.personal_sources import META_PAGES, Wiki, fold, match_account, split_extra, strip_frontmatter

logger = logging.getLogger(__name__)

SNIPPET_CHARS = 280
# the best hit carries a longer passage (``passage``), so a short page often answers the question as it is;
# ``whole_page`` says when that passage is the whole page and there is nothing more to read
PASSAGE_CHARS = 1500
MAX_LIMIT = 50


def page_url(slug: str) -> str:
    return f"/wiki/{quote(slug, safe='')}"


def _snippet(body: str, query_words: List[str], size: int = SNIPPET_CHARS) -> str:
    """A passage of the page around the first query word (or its beginning), on one line."""
    flat = re.sub(r"^\s*(#+|[-*+]|\d+\.)\s+", "", body, flags=re.M)        # heading and list markers
    flat = re.sub(r"\s+", " ", re.sub(r"\||(?<![\w-])[-:]{3,}(?![\w-])", " ", flat)).strip()  # table bars and rules
    at = -1
    for w in query_words:
        m = re.search(re.escape(w), flat, re.I)
        if m and (at < 0 or m.start() < at):
            at = m.start()
    start = max(0, at - size // 3) if at > 0 else 0
    if start:
        space = flat.find(" ", start)
        start = space + 1 if 0 <= space < start + 30 else start
    cut = flat[start:start + size].strip()
    return ("… " if start else "") + cut + (" …" if start + size < len(flat) else "")


def best_passage(body: str, words: List[str]) -> Dict[str, Any]:
    """The longer passage of the best hit: ``passage`` and ``whole_page`` (True when it is the whole page)."""
    passage = _snippet(body, words, PASSAGE_CHARS)
    return {"passage": passage, "whole_page": not passage.startswith("… ") and not passage.endswith(" …")}


def _folded(wiki: Wiki, slug: str) -> Tuple[str, str, str]:
    """(title words, text words, body) of a page, kept on the Wiki instance (it lives for a minute)."""
    cache = wiki.__dict__.setdefault("_search_folded", {})
    if slug not in cache:
        raw = wiki.text(slug)
        # a leading blank in front of every word: " repl" finds "replication" but "see" does not find "foresee"
        cache[slug] = (" " + " ".join(fold(wiki.title(slug))), " " + " ".join(fold(wiki.plain(raw, slug))), wiki.plain(strip_frontmatter(raw), slug))
    return cache[slug]


def is_meta(wiki: Wiki, slug: str) -> bool:
    """An index, log, home or source page: it lists or logs the others and is no knowledge of its own."""
    return posixpath.basename(wiki.path(slug)).lower() in META_PAGES or wiki.page_type(slug).lower() == "source"


def query_words(query: str) -> List[str]:
    from app.services.account_brief import STOP

    ws = [w for w in fold(query) if len(w) > 1]
    return [w for w in ws if w not in STOP] or ws


def word_hits(wiki: Wiki, query: str, allowed: Callable[[str], bool],
              shown: Optional[Callable[[str, str], str]] = None) -> List[Dict[str, Any]]:
    """Pages by words: all in the title, all in the text, or (when no page has all) at least half of them.
    A query word matches a word of the page that starts with it ("replic" finds "replication").
    ``shown(slug, body)`` returns the part of a page a snippet may be taken from."""
    ws = list(dict.fromkeys(query_words(query)))
    if not ws:
        return []
    found = []
    for slug in wiki.slugs(""):
        title, text, body = _folded(wiki, slug)
        have = [w for w in ws if f" {w}" in title or f" {w}" in text]
        if have:
            # an index, log or home page only lists the others: it comes after the pages it lists
            found.append((slug, len(have), all(f" {w}" in title for w in ws), sum(text.count(f" {w}") for w in have), body,
                          (is_meta(wiki, slug), not any(f" {w}" in title for w in have))))
    full = [f for f in found if f[1] == len(ws)]
    kept = full or ([f for f in found if f[1] >= math.ceil(len(ws) / 2)] if len(ws) > 1 else [])
    out = []
    for slug, n, in_title, count, body, _ in sorted(kept, key=lambda f: (not f[2], -f[1], f[5], -f[3], wiki.title(f[0]).lower())):
        if allowed(slug):
            out.append({"slug": slug, "match": "title" if in_title else ("words" if n == len(ws) else "some_words"),
                        "snippet": _snippet(shown(slug, body) if shown else body, ws)})
    return out


def _owner(db: Session, cfg: Dict[str, Any], wiki: Wiki, accounts: List[AccountModel]) -> Callable[[str], Tuple[bool, Optional[AccountModel]]]:
    """slug -> (is about one account, that account in Bublex or None)."""
    w = cfg.get("wiki") or {}
    extras = [split_extra(x)[1] for x in w.get("extra_paths") or [] if x]
    org = w.get("org_chart_account") or w.get("plays_account")
    amap, aliases = cfg.get("account_map") or {}, cfg.get("account_aliases")
    by_id = {a.id: a for a in accounts}
    seen: Dict[str, Optional[AccountModel]] = {}

    def account_of(owner: str) -> Optional[AccountModel]:
        if owner not in seen:
            name = owner
            if wiki.page(owner) and wiki.is_account(owner):
                mapped = amap.get(owner)
                if mapped:
                    seen[owner] = None if str(mapped) == "-1" else by_id.get(int(mapped))
                    return seen[owner]
                name = wiki.title(owner)
            seen[owner] = match_account(name, accounts, aliases)
        return seen[owner]

    def owner(slug: str) -> Tuple[bool, Optional[AccountModel]]:
        name = wiki.page_owner(slug, extras, org)
        return (True, account_of(name)) if name else (False, None)

    return owner


def _meaning_cutoff(best: float, word_matches: set) -> float:
    """The score a passage needs. Pages that only have some of the words say the words are not the way to the
    answer: then every passage near the best one counts. When pages hold all the words, or none holds any, a
    passage must be clearly similar (the floor the notes search uses for "no note contains the words")."""
    from app.config import OLLAMA_EMBEDDING_MODEL, SEARCH_SEMANTIC_ONLY_MIN, score_thresholds

    th = score_thresholds(OLLAMA_EMBEDDING_MODEL)
    floor = th["min"] if word_matches == {"some_words"} else max(th["min"], SEARCH_SEMANTIC_ONLY_MIN)
    return max(floor, best - th["margin"])


def search(db: Session, cfg: Dict[str, Any], wiki: Wiki, query: str = "", *, account_id: Optional[int] = None,
           account_ids: Optional[List[int]] = None, include_private: bool = False, limit: int = 10,
           loop: Any = None) -> Dict[str, Any]:
    """Wiki pages for a query (or, without one, the pages that may be listed). See the module text for the rules."""
    if not wiki.ok:
        return {"found": False, "pages": [], "total": 0, "meaning": False}
    limit = max(1, min(int(limit or 10), MAX_LIMIT))
    query = (query or "").strip()
    accounts = db.query(AccountModel).all()
    owner = _owner(db, cfg, wiki, accounts)
    ctx = None
    if account_id is not None:
        from app.services.account_brief import AccountContext

        account = next((a for a in accounts if a.id == int(account_id)), None)
        if account is None:
            raise ValueError("Account not found")
        ctx = AccountContext(db, account, cfg, wiki, loop)
        allowed = lambda slug: ctx.relevant(slug, query)  # noqa: E731
    else:
        wanted = {int(a) for a in account_ids or []}

        def allowed(slug: str) -> bool:
            owned, acc = owner(slug)
            if not owned:
                return True
            if wanted:
                return bool(acc and acc.id in wanted)
            return include_private or not (acc and acc.is_personal)

    def row(slug: str, **extra: Any) -> Dict[str, Any]:
        owned, acc = owner(slug)
        return {"slug": slug, "title": wiki.title(slug), "type": wiki.page_type(slug), "path": f"{wiki.path(slug)}.md",
                "url": page_url(slug), "account_id": acc.id if acc else None, "account": acc.name if acc else None,
                "every_account": not owned, **extra}

    if not query:
        slugs = [s for s in wiki.slugs("") if allowed(s)]
        return {"found": True, "query": "", "pages": [row(s) for s in slugs[:MAX_LIMIT * 10]], "total": len(slugs), "meaning": False}

    # for one account, a page about no single account is shown without its lines about other customers
    shown = (lambda slug, body: body if owner(slug)[0] else ctx.trim(body)) if ctx is not None else None
    hits = word_hits(wiki, query, allowed, shown)
    seen = {h["slug"] for h in hits}
    meaning = False
    try:
        passages = _passages(cfg, wiki, query, ctx, limit)
        meaning = passages is not None
        # an index page is close to everything it lists: by meaning only real pages count
        passages = [p for p in passages or [] if not is_meta(wiki, p["slug"]) and allowed(p["slug"])]
        best = max((p["score"] for p in passages), default=0.0)
        cutoff = _meaning_cutoff(best, {h["match"] for h in hits})
        for p in passages:
            slug = p["slug"]
            if slug in seen or p["score"] < cutoff:
                continue
            seen.add(slug)
            hits.append({"slug": slug, "match": "meaning", "score": p["score"],
                         "snippet": _snippet(p["text"], query_words(query))})
    except Exception as exc:  # the store or Ollama is not available: words only
        logger.info("wiki meaning search not available: %s", exc)
    # best first: the words in the title, all words in the text, close in meaning, only some of the words
    order = {"title": 0, "words": 1, "meaning": 2, "some_words": 3}
    hits.sort(key=lambda h: order[h["match"]])
    pages = [row(h["slug"], **{k: v for k, v in h.items() if k != "slug"}) for h in hits]
    if pages:
        best = pages[0]["slug"]
        body = _folded(wiki, best)[2]
        pages[0].update(best_passage(shown(best, body) if shown else body, query_words(query)))
    return {"found": True, "query": query, "pages": pages[:limit], "total": len(pages), "meaning": meaning}


def _passages(cfg: Dict[str, Any], wiki: Wiki, query: str, ctx: Any, limit: int) -> Optional[List[Dict[str, Any]]]:
    """Passages by meaning as [{slug, score, text}], best first; None when there is no vector store to ask (also while
    search by meaning is off, #114: then the wiki is searched by words only)."""
    from app.services import vector_store
    from app.services.document_vectors import DocumentVectors, doc_key

    if cfg.get("_document_vectors") is None and not vector_store.enabled():
        return None

    by_key = {doc_key(str(wiki.page(s))): s for s in wiki.slugs("")}
    if ctx is not None:
        from app.services.account_brief import vector_passages

        found = vector_passages(ctx, query, "wiki", limit=limit)
    else:
        vectors = cfg.get("_document_vectors") or DocumentVectors()
        if not hasattr(vectors, "search_all"):
            return None
        found = vectors.search_all(query, limit=limit, per_file=1, source="wiki")
    out = []
    for h in found:
        slug = by_key.get(h.get("key") or "")
        if slug:
            out.append({"slug": slug, "score": float(h.get("score") or 0.0), "text": str(h.get("text") or "")})
    return out
