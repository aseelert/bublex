"""BL-003: uploads are size-capped and verified, and files are served so that nothing runs on the API origin."""
import base64
import os
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from io import BytesIO

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_upload_serving.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

import app.api.images as images_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
from app.services import file_safety  # noqa: E402

init_db()
images_api._regenerate_note_embedding = lambda *a, **k: None
client = TestClient(app)

HTML = b"<html><body><script>fetch('/api/accounts').then(r => r.text()).then(t => document.title = t)</script></body></html>"


def _png() -> bytes:
    buf = BytesIO()
    Image.new("RGB", (3, 3), "blue").save(buf, format="PNG")
    return buf.getvalue()


def _jpeg() -> bytes:
    buf = BytesIO()
    Image.new("RGB", (3, 3), "blue").save(buf, format="JPEG")
    return buf.getvalue()


PDF = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"


def _upload(name, data, content_type="application/octet-stream"):
    return client.post("/api/images/upload-file", files={"file": (name, data, content_type)})


def _stored(mime, data, original="file.bin"):
    """A row as an older version (or the e-mail import) could have stored it."""
    db = SessionLocal()
    try:
        row = NoteImage(id=str(uuid.uuid4()), note_id=None, filename=f"{uuid.uuid4().hex}.bin", original_filename=original,
                        mime_type=mime, data=data, size_bytes=len(data), kind="file", created_at=datetime.now(timezone.utc))
        db.add(row)
        db.commit()
        return row.id
    finally:
        db.close()


def _is_attachment(resp):
    assert resp.headers["content-disposition"].startswith("attachment;"), resp.headers
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in resp.headers["content-security-policy"]
    assert not resp.headers["content-type"].startswith(("text/html", "image/svg", "application/xhtml"))


# ----------------------------------------------------------------- active content is never rendered

def test_uploaded_html_is_stored_but_served_as_attachment():
    r = _upload("page.html", HTML, "text/html")
    assert r.status_code == 200, r.text
    file_id = r.json()["id"]
    assert r.json()["mime_type"] == "text/html"
    for url in (f"/api/images/{file_id}", f"/api/images/{file_id}/download"):
        got = client.get(url)
        assert got.status_code == 200 and got.content == HTML
        _is_attachment(got)
    assert client.get(f"/api/images/{file_id}/text").json()["text"] is not None
    assert client.get(f"/api/images/{_upload('old.htm', HTML, 'text/html').json()['id']}").headers["content-disposition"].startswith("attachment")


@pytest.mark.parametrize("mime,data", [
    ("text/html", HTML),
    ("application/xhtml+xml", HTML),
    ("image/svg+xml", b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
    ("application/xml", b"<?xml version='1.0'?><a/>"),
    ("text/xml", b"<a/>"),
    ("application/javascript", b"alert(1)"),
    ("text/javascript", b"alert(1)"),
    ("application/x-unknown", b"\x00\x01"),
    ("image/png", HTML),                       # html stored under an image type
    ("application/pdf", HTML),                 # html stored under the pdf type
    ("text/plain", b"\x00\x01\x02binary"),     # not text at all
    ("", HTML),
])
def test_stored_rows_with_active_or_mismatched_content_are_attachments(mime, data):
    file_id = _stored(mime, data, "report.png")
    got = client.get(f"/api/images/{file_id}")
    assert got.status_code == 200 and got.content == data
    _is_attachment(got)


def test_html_renamed_png_is_refused_on_both_upload_paths():
    assert _upload("evil.png", HTML, "image/png").status_code == 415
    assert _upload("evil.jpg", HTML, "image/jpeg").status_code == 415
    r = client.post("/api/images/upload", content="data:image/png;base64," + base64.b64encode(HTML).decode(),
                    headers={"Content-Type": "text/plain"})
    assert r.status_code == 400, r.text
    r = client.post("/api/images/upload", content="data:image/svg+xml;base64," + base64.b64encode(b"<svg/>").decode(),
                    headers={"Content-Type": "text/plain"})
    assert r.status_code == 400


def test_png_content_named_html_is_shown_as_the_image_it_is():
    r = _upload("sneaky.html", _png(), "text/html")
    assert r.status_code == 200
    got = client.get(f"/api/images/{r.json()['id']}")
    assert got.headers["content-type"] == "image/png" and got.headers["x-content-type-options"] == "nosniff"


# ----------------------------------------------------------------- normal files keep working

def test_png_via_file_upload_is_inline():
    r = _upload("logo.png", _png(), "image/png")
    assert r.status_code == 200 and r.json()["kind"] == "image" and r.json()["mime_type"] == "image/png"
    got = client.get(f"/api/images/{r.json()['id']}")
    assert got.headers["content-type"] == "image/png"
    assert got.headers["content-disposition"].startswith("inline;")
    assert got.headers["x-content-type-options"] == "nosniff"
    assert got.content == _png()


def test_base64_upload_uses_the_detected_type():
    r = client.post("/api/images/upload", content="data:image/jpg;base64," + base64.b64encode(_png()).decode(),
                    headers={"Content-Type": "text/plain"})
    assert r.status_code == 200, r.text
    assert r.json()["mime_type"] == "image/png"
    got = client.get(r.json()["url"])
    assert got.headers["content-type"] == "image/png" and got.headers["content-disposition"].startswith("inline;")
    r = client.post("/api/images/upload", content="data:image/jpeg;base64," + base64.b64encode(_jpeg()).decode(),
                    headers={"Content-Type": "text/plain"})
    assert r.json()["mime_type"] == "image/jpeg"
    assert client.post("/api/images/upload", content="data:image/png;base64,@@@", headers={"Content-Type": "text/plain"}).status_code == 400


def test_legacy_image_with_nonstandard_mime_is_shown_with_the_detected_type():
    file_id = _stored("image/jpg", _jpeg(), "photo.jpg")
    got = client.get(f"/api/images/{file_id}")
    assert got.headers["content-type"] == "image/jpeg" and got.headers["content-disposition"].startswith("inline;")


def test_pdf_is_inline_and_plain_text_is_inline_sandboxed():
    pdf = _upload("deck.pdf", PDF, "application/pdf").json()["id"]
    got = client.get(f"/api/images/{pdf}")
    assert got.headers["content-type"] == "application/pdf" and got.headers["content-disposition"].startswith("inline;")
    assert got.headers["x-content-type-options"] == "nosniff"
    txt = _upload("notes.txt", "Grüße <b>not html</b>".encode(), "text/plain").json()["id"]
    got = client.get(f"/api/images/{txt}")
    assert got.headers["content-type"].startswith("text/plain") and got.headers["content-disposition"].startswith("inline;")
    assert "sandbox" in got.headers["content-security-policy"] and got.headers["x-content-type-options"] == "nosniff"
    assert client.get(f"/api/images/{txt}/text").json()["text"].startswith("Grüße")


def test_office_documents_and_transcripts_download_with_their_type():
    docx_mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    file_id = _upload("minutes.docx", b"PK\x03\x04 not really", docx_mime).json()["id"]
    got = client.get(f"/api/images/{file_id}")
    assert got.headers["content-disposition"].startswith("attachment;") and got.headers["content-type"] == docx_mime
    dl = client.get(f"/api/images/{file_id}/download")
    assert dl.headers["content-disposition"].startswith("attachment;") and dl.headers["x-content-type-options"] == "nosniff"
    vtt = _upload("call.vtt", b"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAnna: hi\n", "text/vtt").json()["id"]
    assert client.get(f"/api/images/{vtt}/text").json()["text"]


# ----------------------------------------------------------------- headers

def test_filename_cannot_inject_headers():
    file_id = _stored("application/pdf", PDF, 'a"b\r\nX-Injected: 1\r\nSet-Cookie: x=1;.pdf')
    for url in (f"/api/images/{file_id}", f"/api/images/{file_id}/download"):
        got = client.get(url)
        assert got.status_code == 200
        assert "x-injected" not in got.headers and "set-cookie" not in got.headers
        disposition = got.headers["content-disposition"]
        assert "\r" not in disposition and "\n" not in disposition
        assert disposition.count('"') == 2


def test_content_disposition_rfc6266():
    assert file_safety.content_disposition("attachment", "report.pdf") == 'attachment; filename="report.pdf"'
    value = file_safety.content_disposition("attachment", "Bericht Übersicht 100%.pdf")
    assert value == "attachment; filename=\"Bericht _bersicht 100_.pdf\"; filename*=UTF-8''Bericht%20%C3%9Cbersicht%20100%25.pdf"
    assert file_safety.content_disposition("inline", "../../etc/passwd") == 'inline; filename="passwd"'
    assert file_safety.content_disposition("inline", "") == 'inline; filename="download"'
    assert file_safety.sanitize_filename('a"b\\c\r\nd') == "cd"
    assert file_safety.sanitize_filename('a"b\r\nc') == "abc"
    with pytest.raises(ValueError):
        file_safety.content_disposition("inline; x=y", "a")


# ----------------------------------------------------------------- size limit

def test_upload_limit_is_configurable(monkeypatch):
    monkeypatch.delenv("UPLOAD_MAX_MB", raising=False)
    assert file_safety.upload_max_mb() == 100
    monkeypatch.setenv("UPLOAD_MAX_MB", "garbage")
    assert file_safety.upload_max_mb() == 100
    monkeypatch.setenv("UPLOAD_MAX_MB", "1")
    assert file_safety.upload_max_mb() == 1


def test_oversize_uploads_get_413(monkeypatch):
    monkeypatch.setenv("UPLOAD_MAX_MB", "1")
    big = b"x" * (1024 * 1024 + 1)
    r = _upload("big.txt", big, "text/plain")
    assert r.status_code == 413 and "1 MB" in r.json()["detail"]
    r = client.post("/api/images/upload", content="data:image/png;base64," + base64.b64encode(big).decode(), headers={"Content-Type": "text/plain"})
    assert r.status_code == 413, r.text[:200]
    # far above the limit is refused from the Content-Length header alone
    r = _upload("huge.txt", b"x" * (4 * 1024 * 1024), "text/plain")
    assert r.status_code == 413
    # exactly at the limit still works
    assert _upload("ok.txt", b"x" * (1024 * 1024), "text/plain").status_code == 200
    # a bigger limit lets the file in
    monkeypatch.setenv("UPLOAD_MAX_MB", "2")
    assert _upload("big.txt", big, "text/plain").status_code == 200


def test_voice_endpoint_keeps_its_own_limit():
    from app.services import voice_transcription

    assert voice_transcription.max_audio_bytes() == 50 * 1024 * 1024 or os.getenv("VOICE_MAX_AUDIO_MB")
