"""
News feeds: public RSS / Atom feeds, matched to an account on this machine
==========================================================================

The only outbound requests in personal sources. Bublex downloads the feeds the user configured (the
same request for everyone: a company newsroom, a vendor blog, the customer's newsroom) and matches the items
**locally** against the account's plays and topics. Nothing about accounts, notes or interests is sent.

Safety: a feed is refused if it is larger than 5 MB or contains a DOCTYPE/ENTITY declaration (feeds need
neither; XML entity attacks do). Items are cached in ``database/personal_sources_news.json`` and refreshed
at most every ``max_age_hours`` unless a refresh is asked for. Only headline, date, link and a short
summary are kept.
"""
from __future__ import annotations

import html
import json
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

MAX_BYTES = 5 * 1024 * 1024
UA = "Bublex personal-sources news reader (local, read-only)"


def _text(el: Optional[ET.Element]) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", (el.text or "") if el is not None else ""))).strip()


def _date(raw: str) -> Optional[str]:
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        return parsedate_to_datetime(raw).date().isoformat()
    except (TypeError, ValueError):
        m = re.match(r"(\d{4}-\d{2}-\d{2})", raw)
        return m.group(1) if m else None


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
        kids = {strip(k.tag): k for k in el}

        def first(*names: str) -> Optional[ET.Element]:  # an element without children is falsy, so no "a or b"
            return next((kids[n] for n in names if n in kids), None)

        link = ""
        if "link" in kids:
            link = (kids["link"].get("href") or kids["link"].text or "").strip()
        title = _text(kids.get("title"))
        if not title:
            continue
        d = first("pubDate", "published", "updated", "date")
        date = _date(d.text or "" if d is not None else "")
        summary = _text(first("description", "summary", "content"))[:400]
        items.append({"source": source, "title": title, "link": link if link.startswith(("http://", "https://")) else "",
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
    from urllib.parse import urljoin, urlsplit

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


def fetch_feeds(feeds: List[Dict[str, Any]], timeout: float = 15.0, get=None) -> Tuple[List[Dict[str, Any]], List[Dict[str, str]]]:
    """Download every feed; returns (items, errors). ``get(url) -> bytes`` is injectable for tests."""
    if get is None:
        def get(url: str) -> bytes:
            return download(url, timeout)
    items, errors = [], []
    for f in feeds:
        url, name = (f.get("url") or "").strip(), f.get("name") or f.get("url")
        if not url.startswith("https://"):
            errors.append({"feed": name, "error": "only https feeds are fetched"})
            continue
        try:
            for it in parse_feed(get(url), name):
                it["feed_accounts"] = f.get("accounts") or ["*"]
                items.append(it)
        except ValueError as exc:  # our own messages: short and safe to show
            errors.append({"feed": name, "error": str(exc)[:200]})
        except Exception as exc:  # one broken feed must not hide the others; no response text in the message
            errors.append({"feed": name, "error": f"could not be fetched ({type(exc).__name__})"})
    return items, errors


class NewsCache:
    def __init__(self, path: Path):
        self.path = path

    def load(self) -> Dict[str, Any]:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"fetched_at": None, "items": [], "errors": []}

    def fresh(self, max_age_hours: float) -> bool:
        at = self.load().get("fetched_at")
        if not at:
            return False
        age = datetime.now(timezone.utc) - datetime.fromisoformat(at)
        return age.total_seconds() < max_age_hours * 3600

    def refresh(self, feeds: List[Dict[str, Any]], get=None) -> Dict[str, Any]:
        items, errors = fetch_feeds(feeds, get=get)
        data = {"fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "items": items, "errors": errors}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return data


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
