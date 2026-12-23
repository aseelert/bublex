"""
Personal sources: read-only readers for files a user keeps next to Bublex
===========================================================================

Three local sources, all optional, all read-only (nothing is ever written back):

* **Markdown wiki** — any folder of markdown pages, whatever wrote it: an Obsidian vault, a MkDocs ``docs``
  folder, a wiki kept by a language model or plain files. Links are read in every common form
  (``[[page]]``, ``[[folder/page]]``, ``[[page#part|label]]``, ``[label](folder/page.md)``), and two files
  with the same name in different folders are both read. Optional ``plays.json`` (hand-picked groups of
  people with a reason) and an org chart YAML (``name`` / ``unit`` / ``title`` per person).
* **PreSales Loop** — the PreSales Loop folder: ``data/ledger.json`` (activity entries,
  to-dos, planned items) and ``wiki/pages/{goals,signals,lessons,analyses}``.
* **Bob Shell** — Bob's local task database (``~/.bob/db/bob.db``, table ``tasks``), opened read-only.

The functions here only parse files and return plain dicts; writing into Bublex happens in
``personal_sources_sync.py`` through the same handlers the MCP tools use. No paths, names or
customer data live in this module: everything comes from the user's own configuration.
"""
from __future__ import annotations

import json
import posixpath
import re
import sqlite3
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import unquote

# the PreSales Loop's review pages: [[page]] and [[page|label]] become their label or name
LINK = re.compile(r"\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]")
# [[page]], [[folder/page]], [[page#part]], [[page|label]], [[page#part|label]] and the embed form ![[page]]
WIKILINK = re.compile(r"(!?)\[\[([^\]|#\n]*)(?:#([^\]|\n]*))?(?:\|([^\]\n]*))?\]\]")
# [label](target) and the picture form ![alt](target); the target may be written <like this> and carry a "title"
MDLINK = re.compile(r"(!?)\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+\"[^\"\n]*\")?\s*\)")
# code: a fenced block or `inline code`; what looks like a link in there is an example, not a link
CODE = re.compile(r"^(```|~~~).*?^\1[^\n]*$|`[^`\n]+`", re.S | re.M)
# what a link to a file that is no page ends with (pictures, documents, Obsidian's own files)
FILE_ENDINGS = re.compile(r"\.(png|jpe?g|gif|svg|webp|bmp|pdf|base|canvas|xlsx?|pptx?|docx?|csv|json|ya?ml|txt|html?|mp[34]|mov|wav|zip)$", re.I)
# pictures the wiki reader shows from inside the wiki folders (served read-only, see ``Wiki.picture_file``)
PICTURE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
                 ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".avif": "image/avif"}
MAX_PICTURE_BYTES = 20_000_000
# the size Obsidian writes after the bar of a picture embed (![[diagram.png|300]]): no alt text
PICTURE_SIZE = re.compile(r"^\d+(x\d+)?$")
# pages that list or log the others; they are shown in the reader but are no knowledge of their own
META_PAGES = {"index", "log", "home", "readme", "welcome"}
# the properties (frontmatter keys) Bublex reads; everything else is left alone
USED_PROPERTIES = {"type", "account", "title"}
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
    """A folder of markdown pages that link to each other. A page is known by its file name ("Kafka"); when two
    files share a name, the one nearest to the top of the folder keeps it and the others are known by their path
    below the folder ("topics/Kafka"), so both are read."""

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
        self._rel: Dict[str, str] = {}  # page -> its path below its folder, without ".md", with "/"
        self._at: Dict[Tuple[int, str], str] = {}  # (folder number, that path in lower case) -> page
        self._tails: Dict[str, List[str]] = {}  # the end of a path in lower case ("topics/kafka", "kafka") -> pages
        self.unread: List[str] = []  # files left out: an extra folder has a page of the same name and path
        for i, f in enumerate([folder] + list(extra_folders or [])):
            if f and f.is_dir():
                # hidden folders such as Obsidian's .trash or .obsidian, and .git, are left out
                files = [p for p in f.rglob("*.md") if not any(part.startswith(".") for part in p.relative_to(f).parts)]
                for p in sorted(files, key=lambda p: (len(p.relative_to(f).parts), str(p))):
                    rel = p.relative_to(f).with_suffix("").as_posix()
                    slug = p.stem if p.stem not in self._pages else rel
                    if slug in self._pages:
                        self.unread.append(str(p))
                        continue
                    self._pages[slug] = p
                    self._origin[slug] = i
                    self._rel[slug] = rel
                    self._at[(i, rel.lower())] = slug
                    parts = rel.lower().split("/")
                    for k in range(len(parts)):
                        self._tails.setdefault("/".join(parts[k:]), []).append(slug)
                    if i:
                        self._extra.add(slug)
        self._pictures: Optional[Dict[str, List[Tuple[int, str]]]] = None  # path end in lower case -> (folder, path)
        self._texts: Dict[str, str] = {}
        self._titles: Dict[str, str] = {}
        self._resolved: Dict[Tuple[str, str, int, bool], Optional[str]] = {}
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
        """The first "# " heading, else the property ``title:``, else the file name."""
        if slug not in self._titles:
            head = next((line for line in strip_frontmatter(self.text(slug)).splitlines() if line.startswith("# ")), None)
            page = self._pages.get(slug)
            self._titles[slug] = (HEADING_PREFIX.sub("", head[2:]).strip() if head else "") or (
                self.frontmatter(slug).get("title") if page else "") or (page.stem if page else slug)
        return self._titles[slug]

    def path(self, slug: str) -> str:
        """The page's path below its wiki folder, with "/" and without ".md" ("topics/Kafka")."""
        return self._rel.get(slug, slug)

    # ── links ────────────────────────────────────────────────────────────────
    def resolve(self, target: str, source: Optional[str] = None, relative: bool = False) -> Optional[str]:
        """The page a link names, the way common tools read it: the page name ("Kafka"), a path from the wiki
        folder ("topics/Kafka") or the end of one, with or without ".md", in upper or lower case. A path that
        starts with "./" or "../", and every markdown link (``relative``), is first read from the folder of the page
        the link is on. A path link never falls back to the bare name: the folder has to fit too. None when no
        page fits."""
        t = (target or "").strip().replace("\\", "/")
        if t.lower().endswith(".md"):
            t = t[:-3]
        if not t:
            return source if source in self._pages else None  # [[#part]]: a part of the same page
        folder = posixpath.dirname(self._rel.get(source, "")) if source else ""
        key = (t, folder, self._origin.get(source, 0) if source else 0, relative)
        if key not in self._resolved:
            self._resolved[key] = self._resolve(t, folder, key[2], relative)
        return self._resolved[key]

    def _resolve(self, t: str, folder: str, origin: int, relative: bool) -> Optional[str]:
        if (relative or t.startswith(".")) and not t.startswith("/"):
            here = posixpath.normpath(posixpath.join(folder, t))
            hit = None if here.startswith("..") else self._at.get((origin, here.lower()))
            if hit:
                return hit
        t = posixpath.normpath(t.lstrip("/")) if t.startswith((".", "/")) else t
        if t.startswith(".."):
            return None
        if not relative and t in self._pages:
            return t
        parts = t.lower().split("/")
        for k in range(max(1, len(parts) - 1)):  # folders in front may be dropped, "folder/name" has to stay
            hits = self._tails.get("/".join(parts[k:]))
            if hits:  # several pages of that name: the one next to the linking page, else in the same wiki folder
                return next((h for h in hits if self._origin[h] == origin and posixpath.dirname(self._rel[h]) == folder), None) \
                    or next((h for h in hits if self._origin[h] == origin), hits[0])
        return None

    # ── pictures ─────────────────────────────────────────────────────────────
    def picture_file(self, root: int, rel: str) -> Optional[Path]:
        """The picture file at ``rel`` below wiki folder number ``root`` (0 = the main folder), or None. Refused:
        anything that leaves the folder ("..", an absolute path, a link that points outside), hidden files and
        folders, files that are no picture, and pictures over 20 MB. Only reads; used to serve the reader's pictures."""
        if not isinstance(root, int) or not 0 <= root < len(self._roots) or not self._roots[root]:
            return None
        rel = (rel or "").replace("\\", "/")
        parts = rel.split("/")
        if not rel or rel.startswith("/") or any(p in ("", ".", "..") or p.startswith(".") or ":" in p or "\x00" in p for p in parts):
            return None
        if Path(rel).suffix.lower() not in PICTURE_TYPES:
            return None
        try:
            base = self._roots[root].resolve(strict=True)
            file = (base / rel).resolve(strict=True)
            file.relative_to(base)  # a link inside the folder that points outside is refused too
            if file.suffix.lower() not in PICTURE_TYPES or not file.is_file() or file.stat().st_size > MAX_PICTURE_BYTES:
                return None
        except (OSError, ValueError, RuntimeError):
            return None
        return file

    def _picture_index(self) -> Dict[str, List[Tuple[int, str]]]:
        if self._pictures is None:
            self._pictures = {}
            for i, root in enumerate(self._roots):
                if not (root and root.is_dir()):
                    continue
                for p in sorted(root.rglob("*"), key=lambda p: (len(p.relative_to(root).parts), str(p))):
                    rel = p.relative_to(root)
                    if p.suffix.lower() not in PICTURE_TYPES or any(part.startswith(".") for part in rel.parts) or not p.is_file():
                        continue
                    parts = rel.as_posix().lower().split("/")
                    for k in range(len(parts)):
                        self._pictures.setdefault("/".join(parts[k:]), []).append((i, rel.as_posix()))
        return self._pictures

    def picture(self, target: str, source: Optional[str] = None) -> Optional[Tuple[int, str]]:
        """(folder number, path below it) of the picture a link names, or None. Read like the pages: from the folder
        of the page the link is on, then from the top of its wiki folder, then by file name (the way Obsidian finds
        ``![[diagram.png]]`` anywhere in the vault): the one next to the page, else in the same wiki folder."""
        t = (target or "").strip().replace("\\", "/")
        if Path(t).suffix.lower() not in PICTURE_TYPES:
            return None
        origin = self._origin.get(source, 0) if source else 0
        folder = posixpath.dirname(self._rel.get(source, "")) if source else ""
        tries = [] if t.startswith("/") else [posixpath.normpath(posixpath.join(folder, t))]
        tries.append(posixpath.normpath(t.lstrip("/")))
        for rel in tries:
            if not rel.startswith("..") and self.picture_file(origin, rel):
                return origin, rel
        parts = [p for p in posixpath.normpath(t.lstrip("/")).lower().split("/") if p not in ("", ".", "..")]
        index = self._picture_index()
        for k in range(len(parts)):
            hits = index.get("/".join(parts[k:]))
            if hits:
                return next((h for h in hits if h[0] == origin and posixpath.dirname(h[1]) == folder), None) \
                    or next((h for h in hits if h[0] == origin), hits[0])
        return None

    def links(self, text: str, source: Optional[str] = None) -> List[Dict[str, Any]]:
        """Every link to a page or a file in a text, in reading order: ``target`` as written, ``slug`` (the page, or
        None), ``part`` (the heading or block after "#"), ``label``, ``embed`` ("!" in front), ``kind`` ("page", or
        "file" for pictures, documents and other files that are no page) and where it stands (``start``, ``end``).
        Web addresses, mail links, links inside the page and anything inside code are no page links and are left out."""
        out = []
        code = [m.span() for m in CODE.finditer(text or "")]

        def in_code(m: "re.Match[str]") -> bool:
            return any(a <= m.start() < b for a, b in code)

        for m in WIKILINK.finditer(text or ""):
            if in_code(m):
                continue
            # inside a table the "|" before the label is written "\\|": the backslash is not part of the name
            target, part = m.group(2).strip().rstrip("\\").strip(), (m.group(3) or "").strip().rstrip("\\").strip()
            slug = self.resolve(target, source)
            out.append({"target": target, "slug": slug, "part": part, "label": (m.group(4) or "").strip(),
                        "embed": bool(m.group(1)), "kind": "file" if not slug and FILE_ENDINGS.search(target) else "page",
                        "start": m.start(), "end": m.end(), "wiki": True})
        for m in MDLINK.finditer(text or ""):
            raw = m.group(3).strip().strip("<>")
            if in_code(m) or not raw or raw.startswith(("#", "//")) or re.match(r"^[A-Za-z][A-Za-z0-9+.\-]*:", raw):
                continue
            target, _, part = raw.partition("#")
            target = unquote(target)
            is_page = target.lower().endswith(".md")
            out.append({"target": target, "slug": self.resolve(target, source, relative=True) if is_page else None, "part": unquote(part),
                        "label": m.group(2).strip(), "embed": bool(m.group(1)), "kind": "page" if is_page else "file",
                        "start": m.start(), "end": m.end(), "wiki": False})
        return sorted(out, key=lambda x: x["start"])

    def targets(self, text: str, source: Optional[str] = None) -> List[str]:
        """The pages a text links to, in reading order (links to pages that do not exist are left out)."""
        return [x["slug"] for x in self.links(text, source) if x["slug"]]

    def _shown(self, link: Dict[str, Any]) -> str:
        """What a link reads as: its label, else the page's title (and the part it points to), else its name."""
        if link["label"]:
            return link["label"]
        if not link["target"]:
            return link["part"]  # [[#part]]: a part of the same page
        name = self.title(link["slug"]) if link["slug"] else posixpath.basename(link["target"])
        return f"{name} › {link['part']}" if link["part"] and link["slug"] else name

    def _rewrite(self, text: str, source: Optional[str], page: Callable[[Dict[str, Any]], str],
                 file: Optional[Callable[[Dict[str, Any]], Optional[str]]] = None) -> str:
        """The text without frontmatter, every page link replaced by ``page(link)`` and every link to a local file
        by ``file(link)`` or, when that gives nothing, by its name. Web links and pictures from the web stay as they are."""
        head = re.match(r"^---\n.*?\n---\n", text or "", re.S)
        body, out, pos = (text or "")[head.end():] if head else (text or ""), [], 0
        for link in self.links(body, source):
            if link["start"] < pos:
                continue  # a link inside the label of another one
            out.append(body[pos:link["start"]])
            if link["kind"] == "page":
                out.append(page(link))
            else:
                out.append((file(link) if file else None)
                           or (self._shown(link) if link["wiki"] or link["embed"] else link["label"] or link["target"]))
            pos = link["end"]
        return "".join(out + [body[pos:]]).strip()

    def plain(self, text: str, source: Optional[str] = None) -> str:
        """Markdown with page links replaced by the linked page's title (or the link label)."""
        return self._rewrite(text, source, self._shown)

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
            page = self.resolve(named.split("|")[0], slug)
            if page and self.is_account(page):
                return page
            hit = next((a for a in self.account_slugs() if self.title(a).lower() == named.lower()), None)
            if hit:
                return hit
        return next((t for t in self.targets(self.text(slug), slug) if self.is_account(t)), None)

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
        links = self.targets(self.text(slug), slug)
        owners = {t for t in links if self.is_account(t)} | {a for a in (self.person_account(t) for t in links if self.is_person(t)) if a}
        return next(iter(owners)) if len(owners) == 1 else None

    def knowledge_folder(self, slug: str) -> bool:
        """Is the page in a wiki folder that holds knowledge only: a folder (the main one or an extra one) with no
        account page and no person page? Such a folder is about products and methods, not about customers, so all
        of its pages may be used for every account. In a folder with account pages only topic pages are."""
        if getattr(self, "_knowledge", None) is None:
            customers = {self._origin[s] for s in self._pages if self.is_account(s) or self.is_person(s)}
            self._knowledge = {i for i in set(self._origin.values()) if i not in customers}
        return slug in self._pages and self._origin[slug] in self._knowledge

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
            links = self.targets(item, page)
            text = self.plain(item, page)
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

    def modified(self, slug: str) -> Optional[str]:
        """When the file was last changed (UTC, ISO), None when it is gone."""
        try:
            stamp = self._pages[slug].stat().st_mtime
        except (KeyError, OSError):
            return None
        return datetime.fromtimestamp(stamp, timezone.utc).isoformat(timespec="seconds")

    def pages(self) -> List[Dict[str, Any]]:
        return [{"slug": s, "title": self.title(s), "type": self.page_type(s), "modified": self.modified(s)} for s in sorted(self._pages)]

    def linked(self, text: str, href: Callable[[str], str], source: Optional[str] = None,
               picture_href: Optional[Callable[[int, str], str]] = None) -> str:
        """Markdown with page links turned into markdown links to ``href(page)`` (missing pages stay plain text).
        With ``picture_href``, an embedded picture inside the wiki folders (``![[diagram.png]]``, ``![alt](img/a.png)``)
        becomes a markdown picture of ``picture_href(folder number, path)``; other files keep their name."""
        def page(link: Dict[str, Any]) -> str:
            shown = self._shown(link)
            return f"[{shown.replace('[', '(').replace(']', ')')}]({href(link['slug'])})" if link["slug"] else shown

        def file(link: Dict[str, Any]) -> Optional[str]:
            if not (picture_href and link["embed"]):
                return None
            hit = self.picture(link["target"], source)
            if not hit:
                return None
            label = link["label"] if link["label"] and not PICTURE_SIZE.match(link["label"]) else posixpath.splitext(posixpath.basename(hit[1]))[0]
            return f"![{label.replace('[', '(').replace(']', ')')}]({picture_href(*hit)})"

        return self._rewrite(text, source, page, file)

    def backlinks(self, slug: str) -> List[Dict[str, str]]:
        if self._linked_from is None:  # built once per Wiki: every page's links, inverted
            self._linked_from = {}
            for other in self._pages:
                for target in self.targets(self.text(other), other):
                    self._linked_from.setdefault(target, set()).add(other)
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

    def check(self, extra_accounts: Optional[List[Optional[str]]] = None, org_account: Optional[str] = None,
              examples: int = 8) -> Dict[str, Any]:
        """What Bublex reads in the wiki folders, for the folder check in the settings: how many pages and of which
        type, which belong to one account and which to all, how many links lead to a page, which do not, the files
        that share a name and the properties the pages carry. Reads only; nothing is written or synced."""
        slugs = sorted(self._pages)
        types: Counter = Counter(self.page_type(s) for s in slugs)
        owned = sum(1 for s in slugs if self.page_owner(s, extra_accounts, org_account))
        meta = [s for s in slugs if posixpath.basename(self._rel[s]).lower() in META_PAGES or self.page_type(s).lower() == "source"]
        total = found = files = 0
        missing: Counter = Counter()
        first: Dict[str, str] = {}
        props: Counter = Counter()
        no_type = 0
        for s in slugs:
            text = self.text(s)
            head = re.match(r"^---\n(.*?)\n---\n", text, re.S)
            keys = set(re.findall(r"^([A-Za-z_][\w\-]*):", head.group(1), re.M)) if head else set()
            props.update(k.lower() for k in keys)
            no_type += "type" not in {k.lower() for k in keys}
            for link in self.links(text[head.end():] if head else text, s):
                if link["kind"] == "file":
                    files += 1
                    continue
                if not link["target"]:
                    continue  # a part of the same page
                total += 1
                if link["slug"]:
                    found += 1
                else:
                    missing[link["target"]] += 1
                    first.setdefault(link["target"], s)
        shared = {name: pages for name, pages in self._tails.items() if "/" not in name and len(pages) > 1}
        per_folder = Counter(self._origin[s] for s in slugs)
        return {
            "found": self.ok, "pages": len(slugs),
            # a folder without account and person pages is a knowledge folder: all its pages are for every account
            "folders": [{"name": self._roots[i].name, "pages": n, "extra": bool(i),
                         "kind": "knowledge" if self.knowledge_folder(next(s for s in slugs if self._origin[s] == i)) else "accounts"}
                        for i, n in sorted(per_folder.items())],
            "types": [{"type": t, "pages": n} for t, n in sorted(types.items(), key=lambda x: (-x[1], x[0]))],
            "account_pages": len(self.account_slugs()), "people_pages": len(self.person_slugs()),
            "for_one_account": owned, "for_every_account": len(slugs) - owned, "meta_pages": len(meta),
            "links": {"total": total, "found": found, "missing": total - found, "files": files,
                      "examples": [{"link": t, "times": n, "page": first[t], "page_title": self.title(first[t])}
                                   for t, n in missing.most_common(examples)]},
            "same_name": {"names": len(shared), "pages": sum(len(p) for p in shared.values()),
                          "examples": [{"name": posixpath.basename(self._rel[p[0]]), "pages": [self._rel[x] for x in p]}
                                       for _, p in sorted(shared.items())[:examples]]},
            "unread": [Path(p).name for p in self.unread[:examples]], "unread_count": len(self.unread),
            "without_type": no_type,
            "properties": [{"name": k, "pages": n, "used": k in USED_PROPERTIES} for k, n in props.most_common(20)],
        }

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


# words left out when names are compared (legal forms and filler)
NAME_STOP = {"group", "account", "ag", "gmbh", "se", "the", "mbh", "inc", "ltd", "llc", "corp", "plc", "sa", "spa", "bv", "nv"}


def alias_words(aliases: Optional[Dict[str, Any]] = None) -> Dict[str, set]:
    """{"uc": ["umbrella"]} as word -> the words it stands for, in both directions."""
    alias: Dict[str, set] = {}
    for short, longs in (aliases or {}).items():
        for long in ([longs] if isinstance(longs, str) else longs or []):
            alias.setdefault(short.lower(), set()).add(str(long).lower())
            alias.setdefault(str(long).lower(), set()).add(short.lower())
    return alias


def name_words(name: str) -> set:
    """The words of a name that count when names are compared (without the part in brackets and legal forms)."""
    return set(fold(re.sub(r"\(.*?\)", "", name or ""))) - NAME_STOP


def match_account(title: str, accounts: List[Any], aliases: Optional[Dict[str, Any]] = None, name_of=lambda a: a.name) -> Optional[Any]:
    """Best Bublex account for a wiki/ledger account name: the shortest account whose words contain the name's
    words or the other way round. ``aliases`` (from the configuration, e.g. {"uc": ["umbrella"]}) treats short
    forms as the same word, in both directions. The same rules match product names and tags to wiki page titles
    (``services/wiki_topics.py``)."""
    stop = NAME_STOP
    alias = alias_words(aliases)
    want = name_words(title)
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
