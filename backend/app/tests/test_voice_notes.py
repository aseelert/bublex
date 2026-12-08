"""Voice notes (BL-035) with a STUBBED transcriber.

Real transcription (faster-whisper + a speech model) is not exercised here; these tests cover the flag,
the optional-dependency states, validation, attachments, transcript marks, REST and MCP.
"""
import base64
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_voice_notes.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import voice_transcription  # noqa: E402
from app.services.voice_transcription import TranscriptionResult, VoiceNotAvailable  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)
AUDIO = b"RIFF....WEBM-ish fake audio bytes" * 10


@pytest.fixture(autouse=True)
def flag_and_stub(monkeypatch):
    """Voice notes on, a stub transcriber that records what it was called with."""
    calls = []

    def stub(path, language=None):
        calls.append({"path": path, "language": language, "existed": os.path.exists(path), "size": os.path.getsize(path)})
        return TranscriptionResult(text="Termin mit Frau Muster am Freitag um zehn.", language=language or "de", duration_seconds=75.0)

    monkeypatch.setattr(voice_transcription, "transcribe_file", stub)
    client.put("/api/admin/features/voice_notes", json={"enabled": True})
    yield calls
    client.put("/api/admin/features/voice_notes", json={"enabled": False})


@pytest.fixture(scope="module")
def note_id():
    account = client.post("/api/accounts", json={"name": "Voice Account"}).json()
    note = client.post(f"/api/accounts/{account['id']}/notes", json={"title": "Voice note target", "content": "x"}).json()
    return note["id"]


def _transcribe(note_id, data=AUDIO, name="rec.webm", mime="audio/webm;codecs=opus", **fields):
    form = {"note_id": str(note_id), **{k: str(v) for k, v in fields.items()}}
    return client.post("/api/voice/transcribe", files={"file": (name, data, mime)}, data=form)


def test_the_package_is_imported_lazily():
    assert "faster_whisper" not in sys.modules or voice_transcription.is_installed()
    assert voice_transcription.model_name()  # default "small" unless overridden


def test_status_reports_not_installed_with_instructions(monkeypatch):
    monkeypatch.setattr(voice_transcription, "is_installed", lambda: False)
    body = client.get("/api/voice/status").json()
    assert body["enabled"] is True and body["installed"] is False and body["ready"] is False
    assert body["model"] == voice_transcription.model_name()
    assert "requirements.txt" in body["message"] and "bublex.sh setup" in body["install_command"]


def test_status_reports_missing_model_without_downloading(monkeypatch):
    monkeypatch.setattr(voice_transcription, "is_installed", lambda: True)
    monkeypatch.setattr(voice_transcription, "_model_on_disk", lambda: False)
    body = client.get("/api/voice/status").json()
    assert body["installed"] is True and body["model_installed"] is False and body["ready"] is False
    assert "never downloads" in body["message"] and "download_model" in body["download_command"]


def test_status_ready_when_package_and_model_exist(monkeypatch):
    monkeypatch.setattr(voice_transcription, "is_installed", lambda: True)
    monkeypatch.setattr(voice_transcription, "_model_on_disk", lambda: True)
    assert client.get("/api/voice/status").json()["ready"] is True


def test_feature_off_blocks_transcription_but_not_status(note_id, flag_and_stub):
    client.put("/api/admin/features/voice_notes", json={"enabled": False})
    assert client.get("/api/voice/status").json()["enabled"] is False
    assert _transcribe(note_id).status_code == 403
    assert flag_and_stub == []


def test_transcript_becomes_a_marked_attachment_and_the_audio_is_discarded(note_id, flag_and_stub):
    response = _transcribe(note_id, language="de")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["text"].startswith("Termin mit Frau Muster") and body["language"] == "de" and body["duration_seconds"] == 75.0
    assert body["audio_kept"] is False and body["audio_attachment"] is None

    attachment = body["attachment"]
    assert attachment["kind"] == "file" and attachment["mime_type"] == "text/plain"
    assert attachment["original_filename"].startswith("voice-note-") and attachment["original_filename"].endswith(".txt")
    assert attachment["is_transcript"] is True and attachment["transcript_source"] == "marked"
    assert attachment["vectorize"] is False
    assert attachment["ai_context"]["in_summary"] is True  # read by the AI summary without vectorizing

    call = flag_and_stub[-1]
    assert call["existed"] and call["size"] == len(AUDIO) and call["language"] == "de"
    assert not os.path.exists(call["path"])  # the temporary recording is gone

    files = client.get(f"/api/images/note/{note_id}").json()
    assert [f["original_filename"] for f in files if f["original_filename"].startswith("voice-note-")] == [attachment["original_filename"]]
    assert "Termin mit Frau Muster" in client.get(f"/api/images/{attachment['id']}/text").json()["text"]


def test_keep_audio_stores_the_recording_as_a_second_attachment(note_id):
    body = _transcribe(note_id, name="memo.m4a", mime="audio/mp4", keep_audio="true").json()
    assert body["audio_kept"] is True
    audio = body["audio_attachment"]
    assert audio["mime_type"] == "audio/mp4" and audio["original_filename"].endswith(".m4a") and audio["size_bytes"] == len(AUDIO)
    assert audio["is_transcript"] is False
    assert client.get(audio["url"]).content == AUDIO


def test_validation_errors(note_id, monkeypatch):
    assert _transcribe(999999).status_code == 404
    assert _transcribe(note_id, name="evil.exe", mime="application/octet-stream").status_code == 415
    assert _transcribe(note_id, data=b"").status_code == 422
    assert _transcribe(note_id, language="not a language!").status_code == 422
    monkeypatch.setattr(voice_transcription, "max_audio_bytes", lambda: 10)
    assert _transcribe(note_id).status_code == 413


def test_a_file_extension_is_enough_when_the_browser_sends_no_type(note_id):
    assert _transcribe(note_id, name="rec.ogg", mime="application/octet-stream").status_code == 200


def test_not_installed_degrades_to_a_helpful_503(note_id, monkeypatch):
    def missing(path, language=None):
        raise VoiceNotAvailable("Install the voice package: ./scripts/bublex.sh setup (or cd backend && ./venv/bin/pip install -r requirements.txt)")

    monkeypatch.setattr(voice_transcription, "transcribe_file", missing)
    response = _transcribe(note_id)
    assert response.status_code == 503 and "requirements.txt" in response.json()["detail"]


def test_silence_and_decoder_failures_are_reported_and_store_nothing(note_id, monkeypatch):
    before = len(client.get(f"/api/images/note/{note_id}").json())
    monkeypatch.setattr(voice_transcription, "transcribe_file", lambda path, language=None: TranscriptionResult("  ", None, 3.0))
    assert _transcribe(note_id).status_code == 422
    def broken(path, language=None):
        raise RuntimeError("could not decode")
    monkeypatch.setattr(voice_transcription, "transcribe_file", broken)
    response = _transcribe(note_id)
    assert response.status_code == 422 and "could not decode" in response.json()["detail"]
    assert len(client.get(f"/api/images/note/{note_id}").json()) == before


def test_the_real_transcriber_reports_the_missing_package(monkeypatch):
    monkeypatch.undo()
    if voice_transcription.is_installed():
        pytest.skip("faster-whisper is installed here")
    with pytest.raises(VoiceNotAvailable) as error:
        voice_transcription.transcribe_file("/nonexistent.webm")
    assert "requirements.txt" in str(error.value)


def _call(name, arguments=None):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    payload = response.json()
    return payload


def test_mcp_status_and_transcribe_tools(note_id):
    status = _call("bublex_get_voice_status")["result"]["structuredContent"]
    assert status["enabled"] is True and "installed" in status
    done = _call("bublex_transcribe_audio", {"note_id": note_id, "audio_base64": base64.b64encode(AUDIO).decode(), "filename": "x.wav"})
    assert done["result"]["structuredContent"]["attachment"]["is_transcript"] is True
    missing = _call("bublex_transcribe_audio", {"note_id": note_id})
    assert missing["result"]["isError"] is True
    bad_type = _call("bublex_transcribe_audio", {"note_id": note_id, "audio_base64": "AAAA", "filename": "x.exe"})
    assert "Unsupported audio type" in bad_type["result"]["content"][0]["text"]
    kinds = {t["name"]: t["kind"] for t in client.get("/api/mcp/status").json()["tools"]}
    assert kinds["bublex_transcribe_audio"] == "write" and kinds["bublex_get_voice_status"] == "read"


def test_without_a_note_the_text_is_returned_and_nothing_is_stored(flag_and_stub):
    response = client.post("/api/voice/transcribe", files={"file": ("rec.webm", AUDIO, "audio/webm")}, data={"language": "de"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["text"].startswith("Termin mit Frau Muster") and body["attachment"] is None
    assert body["audio_kept"] is False and body["audio_attachment"] is None
    assert not os.path.exists(flag_and_stub[-1]["path"])
    assert client.post("/api/voice/transcribe", files={"file": ("rec.webm", AUDIO, "audio/webm")}, data={"note_id": "999999"}).status_code == 404


def test_meeting_minutes_from_a_transcript(monkeypatch):
    from app.services import text_generation

    prompts = []
    monkeypatch.setattr(text_generation, "complete", lambda p, **kw: prompts.append((p, kw)) or "## Summary\nAlles klar.")
    body = client.post("/api/voice/summarize", json={"text": "Wir beschliessen den Termin.", "language": "de"})
    assert body.status_code == 200, body.text
    assert body.json()["summary"].startswith("## Summary")
    prompt, kw = prompts[0]
    assert kw["feature"] == "meeting_summary" and "German" in prompt and "Wir beschliessen" in prompt
    assert text_generation.FEATURES["meeting_summary"]["label"] == "Meeting minutes"
    assert client.post("/api/voice/summarize", json={"text": "  "}).status_code == 422


def test_meeting_minutes_errors_and_flag(monkeypatch):
    from app.services import text_generation

    def boom(*a, **k):
        raise text_generation.TextGenerationError("provider down")

    monkeypatch.setattr(text_generation, "complete", boom)
    assert client.post("/api/voice/summarize", json={"text": "x"}).status_code == 502
    client.put("/api/admin/features/voice_notes", json={"enabled": False})
    assert client.post("/api/voice/summarize", json={"text": "x"}).status_code == 403


def test_mcp_summarize_meeting_tool(monkeypatch):
    from app.services import text_generation

    monkeypatch.setattr(text_generation, "complete", lambda p, **kw: "## Summary\nOK")
    done = _call("bublex_summarize_meeting", {"text": "Hello team", "language": "en"})
    assert done["result"]["structuredContent"]["summary"].startswith("## Summary")
    bad = _call("bublex_summarize_meeting", {})
    assert "error" in bad or bad["result"].get("isError") is True  # a failing tool is a result with isError (mcp_common)
