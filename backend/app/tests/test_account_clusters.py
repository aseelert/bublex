"""Cluster membership on account create/update/get/list (the clusters table always exists)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_clusters.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _cluster(name):
    response = client.post("/api/clusters", json={"name": name})
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


def test_clusters_are_set_changed_cleared_and_returned_by_get_and_list():
    c1, c2 = _cluster("Cluster A"), _cluster("Cluster B")
    created = client.post("/api/accounts", json={"name": "Clustered", "cluster_ids": [c1]})
    assert created.status_code == 201, created.text
    account_id = created.json()["id"]
    assert [c["id"] for c in created.json()["clusters"]] == [c1]

    updated = client.put(f"/api/accounts/{account_id}", json={"cluster_ids": [c1, c2]}).json()
    assert {c["id"] for c in updated["clusters"]} == {c1, c2}
    assert {c["id"] for c in client.get(f"/api/accounts/{account_id}").json()["clusters"]} == {c1, c2}
    listed = next(a for a in client.get("/api/accounts").json() if a["id"] == account_id)
    assert {c["id"] for c in listed["clusters"]} == {c1, c2}

    cleared = client.put(f"/api/accounts/{account_id}", json={"cluster_ids": []}).json()
    assert cleared["clusters"] == []


def test_unknown_cluster_ids_are_rejected_instead_of_silently_ignored():
    created = client.post("/api/accounts", json={"name": "Bad cluster", "cluster_ids": [987654]})
    assert created.status_code == 400 and "987654" in created.text
    assert all(a["name"] != "Bad cluster" for a in client.get("/api/accounts").json())

    account_id = client.post("/api/accounts", json={"name": "Good account"}).json()["id"]
    rejected = client.put(f"/api/accounts/{account_id}", json={"cluster_ids": [987654]})
    assert rejected.status_code == 400
