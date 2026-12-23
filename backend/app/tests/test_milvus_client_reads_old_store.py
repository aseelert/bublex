"""Issue #106: a ``milvus_lite.db`` written by the ORM-style PyMilvus API (Bublex up to 2.4) still opens.

The old file is made in a child process with the old calls (``connections`` / ``Collection``), exactly the schema
and index the old ``MilvusService`` and ``DocumentVectors`` created. The ORM API warns there (pytest.ini turns the
warning into an error in this process, so it must not run here). Then the new MilvusClient code reads, searches,
writes and deletes in that file.
"""
import os
import subprocess
import sys
import textwrap

import pytest

from app.services import milvus_service as milvus_module
from app.services.document_vectors import COLLECTION as DOCS, DocumentVectors
from app.services.milvus_service import MilvusService

DIM = 8

_OLD_STORE = textwrap.dedent('''
    import sys, warnings
    warnings.simplefilter("ignore")
    from pymilvus import Collection, CollectionSchema, DataType, FieldSchema, connections
    DIM = int(sys.argv[2])
    connections.connect(alias="default", uri=sys.argv[1])
    V = lambda name, n: FieldSchema(name=name, dtype=DataType.VARCHAR, max_length=n)
    fields = [
        FieldSchema(name="id", dtype=DataType.INT64, is_primary=True, auto_id=False),
        FieldSchema(name="account_id", dtype=DataType.INT64), FieldSchema(name="note_id", dtype=DataType.INT64),
        FieldSchema(name="chunk_index", dtype=DataType.INT64), V("title", 512), V("chunk_text", 8192),
        V("account_name", 256), V("account_persons", 2048), V("assigned_persons", 1024), V("tags", 1024),
        V("opportunities", 2048), V("created_at", 64), V("updated_at", 64),
        FieldSchema(name="is_archived", dtype=DataType.BOOL), FieldSchema(name="is_personal", dtype=DataType.BOOL),
        FieldSchema(name="embedding", dtype=DataType.FLOAT_VECTOR, dim=DIM),
    ]
    notes = Collection("notes_embeddings_v2", CollectionSchema(fields, "Notes embeddings collection"))
    notes.create_index("embedding", {"metric_type": "IP", "index_type": "IVF_FLAT", "params": {"nlist": 128}})
    notes.load()
    unit = lambda i: [1.0 if j == i else 0.0 for j in range(DIM)]
    notes.insert([[10000, 20000], [7, 7], [1, 2], [0, 0], ["Kickoff", "Renewal"], ["kickoff text", "renewal text"],
                  ["Acme Retail"] * 2, [""] * 2, [""] * 2, [""] * 2, [""] * 2, ["2026-01-01"] * 2, ["2026-01-02"] * 2,
                  [False, False], [False, True], [unit(0), unit(1)]])
    notes.flush()
    docs = Collection("personal_documents_v1", CollectionSchema([
        FieldSchema(name="id", dtype=DataType.INT64, is_primary=True, auto_id=True),
        V("doc_key", 64), V("source", 16), FieldSchema(name="account_id", dtype=DataType.INT64),
        FieldSchema(name="chunk_index", dtype=DataType.INT64), V("title", 512), V("modified", 16), V("chunk_text", 8192),
        FieldSchema(name="embedding", dtype=DataType.FLOAT_VECTOR, dim=DIM),
    ], "Personal sources: document passages"))
    docs.create_index("embedding", {"metric_type": "IP", "index_type": "IVF_FLAT", "params": {"nlist": 128}})
    docs.load()
    docs.insert([["k1"], ["wiki"], [0], [0], ["Pricing"], ["2026-03-01"], ["pricing page"], [unit(2)]])
    docs.flush()
    connections.disconnect("default")
''')


@pytest.fixture
def old_store(tmp_path, monkeypatch):
    milvus_module.close_clients()
    path = tmp_path / "milvus_lite.db"
    # the child starts its own Milvus Lite server: it needs the writable HOME of the test run as well (conftest.py)
    env = {**os.environ, "HOME": os.environ.get("BUBLEX_TEST_MILVUS_HOME") or os.environ.get("HOME", "")}
    done = subprocess.run([sys.executable, "-c", _OLD_STORE, str(path), str(DIM)], capture_output=True, text=True,
                          timeout=180, env=env)
    assert done.returncode == 0, done.stderr[-2000:]
    monkeypatch.setattr(milvus_module.config, "MILVUS_DATA_PATH", str(tmp_path))
    monkeypatch.setattr(milvus_module, "MILVUS_COLLECTION_NAME", "notes_embeddings_v2")
    monkeypatch.setattr(MilvusService, "__init__", _init_with_dim)
    yield path
    milvus_module.close_clients()


def _init_with_dim(self):
    self.collection_name = "notes_embeddings_v2"
    self.embedding_dimension = DIM
    self._schema_fields = set()


def _unit(i):
    return [1.0 if j == i else 0.0 for j in range(DIM)]


def test_notes_collection_of_the_orm_api_opens_searches_and_takes_new_vectors(old_store):
    service = MilvusService()
    status = service.vector_status()
    assert status["exists"] and status["chunks"] == 2 and "error" not in status
    assert service.has_scalar_filter_fields() is True  # schema read intact, nothing dropped or recreated
    hits = service.search(_unit(1), limit=2, output_fields=["note_id", "title"])
    assert hits[0]["note_id"] == 2 and hits[0]["title"] == "Renewal" and hits[0]["score"] == pytest.approx(1.0)
    assert [h["note_id"] for h in service.search(_unit(1), limit=2, output_fields=["note_id"], is_personal=False)] == [1]
    assert service.has_embeddings([1, 2, 3]) == {1, 2}

    service.insert_embeddings(3, 7, [{"chunk_index": 0, "title": "New", "chunk_text": "new", "embedding": _unit(3)}])
    assert service.count_chunks() == 3
    service.delete_embedding(1)
    assert sorted(service.list_note_ids()) == [2, 3]


def test_document_passages_of_the_orm_api_open(old_store):
    vectors = DocumentVectors(uri=str(old_store), embed=lambda text: _unit(2), chunks=lambda text: [text], dimension=DIM)
    assert vectors.count(source="wiki") == 1
    hits = vectors.search_all("pricing", source="wiki")
    assert hits and hits[0]["title"] == "Pricing" and hits[0]["key"] == "k1"
    assert DOCS in milvus_module.get_client(str(old_store)).list_collections()
