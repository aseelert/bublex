"""The sales methods Bublex ships as playbooks: found with no skills folder, short enough to reach the model
whole, generic (no customer or person), and a user skill with the same name wins."""
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.services.playbooks import BUILTIN_SKILLS, CORE_CHARS, condense, list_skills, skill_folders  # noqa: E402

NAMES = ["buyer-enablement", "case-for-change", "doing-discovery", "great-demo", "value-business-case"]


def test_shipped_methods_are_found_without_any_skills_folder():
    skills = list_skills(skill_folders({}))
    assert [s["name"] for s in skills] == NAMES
    for s in skills:
        assert s["description"] and "## Result for this account" in s["body"]
        assert condense(s["body"]) == s["body"], f"{s['name']} is longer than {CORE_CHARS} characters and would be cut"


def test_shipped_methods_name_no_customer_or_person():
    text = " ".join(p.read_text(encoding="utf-8") for p in BUILTIN_SKILLS.glob("*/SKILL.md")).lower()
    for word in ("angelo", "bmw", "volkswagen", "nwind", "carsten", "alexander", "@"):
        assert word not in text


def test_builtin_skills_can_be_turned_off_and_user_skills_win(tmp_path):
    assert list_skills(skill_folders({"builtin_skills": False})) == []
    own = tmp_path / "great-demo"
    own.mkdir()
    (own / "SKILL.md").write_text('---\nname: "great-demo"\ndescription: "Mine"\n---\n# Mine\n')
    skills = {s["name"]: s for s in list_skills(skill_folders({"skills_folders": [str(tmp_path)]}))}
    assert skills["great-demo"]["description"] == "Mine" and len(skills) == len(NAMES)
