import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "transcript_attachments.db")
for _f in (_DB_PATH, _DB_PATH + "-journal"):
    if os.path.exists(_f):
        os.remove(_f)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.images as images_api  # noqa: E402
import app.api.notes as notes_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.ollama_service import OllamaService  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *a, **k: None
images_api._regenerate_note_embedding = lambda *a, **k: None
client = TestClient(app)

VTT = (
    "WEBVTT\n\n"
    "00:00:01.000 --> 00:00:04.000\n<v Anna Meyer>Welcome everyone, TRANSCRIPT-MARKER kickoff.</v>\n\n"
    "00:00:05.000 --> 00:00:08.000\n<v Ben Koch>We agreed to ship the pilot in Q4.</v>\n"
)
DIALOGUE_TXT = "\n".join(f"Anna Meyer: point number {i} about the rollout" if i % 2 else f"Ben Koch: reply {i} with details" for i in range(12))


@pytest.fixture(autouse=True)
def ai_calls(monkeypatch):
    class Calls(list):
        fake = None

    calls = Calls()

    def fake_chat(self, message, context=None, model=None, query_classification=None):
        calls.append(message)
        if getattr(fake_chat, "fail_on", None) and fake_chat.fail_on in message:
            raise RuntimeError("model unavailable")
        return "DIGEST"

    fake_chat.fail_on = None
    monkeypatch.setattr(OllamaService, "chat", fake_chat)
    monkeypatch.setattr(OllamaService, "__init__", lambda self, *a, **k: setattr(self, "model", "fake") or None)
    calls.fake = fake_chat
    return calls


def _note():
    account = client.post("/api/accounts", json={"name": "Acme"}).json()
    note = client.post(f"/api/accounts/{account['id']}/notes", json={"title": "Kickoff", "content": "Notes", "tags": []}).json()
    return account, note


def _upload(note_id, name, content, mime="text/plain", vectorize=False):
    r = client.post(
        "/api/images/upload-file",
        files={"file": (name, content.encode() if isinstance(content, str) else content, mime)},
        data={"note_id": str(note_id), "vectorize": str(vectorize).lower()},
    )
    assert r.status_code == 200, r.text
    return r.json()


def _summarize(account, note):
    r = client.post("/api/ai/summarize-note", json={"note_id": note["id"], "account_id": account["id"]})
    assert r.status_code == 200, r.text
    return r.json()


def test_vtt_is_detected_extracted_and_in_the_summary_without_vectorize():
    account, note = _note()
    f = _upload(note["id"], "meeting.vtt", VTT, "text/vtt")
    assert f["is_transcript"] is True and f["transcript_source"] == "detected"
    assert f["vectorize"] is False and f["extraction_status"] == "done"
    assert f["ai_context"]["in_summary"] is True

    listed = client.get(f"/api/images/note/{note['id']}").json()[0]
    assert listed["is_transcript"] is True and listed["ai_context"]["in_summary"] is True


def test_summary_reads_the_transcript_and_reports_what_it_used(ai_calls):
    account, note = _note()
    _upload(note["id"], "meeting.vtt", VTT, "text/vtt")
    _upload(note["id"], "notes.txt", "just some plain text, not a dialogue", "text/plain")  # not vectorized, not a transcript

    result = _summarize(account, note)

    assert any("TRANSCRIPT-MARKER" in call for call in ai_calls)  # the transcript text reached the model
    assert not any("plain text, not a dialogue" in call for call in ai_calls)
    used = {a["name"]: a for a in result["context_attachments"]}
    assert used["meeting.vtt"]["status"] == "included" and used["meeting.vtt"]["is_transcript"] is True
    assert "notes.txt" not in used
    assert "meeting.vtt" in result["summary"]


def test_marking_and_unmarking_transcripts():
    account, note = _note()
    f = _upload(note["id"], "export.txt", "Some pasted conversation without a clear structure.")
    assert f["is_transcript"] is False and "Vectorize" in f["ai_context"]["reason"]

    marked = client.put(f"/api/images/{f['id']}/transcript", json={"transcript": True}).json()
    assert marked["is_transcript"] is True and marked["transcript_source"] == "marked"
    assert marked["extraction_status"] == "done" and marked["ai_context"]["in_summary"] is True
    assert marked["vectorize"] is False  # marking never adds it to the search index

    unmarked = client.put(f"/api/images/{f['id']}/transcript", json={"transcript": False}).json()
    assert unmarked["is_transcript"] is False and unmarked["ai_context"]["in_summary"] is False

    reset = client.put(f"/api/images/{f['id']}/transcript", json={"transcript": None}).json()
    assert reset["is_transcript"] is False  # auto-detection: plain prose is not a transcript


def test_user_can_override_detection_for_a_vtt():
    account, note = _note()
    f = _upload(note["id"], "subtitles.vtt", VTT, "text/vtt")
    off = client.put(f"/api/images/{f['id']}/transcript", json={"transcript": False}).json()
    assert off["is_transcript"] is False and off["ai_context"]["in_summary"] is False
    back = client.put(f"/api/images/{f['id']}/transcript", json={"transcript": None}).json()
    assert back["is_transcript"] is True and back["transcript_source"] == "detected"


def test_dialogue_shaped_text_is_detected_once_its_text_is_extracted():
    account, note = _note()
    f = _upload(note["id"], "teams-export.txt", DIALOGUE_TXT)
    assert f["is_transcript"] is False  # nothing extracted yet, name gives no hint
    toggled = client.put(f"/api/images/{f['id']}/vectorize", json={"vectorize": True}).json()
    assert toggled["is_transcript"] is True and toggled["transcript_source"] == "detected"


def test_images_cannot_be_transcripts_and_unknown_ids_404():
    assert client.put("/api/images/nope/transcript", json={"transcript": True}).status_code == 404


def test_very_long_transcripts_are_flagged_as_truncated(ai_calls):
    account, note = _note()
    long_vtt = "WEBVTT\n\n" + "".join(f"00:00:01.000 --> 00:00:02.000\n<v Anna>line {i} " + "x" * 80 + "</v>\n\n" for i in range(1500))
    _upload(note["id"], "long.vtt", long_vtt, "text/vtt")
    result = _summarize(account, note)
    entry = result["context_attachments"][0]
    assert entry["status"] == "truncated" and "start" in entry["detail"]
    assert "characters were summarised" in result["summary"]


def test_a_failing_document_does_not_sink_the_summary(ai_calls):
    account, note = _note()
    _upload(note["id"], "meeting.vtt", VTT, "text/vtt")
    ai_calls.fake.fail_on = "TRANSCRIPT-MARKER"
    result = _summarize(account, note)
    assert result["summary"]
    assert result["context_attachments"][0]["status"] == "failed"


def test_feature_flag_off_restores_the_old_vectorize_only_behaviour(ai_calls):
    account, note = _note()
    f = _upload(note["id"], "meeting.vtt", VTT, "text/vtt")
    client.put("/api/admin/features/transcript_context", json={"enabled": False})
    try:
        assert client.put(f"/api/images/{f['id']}/transcript", json={"transcript": True}).status_code == 403
        listed = client.get(f"/api/images/note/{note['id']}").json()[0]
        assert listed["is_transcript"] is False and listed["ai_context"]["in_summary"] is False
        result = _summarize(account, note)
        assert result["context_attachments"] == []
    finally:
        client.put("/api/admin/features/transcript_context", json={"enabled": True})


def test_spreadsheets_and_data_files_are_left_out_of_the_summary(ai_calls):
    account, note = _note()
    csv = _upload(note["id"], "pipeline.csv", "region,amount\nEMEA,CSV-MARKER\n", "text/csv", vectorize=True)
    js = _upload(note["id"], "dump.json", '{"k": "JSON-MARKER"}', "application/json", vectorize=True)
    doc = _upload(note["id"], "brief.md", "# Brief\nMD-MARKER plain text document", "text/markdown", vectorize=True)

    assert csv["vectorize"] is True and csv["ai_context"]["in_summary"] is False and csv["ai_context"]["supported"] is False
    assert "not read by the AI summary" in csv["ai_context"]["reason"] and js["ai_context"]["in_summary"] is False
    assert doc["ai_context"]["in_summary"] is True

    result = _summarize(account, note)
    joined = "\n".join(ai_calls)
    assert "MD-MARKER" in joined and "CSV-MARKER" not in joined and "JSON-MARKER" not in joined
    assert [a["name"] for a in result["context_attachments"]] == ["brief.md"]


def test_a_csv_the_user_marks_as_transcript_is_still_read(ai_calls):
    account, note = _note()
    f = _upload(note["id"], "chat.csv", "who,said\nAnna,CSV-TRANSCRIPT-MARKER\n", "text/csv")
    client.put(f"/api/images/{f['id']}/transcript", json={"transcript": True})
    _summarize(account, note)
    assert any("CSV-TRANSCRIPT-MARKER" in call for call in ai_calls)


def test_ordinary_documents_are_read_from_the_start_only(ai_calls):
    from app.api.ai import DOC_SUMMARY_MAX_WINDOWS, DOC_SUMMARY_WINDOW

    account, note = _note()
    _upload(note["id"], "long.txt", "word " * (DOC_SUMMARY_WINDOW * (DOC_SUMMARY_MAX_WINDOWS + 4) // 5), "text/plain", vectorize=True)
    result = _summarize(account, note)
    assert result["context_attachments"][0]["status"] == "truncated"
    assert len(ai_calls) == DOC_SUMMARY_MAX_WINDOWS + 1 + 1  # windows + merge + the note itself


def test_stopping_the_summary_skips_the_remaining_model_calls(ai_calls, monkeypatch):
    import app.api.ai as ai_api

    account, note = _note()
    _upload(note["id"], "brief.md", "# Brief\nplain text document", "text/markdown", vectorize=True)
    monkeypatch.setattr(ai_api, "_client_gone", lambda http_request: True)  # the browser aborted the request
    r = client.post("/api/ai/summarize-note", json={"note_id": note["id"], "account_id": account["id"]})
    assert r.status_code == 499
    assert ai_calls == []  # no model call was started


def test_summary_cancel_check_happens_between_calls(ai_calls):
    from app.api.ai import SummaryCancelled, _summarize_document

    seen = {"n": 0}

    def stop_after_first():
        seen["n"] += 1
        return seen["n"] > 1

    long_text = "word " * 5000  # several windows
    with pytest.raises(SummaryCancelled):
        _summarize_document(long_text, "doc.txt", OllamaService(), "{lang_instruction} {filename} {content}", should_stop=stop_after_first)
    assert len(ai_calls) == 1  # first window ran, then it stopped


def test_images_are_marked_as_never_read_by_the_summary():
    from app.services import transcripts

    ctx = transcripts.ai_context("image", "done", True, False)
    assert ctx["in_summary"] is False and ctx["supported"] is False
