"""Email capture (BL-037): parsing, safety, contact suggestions, duplicates, REST, MCP and the folder watcher."""
import base64
import os
import shutil
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_email_capture.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
from app.services import email_capture, email_watcher  # noqa: E402

FIXTURES = os.path.join(os.path.dirname(__file__), "fixtures", "eml")

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _eml(name):
    with open(os.path.join(FIXTURES, name), "rb") as handle:
        return handle.read()


def _post(path, body):
    response = client.post(path, json=body)
    assert response.status_code in (200, 201), response.text
    return response.json()


def _upload(path, name, **fields):
    return client.post(path, files={"file": (name, _eml(name), "message/rfc822")}, data={k: str(v) for k, v in fields.items()})


@pytest.fixture(scope="module")
def world():
    account = _post("/api/accounts", {"name": "Capture Account"})
    other = _post("/api/accounts", {"name": "Other Account"})
    customer = _post("/api/customers", {"name": "Olga Hagel", "email": "O.Hagel@Customer.example"})
    person = _post("/api/persons", {"name": "Zora Quillfeather"})
    # assign the customer to the account so an account suggestion exists
    assert client.put(f"/api/customers/{customer['id']}/accounts", json=[account["id"]]).status_code == 200
    return {"account": account, "other": other, "customer": customer, "person": person}


# ------------------------------------------------------------------ parsing


def test_plain_email_is_parsed_with_headers_body_and_attachments():
    parsed = email_capture.parse_email(_eml("plain_with_attachments.eml"))
    assert parsed.subject == "Proposal for the data platform"
    assert parsed.sender == ("Olga Hagel", "o.hagel@customer.example")
    assert [a for _, a in parsed.to] == ["alex@example.com", "zora@example.com"]
    assert parsed.to[1][0] == "Quillfeather, Zora"
    assert [a for _, a in parsed.cc] == ["someone.else@customer.example"]
    assert parsed.sent_at.date().isoformat() == "2026-10-06"
    assert parsed.message_id == "caf123.plain@customer.example"
    assert parsed.body_source == "plain" and parsed.body.startswith("Hello Alexander,")
    assert [a.filename for a in parsed.attachments] == ["proposal.pdf", "setup.exe"]


def test_html_only_email_is_converted_to_safe_text_and_encoded_words_are_decoded():
    parsed = email_capture.parse_email(_eml("html_only.eml"))
    assert parsed.subject == "Grüße aus München"
    assert parsed.sender == ("Müller, Karin", "karin.mueller@customer.example")
    assert parsed.body_source == "html"
    assert "alert(1)" not in parsed.body and "color:red" not in parsed.body and "<" not in parsed.body
    assert "Hallo Alexander," in parsed.body
    assert "our offer (https://example.com/offer)" in parsed.body
    assert parsed.body.count("https://example.com/x") == 1  # the link text already is the address
    assert "- one" in parsed.body and "- two" in parsed.body


def test_email_without_message_id_gets_a_stable_content_key():
    one = email_capture.parse_email(_eml("no_message_id.eml"))
    two = email_capture.parse_email(_eml("no_message_id.eml"))
    assert one.message_id.startswith("noid:") and one.message_id == two.message_id
    assert one.sent_at is None


def test_pasted_text_without_headers_is_kept_as_body():
    parsed = email_capture.parse_email(b"Hi team,\nthe call moved to Friday.\n")
    assert parsed.has_headers is False and parsed.body_source == "pasted"
    assert parsed.subject == "Hi team,"
    assert "moved to Friday" in parsed.body


def test_pasted_outlook_header_block_is_understood():
    parsed = email_capture.parse_email(b"From: Anna Test <anna@example.com>\nSent: Tue, 06 Oct 2026 09:00:00 +0200\nTo: alex@example.com\nSubject: Hello\n\nBody line\n")
    assert parsed.subject == "Hello" and parsed.sender[1] == "anna@example.com"
    assert parsed.sent_at.date().isoformat() == "2026-10-06" and parsed.body == "Body line"


def test_empty_and_oversized_input_is_rejected():
    with pytest.raises(email_capture.EmailCaptureError):
        email_capture.parse_email(b"   \n")
    with pytest.raises(email_capture.EmailCaptureError):
        email_capture.parse_email(b"Subject: x\n\n" + b"a" * 100, limits=email_capture.Limits(message=50))


def test_body_escaping_blocks_raw_html_and_remote_images():
    out = email_capture.escape_body('<img src="http://t.example/p.gif">\n![x](http://t.example/x.png)\nplain')
    assert "<" not in out and "![" not in out and "!\\[x]" in out
    assert out.splitlines()[0].endswith("  ")  # soft line break kept


def test_attachment_rules_allowlist_and_size_limits():
    parsed = email_capture.parse_email(_eml("plain_with_attachments.eml"))
    info = email_capture.classify_attachments(parsed)
    assert info[0]["accepted"] and info[0]["mime_type"] == "application/pdf"
    assert not info[1]["accepted"] and ".exe" in info[1]["reason"]
    tiny = email_capture.classify_attachments(parsed, email_capture.Limits(attachment=10))
    assert not tiny[0]["accepted"] and "larger than" in tiny[0]["reason"]
    parsed.attachments[0].filename = "../../etc/passwd.pdf"
    assert email_capture._safe_filename(parsed.attachments[0].filename) == "passwd.pdf"


# ------------------------------------------------------------------ REST


def test_preview_suggests_contacts_without_writing(world):
    response = _upload("/api/email-capture/preview", "plain_with_attachments.eml")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["subject"] == "Proposal for the data platform" and body["duplicate"] is None
    customers = body["suggestions"]["customers"]
    assert [c["id"] for c in customers] == [world["customer"]["id"]] and customers[0]["match"] == "email"
    assert [p["id"] for p in body["suggestions"]["people"]] == [world["person"]["id"]]  # "Quillfeather, Zora" -> Zora Quillfeather
    assert body["suggestions"]["account_ids"] == [world["account"]["id"]]
    assert [a["accepted"] for a in body["attachments"]] == [True, False]
    assert client.get("/api/email-capture/captures").json() == []  # nothing recorded by a preview
    assert not [p for p in client.get("/api/persons").json() if "hagel" in p["name"].lower() and p["id"] != world["customer"]["id"]]


def test_import_creates_an_email_note_with_attachments_and_never_assigns_on_its_own(world):
    response = _upload("/api/email-capture/import", "plain_with_attachments.eml", account_id=world["account"]["id"])
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["created"] is True and result["duplicate"] is False
    assert result["attachments_stored"] == 1 and result["attachments_skipped"][0]["filename"] == "setup.exe"
    assert result["suggestions"]["customers"][0]["id"] == world["customer"]["id"]  # suggested, not assigned

    note = client.get(f"/api/notes/{result['note']['note_id']}").json()
    assert note["meeting_type"] == "email" and note["title"] == "Proposal for the data platform"
    assert note["due_date"] == "2026-10-06" and note["account_id"] == world["account"]["id"]
    assert note["assigned_persons"] == [] and note["assigned_customers"] == []
    assert "**From:** Olga Hagel (o.hagel@customer.example)" in note["content"]
    assert "**Cc:** someone.else@customer.example" in note["content"]
    assert "<img" not in note["content"] and "![x](" not in note["content"]

    files = client.get(f"/api/images/note/{note['id']}").json()
    assert [f["original_filename"] for f in files] == ["proposal.pdf"]
    assert files[0]["kind"] == "file" and files[0]["size_bytes"] > 0


def test_second_import_of_the_same_message_id_is_a_duplicate(world):
    response = _upload("/api/email-capture/import", "plain_with_attachments.eml", account_id=world["account"]["id"])
    body = response.json()
    assert body["created"] is False and body["duplicate"] is True and body["note"]["title"] == "Proposal for the data platform"
    assert _upload("/api/email-capture/preview", "plain_with_attachments.eml").json()["duplicate"]["note_id"] == body["note"]["note_id"]
    forced = _upload("/api/email-capture/import", "plain_with_attachments.eml", account_id=world["account"]["id"], allow_duplicate="true")
    assert forced.json()["created"] is True and forced.json()["note"]["note_id"] != body["note"]["note_id"]
    statuses = [c["status"] for c in client.get("/api/email-capture/captures").json()]
    assert "duplicate" in statuses and statuses.count("imported") == 2


def test_deleting_the_note_allows_capturing_the_email_again(world):
    first = _upload("/api/email-capture/import", "no_message_id.eml", account_id=world["account"]["id"]).json()
    assert client.delete(f"/api/notes/{first['note']['note_id']}").status_code == 204
    again = _upload("/api/email-capture/import", "no_message_id.eml", account_id=world["account"]["id"]).json()
    assert again["created"] is True


def test_import_assigns_only_the_ids_the_caller_passes(world):
    response = _upload(
        "/api/email-capture/import", "html_only.eml", account_id=world["other"]["id"],
        person_ids=f"[{world['person']['id']}]", customer_ids=str(world["customer"]["id"]), is_sensitive="true",
    )
    assert response.status_code == 200, response.text
    note = client.get(f"/api/notes/{response.json()['note']['note_id']}").json()
    assert [p["id"] for p in note["assigned_persons"]] == [world["person"]["id"]]
    assert [c["id"] for c in note["assigned_customers"]] == [world["customer"]["id"]]
    assert note["is_sensitive"] is True and note["title"] == "Grüße aus München"
    assert "Hallo Alexander," in note["content"]


def test_pasted_text_uses_the_default_account_and_images_stay_referenced(world):
    response = client.post("/api/email-capture/import", data={"raw_text": "Subject: Pasted\nFrom: a@example.com\n\nSome words\n"})
    assert response.status_code == 200, response.text
    note = client.get(f"/api/notes/{response.json()['note']['note_id']}").json()
    assert note["meeting_type"] == "email"
    assert client.get(f"/api/accounts/{note['account_id']}").json()["name"] == "General Activities"

    from io import BytesIO

    from PIL import Image

    buf = BytesIO()
    Image.new("RGB", (2, 2), "red").save(buf, format="PNG")
    png = base64.b64encode(buf.getvalue())
    raw = b"Subject: With picture\nFrom: a@example.com\nMessage-ID: <pic@x>\nContent-Type: multipart/mixed; boundary=B\n\n--B\nContent-Type: text/plain\n\nlook\n--B\nContent-Type: image/png; name=logo.png\nContent-Disposition: attachment; filename=logo.png\nContent-Transfer-Encoding: base64\n\n" + png + b"\n--B--\n"
    imported = client.post("/api/email-capture/import", files={"file": ("pic.eml", raw, "message/rfc822")}, data={"account_id": str(world["account"]["id"])}).json()
    note_id = imported["note"]["note_id"]
    content = client.get(f"/api/notes/{note_id}").json()["content"]
    assert "![logo.png](/api/images/" in content
    # saving the note again must not drop the picture (it is referenced)
    client.put(f"/api/notes/{note_id}", json={"content": content})
    db = SessionLocal()
    try:
        assert db.query(NoteImage).filter(NoteImage.note_id == note_id).count() == 1
    finally:
        db.close()


def test_attachment_named_png_with_other_content_is_skipped(world):
    fake = base64.b64encode(b"<html><script>alert(1)</script></html>")
    raw = b"Subject: Fake picture\nFrom: a@example.com\nMessage-ID: <fake@x>\nContent-Type: multipart/mixed; boundary=B\n\n--B\nContent-Type: text/plain\n\nlook\n--B\nContent-Type: image/png; name=logo.png\nContent-Disposition: attachment; filename=logo.png\nContent-Transfer-Encoding: base64\n\n" + fake + b"\n--B--\n"
    imported = client.post("/api/email-capture/import", files={"file": ("fake.eml", raw, "message/rfc822")}, data={"account_id": str(world["account"]["id"])}).json()
    assert imported["attachments_stored"] == 0
    assert any("not a valid" in (item.get("reason") or "") for item in imported["attachments_skipped"]), imported
    db = SessionLocal()
    try:
        assert db.query(NoteImage).filter(NoteImage.note_id == imported["note"]["note_id"]).count() == 0
    finally:
        db.close()


def test_errors_and_the_feature_flag(world):
    assert client.post("/api/email-capture/import", data={}).status_code == 422
    assert client.post("/api/email-capture/import", data={"raw_text": "x", "account_id": "99999"}).status_code == 422
    assert client.post("/api/email-capture/import", data={"raw_text": "Subject: s\n\nb", "account_id": str(world["account"]["id"]), "person_ids": "[99999]"}).status_code == 404
    client.put("/api/admin/features/email_capture", json={"enabled": False})
    try:
        assert client.post("/api/email-capture/preview", data={"raw_text": "Subject: s\n\nb"}).status_code == 403
    finally:
        client.put("/api/admin/features/email_capture", json={"enabled": True})


# ------------------------------------------------------------------ watcher


def test_watcher_imports_moves_files_and_reports(world, tmp_path):
    folder = tmp_path / "inbox"
    folder.mkdir()
    for name in ("plain_with_attachments.eml", "html_only.eml"):  # both already imported above -> one forced duplicate each? no: first is a duplicate
        shutil.copy(os.path.join(FIXTURES, name), folder / name)
    (folder / "broken.eml").write_bytes(b"   ")
    (folder / "notes.txt").write_text("ignored")

    assert client.put("/api/email-capture/settings", json={"watch_folder": "relative/path"}).status_code == 422
    saved = client.put("/api/email-capture/settings", json={"watch_folder": str(folder), "default_account_id": world["other"]["id"]})
    assert saved.status_code == 200 and saved.json()["watch_folder"] == str(folder)

    off = client.post("/api/email-capture/watcher/run")  # manual run works while the watcher flag is off
    result = off.json()
    assert result["ran"] is True and result["imported"] + result["duplicates"] == 2 and result["failed"] == 1
    assert sorted(os.listdir(folder / "processed")) == ["html_only.eml", "plain_with_attachments.eml"]
    assert os.listdir(folder / "failed") == ["broken.eml"] and (folder / "notes.txt").exists()

    status = client.get("/api/email-capture/settings").json()
    assert status["watcher_enabled"] is False and status["last_run_summary"]["failed"] == 1
    assert {i["status"] for i in status["last_run_summary"]["items"]} <= {"imported", "duplicate", "failed"}

    # the automatic run does nothing while the flag is off, and picks files up once it is on
    shutil.copy(os.path.join(FIXTURES, "no_message_id.eml"), folder / "later.eml")
    db = SessionLocal()
    try:
        assert email_watcher.run_once(db)["ran"] is False
        client.put("/api/admin/features/email_watcher", json={"enabled": True})
        scheduled = email_watcher.run_once(db)
        assert scheduled["ran"] is True and scheduled["imported"] + scheduled["duplicates"] == 1
    finally:
        client.put("/api/admin/features/email_watcher", json={"enabled": False})
        db.close()
    assert "later.eml" in os.listdir(folder / "processed")


def test_watcher_without_a_folder_says_so():
    client.put("/api/email-capture/settings", json={"watch_folder": ""})
    assert client.post("/api/email-capture/watcher/run").json()["ran"] is False


# ------------------------------------------------------------------ MCP


def _call(name, arguments=None):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def test_mcp_tools_preview_import_and_status(world):
    raw = "From: Karl Test <karl@customer.example>\nTo: alex@example.com\nSubject: Via MCP\nMessage-ID: <mcp.1@x>\n\nHello from the tool\n"
    preview = _call("bublex_import_email", {"raw_text": raw, "preview_only": True})["preview"]
    assert preview["subject"] == "Via MCP" and preview["duplicate"] is None
    created = _call("bublex_import_email", {"raw_text": raw, "account_id": world["account"]["id"]})
    assert created["created"] is True and created["note"]["title"] == "Via MCP"
    assert "content" not in created["note"]
    again = _call("bublex_import_email", {"eml_base64": base64.b64encode(raw.encode()).decode()})
    assert again["duplicate"] is True
    status = _call("bublex_get_email_capture_status")
    assert status["capture_enabled"] is True and status["recent"][0]["source"] in ("mcp",)
    # the folder watcher is switched off by default: its tool is refused
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_run_email_watcher", "arguments": {}}})
    assert r.json()["result"]["isError"] and "switched off" in r.json()["result"]["content"][0]["text"]
    kinds = {t["name"]: t["kind"] for t in client.get("/api/mcp/status").json()["tools"]}
    assert kinds["bublex_import_email"] == "write" and kinds["bublex_get_email_capture_status"] == "read"


def test_mcp_import_needs_text_and_respects_the_flag():
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_import_email", "arguments": {}}})
    assert response.json()["result"]["isError"] is True
    client.put("/api/admin/features/email_capture", json={"enabled": False})
    try:
        response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_import_email", "arguments": {"raw_text": "Subject: x\n\ny"}}})
        assert "switched off" in response.json()["result"]["content"][0]["text"]
    finally:
        client.put("/api/admin/features/email_capture", json={"enabled": True})


def test_watcher_imports_activities_sent_by_email_or_saved_as_json(world, tmp_path, monkeypatch):
    """With personal sources on: an e-mail (or .json file) holding activities JSON becomes activities, not an e-mail note."""
    import json as _json

    monkeypatch.setenv("PERSONAL_SOURCES_CONFIG", str(tmp_path / "personal_sources.json"))
    folder = tmp_path / "copilot-inbox"
    folder.mkdir()
    summary = {"period": {"start": "2026-10-12", "end": "2026-10-16"},
               "activities": [{"type": "customer_account", "title": "Capture Account workshop", "status": "completed"}],
               "open_followups": ["Send the Capture Account deck"]}
    (folder / "copilot.eml").write_text(
        "From: Copilot <copilot@example.com>\r\nTo: me@example.com\r\nSubject: Bublex activities CW42\r\n"
        "Message-ID: <cw42@example.com>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"
        "Here is your week:\r\n```json\r\n" + _json.dumps(summary) + "\r\n```\r\n")
    (folder / "ledger.json").write_text(_json.dumps([{"date": "2026-10-15", "account": "Other Account", "title": "Saved JSON demo"}]))
    (folder / "chat.txt").write_text("no activities here")
    client.put("/api/email-capture/settings", json={"watch_folder": str(folder), "default_account_id": world["other"]["id"]})
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    try:
        result = client.post("/api/email-capture/watcher/run").json()
    finally:
        client.put("/api/admin/features/personal_sources", json={"enabled": False})
        client.put("/api/email-capture/settings", json={"watch_folder": ""})
    assert result["ran"] is True and result["activities"] == 3 and result["imported"] == 0 and result["failed"] == 1
    assert sorted(os.listdir(folder / "processed")) == ["copilot.eml", "ledger.json"] and os.listdir(folder / "failed") == ["chat.txt"]
    items = {i["file"]: i for i in result["items"]}
    assert items["copilot.eml"]["status"] == "activities" and items["copilot.eml"]["imported"] == 2
    notes = client.get(f"/api/accounts/{world['account']['id']}/notes").json()
    titles = [n["title"] for n in (notes["notes"] if isinstance(notes, dict) else notes)]
    assert any(t.endswith("Capture Account workshop") for t in titles)
