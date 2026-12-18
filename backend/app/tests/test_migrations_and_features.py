import glob
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "migrations_features.db")
for _f in glob.glob(_DB_PATH + "*") + glob.glob(os.path.join(tempfile.gettempdir(), "migration-backups", "migrations_features*")):
    os.remove(_f)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app.database import engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.migrations import migration_status, run_migrations  # noqa: E402
from app.migrations.base import Migration  # noqa: E402
from app.migrations.registry import MIGRATIONS  # noqa: E402

init_db()
client = TestClient(app)


def _tmp_engine(name):
    path = os.path.join(tempfile.gettempdir(), name)
    if os.path.exists(path):
        os.remove(path)
    return create_engine(f"sqlite:///{path}")


def test_fresh_database_applies_every_migration_and_audits_ok():
    status = migration_status(engine)
    assert status["state"] == "ok"
    assert [m["id"] for m in status["migrations"]] == [m.id for m in MIGRATIONS]
    assert all(m["state"] == "applied" and m["applied_at"] for m in status["migrations"])
    assert status["backend"]["version"]
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM feature_flags")).scalar() == 0


def test_upgrade_of_existing_install_keeps_data_and_takes_a_backup():
    client.post("/api/accounts", json={"name": "Existing Customer"})
    with engine.begin() as conn:  # simulate an install from before migration tracking
        conn.execute(text("DROP TABLE schema_migrations"))
        conn.execute(text("DROP TABLE feature_flags"))

    result = run_migrations(engine)

    assert result["failed"] is None
    assert result["applied"] == [m.id for m in MIGRATIONS]
    assert result["backup"] and os.path.exists(result["backup"])
    assert "Existing Customer" in [a["name"] for a in client.get("/api/accounts", params={"limit": 1000}).json()]
    assert migration_status(engine)["state"] == "ok"
    # running again is a no-op
    assert run_migrations(engine) == {"applied": [], "failed": None, "backup": None}


def test_failed_migration_is_recorded_stops_the_run_and_can_be_retried():
    eng = _tmp_engine("migration_failure.db")
    calls = {"n": 0}

    def ok(conn):
        conn.execute(text("CREATE TABLE IF NOT EXISTS a (id INTEGER)"))

    def flaky(conn):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("boom")
        conn.execute(text("CREATE TABLE IF NOT EXISTS b (id INTEGER)"))

    def never(conn):
        conn.execute(text("CREATE TABLE IF NOT EXISTS c (id INTEGER)"))

    migrations = [Migration("0001_a", "a", ok), Migration("0002_flaky", "flaky", flaky), Migration("0003_c", "c", never)]

    first = run_migrations(eng, migrations)
    assert first["applied"] == ["0001_a"] and first["failed"] == "0002_flaky"
    status = migration_status(eng, migrations)
    assert status["state"] == "failed"
    assert [m["state"] for m in status["migrations"]] == ["applied", "failed", "pending"]
    assert "boom" in status["migrations"][1]["error"]

    second = run_migrations(eng, migrations)
    assert second["applied"] == ["0002_flaky", "0003_c"] and second["failed"] is None
    assert migration_status(eng, migrations)["state"] == "ok"


def test_status_flags_edited_scripts_and_databases_ahead_of_the_code():
    eng = _tmp_engine("migration_drift.db")
    migrations = [Migration("0001_a", "a", lambda conn: conn.execute(text("SELECT 1")))]
    run_migrations(eng, migrations)

    with eng.begin() as conn:
        conn.execute(text("UPDATE schema_migrations SET checksum = 'deadbeef' WHERE id = '0001_a'"))
    assert migration_status(eng, migrations)["state"] == "drift"

    with eng.begin() as conn:
        conn.execute(text("UPDATE schema_migrations SET checksum = :c WHERE id = '0001_a'"),
                     {"c": migration_status(eng, migrations)["migrations"][0]["checksum_expected"]})
        conn.execute(text("INSERT INTO schema_migrations (id, status) VALUES ('0099_from_the_future', 'applied')"))
    status = migration_status(eng, migrations)
    assert status["state"] == "ahead" and status["unknown"][0]["id"] == "0099_from_the_future"


def test_admin_migration_endpoints():
    status = client.get("/api/admin/migrations").json()
    assert status["state"] == "ok" and status["expected_latest"] == MIGRATIONS[-1].id
    retry = client.post("/api/admin/migrations/run").json()
    assert retry["result"]["applied"] == [] and retry["status"]["state"] == "ok"
    assert client.get("/api/admin/version").json()["version"]


def test_feature_flags_defaults_overrides_and_reset():
    features = {f["key"]: f for f in client.get("/api/admin/features").json()}
    assert features["ai_activity_from_note"]["enabled"] is True
    assert features["ai_activity_from_note"]["overridden"] is False

    off = client.put("/api/admin/features/ai_activity_from_note", json={"enabled": False}).json()
    assert off["enabled"] is False and off["overridden"] is True
    on = client.put("/api/admin/features/ai_activity_from_note", json={"enabled": True}).json()
    assert on["enabled"] is True and on["overridden"] is False  # back to default = override removed
    assert client.put("/api/admin/features/nope", json={"enabled": True}).status_code == 404


def test_every_feature_has_a_known_area():
    """Settings → Admin → Features shows one tab per area: a feature without a known area would land in "Other"."""
    from app.features import AREAS, FEATURES

    assert [f.key for f in FEATURES if f.area not in AREAS] == []
    assert {f.area for f in FEATURES} == set(AREAS)  # no empty tab either
    listed = client.get("/api/admin/features").json()
    assert all(f["area"] in AREAS for f in listed)
    assert next(f for f in listed if f["key"] == "ai")["area"] == "ai"
    assert next(f for f in listed if f["key"] == "goal_review")["area"] == "goals"


def test_frontend_knows_every_feature_area():
    """The tab labels live in the frontend (featureAreas.ts); a new area here needs a tab there."""
    from app.features import AREAS

    path = os.path.join(os.path.dirname(__file__), "..", "..", "..", "frontend", "src", "utils", "settings", "featureAreas.ts")
    source = open(path, encoding="utf-8").read()
    for area_id, label in AREAS.items():
        assert f"id: '{area_id}'" in source, area_id
        assert f"label: '{label}'" in source, label


def test_disabled_features_are_enforced_by_the_api():
    note = client.post(
        f"/api/accounts/{client.post('/api/accounts', json={'name': 'Flag Acct'}).json()['id']}/notes",
        json={"title": "n", "content": "c", "tags": []},
    ).json()

    client.put("/api/admin/features/ai_activity_from_note", json={"enabled": False})
    assert client.post("/api/ai/suggest-activity", json={"note_id": note["id"]}).status_code == 403
    client.put("/api/admin/features/ai_activity_from_note", json={"enabled": True})

    client.put("/api/admin/features/accountless_activities", json={"enabled": False})
    assert client.post("/api/action-items", json={"title": "x"}).status_code == 400
    assert client.post("/api/action-items", json={"title": "x", "account_id": note["account_id"]}).status_code == 201
    client.put("/api/admin/features/accountless_activities", json={"enabled": True})
    assert client.post("/api/action-items", json={"title": "x"}).status_code == 201
