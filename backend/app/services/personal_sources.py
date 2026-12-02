"""
Personal sources: read-only readers for files a user keeps next to Bublex
===========================================================================

Three local sources, all optional, all read-only (nothing is ever written back):

* **Markdown wiki** — an LLM-maintained wiki folder (``accounts/``, ``people/``, ``analyses/``
  with wiki links ``[[page-slug]]``). Optional ``plays.json`` (hand-picked groups of people
  with a reason) and an org chart YAML (``name`` / ``unit`` / ``title`` per person).
* **PreSales Loop** — the PreSales Loop folder: ``data/ledger.json`` (activity entries,
  to-dos, planned items) and ``wiki/pages/{goals,signals,lessons,analyses}``.
* **Bob Shell** — Bob's local task database (``~/.bob/db/bob.db``, table ``tasks``), opened read-only.

The functions here only parse files and return plain dicts; writing into Bublex happens in
``personal_sources_sync.py`` through the same handlers the MCP tools use. No paths, names or
customer data live in this module: everything comes from the user's own configuration.
"""
from __future__ import annotations

import json
import re
import sqlite3
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

LINK = re.compile(r"\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]")
HEADING_PREFIX = re.compile(r"^(Account|Person|Theme|Session|Source|Org unit|Org|Series|Analysis|Initiative|Deck|Topic)\s*:\s*", re.I)


# ── helpers ──────────────────────────────────────────────────────────────────
_LETTERS = str.maketrans({"ß": "ss", "ø": "o", "ł": "l", "đ": "d", "æ": "ae", "œ": "oe", "ı": "i"})


def fold(text: str) -> List[str]:
    """Lower-case words without accents, for name matching ("Görlich" ~ "Goerlich" is not attempted). Letters of
    any script are kept ("Ростех", "日立" stay words), so names and questions in other languages still match."""
    s = unicodedata.normalize("NFKD", (text or "").lower().translate(_LETTERS))
    return re.sub(r"[^\w ]|_", " ", "".join(c for c in s if not unicodedata.combining(c))).split()


def strip_frontmatter(text: str) -> str:
    return re.sub(r"^---\n.*?\n---\n", "", text, flags=re.S)


def expand(path: Optional[str]) -> Optional[Path]:
    return Path(path).expanduser() if path else None


MAX_PAGE_BYTES = 1_000_000


# ── markdown wiki ────────────────────────────────────────────────────────────
class Wiki:
    """A folder of markdown pages with [[wiki links]]. Pages are found by slug anywhere below the folder."""

    def __init__(self, folder: Path, plays_file: Optional[Path] = None, org_file: Optional[Path] = None,
                 extra_folders: Optional[List[Path]] = None, default_plays: bool = False):
        """``extra_folders``: more wiki folders read the same way (e.g. a generated deck wiki); a page in the main
        folder wins over one with the same name in an extra folder. ``default_plays``: with no plays file, use the
        plays Bublex ships (``starter/default_plays.json``), so a fresh install has plays too."""
        self.folder = folder
        self.default_plays = default_plays
        self._roots = [folder] + list(extra_folders or [])
        self.plays_file = plays_file
        self.org_file = org_file
        self._pages: Dict[str, Path] = {}
        self._extra: set = set()
        self._origin: Dict[str, int] = {}  # 0 = main folder, n = the n-th extra folder
        for i, f in enumerate([folder] + list(extra_folders or [])):
            if f and f.is_dir():
                for p in sorted(f.rglob("*.md")):
                    if any(part.startswith(".") for part in p.relative_to(f).parts):
                        continue  # hidden folders such as Obsidian's .trash or .obsidian, and .git
                    if p.stem not in self._pages:
                        self._pages[p.stem] = p
                        self._origin[p.stem] = i
                        if i:
                            self._extra.add(p.stem)
        self._texts: Dict[str, str] = {}
        self._linked_from: Optional[Dict[str, set]] = None

    @property
    def ok(self) -> bool:
        return bool(self._pages)

    def page(self, slug: str) -> Optional[Path]:
        return self._pages.get(slug)

    def text(self, slug: str) -> str:
        if slug not in self._texts:
            p = self.page(slug)
            if p:
                with p.open("rb") as f:  # a wiki page is small; a huge file is cut, not read whole
                    # utf-8-sig drops a byte-order mark and CRLF becomes LF (files saved on Windows), so the
                    # frontmatter and heading rules below see the same text on every system
                    raw = f.read(MAX_PAGE_BYTES).decode("utf-8-sig", errors="replace")
                    self._texts[slug] = raw.replace("\r\n", "\n").replace("\r", "\n")
            else:
                self._texts[slug] = ""
        return self._texts[slug]

    def origin(self, slug: str) -> int:
        """0 for a page in the main folder, n for one from the n-th extra folder."""
        return self._origin.get(slug, 0)

    def is_extra(self, slug: str) -> bool:
        """True for pages from an extra folder (e.g. the deck wiki)."""
        return slug in self._extra

    def title(self, slug: str) -> str:
        for line in self.text(slug).splitlines():
            if line.startswith("# "):
                return HEADING_PREFIX.sub("", line[2:]).strip()
        return slug

    def plain(self, text: str) -> str:
        """Markdown with wiki links replaced by the linked page's title (or the link label)."""
        return LINK.sub(lambda m: m.group(2) or self.title(m.group(1)), strip_frontmatter(text)).strip()

    def slugs(self, prefix: str) -> List[str]:
        return sorted(s for s in self._pages if s.startswith(prefix))

    # Any markdown folder works: a page is an account or person page by its frontmatter "type:", by its folder
    # (Accounts/, Customers/, People/, Contacts/ ...) or by the prefixes acct- / person-.
    ACCOUNT_TYPES = {"account", "accounts", "customer", "customers", "client", "clients", "company", "companies", "kunde", "kunden"}
    PERSON_TYPES = {"person", "people", "contact", "contacts", "kontakt", "kontakte", "personen"}

    def frontmatter(self, slug: str) -> Dict[str, str]:
        m = re.match(r"^---\n(.*?)\n---\n", self.text(slug), re.S)
        return {k.strip().lower(): v.strip().strip('"\'') for k, v in re.findall(r"^([A-Za-z_]+):[ \t]*(.+)$", m.group(1), re.M)} if m else {}

    def is_account(self, slug: str) -> bool:
        return slug.startswith("acct-") or (slug in self._pages and self.page_type(slug).lower() in self.ACCOUNT_TYPES)

    def is_person(self, slug: str) -> bool:
        return slug.startswith("person-") or (slug in self._pages and self.page_type(slug).lower() in self.PERSON_TYPES)

    def account_slugs(self) -> List[str]:
        return sorted(s for s in self._pages if self.is_account(s))

    def person_slugs(self) -> List[str]:
        return sorted(s for s in self._pages if self.is_person(s))

    def account_pages(self) -> List[Dict[str, str]]:
        return [{"slug": s, "title": self.title(s)} for s in self.account_slugs()]

    def person_name(self, slug: str) -> str:
        return re.sub(r"\s*\(.*\)$", "", self.title(slug))

    def person_org(self, slug: str) -> Optional[str]:
        m = re.search(r"\((.*)\)$", self.title(slug))
        return m.group(1) if m else None

    def person_account(self, slug: str) -> Optional[str]:
        """The account page a person page belongs to: frontmatter "account:" (a page or a title), else the first
        account page it links to."""
        named = self.frontmatter(slug).get("account", "").strip("[]")
        if named:
            if self.page(named) and self.is_account(named):
                return named
            hit = next((a for a in self.account_slugs() if self.title(a).lower() == named.lower()), None)
            if hit:
                return hit
        return next((t.strip() for t, _ in LINK.findall(self.text(slug)) if self.page(t.strip()) and self.is_account(t.strip())), None)

    ORG_TYPES = {"org", "org-unit", "unit", "organisation", "organization", "department", "abteilung"}

    def folder_account(self, slug: str) -> Optional[str]:
        """The account page whose title (or file name) names a folder the page is in: a page in
        ``Customers/Acme Corp/`` belongs to the account page "Acme Corp", wherever that page is. The nearest folder wins."""
        if getattr(self, "_account_by_words", None) is None:
            self._account_by_words = {}
            for a in self.account_slugs():
                for name in (self.title(a), a):
                    if fold(name):
                        self._account_by_words.setdefault(tuple(fold(name)), a)
        path = self.page(slug)
        if not path:
            return None
        for part in reversed(path.parent.relative_to(self._roots[self.origin(slug)]).parts):
            hit = self._account_by_words.get(tuple(fold(part)))
            if hit and hit != slug:
                return hit
        return None

    def page_owner(self, slug: str, extra_accounts: Optional[List[Optional[str]]] = None,
                   org_account: Optional[str] = None) -> Optional[str]:
        """The account a page is about (an account page slug or an account name), or None for a page that is about
        no single account (themes, sessions, analyses across accounts). In order: frontmatter "account:", the
        account set for its extra folder, the page itself, a person's account, a folder named like an account page
        (``Customers/Acme Corp/``), org-unit pages (the org chart's account), then its links: one linked account
        (directly or through the people it links to) owns the page, several (counting both ways) mean it is general."""
        named = self.frontmatter(slug).get("account", "").strip("[]")
        if named:
            return named
        origin = self.origin(slug)
        if origin and extra_accounts and origin <= len(extra_accounts) and extra_accounts[origin - 1]:
            return extra_accounts[origin - 1]
        if self.is_account(slug):
            return slug
        if self.is_person(slug):
            return self.person_account(slug) or self.folder_account(slug)
        in_folder = self.folder_account(slug)
        if in_folder:
            return in_folder
        if org_account and self.page_type(slug).lower() in self.ORG_TYPES:
            return org_account
        links = [t.strip() for t, _ in LINK.findall(self.text(slug)) if self.page(t.strip())]
        owners = {t for t in links if self.is_account(t)} | {a for a in (self.person_account(t) for t in links if self.is_person(t)) if a}
        return next(iter(owners)) if len(owners) == 1 else None

    def people_of(self, account_slug: str) -> List[Dict[str, Any]]:
        out = []
        for s in self.person_slugs():
            if self.person_account(s) == account_slug:
                out.append({"slug": s, "name": self.person_name(s), "org": self.person_org(s)})
        return out

    def next_actions(self) -> List[Dict[str, Any]]:
        """Numbered items of the next-actions page, with the pages they link to."""
        page = next((s for s in self._pages if re.sub(r"[\s_]+", "-", s.lower()).endswith("next-actions")), None)
        if not page:
            return []
        items = []
        for num, item in re.findall(r"^(\d+)\.\s+(.+)$", self.text(page), re.M):
            links = [s for s, _ in LINK.findall(item)]
            text = self.plain(item)
            items.append({"number": int(num), "text": text, "title": re.split(r"(?<=[.!?])\s", text, 1)[0][:140], "links": links})
        return items

    def org_titles(self) -> Dict[str, str]:
        """name -> "unit · title" from a simple YAML org chart (only the fields used here are parsed)."""
        out: Dict[str, str] = {}
        if not self.org_file or not self.org_file.exists():
            return out
        cur: Dict[str, str] = {}
        for line in self.org_file.read_text(encoding="utf-8").splitlines():
            m = re.match(r'\s*-?\s*(id|name|title|unit):\s*"?(.*?)"?\s*$', line)
            if not m:
                continue
            if m.group(1) == "id":
                cur = {}
            cur[m.group(1)] = m.group(2)
            if {"name", "unit", "title"} <= set(cur):
                out.setdefault(cur["name"], " · ".join(x for x in (cur["unit"], cur["title"]) if x))
        return out

    # ── browsing (the Wiki page) ─────────────────────────────────────────────
    def page_type(self, slug: str) -> str:
        """Frontmatter ``type:``, else the folder name, else "page"."""
        m = re.match(r"^---\n(.*?)\n---\n", self.text(slug), re.S)
        t = re.search(r"^type:\s*(\S+)", m.group(1), re.M) if m else None
        if t:
            return t.group(1).strip()
        parent = self._pages[slug].parent
        return parent.name if parent.name not in ("", self.folder.name) else "page"

    def pages(self) -> List[Dict[str, str]]:
        return [{"slug": s, "title": self.title(s), "type": self.page_type(s)} for s in sorted(self._pages)]

    def linked(self, text: str, href: Callable[[str], str]) -> str:
        """Markdown with wiki links turned into markdown links (missing pages stay plain text)."""
        def sub(m: "re.Match[str]") -> str:
            slug, label = m.group(1).strip(), m.group(2)
            if slug not in self._pages:
                return label or slug
            return f"[{label or self.title(slug)}]({href(slug)})"
        return LINK.sub(sub, strip_frontmatter(text)).strip()

    def backlinks(self, slug: str) -> List[Dict[str, str]]:
        if self._linked_from is None:  # built once per Wiki: every page's links, inverted
            self._linked_from = {}
            for other in self._pages:
                for target, _ in LINK.findall(self.text(other)):
                    self._linked_from.setdefault(target.strip(), set()).add(other)
        return [{"slug": o, "title": self.title(o), "type": self.page_type(o)}
                for o in sorted(self._linked_from.get(slug, set()) - {slug})]

    def search(self, query: str, limit: int = 50) -> List[Dict[str, str]]:
        """Pages whose title or text contains every word of the query (title hits first)."""
        words = [w for w in fold(query) if w]
        if not words:
            return self.pages()
        hits = []
        for s in sorted(self._pages):
            title, body = " ".join(fold(self.title(s))), " ".join(fold(self.plain(self.text(s))))
            if all(w in title or w in body for w in words):
                hits.append((0 if all(w in title for w in words) else 1, s))
        return [{"slug": s, "title": self.title(s), "type": self.page_type(s)} for _, s in sorted(hits)[:limit]]

    def plays(self) -> List[Dict[str, Any]]:
        """The user's plays file; with none (not set, or not found), the shipped default plays when enabled."""
        if self.plays_file and self.plays_file.exists():
            data = json.loads(self.plays_file.read_text(encoding="utf-8"))
            return data.get("plays", []) if isinstance(data, dict) else []
        return default_plays() if self.default_plays else []

    @property
    def has_plays(self) -> bool:
        return bool(self.plays_file and self.plays_file.exists()) or self.default_plays

    def plays_for(self, account_name: str, slug: Optional[str], aliases: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        """The plays that apply to one account. Plays are general and apply to every account; a play can be limited
        to one account with ``"account"`` in the plays file (an account name or wiki page)."""
        return [p for p in self.plays() if not p.get("account") or belongs_to(p["account"], account_name, slug, aliases)]


DEFAULT_PLAYS_FILE = Path(__file__).resolve().parent.parent / "starter" / "default_plays.json"


def default_plays() -> List[Dict[str, Any]]:
    """The plays Bublex ships: generic approaches (trigger, keywords, buying-group roles, discovery questions,
    next step) that name no customer and no person. Each is marked ``"default": True``."""
    try:
        data = json.loads(DEFAULT_PLAYS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [dict(p, default=True) for p in data.get("plays", []) if isinstance(p, dict) and p.get("name")]


EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


def name_from_email(address: str) -> str:
    """"jane.doe2@example.com" -> "Jane Doe"."""
    local = re.sub(r"\d+", "", address.split("@")[0])
    return " ".join(p.capitalize() for p in re.split(r"[._-]+", local) if p) or "someone"


def names_not_emails(text: str) -> str:
    """Email addresses in a text replaced by the name they spell: notes and answers name people, they never carry
    email addresses (monday.com people columns often hold them)."""
    return EMAIL.sub(lambda m: name_from_email(m.group(0)), text or "")


def split_extra(entry: str) -> Tuple[str, Optional[str]]:
    """An extra wiki folder as set in the settings: "path" or "path | account" (the account its pages are about)."""
    path, _, account = str(entry).partition(" | ")
    return path.strip(), (account.strip() or None)


def belongs_to(value: Optional[str], account_name: str, slug: Optional[str], aliases: Optional[Dict[str, Any]] = None) -> bool:
    """Does a setting that names an account (a Bublex account name or a wiki account page) mean this account?"""
    if not value:
        return False
    if slug and value == slug:
        return True
    return not value.startswith("acct-") and match_account(value, [account_name], aliases, name_of=lambda a: a) is not None


def match_account(title: str, accounts: List[Any], aliases: Optional[Dict[str, Any]] = None, name_of=lambda a: a.name) -> Optional[Any]:
    """Best Bublex account for a wiki/ledger account name: the shortest account whose words contain the name's
    words or the other way round. ``aliases`` (from the configuration, e.g. {"uc": ["umbrella"]}) treats short
    forms as the same word, in both directions."""
    stop = {"group", "account", "ag", "gmbh", "se", "the", "mbh", "inc", "ltd", "llc", "corp", "plc", "sa", "spa", "bv", "nv"}
    alias: Dict[str, set] = {}
    for short, longs in (aliases or {}).items():
        for long in ([longs] if isinstance(longs, str) else longs or []):
            alias.setdefault(short.lower(), set()).add(str(long).lower())
            alias.setdefault(str(long).lower(), set()).add(short.lower())
    want = set(fold(re.sub(r"\(.*?\)", "", title))) - stop
    best = None
    for acc in accounts:
        have = set(fold(name_of(acc))) - stop
        if not (want and have):
            continue
        tier = 0 if (want <= have or have <= want) else (1 if any(alias.get(w, set()) & have for w in want) else None)
        if tier is None:
            continue
        # a direct word match beats an alias match; the same words beat a shorter name ("Siemens Healthineers" is
        # not "Siemens" when both accounts exist); then the shortest name
        rank = (tier, want != have, len(name_of(acc)))
        if best is None or rank < best[0]:
            best = (rank, acc)
    return best[1] if best else None


# ── PreSales Loop ────────────────────────────────────────────────────────────
def due_date(text: str, year: int) -> Optional[str]:
    """First date in a text as ISO date: "yyyy-mm-dd", else "dd.mm" or "dd.mm.yyyy" (year defaults to ``year``)."""
    iso = re.search(r"\b(\d{4})-(\d{2})-(\d{2})\b", text or "")
    if iso:
        y, mo, d = map(int, iso.groups())
        return f"{y:04d}-{mo:02d}-{d:02d}" if 1 <= mo <= 12 and 1 <= d <= 31 else None
    m = re.search(r"\b(\d{1,2})\.(\d{1,2})\.?(\d{4})?(?!\d)", text or "")
    if not m:
        return None
    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3) or year)
    return f"{y:04d}-{mo:02d}-{d:02d}" if 1 <= mo <= 12 and 1 <= d <= 31 else None


def unsafe_to_run(path: Path) -> Optional[str]:
    """Why a program file should not be run, or None. On POSIX it must belong to this user and nobody else may
    change it (the file and its folder); Windows has no such mode bits, so only the path check applies there."""
    import os
    import stat

    if os.name != "posix":
        return None
    for p in (path, path.parent):
        st = p.stat()
        if st.st_uid != os.getuid():
            return f"{p.name} does not belong to you, so it is not run."
        if st.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
            return f"{p.name} can be changed by other users, so it is not run."
    return None


class PresalesLoop:
    def __init__(self, folder: Path, run_review: bool = False):
        self.folder = folder
        self.run_review = run_review  # running tools/loop.py is opt-in, from the settings file only
        self.ledger_file = folder / "data" / "ledger.json"
        self.pages = folder / "wiki" / "pages"

    @property
    def ok(self) -> bool:
        return self.ledger_file.exists()

    def ledger(self) -> Dict[str, Any]:
        return json.loads(self.ledger_file.read_text(encoding="utf-8")) if self.ok else {}

    def entries(self) -> List[Dict[str, Any]]:
        return list(self.ledger().get("seed", []))

    def todos(self) -> List[Dict[str, Any]]:
        out = []
        for t in self.ledger().get("todo", []):
            out.append({"key": t.get("key"), "label": t.get("label", ""), "account": (t.get("preset") or {}).get("account")})
        return out

    def planned(self) -> List[Dict[str, Any]]:
        out = []
        for p in self.ledger().get("planned", []):
            if isinstance(p, list):
                day, acct, what = (list(p) + ["", "", ""])[:3]
            else:
                day, acct, what = p.get("date"), p.get("account"), p.get("title")
            out.append({"date": day or None, "account": acct or None, "title": what or ""})
        return sorted(out, key=lambda x: x["date"] or "9999")

    def review_pages(self) -> List[Dict[str, str]]:
        """Goals, signals, lessons and metrics pages as plain markdown."""
        out = []
        for folder in ("goals", "signals", "lessons", "analyses"):
            for f in sorted((self.pages / folder).glob("*.md")) if (self.pages / folder).is_dir() else []:
                text = strip_frontmatter(f.read_text(encoding="utf-8"))
                head = next((line[2:].strip() for line in text.splitlines() if line.startswith("# ")), f.stem)
                body = LINK.sub(lambda m: m.group(2) or m.group(1), text).strip()
                out.append({"kind": folder, "slug": f.stem, "title": head, "markdown": body})
        return out

    def review(self, timeout: int = 60) -> Dict[str, Any]:
        """KPIs and goal checks exactly as the PreSales Loop computes them: ``tools/loop.py review --json``.

        That command only reads ``data/ledger.json`` and ``data/config.json`` and prints JSON; it changes
        nothing. Returns ``{"ok": False, "reason": ...}`` when the folder has no such tool or it fails."""
        import subprocess
        import sys

        tool = self.folder / "tools" / "loop.py"
        if not self.run_review:
            return {"ok": False, "reason": 'Goals and KPIs are off. To show them, set "run_review": true under '
                                           '"presales_loop" in the settings file (it runs tools/loop.py from that folder).'}
        if not tool.exists():
            return {"ok": False, "reason": "No tools/loop.py in the PreSales Loop folder."}
        unsafe = unsafe_to_run(tool)
        if unsafe:
            return {"ok": False, "reason": unsafe}
        try:
            run = subprocess.run([sys.executable, str(tool), "review", "--json"], cwd=str(self.folder),
                                 capture_output=True, text=True, timeout=timeout)
            data = json.loads(run.stdout)
        except (subprocess.TimeoutExpired, json.JSONDecodeError, OSError) as exc:
            return {"ok": False, "reason": f"loop.py review did not answer: {exc.__class__.__name__}"}
        if not data.get("ok", True):
            return {"ok": False, "reason": str(data.get("error") or data)[:300]}
        return {"ok": True, "period": data.get("period"), "metrics": data.get("metrics") or {},
                "goals": data.get("goals") or [], "needs": len(data.get("needs") or [])}

    def summary(self, with_review: bool = False) -> Dict[str, Any]:
        entries = self.entries()
        by_month = Counter((e.get("date") or "")[:7] for e in entries if e.get("date"))
        return {
            "found": self.ok,
            "entries": len(entries),
            "by_type": dict(Counter(e.get("type") or "other" for e in entries).most_common()),
            "by_outcome": dict(Counter(e.get("outcome") or "none" for e in entries).most_common()),
            "by_account": dict(Counter(e.get("account") or "none" for e in entries).most_common()),
            "by_role": dict(Counter(e.get("role") or "none" for e in entries).most_common()),
            "by_month": dict(sorted(by_month.items())),
            "recent": sorted(entries, key=lambda e: e.get("date") or "", reverse=True)[:15],
            "todos": self.todos(),
            "planned": self.planned(),
            "pages": self.review_pages(),
            "review": self.review() if with_review else None,
        }


# ── Bob Shell ──────────────────────────────────────────────────────────────────
BOB_STATUS = {"active": "open", "running": "in_progress", "completed": "completed"}


def bob_tasks(db_file: Path) -> List[Dict[str, Any]]:
    """Top-level, not archived, titled Bob tasks; failed attempts (status 'error') are left out."""
    if not db_file or not db_file.exists():
        return []
    try:  # as_uri() makes a valid read-only URI on Windows too (drive letters, spaces, "#" in the path)
        con = sqlite3.connect(f"{db_file.resolve().as_uri()}?mode=ro", uri=True)
    except sqlite3.Error:
        return []
    try:
        rows = con.execute(
            "select id, title, status, directory from tasks where task_type='normal' and time_archived is null "
            "and trim(title) != '' and status != 'error' order by updated_at desc"
        ).fetchall()
    except sqlite3.Error:
        return []
    finally:
        con.close()
    return [{"id": r[0], "title": r[1], "status": r[2], "directory": r[3] or ""} for r in rows]
