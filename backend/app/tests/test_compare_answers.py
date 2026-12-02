"""The blind comparison: shuffling, the file to score, and totals that never show answer text."""
import random

import pytest

from scripts.compare_answers import ask_both, read_questions, render, summarize


def test_round_trip(tmp_path):
    q = tmp_path / "q.txt"
    q.write_text("# my questions\nAcme Motors | Who should I invite?\n\nGlobex | What is open?\n")
    questions = read_questions(q)
    assert questions == [("Acme Motors", "Who should I invite?"), ("Globex", "What is open?")]
    rows, key = ask_both(questions, lambda a, qu, w: f"{'WIKI' if w else 'PLAIN'} answer for {a}", random.Random(1))
    for r, side in zip(rows, key):
        assert ("WIKI" in r["a"]) == (side == "A") and ("WIKI" in r["b"]) == (side == "B")
    md = render(rows)
    md = md.replace("Score A: \nScore B: ", "Score A: 5\nScore B: 2", 1)      # question 1 scored
    result = summarize(md, key)
    assert result["scored"] == 1 and result["unscored"] == 1
    wiki_won = (key[0] == "A")
    assert result["per_question"][0] == ("wiki" if wiki_won else "no wiki")
    assert result["average_with_wiki"] == (5 if wiki_won else 2)
    assert "answer for" not in str(result)                                     # totals only, no answer text


def test_bad_question_line(tmp_path):
    q = tmp_path / "q.txt"
    q.write_text("just a question without account\n")
    with pytest.raises(SystemExit):
        read_questions(q)
