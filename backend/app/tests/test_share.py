"""Share files: groups, accounts, people and customer contacts for a colleague, and the full 1:1 export.

The service tests use one temporary SQLite database per "installation"; the REST and MCP tests run on the app database
of the test run.
"""
import json
import os
import re
import sys
import tempfile
from datetime import date, datetime, time

import pytest

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_share.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

import app.models  # noqa: E402,F401
from app import sponsor  # noqa: E402
from app.api.backup_settings import _settings_row  # noqa: E402
from app.database import Base, SessionLocal, enable_sqlite_foreign_keys, init_db  # noqa: E402
from app.features import set_enabled  # noqa: E402
from app.main import app as fastapi_app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.account_import import AccountImport  # noqa: E402
from app.models.action_item import ActionItem, ActionItemNote, ActionItemPerson, ActionItemStatus  # noqa: E402
from app.models.cluster import Cluster  # noqa: E402
from app.models.customer import Customer  # noqa: E402
from app.models.entity_event import EntityEvent  # noqa: E402
from app.models.linkedin import LinkedInContact, LinkedInOutreach  # noqa: E402
from app.models.note import Note, NoteAssignment, NoteTag  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
from app.models.note_link import NoteLink  # noqa: E402
from app.models.note_version import NoteVersion  # noqa: E402
from app.models.opportunity import Opportunity, OpportunityActionItem, OpportunityNote  # noqa: E402
from app.models.person import Person  # noqa: E402
from app.models.recurring_action_item import RecurrencePattern, RecurringActionItem  # noqa: E402
from app.models.role import Role  # noqa: E402
from app.schemas.share import parse_share  # noqa: E402
from app.services import account_export_service as bundles  # noqa: E402
from app.services import share_service as svc  # noqa: E402
from app.services.share_service import ShareOptions, ShareRequest  # noqa: E402

ALL = {"groups": "all", "accounts": "all", "people": "all", "customers": "all"}
HIDDEN_TEXT = "text of the hidden note 4711"


@pytest.fixture(autouse=True)
def reindex_spy(monkeypatch):
    queued = []
    monkeypatch.setattr(bundles, "_queue_reindex", lambda db, ids: queued.extend(ids) or len(ids))
    return queued


@pytest.fixture
def make(tmp_path):
    sessions = []

    def _make(name="db"):
        engine = create_engine(f"sqlite:///{tmp_path / (name + '.db')}", connect_args={"check_same_thread": False})
        enable_sqlite_foreign_keys(engine)
        Base.metadata.create_all(engine)
        sessions.append(sessionmaker(autocommit=False, autoflush=False, bind=engine)())
        return sessions[-1]

    yield _make
    for session in sessions:
        session.close()


def seed(db):
    """Two groups, two accounts, a personal account, two people with one name, contacts."""
    architect = Role(name="Architect", color="#123456", icon_name="Compass")
    north, south = Cluster(name="North", description="Northern accounts"), Cluster(name="South")
    acme = Account(name="Acme Retail", color="#112233", location_city="Berlin", clusters=[north])
    blue = Account(name="Bluefield Energy", clusters=[north, south])
    private = Account(name="My garden", is_personal=True)
    alex = Person(name="Alex Morgan", role=architect, role_type="Architect", email="alex@example.com", phone="1", accounts=[acme, blue])
    alex_two = Person(name="Alex Morgan", email="alex.two@example.com", accounts=[blue])
    priya = Person(name="Priya Nair", title="Lead", show_in_main_filter=True)
    gardener = Person(name="Gus Green", accounts=[private])
    carla = Customer(name="Carla Stone", title="CIO", email="carla@acme.example", accounts=[acme])
    db.add_all([architect, north, south, acme, blue, private, alex, alex_two, priya, gardener, carla])
    db.commit()
    return {"acme": acme, "blue": blue, "private": private, "alex": alex, "alex_two": alex_two, "priya": priya, "carla": carla, "north": north, "south": south}


def seed_content(db, rows):
    acme, blue = rows["acme"], rows["blue"]
    when = datetime(2026, 3, 4, 10, 0)
    acme.health_cadence_days, acme.health_note = 14, "call monthly"
    n1 = Note(account_id=acme.id, title="Kickoff", content="hello", created_at=when, updated_at=when, position=0, assigned_customers=[rows["carla"]])
    n2 = Note(account_id=blue.id, title="Follow-up", content="see acme", created_at=when, updated_at=when, position=0)
    secret = Note(account_id=blue.id, title="Secret plan", content=HIDDEN_TEXT, is_sensitive=True, created_at=when, updated_at=when, position=1)
    n1.assignments = [NoteAssignment(person=rows["alex"]), NoteAssignment(person=rows["alex_two"])]
    n1.tags = [NoteTag(tag_name="demo")]
    rec = RecurringActionItem(account_id=acme.id, title="Weekly", recurrence_pattern=RecurrencePattern.WEEKLY, next_generation_date=date(2027, 1, 1), created_at=when, updated_at=when)
    db.add_all([n1, n2, secret, rec])
    db.flush()
    n2.parent_note_id = n1.id
    act = ActionItem(account_id=acme.id, title="Send offer", status=ActionItemStatus.COMPLETED, due_date=date(2026, 4, 1), due_time=time(9, 0), completed_at=when,
                     auto_archive_exempt=True, created_at=when, updated_at=datetime(2026, 3, 9), parent_recurring_id=rec.id, assigned_customers=[rows["carla"]])
    opp = Opportunity(account_id=blue.id, title="Deal", link="https://crm.example/1", stage="design", amount=10, created_at=when, updated_at=when)
    contact = LinkedInContact(account_id=acme.id, name="Carla Stone", linkedin_url="https://linkedin.example/carla", customer_id=rows["carla"].id, status="sent", created_at=when, updated_at=when)
    db.add_all([act, opp, contact])
    db.flush()
    db.add_all([
        ActionItemNote(action_item_id=act.id, note_id=n1.id), ActionItemNote(action_item_id=act.id, note_id=n2.id), ActionItemPerson(action_item_id=act.id, person_id=rows["alex_two"].id),
        OpportunityNote(opportunity_id=opp.id, note_id=n1.id), OpportunityNote(opportunity_id=opp.id, note_id=n2.id), OpportunityActionItem(opportunity_id=opp.id, action_item_id=act.id),
        NoteLink(source_note_id=n1.id, target_note_id=n2.id, link_type="related"),
        NoteVersion(note_id=n1.id, version_number=1, title="Kickoff", content="draft", created_at=when),
        NoteImage(note_id=n1.id, filename="x.txt", mime_type="text/plain", data=b"bytes", kind="file", size_bytes=5, created_at=when),
        LinkedInOutreach(account_id=acme.id, contact_id=contact.id, recipient_name="Carla", message="Hi Carla", created_at=when, updated_at=when),
    ])
    db.commit()


def share_of(db, encrypted=False, **request):
    return parse_share(json.loads(json.dumps(svc.build_share(db, ShareRequest(**request), encrypted=encrypted))))


def do_import(db, share, **options):
    return svc.apply_plan(db, svc.build_plan(db, share, ShareOptions(**options)))


def names(db, model):
    return sorted(r.name for r in db.query(model))


def by_name(share, kind, name, n=0):
    return [r for r in getattr(share, kind) if r.name == name][n].ref


# ------------------------------------------------------------------ export


def test_directory_has_no_notes_and_nothing_private(make):
    db = make()
    seed_content(db, seed(db))
    raw = json.dumps(svc.build_share(db, ShareRequest(**ALL)))
    share = parse_share(json.loads(raw))
    assert share.content == [] and share.cross_links == []
    for text in (HIDDEN_TEXT, "Kickoff", "Send offer", "call monthly", "Hi Carla", "My garden", "Gus Green"):
        assert text not in raw
    assert "personal account" not in raw  # the colleague does not learn that there are any, the sender does
    assert any("personal" in w for w in svc.export_summary(db, ShareRequest(**ALL))["warnings"])
    assert not any(p.show_in_main_filter for p in share.people)
    assert (len(share.groups), len(share.accounts), len(share.people), len(share.customers)) == (2, 2, 3, 1)


def test_people_of_personal_accounts_stay_out_when_picked_one_by_one(make):
    db = make()
    rows = seed(db)
    gus = db.query(Person).filter_by(name="Gus Green").one()
    request = dict(people=[gus.id, rows["alex"].id])
    assert "Gus Green" not in [p.name for p in share_of(db, **request).people]
    assert any("personal" in w for w in svc.export_summary(db, ShareRequest(**request))["warnings"])
    assert "Gus Green" in [p.name for p in share_of(db, include_personal=True, **request).people]


def test_single_kinds_and_linked_records(make):
    db = make()
    rows = seed(db)
    only = share_of(db, people=[rows["alex"].id], include_linked=False)
    assert (len(only.people), only.accounts, only.people[0].accounts) == (1, [], [])
    assert any("2 link(s)" in w for w in only.export_warnings)
    linked = share_of(db, people=[rows["alex_two"].id])
    assert [a.name for a in linked.accounts] == ["Bluefield Energy"] and len(linked.people) == 1  # not the whole team
    group = share_of(db, groups=[rows["south"].id])
    assert {a.name for a in group.accounts} == {"Bluefield Energy"} and {p.email for p in group.people} == {"alex@example.com", "alex.two@example.com"}
    assert {g.name for g in group.groups} == {"North", "South"}
    with pytest.raises(bundles.AccountExportError):
        svc.build_share(db, ShareRequest())
    with pytest.raises(bundles.AccountExportError):
        svc.build_share(db, ShareRequest(accounts=[999]))


def test_personal_account_needs_the_explicit_switch(make):
    db = make()
    rows = seed(db)
    with pytest.raises(bundles.AccountExportError):
        svc.build_share(db, ShareRequest(accounts=[rows["private"].id]))
    assert share_of(db, accounts=[rows["private"].id], include_personal=True).accounts[0].is_personal


# ------------------------------------------------------------------ import of the directory


def test_import_into_empty_keeps_everything_and_repeats_safely(make):
    source, target = make("a"), make("b")
    seed(source)
    share = share_of(source, **ALL)
    result = do_import(target, share)
    assert names(target, Person) == ["Alex Morgan", "Alex Morgan", "Priya Nair"]
    alex = target.query(Person).filter(Person.email == "alex@example.com").one()
    assert alex.role.name == alex.role_type == "Architect" and alex.role.color == "#123456" and alex.phone == "1"
    assert {a.name for a in alex.accounts} == {"Acme Retail", "Bluefield Energy"}
    assert target.query(Cluster).filter_by(name="North").one().description == "Northern accounts"
    assert {c.name for c in target.query(Account).filter_by(name="Bluefield Energy").one().clusters} == {"North", "South"}
    assert target.query(Note).count() == 0 and target.query(AccountImport).count() == 0 and result["content"] is None
    assert {e.source for e in target.query(EntityEvent)} == {"import"}

    again = do_import(target, share)
    assert all(kind["create"] == 0 for kind in again["summary"].values())
    assert again["links_added"] == {"accounts": 0, "people": 0, "customers": 0} and target.query(Person).count() == 3


def test_colleague_with_own_data(make, monkeypatch):
    from app.services import embedding_queue

    requeued = []
    monkeypatch.setattr(embedding_queue, "requeue_notes", lambda db, ids: requeued.extend(ids) or len(ids))
    source, target = make("a"), make("b")
    seed(source)
    own = Account(name="ACME retail", location_city="Hamburg")
    target.add_all([Account(name="Other"), own, Person(name="Morgan, Alex", email="ALEX@example.com", title="Mine"),
                    Customer(name="Carla Stone", email="other@else.example"), Cluster(name="north")])
    target.flush()
    note = Note(account_id=own.id, title="mine", content="mine")
    target.add(note)
    target.commit()
    share = share_of(source, **ALL)
    plan = svc.plan_to_dict(svc.build_plan(target, share))
    carla = next(r for r in plan["records"] if r["name"] == "Carla Stone")
    assert carla["action"] == "create" and carla["candidates"][0]["reason"] == "same name, different e-mail"
    assert target.query(Account).count() == 2  # the preview wrote nothing

    do_import(target, share)
    target.expire_all()
    assert own.location_city == "Hamburg" and own.color == "#112233" and own.name == "ACME retail"  # filled, not overwritten
    alex = target.query(Person).filter(Person.name == "Morgan, Alex").one()
    assert (alex.title, alex.phone, alex.email, alex.role.name) == ("Mine", "1", "ALEX@example.com", "Architect")
    assert own in alex.accounts
    assert names(target, Account) == ["ACME retail", "Bluefield Energy", "Other"] and names(target, Cluster) == ["South", "north"]
    assert target.query(Customer).filter(Customer.name == "Carla Stone").count() == 2
    assert requeued == [note.id]  # the team of an account with notes changed


def test_decisions_and_links_override_the_proposal(make):
    source, target = make("a"), make("b")
    seed(source)
    mine = Account(name="Harbor Insurance")
    known = Person(name="A. M.")
    target.add_all([mine, known, Account(name="Acme Retail"), Cluster(name="North")])
    target.commit()
    share = share_of(source, **ALL)
    acme, blue, north = by_name(share, "accounts", "Acme Retail"), by_name(share, "accounts", "Bluefield Energy"), by_name(share, "groups", "North")
    alex = next(p.ref for p in share.people if p.email == "alex@example.com")
    carla, priya = share.customers[0].ref, by_name(share, "people", "Priya Nair")
    options = dict(
        decisions={acme: {"action": "create"}, north: {"action": "create"}, blue: {"action": "skip"}, alex: {"action": "use", "id": known.id}},
        links={priya: [mine.id, acme], carla: [mine.id]},
    )
    plan = svc.build_plan(target, share, ShareOptions(**options))
    assert any("skipped" in w for w in plan.warnings)
    svc.apply_plan(target, plan)
    target.expire_all()
    assert names(target, Account) == ["Acme Retail", "Acme Retail (2)", "Harbor Insurance"]
    assert names(target, Cluster) == ["North", "North (2)", "South"]
    assert {a.name for a in target.query(Person).filter_by(name="Priya Nair").one().accounts} == {"Harbor Insurance", "Acme Retail (2)"}
    assert [a.name for a in target.query(Customer).one().accounts] == ["Harbor Insurance"]
    assert known.name == "A. M." and known.email == "alex@example.com" and [a.name for a in known.accounts] == ["Acme Retail (2)"]


def test_two_accounts_with_one_name_repeat_safely(make):
    source, target = make("a"), make("b")
    source.add_all([Account(name="Acme", location_city="Berlin"), Account(name="Acme", location_city="Rome")])
    source.commit()
    target.add(Account(name="Acme"))
    target.commit()
    share = share_of(source, accounts="all")
    do_import(target, share)
    assert names(target, Account) == ["Acme", "Acme (2)"]
    do_import(target, share)
    assert names(target, Account) == ["Acme", "Acme (2)"]


def test_numbered_name_never_picks_a_personal_account(make):
    source, target = make("a"), make("b")
    source.add_all([Account(name="Acme", location_city="Berlin"), Account(name="Acme", location_city="Rome")])
    source.commit()
    target.add_all([Account(name="Acme"), Account(name="Acme (2)", is_personal=True)])
    target.commit()
    do_import(target, share_of(source, accounts="all"))
    assert names(target, Account) == ["Acme", "Acme (2)", "Acme (3)"]


def test_similar_account_is_offered_not_chosen(make):
    source, target = make("a"), make("b")
    seed(source)
    target.add_all([Account(name="Acme Retail GmbH"), Account(name="Bluefield Energy", is_personal=True)])
    target.commit()
    plan = svc.plan_to_dict(svc.build_plan(target, share_of(source, accounts="all")))
    acme, blue = (next(r for r in plan["records"] if r["name"] == n) for n in ("Acme Retail", "Bluefield Energy"))
    assert acme["action"] == "create" and [(c["name"], c["reason"]) for c in acme["candidates"]] == [("Acme Retail GmbH", "similar name")]
    assert blue["candidates"] == []  # a personal account is not even mentioned


def test_bad_decisions_block_or_fail_and_write_nothing(make):
    source, target = make("a"), make("b")
    seed(source)
    private = Account(name="Home", is_personal=True)
    target.add(private)
    target.commit()
    share = share_of(source, accounts="all")
    ref = share.accounts[0].ref
    for options in ({"decisions": {ref: {"action": "use", "id": 999}}}, {"decisions": {ref: {"action": "use", "id": private.id}}}, {"links": {share.people[0].ref: [999]}}):
        with pytest.raises(bundles.ImportBlocked):
            do_import(target, share, **options)
    for options in ({"decisions": {"zz": {"action": "skip"}}}, {"links": {share.people[0].ref: ["g1"]}}):
        with pytest.raises(bundles.AccountExportError):
            do_import(target, share, **options)
    assert target.query(Account).count() == 1


# ------------------------------------------------------------------ full, 1:1


def normalised(share):
    data = share.model_dump()
    for key in ("bundle_id", "exported_at", "source", "export_warnings"):
        data.pop(key)
    for item in data["content"]:
        for key in ("bundle_id", "exported_at", "source", "export_warnings"):
            item["bundle"].pop(key)
        for note in item["bundle"]["notes"]:
            for attachment in note["attachments"]:
                attachment.pop("id")
    return data


def test_full_round_trip_is_identical(make):
    source, target = make("a"), make("b")
    seed_content(source, seed(source))
    request = dict(ALL, full=True, include_personal=True, include_sensitive=True, encrypted=True)
    first = share_of(source, **request)
    assert {x.kind for x in first.cross_links} == {"note_link", "parent_note", "activity_note", "opportunity_note", "opportunity_activity"}
    do_import(target, first)
    assert normalised(share_of(target, **request)) == normalised(first)

    before = {t.name: target.execute(t.select()).fetchall() for t in Base.metadata.sorted_tables}
    again = do_import(target, first)
    after = {t.name: target.execute(t.select()).fetchall() for t in Base.metadata.sorted_tables}
    assert again["content"] == [] and {k: len(v) for k, v in before.items()} == {k: len(v) for k, v in after.items()}


# Columns a full export and import does not carry, on purpose.
NOT_CARRIED = {
    "accounts.updated_at", "roles.created_at", "roles.updated_at", "clusters.updated_at", "note_links.created_at",
    "notes.position", "notes.location_visited",  # the import note goes first; replaced by the note type
    "notes.embedding_status", "notes.embedding_error", "notes.embedding_indexed_at", "notes.embedding_model",  # indexed again here
}


def test_full_copy_keeps_every_column(make):
    """Every free column gets a value, so one that is missing from the file shows up as a difference."""
    source, target = make("a"), make("b")
    seed_content(source, seed(source))
    tables = [Base.metadata.tables[t] for t in (
        "accounts", "persons", "customers", "clusters", "roles", "notes", "note_images", "note_versions", "note_links", "note_tags",
        "action_items", "recurring_action_items", "opportunities", "linkedin_contacts", "linkedin_outreaches")]
    fixed = {"deleted_at", "health_override_level", "storage_path", "outcome", "sf_id", "archived_by", "role_type", "salesforce_opportunities_link", "salesforce_opportunities_links", "salesforce_opportunities"}  # checked values, derived from others, or leaves the note out
    columns = [(t, c) for t in tables for c in t.columns if not c.primary_key and not c.foreign_keys]
    for table, column in columns:
        kind = column.type.python_type
        value = {datetime: datetime(2025, 1, 2, 3, 4), date: date(2025, 1, 2), time: time(3, 4), str: "ZZZ", int: 7, float: 7.0}.get(kind)
        if value is None or column.name in fixed or hasattr(column.type, "enums"):
            continue
        where = column.isnot(None) if kind is datetime and column.name in ("created_at", "updated_at") else column.is_(None)
        source.execute(table.update().where(where).values({column.name: value}))
    source.commit()
    source.expire_all()
    do_import(target, share_of(source, **dict(ALL, full=True, include_personal=True, include_sensitive=True, encrypted=True)))

    def values(db, table, column):
        query = table.select()
        if table.name == "notes":
            query = query.where(table.c.title.not_like("Account import%"))
        if table.name == "note_tags":
            query = query.where(table.c.tag_name != bundles.AUDIT_TAG)
        return sorted(repr(row._mapping[column.name]) for row in db.execute(query))

    lost = {f"{t.name}.{c.name}" for t, c in columns if values(source, t, c) != values(target, t, c)}
    assert lost <= NOT_CARRIED, lost - NOT_CARRIED


def test_an_attachment_without_its_file_does_not_stop_the_export(make):
    db = make()
    seed_content(db, seed(db))
    db.execute(NoteImage.__table__.update().values(storage_path="gone/x.txt"))
    db.commit()
    share = share_of(db, accounts="all", full=True)
    assert any("its file is missing" in w for w in share.export_warnings) and share.content


def test_full_import_keeps_same_name_people_and_the_chosen_person(make):
    source, target = make("a"), make("b")
    seed_content(source, seed(source))
    boss = Person(name="Someone Else")
    target.add(boss)
    target.commit()
    share = share_of(source, accounts="all", full=True)
    two = next(p.ref for p in share.people if p.email == "alex.two@example.com")
    do_import(target, share, decisions={two: {"action": "use", "id": boss.id}}, links={two: []})
    target.expire_all()
    note = target.query(Note).filter_by(title="Kickoff").one()
    assert {a.person.name for a in note.assignments} == {"Alex Morgan", "Someone Else"}
    assert boss.accounts == []  # the bundle does not put people back on the team
    assert target.query(ActionItemPerson).one().person_id == boss.id


def test_sensitive_notes_are_placeholders_or_need_encryption(make):
    db = make()
    seed_content(db, seed(db))
    raw = json.dumps(svc.build_share(db, ShareRequest(accounts="all", full=True)))
    assert HIDDEN_TEXT not in raw and "Secret plan" not in raw
    with pytest.raises(bundles.SensitiveRequiresEncryption):
        svc.build_share(db, ShareRequest(accounts="all", full=True, include_sensitive=True))


def test_note_limit_blocks_notes_but_not_the_directory(make, monkeypatch):
    source, target = make("a"), make("b")
    seed_content(source, seed(source))
    share = share_of(source, accounts="all", full=True)

    def full(db, adding):
        if adding:
            raise sponsor.NoteLimitReached(150, 150, adding)

    monkeypatch.setattr(sponsor, "room_for", full)
    assert svc.build_plan(target, share).blockers
    result = do_import(target, share, content=False)
    assert result["content"] is None and target.query(Account).count() == 2 and target.query(Note).count() == 0


def test_every_dependent_table_is_exported_or_named():
    """A new table that points at an exported one must be added to the full export or to NOT_EXPORTED, with a reason."""
    exported = {
        "accounts", "persons", "customers", "clusters", "roles", "account_clusters", "person_accounts", "customer_accounts", "notes", "note_assignments",
        "note_tags", "note_customers", "note_images", "note_versions", "note_links", "action_items", "action_item_notes", "action_item_persons",
        "action_item_customers", "recurring_action_items", "opportunities", "opportunity_notes", "opportunity_action_items", "linkedin_contacts", "linkedin_outreaches",
    }
    assert exported <= set(Base.metadata.tables)
    dependent = {t.name for t in Base.metadata.sorted_tables for fk in t.foreign_keys if fk.column.table.name in exported}
    assert dependent - exported == set(svc.NOT_EXPORTED)


# ------------------------------------------------------------------ REST and MCP

init_db()
client = TestClient(fastapi_app)


@pytest.fixture
def flag():
    def switch(on):
        db = SessionLocal()
        set_enabled(db, "account_export_import", on)
        db.close()
    yield switch
    switch(False)


def upload(path, data, options=None, passphrase=None):
    form = {k: v for k, v in {"options": json.dumps(options) if options else None, "passphrase": passphrase}.items() if v}
    return client.post(f"/api/share/import{path}", files={"file": ("x.bublex-share", data)}, data=form)


def new_account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def test_rest_round_trip_and_errors(flag):
    flag(False)
    account_id = new_account("Share Rest One")
    note = client.post("/api/share/export/preview", json={"accounts": [account_id]}).json()
    assert note["counts"]["accounts"] == 1 and note["content"] is None
    assert client.post("/api/share/export", json={"accounts": [account_id], "full": True}).status_code == 403
    assert client.post("/api/share/export", json={}).status_code == 400
    bad = client.post("/api/share/export", json={"accounts": [account_id], "nope": 1, "passphrase": "do not echo me"})
    assert bad.status_code == 422 and "do not echo me" not in bad.text

    plain = client.post("/api/share/export", json={"accounts": [account_id]})
    assert re.search(r'filename="bublex-share_[\d-]+\.bublex-share"', plain.headers["content-disposition"])
    preview = upload("/preview", plain.content).json()
    assert preview["records"][0]["action"] == "use" and preview["blockers"] == []
    done = upload("", plain.content, {"decisions": {"a1": {"action": "create"}}})
    assert done.status_code == 200 and done.json()["records"][0]["name"] == "Share Rest One (2)"
    assert upload("", plain.content, {"decisions": {"a1": {"action": "use", "id": 999999}}}).status_code == 422
    assert upload("", plain.content, {"decisions": {"a1": {"action": "delete"}}}).status_code == 422
    assert upload("/preview", b"not json").status_code == 400

    secret = client.post("/api/share/export", json={"accounts": [account_id], "passphrase": "correct horse"})
    assert b"Share Rest One" not in secret.content
    assert upload("/preview", secret.content).status_code == 400
    assert upload("/preview", secret.content, passphrase="wrong horse").status_code == 400
    assert upload("/preview", secret.content, passphrase="correct horse").status_code == 200


def test_each_importer_names_the_other_file(flag):
    flag(True)
    account_id = new_account("Share Rest Two")
    share = client.post("/api/share/export", json={"accounts": [account_id]}).content
    bundle = client.get(f"/api/accounts/{account_id}/export").content
    wrong = client.post("/api/accounts/import/preview", files={"file": ("x", share)})
    assert wrong.status_code == 400 and "share file" in wrong.text
    assert "one account" in upload("/preview", bundle).text


def test_full_file_without_the_switch_imports_the_directory_only(flag):
    flag(True)
    account_id = new_account("Share Rest Three")
    client.post(f"/api/accounts/{account_id}/notes", json={"title": "n", "content": "c"})
    data = client.post("/api/share/export", json={"accounts": [account_id], "full": True}).content
    assert upload("/preview", data).json()["content"]["notes"]["existing"] == 1
    flag(False)
    preview = upload("/preview", data).json()
    assert preview["content"] is None and any("switched off" in w for w in preview["warnings"])


def test_mcp_tools(tmp_path):
    db = SessionLocal()
    row = _settings_row(db)
    before = row.backup_directory
    row.backup_directory = str(tmp_path)
    db.commit()
    account_id = new_account("Share Mcp")

    def call(name, **arguments):
        answer = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}}).json()
        return answer["result"]

    try:
        made = call("bublex_export_share", accounts=[account_id])["structuredContent"]
        assert made["counts"]["accounts"] == 1 and os.path.dirname(made["path"]) == str(tmp_path / "account-exports")
        assert call("bublex_export_share", accounts=[account_id])["structuredContent"]["filename"].endswith("-2.bublex-share")
        preview = call("bublex_preview_share_import", file_path=made["filename"])["structuredContent"]
        assert preview["records"][0]["target"]["id"] == account_id
        done = call("bublex_import_share", file_path=made["filename"])["structuredContent"]
        assert done["summary"]["accounts"] == {"use": 1, "create": 0, "skip": 0}
        assert call("bublex_import_share", file_path="../notes.db")["isError"]
    finally:
        row.backup_directory = before
        db.commit()
        db.close()
