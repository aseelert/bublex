"""
Account brief: what is going on at an account, and questions about it
======================================================================

Built on the personal sources (``personal_sources.py``) plus what Bublex already holds for the
account (notes, activities, customer contacts, product highlights):

* ``overview()`` — no AI: the latest customer-facing ledger entries (no assets or enablement), open and
  planned activities, the topics and products that come up most (counted in the account's notes and wiki
  page), the plays with their groups, and the organisation from the org chart: the biggest units with
  their head and how many of their people are already known (contacts, play people), and the gaps.
* ``ask()`` — a question such as "who is responsible for X?", "who can I invite to this event?",
  "who works with product Y?". The relevant people (org chart, customer contacts, play groups), notes
  and wiki text are picked by word overlap with the question and handed to the local Ollama model,
  which answers only from that context. The sources are returned with the answer.

Sensitive notes never leave this module: their content is not counted, retrieved or sent to the model.
"""
from __future__ import annotations

import posixpath
import re
from datetime import date
from typing import Any, Callable, Dict, List, Optional, Tuple

import logging

from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel
from app.models.note import Note as NoteModel
from app.services.note_redaction import is_sensitive
from app.services.document_vectors import GENERAL
from app.services.personal_sources import META_PAGES, belongs_to, PresalesLoop, Wiki, fold, match_account, names_not_emails, split_extra, strip_frontmatter

STOP = set("""a about an and are as at be by can could do does for from has have how i in is it me my of on or our over regarding
the their them there these they this to was we what when where which who whom why will with would you your
der die das den dem des ein eine einen und oder ist sind wer wen wem was wie wo welche welcher welches fuer
mit von zu im in am an auf bei kann koennen ich wir uns mich man hat haben an einem einer zum zur dieser diese fur uber
dieses account accounts people person someone somebody
il lo la le gli un una uno di del della dei delle che chi cosa come dove quando quale quali per con su tra fra non sono
ho hai abbiamo posso puoi e o ed mi ci si al alla ai alle nel nella nei qual
le la les un une des de du et ou qui que quoi comment ou quand quel quelle quels quelles pour avec sur dans est sont
je nous vous il elle ils elles ce cette ces mon ma mes notre nos
el la los las un una unos unas de del y o que quien quienes como donde cuando cual cuales para con sobre en es son
yo nosotros me mi mis nuestro nuestra""".split())  # English, German, Italian, French, Spanish question words

logger = logging.getLogger(__name__)

KNOWLEDGE_FLAG = "personal_sources_knowledge_pages"


def words(text: str) -> List[str]:
    """Search words of a text, plus each pair written together ("after sales" also finds "aftersales")."""
    ws = [w for w in fold(text) if len(w) > 2 and w not in STOP]
    topical = [w for w in ws if w not in GENERIC]
    ws = topical or ws  # a question made only of generic words still finds something
    return ws + [a + b for a, b in zip(ws, ws[1:])]


# Words that say what kind of question it is, not what it is about: they must not pick people or plays
# ("invite to the webinar about CDC" is about CDC, not about every play that has a webinar).
GENERIC = set("""invite invitation invitations webinar webinars event events meeting meetings call calls workshop session
next upcoming tomorrow today week responsible owner owns working work works involved know care cares good could should
need needs talk talking ask questions question discovery demo prep prepare einladen webinar termin naechste nachste""".split())


def score(query_words: List[str], text: str) -> int:
    have = set(fold(text))
    joined = " ".join(fold(text))
    return sum(2 if w in have else (1 if w in joined else 0) for w in query_words)


# ── org chart ────────────────────────────────────────────────────────────────
def org_people(wiki: Wiki) -> List[Dict[str, str]]:
    """Every person of the org chart YAML as {name, unit, title, id, parent} (only these fields are parsed)."""
    out: List[Dict[str, str]] = []
    if not wiki.org_file or not wiki.org_file.exists():
        return out
    cur: Dict[str, str] = {}

    def flush() -> None:
        if cur.get("name"):
            out.append({"name": cur["name"], "unit": cur.get("unit", ""), "title": cur.get("title", ""),
                        "id": cur.get("id", ""), "parent": cur.get("parent", "")})

    for line in wiki.org_file.read_text(encoding="utf-8").splitlines():
        m = re.match(r'\s*-?\s*(id|name|title|unit|parent):\s*"?(.*?)"?\s*$', line)
        if not m:
            continue
        if m.group(1) == "id":
            flush()
            cur = {}
        cur[m.group(1)] = m.group(2)
    flush()
    return out


# ── topics ───────────────────────────────────────────────────────────────────
def topic_terms(db: Session, cfg: Dict[str, Any], plays: List[Dict[str, Any]]) -> List[Tuple[str, List[str]]]:
    """(topic name, keywords) from the configured topics, Bublex's product highlights and play keywords."""
    from app.models.product_highlight import ProductHighlight

    terms: List[Tuple[str, List[str]]] = []
    for t in cfg.get("topics") or []:
        if t.get("name"):
            terms.append((t["name"], [k for k in t.get("keywords") or [t["name"]] if k]))
    for p in db.query(ProductHighlight).filter(ProductHighlight.is_competitor.is_(False)).all():
        terms.append((p.product_name, [p.product_name]))
    covered = {k.lower() for _, kws in terms for k in kws}
    for play in plays:
        for k in play.get("keywords") or []:
            if k.lower() not in covered:  # a play keyword a product already lists is counted under that product
                terms.append((k, [k]))
                covered.add(k.lower())
    seen, out = set(), []
    for name, kws in terms:
        if name.lower() not in seen:
            seen.add(name.lower())
            out.append((name, kws))
    return out


def count_topics(terms: List[Tuple[str, List[str]]], texts: List[str], limit: int = 10) -> List[Dict[str, Any]]:
    """How many of the texts mention each topic (short all-caps keywords match case-sensitively)."""
    rows = []
    for name, kws in terms:
        pats = [re.compile(rf"\b{re.escape(k)}\b") if (k.isupper() and len(k) <= 5) else re.compile(rf"\b{re.escape(k)}\b", re.I) for k in kws]
        n = sum(1 for t in texts if any(p.search(t) for p in pats))
        if n:
            rows.append({"topic": name, "mentions": n})
    return sorted(rows, key=lambda r: (-r["mentions"], r["topic"]))[:limit]


# ── shared loading ───────────────────────────────────────────────────────────
class AccountContext:
    def __init__(self, db: Session, account: AccountModel, cfg: Dict[str, Any], wiki: Wiki, loop: PresalesLoop):
        self.db, self.account, self.cfg, self.wiki, self.loop = db, account, cfg, wiki, loop
        amap = cfg.get("account_map") or {}
        self.keys = {k for k, v in amap.items() if str(v) == str(account.id)}
        self.slug = next((k for k in self.keys if wiki.page(k) and wiki.is_account(k)), None)
        if not self.slug and wiki.ok:  # by name, among the pages not set to another account (or to never) in account_map
            free = [p for p in wiki.account_pages() if p["slug"] not in amap]
            hit = match_account(account.name, free, cfg.get("account_aliases"), name_of=lambda p: p["title"])
            self.slug = hit["slug"] if hit else None
        w, aliases = cfg.get("wiki") or {}, cfg.get("account_aliases")
        # the org chart describes one customer; older settings tied it to the plays account
        self.has_org = belongs_to(w.get("org_chart_account") or w.get("plays_account"), account.name, self.slug, aliases)
        # plays apply to every account as an approach (name, keywords); their groups, people, reasons and actions
        # come from one customer's org chart: only the account the org chart (or the play itself) belongs to gets them
        self.plays = [p if (p.get("account") or self.has_org) else dict(p, groups=[])
                      for p in (wiki.plays_for(account.name, self.slug, aliases) if getattr(wiki, "has_plays", wiki.plays_file) else [])]
        self.notes = [n for n in db.query(NoteModel).filter(NoteModel.account_id == account.id).all() if not is_sensitive(n)]
        self.documents = self._documents()

    TOPIC_TYPES = {"theme", "themes", "topic", "topics", "session", "sessions", "series", "product", "products", "initiative"}

    @property
    def knowledge(self) -> bool:
        """Feature switch *Knowledge pages for every account*: pages that name no customer count as knowledge."""
        if getattr(self, "_knowledge", None) is None:
            from app.features import is_enabled

            self._knowledge = is_enabled(self.db, KNOWLEDGE_FLAG)
        return self._knowledge

    def is_meta(self, slug: str) -> bool:
        """An index, log or source page: it lists or logs the others and is no knowledge of its own."""
        return posixpath.basename(self.wiki.path(slug)).lower() in META_PAGES or self.wiki.page_type(slug).lower() == "source"

    def is_knowledge(self, slug: str) -> bool:
        """A page of a knowledge folder (a wiki folder without account and person pages) that is no index, log or
        source page, while the switch is on. Whether it may be used still depends on its text: see ``relevant``."""
        return self.knowledge and self.wiki.knowledge_folder(slug) and not self.is_meta(slug)

    def knowledge_keys(self) -> set:
        """The vector-store keys and titles of the knowledge pages, to recognise their passages."""
        if getattr(self, "_knowledge_keys", None) is None:
            from app.services.document_vectors import doc_key

            pages = [s for s in self.wiki.slugs("") if self.is_knowledge(s)]
            self._knowledge_keys = {doc_key(str(self.wiki.page(s))) for s in pages}
            others = {self.wiki.title(s) for s in self.wiki.slugs("") if s not in set(pages)}
            self._knowledge_keys |= {self.wiki.title(s) for s in pages} - others  # a passage without a key: by its title
        return self._knowledge_keys

    def names_no_other_customer(self, text: str) -> bool:
        """True when a text names no other customer: no other account in Bublex, and none of the wiki's other
        account pages, their people or their companies. Only such a text may be used for every account."""
        if getattr(self, "_other_accounts", False) is False:
            names = sorted((a.name for a in self.db.query(AccountModel).filter(AccountModel.id != self.account.id).all()
                            if a.name and len(a.name.strip()) >= 4), key=len, reverse=True)
            self._other_accounts = re.compile(r"(?<!\w)(" + "|".join(re.escape(n.strip()) for n in names) + r")(?!\w)", re.I) if names else None
        _, theirs = self._names()
        return not (theirs and theirs.search(text)) and not (self._other_accounts and self._other_accounts.search(text))

    def relevant(self, slug: str, question: str) -> bool:
        """Is a wiki page fit for this account's answer? Pages about another account never are; a page about no
        single account is when it explains a topic (theme, session, series, product), mentions this account or
        its people, or (feature switch *Knowledge pages for every account*) names no other customer at all;
        a person page with no known account only when the question names the person."""
        if not self.owns(slug):
            return False
        w = self.cfg.get("wiki") or {}
        extras = [split_extra(x)[1] for x in w.get("extra_paths") or [] if x]
        if self.wiki.page_owner(slug, extras, w.get("org_chart_account") or w.get("plays_account")):
            return True  # this account's own page
        if self.wiki.is_person(slug):
            name = " ".join(fold(self.wiki.person_name(slug)))
            return bool(name) and name in " ".join(fold(question))
        if self.wiki.page_type(slug).lower() in self.TOPIC_TYPES:
            return True
        mine, _ = self._names()
        text = self.wiki.plain(self.wiki.text(slug), slug)
        if mine and mine.search(text):
            return True
        return self.is_knowledge(slug) and self.names_no_other_customer(text)

    def topic_titles(self) -> set:
        if getattr(self, "_topic_titles", None) is None:
            self._topic_titles = {self.wiki.title(s) for s in self.wiki.slugs("") if self.wiki.page_type(s).lower() in self.TOPIC_TYPES}
        return self._topic_titles

    def owns(self, slug: str) -> bool:
        """Is a wiki page about this account or about no single account? Pages about other accounts are left out of
        its answers, so one customer's people and plans never show up in another customer's answer."""
        w = self.cfg.get("wiki") or {}
        extras = [split_extra(x)[1] for x in w.get("extra_paths") or [] if x]
        owner = self.wiki.page_owner(slug, extras, w.get("org_chart_account") or w.get("plays_account"))
        if not owner:
            return True
        if self.wiki.page(owner) and self.wiki.is_account(owner):
            return owner == self.slug
        return belongs_to(owner, self.account.name, self.slug, self.cfg.get("account_aliases"))

    def _names(self) -> Tuple[Optional["re.Pattern[str]"], Optional["re.Pattern[str]"]]:
        """Patterns for this account's names and for every other account and its people (from the wiki)."""
        if getattr(self, "_name_patterns", None) is None:
            def title(slug: str) -> str:
                return re.sub(r"^\w+:\s*", "", self.wiki.title(slug)).strip()

            aliases = self.cfg.get("account_aliases")
            mine = {self.account.name} | ({title(self.slug)} if self.slug else set())
            other_accounts = {a for a in self.wiki.account_slugs() if a != self.slug
                              and not belongs_to(title(a), self.account.name, self.slug, aliases)}
            theirs = {title(a) for a in other_accounts}
            others = [p for p in self.wiki.person_slugs() if self.wiki.person_account(p) in other_accounts]
            theirs |= {self.wiki.person_name(p) for p in others}
            # the companies those people work for ("Jo Doe (Initech GmbH)"), also without the legal form
            orgs = {self.wiki.person_org(p) for p in others} - {None, ""}
            theirs |= orgs | {re.sub(LEGAL_FORM, "", o).strip() for o in orgs}
            mine |= {self.wiki.person_name(p) for p in self.wiki.person_slugs() if self.slug and self.wiki.person_account(p) == self.slug}

            def pattern(names: set) -> Optional["re.Pattern[str]"]:
                names = sorted((n for n in names if len(n) >= 3), key=len, reverse=True)
                return re.compile(r"(?<!\w)(" + "|".join(re.escape(n) for n in names) + r")(?!\w)", re.I) if names else None

            self._name_patterns = (pattern(mine), pattern(theirs - mine))
        return self._name_patterns

    def trim(self, text: str) -> str:
        """A general page or passage without the lines that are only about other accounts (a next-actions list or
        an analysis covers many customers; only this account's lines and the general ones go into its answer)."""
        mine, theirs = self._names()
        if not theirs:
            return text

        def only_theirs(part: str) -> bool:
            return bool(theirs.search(part)) and not (mine and mine.search(part))

        out = []
        for line in text.split("\n"):
            if not theirs.search(line):
                out.append(line)
            elif not only_theirs(line):  # a paragraph about several accounts: keep its sentences about this one;
                kept, other = [], False  # a sentence that names nobody is about whoever the sentence before named
                for s in re.split(r"(?<=[.!?;:])\s+", line):
                    if theirs.search(s) or (mine and mine.search(s)):
                        other = only_theirs(s)
                    if not other:
                        kept.append(s)
                out.append(" ".join(kept))
        return "\n".join(out)

    def page_text(self, slug: str) -> str:
        text = self.wiki.plain(self.wiki.text(slug))
        w = self.cfg.get("wiki") or {}
        extras = [split_extra(x)[1] for x in w.get("extra_paths") or [] if x]
        general = not self.wiki.page_owner(slug, extras, w.get("org_chart_account") or w.get("plays_account"))
        return self.trim(text) if general else text

    def _documents(self) -> List[Dict[str, Any]]:
        from pathlib import Path

        from app.services.document_folders import DocumentIndex

        index = self.cfg.get("_documents_index")
        return DocumentIndex(Path(index)).for_account(self.account.id) if index else []

    def ledger_entries(self) -> List[Dict[str, Any]]:
        names = {k for k in self.keys if not (self.wiki.page(k) and self.wiki.is_account(k))}
        out = []
        for e in self.loop.entries() if self.loop.ok else []:
            acct = e.get("account") or ""
            if acct in names or (not names and match_account(acct, [self.account], self.cfg.get("account_aliases")) is not None):
                out.append(e)
        return sorted(out, key=lambda e: e.get("date") or "", reverse=True)

    def planned(self) -> List[Dict[str, Any]]:
        names = {k for k in self.keys if not (self.wiki.page(k) and self.wiki.is_account(k))}
        today = date.today().isoformat()
        return [p for p in (self.loop.planned() if self.loop.ok else [])
                if (p.get("account") in names) and (not p.get("date") or p["date"] >= today)]


# Ledger entry types that are work with the customer; assets, enablement and internal feedback are not "what's going on".
CUSTOMER_TYPES = {"discovery", "workshop", "poc", "demo", "deal", "event", "outreach"}


def is_placeholder(name: str) -> bool:
    """Org-chart stand-ins such as "xxx", "N.N." or "tbd" are not people."""
    return bool(re.fullmatch(r"\s*(x+|n\.?\s*n\.?|tbd|vacant|offen|-+)\s*", name or "", re.I))


def unit_group(unit: str) -> str:
    """'ORG-AB/4' -> 'ORG-AB': the org unit a sub-team belongs to."""
    return (unit or "").split("/")[0].strip()


def top_units(org: List[Dict[str, str]]) -> Dict[str, Dict[str, str]]:
    """person id -> the head of the top-level unit they are in (the person right below the chart's root on their
    reporting chain). Charts rarely name their units, so the top unit is told by its head's unit and title."""
    by_id = {p["id"]: p for p in org if p.get("id")}
    out: Dict[str, Dict[str, str]] = {}
    for p in org:
        chain, cur = [], p
        while cur and cur.get("id") not in chain and len(chain) < 50:
            chain.append(cur.get("id"))
            parent = by_id.get(cur.get("parent") or "")
            if not parent or not by_id.get(parent.get("parent") or ""):  # cur's parent is the root (or there is none)
                break
            cur = parent
        if p.get("id") and cur:
            out[p["id"]] = cur
    return out


def coverage(org: List[Dict[str, str]], contacts: set, in_plays: set = frozenset()) -> List[Dict[str, Any]]:
    """Every top-level unit with its head, size, the people who are customer contacts and the people the plays
    name (two different things: a play can target people we have never met), biggest first."""
    tops = top_units(org)
    rows: Dict[str, Dict[str, Any]] = {}
    for p in org:
        head = tops.get(p.get("id", ""))
        if not head or is_placeholder(p["name"]):
            continue
        r = rows.setdefault(head["id"], {"unit": head["unit"], "head": head["name"], "head_title": head["title"], "people": 0,
                                         "known": [], "in_plays": []})
        r["people"] += 1
        if p["name"] in contacts:
            r["known"].append(p["name"])
        elif p["name"] in in_plays:
            r["in_plays"].append(p["name"])
    return sorted(rows.values(), key=lambda r: (-r["people"], r["unit"]))


def organisation(org: List[Dict[str, str]], known: set, limit: int = 8) -> Dict[str, Any]:
    """The biggest units with their head, size and how many of their people we already know, plus the biggest gaps."""
    groups: Dict[str, List[Dict[str, str]]] = {}
    for p in org:
        if unit_group(p["unit"]):
            groups.setdefault(unit_group(p["unit"]), []).append(p)
    rows = []
    for code, members in groups.items():
        head = next((m for m in members if m["unit"].strip() == code and not is_placeholder(m["name"])), None)
        names = [m["name"] for m in members if m["name"] in known]
        rows.append({"unit": code, "head": {"name": head["name"], "title": head["title"]} if head else None,
                     "people": len(members), "known": len(names), "known_names": names[:3]})
    rows.sort(key=lambda r: (-r["known"], -r["people"], r["unit"]))
    gaps = sorted((r for r in rows if r["known"] == 0), key=lambda r: (-r["people"], r["unit"]))
    return {"units": len(rows), "people": len(org), "known": sum(r["known"] for r in rows),
            "covered": rows[:limit], "gaps": gaps[:5]}


def _patterns(keywords: List[str]) -> List["re.Pattern"]:
    """Short all-caps keywords (CDC, DORA) match case-sensitively, the rest ignore case; always whole words."""
    return [re.compile(rf"\b{re.escape(k)}\b") if (k.isupper() and len(k) <= 5) else re.compile(rf"\b{re.escape(k)}\b", re.I)
            for k in keywords if k]


WIKI_COPY = "Source: wiki ·"


def is_wiki_copy(note: Any) -> bool:
    """A note the sync copied from the wiki: the user's own picture of the account (often inferred), not a conversation."""
    return WIKI_COPY in (getattr(note, "content", None) or "")


def play_fit(play: Dict[str, Any], notes: List[Any], contacts: List[Any], limit: int = 3) -> Dict[str, Any]:
    """How a play fits one account, computed from the account's own data (no model, nothing invented):

    - ``evidence``: the account's notes that mention a play keyword, newest first, with the words that matched;
    - ``roles``: each buying-group role of the play with the account's contacts whose job title fits it;
      a role nobody fits stays empty and is shown as missing;
    - ``raised``: whether the play's topic came up with this customer at all (no evidence = a gap to open)."""
    pats = _patterns(list(play.get("keywords") or []))
    hits = []
    for n in notes:
        text = f"{n.title or ''}\n{n.content or ''}"
        words = sorted({m.group(0) for p in pats for m in [p.search(text)] if m}, key=str.lower)
        if words:
            hits.append((getattr(n, "created_at", None) or getattr(n, "updated_at", None), n, words))
    hits.sort(key=lambda h: (h[0] is None, -(h[0].timestamp() if h[0] else 0)))
    evidence = [{"note_id": n.id, "title": n.title or "Untitled note",
                 "date": d.date().isoformat() if d else None, "matched": w[:4]} for d, n, w in hits[:limit]]
    roles = []
    for r in play.get("roles") or []:
        tpats = _patterns(list(r.get("titles") or []))
        people = [{"customer_id": c.id, "name": c.name, "title": c.title}
                  for c in contacts if c.title and any(p.search(c.title) for p in tpats)]
        roles.append({"role": r.get("role"), "people": people[:3]})
    # the contacts linked to the notes that mention the play: often the people to talk to, even without job titles
    seen: Dict[int, Dict[str, Any]] = {}
    for _, n, _ in hits:
        for c in getattr(n, "assigned_customers", None) or []:
            seen.setdefault(c.id, {"customer_id": c.id, "name": c.name, "title": c.title})
    customer = sum(1 for _, n, _ in hits if not is_wiki_copy(n))
    return {"raised": bool(hits), "mentions": len(hits), "customer_mentions": customer, "evidence": evidence, "roles": roles,
            "in_notes": list(seen.values())[:4]}


_STAGE_RANK = {"engage": 1, "qualify": 2, "design": 3, "propose": 4, "negotiate": 5, "closing": 6}


def play_status(play: Dict[str, Any], raised: bool, notes: List[Any], opportunities: List[Any], wiki_only: bool = False) -> Dict[str, Any]:
    """Where a play stands at the account, in one word: potential (the customer talks about it) against progression
    (an open opportunity for it). An opportunity belongs to the play when its title, or a note linked to it,
    names a play keyword. Kinds: ``advanced`` (opportunity at Design or later), ``early`` (Engage/Qualify or no
    stage), ``gap`` (talked about, no opportunity: the one to act on), ``not_raised``. ``raised`` counts the account's
    own notes only: a play that only the copied wiki page names (``wiki_only``) is the user's plan, often inferred,
    and stays ``not_raised`` with a label that says so."""
    pats = _patterns(list(play.get("keywords") or []))
    by_id = {n.id: f"{n.title or ''}\n{n.content or ''}" for n in notes}
    mine = []
    for o in opportunities:
        if o.archived or (o.stage or "") == "closed":
            continue
        texts = [o.title or ""] + [by_id[i] for i in o.note_ids if i in by_id]
        if any(p.search(t) for p in pats for t in texts):
            mine.append(o)
    if mine:
        best = max(mine, key=lambda o: _STAGE_RANK.get(o.stage or "", 0))
        rank = _STAGE_RANK.get(best.stage or "", 0)
        stage = (best.stage or "no stage").capitalize()
        more = f" (+{len(mine) - 1})" if len(mine) > 1 else ""
        return {"kind": "advanced" if rank >= 3 else "early", "label": f"Opportunity at {stage}{more}",
                "opportunity": {"id": best.id, "title": best.title, "stage": best.stage, "link": best.link}}
    if raised:
        return {"kind": "gap", "label": "Talked about, no opportunity yet", "opportunity": None}
    label = "Only in your wiki, not raised with the customer yet" if wiki_only else "Not raised yet"
    return {"kind": "not_raised", "label": label, "opportunity": None}


def overview(db: Session, account: AccountModel, cfg: Dict[str, Any], wiki: Wiki, loop: PresalesLoop) -> Dict[str, Any]:
    ctx = AccountContext(db, account, cfg, wiki, loop)
    entries = [e for e in ctx.ledger_entries() if (e.get("type") or "") in CUSTOMER_TYPES]
    items = (db.query(ActionItemModel).filter(ActionItemModel.account_id == account.id, ActionItemModel.is_archived.is_(False)).all())
    open_items = [i for i in items if (i.status.value if hasattr(i.status, "value") else str(i.status)) in ("open", "in_progress")]
    open_items.sort(key=lambda i: (i.due_date is None, i.due_date or date.max))
    texts = [f"{n.title}\n{n.content or ''}" for n in ctx.notes]
    if ctx.slug:
        texts.append(wiki.plain(wiki.text(ctx.slug)))
    themes = []
    if ctx.slug:
        themes = [{"slug": s, "title": wiki.title(s)} for s in wiki.targets(wiki.text(ctx.slug), ctx.slug) if wiki.page_type(s) == "theme"]
        themes = list({t["slug"]: t for t in themes}.values())
    org = org_people(wiki) if ctx.has_org else []
    known = {c.name for c in account.assigned_customers or []} | {n for p in ctx.plays for g in p.get("groups", []) for n in g.get("people", [])}
    plays = []
    contacts = list(account.assigned_customers or [])
    for play in ctx.plays:
        groups = play.get("groups", [])
        fit = play_fit(play, ctx.notes, contacts)
        fit["status"] = play_status(play, fit["customer_mentions"] > 0, ctx.notes, list(account.opportunities or []),
                                    wiki_only=fit["raised"] and not fit["customer_mentions"])
        plays.append({"play": play.get("name"), "groups": len(groups),
                      "people": len({n for g in groups for n in g.get("people", [])}),
                      "actions": [g.get("label", "").split(":", 1)[1].strip() for g in groups if g.get("label", "").startswith("Action:")],
                      "default": bool(play.get("default")), "trigger": play.get("trigger"),
                      "discovery": list(play.get("discovery") or [])[:3], "next_step": play.get("next_step"), **fit})
    # plays the customer already talks about first (most mentions), then the ones never raised: the gaps
    plays.sort(key=lambda p: (not p["raised"], -p["mentions"]))
    return {
        "account_id": account.id,
        "wiki_slug": ctx.slug,
        "recent": [{"date": e.get("date"), "type": e.get("type"), "outcome": e.get("outcome"), "title": e.get("title")} for e in entries[:6]],
        "entries_90_days": sum(1 for e in entries if (e.get("date") or "") >= (date.fromordinal(date.today().toordinal() - 90)).isoformat()),
        "open_activities": len(open_items),
        # "next" is from today on (local date); open items with a past date are overdue, not next
        "next_activities": [{"id": i.id, "title": i.title, "due_date": i.due_date.isoformat()}
                            for i in open_items if i.due_date and i.due_date >= date.today()][:5],
        "overdue_activities": sum(1 for i in open_items if i.due_date and i.due_date < date.today()),
        "planned": ctx.planned()[:5],
        "topics": count_topics(topic_terms(db, cfg, ctx.plays), texts),
        "themes": themes,
        "plays": plays,
        # what is missing for this account, so an empty block says why instead of staying blank
        "missing": [m for m, gone in (("wiki", not wiki.ok), ("wiki_page", wiki.ok and not ctx.slug),
                                      ("org_chart", not (wiki.org_file and wiki.org_file.exists())),
                                      ("contacts", not contacts), ("job_titles", bool(contacts) and not any(c.title for c in contacts)))
                    if gone],
        "organisation": organisation(org, known) if org else None,
        "initiatives": initiatives(wiki) if ctx.has_org else [],
        "documents": {"count": len(ctx.documents),
                      "latest": [{"title": d["title"], "modified": d.get("modified"), "folder": d.get("folder")} for d in ctx.documents[:5]]},
    }


def initiatives(wiki: Wiki, limit: int = 8) -> List[Dict[str, Any]]:
    """Pages of type "initiative" (e.g. from a deck wiki), ranked by how many other pages link to them."""
    pages = [p for p in wiki.pages() if p["type"] == "initiative"]
    if not pages:
        return []
    wanted = {p["slug"] for p in pages}
    counts = {s: 0 for s in wanted}
    by_type: Dict[str, Dict[str, int]] = {s: {} for s in wanted}
    for other in wiki.pages():
        if other["slug"] in wanted:
            continue
        for linked in set(wiki.targets(wiki.text(other["slug"]), other["slug"])) & wanted:
            counts[linked] += 1
            by_type[linked][other["type"]] = by_type[linked].get(other["type"], 0) + 1
    ranked = sorted(pages, key=lambda p: (-counts[p["slug"]], p["title"]))[:limit]
    return [{"slug": p["slug"], "title": p["title"], "pages": counts[p["slug"]], "by_type": by_type[p["slug"]]} for p in ranked]


# ── questions ────────────────────────────────────────────────────────────────
ASK_PROMPT = """You help {reader} who looks after the account "{account}". Today is {today}. A date from today on is
upcoming ("on <date>"); only a date before today is past ("was planned for <date>"). Never call a past date upcoming.
Answer the question using ONLY the context below. When you name a person, give their unit and role as written in the context.
Name a person's company only when the context states it for that person; never infer it from the question. The top unit
in the org chart lines says where a person sits.
If the context does not contain the answer, say so in one sentence and say what is missing; never invent names, units or roles.
People are customers only when they come from the org chart, the plays or the customer contacts. {team} colleagues (anyone labelled
"{team} owner", "{team} people", "{team} involved" or "{team} SE", or named as the {team} account team) are never customer contacts, attendees or
experts on the customer side; mention them only as the {team} person who owns a topic.
The reader is the {role}: write "you" for them. Notes in the first person ("I", "my role") are the {role}'s own notes;
never write "I" or "my" as if you were the {role}.
Only use context that is about "{account}" or about no single customer; leave out anything that is about another company.
For what to do next or what matters most, prefer items dated from today on or in the last 30 days; an older item
only if it is still open, and then say how old it is.
Name people, never their email addresses. Keep the answer under 350 words and finish every sentence: for a long list
give the 10 most relevant. Numbers marked COMPUTED are exact counts; prefer them over numbers in the other context.
Give exactly what is asked for. Questions to ask (discovery, qualification, a workshop) -> the questions themselves, word
for word as you would ask them, in quotes, 2-4 per person or topic, each with whom to ask and why (one short clause);
never replace them with advice about whom to talk to. An e-mail or message -> its text, ready to send. An outline,
agenda or slides -> numbered items, each with a title and 2-3 bullets. A list -> the list. Next (best) actions -> 3-5
actions, overdue ones first, each: what to do, why (the fact or news headline with its date), with whom, by when; use
a news item only when it gives a concrete reason to act now.
Answer in the language of the question. Use bullet points, most relevant first; for "who" questions a short list.
Only for a general "how do I prepare" (no deliverable named) cover: who the person is and how engaged, what they
care about, what is still open or must be checked (next actions, assumptions to replace, data caveats), and who else to involve.

{conversation}Question: {question}

Context:
{context}"""


FALLBACK_NOTES = 4  # recent notes given when no note matches the words of a question


def retrieve(ctx: AccountContext, question: str, people_limit: int = 25, use_wiki: bool = True) -> Dict[str, Any]:
    """Everything relevant to a question. ``use_wiki=False`` leaves out the wiki pages (the account page, related
    pages, wiki passages and the notes synced from the wiki) but keeps the plays, the org chart, the other notes and
    the documents: that is the "without wiki" side of the comparison in compare_answers."""
    qw = words(question)
    org = org_people(ctx.wiki) if ctx.has_org else []
    people = sorted(((score(qw, f"{p['title']} {p['unit']} {p['name']}"), p) for p in org), key=lambda x: -x[0])
    people = [p for s, p in people if s > 0][:people_limit]
    contacts = sorted(((score(qw, f"{c.name} {c.title or ''}"), c) for c in ctx.account.assigned_customers or []), key=lambda x: -x[0])
    all_contacts = [{"name": c.name, "title": c.title or ""} for s, c in contacts][:15]
    contacts = [{"name": c.name, "title": c.title or ""} for s, c in contacts if s > 0][:15]
    groups = []
    for play in ctx.plays:
        for g in play.get("groups", []):
            s = score(qw, f"{play.get('name')} {' '.join(play.get('keywords') or [])} {g.get('label', '')} {g.get('why', '')}")
            if s > 0:
                groups.append((s, play.get("name"), g))
    groups = [{"play": n, "label": g.get("label"), "why": g.get("why"), "people": g.get("people", [])}
              for s, n, g in sorted(groups, key=lambda x: -x[0])[:6]]
    # "which play fits?" asks about every play; otherwise only the plays the question's words point at
    about_plays = bool({"play", "plays", "playbook", "playbooks"} & set(fold(question)))
    general_plays = []
    for p in ctx.plays:
        if p.get("groups") or not (about_plays or score(qw, f"{p.get('name')} {' '.join(p.get('keywords') or [])}") > 0):
            continue
        fit = play_fit(p, ctx.notes, list(ctx.account.assigned_customers or []))
        general_plays.append({"play": p.get("name"), "keywords": list(p.get("keywords") or []), "trigger": p.get("trigger"),
                              "next_step": p.get("next_step"), "mentions": fit["mentions"],
                              "roles": [{"role": r["role"], "people": [x["name"] for x in r["people"]]} for r in fit["roles"]]})
    own_notes = ctx.notes if use_wiki else [n for n in ctx.notes if not is_wiki_copy(n)]
    notes = sorted(((score(qw, f"{n.title} {n.content or ''}"), n) for n in own_notes), key=lambda x: -x[0])
    matched_notes = [n for s, n in notes if s > 0][:8]
    # Nothing matched the words: give the account's most recent notes instead of an empty answer (this account's notes only).
    recent_fallback = not matched_notes
    if recent_fallback:
        matched_notes = sorted(own_notes, key=lambda n: str(n.updated_at or n.created_at or ""), reverse=True)[:FALLBACK_NOTES]
    notes = [{"id": n.id, "title": n.title, "text": re.sub(r"\s+", " ", (n.content or ""))[:400]} for n in matched_notes]
    wiki_text = ctx.wiki.plain(ctx.wiki.text(ctx.slug))[:2000] if (ctx.slug and use_wiki) else ""
    wiki_pages = related_wiki_pages(ctx.wiki, question, skip={ctx.slug} if ctx.slug else set(), keep=lambda s: ctx.relevant(s, question),
                                    text_of=ctx.page_text, knowledge=ctx.is_knowledge) if use_wiki else []
    wiki_passages = vector_passages(ctx, question, "wiki", skip={w["title"] for w in wiki_pages}) if use_wiki else []
    by_id = {p["id"]: p for p in org if p.get("id")}
    managers = {p["parent"]: by_id[p["parent"]] for p in people if p.get("parent") in by_id}
    tops = top_units(org) if people else {}
    tops = {p["id"]: tops[p["id"]] for p in people if p.get("id") in tops}
    units = []
    if org and set(qw) & ORG_WORDS:
        units = coverage(org, {c.name for c in ctx.account.assigned_customers or []},
                         {n for p in ctx.plays for g in p.get("groups", []) for n in g.get("people", [])})
    going_on, news = {}, []
    asks_news = bool(set(fold(question)) & NEWS_WORDS) or "what's new" in question.lower() or "whats new" in question.lower() or "what is new" in question.lower()
    if set(qw) & ACTION_WORDS or "should i" in question.lower():
        going_on, news = what_is_going_on(ctx), matched_news(ctx)
    elif asks_news:
        news = matched_news(ctx, limit=8)
    if not (people or groups or contacts):
        # Nothing named a person: a question like "who can I invite to the next webinar?" has no topic word. The account's
        # own customer contacts (few) are then still the best answer to "who", and its open activities say what is going on.
        contacts = all_contacts
        if not going_on:
            going_on = {"open": what_is_going_on(ctx)["open"][:6]}
    lists = []
    if set(qw) & INITIATIVE_WORDS:
        lists = [i for i in initiatives(ctx.wiki, limit=15) if ctx.owns(i["slug"])]
    return {"people": people, "managers": managers, "top_units": tops, "units": units, "initiatives": lists,
            "going_on": going_on, "news": news, "general_plays": general_plays, "contacts": contacts, "play_groups": groups, "notes": notes, "notes_are_recent": recent_fallback, "wiki": wiki_text,
            "wiki_pages": wiki_pages, "wiki_passages": wiki_passages, "documents": document_passages(ctx, question, qw)}


LEGAL_FORM = re.compile(r"\s+(ag|se|gmbh|mbh|kg|inc\.?|ltd\.?|llc|corp\.?|plc|s\.?p\.?a\.?|s\.?a\.?|b\.?v\.?|n\.?v\.?)$", re.I)
INITIATIVE_WORDS = {"initiative", "initiatives", "initiativen", "iniziativa", "iniziative", "initiativa", "programme",
                    "programmes", "program", "programs", "programm", "projects", "projekte", "progetti"}
ACTION_WORDS = {"next", "action", "actions", "todo", "todos", "priority", "priorities", "prioritise", "prioritize", "focus",
                "nächste", "naechste", "aktionen", "schritte", "prossime", "prossimo", "azioni", "priorità", "priorita"}
NEWS_WORDS = {"news", "newest", "latest", "recent", "headline", "headlines", "announcement", "announcements", "press", "happened",
              "neu", "neues", "neuigkeiten", "nachrichten", "aktuell", "aktuelles", "aktuelle", "meldungen", "presse",
              "notizie", "novità", "novita", "ultime", "actualités", "actualites", "nouvelles"}
ORG_WORDS = {"unit", "units", "organisation", "organization", "org", "department", "departments", "coverage",
             "abteilung", "abteilungen", "bereich", "bereiche", "einheit", "einheiten", "organigramm"}


def what_is_going_on(ctx: AccountContext) -> Dict[str, Any]:
    """Recent customer work (ledger, last 90 days), open activities (overdue marked) and planned items, for
    next-action questions."""
    today = date.today()
    since = date.fromordinal(today.toordinal() - 90).isoformat()
    entries = [e for e in ctx.ledger_entries() if (e.get("type") or "") in CUSTOMER_TYPES and (e.get("date") or "") >= since][:8]
    items = (ctx.db.query(ActionItemModel).filter(ActionItemModel.account_id == ctx.account.id, ActionItemModel.is_archived.is_(False)).all())
    open_items = [i for i in items if (i.status.value if hasattr(i.status, "value") else str(i.status)) in ("open", "in_progress")]
    open_items.sort(key=lambda i: (i.due_date is None, i.due_date or date.max))
    return {"entries": [{"date": e.get("date"), "title": e.get("title"), "type": e.get("type"), "outcome": e.get("outcome")} for e in entries],
            "open": [{"title": i.title, "due": i.due_date.isoformat() if i.due_date else None,
                      "overdue": bool(i.due_date and i.due_date < today)} for i in open_items[:12]],
            "planned": ctx.planned()[:6]}


def matched_news(ctx: AccountContext, limit: int = 6) -> List[Dict[str, str]]:
    """News already fetched and matched to this account (plays, topics, the customer's own feeds); nothing is downloaded."""
    path = ctx.cfg.get("_news_cache")
    if not path:
        return []
    try:
        from pathlib import Path

        from app.services.news_feeds import NewsCache, match_for_account

        data = NewsCache(Path(path)).view((ctx.cfg.get("news") or {}).get("feeds") or [])
        m = match_for_account(data.get("items") or [], ctx.account.name, ctx.plays, topic_terms(ctx.db, ctx.cfg, ctx.plays))
    except Exception as exc:  # a broken cache must not stop the answer
        logger.info("news not available: %s", exc)
        return []
    rows, seen = [], set()
    for it in list(m.get("customer") or []) + [i for v in (m.get("plays") or {}).values() for i in v] + list(m.get("ibm_and_partners") or []):
        if it.get("title") and it["title"] not in seen:
            seen.add(it["title"])
            rows.append({"date": (it.get("date") or "")[:10], "source": it.get("source") or "", "title": it["title"]})
    return rows[:limit]


def vector_passages(ctx: AccountContext, question: str, source: str, limit: int = 5, skip: set = frozenset()) -> List[Dict[str, Any]]:
    """Passages by meaning from the vector store; [] when the store or Ollama is not available or search by meaning is
    off (#114: the brief then uses the words of its sources only)."""
    try:
        vectors = ctx.cfg.get("_document_vectors")
        if vectors is None:
            from app.services import vector_store

            if not vector_store.enabled():
                return []
            from app.services.document_vectors import DocumentVectors

            vectors = DocumentVectors()
        hits = [h for h in vectors.search(question, ctx.account.id, limit=limit + len(skip), source=source) if h["title"] not in skip]
        if source == "wiki":  # passages of general pages: topic pages, those naming this account and (with the
            mine, _ = ctx._names()  # switch on) those naming no other customer; always trimmed
            topics = ctx.topic_titles()
            known = ctx.knowledge_keys() if ctx.knowledge else set()

            def fits(h: Dict[str, Any]) -> bool:
                text = h.get("text") or ""
                return (h.get("account_id") != GENERAL or h["title"] in topics or bool(mine and mine.search(text))
                        or ((h.get("key") or h["title"]) in known and ctx.names_no_other_customer(text)))

            hits = [dict(h, text=ctx.trim(h["text"])) if h.get("account_id") == GENERAL else h for h in hits if fits(h)]
            hits = [h for h in hits if (h.get("text") or "").strip()]
        return hits[:limit]
    except Exception as exc:
        logger.info("%s vector search not available: %s", source, exc)
        return []


def document_passages(ctx: AccountContext, question: str, qw: List[str], limit: int = 5) -> List[Dict[str, Any]]:
    """Passages of the account's documents for a question: by meaning from the vector store when the documents
    are embedded, otherwise (or when Ollama or the store is not available) by the question's words."""
    from app.services.document_folders import best_passages

    if not ctx.documents:
        return []
    if any(d.get("embedded") for d in ctx.documents):
        hits = vector_passages(ctx, question, "documents", limit=limit)
        if hits:
            return hits
    return best_passages(ctx.documents, qw, limit=limit)  # by the question's words when nothing is embedded


def related_wiki_pages(wiki: Wiki, text: str, skip: set, limit: int = 7, chars: int = 1500,
                       keep: Callable[[str], bool] = lambda slug: True,
                       text_of: Optional[Callable[[str], str]] = None,
                       knowledge: Callable[[str], bool] = lambda slug: False) -> List[Dict[str, str]]:
    """Wiki pages for a question or request: the people pages of everyone named in it first, then the pages that
    match its words best (people, themes, sessions, analyses, org units). Each page shortened to ``chars``. ``keep``
    leaves out pages (e.g. those about another account). Source pages are never matched by words; pages without a
    type at the top of the wiki folder only when ``knowledge`` says so (a flat folder of knowledge notes)."""
    if not wiki.ok:
        return []
    skip = set(skip) | {s for s in wiki.slugs("") if not keep(s)}
    folded = " ".join(fold(text))
    picked: List[str] = []
    for s in wiki.person_slugs():
        name = " ".join(fold(wiki.person_name(s)))
        if name and name in folded and s not in skip:
            picked.append(s)
    # what a named person's page links to (pre-call prep, sessions, next actions) is needed context too
    for s in list(picked):
        for linked in wiki.targets(wiki.text(s), s):
            if linked not in skip and linked not in picked and not wiki.is_account(linked) and not linked.startswith("session-"):
                picked.append(linked)
    qw = words(text)
    if qw:
        scored = []
        for p in wiki.pages():
            if p["slug"] in skip or p["slug"] in picked or p["type"] == "source":
                continue
            if p["type"] == "page" and not knowledge(p["slug"]):
                continue
            sc = score(qw, f"{p['title']} {p['title']} {strip_frontmatter(wiki.text(p['slug']))[:3000]}")
            if sc > 0:
                scored.append((sc, p["slug"]))
        picked += [s for _, s in sorted(scored, key=lambda x: -x[0])]
    out = []
    for s in picked[:limit]:
        body = re.sub(r"\s+", " ", text_of(s) if text_of else wiki.plain(wiki.text(s)))
        out.append({"slug": s, "title": wiki.title(s), "type": wiki.page_type(s), "text": body[:chars]})
    return out


def context_text(found: Dict[str, Any], titles: Dict[str, str]) -> str:
    parts = []
    if found["play_groups"]:
        parts.append("PLAYS (hand-picked groups of people, with the reason):")
        for g in found["play_groups"]:
            ppl = "; ".join(f"{n} ({titles[n]})" if titles.get(n) else n for n in g["people"])
            line = f"- {g['play']} / {g['label']}"
            line += f": {g['why']}" if g.get("why") else " (a general approach; find the people for it in this account)"
            parts.append(line + (f" People: {ppl}" if ppl else ""))
    if found["people"]:
        parts.append("ORG CHART (name: unit · role; reports to):")
        for p in found["people"]:
            boss = found.get("managers", {}).get(p.get("parent", ""))
            line = f"- {p['name']}: {p['unit']} · {p['title']}"
            top = found.get("top_units", {}).get(p.get("id", ""))
            if top and top.get("id") != p.get("id"):
                line += f"; in the top unit {top['unit']} ({top['title']}, head {top['name']})"
            parts.append(line + (f"; reports to {boss['name']} ({boss['unit']} · {boss['title']})" if boss else ""))
    if found.get("units"):
        parts.append("ORG CHART COVERAGE, COMPUTED (top unit · head: people in the chart; of them, customer contacts we "
                     "know; and people only named as targets in the plays, whom we may never have met):")
        for u in found["units"]:
            known = f"{len(u['known'])} customer contacts ({', '.join(u['known'][:5])})" if u["known"] else "no customer contact"
            plays = f"; {len(u['in_plays'])} more named in plays" if u.get("in_plays") else ""
            parts.append(f"- {u['unit']} ({u['head_title']}) · head {u['head']}: {u['people']} people, {known}{plays}")
        gaps = [u for u in found["units"] if not u["known"]]
        if gaps:  # computed here: the model picks the wrong "biggest" from a long table
            g = gaps[0]
            parts.append(f"BIGGEST TOP UNIT WITHOUT A CUSTOMER CONTACT, COMPUTED: {g['unit']} ({g['head_title']}), head {g['head']}, "
                         f"{g['people']} people. Top units without a customer contact: {len(gaps)} of {len(found['units'])}.")
    if found.get("initiatives"):
        parts.append("INITIATIVES, COMPUTED (rank. initiative: how many pages name it, by page type). Keep this order:")
        parts += [f"{n}. {i['title']}: " + (", ".join(f"{c} {t}" for t, c in i["by_type"].items()) if i.get("by_type") else str(i["pages"]))
                  for n, i in enumerate(found["initiatives"], 1)]
    if found.get("general_plays"):
        parts.append("PLAYS (general approaches for every account, not specific to this one):")
        for p in found["general_plays"]:
            line = f"- {p['play']} ({', '.join(p['keywords'])})"
            if p.get("trigger"):
                line += f". When it fits: {p['trigger']}"
            if "mentions" in p:
                line += f". This account's notes mention it {p['mentions']} times" if p["mentions"] else ". Never raised with this account yet"
            roles = [f"{r['role']}: {', '.join(r['people']) or 'nobody known yet'}" for r in p.get("roles") or []]
            if roles:
                line += ". Roles (from contact job titles, a guess to confirm): " + "; ".join(roles)
            if p.get("next_step"):
                line += f". Next step: {p['next_step']}"
            parts.append(line)
    g = found.get("going_on") or {}
    if g.get("entries") or g.get("open") or g.get("planned"):
        parts.append("WHAT'S GOING ON, COMPUTED (date: item):")
        parts += [f"- {e['date']}: {e['title']} ({e['type']}, {e['outcome']})" for e in g.get("entries", [])]
        parts += [f"- open activity{' OVERDUE' if o['overdue'] else ''}, due {o['due'] or 'no date'}: {o['title']}" for o in g.get("open", [])]
        parts += [f"- planned {p.get('date') or 'no date'}: {p.get('title')}" for p in g.get("planned", [])]
    if found.get("news"):
        parts.append("NEWS MATCHED TO THIS ACCOUNT (date · source: headline):")
        parts += [f"- {n['date']} · {n['source']}: {n['title']}" for n in found["news"]]
    if found["contacts"]:
        parts.append("CUSTOMER CONTACTS IN BUBLEX:")
        parts += [f"- {c['name']}: {c['title']}" for c in found["contacts"]]
    if found["notes"]:
        parts.append("NOTES (the account's most recent; none matched the words of the question):" if found.get("notes_are_recent") else "NOTES:")
        parts += [f"- {n['title']}: {n['text']}" for n in found["notes"]]
    if found.get("wiki_pages"):
        parts.append("WIKI PAGES ABOUT THE QUESTION:")
        parts += [f"- {w['title']} ({w['type']}): {w['text']}" for w in found["wiki_pages"]]
    if found.get("wiki_passages"):
        parts.append("MORE WIKI PASSAGES CLOSE IN MEANING (page, date: passage):")
        parts += [f"- {w['title']}, {w['modified']}: {w['text']}" for w in found["wiki_passages"]]
    if found.get("documents"):
        parts.append("YOUR DOCUMENTS ABOUT THE QUESTION (title, date: passage):")
        parts += [f"- {d['title']}, {d['modified']}: {d['text']}" for d in found["documents"]]
    if found["wiki"]:
        parts.append("WIKI PAGE OF THE ACCOUNT:\n" + found["wiki"])
    return names_not_emails("\n".join(parts)) or "(nothing relevant found)"



HISTORY_TURNS = 6         # earlier turns of a conversation sent to the model
HISTORY_ANSWER_CHARS = 1500  # each earlier answer shortened to this


def conversation_text(history: Optional[List[Dict[str, str]]]) -> str:
    """The earlier turns of a conversation for the prompt, newest last, answers shortened."""
    turns = [h for h in (history or []) if (h.get("question") or "").strip()][-HISTORY_TURNS:]
    if not turns:
        return ""
    lines = ["CONVERSATION SO FAR (earlier questions and your answers; the new question may refer to them):"]
    for h in turns:
        answer = re.sub(r"\s+", " ", h.get("answer") or "")[:HISTORY_ANSWER_CHARS]
        lines += [f"Q: {h['question'].strip()}", f"A: {answer}"]
    return "\n".join(lines) + "\n\n"


def ask(db: Session, account: AccountModel, cfg: Dict[str, Any], wiki: Wiki, loop: PresalesLoop, question: str,
        chat=None, use_wiki: bool = True, history: Optional[List[Dict[str, str]]] = None) -> Dict[str, Any]:
    """Answer a question about the account from its sources with the local model. ``history`` (earlier turns,
    oldest first) makes it a conversation: the model sees them, and the search for sources also uses the earlier
    questions, so a short follow-up ("and who should be in the room?") stays on the topic. ``chat`` is injectable."""
    ctx = AccountContext(db, account, cfg, wiki, loop)
    earlier = " ".join(h.get("question", "") for h in (history or [])[-2:])
    found = retrieve(ctx, f"{question} {earlier}".strip(), use_wiki=use_wiki)
    titles = {p["name"]: f"{p['unit']} · {p['title']}" for p in org_people(wiki)} if ctx.has_org else {}
    from app.services.playbooks import reader

    prompt = ASK_PROMPT.format(account=account.name, question=question.strip(), context=context_text(found, titles),
                               conversation=conversation_text(history), **reader(cfg))
    if chat is None:
        from app.services.playbooks import generate  # raises ModelUnavailable when Ollama is down

        def chat(text: str) -> str:
            return generate(text, feature="account_ask")  # own model choice: Settings → AI → Models per feature
    answer = chat(prompt)
    return {"question": question, "answer": answer,
            "sources": {"people": found["people"][:10], "play_groups": [{k: g[k] for k in ("play", "label")} for g in found["play_groups"]],
                        "wiki_pages": [{k: w[k] for k in ("slug", "title")} for w in found.get("wiki_pages", [])],
                        "wiki_passages": [{k: w[k] for k in ("title", "modified")} for w in found.get("wiki_passages", [])],
                        "notes": [{k: n[k] for k in ("id", "title")} for n in found["notes"]], "contacts": found["contacts"][:10],
                        "documents": [{k: d[k] for k in ("title", "modified")} for d in found.get("documents", [])]}}
