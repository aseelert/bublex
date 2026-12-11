"""Search results: why a note matched, the passage shown, sensitive notes, ordering and sorting.

No Ollama needed: the vector side is an in-memory fake that scores by shared words.
"""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "search_results.db")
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
from app.services.search_snippet import make_snippet, matched_terms, query_terms  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)


class FakeEmbedding:
    def generate_embedding(self, value):
        return value  # the fake Milvus compares words, not vectors


class FakeMilvus:
    """Scores a chunk by the share of query words it contains (0..1)."""

    chunks = []  # (note_id, account_id, text)

    def search(self, query, account_id=None, limit=10, output_fields=None, account_ids=None, **_filters):
        words = set(query_terms(query))
        hits = []
        for note_id, account, chunk in FakeMilvus.chunks:
            if account_ids and account not in account_ids:
                continue
            shared = words & set(query_terms(chunk))
            score = 0.45 + 0.5 * len(shared) / max(len(words), 1) if shared else 0.1
            hits.append({"note_id": note_id, "score": score, "distance": 1 - score, "chunk_text": chunk})
        hits.sort(key=lambda hit: hit["score"], reverse=True)
        return hits[:limit]


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    monkeypatch.setattr(search_api, "EmbeddingService", FakeEmbedding)
    monkeypatch.setattr(search_api, "MilvusService", FakeMilvus)


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _note(account_id, title, content="", tags=(), vector_text=None, **extra):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": content, "tags": list(tags), **extra})
    assert response.status_code == 201, response.text
    note_id = response.json()["id"]
    if vector_text is not None:
        FakeMilvus.chunks.append((note_id, account_id, vector_text))
    return note_id


def _search(account_id, **params):
    response = client.get("/api/search", params={"account_ids": str(account_id), **params})
    assert response.status_code == 200, response.text
    return response.json()


def _set_updated(note_id, stamp):
    with SessionLocal() as db:
        db.execute(text("UPDATE notes SET updated_at = :s WHERE id = :i"), {"s": stamp, "i": note_id})
        db.commit()


# ---------------------------------------------------------------- pure helpers


def test_query_terms_drop_filler_words_but_keep_a_filler_only_query():
    assert query_terms("How do we move data in real time?") == ["move", "data", "real", "time"]
    assert query_terms("Harbor  Insurance, pricing!") == ["harbor", "insurance", "pricing"]
    assert query_terms("how") == ["how"]
    assert query_terms("watsonx.data") == ["watsonx.data"]


def test_matched_terms_look_at_title_content_and_tags():
    assert matched_terms(["kafka", "pricing", "renewal"], "Pricing call", "about kafka", tags=["renewal-2027"]) == ["kafka", "pricing", "renewal"]
    assert matched_terms(["kafka"], "Pricing call", "") == []


def test_snippet_shows_the_passage_around_the_first_hit():
    text_value = "## Goal\n" + "Lorem ipsum dolor sit amet. " * 20 + "The renewal date moved to 30.06.2027. " + "Filler text here. " * 20
    snippet = make_snippet(text_value, ["renewal"])
    assert "renewal" in snippet and snippet.startswith("… ") and snippet.endswith(" …")
    assert len(snippet) <= 250 and "##" not in snippet
    assert make_snippet("Short note", ["missing"]) == "Short note"
    assert make_snippet("", ["x"]) == ""
    chunk = "Goal agreed. ## Discussed - [ ] **Ivan**: send it - [x] Noah: done"
    assert make_snippet(chunk, []) == "Goal agreed. Discussed **Ivan**: send it Noah: done"


# ---------------------------------------------------------------- API


def test_sensitive_notes_match_but_never_show_content_in_any_mode():
    account = _account("Snippet Sensitive Co")
    secret = _note(account, "Pricing review", "Discount code QXZWV for the renewal", is_sensitive=True,
                   vector_text="Pricing review discount renewal")
    for mode in ("hybrid", "fulltext", "semantic"):
        rows = _search(account, query="discount renewal", search_type=mode)
        row = next(r for r in rows if r["note_id"] == secret)
        assert row["is_sensitive"] is True
        assert row["content"] == "" and row["snippet"] == "" and row["matched_terms"] == []
        assert "QXZWV" not in str(row)  # a word that cannot turn up in an id or a timestamp
    row = _search(account, meeting_types="internal,customer,generic,onsite,email,partner")[0]
    assert row["note_id"] == secret and row["content"] == "" and row["snippet"] == ""


def test_filter_only_results_are_newest_first_before_the_limit_is_applied():
    account = _account("Snippet Order Co")
    ids = [_note(account, f"Kickoff {i}", "text", tags=["kick-order"]) for i in range(6)]
    _set_updated(ids[0], "2030-01-05 10:00:00")  # the oldest id was changed last
    _set_updated(ids[1], "2030-01-04 10:00:00")
    for i, note_id in enumerate(ids[2:]):
        _set_updated(note_id, f"2020-01-0{i + 1} 10:00:00")
    rows = _search(account, tags="kick-order", limit=2)
    assert [r["note_id"] for r in rows] == [ids[0], ids[1]]
    assert all(r["match"] == "filter" for r in rows)


def test_fulltext_keeps_notes_with_all_words_and_falls_back_to_some_words():
    account = _account("Snippet Fulltext Co")
    one_word = _note(account, "Streaming demo", "We showed the streaming product")
    both_words = _note(account, "Partner call", "The partner runs kafka for streaming events")
    _set_updated(one_word, "2031-01-01 10:00:00")  # newer, but matches fewer words
    rows = _search(account, query="kafka streaming", search_type="fulltext")
    assert [r["note_id"] for r in rows] == [both_words]  # a note has every word: only those
    assert rows[0]["matched_terms"] == ["kafka", "streaming"]
    some = [r["note_id"] for r in _search(account, query="flink streaming", search_type="fulltext")]
    assert some == [one_word, both_words]  # nobody has "flink": notes with half of the words, newest first
    assert rows[0]["match"] == "keyword" and rows[0]["score"] is None
    assert "kafka" in rows[0]["snippet"]


def test_fulltext_also_finds_tag_matches():
    account = _account("Snippet Tag Co")
    tagged = _note(account, "Call notes", "nothing to see", tags=["renewal"])
    rows = _search(account, query="renewal", search_type="fulltext")
    assert [r["note_id"] for r in rows] == [tagged] and rows[0]["matched_terms"] == ["renewal"]


def test_hybrid_labels_keyword_meaning_and_both():
    account = _account("Snippet Hybrid Co")
    both = _note(account, "Renewal plan", "Contract renewal in March", vector_text="contract renewal march")
    meaning = _note(account, "Extension", "Prolong the agreement", vector_text="renewal agreement")
    keyword = _note(account, "Renewal footnote", "renewal mentioned once")
    rows = {r["note_id"]: r for r in _search(account, query="renewal")}
    assert rows[both]["match"] == "both" and rows[both]["score"] is not None
    assert rows[meaning]["match"] == "meaning" and rows[meaning]["matched_terms"] == []
    assert rows[meaning]["snippet"] == "renewal agreement"  # the passage that matched by meaning
    assert rows[keyword]["match"] == "keyword"
    assert next(iter(rows)) == both  # agreement of both sides ranks first


def test_hybrid_drops_weak_meaning_hits_and_long_query_keyword_hits_with_few_words():
    account = _account("Snippet Noise Co")
    good = _note(account, "Data platform migration plan", "move the data platform in real time", vector_text="move data platform real time")
    weak = _note(account, "Lunch", "data", vector_text="lunch menu")  # shares one of four words only
    rows = [r["note_id"] for r in _search(account, query="move data platform real time")]
    assert good in rows and weak not in rows


def test_semantic_returns_only_hits_close_to_the_best_one():
    account = _account("Snippet Semantic Co")
    close = _note(account, "A", "x", vector_text="alpha beta gamma delta")
    near = _note(account, "B", "x", vector_text="alpha beta gamma")
    far = _note(account, "C", "x", vector_text="alpha")
    rows = [r["note_id"] for r in _search(account, query="alpha beta gamma delta", search_type="semantic")]
    assert rows[0] == close and far not in rows
    assert near not in rows or rows.index(near) == 1


def test_sort_newest_and_new_fields():
    account = _account("Snippet Sort Co")
    old = _note(account, "Budget review", "budget for 2027", meeting_type="customer", due_date="2027-03-01")
    new = _note(account, "Budget", "budget review next week", meeting_type="email")
    _set_updated(old, "2020-01-01 10:00:00")
    _set_updated(new, "2030-01-01 10:00:00")
    rows = _search(account, query="budget review", search_type="fulltext")
    assert [r["note_id"] for r in rows] == [old, new]  # the phrase in the title ranks first
    rows = _search(account, query="budget review", search_type="fulltext", sort="newest")
    assert [r["note_id"] for r in rows] == [new, old]
    by_id = {r["note_id"]: r for r in rows}
    assert by_id[old]["meeting_type"] == "customer" and by_id[old]["meeting_date"] == "2027-03-01"
    assert by_id[new]["meeting_type"] == "email" and by_id[new]["is_archived"] is False


def test_semantic_falls_back_to_keywords_when_embeddings_fail(monkeypatch):
    account = _account("Snippet Fallback Co")
    note = _note(account, "Kafka sizing", "three brokers")

    class Down:
        def generate_embedding(self, value):
            raise RuntimeError("ollama is down")

    monkeypatch.setattr(search_api, "EmbeddingService", Down)
    rows = _search(account, query="kafka", search_type="semantic")
    assert [r["note_id"] for r in rows] == [note] and rows[0]["match"] == "keyword"


def test_invalid_sort_is_rejected():
    assert client.get("/api/search", params={"query": "x", "sort": "random"}).status_code == 422


def test_mcp_search_uses_the_same_search_and_hides_sensitive_content():
    from app.api import mcp

    account = _account("Snippet MCP Co")
    visible = _note(account, "Kafka sizing", "three kafka brokers for the pilot", vector_text="kafka sizing brokers")
    secret = _note(account, "Kafka pricing", "kafka discount ZQX-SECRET-MARKER percent", is_sensitive=True, vector_text="kafka pricing")
    with SessionLocal() as db:
        result = mcp._search_notes(db, {"query": "kafka", "account_id": account})
        assert result["search_type"] == "hybrid"
        rows = {row["id"]: row for row in result["notes"]}
        assert rows[visible]["match"] == "both" and "kafka" in rows[visible]["snippet"]
        assert rows[secret]["snippet"] is None and "ZQX-SECRET-MARKER" not in str(rows[secret])  # not a number: ids may contain it
        assert "preview" not in rows[visible]
        newest = mcp._search_notes(db, {"query": "kafka", "account_id": account, "search_type": "fulltext", "sort": "newest"})
        assert {row["id"] for row in newest["notes"]} == {visible, secret}
        with pytest.raises(ValueError):
            mcp._search_notes(db, {"query": "kafka", "search_type": "magic"})
