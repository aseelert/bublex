"""A6/A7: language-neutral question routing, the no-context path, the citation check and the eval harness."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_ai_routing.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import ai as ai_module  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.person import Person  # noqa: E402
from app.services import rag_guard  # noqa: E402
from app.services.query_service import QueryService  # noqa: E402
from scripts import eval_retrieval  # noqa: E402

init_db()
client = TestClient(app)

with SessionLocal() as _db:
    _db.add_all([Account(name="Bluefield Energy"), Account(name="Müller & Söhne"), Account(name="Acme")])
    _db.add(Person(name="Priya Nair"))
    _db.commit()


def _service(db):
    svc = QueryService.__new__(QueryService)  # no Milvus / embedder needed for routing
    svc.db = db
    return svc


GERMAN_QUESTIONS = [
    "Wer arbeitet für Bluefield Energy?",
    "Fasse alle Gespräche mit Bluefield Energy zusammen",
    "Welche Aufgaben sind bei Bluefield Energy offen?",
    "Was hat Priya Nair zu den Smart Metern gesagt?",
]


def test_every_question_is_hybrid_whatever_the_language():
    with SessionLocal() as db:
        svc = _service(db)
        for q in GERMAN_QUESTIONS + ["Who works for Bluefield Energy?", "Summarize the action items", ""]:
            assert svc.classify_query(q) == "hybrid"


def test_account_and_person_found_in_german_and_english_without_a_model():
    with SessionLocal() as db:
        svc = _service(db)
        for q in GERMAN_QUESTIONS[:3] + ["Who works for Bluefield Energy?", "bluefield energy status"]:
            assert svc.extract_entities(q, use_llm=False)["account"] == "Bluefield Energy"
        assert svc.extract_entities(GERMAN_QUESTIONS[3], use_llm=False)["person"] == "Priya Nair"
        # accents fold, whole words only
        assert svc.extract_account_name("Termin bei Muller & Sohne") == "Müller & Söhne"
        assert svc.extract_account_name("Das Acmeverfahren ist neu") is None
        assert svc.extract_account_name("Ein Gespräch über nichts") is None


def test_model_extraction_is_checked_and_falls_back_when_ollama_is_down(monkeypatch):
    from app.services.ollama_service import OllamaService

    with SessionLocal() as db:
        svc = _service(db)
        monkeypatch.setattr(OllamaService, "generate_json", lambda self, prompt, schema, model=None: {
            "account": "bluefield energy", "person": "Somebody Invented", "date_from": "2026-01-01", "date_to": "soon"})
        got = svc.extract_entities("Wie steht es um den Kunden?")
        assert got["source"] == "llm" and got["account"] == "Bluefield Energy"
        assert got["person"] is None and got["date_from"] == "2026-01-01" and got["date_to"] is None

        def _down(self, *a, **k):
            raise RuntimeError("ollama down")

        monkeypatch.setattr(OllamaService, "generate_json", _down)
        got = svc.extract_entities("Wer arbeitet für Bluefield Energy?")
        assert got["source"] == "names" and got["account"] == "Bluefield Energy"


def test_period_filter_keeps_notes_inside_and_ignores_an_empty_match():
    res = {"results": [{"note_id": 1, "created_at": "2026-03-02 10:00"}, {"note_id": 2, "created_at": "2025-01-01"}]}
    QueryService._apply_period(res, "2026-01-01", "2026-12-31")
    assert [r["note_id"] for r in res["results"]] == [1]
    res = {"results": [{"note_id": 2, "created_at": "2025-01-01"}]}
    QueryService._apply_period(res, "2026-01-01", None)
    assert [r["note_id"] for r in res["results"]] == [2]


def test_context_carries_the_note_id_for_citations():
    svc = QueryService.__new__(QueryService)
    text = svc.format_context_for_ollama({"type": "content", "results": [
        {"note_id": 7, "title": "T", "account_name": "A", "content": "c", "chunk_index": 0}]})
    assert "[Note 7] T" in text


def test_check_citations_drops_unknown_ids():
    cleaned, dropped = rag_guard.check_citations("Yes [Note 3] and also [Note 99].", [3, 4])
    assert cleaned == "Yes [Note 3] and also." and dropped == [99]
    assert rag_guard.check_citations("No markers", [1]) == ("No markers", [])


def test_answer_language_override(monkeypatch):
    monkeypatch.delenv("BUBLEX_ANSWER_LANGUAGE", raising=False)
    monkeypatch.delenv("SYNAPTIK_ANSWER_LANGUAGE", raising=False)
    assert rag_guard.answer_language(None) is None and rag_guard.answer_language("auto") is None
    assert rag_guard.answer_language("de") == "de"
    monkeypatch.setenv("BUBLEX_ANSWER_LANGUAGE", "EN")
    assert rag_guard.answer_language(None) == "en"


class _FakeQuery:
    def __init__(self, db):
        pass

    def classify_query(self, message):
        return "hybrid"

    def process_hybrid_query(self, *a, **k):
        return {"type": "hybrid", "content": {"type": "content", "results": self.results}}

    def process_content_query(self, *a, **k):
        return {"type": "content", "results": self.results}

    def process_metadata_query(self, *a, **k):
        return {"type": "metadata", "message": "No account found in query"}

    def format_context_for_ollama(self, result):
        return self.context

    results: list = []
    context = ""


def _forbid_llm(monkeypatch):
    def _boom(*a, **k):
        raise AssertionError("the model must not be called without context")

    monkeypatch.setattr(ai_module, "complete", _boom)
    monkeypatch.setattr(ai_module.OllamaService, "classify_query_type", _boom)


def test_no_context_answers_in_the_question_language_without_the_model(monkeypatch):
    monkeypatch.delenv("BUBLEX_ANSWER_LANGUAGE", raising=False)
    _FakeQuery.results, _FakeQuery.context = [], ""
    monkeypatch.setattr(ai_module, "QueryService", _FakeQuery)
    _forbid_llm(monkeypatch)
    de = client.post("/api/ai/chat", json={"message": "Was ist über die Verträge und das Budget bekannt für das nächste Jahr?"}).json()
    assert de["response"] == rag_guard.NO_CONTEXT["de"] and de["debug_info"]["has_context"] is False
    en = client.post("/api/ai/chat", json={"message": "What do we know about the budget?"}).json()
    assert en["response"] == rag_guard.NO_CONTEXT["en"]
    forced = client.post("/api/ai/chat", json={"message": "What do we know about the budget?", "answer_language": "de"}).json()
    assert forced["response"] == rag_guard.NO_CONTEXT["de"]


def test_chat_drops_citations_to_notes_that_were_not_retrieved(monkeypatch):
    _FakeQuery.results = [{"note_id": 1, "title": "Kickoff", "chunk_text": "x", "account_name": "Acme", "created_at": ""}]
    _FakeQuery.context = "context " * 20
    prompts = []

    def _complete(prompt, **kwargs):
        prompts.append(prompt)
        return "Der Kickoff war am Montag [Note 1], der Rest ist erfunden [Note 42]."

    monkeypatch.setattr(ai_module, "QueryService", _FakeQuery)
    monkeypatch.setattr(ai_module, "complete", _complete)
    monkeypatch.setattr(ai_module.OllamaService, "classify_query_type", lambda self, *a, **k: "content_focused")
    monkeypatch.delenv("BUBLEX_ANSWER_LANGUAGE", raising=False)
    data = client.post("/api/ai/chat", json={"message": "Wie war der Kickoff?", "milvus_only": True}).json()
    assert "[Note 1]" in data["response"] and "[Note 42]" not in data["response"]
    assert data["debug_info"]["dropped_citations"] == [42]
    # no forced language: the prompt is the bare question, the model follows its language
    assert prompts[0] == "Wie war der Kickoff?"
    client.post("/api/ai/chat", json={"message": "Wie war der Kickoff?", "answer_language": "en"})
    assert prompts[-1].startswith("Respond in English.")


# --- the eval harness itself, with a fake embedder (no Ollama, no Milvus) -----------------------------------

def test_eval_harness_scores_recall_and_mrr_with_a_fake_retriever():
    questions = [
        {"question": "q1", "language": "de", "note_ids": [1]},
        {"question": "q2", "language": "en", "note_ids": [2]},
        {"question": "q3", "language": "en", "note_ids": [3]},
        {"question": "q4", "language": "en", "note_ids": [99]},
    ]
    ranking = {"q1": [1, 5], "q2": [5, 6, 2], "q3": [7, 8, 9, 10, 11, 3], "q4": []}
    out = eval_retrieval.evaluate(questions, lambda q: ranking[q], lambda item: [] if item["note_ids"] == [99] else item["note_ids"])
    overall = out["summary"]["overall"]
    assert out["skipped"] == 1 and overall["questions"] == 3
    assert overall["recall@5"] == round(2 / 3, 4)  # q3 is rank 6: outside the top 5
    assert overall["mrr"] == round((1 + 1 / 3 + 1 / 6) / 3, 4)
    assert out["summary"]["de"]["recall@5"] == 1.0


def test_eval_harness_with_a_fake_embedder_end_to_end():
    vocab = ["kickoff", "demo", "budget"]

    def embed(text):
        words = text.lower()
        return [float(words.count(w)) for w in vocab]

    notes = {1: "kickoff of the programme", 2: "demo of the product", 3: "budget talk"}
    cosine = lambda a, b: sum(x * y for x, y in zip(a, b)) / ((sum(x * x for x in a) ** 0.5 * sum(y * y for y in b) ** 0.5) or 1)

    def retrieve(question):
        q = embed(question)
        return eval_retrieval.ranked_note_ids({"note_id": n} for n, _ in sorted(notes.items(), key=lambda kv: -cosine(q, embed(kv[1]))))

    questions = [{"question": "Kickoff?", "language": "en", "note_ids": [1]}, {"question": "budget please", "language": "en", "note_ids": [3]}]
    out = eval_retrieval.evaluate(questions, retrieve, lambda item: item["note_ids"])
    assert out["summary"]["overall"]["recall@5"] == 1.0 and out["summary"]["overall"]["mrr"] == 1.0


def test_golden_file_is_well_formed():
    questions = eval_retrieval.load_golden()
    assert 30 <= len(questions) <= 50
    assert {q["language"] for q in questions} == {"de", "en"}
    assert all(q["question"] and q["note_ids"] for q in questions)
