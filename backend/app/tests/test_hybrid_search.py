"""Hybrid search: FTS5 index, rank fusion, cosine scoring and the legacy-collection path.

No Ollama needed: embeddings come from a deterministic fake (a bag of concept hashes), and the
vector side is either an in-memory fake of MilvusService or a real Milvus Lite file in a temp dir.
"""
import math
import os
import random
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "hybrid_search.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

import app.api.notes as notes_api  # noqa: E402
import app.api.search as search_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import milvus_service as milvus_module  # noqa: E402
from app.services.fts_service import build_match_query, ensure_fts, fts_search, rebuild_fts  # noqa: E402
from app.services.hybrid_search import reciprocal_rank_fusion  # noqa: E402
from app.services.milvus_service import MilvusService, normalize_vector, similarity_score  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)

DIM = 1024
# Words that mean the same thing to the fake embedder (stand-in for a real model's synonymy).
SYNONYMS = {"extension": "renewal", "extended": "renewal", "prolongation": "renewal", "contract": "agreement"}


def fake_embed(text_value: str):
    """Deterministic 'embedding': each concept word adds a hash-seeded random unit direction."""
    vector = [0.0] * DIM
    for word in text_value.lower().replace(".", " ").split():
        concept = SYNONYMS.get(word.strip(",!?"), word.strip(",!?"))
        rng = random.Random(concept)
        direction = [rng.gauss(0, 1) for _ in range(DIM)]
        vector = [a + b for a, b in zip(vector, direction)]
    return vector


class FakeEmbeddingService:
    fail = False

    def generate_embedding(self, text_value):
        if FakeEmbeddingService.fail:
            raise RuntimeError("ollama is down")
        return fake_embed(text_value)


class FakeMilvus:
    """In-memory stand-in for MilvusService.search (same result shape and cosine scoring)."""

    chunks = []  # (note_id, account_id, text)

    def search(self, query_embedding, account_id=None, limit=10, output_fields=None, account_ids=None, **_filters):
        query = normalize_vector(query_embedding)
        hits = []
        for note_id, account, chunk in FakeMilvus.chunks:
            if account_ids and account not in account_ids:
                continue
            vector = normalize_vector(fake_embed(chunk))
            score = similarity_score(sum(a * b for a, b in zip(query, vector)))
            hits.append({"note_id": note_id, "score": score, "distance": 1 - score, "chunk_text": chunk})
        hits.sort(key=lambda hit: hit["score"], reverse=True)
        return hits[:limit]


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    FakeEmbeddingService.fail = False
    monkeypatch.setattr(search_api, "EmbeddingService", FakeEmbeddingService)
    monkeypatch.setattr(search_api, "MilvusService", FakeMilvus)


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _note(account_id, title, content="", tags=(), vectorize=True, **extra):
    response = client.post(
        f"/api/accounts/{account_id}/notes",
        json={"title": title, "content": content, "tags": list(tags), **extra},
    )
    assert response.status_code == 201, response.text
    note = response.json()
    if vectorize:
        FakeMilvus.chunks.append((note["id"], account_id, f"{title}. {content}"))
    return note["id"]


def _search(account_id, query, mode="hybrid", **params):
    response = client.get("/api/search", params={"query": query, "account_ids": str(account_id), "search_type": mode, **params})
    assert response.status_code == 200, response.text
    return [row["note_id"] for row in response.json()]


# ---------------------------------------------------------------- FTS index

def test_fts_matches_german_compounds_dotted_product_names_prefixes_and_umlauts():
    account = _account("FTS Account")
    compound = _note(account, "Datenbankmigration Q3", "Wir planen die Umstellung der Datenbank.")
    product = _note(account, "Pilot", "Customer wants nimbus.data for the lakehouse.")
    umlaut = _note(account, "Büro Treffen", "Besprechung im Büro München.")
    ids = {compound, product, umlaut}

    def found(query):
        return {nid for nid, _ in (fts_search(SessionLocal(), query, note_ids=ids) or [])}

    assert found("Migration") == {compound}          # compound member, not a prefix
    assert found("Datenb") == {compound}             # prefix
    assert found("DATENBANK") == {compound}          # case-insensitive
    assert found("nimbus.data") == {product}        # dotted name, verbatim
    assert found("nimbus data") == {product}        # separated words still find the dotted name
    assert found("nimbu") == {product}              # prefix of a dotted name
    assert found("München") == {umlaut}


def test_fts_ranks_title_hits_above_content_hits():
    account = _account("FTS Rank")
    in_content = _note(account, "Weekly sync", "We talked about zebrafish briefly.")
    in_title = _note(account, "Zebrafish review", "Nothing else.")
    ranked = [nid for nid, _ in fts_search(SessionLocal(), "zebrafish", note_ids={in_content, in_title})]
    assert ranked == [in_title, in_content]


def test_build_match_query_drops_short_and_filler_words_and_quotes_terms():
    assert build_match_query("What did we decide about nimbus.data?") == '"decide" OR "nimbus.data"'
    assert build_match_query('say "hi" to Orbit2') == '"say" OR "Orbit2"'
    assert build_match_query("is it on?") is None  # nothing usable: callers fall back to LIKE
    assert build_match_query("") is None
    assert build_match_query('a"b"c') == '"a""b""c"'  # embedded quotes are escaped, never break the MATCH syntax


def test_fts_stays_in_sync_through_rest_write_paths():
    account = _account("FTS Sync")
    note_id = _note(account, "Alpha kickoff", "initial text", tags=["Orbit2"])

    def hits(query):
        return {nid for nid, _ in (fts_search(SessionLocal(), query, note_ids={note_id}) or [])}

    assert hits("kickoff") == {note_id} and hits("Orbit2") == {note_id}

    response = client.put(f"/api/notes/{note_id}", json={"title": "Bravo status", "content": "changed words", "tags": ["nimbus.ai"]})
    assert response.status_code == 200, response.text
    assert hits("kickoff") == set() and hits("initial") == set()
    assert hits("Bravo") == {note_id} and hits("changed") == {note_id}
    assert hits("Orbit2") == set() and hits("nimbus.ai") == {note_id}

    assert client.delete(f"/api/notes/{note_id}").status_code in (200, 204)
    with SessionLocal() as db:
        assert db.execute(text("SELECT count(*) FROM notes_fts WHERE rowid = :i"), {"i": note_id}).scalar() == 0


def test_rebuild_fts_repairs_drift_and_ensure_is_idempotent():
    account = _account("FTS Rebuild")
    note_id = _note(account, "Driftcheck", "marker content", tags=["tagged"])
    with SessionLocal() as db:
        db.execute(text("DELETE FROM notes_fts WHERE rowid = :i"), {"i": note_id})
        db.commit()
        assert fts_search(db, "Driftcheck", note_ids={note_id}) == []
        assert ensure_fts(db) is True  # second run: table and triggers exist, nothing is duplicated
        assert rebuild_fts(db) >= 1
        db.commit()
        assert [nid for nid, _ in fts_search(db, "Driftcheck", note_ids={note_id})] == [note_id]
        assert [nid for nid, _ in fts_search(db, "tagged", note_ids={note_id})] == [note_id]


# ---------------------------------------------------------------- fusion

def test_rrf_rewards_agreement_and_is_deterministic():
    fused = reciprocal_rank_fusion([[1, 2, 3], [3, 2, 9]], k=60)
    assert [item for item, _ in fused] == [3, 2, 1, 9]  # 3: ranks 3+1, 2: ranks 2+2 (a hair lower); 1 and 9 are single hits
    assert fused[0][1] == pytest.approx(1 / 63 + 1 / 61)
    assert reciprocal_rank_fusion([[5, 5, 6]], k=10)[0] == (5, pytest.approx(1 / 11))  # duplicates count once
    assert reciprocal_rank_fusion([[], []]) == []


# ---------------------------------------------------------------- endpoint

def test_hybrid_merges_keyword_and_semantic_hits_and_ranks_agreement_first():
    account = _account("Hybrid Merge")
    both = _note(account, "Renewal planning", "The renewal of the agreement is open.")
    semantic_only = _note(account, "Prolongation talk", "Customer asked about an extension of the contract.")
    keyword_only = _note(account, "Kitchen", "renewal and agreement appear here among unrelated lunch plans pasta pizza salad soup")
    one_word = _note(account, "Canteen", "renewal appears here once among unrelated lunch plans pasta pizza salad soup")
    noise = _note(account, "Unrelated", "football results and weather")

    results = _search(account, "renewal agreement")
    assert results[0] == both
    assert semantic_only in results           # found by meaning although no query word occurs in it
    assert keyword_only in results            # found by keyword (all words)
    assert one_word not in results            # other notes contain every word, so one of two is not enough
    assert noise not in results

    # the existing modes keep working and keep their own semantics
    assert semantic_only in _search(account, "renewal agreement", mode="semantic")
    assert _search(account, "renewal agreement", mode="fulltext")[0] == both


def test_hybrid_is_not_worse_than_semantic_on_the_expected_top_hit():
    account = _account("Hybrid Regression")
    expected = {
        "extension of contract": _note(account, "Contract prolongation", "extension of contract agreed"),
        "pasta pizza": _note(account, "Lunch", "pasta pizza salad"),
        "football weather": _note(account, "Sports", "football weather report"),
    }
    for query, note_id in expected.items():
        semantic = _search(account, query, mode="semantic")
        hybrid = _search(account, query, mode="hybrid")
        assert semantic[0] == note_id
        assert hybrid[0] == note_id
        assert set(semantic[:1]) <= set(hybrid)


def test_hybrid_falls_back_to_keywords_when_embeddings_fail():
    account = _account("Hybrid Offline")
    note_id = _note(account, "Lakehouse sizing", "nimbus.data sizing for 40 TB", vectorize=False)
    FakeEmbeddingService.fail = True
    assert _search(account, "nimbus.data") == [note_id]
    assert _search(account, "sizing lakehouse") == [note_id]


def test_hybrid_uses_like_matching_for_queries_fts_cannot_handle():
    account = _account("Hybrid Short")
    note_id = _note(account, "IT roadmap", "short query words only", vectorize=False)
    FakeEmbeddingService.fail = True
    assert _search(account, "IT") == [note_id]  # 2 characters: no trigram, LIKE fallback


def test_hybrid_respects_filters_archive_and_accounts():
    account = _account("Hybrid Filters")
    other = _account("Hybrid Filters Other")
    active = _note(account, "Roadmap alpha", "frobnicate the widget", tags=["keep"])
    untagged = _note(account, "Roadmap beta", "frobnicate the widget")
    archived = _note(account, "Roadmap gamma", "frobnicate the widget")
    foreign = _note(other, "Roadmap delta", "frobnicate the widget")
    assert client.put(f"/api/notes/{archived}/archive").status_code == 200

    results = _search(account, "frobnicate")
    assert set(results) == {active, untagged}
    assert foreign not in results and archived not in results
    assert _search(account, "frobnicate", tags="keep") == [active]
    assert archived in _search(account, "frobnicate", include_archived="true")
    assert set(_search(account, "frobnicate", limit=1)) <= {active, untagged} and len(_search(account, "frobnicate", limit=1)) == 1


def test_hybrid_is_the_default_search_type():
    account = _account("Hybrid Default")
    note_id = _note(account, "Default mode probe", "zxqv content", vectorize=False)
    FakeEmbeddingService.fail = True
    response = client.get("/api/search", params={"query": "zxqv", "account_ids": str(account)})
    assert [row["note_id"] for row in response.json()] == [note_id]


# ---------------------------------------------------------------- admin

def test_admin_search_status_and_fts_rebuild(monkeypatch):
    monkeypatch.setattr(MilvusService, "vector_status", lambda self: {"collection": "x", "legacy_exists": False})
    status = client.get("/api/admin/search/status").json()
    assert status["fts"]["available"] is True
    assert status["fts"]["indexed_notes"] == status["fts"]["notes"]
    assert status["vector"]["collection"] == "x"

    with SessionLocal() as db:
        db.execute(text("DELETE FROM notes_fts"))
        db.commit()
    rebuilt = client.post("/api/admin/search/rebuild-fts").json()
    assert rebuilt["indexed_notes"] == status["fts"]["notes"]


# ---------------------------------------------------------------- Milvus Lite (real file, fake vectors)

@pytest.fixture
def lite(tmp_path, monkeypatch):
    milvus_module.close_clients()
    monkeypatch.setattr(milvus_module.config, "MILVUS_DATA_PATH", str(tmp_path))
    yield MilvusService()
    milvus_module.close_clients()


_LEGACY_COLUMNS = list(milvus_module._COLUMNS) + ["embedding"]


class _LegacyCollection:
    """The pre-change collection, written through MilvusClient: column lists in, rows out."""

    name = "notes_embeddings"

    def __init__(self, client):
        self.client = client

    def insert(self, columns):
        self.client.insert(self.name, milvus_module.columns_to_rows(_LEGACY_COLUMNS, columns))

    def flush(self):
        self.client.flush(self.name)


def _legacy_collection():
    """Create the pre-change collection exactly as the old code did: L2 metric, un-normalized vectors."""
    from pymilvus import DataType, MilvusClient

    client = milvus_module.get_client()
    schema = MilvusClient.create_schema(auto_id=False, enable_dynamic_field=False)
    schema.add_field("id", DataType.INT64, is_primary=True)
    for name in ("account_id", "note_id", "chunk_index"):
        schema.add_field(name, DataType.INT64)
    for name, length in (("title", 512), ("chunk_text", 8192), ("account_name", 256), ("account_persons", 2048),
                         ("assigned_persons", 1024), ("tags", 1024), ("opportunities", 2048), ("created_at", 64),
                         ("updated_at", 64)):
        schema.add_field(name, DataType.VARCHAR, max_length=length)
    schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=DIM)
    client.create_collection("notes_embeddings", schema=schema,
                             index_params=milvus_module.ivf_index(client, metric="L2"))
    return _LegacyCollection(client)


def test_startup_tolerates_the_legacy_collection_and_copy_carries_it_over(lite):
    legacy = _legacy_collection()
    texts = {1: "renewal of the agreement", 2: "pasta pizza salad"}
    rows = [
        [note_id * 10000 for note_id in texts], [7, 7], list(texts), [0, 0],
        ["t1", "t2"], list(texts.values()), ["Acme", "Acme"], ["", ""], ["", ""], ["", ""], ["", ""],
        ["2026-01-01", "2026-01-01"], ["2026-01-02", "2026-01-02"],
        [[v * 3.0 for v in fake_embed(chunk)] for chunk in texts.values()],  # deliberately not unit length
    ]
    legacy.insert(rows)
    legacy.flush()

    service = MilvusService()
    status = service.vector_status()  # must not create or alter anything, and must not raise
    assert status["legacy_exists"] and status["legacy_chunks"] == 2 and not status["exists"]
    assert service.search(fake_embed("renewal"), limit=3) == []  # empty v2 collection created lazily, no crash
    assert service.vector_status()["legacy_chunks"] == 2  # legacy untouched by startup/search

    result = service.copy_legacy()
    assert (result["copied_notes"], result["copied_chunks"], result["skipped_notes"]) == (2, 2, 0)
    hits = service.search(fake_embed("renewal agreement"), account_id=7, limit=2, output_fields=["note_id", "chunk_text"])
    assert [hit["note_id"] for hit in hits] == [1, 2]
    assert all(0.0 <= hit["score"] <= 1.0 for hit in hits)
    assert hits[0]["score"] > 0.6 > 0.4 > hits[1]["score"]
    assert hits[0]["distance"] == pytest.approx(1 - hits[0]["score"])
    stored = service.get_chunks_for_note(1, output_fields=["embedding"])[0]["embedding"]
    assert math.sqrt(sum(v * v for v in stored)) == pytest.approx(1.0, abs=1e-4)  # normalized on copy

    again = service.copy_legacy()  # idempotent
    assert (again["copied_chunks"], again["skipped_notes"]) == (0, 2)
    assert service.count_chunks() == 2

    dropped = service.copy_legacy(drop_legacy=True)
    assert dropped["legacy_dropped"] and not service.legacy_collection_exists()
    assert service.count_chunks() == 2  # v2 keeps the data


def test_copy_legacy_is_not_truncated_by_the_milvus_query_window(lite):
    """Milvus Lite caps a plain query() at 16384 rows; a bigger legacy collection must still be copied whole."""
    legacy = _legacy_collection()
    total, per_note = 16400 + 20, 4
    vector = fake_embed("bulk")
    for start in range(0, total, 2000):
        ids = list(range(start, min(start + 2000, total)))
        n = len(ids)
        legacy.insert([
            [(i // per_note) * 10000 + i % per_note for i in ids], [7] * n, [i // per_note for i in ids],
            [i % per_note for i in ids], ["t"] * n, ["x"] * n, ["Acme"] * n, [""] * n, [""] * n, [""] * n, [""] * n,
            ["2026-01-01"] * n, ["2026-01-02"] * n, [vector] * n,
        ])
    legacy.flush()

    service = MilvusService()
    assert service.vector_status()["legacy_chunks"] == total
    result = service.copy_legacy()
    assert result["copied_chunks"] == total
    assert result["copied_notes"] == total // per_note
    assert service.vector_status()["chunks"] == total
    assert service.copy_legacy()["copied_chunks"] == 0  # second run adds nothing, no duplicates
    assert service.vector_status()["chunks"] == total


def test_new_embeddings_are_normalized_and_identical_text_scores_one(lite):
    service = MilvusService()
    vector = [v * 5.0 for v in fake_embed("normalize me")]
    service.insert_embeddings(
        note_id=42, account_id=3, chunks=[{"chunk_index": 0, "title": "t", "chunk_text": "normalize me", "embedding": vector}]
    )
    hit = service.search(fake_embed("normalize me"), limit=1, output_fields=["note_id"])[0]
    assert hit["note_id"] == 42
    assert hit["score"] == pytest.approx(1.0, abs=1e-4)
    assert hit["distance"] == pytest.approx(0.0, abs=1e-4)
    unrelated = service.search(fake_embed("something else entirely"), limit=1, output_fields=["note_id"])[0]
    assert unrelated["score"] < 0.4  # below the default SEARCH_MIN_SCORE


def test_similarity_score_is_clamped_to_unit_interval():
    assert similarity_score(1.0000001) == 1.0
    assert similarity_score(-0.3) == 0.0
    assert similarity_score(0.42) == pytest.approx(0.42)
    assert normalize_vector([0.0, 0.0]) == [0.0, 0.0]
    assert normalize_vector([3.0, 4.0]) == pytest.approx([0.6, 0.8])


# ---------------------------------------------------------------- empty state / relaxed

def test_meaning_is_plausible_needs_floor_and_a_leader():
    from app.api.search import meaning_is_plausible

    assert not meaning_is_plausible([])
    assert not meaning_is_plausible([0.45, 0.3])                       # below the floor
    assert not meaning_is_plausible([0.55, 0.54, 0.54, 0.53, 0.53])    # flat: nothing stands out
    assert meaning_is_plausible([0.8, 0.5, 0.45, 0.4, 0.4])            # clear leader
    assert meaning_is_plausible([0.7])                                  # too few candidates for a spread check


def test_gibberish_is_empty_and_relaxed_shows_closest():
    account = _account("Empty State")
    for i in range(6):
        _note(account, f"Topic {i}", f"Unrelated discussion number {i} about planning")
    response = client.get("/api/search", params={"query": "xyzzyqq", "account_ids": str(account)})
    assert response.status_code == 200
    assert response.json() == []
    assert response.headers.get("X-Search-Closest-Available") == "true"
    relaxed = client.get("/api/search", params={"query": "xyzzyqq", "account_ids": str(account), "relaxed": "true"})
    assert len(relaxed.json()) > 0
    assert all(row["match"] == "meaning" for row in relaxed.json())
    assert "X-Search-Closest-Available" not in relaxed.headers


def test_synonym_still_found_by_meaning_and_keywords_unchanged():
    account = _account("Typo Meaning")
    renewal = _note(account, "Renewal talks", "The renewal of the agreement is open")
    for i in range(5):
        _note(account, f"Filler {i}", f"Weekly planning item {i}")
    assert renewal in _search(account, "prolongation")           # meaning only, clear leader
    assert renewal in _search(account, "agreement", mode="fulltext")


def test_query_over_200_characters_is_rejected():
    response = client.get("/api/search", params={"query": "a" * 201})
    assert response.status_code == 422
    assert client.get("/api/search", params={"query": "a" * 200}).status_code in (200, 400)


def test_sensitive_note_stays_title_only_in_relaxed_results():
    account = _account("Relaxed Sensitive")
    secret = _note(account, "Hidden thing", "classified body text", is_sensitive=True)
    rows = client.get("/api/search", params={"query": "xyzzyqq", "account_ids": str(account), "relaxed": "true"}).json()
    row = next(r for r in rows if r["note_id"] == secret)
    assert row["content"] == "" and row["snippet"] == ""
