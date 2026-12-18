"""
Goal matching: does a saved note count for one of this year's goals?
=====================================================================

With the flag ``goal_match_on_save`` on (default off) it runs after a note is created or edited, never inside the
request: ``schedule(note_id)`` puts the note on a small in-process queue, a worker thread checks it in its own
database session. With the flag off, notes are checked by the year check and the year review (``goal_review``) only.

How a note or completed activity is checked (:func:`check_item`):

1. Skip it when the feature flags ``goals`` or ``goal_matching`` are off, the note is sensitive, or there is no active
   goal of its year (note: the note date, else its creation; activity: the day it was completed, else its due date).
   Archived notes and activities count too (achievements are often past events).
2. One AI call (feature ``goal_match``, the local Ollama unless routed elsewhere) gets the item and ALL goals of
   the year with their requirements, and names the goals the item is evidence for, each "clear" or "possible", with a
   one-line achievement. "No goal" is the normal answer: most notes are evidence for none. Seeing all goals at once
   lets the AI tell similar goals apart (an earlier version first ranked goals by embedding similarity; on real notes
   that barely separated right from wrong, see ``docs/features/goals.md``).
3. Goals that already have a row for this item (confirmed, suggested or dismissed) are left alone, so editing a note
   never adds a second achievement and a dismissed match never comes back.
4. Every match waits as a suggestion (To review). With the flag ``goal_auto_add`` on, a "clear" match is added at
   once (``confirmed``, source ``auto``; the UI offers Undo). If the AI cannot be reached, a high word overlap becomes
   a suggestion.

``is_checking(note_id)`` tells the UI that a check is still running (it shows the bubbles while it waits).
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import date
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple

from sqlalchemy.orm import Session

from app.models.goal import Goal, GoalAchievement
from app.services import ai_activity
from app.models.note import Note

logger = logging.getLogger(__name__)

WORD_SUGGEST = 0.34  # AI unreachable: word overlap needed for a suggestion
MAX_MATCHES = 3
NOTE_CHARS = 3000
GOAL_CHARS = 380  # per goal in the prompt (long goal texts with links are cut)

# (item text, goals as {"title", "text"}) -> [{"index": 0-based goal index, "strength": "clear" | "possible", "achievement"}]
Classifier = Callable[[str, Sequence[Dict[str, str]]], List[Dict[str, Any]]]

DELAY_SECONDS = 6.0  # autosave writes often: a note is checked once it has been quiet this long

_lock = threading.Lock()
_due: Dict[Tuple[str, int], float] = {}  # (kind, id) -> time when it may be checked (pushed back by every new save)
_running: Set[Tuple[str, int]] = set()
_worker: Optional[threading.Thread] = None


# ---------------------------------------------------------------- scoring

_WORD = re.compile(r"[\wäöüß]{4,}", re.UNICODE)
_STOP = {"with", "from", "this", "that", "have", "will", "were", "they", "their", "about", "into", "über", "eine",
         "einen", "einer", "nicht", "sind", "wird", "werden", "haben", "mehr", "auch", "oder", "dass", "für", "goal"}


def _words(text: str) -> Set[str]:
    return {w for w in (m.lower() for m in _WORD.findall(text or "")) if w not in _STOP}


def word_overlap(note_text: str, goal_text: str) -> float:
    """Share of the goal's words that appear in the note (0..1)."""
    goal_words = _words(goal_text)
    if not goal_words:
        return 0.0
    return len(goal_words & _words(note_text)) / len(goal_words)


_URL = re.compile(r"https?://\S+")

_PROMPT = """Decide which of a person's yearly goals a work note is evidence for. Most notes are evidence for NO goal: routine customer calls, plans, invitations, internal admin, status updates and general technical work only count when they clearly meet a specific requirement of a goal.

Goals:
{goals}

Note:
\"\"\"
{note}
\"\"\"

Reply with JSON only:
{{"matches": [{{"goal": <number>, "strength": "clear" | "possible", "requirement": "the requirement of the goal it meets, in a few words", "evidence": "a short exact quote from the note that shows it", "title": "...", "summary": "...", "reason": "..."}}]}}
How to decide, for each goal:
1. Find the concrete thing the person did or achieved in the note (not a plan, an open to-do or someone else's task).
2. Check it against the goal's requirement AND every condition in the goal's text (which customers, industries, products, kind of event). A goal about "energy and logistics accounts" does not fit a retailer; a goal about talks does not fit a customer workshop.
3. Compare with what already counts for that goal (examples under the goal): a match should be the same kind of evidence.
4. Quote the sentence of the note that proves it in "evidence", copied exactly. No such sentence: no match.
"clear" = the note shows the person did or achieved what the requirement asks. "possible" = related, a person should decide. An empty list when no goal fits. At most 3 matches.
{writing}"""

_WRITING = """For each match write the achievement exactly as it would go into a year-end goal review. Write it in the language of the goal, even when the note is in another language:
- "title": one line on what was achieved, at most 100 characters, no date.
- "summary": 2 to 4 sentences in the first person ("I ..."): what I did, with which customer (the account named above), the concrete result or number, and which requirement of the goal it serves. At most 700 characters.
- Only facts the text states. Name only people the text names, in their role from the text. Open to-dos ("- [ ] Name: ...", "next steps") are not achievements: never write them as done or as mine, and never in the future tense ("I will ...").
- Use one language only: the language of the goal's text, also for words taken from the note.
- The summary states facts only. Never add doubts, caveats or advice to the reader ("could count", "needs a decision", "not yet documented"): put that in "reason" instead.
- "reason": one short sentence for the person reviewing: why it fits, or what is missing for it to fit.
Respect every condition in the goal's text (for example which accounts, industries or products count); a note outside them does not fit."""

_DRAFT_PROMPT = """Write the achievement for a yearly goal from a work note, as it would go into a year-end goal review.

Goal: {goal}

Note ({source}):
\"\"\"
{note}
\"\"\"

Reply with JSON only:
{{"fits": "clear" | "possible" | "no", "title": "...", "summary": "...", "reason": "..."}}
{writing}
"fits" says how well the note shows progress on this goal; write title and summary even when it only fits a little."""


def goal_line(title: str, text: Optional[str]) -> str:
    body = _URL.sub("", " ".join((text or "").split())).strip()
    return f"{(title or '').strip()}: {body[:GOAL_CHARS]}" if body else (title or "").strip()


def language_line(goal_texts: Sequence[str]) -> str:
    """The models often follow the note's language; say the goals' language outright (German or English)."""
    from app.api.ai import detect_language

    german = sum(1 for t in goal_texts if detect_language(t or "") == "de")
    if german * 2 > len(goal_texts):
        return "Write title, summary and reason in German (the language of the goals), also when the note is in English."
    return "Write title, summary and reason in English (the language of the goals), also when the note is in German."


def _goal_block(index: int, goal: Dict[str, Any]) -> str:
    block = f"[{index + 1}] {goal_line(goal['title'], goal.get('text'))}"
    examples = [e for e in (goal.get("examples") or []) if e][:4]
    if examples:
        block += "\n    Already counts for this goal: " + "; ".join(e[:120] for e in examples)
    return block


def default_classifier(item_text: str, goals: Sequence[Dict[str, str]]) -> List[Dict[str, Any]]:
    from app.services import text_generation

    listing = "\n".join(_goal_block(i, g) for i, g in enumerate(goals))
    writing = _WRITING + "\n" + language_line([f"{g['title']} {g.get('text') or ''}" for g in goals])
    answer = text_generation.complete(
        _PROMPT.format(goals=listing, note=item_text, writing=writing),
        feature="goal_match",
        system="You classify work notes against yearly goals. Reply with one JSON object only.",
    )
    return [m for m in parse_matches(answer, len(goals)) if quote_in_text(m.get("evidence"), item_text)]


def quote_in_text(quote: Optional[str], text: str) -> bool:
    """The AI must back a match with a quote from the note; a quote that is not there means it made the match up.
    Compared loosely (case, spaces, punctuation, markdown marks); a missing quote is accepted (older answers)."""
    if not quote or not quote.strip():
        return True

    def norm(value: str) -> str:
        return " ".join(re.sub(r"[^\w%€$]+", " ", value.lower()).split())

    q, t = norm(quote), norm(text)
    if not q:
        return True
    if q in t:
        return True
    words = q.split()
    if len(words) < 4:
        return False
    # a few changed words: most of the quote's word sequence (6-word windows) must be in the note
    windows = [" ".join(words[i:i + 6]) for i in range(0, max(1, len(words) - 5))]
    return sum(1 for w in windows if w in t) >= max(1, len(windows) // 2)


def parse_matches(answer: str, goal_count: int) -> List[Dict[str, Any]]:
    """Read the AI answer: valid goal numbers only, at most ``MAX_MATCHES``; anything unreadable means no match."""
    match = re.search(r"\{.*\}", (answer or "").strip(), re.S)
    data: Dict[str, Any] = {}
    if match:
        try:
            data = json.loads(match.group(0))
        except ValueError:
            data = {}
    out: List[Dict[str, Any]] = []
    seen: Set[int] = set()
    for row in (data.get("matches") or []) if isinstance(data, dict) else []:
        if not isinstance(row, dict):
            continue
        try:
            index = int(row.get("goal")) - 1
        except (TypeError, ValueError):
            continue
        if not 0 <= index < goal_count or index in seen:
            continue
        seen.add(index)
        strength = "clear" if str(row.get("strength", "")).strip().lower() == "clear" else "possible"
        title = " ".join(str(row.get("title") or row.get("achievement") or "").split())[:200]
        summary = " ".join(str(row.get("summary") or "").split())[:900]
        evidence = " ".join(str(row.get("evidence") or "").split())[:400] or None
        out.append({"index": index, "strength": strength, "achievement": title, "summary": summary or None, "evidence": evidence})
        if len(out) >= MAX_MATCHES:
            break
    return out


# ---------------------------------------------------------------- check

def note_year(note: Note) -> int:
    if note.due_date:
        return note.due_date.year
    if note.created_at:
        return note.created_at.year
    return date.today().year


def _enabled(db: Session) -> bool:
    from app.features import is_enabled

    return is_enabled(db, "goals") and is_enabled(db, "goal_matching")


def has_active_goals(db: Session) -> bool:
    return db.query(Goal.id).filter(Goal.status != "dropped", Goal.is_archived.is_(False)).first() is not None


class _Item:
    """A note or a completed activity, as the matcher sees it."""

    def __init__(self, kind: str, row) -> None:
        self.kind, self.row, self.id = kind, row, row.id
        self.title = row.title or ""
        body = row.content if kind == "note" else row.description
        if kind == "note":
            self.year = note_year(row)
            self.day = row.due_date or (row.created_at.date() if row.created_at else date.today())
        else:
            done = row.completed_at.date() if row.completed_at else None
            self.day = done or row.due_date or (row.created_at.date() if row.created_at else date.today())
            self.year = self.day.year
        # the AI needs the account, the people and the date to write a correct summary (not only the text)
        account = getattr(getattr(row, "account", None), "name", None)
        head = [f"Title: {self.title}", f"Date: {self.day.strftime('%d.%m.%Y')}"]
        if account and getattr(row.account, "is_personal", False):
            # a personal account is not a customer, and its name stays out of the prompt
            head.append("Account: private (the person's own time, not a customer)")
        elif account:
            head.append(f"Account (customer): {account}")
        # the people linked to a note are not necessarily the ones who took part: they are left out on purpose,
        # so the AI only names people the text itself names
        self.text = ("\n".join(head) + "\n\n" + (body or "")[:NOTE_CHARS]).strip()
        self.link = GoalAchievement.note_id if kind == "note" else GoalAchievement.action_item_id


def _load_item(db: Session, kind: str, item_id: int, completed_only: bool = True) -> Optional[_Item]:
    """The item to check, or None when it must not be checked (sensitive note, activity not completed)."""
    if kind == "note":
        note = db.get(Note, item_id)
        if note is None or note.is_sensitive:  # archived notes count too: achievements are often past events
            return None
        return _Item("note", note)
    from app.models.action_item import ActionItem, ActionItemStatus

    item = db.get(ActionItem, item_id)
    if item is None or (completed_only and item.status != ActionItemStatus.COMPLETED):  # an activity counts once it is done
        return None
    return _Item("activity", item)


def check_note(db: Session, note_id: int, *, classifier: Optional[Classifier] = None) -> List[Dict[str, Any]]:
    """Check one note against the goals of its year (not dropped). Returns what was added: [{goal_id, achievement_id, state}]."""
    return check_item(db, "note", note_id, classifier=classifier)


def check_activity(db: Session, activity_id: int, *, classifier: Optional[Classifier] = None) -> List[Dict[str, Any]]:
    """Check one completed activity against the goals (not dropped) of the year it was done in."""
    return check_item(db, "activity", activity_id, classifier=classifier)


def _auto_add(db: Session) -> bool:
    from app.features import is_enabled

    return is_enabled(db, "goal_auto_add")


def _examples(db: Session, goal_id: int) -> List[str]:
    """Titles of achievements that already count for the goal (confirmed, newest first): what kind of evidence fits."""
    rows = (db.query(GoalAchievement.title).filter(GoalAchievement.goal_id == goal_id, GoalAchievement.state == "confirmed",
                                                   GoalAchievement.is_archived.is_(False))
            .order_by(GoalAchievement.achieved_on.desc(), GoalAchievement.id.desc()).limit(4).all())
    return [t for (t,) in rows if t]


def check_item(db: Session, kind: str, item_id: int, *, classifier: Optional[Classifier] = None,
               commit: bool = True) -> List[Dict[str, Any]]:
    if not _enabled(db):
        return []
    item = _load_item(db, kind, item_id)
    if item is None:
        return []
    goals = (db.query(Goal).filter(Goal.year == item.year, Goal.status != "dropped", Goal.is_archived.is_(False))
             .order_by(Goal.position, Goal.id).all())
    if not goals:
        return []
    known = {gid for (gid,) in db.query(GoalAchievement.goal_id).filter(item.link == item.id).all()}
    if all(g.id in known for g in goals):
        return []
    added: List[Dict[str, Any]] = []
    try:
        # all goals go into the prompt (known ones too) so the AI can tell similar goals apart
        matches = (classifier or default_classifier)(item.text, [{"title": g.title, "text": g.goal_text or "", "examples": _examples(db, g.id)} for g in goals])
    except ai_activity.AiStopped:
        raise  # stopped by the user: no fallback, nothing is added for this item
    except Exception as exc:  # AI not reachable: a high word overlap becomes a suggestion, nothing is added
        logger.info("Goal matching without the AI: %s", exc)
        for goal in goals:
            if goal.id in known:
                continue
            score = word_overlap(item.text, f"{goal.title} {goal.goal_text or ''}")
            if score >= WORD_SUGGEST:
                added.append(_add(db, goal, item, "suggested", score, None))
    else:
        auto = _auto_add(db)
        for m in matches:
            goal = goals[m["index"]]
            if goal.id in known:
                continue
            state = "confirmed" if auto and m["strength"] == "clear" else "suggested"
            score = 1.0 if m["strength"] == "clear" else 0.5
            added.append(_add(db, goal, item, state, score, m.get("achievement") or None, m.get("summary")))
            known.add(goal.id)
    if added and commit:
        db.commit()
    return added


def _add(db: Session, goal: Goal, item: "_Item", state: str, score: float, line: Optional[str],
         summary: Optional[str] = None) -> Dict[str, Any]:
    link = {"note_id": item.id} if item.kind == "note" else {"action_item_id": item.id}
    row = GoalAchievement(goal_id=goal.id, title=(line or item.title)[:500], description=fit_summary(line or item.title, summary),
                          state=state, source="auto",
                          score=float(score), achieved_on=item.day, **link)
    db.add(row)
    db.flush()
    return {"goal_id": goal.id, "goal_title": goal.title, "achievement_id": row.id, "state": state, "kind": item.kind, "item_id": item.id}


# ---------------------------------------------------------------- writing one achievement

LIMIT = 1000  # title + "\n" + description, as copied into the goal tool


def fit_summary(title: str, summary: Optional[str]) -> Optional[str]:
    """Cut the summary at a sentence (else a word) so title and summary stay within ``LIMIT``."""
    text = " ".join((summary or "").split())
    if not text:
        return None
    room = LIMIT - len(title or "") - 1
    if len(text) <= room:
        return text
    cut = text[:room]
    end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
    return cut[: end + 1] if end > room // 2 else cut.rsplit(" ", 1)[0] + " …"


Drafter = Callable[[str, str, str], Dict[str, Any]]  # (item text, goal line, source label) -> {"fits", "title", "summary"}


def default_drafter(item_text: str, goal: str, source: str) -> Dict[str, Any]:
    from app.services import text_generation

    answer = text_generation.complete(
        _DRAFT_PROMPT.format(goal=goal, source=source, note=item_text, writing=_WRITING + "\n" + language_line([goal])),
        feature="goal_match",
        system="You write achievements for a year-end goal review. Reply with one JSON object only.",
    )
    match = re.search(r"\{.*\}", (answer or "").strip(), re.S)
    data: Dict[str, Any] = {}
    if match:
        try:
            data = json.loads(match.group(0))
        except ValueError:
            data = {}
    fits = str(data.get("fits", "")).strip().lower()
    return {"fits": fits if fits in ("clear", "possible", "no") else "possible",
            "title": " ".join(str(data.get("title") or "").split())[:200],
            "summary": " ".join(str(data.get("summary") or "").split())[:900],
            "reason": " ".join(str(data.get("reason") or "").split())[:300] or None}


class DraftError(Exception):
    pass


def draft(db: Session, goal_id: int, kind: str, item_id: int, *, drafter: Optional[Drafter] = None) -> Dict[str, Any]:
    """Write (not save) the achievement a note or activity would add to a goal: title, summary, date, how well it fits."""
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise DraftError("Goal not found")
    item = _load_item(db, kind, item_id, completed_only=False)
    if item is None:
        raise DraftError("Sensitive notes are not sent to the AI; write the achievement yourself."
                         if kind == "note" and db.get(Note, item_id) is not None else f"{kind.title()} not found")
    source = "an activity" if kind == "activity" else "a note"
    out = (drafter or default_drafter)(item.text, goal_line(goal.title, goal.goal_text), source)
    title = out.get("title") or item.title
    return {"goal_id": goal.id, "fits": out.get("fits", "possible"), "reason": out.get("reason"), "title": title[:500],
            "description": fit_summary(title, out.get("summary")), "achieved_on": item.day.isoformat(),
            "kind": kind, "item_id": item.id}


# ---------------------------------------------------------------- the year check (past notes and activities)

_scan: Dict[str, Any] = {"running": False, "year": None, "done": 0, "total": 0, "added": 0, "confirmed": 0, "suggested": 0,
                         "error": None, "finished_at": None}


def scan_items(db: Session, year: int) -> List[Tuple[str, int]]:
    """Every note (archived too, not sensitive) and every completed activity of ``year``."""
    from sqlalchemy import extract, func, or_

    from app.models.action_item import ActionItem, ActionItemStatus

    notes = [("note", nid) for (nid,) in db.query(Note.id).filter(
        Note.is_sensitive.is_(False),
        or_(extract("year", Note.due_date) == year, (Note.due_date.is_(None)) & (extract("year", Note.created_at) == year)),
    ).order_by(Note.id).all()]
    day = func.coalesce(func.date(ActionItem.completed_at), ActionItem.due_date, func.date(ActionItem.created_at))
    acts = [("activity", aid) for (aid,) in db.query(ActionItem.id).filter(
        ActionItem.status == ActionItemStatus.COMPLETED, func.strftime("%Y", day) == str(year)).order_by(ActionItem.id).all()]
    return notes + acts


JOB = "goal_check"  # the name of the year check in ai_activity (its model call is stopped with it)


def stop_scan() -> bool:
    """Stop the year check (True when one was running): the model call that is on its way is ended and no further
    note is checked. Notes waiting to be checked after a save are dropped from the queue too."""
    with _lock:
        _due.clear()
        if not _scan["running"]:
            return False
        _scan["stop"] = True
    ai_activity.cancel(job=JOB)
    return True


def scan_status() -> Dict[str, Any]:
    with _lock:
        return dict(_scan)


def start_scan(year: int, *, classifier: Optional[Classifier] = None, background: bool = True) -> Dict[str, Any]:
    """Check every past note and completed activity of ``year`` (once per goal; known matches are skipped)."""
    with _lock:
        if _scan["running"]:
            return dict(_scan)
        _scan.update(running=True, year=year, done=0, total=0, added=0, confirmed=0, suggested=0, error=None, finished_at=None, stop=False, stopped=False)

    def work() -> None:
        from app.database import SessionLocal

        db = SessionLocal()
        try:
            items = scan_items(db, year)
            with _lock:
                _scan["total"] = len(items)
            for kind, item_id in items:
                if _scan.get("stop"):  # the user stopped the check: what was found until here is kept
                    break
                try:
                    with ai_activity.scope(job=JOB):
                        out = check_item(db, kind, item_id, classifier=classifier)
                except ai_activity.AiStopped:  # the model call was ended by the stop: nothing is added for this item
                    db.rollback()
                    with _lock:
                        _scan["stop"] = True
                    break
                except Exception:  # one item must not stop the check
                    logger.exception("Goal check failed for %s %s", kind, item_id)
                    db.rollback()
                    out = []
                with _lock:
                    _scan["done"] += 1
                    _scan["added"] += len(out)
                    _scan["confirmed"] += sum(1 for a in out if a["state"] == "confirmed")
                    _scan["suggested"] += sum(1 for a in out if a["state"] == "suggested")
        except Exception as exc:
            logger.exception("Goal year check failed")
            with _lock:
                _scan["error"] = str(exc)
        finally:
            db.close()
            with _lock:
                _scan["running"] = False
                _scan["stopped"] = bool(_scan.pop("stop", False))
                _scan["finished_at"] = __import__("datetime").datetime.utcnow().isoformat()

    if background:
        threading.Thread(target=work, name="goal-year-check", daemon=True).start()
        return scan_status()
    work()
    return scan_status()


# ---------------------------------------------------------------- background queue

def schedule(note_id: int, delay: Optional[float] = None, kind: str = "note") -> None:
    """Check an item in the background once it has been quiet for ``DELAY_SECONDS`` (each save pushes it back)."""
    with _lock:
        _due[(kind, note_id)] = time.monotonic() + (DELAY_SECONDS if delay is None else delay)
        _ensure_worker()


def is_checking(note_id: int, kind: str = "note") -> bool:
    with _lock:
        return (kind, note_id) in _due or (kind, note_id) in _running


def _ensure_worker() -> None:
    global _worker
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name="goal-matching", daemon=True)
        _worker.start()


def _run() -> None:
    from app.database import SessionLocal

    while True:
        with _lock:
            if not _due:
                return
            key, when = min(_due.items(), key=lambda kv: kv[1])
            wait = when - time.monotonic()
            if wait <= 0:
                del _due[key]
                _running.add(key)
        if wait > 0:
            time.sleep(min(wait, 1.0))
            continue
        db = SessionLocal()
        try:
            check_item(db, key[0], key[1])
        except Exception:  # never let one item stop the worker
            logger.exception("Goal matching failed for %s %s", *key)
            db.rollback()
        finally:
            db.close()
            with _lock:
                _running.discard(key)


def schedule_if_goals(db: Session, note_id: int, kind: str = "note") -> bool:
    """Called after a note is saved or an activity is completed: queue it only when an active goal exists and the flags
    ``goals``, ``goal_matching``, ``goal_match_on_save`` and ``ai`` (#94) are on."""
    try:
        from app.features import is_enabled

        # off by default (flag goal_match_on_save): the year review looks through everything in one run instead
        if is_enabled(db, "goal_match_on_save") and is_enabled(db, "ai") and has_active_goals(db) and _enabled(db):
            schedule(note_id, kind=kind)
            return True
    except Exception:  # a goals problem must never break saving
        logger.exception("Could not schedule goal matching for %s %s", kind, note_id)
    return False
