"""
Retrieval evaluation: does the chat find the right notes?
==========================================================

Runs the golden questions (German and English, ``eval_retrieval_golden.json``) through the same retrieval the
AI chat uses (entity extraction, then the vector search) and reports

    recall@5   share of questions whose expected note is among the first 5 retrieved notes
    MRR        mean of 1 / rank of the first expected note (0 when it was not retrieved)

per language and overall, plus the questions that missed. It is an on-demand tool: it needs Ollama (for the
query embeddings and, unless ``--no-llm`` is given, the small entity-extraction call) and a database that holds
the Example data with its embeddings. It is NOT part of the default pytest run; ``test_eval_retrieval.py``
checks only the harness itself with a fake embedder.

Use it on the demo instance (never on the real database)::

    scripts/demo/run_demo.sh fresh           # seeds scripts/demo/seed_example.py data and waits for the embeddings
    cd backend
    DATABASE_URL=sqlite:///$TMPDIR/bublex-demo/notes.db MILVUS_DATA_PATH=$TMPDIR/bublex-demo/milvus \\
      HOME=$TMPDIR/bublex-demo/home ./venv/bin/python -m scripts.eval_retrieval [--no-llm] [--json out.json]

Expected notes are looked up by account and title in the database under test, so the ids in the golden file
(those of the Example starter database) do not have to match. Exit code 0 always, unless the data is unusable.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Optional, Sequence

GOLDEN_PATH = Path(__file__).with_name("eval_retrieval_golden.json")
K = 5


def load_golden(path: Path = GOLDEN_PATH) -> List[Dict]:
    return json.loads(Path(path).read_text(encoding="utf-8"))["questions"]


def ranked_note_ids(results: Iterable[Dict]) -> List[int]:
    """Retrieved chunks -> note ids in rank order, one entry per note."""
    seen: List[int] = []
    for row in results:
        note_id = row.get("note_id")
        if note_id is not None and int(note_id) not in seen:
            seen.append(int(note_id))
    return seen


def score_question(expected: Sequence[int], ranked: Sequence[int], k: int = K) -> Dict:
    """Hit@k and reciprocal rank of one question. ``expected`` is a set of acceptable notes."""
    wanted = set(expected)
    rank = next((i for i, note_id in enumerate(ranked, start=1) if note_id in wanted), None)
    return {"hit": bool(rank and rank <= k), "rr": (1.0 / rank) if rank else 0.0, "rank": rank}


def summarize(rows: List[Dict], k: int = K) -> Dict:
    """Recall@k and MRR overall and per language from scored rows (``language``, ``hit``, ``rr``)."""
    def _agg(part: List[Dict]) -> Dict:
        n = len(part)
        return {
            "questions": n,
            f"recall@{k}": round(sum(r["hit"] for r in part) / n, 4) if n else 0.0,
            "mrr": round(sum(r["rr"] for r in part) / n, 4) if n else 0.0,
        }

    out = {"overall": _agg(rows)}
    for lang in sorted({r["language"] for r in rows}):
        out[lang] = _agg([r for r in rows if r["language"] == lang])
    return out


def evaluate(
    questions: List[Dict],
    retrieve: Callable[[str], List[int]],
    resolve: Callable[[Dict], List[int]],
    k: int = K,
) -> Dict:
    """Run every question through ``retrieve`` (question -> ranked note ids) and score it against ``resolve`` (the expected ids)."""
    rows = []
    for item in questions:
        expected = resolve(item)
        if not expected:
            rows.append({**item, "skipped": True})
            continue
        ranked = retrieve(item["question"])
        rows.append({**item, "expected": expected, "retrieved": ranked[:10], **score_question(expected, ranked, k)})
    scored = [r for r in rows if not r.get("skipped")]
    return {"summary": summarize(scored, k), "skipped": len(rows) - len(scored), "rows": rows}


def resolver_for(db) -> Callable[[Dict], List[int]]:
    """Expected note ids in the database under test: by account and title, falling back to the id of the golden file."""
    from app.models.account import Account
    from app.models.note import Note

    def _resolve(item: Dict) -> List[int]:
        if item.get("title") and item.get("account"):
            rows = (
                db.query(Note.id)
                .join(Account, Account.id == Note.account_id)
                .filter(Account.name == item["account"], Note.title == item["title"])
                .all()
            )
            if rows:
                return [r[0] for r in rows]
        existing = {r[0] for r in db.query(Note.id).filter(Note.id.in_(item.get("note_ids", []))).all()}
        return sorted(existing)

    return _resolve


def default_retriever(db, use_llm: bool) -> Callable[[str], List[int]]:
    """The chat's own retrieval: entity extraction, then the vector search (``QueryService``)."""
    from app.services.query_service import QueryService

    service = QueryService(db)

    def _retrieve(question: str) -> List[int]:
        entities = service.extract_entities(question, use_llm=use_llm)
        account_id = None
        if entities.get("account"):
            from app.models.account import Account

            row = db.query(Account.id).filter(Account.name == entities["account"]).first()
            account_id = row[0] if row else None
        result = service.process_content_query(question, account_id=account_id, include_private=True)
        return ranked_note_ids(result.get("results", []))

    return _retrieve


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--golden", type=Path, default=GOLDEN_PATH)
    parser.add_argument("--no-llm", action="store_true", help="entity extraction by name matching only (no model call)")
    parser.add_argument("--json", type=Path, help="also write the full result (every question) to this file")
    args = parser.parse_args(argv)

    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    if os.environ.get("DATABASE_URL", "").endswith("/database/structured/notes.db"):
        print("Refusing to run against the real database; use the demo instance (scripts/demo/run_demo.sh).", file=sys.stderr)
        return 2
    from app.database import SessionLocal

    with SessionLocal() as db:
        result = evaluate(load_golden(args.golden), default_retriever(db, not args.no_llm), resolver_for(db))
    if not result["summary"]["overall"]["questions"]:
        print("No golden question could be matched to a note: is this the Example data?", file=sys.stderr)
        return 1
    for name, agg in result["summary"].items():
        print(f"{name:8} questions={agg['questions']:3}  recall@{K}={agg[f'recall@{K}']:.3f}  MRR={agg['mrr']:.3f}")
    if result["skipped"]:
        print(f"{result['skipped']} question(s) skipped: expected note not in this database")
    for row in result["rows"]:
        if not row.get("skipped") and not row["hit"]:
            print(f"MISS [{row['language']}] {row['question']}  expected={row['expected']} retrieved={row['retrieved'][:5]}")
    if args.json:
        args.json.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
