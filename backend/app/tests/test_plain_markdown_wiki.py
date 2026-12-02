"""A plain markdown folder (no acct-/person- names, folders and frontmatter instead) works like the reference wiki."""
from types import SimpleNamespace

from app.services.personal_sources import Wiki


def vault(tmp_path):
    v = tmp_path / "Vault"
    (v / "Customers" / "Acme Motors").mkdir(parents=True)
    (v / "People").mkdir()
    (v / "Topics").mkdir()
    (v / "Customers" / "Acme Motors.md").write_text("Car maker, runs [[Kafka]] in the plants.\n")
    (v / "Customers" / "Acme Motors" / "2026-10-01 Workshop.md").write_text("Workshop notes about streaming.\n")
    (v / "People" / "Kim Buyer.md").write_text("---\naccount: Acme Motors\n---\nHead of data platforms.\n")
    (v / "People" / "Sam Lee.md").write_text("Architect at [[Acme Motors]].\n")
    (v / "Topics" / "Kafka.md").write_text("---\ntype: theme\n---\nEvent streaming.\n")
    (v / "Next Actions.md").write_text("1. Send the recap to [[Kim Buyer]].\n")
    return v


def test_folders_and_frontmatter_define_accounts_and_people(tmp_path):
    w = Wiki(vault(tmp_path))
    assert [p["title"] for p in w.account_pages()] == ["Acme Motors"]
    assert set(w.person_slugs()) == {"Kim Buyer", "Sam Lee"}
    assert w.person_account("Kim Buyer") == "Acme Motors"                 # frontmatter account:
    assert w.person_account("Sam Lee") == "Acme Motors"                   # link to an account page
    assert [p["name"] for p in w.people_of("Acme Motors")] == ["Kim Buyer", "Sam Lee"]
    assert w.page_type("Kafka") == "theme" and not w.is_account("Kafka")
    assert len(w.next_actions()) == 1                                     # "Next Actions.md" is found too


def test_wiki_index_assigns_pages_in_a_plain_vault(tmp_path):
    from app.services import personal_sources_sync as S

    v = vault(tmp_path)
    acme = SimpleNamespace(id=7, name="Acme Motors")
    stored = {}

    class Vectors:
        def replace(self, path, account_id, title, modified, text, source="documents"):
            stored[title] = account_id
            return 1

        def keep_only(self, paths, source="documents"):
            return 0

    class FakeSync:
        dry_run, report, accounts = False, {}, [acme]

        def __init__(self):
            self.config = {"wiki": {"path": str(v)}, "_wiki_index_state": str(tmp_path / "s.json"), "_document_vectors": Vectors()}

        def account_for(self, key, title):
            return acme if "acme" in f"{key} {title}".lower() else None

    S._wiki_index(FakeSync())
    assert stored["Acme Motors"] == 7 and stored["Kim Buyer"] == 7 and stored["Sam Lee"] == 7
    assert stored["2026-10-01 Workshop"] == 7                               # inside the account's folder
    assert stored["Kafka"] == 0                                             # a general page: every account


def test_documented_org_chart_format(tmp_path):
    from app.services.account_brief import org_people

    (tmp_path / "w").mkdir()
    (tmp_path / "org.yaml").write_text("- id: p1\n  name: Kim Buyer\n  unit: IT-DP\n  title: Head of Data Platforms\n"
                                        "- id: p2\n  parent: p1\n  name: Sam Lee\n  unit: IT-DP/2\n  title: Architect\n")
    people = org_people(Wiki(tmp_path / "w", org_file=tmp_path / "org.yaml"))
    assert [(p["name"], p["unit"], p["parent"]) for p in people] == [("Kim Buyer", "IT-DP", ""), ("Sam Lee", "IT-DP/2", "p1")]
