"""
News feeds: public RSS / Atom feeds, matched to an account on this machine
==========================================================================

The only outbound requests in personal sources. Bublex downloads the feeds the user configured (the
same request for everyone: a company newsroom, a vendor blog, the customer's newsroom) and matches the items
**locally** against the account's plays and topics. Nothing about accounts, notes or interests is sent.

Safety: a feed is refused if it is larger than 5 MB or contains a DOCTYPE/ENTITY declaration (feeds need
neither; XML entity attacks do). Items are cached in ``database/personal_sources_news.json`` and refreshed
at most every ``max_age_hours`` unless a refresh is asked for; a feed added since then is fetched on its own.
A feed that cannot be fetched keeps the headlines of its last good download. Only headline, date, link and a
short summary are kept. Which accounts a feed belongs to is read from the settings, not from the cache.
"""
from __future__ import annotations

import html
import json
import os
import re
import threading
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urljoin, urlsplit

MAX_BYTES = 5 * 1024 * 1024
UA = "Bublex personal-sources news reader (local, read-only)"


def _text(el: Optional[ET.Element]) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", "".join(el.itertext()) if el is not None else ""))).strip()


def _date(raw: str) -> Optional[str]:
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        return parsedate_to_datetime(raw).date().isoformat()
    except (TypeError, ValueError):
        m = re.match(r"(\d{4}-\d{2}-\d{2})", raw)
        return m.group(1) if m else None


# The feed's own elements: RSS 2.0 (no namespace), Atom, RSS 1.0. Extensions such as ``media:title`` only fill gaps.
FEED_NAMESPACES = ("", "http://www.w3.org/2005/Atom", "http://purl.org/rss/1.0/")


def _children(el: ET.Element) -> Dict[str, ET.Element]:
    """Children by local name: the feed's own element before an extension's, the first before a later one."""
    out: Dict[str, Tuple[bool, ET.Element]] = {}
    for k in el:
        ns, _, name = k.tag.rpartition("}")
        foreign = ns.lstrip("{") not in FEED_NAMESPACES
        if name not in out or (out[name][0] and not foreign):
            out[name] = (foreign, k)
    return {name: k for name, (_, k) in out.items()}


def _link(el: ET.Element) -> str:
    """The address of the article: an Atom entry can have several links (self, enclosure, alternate)."""
    urls = [(k.get("rel", "alternate"), (k.get("href") or k.text or "").strip()) for k in el if k.tag.rpartition("}")[2] == "link"]
    urls = [(rel, url) for rel, url in urls if url.startswith(("http://", "https://"))]
    return next((url for rel, url in urls if rel == "alternate"), urls[0][1] if urls else "")


def parse_feed(data: bytes, source: str) -> List[Dict[str, Any]]:
    """RSS 2.0 or Atom items as {source, title, link, date, summary}. Raises ValueError for unsafe or invalid XML."""
    if len(data) > MAX_BYTES:
        raise ValueError("feed too large")
    if b"\x00" in data:  # UTF-16/32: the byte checks below would not see the declarations
        raise ValueError("feed is not in an 8-bit encoding such as UTF-8; refused")
    upper = data.upper()
    if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
        raise ValueError("feed declares a DOCTYPE or ENTITY; refused")
    try:
        root = ET.fromstring(data)
    except ET.ParseError as exc:
        raise ValueError(f"not valid XML: {exc}")
    strip = lambda tag: tag.split("}", 1)[-1]  # noqa: E731
    items = []
    for el in root.iter():
        if strip(el.tag) not in ("item", "entry"):
            continue
        kids = _children(el)

        def first(*names: str) -> Optional[ET.Element]:  # an element without children is falsy, so no "a or b"
            return next((kids[n] for n in names if n in kids), None)

        title = _text(kids.get("title"))
        if not title:
            continue
        d = first("pubDate", "published", "updated", "date")
        date = _date(d.text or "" if d is not None else "")
        summary = _text(first("description", "summary", "content"))[:400]
        items.append({"source": source, "title": title, "link": _link(el),
                      "date": date, "summary": summary})
    return items


MAX_REDIRECTS = 5


def public_host(host: str, resolve=None) -> bool:
    """True when every address the host resolves to is public (not loopback, private, link-local or reserved),
    so a feed URL, or a redirect, cannot make Bublex call a service on this computer or the local network."""
    import ipaddress
    import socket

    resolve = resolve or (lambda h: {ai[4][0] for ai in socket.getaddrinfo(h, 443, proto=socket.IPPROTO_TCP)})
    try:
        addresses = resolve(host)
    except OSError:
        return False
    for a in addresses:
        ip = ipaddress.ip_address(a.split("%", 1)[0])
        if not ip.is_global or ip.is_multicast:
            return False
    return bool(addresses)


def download(url: str, timeout: float = 15.0, resolve=None) -> bytes:
    """GET an https URL, following at most MAX_REDIRECTS redirects, each checked again (https, public host);
    stops reading after MAX_BYTES."""
    import httpx

    with httpx.Client(timeout=timeout, follow_redirects=False, headers={"User-Agent": UA}) as client:
        for _ in range(MAX_REDIRECTS + 1):
            parts = urlsplit(url)
            if parts.scheme != "https" or not parts.hostname:
                raise ValueError("only https feeds are fetched")
            if not public_host(parts.hostname, resolve):
                raise ValueError("the feed's host is not a public internet address; refused")
            with client.stream("GET", url) as r:
                if r.is_redirect:
                    url = urljoin(url, r.headers.get("location", ""))
                    continue
                if r.status_code >= 400:
                    raise ValueError(f"HTTP {r.status_code}")
                data = bytearray()
                for chunk in r.iter_bytes():
                    data += chunk
                    if len(data) > MAX_BYTES:
                        raise ValueError("feed too large")
                return bytes(data)
    raise ValueError("too many redirects")


class _FeedLinks(HTMLParser):
    """The feeds a web page names in its head: ``<link rel="alternate" type="application/rss+xml" href="...">``."""

    def __init__(self) -> None:
        super().__init__()
        self.hrefs: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        a = {k: v or "" for k, v in attrs}
        if (tag == "link" and "alternate" in a.get("rel", "").lower().split() and a.get("href")
                and a.get("type", "").split(";")[0].strip().lower() in ("application/rss+xml", "application/atom+xml")):
            self.hrefs.append(a["href"])


def feed_links(page: bytes, url: str) -> List[str]:
    """The https feed addresses a web page points to, in page order (at most 3)."""
    parser = _FeedLinks()
    parser.feed(page.decode("utf-8", errors="replace"))
    found = [urljoin(url, href) for href in parser.hrefs]
    return [u for u in dict.fromkeys(found) if u.startswith("https://") and u != url][:3]


FETCH_AT_ONCE = 8


def _fetch_one(feed: Dict[str, Any], get) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    url, name = (feed.get("url") or "").strip(), feed.get("name") or feed.get("url")
    if not url.startswith("https://"):
        return [], "only https feeds are fetched"
    try:
        return [dict(it, feed_url=url, feed_accounts=feed.get("accounts") or ["*"]) for it in parse_feed(get(url), name)], None
    except ValueError as exc:  # our own messages: short and safe to show
        return [], str(exc)[:200]
    except Exception as exc:  # one broken feed must not hide the others; no response text in the message
        return [], f"could not be fetched ({type(exc).__name__})"


def fetch_feeds(feeds: List[Dict[str, Any]], timeout: float = 15.0, get=None) -> Tuple[List[Dict[str, Any]], List[Dict[str, str]]]:
    """Download every feed, a few at a time; returns (items, errors). ``get(url) -> bytes`` is injectable for tests."""
    if get is None:
        def get(url: str) -> bytes:
            return download(url, timeout)
    if not feeds:
        return [], []
    with ThreadPoolExecutor(max_workers=min(FETCH_AT_ONCE, len(feeds))) as pool:
        results = list(pool.map(lambda f: _fetch_one(f, get), feeds))
    items = [it for rows, _ in results for it in rows]
    errors = [{"feed": f.get("name") or f.get("url"), "url": (f.get("url") or "").strip(), "error": error}
              for f, (_, error) in zip(feeds, results) if error]
    return items, errors


_refresh_lock = threading.Lock()  # two open pages must not download the same feeds twice


def _url(feed: Dict[str, Any]) -> str:
    return (feed.get("url") or "").strip()


class NewsCache:
    """``{"fetched_at", "urls": [feeds tried], "items": [... "feed_url"], "errors"}`` in a JSON file."""

    def __init__(self, path: Path):
        self.path = path

    def load(self) -> Dict[str, Any]:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"fetched_at": None, "items": [], "errors": []}

    def _save(self, data: Dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_name(self.path.name + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.path)  # a reader never sees half a file

    def fresh(self, max_age_hours: float) -> bool:
        at = self.load().get("fetched_at")
        if not at:
            return False
        age = datetime.now(timezone.utc) - datetime.fromisoformat(at)
        return age.total_seconds() < max_age_hours * 3600

    def refresh(self, feeds: List[Dict[str, Any]], get=None) -> Dict[str, Any]:
        """Download all feeds. One that fails keeps the headlines of its last good download."""
        old = self.load()
        items, errors = fetch_feeds(feeds, get=get)
        failed = {e["url"] for e in errors}
        # a cache written before 2.6 has no feed_url: its items are known by the feed's name
        names = {f.get("name") or f.get("url") for f in feeds if _url(f) in failed}
        kept = [it for it in old.get("items") or []
                if (it["feed_url"] in failed if it.get("feed_url") else it.get("source") in names)]
        data = {"fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "urls": [_url(f) for f in feeds],
                "items": items + kept, "errors": errors}
        self._save(data)
        return data

    def add_missing(self, feeds: List[Dict[str, Any]], get=None) -> Dict[str, Any]:
        """Download only the feeds that were not tried yet (added in the settings since the last download)."""
        data = self.load()
        tried = set(data.get("urls") or [])
        missing = [f for f in feeds if _url(f) not in tried]
        if missing:
            items, errors = fetch_feeds(missing, get=get)
            urls = {_url(f) for f in missing}
            data = {**data, "urls": sorted(tried | urls),
                    "items": [it for it in data.get("items") or [] if it.get("feed_url") not in urls] + items,
                    "errors": [e for e in data.get("errors") or [] if e.get("url") not in urls] + errors}
            self._save(data)
        return data

    def update(self, feeds: List[Dict[str, Any]], max_age_hours: float, force: bool = False, get=None) -> None:
        """Bring the cache up to date: everything when it is old or ``force``, else only feeds that are new."""
        with _refresh_lock:
            if force or not self.fresh(max_age_hours) or "urls" not in self.load():
                self.refresh(feeds, get=get)
            else:
                self.add_missing(feeds, get=get)

    def outdated(self, feeds: List[Dict[str, Any]], max_age_hours: float) -> bool:
        """Would ``update`` download something?"""
        return not self.fresh(max_age_hours) or bool({_url(f) for f in feeds} - set(self.load().get("urls") or []))

    def view(self, feeds: List[Dict[str, Any]]) -> Dict[str, Any]:
        """The cached items and errors of the feeds in the settings now, with their name and accounts from there."""
        data = self.load()
        by_url = {_url(f): f for f in feeds}
        by_name = {f.get("name") or f.get("url"): f for f in feeds}
        items = []
        for it in data.get("items") or []:
            feed = by_url.get(it["feed_url"]) if it.get("feed_url") else by_name.get(it.get("source"))
            if feed is not None:
                items.append(dict(it, source=feed.get("name") or _url(feed), feed_accounts=feed.get("accounts") or ["*"]))
        errors = [e for e in data.get("errors") or [] if (e["url"] in by_url if e.get("url") else e.get("feed") in by_name)]
        return {"fetched_at": data.get("fetched_at"), "items": items, "errors": errors}


def _matches(item: Dict[str, Any], keywords: List[str]) -> List[str]:
    text = f"{item['title']} {item.get('summary', '')}"
    hits = []
    for k in keywords:
        pat = rf"\b{re.escape(k)}\b"
        if re.search(pat, text) if (k.isupper() and len(k) <= 5) else re.search(pat, text, re.I):
            hits.append(k)
    return hits


def match_for_account(items: List[Dict[str, Any]], account_name: str, plays: List[Dict[str, Any]],
                      topics: List[Tuple[str, List[str]]], per_play: int = 3, customer_limit: int = 5) -> Dict[str, Any]:
    """News per play (items mentioning one of the play's keywords or a topic keyword) and customer news (the newest items
    from feeds assigned to this account, those that mention one of its topics first). Newest first, duplicates removed."""
    def for_account(it: Dict[str, Any]) -> bool:
        accs = it.get("feed_accounts") or ["*"]
        return "*" in accs or account_name in accs

    def newest(rows):
        seen, out = set(), []
        for r in sorted(rows, key=lambda r: r.get("date") or "", reverse=True):
            if r["title"] not in seen:
                seen.add(r["title"])
                out.append(r)
        return out

    general = [it for it in items if "*" in (it.get("feed_accounts") or ["*"])]
    customer = [it for it in items if account_name in (it.get("feed_accounts") or [])]
    topic_words = [k for _, kws in topics for k in kws]
    by_play = {}
    for p in plays:
        kws = list(p.get("keywords") or [])
        rows = [dict(it, matched=_matches(it, kws)) for it in general if for_account(it)]
        by_play[p.get("name")] = newest([r for r in rows if r["matched"]])[:per_play]
    cust = [dict(it, matched=_matches(it, topic_words + [k for p in plays for k in p.get("keywords") or []])) for it in customer]
    vendor = [dict(it, matched=_matches(it, topic_words)) for it in general]
    # A feed assigned to this account is the account's own news: its newest items are shown even when no vendor topic or play
    # keyword appears in them (a customer headline rarely names a vendor product). Items that do match come first.
    own = newest(cust)
    own = [r for r in own if r["matched"]] + [r for r in own if not r["matched"]]
    return {"plays": by_play, "customer": own[:customer_limit],
            "ibm_and_partners": newest([r for r in vendor if r["matched"]])[:customer_limit]}


def latest_news(items: List[Dict[str, Any]], accounts: Iterable[Any], hidden: Iterable[str] = ()) -> List[Dict[str, Any]]:
    """Every headline once, newest first, with the accounts it is about: those its feed belongs to and those whose name
    is in the headline or summary. ``accounts`` are the accounts that may be shown. ``hidden`` are the names of the others
    (archived, personal): what comes only from their feeds is left out."""
    shown, hidden = {a.name: a.id for a in accounts}, set(hidden)
    # case counts, so an account called "Summit" is not found in every "summit"
    named = [(name, re.compile(rf"(?<!\w){re.escape(name)}(?!\w)")) for name in shown if len(name) >= 3]
    rows: Dict[str, Dict[str, Any]] = {}
    for it in sorted(items, key=lambda r: r.get("date") or "", reverse=True):
        owners = [a for a in it.get("feed_accounts") or ["*"] if a != "*"]
        if owners and all(a in hidden for a in owners):
            continue
        text = f"{it['title']} {it.get('summary', '')}"
        names = {a for a in owners if a in shown} | {name for name, pattern in named if pattern.search(text)}
        row = rows.setdefault(it["title"], {**{k: it.get(k) for k in ("source", "title", "link", "date", "summary")}, "names": set()})
        row["names"] |= names
    return [{**{k: v for k, v in r.items() if k != "names"}, "accounts": [{"id": shown[n], "name": n} for n in sorted(r["names"])]}
            for r in rows.values()]
