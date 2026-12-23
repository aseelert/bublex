"""Section based chunking, language-neutral metadata, keyword-only search while the embedding model
changed, per-model score thresholds and scalar filter pushdown into the vector search.

No Ollama and no real vector store: fakes only (plus one Milvus Lite file in a temp dir).
"""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "embedding_sections_model_switch.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.notes as notes_api  # noqa: E402
import app.api.search as search_api  # noqa: E402
import app.config as config  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import milvus_service as milvus_module  # noqa: E402
from app.services import embedding_queue as embedding_queue_module  # noqa: E402
from app.services import vector_state  # noqa: E402
from app.services.embedding_service import EmbeddingService  # noqa: E402
from app.services.milvus_service import MilvusService, build_filter_expr  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)


def _service() -> EmbeddingService:
    return EmbeddingService.__new__(EmbeddingService)  # no Ollama needed for chunking / metadata


# ---------------------------------------------------------------- chunking

def test_headings_are_kept_and_sections_become_chunks():
    text = "# Kickoff\n" + ("Alpha beta gamma. " * 20) + "\n\n## Risks\n" + ("Delta epsilon zeta. " * 20)
    chunks = _service().chunk_text(text)
    assert len(chunks) == 2
    assert chunks[0].startswith("# Kickoff\n") and chunks[1].startswith("## Risks\n")
    assert "\n" in chunks[0]  # line breaks are not flattened


def test_small_sections_are_joined_instead_of_becoming_their_own_vector():
    chunks = _service().chunk_text("# A\nshort\n\n# B\n" + ("body text " * 30))
    assert len(chunks) == 1
    assert "# A" in chunks[0] and "# B" in chunks[0]


def test_table_stays_in_one_chunk():
    table = "| Name | Role |\n| --- | --- |\n" + "\n".join(f"| Person {i} | Engineer |" for i in range(12))
    chunks = _service().chunk_text("## Team\nIntro line that is long enough to stand alone here. " * 3 + "\n\n" + table)
    holder = [c for c in chunks if "Person 0" in c]
    assert len(holder) == 1 and "Person 11" in holder[0] and "| --- | --- |" in holder[0]


def test_oversized_table_splits_by_rows_and_repeats_the_header():
    table = "| Name | Note |\n| --- | --- |\n" + "\n".join(f"| Row {i} | {'x' * 60} |" for i in range(40))
    chunks = _service().chunk_text(table, max_chars=500)
    assert len(chunks) > 1
    for chunk in chunks:
        assert len(chunk) <= 500
        assert chunk.startswith("| Name | Note |\n| --- | --- |")
    joined = "\n".join(chunks)
    assert all(f"| Row {i} |" in joined for i in range(40))  # no row lost


def test_long_section_repeats_its_heading_and_nothing_is_lost():
    paragraphs = [f"Paragraph {i}: " + ("word " * 60) for i in range(12)]
    chunks = _service().chunk_text("## Long\n" + "\n\n".join(paragraphs), max_chars=700)
    assert len(chunks) > 1
    assert all(len(c) <= 700 and c.startswith("## Long\n") for c in chunks)
    joined = "\n".join(chunks)
    assert all(f"Paragraph {i}:" in joined for i in range(12))


def test_single_huge_paragraph_is_split_with_overlap():
    words = [f"w{i}" for i in range(1500)]
    chunks = _service().chunk_text(" ".join(words), max_chars=600, overlap=100)
    assert len(chunks) > 3 and all(len(c) <= 600 for c in chunks)
    assert set(words) <= set(" ".join(chunks).split())
    assert chunks[0].split()[-1] in chunks[1].split()  # overlap


def test_code_block_is_not_cut_in_the_middle_when_it_fits():
    code = "```\nline 1\nline 2\nline 3\n```"
    chunks = _service().chunk_text("Intro paragraph. " * 12 + "\n\n" + code)
    assert any(code in c for c in chunks)


def test_images_are_replaced_and_empty_text_gives_no_chunks():
    assert _service().chunk_text("") == []
    chunks = _service().chunk_text("before ![x](data:image/png;base64," + "A" * 500 + ") after")
    assert "base64" not in chunks[0] and "[Image attached]" in chunks[0]


# ---------------------------------------------------------------- metadata / no truncation

def test_metadata_is_language_neutral_small_and_free_of_guessed_persons():
    service = _service()
    meta = service.build_metadata(
        title="T" * 400, account_name="Acme Retail", assigned_persons=["Alex Morgan"] * 30, tags=["t"] * 80,
        opportunities=["Deal"] * 50, account_persons=["Priya Nair"] * 50, location="on site, Berlin", due_date="2026-01-02",
    )
    assert len(meta) <= EmbeddingService.METADATA_BUDGET
    assert "Datum" not in meta and "Vor-Ort" not in meta
    assert meta.startswith("Title: ") and "Location: on site, Berlin" in meta and "Date: 2026-01-02" in meta


def test_full_chunk_with_metadata_is_never_truncated():
    service = _service()
    seen = []
    service.generate_embedding = lambda text: seen.append(text) or [0.0]
    chunk = "x" * 1100
    service.generate_note_embedding(
        title="T" * 300, content=chunk, account_name="A" * 300, assigned_persons=["P"] * 200,
        tags=["tag"] * 200, opportunities=["o"] * 200, account_persons=["q"] * 200, location="L" * 300, due_date="2026-01-02",
    )
    assert chunk in seen[0]
    assert len(seen[0]) <= EmbeddingService.MAX_CONTEXT_LENGTH


def test_names_in_the_text_are_not_turned_into_a_persons_field():
    service = _service()
    seen = []
    service.generate_embedding = lambda text: seen.append(text) or [0.0]
    service.generate_note_embedding(title="T", content="Alex arbeitet auch an dem Projekt. Person Priya is working.")
    assert "Persons:" not in seen[0]


# ---------------------------------------------------------------- per-model thresholds

def test_unknown_model_gets_the_global_defaults():
    t = config.score_thresholds("some-new-model")
    assert t == {"min": config.SEARCH_MIN_SCORE, "team": config.SEARCH_MIN_SCORE_TEAM, "margin": config.SEARCH_MEANING_MARGIN}


def test_thresholds_per_model_from_the_environment(monkeypatch):
    monkeypatch.setenv("SEARCH_SCORES_BY_MODEL", '{"Nomic-Embed-Text": {"min": 0.55, "margin": 0.1}, "bad": {"min": 7}}')
    t = config.score_thresholds("nomic-embed-text:latest")
    assert t["min"] == 0.55 and t["margin"] == 0.1 and t["team"] == config.SEARCH_MIN_SCORE_TEAM
    assert config.score_thresholds("bad")["min"] == config.SEARCH_MIN_SCORE  # out of range ignored
    assert config.score_thresholds("mxbai-embed-large")["min"] == config.SEARCH_MIN_SCORE


def test_invalid_json_falls_back_to_defaults(monkeypatch):
    monkeypatch.setenv("SEARCH_SCORES_BY_MODEL", "{not json")
    assert config.score_thresholds("anything")["min"] == config.SEARCH_MIN_SCORE


# ---------------------------------------------------------------- search: model switch and filter pushdown

class RecordingEmbedding:
    calls = 0

    def generate_embedding(self, text):
        RecordingEmbedding.calls += 1
        return [1.0] + [0.0] * 1023


class RecordingMilvus:
    calls = []
    hits = []

    def search(self, query_embedding, account_id=None, limit=10, output_fields=None, account_ids=None, **filters):
        RecordingMilvus.calls.append({"account_ids": account_ids, "limit": limit, **filters})
        return list(RecordingMilvus.hits)


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    RecordingEmbedding.calls = 0
    RecordingMilvus.calls = []
    RecordingMilvus.hits = []
    monkeypatch.setattr(search_api, "EmbeddingService", RecordingEmbedding)
    monkeypatch.setattr(search_api, "MilvusService", RecordingMilvus)
    monkeypatch.setattr(search_api, "configured_embedding_model", lambda: "new-model")
    monkeypatch.setattr(vector_state, "configured_embedding_model", lambda: "new-model")
    # the background worker records the model on every note it indexes; keep it equal to the fake one
    monkeypatch.setattr(embedding_queue_module, "configured_embedding_model", lambda: "new-model")
    # No background worker during these tests: _mark_indexed() drains the queue itself. drain() does not wait for a
    # note the worker thread is indexing right now; that run then recorded "new-model" (or re-queued the note) after
    # the test had set "old-model", and test_semantic_mode_also_falls_back_to_keywords_while_paused reached the vector
    # side now and then. The worker starts again on the next enqueue after the test (autostart is restored).
    monkeypatch.setattr(embedding_queue_module.embedding_queue, "autostart", False)
    embedding_queue_module.embedding_queue.stop()
    with SessionLocal() as db:  # notes of earlier tests must not leave the index in "old model" state
        db.query(Note).filter(Note.embedding_model.isnot(None)).update({"embedding_model": "new-model"})
        db.commit()
    yield
    # The test database is shared with other test files: leave no fake model names behind.
    with SessionLocal() as db:
        db.query(Note).filter(Note.embedding_model.in_(["new-model", "old-model"])).update(
            {"embedding_model": None, "embedding_status": None}, synchronize_session=False
        )
        db.commit()


def _account(name, **extra):
    return client.post("/api/accounts", json={"name": name, **extra}).json()["id"]


def _note(account_id, title, content=""):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": content})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _mark_indexed(note_id, model):
    # let the background worker finish the note first: otherwise it can record the configured model on it after
    # this line, and the "old model" state the test needs is gone (a timing flake on slow CI runners)
    embedding_queue_module.embedding_queue.drain(include_delayed=True)
    with SessionLocal() as db:
        db.query(Note).filter(Note.id == note_id).update({"embedding_status": "indexed", "embedding_model": model})
        db.commit()


def test_model_mismatch_runs_keyword_only_and_skips_the_vector_side():
    account = _account("Acme Retail")
    note = _note(account, "Renewal planning", "budget approved")
    _mark_indexed(note, "old-model")
    RecordingMilvus.hits = [{"note_id": 999999, "score": 0.99, "chunk_text": "vector only"}]
    response = client.get("/api/search", params={"query": "renewal", "account_ids": str(account)})
    assert response.status_code == 200
    rows = response.json()
    assert [r["note_id"] for r in rows] == [note] and rows[0]["match"] == "keyword"
    assert RecordingMilvus.calls == [] and RecordingEmbedding.calls == 0


def test_semantic_mode_also_falls_back_to_keywords_while_paused():
    account = _account("Bluefield Energy")
    note = _note(account, "Solar roadmap", "panels")
    _mark_indexed(note, "old-model")
    response = client.get("/api/search", params={"query": "solar", "account_ids": str(account), "search_type": "semantic"})
    assert [r["note_id"] for r in response.json()] == [note]
    assert RecordingMilvus.calls == []


def test_vector_side_comes_back_when_models_match():
    account = _account("Harbor Insurance")
    note = _note(account, "Policy review", "claims")
    _mark_indexed(note, "new-model")
    with SessionLocal() as db:
        assert vector_state.vector_search_paused(db) is False
    RecordingMilvus.hits = [{"note_id": note, "score": 0.9, "chunk_text": "claims"}]
    rows = client.get("/api/search", params={"query": "coverage", "account_ids": str(account)}).json()
    assert RecordingMilvus.calls and [r["note_id"] for r in rows] == [note]


def test_per_model_minimum_score_is_used_by_search(monkeypatch):
    monkeypatch.setenv("SEARCH_SCORES_BY_MODEL", '{"new-model": {"min": 0.8}}')
    account = _account("Strict Model Co")
    note = _note(account, "Quarterly numbers", "revenue")
    RecordingMilvus.hits = [{"note_id": note, "score": 0.7, "chunk_text": "revenue"}]
    assert client.get("/api/search", params={"query": "income", "account_ids": str(account), "search_type": "semantic"}).json() == []
    monkeypatch.setenv("SEARCH_SCORES_BY_MODEL", '{"new-model": {"min": 0.6}}')
    rows = client.get("/api/search", params={"query": "income", "account_ids": str(account), "search_type": "semantic"}).json()
    assert [r["note_id"] for r in rows] == [note]


def test_scalar_filters_are_pushed_into_the_vector_search():
    account = _account("Filter Co")
    _note(account, "Plain note", "text")
    client.get("/api/search", params={"query": "text", "account_ids": str(account)})
    assert RecordingMilvus.calls[-1]["is_archived"] is False
    assert RecordingMilvus.calls[-1]["is_personal"] is None  # an account was named: personal accounts allowed
    client.get("/api/search", params={"query": "text", "include_archived": "true"})
    assert RecordingMilvus.calls[-1]["is_archived"] is None
    assert RecordingMilvus.calls[-1]["is_personal"] is False  # cross-account without include_private
    client.get("/api/search", params={"query": "text", "include_private": "true"})
    assert RecordingMilvus.calls[-1]["is_personal"] is None


def test_build_filter_expr():
    assert build_filter_expr() is None
    assert build_filter_expr([3, 1], is_archived=False) == "account_id in [1,3] and is_archived == false"
    assert build_filter_expr(None, is_archived=True, is_personal=False) == "is_archived == true and is_personal == false"


# ---------------------------------------------------------------- real Milvus Lite: flags stored and filtered

@pytest.fixture
def lite(tmp_path, monkeypatch):
    monkeypatch.setattr(milvus_module.config, "MILVUS_DATA_PATH", str(tmp_path))
    monkeypatch.setattr(milvus_module, "MILVUS_COLLECTION_NAME", "scalar_filter_test")
    yield MilvusService()


def _vec(i):
    v = [0.0] * 1024
    v[i] = 1.0
    return v


def test_milvus_filters_archived_and_personal_in_the_expression(lite):
    for note_id, archived, personal, axis in ((1, False, False, 0), (2, True, False, 1), (3, False, True, 2)):
        lite.insert_embeddings(
            note_id=note_id, account_id=10 + note_id, is_archived=archived, is_personal=personal,
            chunks=[{"chunk_index": 0, "title": f"n{note_id}", "chunk_text": "x", "embedding": _vec(axis)}],
        )
    query = [1.0, 1.0, 1.0] + [0.0] * 1021
    ids = lambda **kw: {h["note_id"] for h in lite.search(query, limit=10, output_fields=["note_id"], **kw)}  # noqa: E731
    assert ids() == {1, 2, 3}
    assert ids(is_archived=False) == {1, 3}
    assert ids(is_archived=False, is_personal=False) == {1}
    assert lite.has_scalar_filter_fields() is True
