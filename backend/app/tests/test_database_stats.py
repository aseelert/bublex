"""GET /api/database/sqlite/stats: where the space goes (read-only, temp DB)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_db_stats.db")
for _s in ("", "-wal", "-shm"):
    if os.path.exists(_DB_PATH + _s):
        os.remove(_DB_PATH + _s)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.database import engine, init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _seed():
    with engine.begin() as c:
        c.execute(text("DELETE FROM note_images"))
        for i, (kind, size) in enumerate([("image", 5000), ("file", 20000), (None, 100)]):
            c.execute(
                text("INSERT INTO note_images (id, filename, mime_type, data, kind, size_bytes, original_filename) "
                     "VALUES (:id, :f, 'x/y', :d, :k, :s, :o)"),
                {"id": f"img{i}", "f": f"gen{i}", "d": b"x" * size, "k": kind, "s": size, "o": f"orig{i}.bin"},
            )


def test_stats_shape_and_attachments():
    _seed()
    r = client.get("/api/database/sqlite/stats")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["file"]["db"] > 0 and d["file"]["total_bytes"] >= d["file"]["db"]
    assert d["pages"]["page_size"] > 0 and d["pages"]["page_count"] > 0
    assert d["pages"]["freelist_bytes"] == d["pages"]["freelist_count"] * d["pages"]["page_size"]
    names = {t["name"] for t in d["tables"]}
    assert "notes" in names and "note_images" in names
    totals = [t["total_bytes"] for t in d["tables"]]
    assert totals == sorted(totals, reverse=True)
    for t in d["tables"]:
        assert t["total_bytes"] == t["table_bytes"] + t["index_bytes"]
        assert all("name" in i and "bytes" in i for i in t["indexes"])
    a = d["attachments"]
    assert a["count"] == 3 and a["total_bytes"] == 25100
    kinds = {k["kind"]: k for k in a["by_kind"]}
    assert kinds["image"]["count"] == 2 and kinds["file"]["bytes"] == 20000
    assert a["largest"][0]["id"] == "img1" and a["largest"][0]["name"] == "orig1.bin"
    assert all("data" not in row for row in a["largest"])
    assert set(d["folders"]) == {"vector_store", "backups", "migration_backups"}


def test_stats_is_read_only():
    _seed()
    with engine.connect() as c:
        before = c.execute(text("SELECT COUNT(*) FROM note_images")).scalar()
    client.get("/api/database/sqlite/stats")
    with engine.connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM note_images")).scalar() == before
