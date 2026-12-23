"""
Year review of the goals
========================

The guided way from "a year of notes" to a self-assessment a manager can read. One run (``GoalReviewRun``) has two
halves: an analysis in the background (it can take minutes with a local model, "over lunch") and an interactive
part the user works through afterwards.

Analysis (:func:`start`), stage by stage:

1. ``evidence``  Only when the run is started with ``scan``: every note (not sensitive) and completed activity of the
   year (of all accounts, or of the chosen ``account_ids``) is checked against the goals (``goal_matching.check_item``). An item that did not change since the last run
   is skipped, so a second run is quick. Without ``scan`` the run works on what is already there.
2. ``merge``     One AI call per goal: entries that tell the same story (one project, deal, customer, kind of work)
   become ONE proposal with a newly written text. A manager reads the result, so few dense entries beat many
   small ones. Suggestions that stand alone become an "add" proposal; texts that point at notes ("Note 12",
   "(#118)", "Sources: Notes ...") become one "clean" proposal; an entry longer than the 1000 characters an
   achievement holds becomes a "split" proposal (two or more entries, each within the limit, on the same notes).
3. ``questions`` One AI call per goal: the critical reviewer. It measures the entries strictly against the goal's
   text and asks what a manager would ask, each question with exactly three answers; the first is the
   recommendation. The same call suggests the goal's status (achieved, overachieved, not achieved) with a reason.
4. ``done``      A short Markdown summary of the run is saved (``summary_md``): one line per goal, the verdict with
   its reason, and what the last review said; the plan is ``plan_json``.

A run with ``mode`` "review" is the reviewer alone (stage 3 only), to be repeated as often as the user likes; answers of
the last review are taken as given. ``strictness`` (low, medium, high) sets how hard the reviewer reads the goals.

The analysis runs in a background thread: it goes on when the user leaves the page, and :func:`stop` ends it before
its next AI call (status ``stopped``).

Interactive part: :func:`apply_proposal` / :func:`dismiss_proposal` / :func:`revert_proposal`,
:func:`answer_question` (an answer can rewrite the entry with the AI) / :func:`revert_question`,
:func:`set_status` / :func:`revert_status` and :func:`rejudge` (judge the status again after the answers).

Rules the texts follow (from real year-end reviews):

* A text never points at a note, a note number or "the sources". The notes and activities stay linked to the entry
  (``goal_achievement_sources``) and are given to the AI as context, but they do not appear in the text.
* First person, facts only, honest about what was not won, ending with what was achieved or is ready.
* Colleagues are named with their role, customer contacts with their company; both come from the linked notes and
  activities (People and Customers), never invented.
* Everything the review changes can be taken back (a proposal and an answer keep what was there before).

Sensitive notes are never sent to the AI and never show their title (they are skipped as a source; a run with
``scan`` only counts them, so the user knows to add by hand what counts). Notes of personal (private) accounts count,
for example learning in one's own time: they are looked through unless the run is started with ``include_private``
false, the name of a private account never goes into a prompt or a text, and the AI is told that such an entry is the
person's own time and not customer work.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
from datetime import date, datetime
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from sqlalchemy.orm import Session

from app.models.goal import Goal, GoalAchievement, GoalAchievementSource, GoalReviewRun
from app.models.note import Note
from app.services import ai_activity, goal_matching
from app.services import goals as svc

logger = logging.getLogger(__name__)

FEATURE = "goal_review"
ROW_CHARS = 700  # per entry in a prompt
MAX_ROWS = 40  # entries of one goal in a prompt
MAX_QUESTIONS = 3  # per goal: the points that matter most (strictness "medium")
MODES = ("full", "review")  # review: only the critical questions and the status again, entries stay as they are
STRICTNESS = ("low", "medium", "high")
# how hard the reviewer reads the goal: questions per goal, and the stance it takes
_STANCE = {
    "low": (2, "You are a supportive reviewer: give the benefit of the doubt and raise only what plainly contradicts the goal's text. "
               "Judge \"achieved\" when the entries plausibly meet the goal."),
    "medium": (MAX_QUESTIONS, "You are a strict but fair reviewer: measure the entries against the text of the goal as the person's manager would."),
    "high": (5, "You are the hardest reviewer the person will meet: read every requirement of the goal literally (numbers, frequency, proof, "
                "owner role, where it must be documented). What an entry does not show explicitly does not count."),
}
STRICTNESS_LABELS = {"low": "gentle", "medium": "balanced", "high": "strict"}
STATUS_VALUES = ("achieved", "overachieved", "not_achieved")

# (prompt, system) -> the model's answer
Writer = Callable[[str, str], str]

RUN_IN_BACKGROUND = True  # tests switch it off, so a started run is finished when the call returns

_lock = threading.Lock()
_active: Optional[int] = None  # id of the run that is being analysed in this process
_stop: set = set()  # runs the user asked to stop: the worker stops before its next AI call
JOB = "goal_review"  # the name of this background job in ai_activity (its model calls are stopped with it)


class Stopped(Exception):
    """The user stopped the analysis."""


def _check_stop(run: GoalReviewRun) -> None:
    if run.id in _stop:
        raise Stopped()


def stop(db: Session, run_id: Optional[int] = None) -> Optional[GoalReviewRun]:
    """Stop the running analysis (``run_id`` left out: whichever runs). The AI call that is on its way is ended too
    (its connection is closed, see ``ai_activity.cancel``) and no further one is made. What a scan found until then
    is kept, no entry is changed. Returns the run, or None when nothing runs."""
    with _lock:
        target = _active if run_id is None else run_id
        if target is None or target != _active:
            if run_id is not None:
                get_run(db, run_id)  # unknown id: 404; a run that died with a restart is marked failed
            return None
        _stop.add(target)
    ai_activity.cancel(job=JOB)
    return db.get(GoalReviewRun, target)


def is_running() -> bool:
    return _active is not None


class ReviewError(svc.GoalError):
    pass


# ---------------------------------------------------------------- texts never point at notes

_NOTE_WORD = r"(?:notes?|notiz(?:en)?)"
_NUMS = r"#?\d+(?:\s*(?:,|/|und|and|&)\s*#?\d+)*"
_REF_PATTERNS = [
    re.compile(rf"\s*\(?\b(?:quellen?|sources?)\s*:\s*{_NOTE_WORD}\b[^.\n)]*\)?\.?", re.I),  # Sources: Notes 1, 2.
    re.compile(rf"\s*\(\s*{_NOTE_WORD}\s*:[^)]*\)", re.I),  # (note: Title)
    re.compile(r"\s*\(\s*#\d+(?:\s*,\s*#\d+)*\s*\)"),  # (#118, #140)
    re.compile(rf"\s*\(\s*(?:siehe|see|vgl\.?|cf\.?)?\s*{_NOTE_WORD}\s+{_NUMS}\s*\)", re.I),  # (see note 12)
    re.compile(rf",?\s*\b(?:siehe|see|vgl\.?|cf\.?)\s+{_NOTE_WORD}\s+{_NUMS}", re.I),  # , see note 12
    re.compile(rf"\s*\b(?:in|laut|aus|from|per)\s+{_NOTE_WORD}\s+{_NUMS}", re.I),  # in note 12
    re.compile(rf"\s*\b{_NOTE_WORD}\s+{_NUMS}", re.I),  # Note 12
]


def clean_note_refs(text: Optional[str]) -> Optional[str]:
    """Remove pointers to notes from a text ("Note 12", "(#118)", "(note: Title)", "Sources: Notes 1, 2.")."""
    if not text:
        return text
    out = text
    for pattern in _REF_PATTERNS:
        out = pattern.sub("", out)
    out = re.sub(r"\(\s*\)", "", out)
    out = re.sub(r"[ \t]+([.,;:])", r"\1", out)
    out = re.sub(r"[ \t]{2,}", " ", out)
    out = re.sub(r"\.{2,}", ".", out)
    return "\n".join(line.rstrip() for line in out.splitlines()).strip()


def has_note_refs(text: Optional[str]) -> bool:
    return bool(text) and clean_note_refs(text) != (text or "").strip()


# ---------------------------------------------------------------- sources, people and customers of an entry

def source_items(db: Session, row: GoalAchievement) -> List[Tuple[str, Any]]:
    """Every note and activity an entry rests on: its own, then the ones of merged entries. Sensitive notes are left out."""
    from app.models.action_item import ActionItem

    seen: set = set()
    out: List[Tuple[str, Any]] = []

    def add(kind: str, item_id: Optional[int]) -> None:
        if not item_id or (kind, item_id) in seen:
            return
        seen.add((kind, item_id))
        obj = db.get(Note if kind == "note" else ActionItem, item_id)
        if obj is None or (kind == "note" and obj.is_sensitive):
            return
        out.append((kind, obj))

    add("note", row.note_id)
    add("activity", row.action_item_id)
    for link in db.query(GoalAchievementSource).filter(GoalAchievementSource.achievement_id == row.id).order_by(GoalAchievementSource.id).all():
        add("note", link.note_id)
        add("activity", link.action_item_id)
    return out


def _day(kind: str, obj) -> Optional[date]:
    if kind == "note":
        return obj.due_date or (obj.created_at.date() if obj.created_at else None)
    return (obj.completed_at.date() if obj.completed_at else None) or obj.due_date


def source_list(db: Session, row: GoalAchievement) -> List[Dict[str, Any]]:
    out = []
    for kind, obj in source_items(db, row):
        account = getattr(obj, "account", None)
        day = _day(kind, obj)
        out.append({"kind": kind, "id": obj.id, "title": obj.title, "date": day.isoformat() if day else None,
                    "account_id": getattr(obj, "account_id", None), "account_name": account.name if account else None,
                    "is_personal": bool(getattr(account, "is_personal", False))})
    return out


def people_of(db: Session, row: GoalAchievement) -> Dict[str, List[Dict[str, Optional[str]]]]:
    """Colleagues (People, with their role) and customer contacts (Customers, with title and account) of an entry's sources."""
    people: Dict[str, Dict[str, Optional[str]]] = {}
    customers: Dict[str, Dict[str, Optional[str]]] = {}
    me = author_name(db)
    for kind, obj in source_items(db, row):
        links = obj.assignments if kind == "note" else obj.person_assignments
        for link in links or []:
            person = getattr(link, "person", None)
            if person is not None and person.name != me and person.name not in people:
                role = getattr(getattr(person, "role", None), "name", None) or person.role_type
                people[person.name] = {"name": person.name, "role": role}
        account = getattr(obj, "account", None)
        for customer in getattr(obj, "assigned_customers", None) or []:
            if customer.name not in customers:
                customers[customer.name] = {"name": customer.name, "title": customer.title, "account": account.name if account else None}
    return {"people": list(people.values()), "customers": list(customers.values())}


def author_name(db: Session) -> Optional[str]:
    """The person who writes the notes: the one assigned to most notes (at least a third of them). The texts say
    "I" for this person, so the name is kept out of them and out of the people of an entry."""
    from sqlalchemy import func

    from app.models.note import NoteAssignment
    from app.models.person import Person

    if "goal_review_author" in db.info:  # asked for every entry of a list: look it up once per session
        return db.info["goal_review_author"]
    db.info["goal_review_author"] = None
    top = (db.query(NoteAssignment.person_id, func.count(NoteAssignment.note_id)).group_by(NoteAssignment.person_id)
           .order_by(func.count(NoteAssignment.note_id).desc()).first())
    if top is None:
        return None
    total = db.query(func.count(func.distinct(NoteAssignment.note_id))).scalar() or 0
    if total < 3 or top[1] * 3 < total:
        return None
    person = db.get(Person, top[0])
    db.info["goal_review_author"] = person.name if person is not None else None
    return db.info["goal_review_author"]


# ---------------------------------------------------------------- the entries of a goal, as the AI sees them

def _goals(db: Session, year: int) -> List[Goal]:
    return (db.query(Goal).filter(Goal.year == year, Goal.status != "dropped", Goal.is_archived.is_(False))
            .order_by(Goal.position, Goal.id).all())


def _rows(goal: Goal) -> List[GoalAchievement]:
    rows = [a for a in goal.achievements if a.state in ("confirmed", "suggested") and not a.is_archived]
    rows.sort(key=lambda a: (a.achieved_on or date.min, a.id))
    return rows


def _names(items: Sequence[Dict[str, Optional[str]]], extra: str) -> str:
    out = []
    for item in items[:8]:
        detail = item.get(extra)
        out.append(f"{item['name']} ({detail})" if detail else str(item["name"]))
    return ", ".join(out)


def _row_block(db: Session, number: int, row: GoalAchievement) -> str:
    who = people_of(db, row)
    sources = source_list(db, row)
    accounts = sorted({s["account_name"] for s in sources if s["account_name"] and not s["is_personal"]})
    head = [f"[{number}] {'counts' if row.state == 'confirmed' else 'suggested, not yet counted'}"]
    if any(s["is_personal"] for s in sources):  # the name of a private account stays out of the prompt
        head.append("private (the person's own time, not a customer)")
    if row.achieved_on:
        head.append(row.achieved_on.strftime("%d.%m.%Y"))
    if accounts:
        head.append("account: " + ", ".join(accounts[:3]))
    lines = [" · ".join(head)]
    if who["people"]:
        lines.append("    colleagues on it: " + _names(who["people"], "role"))
    if who["customers"]:
        lines.append("    customer contacts on it: " + _names(who["customers"], "title"))
    lines.append(f"    {row.title}")
    if row.description:
        lines.append("    " + " ".join(row.description.split())[:ROW_CHARS])
    return "\n".join(lines)


_RULES = """Rules for every text you write:
- A self-assessment in the first person ("I ..."), for the person's manager to read. Do not name the author.
- Only facts the entries state. Keep numbers, amounts, dates and results. Inside one entry go from the first step to the result.
- Stay honest: what was not won, is on hold or was lost stays in, plainly; then end with what was achieved or is ready for next year.
- Where others did part of the work, name them: colleagues with their role, customer contacts with their company. Use only the names listed with the entries.
- Never point at notes, note numbers, sources or documentation ("Note 12", "(#118)", "see note", "as documented in"). The text stands on its own.
- No filler like "This supports the goal" or "This shows my contribution": say what was done and what came of it.
- "title": one line, at most 100 characters, no date.
- "summary": at most 850 characters. When that is tight, keep the result, the numbers and the names and drop the detail of how it was done."""

_MERGE_PROMPT = """You help a person prepare the year-end self-assessment for ONE yearly goal. The manager reads every entry, so a few dense entries are better than many small ones.

Goal: {goal}
{author}
Entries so far:
{rows}

Put entries that tell the same story (one project, one deal, one customer topic, one kind of recurring work) into ONE entry and write it new. An entry that stands alone stays alone: list it with its one number and leave "title" and "summary" empty, unless its text breaks a rule below.

Reply with JSON only:
{{"entries": [{{"members": [<numbers>], "title": "...", "summary": "...", "people": ["colleagues named in the text"], "customers": ["customer contacts named in the text"]}}]}}
Every number appears in exactly one entry.

{rules}
{language}"""

_CRITIC_PROMPT = """You are the critical reviewer of a year-end self-assessment, before the person's manager reads it. {stance} Today is {today}.

Goal: {goal}

Entries as they stand:
{rows}
{answers}
1. Find at most {count} points a manager would question, the ones that matter most. Typical ones: a number or frequency the goal asks for that the entries do not reach; a requirement or proof the goal names that no entry shows (where it must be documented, an owner role, a course, a level); results that are open, lost or on hold but read like a win; work that reads as done alone but was teamwork; a plan or date that is in the past by now; a number without a basis; vague or private-sounding wording; a person named without role or only by first name. No point: no question.
2. For each point ask the person ONE short question with exactly three answers. Answer 1 is your recommendation: the most honest wording that still shows what was achieved. For every answer write: "label" (1 to 4 words); "description" (two full sentences: what this answer means, and what follows from it for the review); "preview" (the sentence or two the entry would then contain, written as the person would write it, in the first person; empty when the text stays as it is); "change" (the instruction for rewriting the entry with this answer; empty when the text stays as it is).
3. Judge the goal in that same stance: "overachieved", "achieved" or "not_achieved". Give the reason in at most two sentences, and "missing": what would still turn it (empty when nothing).

Reply with JSON only:
{{"questions": [{{"entry": <number or null>, "question": "...", "why": "...", "answers": [{{"label": "...", "description": "...", "preview": "...", "change": "..."}}, {{...}}, {{...}}]}}],
 "status": {{"value": "achieved", "reason": "...", "missing": "..."}}}}
{language}"""

_REWRITE_PROMPT = """Rewrite one entry of a year-end self-assessment. Change only what the instruction asks; keep every other fact, number and name.

Goal: {goal}

Entry:
Title: {title}
Text: {text}
{people}
Instruction: {instruction}

Reply with JSON only: {{"title": "...", "summary": "..."}}

{rules}
{language}"""

_SYSTEM = "You help write and review a year-end goal self-assessment. Reply with one JSON object only."


def ai_feature() -> str:
    """The AI feature whose model writes the review: ``goal_review``, or the model chosen for ``goal_match`` (Goals)
    as long as the review has no model of its own. So "Goals use Claude" also holds for the review."""
    try:
        from app.services import agent_providers

        routes = agent_providers.get_feature_models()
        if FEATURE not in routes and "goal_match" in routes:
            return "goal_match"
    except Exception:  # the routes file is missing or unreadable: the default model
        pass
    return FEATURE


def default_writer(prompt: str, system: str) -> str:
    from app.services import text_generation

    return text_generation.complete(prompt, feature=ai_feature(), system=system)


def model_label() -> Optional[str]:
    try:
        from app.services import text_generation

        route = text_generation.resolve(ai_feature())
        model = (route.provider or {}).get("model") if route.provider else route.model
        return " · ".join(x for x in (route.label, model) if x)
    except Exception:  # the label is information only
        return None


def _json(answer: str) -> Dict[str, Any]:
    match = re.search(r"\{.*\}", (answer or "").strip(), re.S)
    if not match:
        return {}
    try:
        data = json.loads(match.group(0))
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _one_line(value: Any, limit: int) -> str:
    """One line of plain text (models like to mark words with * or `, which would show as written)."""
    return " ".join(re.sub(r"[*`]+", "", str(value or "")).split())[:limit]


def _fit(title: str, summary: Optional[str]) -> Tuple[str, Optional[str]]:
    """Title and summary without note pointers, within the 1000-character limit of an achievement."""
    title = (clean_note_refs(_one_line(title, 200)) or "")[:200]
    return title, goal_matching.fit_summary(title, clean_note_refs(" ".join((summary or "").split())))


def _language(goal: Goal) -> str:
    line = goal_matching.language_line([f"{goal.title} {goal.goal_text or ''}"]).replace("title, summary and reason", "every text")
    if line.startswith("Write every text in German"):
        line += " Address the person with \"du\", never \"Sie\"."
    return line


_SHORTEN_PROMPT = """This entry of a year-end self-assessment is too long. Shorten the summary to at most {room} characters. Keep the result, every number and amount, the names with their roles and what was not won; drop detail of how it was done.

Title: {title}
Summary: {summary}

Reply with JSON only: {{"summary": "..."}}
{language}"""


def _within_limit(goal: Goal, title: str, summary: str, writer: Writer) -> Tuple[str, Optional[str]]:
    """Title and summary within the limit of an achievement. A text that is too long is shortened by the AI once
    (cutting it would drop the end, which is where the result stands); only then it is cut at a sentence."""
    title = (clean_note_refs(_one_line(title, 200)) or "")[:200]
    summary = clean_note_refs(" ".join((summary or "").split())) or ""
    room = goal_matching.LIMIT - len(title) - 1
    if len(summary) > room:
        try:
            shorter = _json(writer(_SHORTEN_PROMPT.format(room=room - 40, title=title, summary=summary, language=_language(goal)), _SYSTEM)).get("summary")
            if shorter and len(str(shorter)) < len(summary):
                summary = clean_note_refs(" ".join(str(shorter).split())) or summary
        except ai_activity.AiStopped:
            raise  # stopped by the user: the entry is not written at all
        except Exception:  # shortening is a help, not a must
            logger.info("Goal review: could not shorten an entry", exc_info=True)
    return title, goal_matching.fit_summary(title, summary)


# ---------------------------------------------------------------- stage: merge

def parse_entries(answer: str, count: int) -> List[Dict[str, Any]]:
    """Read the merge answer: member numbers must exist and appear once; a broken entry is dropped."""
    out: List[Dict[str, Any]] = []
    seen: set = set()
    for entry in _json(answer).get("entries") or []:
        if not isinstance(entry, dict):
            continue
        members: List[int] = []
        for value in entry.get("members") or []:
            try:
                number = int(value)
            except (TypeError, ValueError):
                continue
            if 1 <= number <= count and number not in seen and number not in members:
                members.append(number)
        if not members:
            continue
        seen.update(members)
        out.append({"members": members, "title": _one_line(entry.get("title"), 200), "summary": " ".join(str(entry.get("summary") or "").split()),
                    "people": [_one_line(p, 80) for p in (entry.get("people") or []) if p][:8],
                    "customers": [_one_line(p, 80) for p in (entry.get("customers") or []) if p][:8]})
    return out


def _known(names: Sequence[str], allowed: Sequence[Dict[str, Optional[str]]]) -> List[str]:
    """Keep only names that really belong to the entries (the AI must not invent people)."""
    have = {str(a["name"]).lower(): str(a["name"]) for a in allowed}
    out = []
    for name in names:
        found = have.get(name.lower()) or next((full for low, full in have.items() if name.lower() in low or low in name.lower()), None)
        if found and found not in out:
            out.append(found)
    return out


def merge_goal(db: Session, goal: Goal, writer: Writer) -> List[Dict[str, Any]]:
    """Proposals for one goal: ``merge`` (several entries become one), ``add`` (a suggestion that stands alone)."""
    rows = _rows(goal)[:MAX_ROWS]
    if not rows:
        return []
    entries: List[Dict[str, Any]] = []
    if len(rows) > 1:
        me = author_name(db)
        prompt = _MERGE_PROMPT.format(goal=goal_matching.goal_line(goal.title, goal.goal_text),
                                      author=f"The author is {me}: write \"I\" for this person and never the name.\n" if me else "",
                                      rows="\n".join(_row_block(db, i + 1, r) for i, r in enumerate(rows)),
                                      rules=_RULES, language=_language(goal))
        entries = parse_entries(writer(prompt, _SYSTEM), len(rows))
    covered = {n for e in entries for n in e["members"]}
    entries += [{"members": [n], "title": "", "summary": "", "people": [], "customers": []} for n in range(1, len(rows) + 1) if n not in covered]
    out: List[Dict[str, Any]] = []
    for entry in entries:
        members = [rows[n - 1] for n in entry["members"]]
        who: Dict[str, List[Dict[str, Optional[str]]]] = {"people": [], "customers": []}
        for row in members:
            found = people_of(db, row)
            who["people"] += [p for p in found["people"] if p not in who["people"]]
            who["customers"] += [c for c in found["customers"] if c not in who["customers"]]
        days = [r.achieved_on for r in members if r.achieved_on]
        base = {"goal_id": goal.id, "member_ids": [r.id for r in members],
                "achieved_on": max(days).isoformat() if days else None,
                "people": _known(entry["people"], who["people"]), "customers": _known(entry["customers"], who["customers"]),
                "accounts": sorted({s["account_name"] for r in members for s in source_list(db, r) if s["account_name"] and not s["is_personal"]}),
                "private": any(s["is_personal"] for r in members for s in source_list(db, r)),
                "state": "open"}
        if len(members) > 1:
            if not entry["title"] or not entry["summary"]:
                continue  # the AI grouped but did not write: nothing to propose
            title, summary = _within_limit(goal, entry["title"], entry["summary"], writer)
            out.append({**base, "kind": "merge", "title": title, "description": summary,
                        "members": [{"id": r.id, "title": r.title, "state": r.state} for r in members]})
        elif members[0].state == "suggested":
            row = members[0]
            title, summary = _fit(entry["title"] or row.title, entry["summary"] or row.description)
            out.append({**base, "kind": "add", "title": title, "description": summary,
                        "members": [{"id": row.id, "title": row.title, "state": row.state}]})
    return out


_SPLIT_PROMPT = """This entry of a year-end self-assessment is too long: an entry holds at most {limit} characters (title and summary together). Split it into {parts} entries that each stand on their own, for example by phase, by customer or by topic. Keep every fact, number and name; say nothing twice; give each entry its own title.

Goal: {goal}

Entry:
Title: {title}
Text: {text}

Reply with JSON only: {{"parts": [{{"title": "...", "summary": "..."}}]}}

{rules}
{language}"""


def split_proposals(db: Session, goal: Goal, taken: set, writer: Writer) -> List[Dict[str, Any]]:
    """A ``split`` proposal for every counting entry that is longer than an achievement may be (and is not merged)."""
    out: List[Dict[str, Any]] = []
    for row in _rows(goal):
        size = len(row.title or "") + 1 + len(row.description or "")
        if row.state != "confirmed" or row.id in taken or size <= goal_matching.LIMIT:
            continue
        wanted = max(2, -(-size // 850))
        prompt = _SPLIT_PROMPT.format(limit=goal_matching.LIMIT, parts=wanted, goal=goal_matching.goal_line(goal.title, goal.goal_text),
                                      title=row.title, text=row.description or "", rules=_RULES, language=_language(goal))
        parts = []
        for part in _json(writer(prompt, _SYSTEM)).get("parts") or []:
            if isinstance(part, dict) and _one_line(part.get("title"), 200) and part.get("summary"):
                title, summary = _fit(part["title"], str(part["summary"]))
                parts.append({"title": title, "description": summary})
        if len(parts) < 2:
            continue  # the AI did not split: nothing to propose
        sources = source_list(db, row)
        out.append({"goal_id": goal.id, "kind": "split", "state": "open", "member_ids": [row.id],
                    "title": row.title, "description": f"This entry has {size} characters; an achievement holds at most {goal_matching.LIMIT}. Split into {len(parts[:6])} entries.",
                    "parts": parts[:6], "members": [{"id": row.id, "title": row.title, "state": row.state}],
                    "achieved_on": row.achieved_on.isoformat() if row.achieved_on else None, "people": [], "customers": [],
                    "accounts": sorted({x["account_name"] for x in sources if x["account_name"] and not x["is_personal"]}),
                    "private": any(x["is_personal"] for x in sources)})
    return out


def clean_proposal(db: Session, goals: Sequence[Goal]) -> Optional[Dict[str, Any]]:
    """One proposal for all counting entries whose text points at notes."""
    hits = [r for g in goals for r in _rows(g) if r.state == "confirmed" and (has_note_refs(r.title) or has_note_refs(r.description))]
    if not hits:
        return None
    return {"goal_id": None, "kind": "clean", "state": "open", "member_ids": [r.id for r in hits],
            "title": f"Remove pointers to notes from {len(hits)} entr{'y' if len(hits) == 1 else 'ies'}",
            "description": "These texts name a note or a note number. A reader has no access to your notes, so the pointers are removed; the notes stay linked to the entry.",
            "members": [{"id": r.id, "title": r.title, "state": r.state} for r in hits],
            "people": [], "customers": [], "accounts": [], "private": False, "achieved_on": None}


# ---------------------------------------------------------------- stage: questions and status

def _view(db: Session, goal: Goal, plan: Dict[str, Any]) -> List[Dict[str, Any]]:
    """The entries of a goal as they will stand: open merge and add proposals count as one entry each."""
    proposals = [p for p in plan.get("proposals", []) if p.get("goal_id") == goal.id and p["state"] == "open" and p["kind"] in ("merge", "add")]
    hidden = {i for p in proposals for i in p["member_ids"]}
    view: List[Dict[str, Any]] = []
    for row in _rows(goal):
        if row.id in hidden or row.state != "confirmed":
            continue
        view.append({"achievement_id": row.id, "proposal_id": None, "title": row.title, "text": row.description or "",
                     "date": row.achieved_on, "who": people_of(db, row)})
    for p in proposals:
        view.append({"achievement_id": None, "proposal_id": p["id"], "title": p["title"], "text": p.get("description") or "",
                     "date": date.fromisoformat(p["achieved_on"]) if p.get("achieved_on") else None,
                     "who": {"people": [{"name": n, "role": None} for n in p.get("people", [])],
                             "customers": [{"name": n, "title": None} for n in p.get("customers", [])]}})
    view.sort(key=lambda v: (v["date"] or date.min))
    return view


def _view_block(number: int, item: Dict[str, Any]) -> str:
    head = f"[{number}]" + (f" {item['date'].strftime('%d.%m.%Y')}" if item["date"] else "") + f" {item['title']}"
    lines = [head]
    if item["text"]:
        lines.append("    " + " ".join(item["text"].split())[:ROW_CHARS + 300])
    return "\n".join(lines)


def parse_critic(answer: str, count: int, limit: int = MAX_QUESTIONS) -> Dict[str, Any]:
    data = _json(answer)
    questions: List[Dict[str, Any]] = []
    for q in data.get("questions") or []:
        if not isinstance(q, dict):
            continue
        answers = [a for a in (q.get("answers") or []) if isinstance(a, dict) and _one_line(a.get("label"), 60)]
        text = _one_line(q.get("question"), 400)
        if not text or len(answers) < 3:
            continue  # a question needs exactly three answers
        try:
            entry = int(q.get("entry")) if q.get("entry") is not None else None
        except (TypeError, ValueError):
            entry = None
        if entry is not None and not 1 <= entry <= count:
            entry = None
        questions.append({"entry": entry, "question": text, "why": _one_line(q.get("why"), 400) or None,
                          "options": [{"label": _one_line(a.get("label"), 60), "description": _one_line(a.get("description"), 500) or None,
                                       # how the entry would read with this answer: shown on the answer, and the draft the user can adjust
                                       "preview": clean_note_refs(_one_line(a.get("preview"), 500)) or None,
                                       "change": _one_line(a.get("change"), 600) or None, "recommended": i == 0}
                                      for i, a in enumerate(answers[:3])]})
        if len(questions) >= limit:
            break
    status = data.get("status") if isinstance(data.get("status"), dict) else {}
    value = str(status.get("value") or "").strip().lower().replace(" ", "_")
    return {"questions": questions,
            "status": {"value": value if value in STATUS_VALUES else None, "reason": _one_line(status.get("reason"), 500) or None,
                       "missing": _one_line(status.get("missing"), 400) or None}}


def _status_entry(goal: Goal, value: Optional[str], reason: Optional[str], missing: Optional[str]) -> Dict[str, Any]:
    # no recommendation when the AI could not judge: the three values are offered without a preferred one
    return {"goal_id": goal.id, "recommended": value, "reason": reason, "missing": missing,
            "options": ([value] if value else []) + [s for s in ("achieved", "not_achieved", "overachieved") if s != value],
            "previous": goal.status, "chosen": None}


def _answer_line(q: Dict[str, Any]) -> str:
    answer = q.get("answer") or {}
    picked = q["options"][answer["option"]]["label"] if isinstance(answer.get("option"), int) else "own answer"
    return f"{q['question']} -> {picked}" + (f": {answer['text']}" if answer.get("text") else "")


def _answers_block(plan: Dict[str, Any], goal_id: int) -> str:
    """What the person answered, in this run and in earlier reviews of the year: taken as given, not asked again."""
    lines = [a["line"] for a in plan.get("earlier_answers", []) if a.get("goal_id") == goal_id]
    lines += [_answer_line(q) for q in plan.get("questions", []) if q.get("goal_id") == goal_id and q["state"] == "answered"]
    if not lines:
        return ""
    return "\n".join(["", "What the person already answered (take it as given, do not ask it again):"] + [f"- {x}" for x in lines[-12:]]) + "\n"


def _earlier(db: Session, run: GoalReviewRun) -> Tuple[List[Dict[str, Any]], Dict[int, Dict[str, Any]]]:
    """From the last finished review of the year: its answers (they stay valid) and its verdict per goal (to compare)."""
    last = (db.query(GoalReviewRun).filter(GoalReviewRun.year == run.year, GoalReviewRun.id != run.id, GoalReviewRun.status == "ready")
            .order_by(GoalReviewRun.id.desc()).first())
    if last is None:
        return [], {}
    old = _load_plan(last)
    answers = list(old.get("earlier_answers") or [])
    answers += [{"goal_id": q["goal_id"], "line": _answer_line(q)} for q in old["questions"] if q["state"] == "answered"]
    verdicts = {s["goal_id"]: {"status": s.get("chosen") or s.get("recommended"), "strictness": old.get("strictness", "medium")}
                for s in old["statuses"] if s.get("chosen") or s.get("recommended")}
    return answers[-60:], verdicts


def critic_goal(db: Session, goal: Goal, plan: Dict[str, Any], writer: Writer, *, questions: bool = True) -> Dict[str, Any]:
    """Questions and the suggested status for one goal. A goal without entries needs no AI: nothing counts for it."""
    view = _view(db, goal, plan)
    if not view:
        question = {"entry": None, "question": "Nothing counts for this goal yet. How should it stand in the review?",
                    "why": "No entry and no suggestion was found for this goal.",
                    "options": [{"label": "Not achieved", "description": "The goal is set to not achieved.", "change": None, "recommended": True, "status": "not_achieved"},
                                {"label": "I add entries", "description": "Leave it open; add what counts by hand on the goal's card.", "change": None, "recommended": False},
                                {"label": "Look again", "description": "Leave it open and start the review again with \"Look through my notes\".", "change": None, "recommended": False}]}
        return {"questions": [question] if questions else [], "view": view,
                "status": {"value": "not_achieved", "reason": "No entry counts for this goal.", "missing": "At least one entry that shows the goal's requirement."}}
    count, stance = _STANCE[plan.get("strictness") if plan.get("strictness") in _STANCE else "medium"]
    prompt = _CRITIC_PROMPT.format(today=date.today().strftime("%d.%m.%Y"), goal=goal_matching.goal_line(goal.title, goal.goal_text),
                                   stance=stance, rows="\n".join(_view_block(i + 1, v) for i, v in enumerate(view)),
                                   answers=_answers_block(plan, goal.id), count=count if questions else 0,
                                   language=_language(goal))
    out = parse_critic(writer(prompt, _SYSTEM), len(view), count)
    if not questions:
        out["questions"] = []
    out["view"] = view
    return out


# ---------------------------------------------------------------- the short summary

def summary_markdown(db: Session, run: GoalReviewRun, plan: Dict[str, Any]) -> str:
    goals = _goals(db, run.year)
    labels = {"achieved": "achieved", "overachieved": "overachieved", "not_achieved": "not achieved"}
    statuses = {s["goal_id"]: s for s in plan.get("statuses", [])}
    lines = [f"# Goal review {run.year}", ""]
    when = (run.finished_at or datetime.utcnow()).strftime("%d.%m.%Y")
    only = plan.get("account_ids") or []
    scope = f" of {len(only)} account{'s' if len(only) != 1 else ''}" if only else ""
    looked = (f"{plan.get('checked_count', 0)} notes and activities{scope} looked through" if run.scan else "worked on the entries and suggestions already there")
    if run.scan and plan.get("sensitive_skipped"):
        n = plan["sensitive_skipped"]
        looked += f", {n} sensitive note{'s' if n != 1 else ''} not read"
    if run.scan and not plan.get("include_private", True):
        looked += ", private accounts left out"
    reviewer = f"reviewer: {STRICTNESS_LABELS.get(plan.get('strictness', 'medium'), 'balanced')}"
    if plan.get("mode") == "review":
        looked = "review only: the entries stay as they are"
    lines += [" · ".join(x for x in (when, looked, reviewer, run.model) if x), ""]
    before = plan.get("earlier_verdicts") or {}
    head = ["Goal", "Entries", "To merge", "Questions", "Suggested status"] + (["Last review"] if before else [])
    lines += ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
    verdicts: List[str] = []
    titles = [g.title for g in goals]

    def label(goal: Goal) -> str:  # goals with the same title are told apart by the start of their text
        if titles.count(goal.title) > 1 and goal.goal_text:
            return f"{goal.title[:34]} – {' '.join(goal.goal_text.split())[:44]}…"
        return goal.title[:80]

    for i, goal in enumerate(goals, 1):
        rows = _rows(goal)
        counted = sum(1 for r in rows if r.state == "confirmed")
        merges = sum(1 for p in plan.get("proposals", []) if p.get("goal_id") == goal.id and p["kind"] == "merge")
        asked = sum(1 for q in plan.get("questions", []) if q.get("goal_id") == goal.id)
        status = statuses.get(goal.id) or {}
        now = labels.get(status.get("recommended"), "open")
        cells = [f"{i}. {label(goal)}", str(counted), str(merges), str(asked), now]
        if before:
            old = before.get(str(goal.id)) or before.get(goal.id) or {}
            was = labels.get(old.get("status"), "")
            cells.append(f"{was} ({STRICTNESS_LABELS.get(old.get('strictness'), 'balanced')})" + (" → changed" if was and was != now else "") if was else "")
        lines.append("| " + " | ".join(cells) + " |")
        if status.get("reason") or status.get("missing"):
            verdicts.append(f"- **{i}. {label(goal)}: {now}.** {status.get('reason') or ''}" + (f" *Still missing:* {status['missing']}" if status.get("missing") else ""))
    if verdicts:
        lines += ["", "## Verdict per goal", ""] + verdicts
    return "\n".join(lines).rstrip() + "\n"


# ---------------------------------------------------------------- run: start, progress, read

def _load_plan(run: GoalReviewRun) -> Dict[str, Any]:
    try:
        plan = json.loads(run.plan_json or "{}")
    except ValueError:
        plan = {}
    plan.setdefault("proposals", [])
    plan.setdefault("questions", [])
    plan.setdefault("statuses", [])
    return plan


def _save_plan(db: Session, run: GoalReviewRun, plan: Dict[str, Any]) -> None:
    run.plan_json = json.dumps(plan, ensure_ascii=False)
    db.commit()


def get_run(db: Session, run_id: int) -> GoalReviewRun:
    run = db.get(GoalReviewRun, run_id)
    if run is None:
        raise ReviewError(f"Review {run_id} not found", 404)
    if run.status == "running" and _active != run.id:  # the app was restarted while it ran
        run.status, run.error, run.finished_at = "failed", "The analysis was interrupted (the app was restarted). Start it again.", datetime.utcnow()
        db.commit()
    return run


def latest_run(db: Session, year: int) -> Optional[GoalReviewRun]:
    run = db.query(GoalReviewRun).filter(GoalReviewRun.year == year).order_by(GoalReviewRun.id.desc()).first()
    return get_run(db, run.id) if run is not None else None


def list_runs(db: Session, year: Optional[int] = None) -> List[GoalReviewRun]:
    q = db.query(GoalReviewRun)
    if year is not None:
        q = q.filter(GoalReviewRun.year == year)
    return [get_run(db, r.id) for r in q.order_by(GoalReviewRun.id.desc()).limit(20).all()]


def run_dict(db: Session, run: GoalReviewRun, *, full: bool = True) -> Dict[str, Any]:
    plan = _load_plan(run)
    out: Dict[str, Any] = {
        "id": run.id, "year": run.year, "status": run.status, "stage": run.stage,
        "progress_done": run.progress_done, "progress_total": run.progress_total, "scan": bool(run.scan), "model": run.model,
        # the accounts whose notes and activities were looked through (empty: all)
        # full = merge, questions and status; review = only questions and status again. strictness: how hard the reviewer reads
        "mode": plan.get("mode") or "full", "strictness": plan.get("strictness") or "medium",
        "account_ids": plan.get("account_ids") or [],
        # notes of personal (private) accounts were looked through too; sensitive notes are never read, only counted
        "include_private": bool(plan.get("include_private", True)), "sensitive_skipped": int(plan.get("sensitive_skipped") or 0),
        "stopping": run.status == "running" and run.id in _stop,
        "error": run.error, "created_at": run.created_at.isoformat() if run.created_at else None,
        "finished_at": run.finished_at.isoformat() if run.finished_at else None,
        "open_proposals": sum(1 for p in plan["proposals"] if p["state"] == "open"),
        "open_questions": sum(1 for q in plan["questions"] if q["state"] == "open"),
        "open_statuses": sum(1 for s in plan["statuses"] if not s.get("chosen")),
    }
    if full:
        titles = {g.id: g.title for g in db.query(Goal).filter(Goal.year == run.year).all()}
        out["summary_md"] = run.summary_md
        out["errors"] = plan.get("errors") or []
        out["proposals"] = [{**{k: v for k, v in p.items() if k != "before"}, "goal_title": titles.get(p.get("goal_id"))} for p in plan["proposals"]]
        out["questions"] = [{**{k: v for k, v in q.items() if k != "before"}, "goal_title": titles.get(q.get("goal_id"))} for q in plan["questions"]]
        out["statuses"] = [{**s, "goal_title": titles.get(s["goal_id"]), "current": getattr(db.get(Goal, s["goal_id"]), "status", None)} for s in plan["statuses"]]
    return out


def _stamp(obj) -> str:
    return (obj.updated_at or obj.created_at or datetime.min).isoformat()


def _goals_stamp(goals: Sequence[Goal]) -> str:
    text = "|".join(f"{g.id}:{g.title}:{g.goal_text or ''}" for g in goals)
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _sensitive_count(db: Session, year: int, only: set, private: bool) -> int:
    """Sensitive notes of the year inside the scope: they are never read, the summary says how many there are."""
    from sqlalchemy import extract, or_

    rows = db.query(Note).filter(
        Note.is_sensitive.is_(True),
        or_(extract("year", Note.due_date) == year, (Note.due_date.is_(None)) & (extract("year", Note.created_at) == year))).all()
    return sum(1 for n in rows if (not only or n.account_id in only)
               and (private or not getattr(getattr(n, "account", None), "is_personal", False)))


def _evidence(db: Session, run: GoalReviewRun, plan: Dict[str, Any], classifier) -> None:
    """Check the notes and activities of the year that changed since the last run."""
    from app.models.action_item import ActionItem

    goals = _goals(db, run.year)
    stamp = _goals_stamp(goals)
    previous: Dict[str, str] = {}
    last = (db.query(GoalReviewRun).filter(GoalReviewRun.year == run.year, GoalReviewRun.id != run.id, GoalReviewRun.status == "ready")
            .order_by(GoalReviewRun.id.desc()).first())
    if last is not None:
        old = _load_plan(last)
        if old.get("goals_stamp") == stamp:
            previous = old.get("checked") or {}
    only = set(plan.get("account_ids") or [])  # empty: every account
    private = plan.get("include_private", True)  # notes of personal accounts count too (learning in one's own time)
    items = []
    for kind, item_id in goal_matching.scan_items(db, run.year):
        if only or not private:
            obj = db.get(Note if kind == "note" else ActionItem, item_id)
            if obj is None or (only and obj.account_id not in only):
                continue
            if not private and getattr(getattr(obj, "account", None), "is_personal", False):
                continue
        items.append((kind, item_id))
    plan["sensitive_skipped"] = _sensitive_count(db, run.year, only, private)
    run.progress_total = len(items)
    db.commit()
    checked: Dict[str, str] = dict(previous)  # what other accounts were checked for in earlier runs stays known
    looked = 0
    for kind, item_id in items:
        _check_stop(run)
        looked += 1
        obj = db.get(Note if kind == "note" else ActionItem, item_id)
        key = f"{kind}:{item_id}"
        mark = _stamp(obj) if obj is not None else ""
        if previous.get(key) != mark:
            try:
                goal_matching.check_item(db, kind, item_id, classifier=classifier)
            except ai_activity.AiStopped:
                raise
            except Exception:  # one item must not stop the run
                logger.exception("Goal review: check failed for %s %s", kind, item_id)
                db.rollback()
        checked[key] = mark
        run.progress_done += 1
        db.commit()
    plan["checked"] = checked
    plan["checked_count"] = looked
    plan["goals_stamp"] = stamp


def _analyse(db: Session, run: GoalReviewRun, writer: Writer, classifier=None) -> None:
    plan = _load_plan(run)
    if run.scan:
        _evidence(db, run, plan, classifier)
    goals = _goals(db, run.year)
    calls = {"ok": 0, "failed": 0}
    ask = writer

    def writer(prompt: str, system: str) -> str:  # count the AI calls: a model that never answers stops the run
        try:
            out = ask(prompt, system)
        except Exception:
            calls["failed"] += 1
            raise
        calls["ok"] += 1
        return out

    plan["earlier_answers"], verdicts = _earlier(db, run)
    plan["earlier_verdicts"] = {str(k): v for k, v in verdicts.items()}
    for stage in (("questions",) if plan.get("mode") == "review" else ("merge", "questions")):
        run.stage, run.progress_done, run.progress_total = stage, 0, len(goals)
        db.commit()
        if stage == "merge":
            clean = clean_proposal(db, goals)
            if clean:
                plan["proposals"].append(clean)
        for goal in goals:
            _check_stop(run)
            try:
                if stage == "merge":
                    merged = merge_goal(db, goal, writer)
                    plan["proposals"] += merged
                    plan["proposals"] += split_proposals(db, goal, {i for p in merged for i in p["member_ids"]}, writer)
                else:
                    found = critic_goal(db, goal, plan, writer)
                    for q in found["questions"]:
                        target = found["view"][q["entry"] - 1] if q.get("entry") else {}
                        plan["questions"].append({"goal_id": goal.id, "achievement_id": target.get("achievement_id"),
                                                  "proposal_id": target.get("proposal_id"), "entry_title": target.get("title"),
                                                  "question": q["question"], "why": q.get("why"), "options": q["options"],
                                                  "state": "open", "answer": None, "result": None})
                    plan["statuses"].append(_status_entry(goal, **found["status"]))
            except ai_activity.AiStopped:
                raise
            except Exception as exc:  # one goal must not stop the run; say which one failed
                logger.exception("Goal review: %s failed for goal %s", stage, goal.id)
                db.rollback()
                plan.setdefault("errors", []).append(f"{goal.title[:60]}: {stage} failed ({exc})")
                if calls["failed"] >= 2 and calls["ok"] == 0:  # the model is missing or not reachable: stop and say so
                    raise ReviewError(f"The AI did not answer: {exc}")
                if stage == "questions":
                    plan["statuses"].append(_status_entry(goal, None, "The AI could not judge this goal.", None))
            run.progress_done += 1
            db.commit()
        if stage == "merge":  # the questions point at proposals by id
            for i, p in enumerate(plan["proposals"], 1):
                p["id"] = f"p{i}"
    for i, q in enumerate(plan["questions"], 1):
        q["id"] = f"q{i}"
    run.stage, run.status, run.finished_at = "done", "ready", datetime.utcnow()
    run.summary_md = summary_markdown(db, run, plan)
    _save_plan(db, run, plan)


def start(db: Session, year: int, *, scan: bool = False, account_ids: Optional[Sequence[int]] = None, include_private: bool = True,
          mode: str = "full", strictness: str = "medium",
          writer: Optional[Writer] = None, classifier=None, background: Optional[bool] = None) -> GoalReviewRun:
    """Start the analysis for ``year``. One run at a time; a second call returns the running one.

    ``scan`` looks through the notes and completed activities of that year first; ``account_ids`` limits this to
    some accounts (empty or left out: all), ``include_private`` false leaves the notes of personal accounts out.
    Sensitive notes are never read. The entries of every account are merged and questioned either way.

    ``mode`` "review" is the reviewer alone: no scan and no merging, only the critical questions and the status again,
    as often as the user likes; what was answered in the last review is taken as given. ``strictness`` (low, medium,
    high) sets how hard the reviewer reads the goals; the summary compares the verdict with the last review."""
    global _active
    from app.features import is_enabled

    if not is_enabled(db, "goal_review"):
        raise ReviewError("The year review is switched off (Settings → Admin → Features).", 403)
    if not _goals(db, year):
        raise ReviewError(f"There are no goals for {year} yet.")
    if mode not in MODES:
        raise ReviewError(f"mode must be one of {', '.join(MODES)}")
    if strictness not in STRICTNESS:
        raise ReviewError(f"strictness must be one of {', '.join(STRICTNESS)}")
    if mode == "review":
        scan = False
    with _lock:
        if _active is not None:
            running = db.get(GoalReviewRun, _active)
            if running is not None and running.status == "running":
                return running
        wanted: List[int] = []
        if scan and account_ids:
            from app.models.account import Account

            wanted = sorted({a.id for a in db.query(Account).filter(Account.id.in_([int(i) for i in account_ids])).all()})
            if not wanted:
                raise ReviewError("None of these accounts exist.")
        run = GoalReviewRun(year=int(year), status="running", stage="evidence" if scan else "merge", scan=bool(scan), model=model_label(),
                            plan_json=json.dumps({"account_ids": wanted, "include_private": bool(include_private),
                                                  "mode": mode, "strictness": strictness}))
        db.add(run)
        db.commit()
        db.refresh(run)
        _active = run.id
    run_id = run.id

    def work() -> None:
        global _active
        from app.database import SessionLocal

        session = SessionLocal()
        try:
            row = session.get(GoalReviewRun, run_id)
            try:
                with ai_activity.scope(job=JOB):
                    _analyse(session, row, writer or default_writer, classifier)
            except (Stopped, ai_activity.AiStopped):
                session.rollback()
                row = session.get(GoalReviewRun, run_id)
                row.status, row.finished_at = "stopped", datetime.utcnow()
                row.error = "You stopped the analysis. No entry was changed" + ("; what it found in your notes until then waits in To review." if row.scan else ".")
                session.commit()
            except Exception as exc:
                logger.exception("Goal review %s failed", run_id)
                session.rollback()
                row = session.get(GoalReviewRun, run_id)
                row.status, row.error, row.finished_at = "failed", str(exc)[:1000], datetime.utcnow()
                session.commit()
        finally:
            session.close()
            with _lock:
                _active = None
                _stop.discard(run_id)

    if RUN_IN_BACKGROUND if background is None else background:
        threading.Thread(target=work, name="goal-review", daemon=True).start()
    else:
        work()
        db.expire_all()
    return db.get(GoalReviewRun, run_id)


def delete_run(db: Session, run_id: int) -> Dict[str, Any]:
    run = get_run(db, run_id)
    if run.status == "running":
        raise ReviewError("The analysis is still running.")
    db.delete(run)
    db.commit()
    return {"deleted": True, "review_id": run_id}


# ---------------------------------------------------------------- proposals: apply, dismiss, take back

def _ready(db: Session, run_id: int) -> Tuple[GoalReviewRun, Dict[str, Any]]:
    run = get_run(db, run_id)
    if run.status != "ready":
        raise ReviewError("The analysis is not finished yet." if run.status == "running" else "This review did not finish; start a new one.")
    return run, _load_plan(run)


def _find(items: List[Dict[str, Any]], item_id: str, what: str) -> Dict[str, Any]:
    for item in items:
        if item.get("id") == item_id:
            return item
    raise ReviewError(f"{what} {item_id} not found", 404)


def _snapshot(row: GoalAchievement) -> Dict[str, Any]:
    return {"id": row.id, "title": row.title, "description": row.description,
            "achieved_on": row.achieved_on.isoformat() if row.achieved_on else None, "state": row.state, "is_archived": bool(row.is_archived)}


def _restore(db: Session, snap: Dict[str, Any]) -> None:
    row = db.get(GoalAchievement, snap["id"])
    if row is None:
        return
    row.title, row.description, row.state = snap["title"], snap["description"], snap["state"]
    row.achieved_on = date.fromisoformat(snap["achieved_on"]) if snap["achieved_on"] else None
    row.is_archived = snap["is_archived"]
    row.archived_at = datetime.utcnow() if snap["is_archived"] else None


def _link_sources(db: Session, keep: GoalAchievement, others: Sequence[GoalAchievement]) -> List[int]:
    """Give ``keep`` every note and activity of the entries merged into it. Returns the ids of the new links."""
    have = {("note", keep.note_id), ("activity", keep.action_item_id)}
    for link in db.query(GoalAchievementSource).filter(GoalAchievementSource.achievement_id == keep.id).all():
        have |= {("note", link.note_id), ("activity", link.action_item_id)}
    added: List[int] = []
    for other in others:
        pairs = [("note", other.note_id), ("activity", other.action_item_id)]
        for link in db.query(GoalAchievementSource).filter(GoalAchievementSource.achievement_id == other.id).all():
            pairs += [("note", link.note_id), ("activity", link.action_item_id)]
        for kind, item_id in pairs:
            if not item_id or (kind, item_id) in have:
                continue
            have.add((kind, item_id))
            link = GoalAchievementSource(achievement_id=keep.id, **({"note_id": item_id} if kind == "note" else {"action_item_id": item_id}))
            db.add(link)
            db.flush()
            added.append(link.id)
    return added


def apply_proposal(db: Session, run_id: int, proposal_id: str, *, title: Optional[str] = None,
                   description: Optional[str] = None) -> Dict[str, Any]:
    """Do what a proposal says (``title`` / ``description``: the user's edited text). What was there is kept for Undo."""
    run, plan = _ready(db, run_id)
    p = _find(plan["proposals"], proposal_id, "Proposal")
    if p["state"] == "applied":
        return run_dict(db, run)
    rows = [r for r in (db.get(GoalAchievement, i) for i in p["member_ids"]) if r is not None]
    if not rows:
        raise ReviewError("The entries of this proposal no longer exist.")
    before = [_snapshot(r) for r in rows]
    added_links: List[int] = []
    if p["kind"] == "clean":
        for row in rows:
            row.title = (clean_note_refs(row.title) or row.title)[:500]
            row.description = clean_note_refs(row.description)
        p["achievement_id"] = None
    elif p["kind"] == "split":
        row, parts = rows[0], p.get("parts") or []
        if len(parts) < 2:
            raise ReviewError("This proposal has nothing to split into.")
        row.title, row.description = parts[0]["title"][:500], parts[0].get("description")
        created: List[int] = []
        for part in parts[1:]:  # the further parts are entries of their own, resting on the same notes and activities
            extra = GoalAchievement(goal_id=row.goal_id, title=part["title"][:500], description=part.get("description"),
                                    achieved_on=row.achieved_on, state="confirmed", source="manual")
            db.add(extra)
            db.flush()
            for kind, obj in source_items(db, row):
                db.add(GoalAchievementSource(achievement_id=extra.id, **({"note_id": obj.id} if kind == "note" else {"action_item_id": obj.id})))
            created.append(extra.id)
        p["created_ids"], p["achievement_id"] = created, row.id
    else:
        new_title, new_text = _fit(title if title is not None else p["title"], description if description is not None else p.get("description"))
        if not new_title:
            raise ReviewError("The entry needs a title.")
        counting = [r for r in rows if r.state == "confirmed"]
        keep = max(counting or rows, key=lambda r: (r.achieved_on or date.min, r.id))
        days = [r.achieved_on for r in rows if r.achieved_on]
        keep.title, keep.description, keep.state = new_title[:500], new_text, "confirmed"
        keep.achieved_on = max(days) if days else keep.achieved_on
        keep.is_archived, keep.archived_at = False, None
        others = [r for r in rows if r.id != keep.id]
        added_links = _link_sources(db, keep, others)
        for other in others:  # merged in: a counting entry is archived, a suggestion is settled
            if other.state == "confirmed":
                other.is_archived, other.archived_at = True, datetime.utcnow()
            else:
                other.state = "dismissed"
        p["title"], p["description"], p["achievement_id"] = new_title, new_text, keep.id
    p["state"], p["before"], p["added_links"] = "applied", before, added_links
    _save_plan(db, run, plan)
    return run_dict(db, run)


def dismiss_proposal(db: Session, run_id: int, proposal_id: str) -> Dict[str, Any]:
    run, plan = _ready(db, run_id)
    p = _find(plan["proposals"], proposal_id, "Proposal")
    if p["state"] == "open":
        p["state"] = "dismissed"
        _save_plan(db, run, plan)
    return run_dict(db, run)


def revert_proposal(db: Session, run_id: int, proposal_id: str) -> Dict[str, Any]:
    """Take a proposal back: applied -> the entries are as before; dismissed -> open again."""
    run, plan = _ready(db, run_id)
    p = _find(plan["proposals"], proposal_id, "Proposal")
    if p["state"] == "applied":
        for snap in p.get("before") or []:
            _restore(db, snap)
        for extra_id in p.pop("created_ids", None) or []:  # the parts a split added
            extra = db.get(GoalAchievement, extra_id)
            if extra is not None:
                db.delete(extra)
        for link_id in p.get("added_links") or []:
            link = db.get(GoalAchievementSource, link_id)
            if link is not None:
                db.delete(link)
        p.pop("before", None)
        p.pop("added_links", None)
        p["achievement_id"] = None
    p["state"] = "open"
    _save_plan(db, run, plan)
    return run_dict(db, run)


# ---------------------------------------------------------------- questions: answer, skip, take back

def rewrite(db: Session, goal: Goal, title: str, text: str, instruction: str, who: Dict[str, Any], writer: Writer) -> Tuple[str, Optional[str]]:
    people = ""
    if who.get("people") or who.get("customers"):
        people = ("People on it: colleagues " + (_names(who.get("people") or [], "role") or "none")
                  + "; customer contacts " + (_names(who.get("customers") or [], "title") or "none") + "\n")
    prompt = _REWRITE_PROMPT.format(goal=goal_matching.goal_line(goal.title, goal.goal_text), title=title, text=text or "(no text yet)",
                                    people=people, instruction=instruction, rules=_RULES, language=_language(goal))
    data = _json(writer(prompt, _SYSTEM))
    new_title, new_text = _within_limit(goal, data.get("title") or title, data.get("summary") or text, writer)
    return new_title or title, new_text


def answer_question(db: Session, run_id: int, question_id: str, *, option: Optional[int] = None, text: Optional[str] = None,
                    writer: Optional[Writer] = None) -> Dict[str, Any]:
    """Record an answer (``option`` 0..2, or only ``text`` for an own answer) and change the entry when the answer says so."""
    run, plan = _ready(db, run_id)
    q = _find(plan["questions"], question_id, "Question")
    if q["state"] == "answered":
        raise ReviewError("This question is answered; take the answer back first.")
    own = " ".join((text or "").split())[:1000] or None
    if option is None and not own:
        raise ReviewError("Pick an answer or write your own.")
    if option is not None and not 0 <= int(option) < len(q["options"]):
        raise ReviewError("Unknown answer.")
    picked = q["options"][int(option)] if option is not None else None
    instruction = " ".join(x for x in ((picked or {}).get("change"), f"The person adds: {own}" if own and picked else own) if x)
    goal = db.get(Goal, q["goal_id"])
    result = None
    # the entry the question is about: its proposal while that is open, else the saved entry
    proposal = next((p for p in plan["proposals"] if p.get("id") == q.get("proposal_id")), None) if q.get("proposal_id") else None
    achievement_id = q.get("achievement_id") or (proposal or {}).get("achievement_id")
    if instruction and goal is not None and (achievement_id or (proposal and proposal["state"] == "open")):
        if proposal is not None and proposal["state"] == "open":
            who = {"people": [{"name": n, "role": None} for n in proposal.get("people", [])],
                   "customers": [{"name": n, "title": None} for n in proposal.get("customers", [])]}
            q["before"] = {"proposal": {"title": proposal["title"], "description": proposal.get("description")}}
            proposal["title"], proposal["description"] = rewrite(db, goal, proposal["title"], proposal.get("description") or "", instruction, who, writer or default_writer)
            result = "The proposed entry was rewritten."
        else:
            row = db.get(GoalAchievement, achievement_id)
            if row is not None:
                q["before"] = {"achievement": _snapshot(row)}
                new_title, new_text = rewrite(db, goal, row.title, row.description or "", instruction, people_of(db, row), writer or default_writer)
                row.title, row.description = new_title[:500], new_text
                result = "The entry was rewritten."
    if picked and picked.get("status") in svc.GOAL_STATUSES and goal is not None:
        q.setdefault("before", {})["goal_status"] = goal.status
        goal.status = picked["status"]
        for s in plan["statuses"]:
            if s["goal_id"] == goal.id:
                s["chosen"] = picked["status"]
        result = f"The goal is set to {svc.STATUS_LABELS[picked['status']].lower()}."
    q["state"], q["answer"], q["result"] = "answered", {"option": int(option) if option is not None else None, "text": own}, result
    _save_plan(db, run, plan)
    return run_dict(db, run)


def skip_question(db: Session, run_id: int, question_id: str) -> Dict[str, Any]:
    run, plan = _ready(db, run_id)
    q = _find(plan["questions"], question_id, "Question")
    if q["state"] == "open":
        q["state"] = "skipped"
        _save_plan(db, run, plan)
    return run_dict(db, run)


def revert_question(db: Session, run_id: int, question_id: str) -> Dict[str, Any]:
    """Take an answer back: the text (and status) it changed is as before; the question is open again."""
    run, plan = _ready(db, run_id)
    q = _find(plan["questions"], question_id, "Question")
    before = q.pop("before", None) or {}
    if before.get("achievement"):
        _restore(db, before["achievement"])
    if before.get("proposal"):
        proposal = next((p for p in plan["proposals"] if p.get("id") == q.get("proposal_id")), None)
        if proposal is not None and proposal["state"] == "open":
            proposal["title"], proposal["description"] = before["proposal"]["title"], before["proposal"]["description"]
    if before.get("goal_status"):
        goal = db.get(Goal, q["goal_id"])
        if goal is not None:
            goal.status = before["goal_status"]
        for s in plan["statuses"]:
            if s["goal_id"] == q["goal_id"]:
                s["chosen"] = None
    q["state"], q["answer"], q["result"] = "open", None, None
    _save_plan(db, run, plan)
    return run_dict(db, run)


# ---------------------------------------------------------------- status per goal

def set_status(db: Session, run_id: int, goal_id: int, status: str) -> Dict[str, Any]:
    run, plan = _ready(db, run_id)
    entry = next((s for s in plan["statuses"] if s["goal_id"] == goal_id), None)
    if entry is None:
        raise ReviewError("This goal is not part of the review.", 404)
    svc.update_goal(db, goal_id, {"status": status})
    entry["chosen"] = status
    _save_plan(db, run, plan)
    return run_dict(db, run)


def revert_status(db: Session, run_id: int, goal_id: int) -> Dict[str, Any]:
    """Take a status decision back: the goal has the status it had before the review, and counts as undecided."""
    run, plan = _ready(db, run_id)
    entry = next((s for s in plan["statuses"] if s["goal_id"] == goal_id), None)
    if entry is None:
        raise ReviewError("This goal is not part of the review.", 404)
    if entry.get("chosen"):
        svc.update_goal(db, goal_id, {"status": entry.get("previous") or "active"})
        entry["chosen"] = None
        _save_plan(db, run, plan)
    return run_dict(db, run)


def rejudge(db: Session, run_id: int, goal_id: Optional[int] = None, *, writer: Optional[Writer] = None) -> Dict[str, Any]:
    """Judge the status again, now with the merged entries and the answers (one goal, or every goal not decided yet)."""
    run, plan = _ready(db, run_id)
    for entry in plan["statuses"]:
        if goal_id is not None and entry["goal_id"] != goal_id:
            continue
        if goal_id is None and entry.get("chosen"):
            continue
        goal = db.get(Goal, entry["goal_id"])
        if goal is None:
            continue
        found = critic_goal(db, goal, plan, writer or default_writer, questions=False)["status"]
        if found["value"]:
            entry.update(recommended=found["value"], reason=found["reason"], missing=found["missing"],
                         options=[found["value"]] + [s for s in ("achieved", "not_achieved", "overachieved") if s != found["value"]])
    run.summary_md = summary_markdown(db, run, plan)
    _save_plan(db, run, plan)
    return run_dict(db, run)
