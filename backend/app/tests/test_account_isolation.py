"""One account's wiki pages, plays and people never reach another account's answer; emails never reach the model.
Made-up accounts (Hooli, Vandelay) and a fake model instead of Ollama."""
import json
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_isolation.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.database import SessionLocal, init_db  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.services.account_brief import ASK_PROMPT, ask  # noqa: E402
from app.services.personal_sources import PresalesLoop, Wiki, name_from_email, names_not_emails  # noqa: E402

init_db()


def _wiki(tmp_path):
    w = tmp_path / "wiki"
    for d in ("accounts", "people", "themes", "org", "analyses"):
        (w / d).mkdir(parents=True)
    (w / "accounts" / "acct-hooli.md").write_text("---\ntype: account\n---\n# Hooli\n\nHooli runs Kafka.\n")
    (w / "accounts" / "acct-vandelay.md").write_text("---\ntype: account\n---\n# Vandelay\n\nVandelay wants a Kafka discovery call.\n")
    (w / "accounts" / "acct-initech.md").write_text("---\ntype: account\n---\n# Initech\n\nInitech is not in Bublex.\n")
    (w / "people" / "person-ada-vandelay.md").write_text("---\ntype: person\n---\n# Ada Vandelay (Hooli)\n\nWorks at [[acct-hooli]]; Kafka owner.\n")
    (w / "people" / "person-cy.md").write_text("---\ntype: person\naccount: acct-hooli\n---\n# Cy Ray (Pied Piper GmbH)\n\nArchitect.\n")
    (w / "people" / "person-bo.md").write_text("---\ntype: person\n---\n# Bo Lin (Vandelay)\n\nAt [[acct-vandelay]]; Kafka discovery lead.\n")
    (w / "people" / "prep-ada.md").write_text("---\ntype: source\n---\n# Pre-call prep for Ada\n\nKafka prep, see [[person-ada-vandelay]].\n")
    (w / "org" / "unit-x.md").write_text("---\ntype: org-unit\n---\n# Unit X\n\nKafka platform team.\n")
    (w / "themes" / "theme-kafka.md").write_text("---\ntype: theme\n---\n# Kafka\n\nKafka at [[acct-hooli]] and [[acct-vandelay]].\n")
    (w / "analyses" / "initech-notes.md").write_text("---\ntype: analysis\n---\n# Initech Kafka notes\n\nAbout [[acct-initech]].\n")
    plays = tmp_path / "plays.json"
    plays.write_text(json.dumps({"plays": [{"name": "Kafka play", "keywords": ["Kafka"], "groups": [
        {"label": "Platform owners", "why": "Ada Vandelay runs the Kafka platform.", "people": ["Ada Vandelay"]}]}]}))
    return Wiki(w, plays)


class NoVectors:  # never the real vector store
    def search(self, *a, **k):
        return []


def test_page_owner(tmp_path):
    wiki = _wiki(tmp_path)
    assert wiki.page_owner("acct-hooli") == "acct-hooli"
    assert wiki.page_owner("person-ada-vandelay") == "acct-hooli"
    assert wiki.page_owner("prep-ada") == "acct-hooli"          # through the person it links to
    assert wiki.page_owner("theme-kafka") is None               # several accounts: general
    assert wiki.page_owner("unit-x", org_account="Hooli") == "Hooli"
    assert wiki.page_owner("initech-notes") == "acct-initech"


def test_other_accounts_stay_out_of_the_answer(tmp_path):
    wiki = _wiki(tmp_path)
    db = SessionLocal()
    try:
        hooli, vandelay = Account(name="Hooli"), Account(name="Vandelay")
        db.add_all([hooli, vandelay]); db.commit()
        cfg = {"account_map": {"acct-hooli": hooli.id, "acct-vandelay": vandelay.id}, "wiki": {"org_chart_account": "Hooli"},
               "_document_vectors": NoVectors()}
        seen = {}
        ask(db, vandelay, cfg, wiki, PresalesLoop(tmp_path / "none"), "How do I prepare a Kafka discovery call?",
            chat=lambda p: seen.setdefault("p", p) or "ok")
        context = seen["p"].split("Context:", 1)[1]
        assert "Bo Lin" in context and "Kafka at" in context               # its own page and the general theme
        assert "Ada Vandelay" not in context                                  # Hooli's person, even with "Vandelay" in her name
        assert "Unit X" not in context and "Initech" not in context         # Hooli's org chart, an account not in Bublex
        assert "- Kafka play (Kafka)" in context and "Platform owners" not in context and "runs the Kafka platform" not in context
        seen.clear()
        ask(db, hooli, cfg, wiki, PresalesLoop(tmp_path / "none"), "Who runs the Kafka platform?", chat=lambda p: seen.setdefault("p", p) or "ok")
        assert "Ada Vandelay" in seen["p"] and "runs the Kafka platform" in seen["p"]
    finally:
        db.close()


def test_emails_become_names():
    assert name_from_email("jane.doe2@example.com") == "Jane Doe"
    assert names_not_emails("Owner: jane.doe@example.com, bo_lin@x.org") == "Owner: Jane Doe, Bo Lin"
    assert "@" not in ASK_PROMPT


def test_monday_notes_carry_names_not_emails():
    from app.services.monday_source import item_markdown, owners

    item = {"name": "Kafka PoC", "board": "Team", "group": "Open", "subitems": [],
            "updates": [{"date": "2026-01-02", "by": "bo.lin@example.com", "text": "ask kim@example.com"}],
            "columns": {"Owner": "jane.doe@example.com", "Status": "Working on it"}}
    assert owners(item) == ["Jane Doe"]
    assert "@" not in item_markdown(item)


def test_general_pages_lose_other_accounts_lines(tmp_path):
    wiki_ = _wiki(tmp_path)
    (wiki_.folder / "analyses" / "next-actions.md").write_text(
        "---\ntype: analysis\n---\n# Next actions\n\n1. Book a call with [[person-bo]].\n2. Ada Globex: Kafka review at [[acct-hooli]].\n"
        "3. Send the Kafka series recording to everyone.\n\nVandelay asked for pricing. Hooli runs a PoC; Ada Globex leads it. "
        "Qualify buyer versus partner. Bo Lin wants a demo.\n\nThe prep for Pied Piper rests on one call.\n")
    wiki = Wiki(wiki_.folder, wiki_.plays_file)
    db = SessionLocal()
    try:
        vandelay = db.query(Account).filter(Account.name == "Vandelay").first() or Account(name="Vandelay")
        db.add(vandelay); db.commit()
        cfg = {"account_map": {"acct-vandelay": vandelay.id}, "_document_vectors": NoVectors()}
        seen = {}
        ask(db, vandelay, cfg, wiki, PresalesLoop(tmp_path / "none"), "What are the Kafka next actions?", chat=lambda p: seen.setdefault("p", p) or "ok")
        assert "Book a call with Bo Lin" in seen["p"] and "everyone" in seen["p"]
        assert "Kafka review" not in seen["p"]
        assert "Vandelay asked for pricing." in seen["p"] and "Hooli runs a PoC" not in seen["p"]  # sentence by sentence
        assert "Qualify buyer" not in seen["p"] and "Bo Lin wants a demo." in seen["p"]  # no name: same account as before
        assert "rests on one call" not in seen["p"]  # names the company of another account's person
    finally:
        db.close()


def test_top_units_and_coverage():
    from app.services.account_brief import context_text, coverage, top_units

    org = [{"id": "r", "name": "Root Boss", "unit": "K", "title": "CIO", "parent": ""},
           {"id": "a", "name": "Ann Head", "unit": "K-A", "title": "Data & AI", "parent": "r"},
           {"id": "a1", "name": "Al One", "unit": "K-A/1", "title": "Architect", "parent": "a"},
           {"id": "a2", "name": "Al Two", "unit": "K-A/2", "title": "Engineer", "parent": "a1"},
           {"id": "b", "name": "Ben Head", "unit": "K-B", "title": "Cloud", "parent": "r"}]
    tops = top_units(org)
    assert tops["a2"]["id"] == "a" and tops["b"]["id"] == "b" and tops["r"]["id"] == "r"
    rows = coverage(org, contacts={"Al Two"}, in_plays={"Al One", "Al Two"})
    assert [(r["unit"], r["people"], r["known"], r["in_plays"]) for r in rows] == [
        ("K-A", 3, ["Al Two"], ["Al One"]), ("K", 1, [], []), ("K-B", 1, [], [])]
    text = context_text({"play_groups": [], "people": [org[3]], "managers": {}, "top_units": {"a2": org[1]}, "units": rows,
                         "contacts": [], "notes": [], "wiki": ""}, {})
    assert "in the top unit K-A (Data & AI, head Ann Head)" in text and "K-B (Cloud) · head Ben Head: 1 people, no customer contact" in text
    assert "K-A (Data & AI) · head Ann Head: 3 people, 1 customer contacts (Al Two); 1 more named in plays" in text
    assert "BIGGEST TOP UNIT WITHOUT A CUSTOMER CONTACT, COMPUTED: K (CIO), head Root Boss, 1 people. " in text


def test_initiatives_question_gets_the_computed_counts(tmp_path):
    from app.services.account_brief import AccountContext, retrieve

    wiki_ = _wiki(tmp_path)
    (wiki_.folder / "analyses" / "init-lakehouse.md").write_text("---\ntype: initiative\naccount: acct-vandelay\n---\n# Lakehouse\n")
    for i in range(3):
        (wiki_.folder / "analyses" / f"deck-{i}.md").write_text(f"---\ntype: deck\naccount: acct-vandelay\n---\n# Deck {i}\n\n[[init-lakehouse]]\n")
    wiki = Wiki(wiki_.folder, wiki_.plays_file)
    db = SessionLocal()
    try:
        v = db.query(Account).filter(Account.name == "Vandelay").first() or Account(name="Vandelay")
        db.add(v); db.commit()
        ctx = AccountContext(db, v, {"account_map": {"acct-vandelay": v.id}, "_document_vectors": NoVectors()}, wiki, PresalesLoop(tmp_path / "x"))
        assert retrieve(ctx, "Which initiatives came up most?")["initiatives"] == [{"slug": "init-lakehouse", "title": "Lakehouse", "pages": 3, "by_type": {"deck": 3}}]
        assert retrieve(ctx, "Who runs Kafka?")["initiatives"] == []
        assert retrieve(ctx, "What is our biggest gap?")["units"] == []  # a gap is not an org question
    finally:
        db.close()


def test_a_follow_up_question_keeps_the_conversation(tmp_path):
    from app.services.account_brief import conversation_text

    wiki = _wiki(tmp_path)
    db = SessionLocal()
    try:
        v = db.query(Account).filter(Account.name == "Vandelay").first() or Account(name="Vandelay")
        db.add(v); db.commit()
        cfg = {"account_map": {"acct-vandelay": v.id}, "_document_vectors": NoVectors()}
        seen = {}
        history = [{"question": "Prepare me to present Kafka discovery", "answer": "Start with the latency pain. " * 200}]
        ask(db, v, cfg, wiki, PresalesLoop(tmp_path / "x"), "And who should be in the room?", history=history,
            chat=lambda p: seen.setdefault("p", p) or "ok")
        prompt = seen["p"]
        assert "CONVERSATION SO FAR" in prompt and "Q: Prepare me to present Kafka discovery" in prompt
        assert prompt.index("CONVERSATION SO FAR") < prompt.index("Question: And who should be in the room?")
        assert "Bo Lin" in prompt  # the short follow-up still finds the Kafka discovery people through the earlier question
        assert len(conversation_text(history)) < 1700  # earlier answers are shortened
        seen.clear()
        ask(db, v, cfg, wiki, PresalesLoop(tmp_path / "x"), "Who runs discovery?", chat=lambda p: seen.setdefault("p", p) or "ok")
        assert "CONVERSATION SO FAR" not in seen["p"]
    finally:
        db.close()


def test_next_action_questions_see_whats_going_on_and_the_news(tmp_path):
    from datetime import date, timedelta

    from app.models.action_item import ActionItem

    wiki = _wiki(tmp_path)
    cache = tmp_path / "news.json"
    cache.write_text(json.dumps({"fetched_at": "2026-10-18T08:00:00+00:00", "errors": [], "items": [
        {"source": "Vendor blog", "title": "Kafka 4 brings faster replay", "link": "https://example.com/k4",
         "date": "2026-10-14", "summary": "Kafka release", "feed_accounts": ["*"]}]}))
    db = SessionLocal()
    try:
        v = db.query(Account).filter(Account.name == "Vandelay").first() or Account(name="Vandelay")
        db.add(v); db.flush()
        db.add(ActionItem(account_id=v.id, title="Send the Kafka sizing", status="open", due_date=date.today() - timedelta(days=3)))
        db.commit()
        cfg = {"account_map": {"acct-vandelay": v.id}, "_document_vectors": NoVectors(), "_news_cache": str(cache),
               "news": {"feeds": [{"name": "Vendor blog", "url": "https://example.com/feed", "accounts": ["*"]}]}}
        seen = {}
        ask(db, v, cfg, wiki, PresalesLoop(tmp_path / "x"), "What should I do next?", chat=lambda p: seen.setdefault("p", p) or "ok")
        p = seen["p"]
        assert "WHAT'S GOING ON, COMPUTED" in p and "open activity OVERDUE" in p and "Send the Kafka sizing" in p
        assert "NEWS MATCHED TO THIS ACCOUNT" in p and "Kafka 4 brings faster replay" in p
        seen.clear()
        ask(db, v, cfg, wiki, PresalesLoop(tmp_path / "x"), "Who runs Kafka?", chat=lambda p: seen.setdefault("p", p) or "ok")
        assert "NEWS MATCHED" not in seen["p"]  # only for next-action questions
    finally:
        db.close()


def test_general_pages_must_fit_the_account(tmp_path):
    wiki_ = _wiki(tmp_path)
    (wiki_.folder / "analyses" / "data-caveats.md").write_text("---\ntype: analysis\n---\n# Data caveats\n\nThe Kafka attendee counts differ by two.\n")
    (wiki_.folder / "people" / "person-zed.md").write_text("---\ntype: person\n---\n# Zed Ray (Otherworld AG)\n\nKafka fan.\n")
    wiki = Wiki(wiki_.folder, wiki_.plays_file)
    db = SessionLocal()
    try:
        v = db.query(Account).filter(Account.name == "Vandelay").first() or Account(name="Vandelay")
        db.add(v); db.commit()
        cfg = {"account_map": {"acct-vandelay": v.id}, "_document_vectors": NoVectors()}
        seen = {}
        ask(db, v, cfg, wiki, PresalesLoop(tmp_path / "x"), "What about Kafka?", chat=lambda p: seen.setdefault("p", p) or "ok")
        p = seen["p"]
        assert "Kafka at" in p                                 # a theme page stays
        assert "attendee counts differ" not in p              # an analysis that does not mention Vandelay
        assert "Otherworld" not in p                          # a person with no known account, not named in the question
        seen.clear()
        ask(db, v, cfg, wiki, PresalesLoop(tmp_path / "x"), "Who is Zed Ray?", chat=lambda p: seen.setdefault("p", p) or "ok")
        assert "Otherworld" in seen["p"]                      # named: included
    finally:
        db.close()
