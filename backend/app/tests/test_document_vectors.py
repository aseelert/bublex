"""Document passages in a temporary Milvus Lite file, with word-hash vectors instead of Ollama."""
import hashlib
import re
from types import SimpleNamespace

import pytest

from app.services.document_folders import DocumentIndex, update_index
from app.services.document_vectors import DocumentVectors

DIM = 64


def fake_embed(text):
    v = [0.0] * DIM
    for w in re.findall(r"[a-z]+", text.lower()):
        v[int(hashlib.md5(w.encode()).hexdigest(), 16) % DIM] += 1.0
    return v if any(v) else [1.0] + [0.0] * (DIM - 1)


def fake_chunks(text):
    return [p.strip() for p in text.split("\n\n") if p.strip()]


@pytest.fixture()
def vectors(tmp_path, monkeypatch):
    import app.config as config

    monkeypatch.setattr(config, "OLLAMA_EMBEDDING_MODEL", "fake-words")  # no query instruction on word-hash vectors
    vec = DocumentVectors(uri=str(tmp_path / "milvus" / "docs.db"), alias=f"docs-{tmp_path.name}", embed=fake_embed,
                          chunks=fake_chunks, dimension=DIM)
    yield vec
    from pymilvus import connections

    connections.disconnect(vec.alias)


ACCOUNTS = {"Acme Motors": SimpleNamespace(id=1, name="Acme Motors"), "Globex": SimpleNamespace(id=2, name="Globex")}


def test_scan_embeds_searches_by_account_and_cleans_up(tmp_path, vectors):
    root = tmp_path / "Customers"
    (root / "Acme Motors").mkdir(parents=True)
    (root / "Globex").mkdir()
    a = root / "Acme Motors" / "streaming.md"
    a.write_text("Kickoff agenda and logistics.\n\nEvent streaming platform with Kafka topics for the plant data.")
    (root / "Globex" / "security.md").write_text("Database activity monitoring and audit for the bank.")
    index = DocumentIndex(tmp_path / "idx.json")
    rep = update_index([{"path": str(root)}], ACCOUNTS.get, index, lambda p: p.read_text(), vectors=vectors)
    assert rep["embedded"] == 2 and rep["passages"] == 3 and rep["embed_errors"] == 0
    hits = vectors.search("kafka streaming topics", account_id=1)
    assert hits and hits[0]["title"] == "streaming" and "Kafka" in hits[0]["text"]
    assert all(h["title"] != "security" for h in hits)                       # never another account's documents
    assert {h["title"] for h in vectors.search("kafka streaming topics", account_id=2)} <= {"security"}

    a.write_text("Only one passage now about Kafka.")                        # changed file: passages replaced
    rep = update_index([{"path": str(root)}], ACCOUNTS.get, index, lambda p: p.read_text(), vectors=vectors)
    assert rep["read"] == 1 and vectors.count(1) == 1
    a.unlink()                                                                 # deleted file: passages removed
    rep = update_index([{"path": str(root)}], ACCOUNTS.get, index, lambda p: p.read_text(), vectors=vectors)
    assert rep["removed"] == 1 and vectors.count(1) == 0 and vectors.count(2) == 1


def test_failed_embedding_is_retried_next_run(tmp_path, vectors):
    (tmp_path / "Acme Motors").mkdir()
    (tmp_path / "Acme Motors" / "a.md").write_text("Some text about observability.")
    index = DocumentIndex(tmp_path / "idx.json")
    broken = DocumentVectors(uri=vectors.uri, alias=vectors.alias, embed=lambda t: (_ for _ in ()).throw(ConnectionError("ollama down")),
                             chunks=fake_chunks, dimension=DIM)
    rep = update_index([{"path": str(tmp_path)}], ACCOUNTS.get, index, lambda p: p.read_text(), vectors=broken)
    assert rep["embed_errors"] == 1 and "ollama down" in rep["embed_error"]
    assert index.for_account(1)[0]["embedded"] is False
    rep = update_index([{"path": str(tmp_path)}], ACCOUNTS.get, index, lambda p: p.read_text(), vectors=vectors)
    assert rep["unchanged"] == 1 and rep["embedded"] == 1 and index.for_account(1)[0]["embedded"] is True


def test_ask_uses_vectors_and_falls_back_to_words(tmp_path):
    from app.services.account_brief import document_passages

    docs = [{"title": "offer", "modified": "2026-10-01", "text": "Kafka offer", "path": "/x", "embedded": True}]

    class Fake:
        def search(self, question, account_id, limit=5, source="documents"):
            return [{"title": "offer", "modified": "2026-10-01", "text": "by meaning", "score": 0.8}]

    class Down:
        def search(self, *a, **k):
            raise ConnectionError("no store")

    ctx = SimpleNamespace(documents=docs, account=SimpleNamespace(id=1), cfg={"_document_vectors": Fake()})
    assert document_passages(ctx, "streaming", ["streaming"])[0]["text"] == "by meaning"
    ctx.cfg["_document_vectors"] = Down()
    assert document_passages(ctx, "kafka", ["kafka"])[0]["text"] == "Kafka offer"   # words when the store is down


def test_wiki_pages_go_into_the_store_per_account_and_general(tmp_path, vectors):
    import json

    from app.services import personal_sources_sync as S

    wiki = tmp_path / "wiki"
    (wiki / "accounts").mkdir(parents=True)
    (wiki / "people").mkdir()
    (wiki / "themes").mkdir()
    (wiki / "accounts" / "acct-acme.md").write_text("# Acme Motors\n\nRuns a Kafka event streaming platform.")
    (wiki / "people" / "person-kim.md").write_text("# Kim Buyer (Acme)\n\nWorks at [[acct-acme]] on streaming.")
    (wiki / "themes" / "theme-observability.md").write_text("# Observability\n\nTracing and metrics for every customer.")
    extra = tmp_path / "decks"
    extra.mkdir()
    (extra / "deck-q3.md").write_text("# Q3 deck\n\nKafka streaming roadmap for the plants.")

    class FakeSync:
        dry_run = False
        report = {}
        accounts = list(ACCOUNTS.values())

        def __init__(self):
            self.config = {"wiki": {"path": str(wiki), "extra_paths": [f"{extra} | Acme Motors"]},
                           "_wiki_index_state": str(tmp_path / "state.json"), "_document_vectors": vectors}

        def account_for(self, key, title):
            return ACCOUNTS["Acme Motors"] if key in ("acct-acme", "Acme Motors") else None

    sync = FakeSync()
    S._wiki_index(sync)
    rep = sync.report["wiki_index"]
    assert rep["pages"] == 4 and rep["embedded"] == 4 and rep["embed_errors"] == 0
    acme = {h["title"] for h in vectors.search("kafka streaming", 1, source="wiki", limit=10)}
    assert {"Acme Motors", "Kim Buyer (Acme)", "Q3 deck"} <= acme                 # account page, linked person, extra folder
    globex = {h["title"] for h in vectors.search("observability tracing metrics", 2, source="wiki", limit=10)}
    assert globex == {"Observability"}                                         # general pages for every account
    assert vectors.search("kafka streaming", 1, limit=10) == []                # documents and wiki never mix
    S._wiki_index(sync)
    assert sync.report["wiki_index"]["unchanged"] == 4                          # delta: nothing embedded twice
    (wiki / "themes" / "theme-observability.md").unlink()
    S._wiki_index(sync)
    assert sync.report["wiki_index"]["removed"] == 1
    assert json.loads((tmp_path / "state.json").read_text())["items"].keys() == {str(p) for p in
        [wiki / "accounts" / "acct-acme.md", wiki / "people" / "person-kim.md", extra / "deck-q3.md"]}


def test_mxbai_queries_get_their_instruction(monkeypatch):
    import app.config as config
    from app.services.document_vectors import query_text

    monkeypatch.setattr(config, "OLLAMA_EMBEDDING_MODEL", "mxbai-embed-large:latest")
    assert query_text("kafka").startswith("Represent this sentence for searching relevant passages: ")
    monkeypatch.setattr(config, "OLLAMA_EMBEDDING_MODEL", "bge-m3")
    assert query_text("kafka") == "kafka"
