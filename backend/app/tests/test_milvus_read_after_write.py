"""Issue #97: in Milvus Lite a flushed insert is sometimes readable only a moment later.

Measured with a script that creates fresh collections and runs delete -> insert -> flush -> query (180 reads per
run): 7 reads found nothing, all of them visible 0.1 s later; with consistency level "Strong" 21 missed, without
the delete 15 missed. Searches miss the same way (2 to 4 of 80 under load); deletes were always visible at once.
So the cause is not the consistency level and not a race with the delete: the row needs one more round trip.

The app was affected too: the check at the end of insert_embeddings() raised "Insertion appeared to succeed but no
chunks found", the embedding queue marked the note failed and embedded it again 30 seconds later, although its
vectors were stored. Now every insert waits until its rows can be read (``wait_until_visible``). These tests use a
fake client that shows the rows only on a later read, so they do not depend on timing.
"""
from app.services import milvus_service as milvus_module
from app.services.milvus_service import MilvusService, wait_until_visible


class _LateClient:
    """Rows written by insert() appear to query() only after ``late`` more reads."""

    def __init__(self, late=2):
        self.late = late
        self.rows = []
        self.reads = 0

    def has_collection(self, name):
        return True

    def describe_collection(self, name):
        fields = [{"name": n, "type": None, "params": {}} for n in milvus_module.REQUIRED_FIELDS]
        fields += [{"name": "is_archived", "type": None, "params": {}}, {"name": "is_personal", "type": None, "params": {}}]
        return {"fields": fields}

    def load_collection(self, name):
        pass

    def delete(self, name, filter):
        self.rows = [r for r in self.rows if f"note_id == {r['note_id']}" != filter]

    def insert(self, name, rows):
        self.rows += rows
        self.pending = self.late

    def flush(self, name):
        pass

    def query(self, name, filter, output_fields, limit=None):
        self.reads += 1
        if getattr(self, "pending", 0) > 0:
            self.pending -= 1
            return []
        return [{"id": r["id"]} for r in self.rows][: limit or None]


def test_wait_until_visible_retries_until_the_rows_can_be_read():
    client = _LateClient(late=3)
    client.insert("c", [{"id": 1, "note_id": 1}])
    assert wait_until_visible(client, "c", "id in [1]", 1, timeout=2.0) is True
    assert client.reads == 4  # three empty reads, then the row


def test_wait_until_visible_gives_up_after_the_timeout_without_raising():
    client = _LateClient(late=10_000)
    client.insert("c", [{"id": 1, "note_id": 1}])
    assert wait_until_visible(client, "c", "id in [1]", 1, timeout=0.05) is False


def test_insert_embeddings_succeeds_when_the_rows_show_up_late(monkeypatch):
    client = _LateClient(late=2)
    service = MilvusService()
    monkeypatch.setattr(service, "_connect_lite", lambda: client)
    monkeypatch.setattr(milvus_module, "ensure_loaded", lambda *a: None)
    service.embedding_dimension = 4
    # Before the fix this raised "Insertion appeared to succeed but no chunks found for note 7 after insertion".
    service.insert_embeddings(7, 1, [{"chunk_index": 0, "title": "t", "chunk_text": "x", "embedding": [1.0, 0, 0, 0]}])
    assert [r["id"] for r in client.rows] == [70000]
