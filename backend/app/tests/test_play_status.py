"""Play status: potential (talked about) against progression (an open opportunity for the play)."""
from types import SimpleNamespace as NS

from app.services.account_brief import play_status

PLAY = {"name": "CDC", "keywords": ["CDC", "replication"]}


def opp(id, title, stage=None, archived=False, note_ids=()):
    return NS(id=id, title=title, stage=stage, archived=archived, link=f"https://crm.example/{id}", note_ids=list(note_ids))


def test_opportunity_named_after_the_play_gives_its_furthest_stage():
    s = play_status(PLAY, True, [], [opp(1, "Orbit2 replication PoC", "qualify"), opp(2, "CDC rollout", "propose"), opp(3, "Other", "design")])
    assert s["kind"] == "advanced" and s["label"] == "Opportunity at Propose (+1)" and s["opportunity"]["id"] == 2


def test_opportunity_found_through_a_linked_note():
    note = NS(id=7, title="Call", content="They asked about CDC from the mainframe.")
    s = play_status(PLAY, True, [note], [opp(1, "MOD Data Intelligence", "qualify", note_ids=[7])])
    assert s["kind"] == "early" and s["label"] == "Opportunity at Qualify"


def test_talked_about_without_opportunity_is_a_gap_and_closed_ones_do_not_count():
    s = play_status(PLAY, True, [], [opp(1, "CDC", "closed"), opp(2, "CDC old", "design", archived=True), opp(3, "Sentinel", "design")])
    assert s == {"kind": "gap", "label": "Talked about, no opportunity yet", "opportunity": None}


def test_not_raised():
    assert play_status(PLAY, False, [], [])["kind"] == "not_raised"
    # short all-caps keywords match case-sensitively, as in the play's evidence
    assert play_status(PLAY, False, [], [opp(1, "cdc-like naming")])["kind"] == "not_raised"


def test_a_play_only_the_copied_wiki_page_names_is_not_a_gap():
    from app.services.account_brief import play_fit

    wiki = NS(id=1, title="Wiki · Acme", content="Interest in CDC inferred from his role.\n\nSource: wiki · acct-acme", assigned_customers=[])
    fit = play_fit(PLAY, [wiki], [])
    assert fit["raised"] and fit["customer_mentions"] == 0
    s = play_status(PLAY, fit["customer_mentions"] > 0, [wiki], [], wiki_only=True)
    assert s["kind"] == "not_raised" and s["label"] == "Only in your wiki, not raised with the customer yet"
    call = NS(id=2, title="Call", content="They asked about CDC.", assigned_customers=[])
    assert play_fit(PLAY, [wiki, call], [])["customer_mentions"] == 1
