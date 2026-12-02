import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "prompt_library.db")
for _f in (_DB_PATH, _DB_PATH + "-journal"):
    if os.path.exists(_f):
        os.remove(_f)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.ai_settings import DEFAULT_SUMMARY_PROMPT  # noqa: E402

init_db()
client = TestClient(app)

SUMMARY = "Summarize for {account_name}. {lang_instruction}\n{context}"


def _create(**overrides):
    body = {"name": "Short summary", "application": "summary", "body": SUMMARY, **overrides}
    return client.post("/api/prompts", json=body)


def test_applications_expose_builtin_defaults_and_placeholders():
    apps = {a["key"]: a for a in client.get("/api/prompts/applications").json()}
    assert {"summary", "rewrite", "title"} <= set(apps)
    assert apps["summary"]["placeholders"] == ["account_name", "context", "lang_instruction"]
    assert apps["summary"]["builtin"][0]["body"] == DEFAULT_SUMMARY_PROMPT
    assert apps["title"]["languages"] == ["de", "en"]


def test_create_edit_duplicate_variant_and_delete():
    created = _create(model_hint="llama3.2", description="Concise").json()
    assert created["id"] and created["language"] is None and created["model_hint"] == "llama3.2"

    updated = client.put(f"/api/prompts/{created['id']}", json={"body": SUMMARY + "\nBe brief.", "language": "en"}).json()
    assert updated["language"] == "en" and updated["body"].endswith("Be brief.")

    de = client.post(f"/api/prompts/{created['id']}/duplicate", json={"language": "de"}).json()
    assert de["name"] == "Short summary" and de["language"] == "de"  # same logical prompt, other language

    copy = client.post(f"/api/prompts/{created['id']}/duplicate", json={}).json()
    assert copy["name"] == "Short summary (copy)"

    listed = client.get("/api/prompts", params={"application": "summary"}).json()
    assert {p["id"] for p in listed} >= {created["id"], de["id"], copy["id"]}

    assert client.delete(f"/api/prompts/{copy['id']}").status_code == 204
    assert client.delete(f"/api/prompts/{copy['id']}").status_code == 404


def test_validation_protects_required_placeholders():
    assert _create(name="Missing", body="No placeholders at all").status_code == 422
    assert "{context}" in _create(name="Missing2", body="{account_name} {lang_instruction}").json()["detail"]
    bad = _create(name="Unknown", body=SUMMARY + " {nope}")
    assert bad.status_code == 422 and "{nope}" in bad.json()["detail"]
    assert _create(name="Broken", body="{account_name").status_code == 422
    assert _create(name="Lang", language="fr").status_code == 422
    assert _create(name="App", application="bogus").status_code == 422
    assert _create(name="", body=SUMMARY).status_code == 422
    # rewrite is substituted verbatim: braces are free, only {content} is required
    assert client.post("/api/prompts", json={"name": "R", "application": "rewrite", "body": 'Fix {content} as JSON {"a": 1}'}).status_code == 201


def test_duplicate_names_are_rejected_per_application_and_language():
    assert _create(name="Unique").status_code == 201
    assert _create(name="unique").status_code == 422  # case-insensitive
    assert _create(name="Unique", language="de").status_code == 201  # other language = variant


def test_feature_flag_blocks_writes_but_not_reads():
    client.put("/api/admin/features/prompt_management", json={"enabled": False})
    try:
        assert _create(name="Blocked").status_code == 403
        assert client.get("/api/prompts").status_code == 200
    finally:
        client.put("/api/admin/features/prompt_management", json={"enabled": True})


def test_system_prompts_report_defaults_and_overwrites():
    from app.models.ai_settings import DEFAULT_SUMMARY_PROMPT
    rows = {r["field"]: r for r in client.get("/api/prompts/system").json()}
    assert rows["summary_prompt"]["application"] == "summary"
    assert rows["summary_prompt"]["default_body"] == DEFAULT_SUMMARY_PROMPT
    assert rows["summary_prompt"]["overwritten"] is False
    assert rows["title_prompt_de"]["language"] == "de"
    assert rows["manager_report_quick_prompts"]["application"] is None  # not a library application

    client.put("/api/ai-settings", json={"summary_prompt": "My own summary {account_name} {lang_instruction} {context}"})
    rows = {r["field"]: r for r in client.get("/api/prompts/system").json()}
    assert rows["summary_prompt"]["overwritten"] is True
    assert rows["summary_prompt"]["body"].startswith("My own summary")
    assert rows["summary_prompt"]["default_body"] == DEFAULT_SUMMARY_PROMPT

    apps = {a["key"]: a for a in client.get("/api/prompts/applications").json()}
    variant = apps["summary"]["builtin"][0]
    assert variant["customized"] is True and variant["default_body"] == DEFAULT_SUMMARY_PROMPT

    client.put("/api/ai-settings", json={"summary_prompt": DEFAULT_SUMMARY_PROMPT})  # restore default
    rows = {r["field"]: r for r in client.get("/api/prompts/system").json()}
    assert rows["summary_prompt"]["overwritten"] is False
