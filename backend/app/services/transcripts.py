"""
Transcript attachments
======================

An attachment can be a *transcript* (Teams/Zoom meeting transcript, subtitles, a
pasted conversation). Transcript status is either

* **detected** (``source='auto'``): subtitle formats (.vtt/.srt), a file name
  containing "transcript", or extracted text that reads like speaker-labelled
  dialogue; or
* **marked** by the user (``source='user'``), which always wins over detection.

Spreadsheet and data files (csv, tsv, xlsx, xls, json) are never read by the AI Summary.

Transcripts are included in the AI Summary when their text has been extracted,
**even if the file is not vectorized**. Vectorize still controls only whether the
text enters the search index/embeddings, so a transcript is never indexed unless
the user turns that on.
"""
import re
from typing import Dict, Iterable, Optional, Tuple

from sqlalchemy import Boolean, Column, DateTime, MetaData, String, Table, delete, func, insert, select
from sqlalchemy.orm import Session

TRANSCRIPT_EXTS = {"vtt", "srt"}
# Spreadsheets and data dumps are searchable (Vectorize) but never read by the AI Summary:
# rows of numbers make slow, useless digests. A file the user marks as transcript is still read.
TABULAR_EXTS = {"csv", "tsv", "xlsx", "xls", "json"}

_metadata = MetaData()  # table is created by migration 0005, not by create_all
marks_table = Table(
    "attachment_marks", _metadata,
    Column("attachment_id", String(64), primary_key=True),
    Column("transcript", Boolean, nullable=False),
    Column("source", String(10), nullable=False),
    Column("updated_at", DateTime),
)

_SPEAKER = re.compile(r"^[^\s:][^:\n]{0,40}:\s+\S")          # "Anna Meyer: Let's start"
_TEAMS_STAMP = re.compile(r"^.{1,60}\s\d{1,2}:\d{2}(:\d{2})?$")  # "Anna Meyer 0:07"
MIN_LINES = 8
DIALOGUE_RATIO = 0.6


def _ext(filename: str) -> str:
    return filename.rsplit(".", 1)[-1].lower().strip() if filename and "." in filename else ""


def is_tabular(filename: Optional[str]) -> bool:
    """True for spreadsheet / data files that the AI Summary leaves out."""
    return _ext(filename or "") in TABULAR_EXTS


def looks_like_transcript(filename: Optional[str], text: Optional[str] = None) -> bool:
    """Name- or content-based detection (never inspects images)."""
    name = filename or ""
    if _ext(name) in TRANSCRIPT_EXTS or "transcript" in name.lower():
        return True
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    if len(lines) < MIN_LINES:
        return False
    dialogue = sum(1 for ln in lines if _SPEAKER.match(ln) or _TEAMS_STAMP.match(ln))
    return dialogue / len(lines) >= DIALOGUE_RATIO


def get_marks(db: Session, attachment_ids: Iterable[str]) -> Dict[str, Tuple[bool, str]]:
    """{attachment_id: (is_transcript, source)}. Empty if the table does not exist yet."""
    ids = list(attachment_ids)
    if not ids:
        return {}
    try:
        rows = db.execute(select(marks_table.c.attachment_id, marks_table.c.transcript, marks_table.c.source)
                          .where(marks_table.c.attachment_id.in_(ids))).all()
    except Exception:
        db.rollback()
        return {}
    return {attachment_id: (bool(transcript), source) for attachment_id, transcript, source in rows}


def set_mark(db: Session, attachment_id: str, transcript: Optional[bool], source: str = "user") -> None:
    """Store a mark; ``transcript=None`` removes it (back to auto-detection)."""
    db.execute(delete(marks_table).where(marks_table.c.attachment_id == attachment_id))
    if transcript is not None:
        db.execute(insert(marks_table).values(attachment_id=attachment_id, transcript=transcript, source=source, updated_at=func.now()))
    db.commit()


def auto_mark(db: Session, attachment_id: str, filename: Optional[str], text: Optional[str]) -> None:
    """Record an automatic transcript mark unless the user already decided."""
    if attachment_id in get_marks(db, [attachment_id]):
        return
    if looks_like_transcript(filename, text):
        set_mark(db, attachment_id, True, "auto")


def effective(marks: Dict[str, Tuple[bool, str]], attachment_id: str, filename: Optional[str]) -> Tuple[bool, Optional[str]]:
    """(is_transcript, source) with source ``marked`` | ``detected`` | None.

    A stored mark wins (user marks say *marked*, automatic ones *detected*; an explicit
    "not a transcript" by the user yields False). Without a mark, the file name is checked.
    """
    mark = marks.get(attachment_id)
    if mark is not None:
        is_transcript, source = mark
        if not is_transcript:
            return False, None
        return True, "marked" if source == "user" else "detected"
    if looks_like_transcript(filename):
        return True, "detected"
    return False, None


def ai_context(kind: Optional[str], status: Optional[str], vectorize: bool, is_transcript: bool, enabled: bool = True,
               filename: Optional[str] = None) -> Dict[str, object]:
    """Whether this attachment feeds the AI Summary, and why/why not (shown in the UI)."""
    if kind != "file":
        return {"in_summary": False, "supported": False, "reason": "Images are not read by the AI summary"}
    if is_tabular(filename) and not is_transcript:
        return {"in_summary": False, "supported": False,
                "reason": "Spreadsheets and data files are not read by the AI summary (search still uses them when vectorized)"}
    wants = vectorize or (is_transcript and enabled)
    if not wants:
        return {"in_summary": False, "reason": "Not included — turn on Vectorize" + (" or mark it as a transcript" if enabled else "")}
    if status in ("error", "unsupported"):
        return {"in_summary": False, "reason": "Text could not be read from this file (" + status + ")"}
    if status != "done":
        return {"in_summary": False, "reason": "Text not extracted yet"}
    how = "transcript" if is_transcript else "document"
    extra = " and AI search" if vectorize else ""
    return {"in_summary": True, "reason": f"Included in the AI summary as a {how}{extra}"}
