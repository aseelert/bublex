"""POST /api/import/csv takes the uploaded legacy wide-format file (no hardcoded path)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_csv_import.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)

SAMPLE = (
    "Account,Regionale Zuordnung,Cross-Manager,TSL,ATL,Data Platform Seller,AI Tech,BA Tech,Data Tech,Security Tech,Architect\n"
    "Csv Import Acme,Industrial,Csv Jane,Csv John,N.N.,N.N.,N.N.,N.N.,N.N.,N.N.,Csv Maria\n"
    "Csv Import Globex,Finance,Csv Jane,N.N.,N.N.,N.N.,N.N.,N.N.,N.N.,N.N.,N.N.\n"
    "Total,,,,,,,,,,\n"
)


def _upload(content: bytes):
    return client.post("/api/import/csv", files={"file": ("accounts.csv", content, "text/csv")})


def test_uploaded_csv_creates_accounts_and_people_and_a_second_run_creates_nothing_new():
    first = _upload(("﻿" + SAMPLE).encode("utf-8"))  # Excel adds a BOM
    assert first.status_code == 200, first.text
    stats = first.json()["statistics"]
    assert stats["accounts_created"] == 2 and stats["accounts_updated"] == 0
    assert stats["persons_created"] == 3

    names = {a["name"] for a in client.get("/api/accounts", params={"limit": 500}).json()}
    assert {"Csv Import Acme", "Csv Import Globex"} <= names

    second = _upload(SAMPLE.encode("utf-8"))
    assert second.status_code == 200
    stats = second.json()["statistics"]
    assert stats["accounts_created"] == 0 and stats["accounts_updated"] == 2 and stats["persons_created"] == 0


def test_empty_and_oversized_uploads_are_rejected_and_a_file_is_required():
    assert _upload(b"  \n").status_code == 400
    assert _upload(b"x" * (5 * 1024 * 1024 + 10)).status_code == 413
    assert client.post("/api/import/csv").status_code == 422
