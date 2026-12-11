"""
Goal matching: does a saved note count for one of this year's goals?
=====================================================================

Runs after a note is created or edited (never inside the request): ``schedule(note_id)`` puts the note on a small
in-process queue, a worker thread checks it in its own database session.

How a note is checked (:func:`check_note`):

1. Skip it when the feature flags ``goals`` or ``goal_matching`` are off, the note is sensitive or archived, or there
   is no active goal of the note's year (the year of the note date, else of its creation).
2. Goals that already have a row for this note (confirmed, suggested or dismissed) are left alone, so editing a note
   never adds a second achievement and a dismissed match never comes back.
3. Similarity by meaning: the note and every remaining goal are embedded with the local embedding model and compared
   (cosine). Without the embedding model, a word overlap score is used instead and only suggestions are made.
4. Candidates (similarity >= ``CANDIDATE``, at most ``MAX_CANDIDATES``) go to the AI (feature ``goal_match``, the
   local Ollama unless routed elsewhere), which answers yes / maybe / no and writes a one-line achievement. The AI
   decides because notes and goals are often in different languages.
5. ``yes`` with similarity >= ``CLEAR`` is added at once (``confirmed``, source ``auto``; the UI offers Undo);
   any other ``yes`` or a ``maybe`` becomes a suggestion; ``no`` adds nothing. If the AI cannot be reached, a high
   similarity becomes a suggestion.

``is_checking(note_id)`` tells the UI that a check is still running (it shows the bubbles while it waits).
"""
from __future__ import annotations

import json
import logging
import math
import re
import threading
import time
from datetime import date
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple

from sqlalchemy.orm import Session

from app.models.goal import Goal, GoalAchievement
from app.models.note import Note

logger = logging.getLogger(__name__)

CANDIDATE = 0.45  # similarity needed to ask the AI at all
CLEAR = 0.55  # with a "yes" from the AI: added at once
FALLBACK_SUGGEST = 0.6  # AI unreachable: suggestion only above this
WORD_SUGGEST = 0.34  # no embeddings: word overlap needed for a suggestion
MAX_CANDIDATES = 3
NOTE_CHARS = 3000

Scorer = Callable[[str, Sequence[str]], Tuple[List[float], bool]]  # -> (scores, by_meaning)
Judge = Callable[[str, str, str], Dict[str, Any]]  # (note text, goal title, goal text) -> {"verdict", "achievement"}

DELAY_SECONDS = 6.0  # autosave writes often: a note is checked once it has been quiet this long

_lock = threading.Lock()
_due: Dict[int, float] = {}  # note id -> time when it may be checked (pushed back by every new save)
_running: Set[int] = set()
_worker: Optional[threading.Thread] = None


# ---------------------------------------------------------------- scoring

def _cosine(a: Sequence[float], b: Sequence[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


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


_goal_vectors: Dict[str, List[float]] = {}


def default_scorer(note_text: str, goal_texts: Sequence[str]) -> Tuple[List[float], bool]:
    """Cosine similarity with the local embedding model; word overlap when the model is not reachable."""
    try:
        from app.services.embedding_service import EmbeddingService

        service = EmbeddingService()
        note_vec = service.generate_embedding(note_text)
        scores = []
        for text in goal_texts:
            vec = _goal_vectors.get(text)
            if vec is None:
                vec = service.generate_embedding(text)
                if len(_goal_vectors) > 500:
                    _goal_vectors.clear()
                _goal_vectors[text] = vec
            scores.append(_cosine(note_vec, vec))
        return scores, True
    except Exception as exc:  # Ollama down or no embedding model: fall back to words, suggestions only
        logger.info("Goal matching without embeddings: %s", exc)
        return [word_overlap(note_text, t) for t in goal_texts], False


_PROMPT = """You decide whether a work note is evidence for a personal yearly goal.

Goal: {goal_title}
What the goal means: {goal_text}

Note:
\"\"\"
{note}
\"\"\"

Answer with JSON only, no other text:
{{"verdict": "yes" | "maybe" | "no", "achievement": "one short line in the language of the note that states what was achieved for the goal"}}
"yes" = the note clearly shows progress on or completion of this goal. "maybe" = related but not clearly progress. "no" = not about this goal."""


def default_judge(note_text: str, goal_title: str, goal_text: str) -> Dict[str, Any]:
    from app.services import text_generation

    answer = text_generation.complete(
        _PROMPT.format(goal_title=goal_title, goal_text=goal_text or goal_title, note=note_text),
        feature="goal_match",
        system="You classify notes against goals. Reply with one JSON object only.",
    )
    return parse_verdict(answer)


def parse_verdict(answer: str) -> Dict[str, Any]:
    """Read the AI answer; anything unreadable counts as "maybe" so a person decides."""
    text = (answer or "").strip()
    match = re.search(r"\{.*\}", text, re.S)
    data: Dict[str, Any] = {}
    if match:
        try:
            data = json.loads(match.group(0))
        except ValueError:
            data = {}
    verdict = str(data.get("verdict", "")).strip().lower()
    if verdict not in ("yes", "maybe", "no"):
        low = text.lower()
        verdict = "yes" if re.search(r"\byes\b", low) else "no" if re.search(r"\bno\b", low) else "maybe"
    line = " ".join(str(data.get("achievement") or "").split())[:300]
    return {"verdict": verdict, "achievement": line}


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
    return db.query(Goal.id).filter(Goal.status == "active", Goal.is_archived.is_(False)).first() is not None


def check_note(db: Session, note_id: int, *, scorer: Optional[Scorer] = None, judge: Optional[Judge] = None) -> List[Dict[str, Any]]:
    """Check one note against the active goals of its year. Returns what was added: [{goal_id, achievement_id, state}]."""
    note = db.get(Note, note_id)
    if note is None or note.is_sensitive or note.is_archived or not _enabled(db):
        return []
    goals = (db.query(Goal).filter(Goal.year == note_year(note), Goal.status == "active", Goal.is_archived.is_(False))
             .order_by(Goal.position, Goal.id).all())
    if not goals:
        return []
    known = {gid for (gid,) in db.query(GoalAchievement.goal_id).filter(GoalAchievement.note_id == note.id).all()}
    goals = [g for g in goals if g.id not in known]
    if not goals:
        return []
    note_text = f"{note.title}\n\n{(note.content or '')[:NOTE_CHARS]}".strip()
    goal_texts = [f"{g.title}. {g.goal_text or ''}".strip() for g in goals]
    scores, by_meaning = (scorer or default_scorer)(note_text, goal_texts)
    ranked = sorted(zip(goals, scores), key=lambda pair: -pair[1])
    added: List[Dict[str, Any]] = []
    for goal, score in ranked[:MAX_CANDIDATES]:
        if not by_meaning:
            if score >= WORD_SUGGEST:
                added.append(_add(db, goal, note, "suggested", score, None))
            continue
        if score < CANDIDATE:
            continue
        try:
            verdict = (judge or default_judge)(note_text, goal.title, goal.goal_text or "")
        except Exception as exc:  # AI not reachable: only a very close match becomes a suggestion
            logger.info("Goal matching without the AI check: %s", exc)
            if score >= FALLBACK_SUGGEST:
                added.append(_add(db, goal, note, "suggested", score, None))
            continue
        if verdict["verdict"] == "no":
            continue
        state = "confirmed" if verdict["verdict"] == "yes" and score >= CLEAR else "suggested"
        added.append(_add(db, goal, note, state, score, verdict.get("achievement")))
    if added:
        db.commit()
    return added


def _add(db: Session, goal: Goal, note: Note, state: str, score: float, line: Optional[str]) -> Dict[str, Any]:
    row = GoalAchievement(goal_id=goal.id, note_id=note.id, title=(line or note.title)[:300], state=state, source="auto",
                          score=float(score), achieved_on=note.due_date or (note.created_at.date() if note.created_at else date.today()))
    db.add(row)
    db.flush()
    return {"goal_id": goal.id, "goal_title": goal.title, "achievement_id": row.id, "state": state}


# ---------------------------------------------------------------- background queue

def schedule(note_id: int, delay: Optional[float] = None) -> None:
    """Check ``note_id`` in the background once it has been quiet for ``DELAY_SECONDS`` (each save pushes it back)."""
    with _lock:
        _due[note_id] = time.monotonic() + (DELAY_SECONDS if delay is None else delay)
        _ensure_worker()


def is_checking(note_id: int) -> bool:
    with _lock:
        return note_id in _due or note_id in _running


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
            note_id, when = min(_due.items(), key=lambda kv: kv[1])
            wait = when - time.monotonic()
            if wait <= 0:
                del _due[note_id]
                _running.add(note_id)
        if wait > 0:
            time.sleep(min(wait, 1.0))
            continue
        db = SessionLocal()
        try:
            check_note(db, note_id)
        except Exception:  # never let one note stop the worker
            logger.exception("Goal matching failed for note %s", note_id)
            db.rollback()
        finally:
            db.close()
            with _lock:
                _running.discard(note_id)


def schedule_if_goals(db: Session, note_id: int) -> bool:
    """Called by the notes API after a save: queue the note only when an active goal exists and the flags are on."""
    try:
        if has_active_goals(db) and _enabled(db):
            schedule(note_id)
            return True
    except Exception:  # a goals problem must never break saving a note
        logger.exception("Could not schedule goal matching for note %s", note_id)
    return False
