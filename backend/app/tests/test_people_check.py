"""Playbook answers: names, units and titles checked against the org chart and contacts."""
from app.services.people_check import NOT_FOUND, directory, footnote, name_key, verify_people

ORG = [
    {"name": "Dr. Jana Ostrowski", "unit": "K-PLT", "title": "Group Production Platform"},
    {"name": "Bernd Hollmann", "unit": "K-APP/2", "title": "Product Manager Cloud Desktop"},
    {"name": "Lea Brandt", "unit": "K-DAT/1", "title": "Data Foundation and Ingestion"},
]
CONTACTS = [{"name": "Tom Weiler", "title": "K-SEC/4 · Information Security (SOC, Sentinel)"}]


def known():
    return directory(ORG, CONTACTS)


def test_name_key_ignores_title_and_middle_names():
    assert name_key("Dr. Jana Ostrowski") == name_key("Jana Ostrowski") == "jana ostrowski"
    assert name_key("Jana (JO) Maria Ostrowski") == "jana ostrowski"


def test_someone_elses_title_is_replaced_by_the_real_one():
    text = "| Business Owner | Jana Ostrowski (K-APP/2 · Product Manager Cloud Desktop) | workshop |"
    out, changes = verify_people(text, known())
    assert "Jana Ostrowski (K-PLT · Group Production Platform)" in out
    assert "Cloud Desktop" not in out
    assert changes == [{"name": "Jana Ostrowski", "kind": "corrected", "claimed": "K-APP/2 · Product Manager Cloud Desktop",
                        "real": "K-PLT · Group Production Platform"}]


def test_right_or_shortened_title_is_left_alone():
    text = ("Lea Brandt (K-DAT/1 · Data Foundation and Ingestion) and Tom Weiler (K-SEC/4 · Information Security) "
            "and Bernd Hollmann (recent contact)")
    out, changes = verify_people(text, known())
    assert out == text and changes == []


def test_title_with_parentheses_is_compared_whole():
    out, changes = verify_people("Tom Weiler (K-SEC/4 · Information Security (SOC, Sentinel)) runs it.", known())
    assert changes == [] and out.endswith("runs it.")


def test_name_in_no_source_is_marked_and_the_team_is_not():
    text = "Ask Petra Nowak (K-XYZ · Head of AI) with Angelo Rossi (Acme · Architect)."
    out, changes = verify_people(text, known(), others=["Angelo Rossi"])
    assert f"Petra Nowak (K-XYZ · Head of AI) {NOT_FOUND}" in out
    assert "Angelo Rossi (Acme · Architect)." in out
    assert [c["kind"] for c in changes] == ["not_found"]


def test_bold_names_and_initials_are_checked_too():
    text = "* **Jana Ostrowski** (VW production · undefined) and **B. Hollmann** (K-APP/2 · Product Manager Cloud Desktop)"
    out, changes = verify_people(text, known())
    assert "**Jana Ostrowski** (K-PLT · Group Production Platform)" in out
    assert [c["name"] for c in changes] == ["Jana Ostrowski"]


def test_footnote_says_what_changed():
    _, changes = verify_people("Jana Ostrowski (K-APP/2 · PM) and Petra Nowak (K-XYZ · Head)", known())
    note = footnote(changes)
    assert "Jana Ostrowski" in note and "Petra Nowak" in note and "not checked" in note
    assert footnote([]) == ""
