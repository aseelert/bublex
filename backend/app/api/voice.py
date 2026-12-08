"""
Voice Notes API Endpoints
=========================

Record in the note editor, transcribe on this machine (BL-035). Feature flag ``voice_notes``
(default OFF, Settings -> Admin). The package (``faster-whisper``) and the speech model are optional
and are never downloaded by Bublex; see ``services/voice_transcription.py``.

Endpoints:
    GET  /api/voice/status        - Flag state, installed / model installed / model name, what to do next.
                                    Always answers, also while the feature is off.
    POST /api/voice/transcribe    - Multipart: ``file`` (webm/ogg/wav/mp3/m4a/mp4/aac recording),
                                    ``note_id`` (optional), optional ``language`` (de, en, ...; empty = detect),
                                    ``keep_audio`` (default false: the recording is discarded after transcription).
                                    Stores the text as a ``.txt`` attachment of the note, marked as a transcript
                                    (so the AI summary reads it; not vectorized). Returns the attachment,
                                    the text, language and duration, and the audio attachment when kept.
                                    Without ``note_id`` (a note that is not saved yet) nothing is stored: the
                                    text, language and duration come back with ``attachment: null`` so the
                                    editor can insert the text into the note.

    POST /api/voice/summarize     - JSON ``{"text": "<transcript>", "language": "de|en|null"}``. Writes meeting minutes
                                    (summary, decisions, next steps) from a transcript with the model chosen for the
                                    AI feature ``meeting_summary`` (local Ollama by default). Nothing is stored; the
                                    text comes back as ``{"summary", "model"}``. Same flag as voice notes.

Errors: 403 feature off, 404 note not found, 413 recording too large, 415 not an audio type,
422 empty recording or no speech found, 503 package or model not installed (the message says what to do).

Related Files:
    - app/services/voice_transcription.py: lazy faster-whisper wrapper (replaced by a stub in tests)
    - app/services/transcripts.py: transcript marks
    - app/api/mcp_manage.py: bublex_get_voice_status, bublex_transcribe_audio
    - frontend/src/components/notes/VoiceRecorder.tsx, settings/sections/VoiceNotesSection.tsx
"""
import logging
import os
import tempfile
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from pydantic import BaseModel
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.models.note import Note as NoteModel
from app.models.note_image import NoteImage as NoteImageModel
from app.services import transcripts, voice_transcription
from app.services.voice_transcription import VoiceNotAvailable

router = APIRouter(prefix="/voice")
logger = logging.getLogger(__name__)


class VoiceError(Exception):
    """A user-facing failure with an HTTP status."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def voice_status(db: Session) -> Dict[str, Any]:
    return {"enabled": is_enabled(db, "voice_notes"), **voice_transcription.status()}


def transcribe_to_note(
    db: Session,
    *,
    note_id: Optional[int],
    audio: bytes,
    content_type: Optional[str],
    filename: Optional[str],
    language: Optional[str] = None,
    keep_audio: bool = False,
) -> Dict[str, Any]:
    """Transcribe ``audio`` and attach the transcript (and optionally the recording) to the note.

    Without a ``note_id`` the text is only returned (nothing is stored), for a note that is not saved yet.
    """
    from app.api.images import _file_metadata, _with_ai_fields

    if not is_enabled(db, "voice_notes"):
        raise VoiceError(403, "Voice notes are switched off (Settings → Admin → Features).")
    note = None
    if note_id is not None:
        note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
        if not note:
            raise VoiceError(404, "Note not found")
    ext = voice_transcription.audio_extension(content_type, filename)
    if ext is None:
        raise VoiceError(415, f"Unsupported audio type: {content_type or filename or 'unknown'}")
    if not audio:
        raise VoiceError(422, "The recording is empty.")
    if len(audio) > voice_transcription.max_audio_bytes():
        raise VoiceError(413, f"The recording is larger than {voice_transcription.max_audio_bytes() // (1024 * 1024)} MB.")
    language = (language or "").strip().lower() or None
    if language and not (2 <= len(language) <= 5 and language.replace("-", "").isalpha()):
        raise VoiceError(422, "language must be a code such as 'de' or 'en'.")

    # The recording only lives in a temp file while it is transcribed (or forever as an attachment if kept).
    handle = tempfile.NamedTemporaryFile(prefix="bublex-voice-", suffix=f".{ext}", delete=False)
    try:
        handle.write(audio)
        handle.close()
        try:
            result = voice_transcription.transcribe_file(handle.name, language)
        except VoiceNotAvailable as exc:
            raise VoiceError(503, str(exc))
        except Exception as exc:  # noqa: BLE001 - undecodable audio, model failure
            logger.warning("Voice transcription failed: %s", exc)
            raise VoiceError(422, f"The recording could not be transcribed: {exc}")
    finally:
        try:
            os.unlink(handle.name)
        except OSError:
            pass

    text = (result.text or "").strip()
    if not text:
        raise VoiceError(422, "No speech was recognised in the recording.")

    if note is None:
        return {
            "text": text,
            "language": result.language,
            "duration_seconds": result.duration_seconds,
            "attachment": None,
            "audio_attachment": None,
            "audio_kept": False,
        }

    now = datetime.now(timezone.utc)
    stamp = now.astimezone().strftime("%Y%m%d-%H%M")
    header = f"Voice note transcript ({now.astimezone().strftime('%Y-%m-%d %H:%M')}"
    if result.language:
        header += f", language {result.language}"
    if result.duration_seconds:
        header += f", {int(result.duration_seconds // 60)}:{int(result.duration_seconds % 60):02d} min"
    body = f"{header})\n\n{text}\n"
    transcript = NoteImageModel(
        id=str(uuid.uuid4()), note_id=note.id, filename=f"{uuid.uuid4().hex}.txt", original_filename=f"voice-note-{stamp}.txt",
        mime_type="text/plain", data=body.encode("utf-8"), size_bytes=len(body.encode("utf-8")), kind="file", vectorize=False,
        extracted_text=body, extraction_status="done", created_at=now,
    )
    db.add(transcript)
    audio_row = None
    if keep_audio:
        base_mime = (content_type or "").split(";")[0].strip().lower()
        audio_row = NoteImageModel(
            id=str(uuid.uuid4()), note_id=note.id, filename=f"{uuid.uuid4().hex}.{ext}", original_filename=f"voice-note-{stamp}.{ext}",
            mime_type=base_mime if base_mime in voice_transcription.AUDIO_TYPES else f"audio/{ext}", data=audio,
            size_bytes=len(audio), kind="file", vectorize=False, created_at=now,
        )
        db.add(audio_row)
    db.commit()
    db.refresh(transcript)
    transcripts.set_mark(db, transcript.id, True, "user")  # read by the AI summary without being vectorized

    items = [_file_metadata(transcript)] + ([_file_metadata(audio_row)] if audio_row is not None else [])
    items = _with_ai_fields(db, items)
    return {
        "text": text,
        "language": result.language,
        "duration_seconds": result.duration_seconds,
        "attachment": items[0],
        "audio_attachment": items[1] if audio_row is not None else None,
        "audio_kept": audio_row is not None,
    }


@router.get("/status")
def get_voice_status(db: Session = Depends(get_db)):
    """Is voice notes switched on, is faster-whisper installed, is the model on disk, and what to do next."""
    return voice_status(db)


@router.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    note_id: Optional[int] = Form(None),
    language: Optional[str] = Form(None),
    keep_audio: bool = Form(False),
    db: Session = Depends(get_db),
):
    """Transcribe a recording locally and attach the transcript to the note."""
    data = await file.read(voice_transcription.max_audio_bytes() + 1)
    try:
        return transcribe_to_note(
            db, note_id=note_id, audio=data, content_type=file.content_type, filename=file.filename,
            language=language, keep_audio=keep_audio,
        )
    except VoiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)


MEETING_PROMPT = (
    "Write meeting minutes from the transcript below. Use exactly these markdown sections: "
    "'## Summary' (at most 4 sentences), '## Decisions' (bullets), '## Next steps' (bullets, each as "
    "'- [ ] **Owner**: action (by DD.MM.YYYY)' when an owner or date is named). "
    "{language}Use only what the transcript says, no invention; leave a section out when the transcript has nothing for it. "
    "The transcript may contain recognition errors.\n\nTranscript:\n{text}\n"
)
MAX_SUMMARY_CHARS = 60000


class MeetingSummaryRequest(BaseModel):
    text: str
    language: Optional[str] = None


def summarize_meeting(db: Session, text: str, language: Optional[str] = None, generate=None) -> Dict[str, Any]:
    """Meeting minutes from a transcript, written by the model chosen for the feature ``meeting_summary``."""
    from app.services import text_generation

    if not is_enabled(db, "voice_notes"):
        raise VoiceError(403, "Voice notes are switched off (Settings → Admin → Features).")
    text = (text or "").strip()
    if not text:
        raise VoiceError(422, "There is no transcript to summarize.")
    language = (language or "").strip().lower() or None
    names = {"de": "German", "en": "English"}
    lang_line = f"Write the minutes in {names[language]}. " if language in names else "Write the minutes in the language of the transcript. "
    prompt = MEETING_PROMPT.format(language=lang_line, text=text[:MAX_SUMMARY_CHARS])
    try:
        out = (generate or (lambda p: text_generation.complete(p, feature="meeting_summary")))(prompt)
    except text_generation.TextGenerationError as exc:
        raise VoiceError(502, str(exc))
    except Exception as exc:  # noqa: BLE001 - Ollama not reachable
        logger.warning("Meeting summary failed: %s", exc)
        raise VoiceError(502, f"The meeting minutes could not be written: {exc}")
    out = (out or "").strip()
    if not out:
        raise VoiceError(502, "The model returned an empty answer.")
    return {"summary": out, "model": text_generation.model_used("meeting_summary")}


@router.post("/summarize")
def summarize(body: MeetingSummaryRequest, db: Session = Depends(get_db)):
    """Write meeting minutes from a transcript with the local model."""
    try:
        return summarize_meeting(db, body.text, body.language)
    except VoiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)
