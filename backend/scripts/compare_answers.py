"""
Blind comparison: answers with the wiki vs without the wiki
===========================================================

Answers the same questions twice with the local model, through Bublex's own Ask (read-only, nothing is
written into Bublex): once with everything, once without the wiki pages (no account page, no related wiki
pages, no wiki passages, no notes synced from the wiki; the plays, the org chart, the other notes and the
documents stay). The two answers are shuffled into A and B, so the reader does not know which is which.

1. Write the questions, one per line:   Account name | question
2. Run:   python -m scripts.compare_answers ask questions.txt
   It writes compare-<date>.md (answers to score) and compare-<date>.key.json (which side had the wiki) next to
   the personal sources settings. Both stay on this computer.
3. Open compare-<date>.md and put a score from 1 (useless) to 5 (correct, complete, usable) after "Score A:"
   and "Score B:" for every question.
4. Run:   python -m scripts.compare_answers score compare-<date>.md
   It prints only the totals: average score with and without the wiki, wins, ties, and per question which side
   won. No answer text is printed.

Run it from the backend folder with Bublex's virtual environment; Ollama must be running. Run Sync now first,
so the wiki pages and documents are in the vector store.
"""
from __future__ import annotations

import json
import random
import re
import sys
from datetime import date
from pathlib import Path


def read_questions(path: Path):
    out = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        account, sep, question = line.partition("|")
        if not sep or not question.strip():
            raise SystemExit(f"line {n}: expected 'Account name | question'")
        out.append((account.strip(), question.strip()))
    return out


def ask_both(questions, ask_one, rng=random):
    """``ask_one(account, question, use_wiki) -> answer``. Returns the rows and the key (which side had the wiki)."""
    rows, key = [], []
    for i, (account, question) in enumerate(questions, 1):
        with_wiki, without = ask_one(account, question, True), ask_one(account, question, False)
        wiki_is_a = rng.random() < 0.5
        rows.append({"n": i, "account": account, "question": question,
                     "a": with_wiki if wiki_is_a else without, "b": without if wiki_is_a else with_wiki})
        key.append("A" if wiki_is_a else "B")
    return rows, key


def render(rows) -> str:
    lines = ["# Blind comparison", "",
             "Score every answer from 1 (useless) to 5 (correct, complete, usable). Do not change anything else.", ""]
    for r in rows:
        lines += [f"## {r['n']}. {r['account']}: {r['question']}", "", "### A", "", r["a"].strip(), "",
                  "### B", "", r["b"].strip(), "", "Score A: ", "Score B: ", ""]
    return "\n".join(lines)


SCORE = re.compile(r"^Score ([AB]):\s*([1-5])?\s*$", re.M)


def summarize(markdown: str, key) -> dict:
    blocks = re.split(r"^## (?=\d+\. )", markdown, flags=re.M)[1:]
    if len(blocks) != len(key):
        raise SystemExit(f"{len(blocks)} questions in the file, {len(key)} in the key")
    with_wiki, without, per = [], [], []
    for block, wiki_side in zip(blocks, key):
        scores = {side: int(v) for side, v in SCORE.findall(block) if v}
        if set(scores) != {"A", "B"}:
            per.append("unscored")
            continue
        w, o = scores[wiki_side], scores["B" if wiki_side == "A" else "A"]
        with_wiki.append(w)
        without.append(o)
        per.append("wiki" if w > o else "no wiki" if o > w else "tie")
    n = len(with_wiki)
    return {"scored": n, "unscored": per.count("unscored"),
            "average_with_wiki": round(sum(with_wiki) / n, 2) if n else None,
            "average_without_wiki": round(sum(without) / n, 2) if n else None,
            "wiki_better": per.count("wiki"), "no_wiki_better": per.count("no wiki"), "ties": per.count("tie"),
            "per_question": per}


def main(argv) -> None:
    if len(argv) != 3 or argv[1] not in ("ask", "score"):
        raise SystemExit(__doc__)
    from app.api.personal_sources import config_path

    if argv[1] == "score":
        md = Path(argv[2])
        key = json.loads(md.with_suffix(".key.json").read_text(encoding="utf-8"))
        print(json.dumps(summarize(md.read_text(encoding="utf-8"), key), indent=1))
        return

    from app.api.personal_sources import _loop, _wiki, load_config
    from app.database import SessionLocal
    from app.models.account import Account
    from app.services.account_brief import ask
    from app.services.personal_sources import match_account

    cfg = load_config()
    wiki, loop = _wiki(cfg), _loop(cfg)
    db = SessionLocal()
    try:
        accounts = db.query(Account).all()

        def ask_one(name, question, use_wiki):
            account = match_account(name, accounts, cfg.get("account_aliases"))
            if account is None:
                return f"(no Bublex account matches {name!r})"
            print(f"  {'with' if use_wiki else 'without'} wiki: {account.name}", file=sys.stderr)
            return ask(db, account, cfg, wiki, loop, question, use_wiki=use_wiki)["answer"]

        questions = read_questions(Path(argv[2]))
        rows, key = ask_both(questions, ask_one)
    finally:
        db.rollback()  # Ask only reads; make sure nothing is ever written
        db.close()
    out = config_path().with_name(f"compare-{date.today().isoformat()}.md")
    out.write_text(render(rows), encoding="utf-8")
    out.with_suffix(".key.json").write_text(json.dumps(key), encoding="utf-8")
    print(f"{len(rows)} questions answered twice. Score them in: {out}")


if __name__ == "__main__":
    main(sys.argv)
