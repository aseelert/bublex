"""
Account export and import: REST endpoints, file encryption at the API, MCP tools (#113 part 2).

The bundle service (``app.services.account_export_service``, part 1) is replaced by a stub in
the tests that follow the contract, so these tests cover what part 2 owns: the feature flag, the
hard rules (sensitive needs encryption), the file formats and detection, size cap, error mapping,
route order, secrecy of the passphrase and the MCP tools.

Tests marked ``REAL SERVICE`` run against the real part-1 service and are skipped while that
module does not exist.
"""
import base64
import importlib.util
import json
import logging
import os
import sys
import tempfile
import types
import uuid
from datetime import date

import pytest

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_export_api.db")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_DB_PATH}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app import backup_crypto, config  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.api.backup_settings import _settings_row  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.features import set_enabled  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account as AccountModel  # noqa: E402
from app.models.note import Note as NoteModel  # noqa: E402
from app.services import account_export_transport as transport  # noqa: E402

init_db()
client = TestClient(app)

REAL_SERVICE = importlib.util.find_spec("app.services.account_export_service") is not None
PASS = "correct horse battery"
SECRET_BODY = "CONFIDENTIAL-NOTE-BODY-7731"


# ---------------------------------------------------------------------------- helpers

def _account(name=None):
    name = name or f"Export Test {uuid.uuid4().hex[:8]}"
    response = client.post("/api/accounts", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


def _note(account_id, title, content, sensitive=False):
    db = SessionLocal()
    try:
        row = NoteModel(account_id=account_id, title=title, content=content, is_sensitive=sensitive)
        db.add(row)
        db.commit()
        return row.id
    finally:
        db.close()


def _post_export(account_id, **body):
    return client.post(f"/api/accounts/{account_id}/export", json=body)


def _upload(data, options=None, passphrase=None, path="/api/accounts/import/preview"):
    form = {}
    if options is not None:
        form["options"] = json.dumps(options)
    if passphrase is not None:
        form["passphrase"] = passphrase
    return client.post(path, files={"file": ("bundle.bublex-account", data)}, data=form)


class _Stub(types.ModuleType):
    """Follows the CONTRACT of the part-1 service; records calls."""

    SCHEMA_VERSION = 1

    def __init__(self):
        super().__init__("app.services.account_export_service")
        self.exports, self.previews, self.imports = [], [], []

    def export_account(self, db, account_id, sections, include_sensitive=False, encrypted=False,
                       include_attachments=True, max_attachment_mb=25):
        self.exports.append(dict(account_id=account_id, sections=list(sections), include_sensitive=include_sensitive,
                                 encrypted=encrypted, include_attachments=include_attachments,
                                 max_attachment_mb=max_attachment_mb))
        if include_sensitive and not encrypted:
            raise ValueError("sensitive notes need encryption")
        account = db.query(AccountModel).filter(AccountModel.id == account_id).one()
        notes = []
        for note in db.query(NoteModel).filter(NoteModel.account_id == account_id).all():
            if note.is_sensitive and not include_sensitive:
                notes.append({"redacted": True})
            else:
                notes.append({"title": note.title, "content": note.content, "is_sensitive": note.is_sensitive})
        return {
            "schema_version": 1, "bundle_id": f"bundle-{uuid.uuid4().hex[:8]}", "exported_at": "2026-10-14T10:00:00",
            "source": {"app": "bublex"}, "sections": list(sections),
            "account": {"name": account.name}, "people": [], "customers": [], "notes": notes,
            "activities": [], "recurring": [], "opportunities": [],
        }

    def preview_import(self, db, bundle, options):
        self.previews.append((bundle, options))
        blockers = ["target account is archived"] if bundle["account"]["name"] == "BLOCKED" else []
        return {
            "bundle": {"bundle_id": bundle.get("bundle_id"), "schema_version": bundle["schema_version"],
                       "exported_at": bundle.get("exported_at"), "source": bundle.get("source"),
                       "account_name": bundle["account"]["name"], "sections": bundle.get("sections", []),
                       "already_imported": []},
            "target": {"mode": options["mode"], "account_id": None, "account_name": bundle["account"]["name"]},
            "sections": {"notes": {"total": len(bundle.get("notes", [])), "new": len(bundle.get("notes", [])),
                                   "existing": 0, "redacted": 0}},
            "people": [], "customers": [], "warnings": [], "blockers": blockers,
        }

    def import_bundle(self, db, bundle, options):
        self.imports.append((bundle, options))
        return {"import_id": 1, "account_id": 1, "account_name": bundle["account"]["name"], "mode": options["mode"],
                "created": {"notes": len(bundle.get("notes", []))}, "skipped_existing": {}, "archived_by_replace": {},
                "warnings": [], "reindex_queued": 0, "audit_note_id": 1}


@pytest.fixture
def stub(monkeypatch):
    module = _Stub()
    monkeypatch.setitem(sys.modules, "app.services.account_export_service", module)
    import app.services as services_pkg

    monkeypatch.setattr(services_pkg, "account_export_service", module, raising=False)
    return module


@pytest.fixture
def flag_on():
    db = SessionLocal()
    try:
        set_enabled(db, "account_export_import", True)
        yield
        set_enabled(db, "account_export_import", False)  # back to the default: no override row
    finally:
        db.close()


@pytest.fixture
def export_dir(tmp_path):
    """Point the backup folder (and so account-exports) at a temp folder for the MCP tools."""
    db = SessionLocal()
    try:
        row = _settings_row(db)
        previous = row.backup_directory
        row.backup_directory = str(tmp_path)
        db.commit()
        yield tmp_path / transport.EXPORT_FOLDER
        row = _settings_row(db)
        row.backup_directory = previous
        db.commit()
    finally:
        db.close()


@pytest.fixture
def small_kdf(monkeypatch):
    """Cheaper scrypt so the suite stays fast (the format is unchanged, the header carries n_log2)."""
    original = backup_crypto.encrypt_bytes
    monkeypatch.setattr(backup_crypto, "encrypt_bytes", lambda data, passphrase, **kw: original(data, passphrase, n_log2=10))


def _mcp(name, arguments=None):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                         "params": {"name": name, "arguments": arguments or {}}})
    assert response.status_code == 200, response.text
    return response.json()


def _mcp_ok(name, arguments=None):
    payload = _mcp(name, arguments)
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def _mcp_error(name, arguments=None):
    payload = _mcp(name, arguments)
    assert "error" not in payload and payload["result"]["isError"] is True, payload
    return payload["result"]["content"][0]["text"]


# ---------------------------------------------------------------------------- feature flag

def test_everything_answers_403_while_the_flag_is_off(stub):
    account = _account()
    assert client.get(f"/api/accounts/{account['id']}/export").status_code == 403
    assert _post_export(account["id"]).status_code == 403
    assert _upload(b"{}").status_code == 403
    assert _upload(b"{}", path="/api/accounts/import").status_code == 403
    assert stub.exports == [] and stub.previews == [] and stub.imports == []


def test_the_flag_is_declared_off_by_default_and_needs_the_db():
    from app.features import get_feature

    feature = get_feature("account_export_import")
    assert feature and feature.default is False and feature.requires_db is True and feature.issue == "#113"


def test_mcp_tools_refuse_while_the_flag_is_off(stub, export_dir):
    account = _account()
    for name, args in (
        ("bublex_export_account", {"account_id": account["id"]}),
        ("bublex_preview_account_import", {"file_path": "x.bublex-account"}),
        ("bublex_import_account", {"file_path": "x.bublex-account"}),
    ):
        assert "switched off" in _mcp_error(name, args)


# ---------------------------------------------------------------------------- export rules

def test_unknown_account_is_404(stub, flag_on):
    assert client.get("/api/accounts/987654/export").status_code == 404
    assert _post_export(987654).status_code == 404


def test_sensitive_without_encryption_is_refused_server_side(stub, flag_on):
    account = _account()
    assert client.get(f"/api/accounts/{account['id']}/export", params={"include_sensitive": "true"}).status_code == 400
    assert _post_export(account["id"], include_sensitive=True).status_code == 400
    assert _post_export(account["id"], include_sensitive=True, encrypt=False, passphrase=PASS).status_code == 400
    assert stub.exports == []  # the service was never asked


def test_encrypt_needs_a_passphrase_of_8_characters(stub, flag_on):
    account = _account()
    assert _post_export(account["id"], encrypt=True).status_code == 400
    short = _post_export(account["id"], encrypt=True, passphrase="short")
    assert short.status_code == 400 and "short" not in short.text.replace("at least", "")  # message does not echo it
    assert _post_export(account["id"], encrypt=True, passphrase="12345678", sections=["notes"]).status_code == 200


def test_get_refuses_encryption_because_a_query_string_is_logged(stub, flag_on):
    account = _account()
    response = client.get(f"/api/accounts/{account['id']}/export", params={"encrypt": "true"})
    assert response.status_code == 400 and "POST" in response.json()["detail"]


def test_plain_export_download_name_type_and_content(stub, flag_on):
    account = _account("Müller & Söhne GmbH")
    _note(account["id"], "Kickoff", "plain body")
    response = client.get(f"/api/accounts/{account['id']}/export")
    assert response.status_code == 200
    assert response.headers["content-disposition"] == f'attachment; filename="muller-sohne-gmbh_{date.today().isoformat()}.bublex-account"'
    assert response.headers["content-type"].startswith("application/json")
    assert response.headers["cache-control"] == "no-store"
    bundle = response.json()
    assert bundle["account"]["name"] == "Müller & Söhne GmbH" and bundle["notes"][0]["title"] == "Kickoff"
    call = stub.exports[-1]
    assert call["account_id"] == account["id"] and call["encrypted"] is False and call["include_sensitive"] is False
    assert set(call["sections"]) == set(transport.SECTIONS)  # default: all


def test_export_parameters_are_passed_on(stub, flag_on):
    account = _account()
    response = client.get(f"/api/accounts/{account['id']}/export",
                          params={"sections": "notes,people", "include_attachments": "false", "max_attachment_mb": 7})
    assert response.status_code == 200
    call = stub.exports[-1]
    assert call["sections"] == ["notes", "people"] and call["include_attachments"] is False and call["max_attachment_mb"] == 7
    assert client.get(f"/api/accounts/{account['id']}/export", params={"max_attachment_mb": 201}).status_code == 422
    assert client.get(f"/api/accounts/{account['id']}/export", params={"sections": "bogus"}).status_code == 400
    assert client.get(f"/api/accounts/{account['id']}/export", params={"sections": "attachments"}).status_code == 400  # needs notes


def test_sensitive_note_is_a_placeholder_by_default(stub, flag_on):
    account = _account()
    _note(account["id"], "Secret", SECRET_BODY, sensitive=True)
    response = client.get(f"/api/accounts/{account['id']}/export")
    assert response.status_code == 200 and SECRET_BODY not in response.text
    assert response.json()["notes"] == [{"redacted": True}]


def test_encrypted_export_decrypts_with_the_right_passphrase_only(stub, flag_on, small_kdf):
    account = _account("Acme Corp")
    _note(account["id"], "Secret", SECRET_BODY, sensitive=True)
    response = _post_export(account["id"], encrypt=True, passphrase=PASS, include_sensitive=True)
    assert response.status_code == 200
    assert response.headers["content-disposition"].endswith(f'_{date.today().isoformat()}.bublex-account.enc"')
    assert response.headers["content-type"].startswith("application/octet-stream")
    blob = response.content
    assert blob.startswith(b"SYNACENC") and SECRET_BODY.encode() not in blob and PASS.encode() not in blob
    plain = json.loads(backup_crypto.decrypt_bytes(blob, PASS))
    assert plain["notes"][0]["content"] == SECRET_BODY
    with pytest.raises(backup_crypto.WrongBundlePassphrase):
        backup_crypto.decrypt_bytes(blob, "not the passphrase")
    assert stub.exports[-1]["encrypted"] is True and stub.exports[-1]["include_sensitive"] is True


def test_export_body_errors_never_echo_the_passphrase(stub, flag_on):
    account = _account()
    response = _post_export(account["id"], passphrase="Secret-Pass-Phrase-123", max_attachment_mb="lots", bogus=1)
    assert response.status_code == 422 and "Secret-Pass-Phrase-123" not in response.text
    assert client.post(f"/api/accounts/{account['id']}/export", content=b"not json").status_code == 422


@pytest.mark.skipif(not REAL_SERVICE, reason="REAL SERVICE: part-1 module app.services.account_export_service not present")
def test_real_service_export_contains_nothing_of_another_account(flag_on):
    first, second = _account(), _account()
    _note(first["id"], "First-only-title", "first body")
    _note(second["id"], "Second-only-title", "second body")
    text = client.get(f"/api/accounts/{first['id']}/export").text
    assert "First-only-title" in text and "Second-only-title" not in text and second["name"] not in text


@pytest.mark.skipif(not REAL_SERVICE, reason="REAL SERVICE: part-1 module app.services.account_export_service not present")
def test_real_service_round_trip_through_the_api_new_account_and_merge_twice(flag_on, small_kdf):
    source = _account(f"Round Trip {uuid.uuid4().hex[:6]}")
    _note(source["id"], "Round-trip-title", "round trip body")
    _note(source["id"], "Secret", SECRET_BODY, sensitive=True)
    plain = client.get(f"/api/accounts/{source['id']}/export")
    assert plain.status_code == 200 and SECRET_BODY not in plain.text
    encrypted = _post_export(source["id"], encrypt=True, passphrase=PASS, include_sensitive=True).content
    preview = _upload(encrypted, {"mode": "new"}, passphrase=PASS)
    assert preview.status_code == 200 and preview.json()["blockers"] == []
    imported = _upload(encrypted, {"mode": "new"}, passphrase=PASS, path="/api/accounts/import")
    assert imported.status_code == 200, imported.text
    new_id = imported.json()["account_id"]
    assert new_id != source["id"] and "imported" in client.get(f"/api/accounts/{new_id}").json()["name"]
    first = _upload(plain.content, {"mode": "merge", "target_account_id": new_id}, path="/api/accounts/import")
    second = _upload(plain.content, {"mode": "merge", "target_account_id": new_id}, path="/api/accounts/import")
    assert first.status_code == 200 and second.status_code == 200
    assert not any(second.json()["created"].values())  # merge is idempotent


def test_the_stubbed_service_is_only_asked_for_the_requested_account(stub, flag_on):
    first, second = _account(), _account()
    _note(first["id"], "First-only-title", "first body")
    _note(second["id"], "Second-only-title", "second body")
    text = client.get(f"/api/accounts/{first['id']}/export").text
    assert stub.exports[-1]["account_id"] == first["id"]
    assert "First-only-title" in text and "Second-only-title" not in text


# ---------------------------------------------------------------------------- import

def _bundle(name="Imported Co", **extra):
    data = {"schema_version": 1, "bundle_id": "b-1", "exported_at": "2026-10-14T10:00:00", "source": {"app": "bublex"},
            "sections": ["notes"], "account": {"name": name}, "notes": [{"title": "n1"}, {"title": "n2"}]}
    data.update(extra)
    return data


def test_preview_accepts_a_plain_file_and_writes_nothing(stub, flag_on):
    response = _upload(json.dumps(_bundle()).encode(), {"mode": "merge"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["bundle"]["account_name"] == "Imported Co" and body["sections"]["notes"]["total"] == 2
    assert stub.previews and stub.imports == []
    options = stub.previews[-1][1]
    assert options["mode"] == "merge" and options["people"] == "match_or_create" and options["allow_reimport"] is False
    assert options["sections"] == ["notes"]  # default: the sections of the file


def test_preview_accepts_an_encrypted_file(stub, flag_on, small_kdf):
    blob = backup_crypto.encrypt_bytes(json.dumps(_bundle()).encode(), PASS)
    assert _upload(blob, passphrase=PASS).status_code == 200
    wrong = _upload(blob, passphrase="wrong passphrase!")
    assert wrong.status_code == 400 and "wrong passphrase" in wrong.json()["detail"].lower()
    missing = _upload(blob)
    assert missing.status_code == 400 and "passphrase" in missing.json()["detail"]


def test_database_backup_files_are_not_accepted_as_bundles(stub, flag_on, tmp_path):
    plain = tmp_path / "notes.db"
    plain.write_bytes(b"SQLite format 3\x00" + b"\x00" * 100)
    encrypted = tmp_path / "notes.db.enc"
    backup_crypto.encrypt_file(str(plain), str(encrypted), "backup-passphrase", n_log2=10)
    for data in (plain.read_bytes(), encrypted.read_bytes()):
        response = _upload(data, passphrase="backup-passphrase")
        assert response.status_code == 400 and "not an account export" in response.json()["detail"]
    assert stub.previews == []


def test_a_bundle_is_not_accepted_as_a_database_backup(tmp_path, small_kdf):
    blob = backup_crypto.encrypt_bytes(b"{}", PASS)
    path = tmp_path / "x.enc"
    path.write_bytes(blob)
    assert backup_crypto.is_encrypted_file(str(path)) is False  # SYNBKENC check
    with pytest.raises(backup_crypto.BackupError):
        backup_crypto.decrypt_file(str(path), None, PASS)


@pytest.mark.parametrize("data", [b"", b"just some text", b"[1, 2, 3]", b'{"hello": "world"}', b"\xff\xfe\x00bad"])
def test_files_that_are_not_bundles_are_400(stub, flag_on, data):
    assert _upload(data).status_code == 400


def test_a_newer_schema_version_is_422_with_a_clear_message(stub, flag_on):
    response = _upload(json.dumps(_bundle(schema_version=99)).encode())
    assert response.status_code == 422
    assert "schema version 99" in response.json()["detail"] and "Update Bublex" in response.json()["detail"]
    assert stub.previews == []


def test_size_cap_is_413(stub, flag_on, monkeypatch):
    monkeypatch.setattr(config, "ACCOUNT_IMPORT_MAX_MB", 1)
    response = _upload(b"x" * (1024 * 1024 + 1))
    assert response.status_code == 413 and "1 MB" in response.json()["detail"]
    assert _upload(json.dumps(_bundle()).encode()).status_code == 200


def test_invalid_options_are_422(stub, flag_on):
    data = json.dumps(_bundle()).encode()
    for options in ({"mode": "overwrite"}, {"people": "x"}, {"customers": "x"}, {"target_account_id": "7"},
                    {"allow_reimport": "yes"}, {"sections": ["nope"]}, {"unknown": 1}):
        assert _upload(data, options).status_code == 422, options
    response = client.post("/api/accounts/import/preview", files={"file": ("b", data)}, data={"options": "not json"})
    assert response.status_code == 422


def test_service_value_errors_become_422(stub, flag_on, monkeypatch):
    def reject(db, bundle, options):
        raise ValueError("bundle is inconsistent: note 3 has no title")

    monkeypatch.setattr(stub, "preview_import", reject)
    response = _upload(json.dumps(_bundle()).encode())
    assert response.status_code == 422 and "inconsistent" in response.json()["detail"]


def test_import_runs_the_service_and_returns_its_result(stub, flag_on):
    response = _upload(json.dumps(_bundle()).encode(), {"mode": "new", "allow_reimport": True}, path="/api/accounts/import")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["created"] == {"notes": 2} and body["mode"] == "new" and body["audit_note_id"] == 1
    assert stub.imports[-1][1]["mode"] == "new" and stub.imports[-1][1]["allow_reimport"] is True


def test_blockers_from_the_preview_stop_the_import(stub, flag_on):
    response = _upload(json.dumps(_bundle("BLOCKED")).encode(), path="/api/accounts/import")
    assert response.status_code == 422
    assert response.json()["detail"]["blockers"] == ["target account is archived"]
    assert stub.imports == []


def test_import_endpoint_is_not_swallowed_by_the_account_id_route():
    paths = [getattr(r, "path", "") for r in app.routes]
    assert paths.index("/api/accounts/import") < paths.index("/api/accounts/{account_id}")
    assert paths.index("/api/accounts/import/preview") < paths.index("/api/accounts/{account_id}")
    assert paths.index("/api/accounts/{account_id}/export") < paths.index("/api/accounts/{account_id}")


def test_import_and_export_do_not_break_the_plain_account_routes(stub, flag_on):
    account = _account()
    assert client.get(f"/api/accounts/{account['id']}").json()["id"] == account["id"]
    assert client.get("/api/accounts/import").status_code in (404, 405, 422)


# ---------------------------------------------------------------------------- secrecy

def test_the_passphrase_is_never_in_a_response_or_a_log(stub, flag_on, small_kdf, caplog):
    secret = "Very-Secret-Pass-Phrase-9"
    account = _account()
    caplog.set_level(logging.DEBUG)
    exported = _post_export(account["id"], encrypt=True, passphrase=secret)
    assert exported.status_code == 200 and secret.encode() not in exported.content
    ok = _upload(exported.content, passphrase=secret, path="/api/accounts/import")
    wrong = _upload(exported.content, passphrase=secret + "x", path="/api/accounts/import")
    bad_plain = _post_export(account["id"], encrypt=False, passphrase=secret)
    for response in (ok, wrong, bad_plain):
        assert secret not in response.text and secret not in str(dict(response.headers))
    assert secret not in caplog.text
    from app.middleware.request_logger import REQUEST_LOG

    assert secret not in json.dumps(list(REQUEST_LOG), default=str)


# ---------------------------------------------------------------------------- MCP

NEW_TOOLS = ("bublex_export_account", "bublex_preview_account_import", "bublex_import_account")


def test_mcp_tools_are_registered_with_valid_schemas():
    tools = {t["name"]: t for t in mcp_api.TOOLS}
    for name in NEW_TOOLS:
        schema = tools[name]["inputSchema"]
        assert schema["type"] == "object" and schema["additionalProperties"] is False and tools[name]["description"]
        assert name in mcp_api.TOOL_HANDLERS
    assert tools["bublex_export_account"]["inputSchema"]["required"] == ["account_id"]
    assert {"file_path", "content_base64", "passphrase", "mode", "target_account_id", "people", "customers",
            "allow_reimport", "sections"} <= set(tools["bublex_import_account"]["inputSchema"]["properties"])
    # the feature may be off here (then Settings → MCP lists these tools as hidden), so ask for the kind directly
    assert mcp_api._tool_kind("bublex_preview_account_import") == "read" and mcp_api._tool_kind("bublex_import_account") == "write"
    assert mcp_api._tool_kind("bublex_export_account") == "write"


def test_mcp_export_writes_a_file_and_returns_only_a_summary(stub, flag_on, export_dir):
    account = _account("Handover Ltd")
    _note(account["id"], "Visible title", "BODY-FOR-FILE-ONLY")
    result = _mcp_ok("bublex_export_account", {"account_id": account["id"], "sections": ["notes"]})
    assert result["account"]["id"] == account["id"] and result["encrypted"] is False
    assert result["counts"] == {"notes": 1} and result["bundle_id"].startswith("bundle-")
    assert os.path.dirname(result["path"]) == str(export_dir) and result["filename"].startswith("handover-ltd_")
    assert os.path.getsize(result["path"]) == result["size_bytes"]
    assert oct(os.stat(result["path"]).st_mode & 0o777) == "0o600"
    assert "BODY-FOR-FILE-ONLY" not in json.dumps(result)
    again = _mcp_ok("bublex_export_account", {"account_id": account["id"], "sections": ["notes"]})
    assert again["path"] != result["path"]  # never overwrites


def test_mcp_sensitive_export_needs_a_passphrase_and_never_echoes_it(stub, flag_on, export_dir, small_kdf):
    account = _account()
    _note(account["id"], "Secret", SECRET_BODY, sensitive=True)
    assert "passphrase" in _mcp_error("bublex_export_account", {"account_id": account["id"], "include_sensitive": True})
    secret = "mcp-pass-phrase-42"
    payload = _mcp("bublex_export_account", {"account_id": account["id"], "include_sensitive": True, "passphrase": secret})
    assert secret not in json.dumps(payload) and SECRET_BODY not in json.dumps(payload)
    result = payload["result"]["structuredContent"]
    assert result["encrypted"] is True and result["filename"].endswith(".bublex-account.enc")
    blob = open(result["path"], "rb").read()
    assert SECRET_BODY.encode() not in blob
    assert json.loads(backup_crypto.decrypt_bytes(blob, secret))["notes"][0]["content"] == SECRET_BODY
    short = _mcp("bublex_export_account", {"account_id": account["id"], "passphrase": "tiny"})
    assert short["result"]["isError"] is True and "tiny" not in json.dumps(short)


def test_mcp_preview_and_import_from_the_exports_folder(stub, flag_on, export_dir):
    account = _account("Round Trip Inc")
    _note(account["id"], "n", "c")
    exported = _mcp_ok("bublex_export_account", {"account_id": account["id"], "sections": ["notes"]})
    preview = _mcp_ok("bublex_preview_account_import", {"file_path": exported["filename"], "mode": "new"})
    assert preview["target"]["mode"] == "new" and stub.imports == []
    done = _mcp_ok("bublex_import_account", {"file_path": exported["filename"], "mode": "new", "allow_reimport": True})
    assert done["mode"] == "new" and stub.imports[-1][1]["allow_reimport"] is True


def test_mcp_import_from_base64_and_its_limit(stub, flag_on, export_dir):
    payload = base64.b64encode(json.dumps(_bundle()).encode()).decode()
    assert _mcp_ok("bublex_preview_account_import", {"content_base64": payload})["bundle"]["account_name"] == "Imported Co"
    assert "not valid base64" in _mcp_error("bublex_preview_account_import", {"content_base64": "***"})
    too_big = "A" * (3 * 1024 * 1024)
    assert "too large" in _mcp_error("bublex_preview_account_import", {"content_base64": too_big})
    assert "exactly one" in _mcp_error("bublex_preview_account_import", {})
    assert "exactly one" in _mcp_error("bublex_preview_account_import", {"file_path": "a.bublex-account", "content_base64": payload})


def test_mcp_import_cannot_read_files_outside_the_exports_folder(stub, flag_on, export_dir, tmp_path):
    outside = tmp_path / "outside.bublex-account"
    outside.write_text(json.dumps(_bundle()))
    export_dir.mkdir(exist_ok=True)
    (export_dir / "link.bublex-account").symlink_to(outside)
    for bad in (str(outside), "../outside.bublex-account", "/etc/passwd", "link.bublex-account", "missing.bublex-account"):
        assert "account-exports" in _mcp_error("bublex_import_account", {"file_path": bad}), bad
    (export_dir / "notes.txt").write_text("{}")
    assert "can be imported" in _mcp_error("bublex_import_account", {"file_path": "notes.txt"})
    assert stub.imports == []


def test_mcp_encrypted_import_wrong_passphrase_is_an_error_without_echo(stub, flag_on, export_dir, small_kdf):
    export_dir.mkdir(exist_ok=True)
    (export_dir / "x.bublex-account.enc").write_bytes(backup_crypto.encrypt_bytes(json.dumps(_bundle()).encode(), PASS))
    wrong = "totally-wrong-pass"
    payload = _mcp("bublex_import_account", {"file_path": "x.bublex-account.enc", "passphrase": wrong})
    assert payload["result"]["isError"] is True and wrong not in json.dumps(payload)
    assert _mcp_ok("bublex_preview_account_import", {"file_path": "x.bublex-account.enc", "passphrase": PASS})


def test_mcp_blockers_stop_the_import(stub, flag_on, export_dir):
    payload = base64.b64encode(json.dumps(_bundle("BLOCKED")).encode()).decode()
    assert "blocked" in _mcp_error("bublex_import_account", {"content_base64": payload})
    assert stub.imports == []


# ---------------------------------------------------------------------------- transport details

def test_filename_slug_and_unique_path(tmp_path):
    assert transport.slugify("  Ünïcode / Weird!! Name  ") == "unicode-weird-name"
    assert transport.slugify("日本語") == "account"
    name = transport.export_filename("A B", False, date(2026, 1, 2))
    assert name == "a-b_2026-01-02.bublex-account"
    (tmp_path / name).write_text("x")
    assert transport.unique_path(str(tmp_path), name).endswith("a-b_2026-01-02-2.bublex-account")
    enc = transport.export_filename("A B", True, date(2026, 1, 2))
    assert enc == "a-b_2026-01-02.bublex-account.enc"
