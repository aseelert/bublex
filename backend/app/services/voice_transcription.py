"""
Local voice transcription (optional, BL-035)
============================================

Transcribes a recorded audio file on this machine with `faster-whisper`. Nothing is sent to an
outside service and **nothing is downloaded by Bublex**:

* the package is listed in ``backend/requirements.txt`` but imported lazily, so a backend started without it (an
  environment not yet updated with ``./scripts/bublex.sh setup``) still runs; then
  ``status()`` reports ``installed: false`` and transcription raises ``VoiceNotAvailable`` with
  install instructions;
* the speech model is loaded with ``local_files_only=True``. A model that is not on disk is
  reported as *not installed* together with the one-time command the user can run to fetch it.

Configuration (environment, all optional)
    VOICE_WHISPER_MODEL     model size or local folder (default ``small``; ``tiny``/``base`` are faster)
    VOICE_MODEL_DIR         folder holding downloaded models (default: the faster-whisper cache)
    VOICE_WHISPER_DEVICE    ``cpu`` (default), ``cuda`` or ``auto``
    VOICE_WHISPER_COMPUTE   compute type, default ``int8`` (good on CPU/Apple Silicon)
    VOICE_MAX_AUDIO_MB      largest accepted recording (default 50)

Tests replace ``transcribe_file`` with a stub; real transcription needs the package and a model.
"""
from __future__ import annotations

import importlib.util
import logging
import os
import threading
from dataclasses import dataclass
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

# Approximate download sizes, shown to the user before they fetch a model.
MODEL_SIZES_MB = {"tiny": 75, "base": 145, "small": 480, "medium": 1500, "large-v3": 3000}

# Accepted recordings: base MIME type (without ;codecs=...) -> file extension.
AUDIO_TYPES = {
    "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg", "audio/opus": "ogg", "audio/wav": "wav",
    "audio/x-wav": "wav", "audio/wave": "wav", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a",
    "audio/x-m4a": "m4a", "audio/m4a": "m4a", "audio/aac": "aac", "video/mp4": "mp4",
}
AUDIO_EXTENSIONS = set(AUDIO_TYPES.values())


class VoiceNotAvailable(RuntimeError):
    """Package or model missing; the message tells the user what to do."""


@dataclass
class TranscriptionResult:
    text: str
    language: Optional[str]
    duration_seconds: Optional[float]


def model_name() -> str:
    return os.getenv("VOICE_WHISPER_MODEL", "").strip() or "small"


def max_audio_bytes() -> int:
    try:
        return max(1, int(os.getenv("VOICE_MAX_AUDIO_MB", ""))) * 1024 * 1024
    except ValueError:
        return 50 * 1024 * 1024


def audio_extension(content_type: Optional[str], filename: Optional[str]) -> Optional[str]:
    """File extension for an accepted recording, else None."""
    base = (content_type or "").split(";")[0].strip().lower()
    if base in AUDIO_TYPES:
        return AUDIO_TYPES[base]
    ext = filename.rsplit(".", 1)[-1].lower() if filename and "." in filename else ""
    return ext if ext in AUDIO_EXTENSIONS else None


def _model_dir() -> Optional[str]:
    return os.getenv("VOICE_MODEL_DIR", "").strip() or None


def is_installed() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


def _model_on_disk() -> bool:
    name = model_name()
    if os.path.isdir(name):
        return True
    try:
        from faster_whisper.utils import download_model

        download_model(name, local_files_only=True, cache_dir=_model_dir())
        return True
    except Exception:  # noqa: BLE001 - any failure means "not available locally"
        return False


def _install_hint() -> str:
    return "Install the voice package: ./scripts/bublex.sh setup (or cd backend && ./venv/bin/pip install -r requirements.txt), then restart the backend."


def download_command() -> str:
    extra = f", cache_dir='{_model_dir()}'" if _model_dir() else ""
    return f"cd backend && ./venv/bin/python -c \"from faster_whisper import download_model; download_model('{model_name()}'{extra})\""


def _model_hint() -> str:
    name = model_name()
    size = MODEL_SIZES_MB.get(name)
    return (
        f"The speech model '{name}'{f' (about {size} MB)' if size else ''} is not on this computer. "
        f"Bublex never downloads it by itself. Fetch it once with: {download_command()}"
    )


def status() -> Dict[str, Any]:
    """Installed / model state for Settings and the MCP status tool. Cheap: no model is loaded."""
    installed = is_installed()
    model_ready = installed and _model_on_disk()
    version = None
    if installed:
        try:
            from importlib.metadata import version as pkg_version

            version = pkg_version("faster-whisper")
        except Exception:  # noqa: BLE001
            version = None
    if not installed:
        message = _install_hint()
    elif not model_ready:
        message = _model_hint()
    else:
        message = "Ready: transcription runs locally."
    return {
        "installed": installed,
        "package_version": version,
        "model": model_name(),
        "model_installed": bool(model_ready),
        "ready": bool(installed and model_ready),
        "device": os.getenv("VOICE_WHISPER_DEVICE", "").strip() or "cpu",
        "max_audio_mb": max_audio_bytes() // (1024 * 1024),
        "message": message,
        "install_command": "./scripts/bublex.sh setup",
        "download_command": download_command(),
    }


_model = None
_model_lock = threading.Lock()


def _load_model():
    global _model
    with _model_lock:
        if _model is None:
            if not is_installed():
                raise VoiceNotAvailable(_install_hint())
            if not _model_on_disk():
                raise VoiceNotAvailable(_model_hint())
            from faster_whisper import WhisperModel

            _model = WhisperModel(
                model_name(),
                device=os.getenv("VOICE_WHISPER_DEVICE", "").strip() or "cpu",
                compute_type=os.getenv("VOICE_WHISPER_COMPUTE", "").strip() or "int8",
                download_root=_model_dir(),
                local_files_only=True,  # never fetch anything
            )
        return _model


def transcribe_file(path: str, language: Optional[str] = None) -> TranscriptionResult:
    """Transcribe an audio file. ``language`` is a code like ``de``/``en``; None detects it."""
    model = _load_model()
    segments, info = model.transcribe(path, language=language or None, vad_filter=True)
    text = " ".join(segment.text.strip() for segment in segments).strip()
    return TranscriptionResult(text=text, language=getattr(info, "language", None), duration_seconds=getattr(info, "duration", None))
