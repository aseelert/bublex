"""Account export / import service (issue #113, part 1): bundles, identity, modes, audit trail.

The service works on a session, so the tests build separate temporary SQLite databases (one per
"instance") with their own engines; the global application database is only touched by the last
tests, which go through the REST/MCP delete paths and also run on a temporary file.
"""
import base64
import json
import os
import sys
import tempfile
import uuid
from datetime import date, datetime, time

import pytest

_APP_DB = os.path.join(tempfile.gettempdir(), "account_export_service_app.db")
if os.path.exists(_APP_DB):
    os.remove(_APP_DB)
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_APP_DB}")
os.environ.setdefault("MILVUS_DATA_PATH", os.path.join(tempfile.gettempdir(), "account_export_service_milvus"))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

import app.models  # noqa: E402,F401  (registers every table)
from app.database import Base, enable_sqlite_foreign_keys  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.account_import import AccountImport  # noqa: E402
from app.models.action_item import ActionItem, ActionItemNote, ActionItemPerson, ActionItemStatus  # noqa: E402
from app.models.cluster import Cluster  # noqa: E402
from app.models.customer import Customer  # noqa: E402
from app.models.note import Note, NoteAssignment, NoteTag  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
from app.models.note_link import NoteLink  # noqa: E402
from app.models.note_version import NoteVersion  # noqa: E402
from app.models.opportunity import Opportunity, OpportunityActionItem, OpportunityNote  # noqa: E402
from app.models.person import Person  # noqa: E402
from app.models.recurring_action_item import RecurrencePattern, RecurringActionItem  # noqa: E402
from app.models.role import Role  # noqa: E402
from app.schemas.account_export import BundleFormatError  # noqa: E402
from app.services import account_export_service as svc  # noqa: E402
from app.services.audit_note import AUDIT_TAG, AuditNoteProtected, ensure_note_deletable, is_audit_note  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\nfake-image-bytes"
TODAY = date.today().isoformat()


@pytest.fixture(autouse=True)
def reindex_spy(monkeypatch):
    """Never touch the embedding queue; remember what an import asked to index."""
    queued = []

    def fake(db, note_ids):
        queued.append(list(note_ids))
        return len(note_ids)

    monkeypatch.setattr(svc, "_queue_reindex", fake)
    return queued


def make_db(tmp_path, name):
    engine = create_engine(f"sqlite:///{tmp_path / (name + '.db')}", connect_args={"check_same_thread": False})
    enable_sqlite_foreign_keys(engine)
    Base.metadata.create_all(engine)
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)()


def seed(db):
    """Account "Acme" with a bit of everything, plus a second account whose data must never leak."""
    architect, techsales, other_role = Role(name="Architect"), Role(name="Tech Sales"), Role(name="OtherRole")
    anna = Person(name="Anna Berg", role=architect, role_type="Architect")
    ben = Person(name="Ben Tech", role=techsales, role_type="Tech Sales")
    zed = Person(name="Zed Other", role=other_role)
    carla = Customer(name="Carla Kunde", title="CIO", email="carla@kunde.example", phone="123")
    dieter = Customer(name="Dieter Anders", email="dieter@anders.example")
    dach, other_cluster = Cluster(name="DACH"), Cluster(name="OtherCluster")
    acme = Account(name="Acme", color="#112233", icon_name="Building2", icon_color="#FFFFFF", location_city="Berlin", regional_zuordnung="Nord")
    acme.assigned_persons = [anna]
    acme.assigned_customers = [carla]
    acme.clusters = [dach]
    other = Account(name="Other Corp")
    other.assigned_persons = [zed]
    other.assigned_customers = [dieter]
    other.clusters = [other_cluster]
    db.add_all([acme, other, ben])
    db.flush()

    image_id = str(uuid.uuid4())
    n1 = Note(account_id=acme.id, title="Kickoff", content=f"Agenda ![shot](/api/images/{image_id})", meeting_type="customer",
              due_date=date(2026, 1, 5), position=0, created_at=datetime(2026, 1, 5, 9, 0, 0), updated_at=datetime(2026, 1, 6, 9, 0, 0))
    n2 = Note(account_id=acme.id, title="Follow-up", content="Next steps", position=1, created_at=datetime(2026, 1, 12, 9, 0, 0), updated_at=datetime(2026, 1, 12, 9, 0, 0))
    n3 = Note(account_id=acme.id, title="Salary talks", content="SECRET-SALARY 99k", is_sensitive=True, position=2, created_at=datetime(2026, 1, 13, 9, 0, 0))
    n4 = Note(account_id=acme.id, title="Old stuff", content="archived text", is_archived=True, position=3, created_at=datetime(2025, 5, 1, 9, 0, 0))
    o1 = Note(account_id=other.id, title="Other secret", content="OTHER-SECRET-CONTENT", position=0, created_at=datetime(2026, 2, 1, 9, 0, 0))
    db.add_all([n1, n2, n3, n4, o1])
    db.flush()
    n2.parent_note_id = n1.id
    db.add_all([
        NoteTag(note_id=n1.id, tag_name="kickoff"), NoteTag(note_id=n1.id, tag_name="strategy"), NoteTag(note_id=n2.id, tag_name="kickoff"),
        NoteTag(note_id=o1.id, tag_name="other-tag"),
        NoteAssignment(note_id=n1.id, person_id=anna.id), NoteAssignment(note_id=n1.id, person_id=ben.id),
        NoteAssignment(note_id=o1.id, person_id=zed.id),
        NoteLink(source_note_id=n2.id, target_note_id=n1.id, link_type="follows"),
        NoteLink(source_note_id=n1.id, target_note_id=o1.id, link_type="related"),  # leaves the account: must not be exported
        NoteVersion(note_id=n1.id, version_number=1, title="Kickoff v1", content="old agenda", created_by="me", created_at=datetime(2026, 1, 5, 10, 0, 0)),
        NoteVersion(note_id=n1.id, version_number=2, title="Kickoff v2", content="older agenda", created_at=datetime(2026, 1, 5, 11, 0, 0)),
        NoteImage(id=image_id, note_id=n1.id, filename=f"{image_id}.png", mime_type="image/png", data=PNG, kind="image", size_bytes=len(PNG), original_filename="shot.png"),
    ])
    n1.assigned_customers = [carla]
    o1.assigned_customers = [dieter]

    send = ActionItem(account_id=acme.id, title="Send proposal", description="by mail", status=ActionItemStatus.IN_PROGRESS, due_date=date(2026, 2, 1),
                      due_time=time(9, 30), position=0, created_at=datetime(2026, 1, 6, 8, 0, 0))
    done = ActionItem(account_id=acme.id, title="Old task", status=ActionItemStatus.COMPLETED, is_archived=True, position=1, created_at=datetime(2025, 6, 1, 8, 0, 0))
    other_task = ActionItem(account_id=other.id, title="Other task", position=0)
    weekly = RecurringActionItem(account_id=acme.id, title="Weekly sync", recurrence_pattern=RecurrencePattern.WEEKLY, recurrence_day=2,
                                 next_generation_date=date(2026, 3, 2), created_at=datetime(2026, 1, 1, 8, 0, 0))
    other_rec = RecurringActionItem(account_id=other.id, title="Other recurring", recurrence_pattern=RecurrencePattern.DAILY, next_generation_date=date(2026, 3, 2))
    db.add_all([send, done, other_task, weekly, other_rec])
    db.flush()
    send.parent_recurring_id = weekly.id
    send.assigned_customers = [carla]
    db.add_all([
        ActionItemNote(action_item_id=send.id, note_id=n1.id),
        ActionItemPerson(action_item_id=send.id, person_id=anna.id),
    ])
    renewal = Opportunity(account_id=acme.id, title="Renewal", link="https://acme.lightning.force.com/lightning/r/Opportunity/006gR000006VfcvQAC/view",
                          stage="propose", amount=25000, currency="EUR", last_checked=date(2026, 1, 20), position=0)
    box = Opportunity(account_id=acme.id, title="Box folder", link="https://app.box.com/folder/1", archived=True, position=1)
    secret_opp = Opportunity(account_id=other.id, title="Other deal", link="https://other.example/secret", position=0)
    db.add_all([renewal, box, secret_opp])
    db.flush()
    db.add_all([
        OpportunityNote(opportunity_id=renewal.id, note_id=n1.id),
        OpportunityActionItem(opportunity_id=renewal.id, action_item_id=send.id),
    ])
    db.commit()
    return {"acme": acme.id, "other": other.id, "n1": n1.id, "n3": n3.id, "image": image_id}


LEAK_TOKENS = ["OTHER-SECRET", "Zed Other", "Dieter", "other.example", "OtherCluster", "Other task", "Other recurring", "Other Corp", "other-tag", "OtherRole"]


def table_counts(db):
    names = [row[0] for row in db.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"))]
    return {name: db.execute(text(f'SELECT count(*) FROM "{name}"')).scalar() for name in names}


def full_bundle(db, ids, **kwargs):
    return svc.export_account(db, ids["acme"], list(svc.SECTIONS), **kwargs)


# ---------------------------------------------------------------------------- export


def test_export_contains_every_section(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)
    bundle = full_bundle(db, ids)

    assert bundle["schema_version"] == 1
    uuid.UUID(bundle["bundle_id"])
    assert bundle["exported_at"].endswith("+00:00")
    assert set(bundle["source"]) == {"app_version", "git_commit", "instance"}
    assert bundle["sections"] == list(svc.SECTIONS)
    assert bundle["account"]["name"] == "Acme" and bundle["account"]["color"] == "#112233" and bundle["account"]["regional_zuordnung"] == "Nord"
    assert bundle["clusters"] == ["DACH"]
    assert bundle["tags"] == ["kickoff", "strategy"]
    assert [(p["name"], p["role"], p["on_account"]) for p in bundle["people"]] == [("Anna Berg", "Architect", True), ("Ben Tech", "Tech Sales", False)]
    assert [(c["name"], c["email"], c["on_account"]) for c in bundle["customers"]] == [("Carla Kunde", "carla@kunde.example", True)]

    notes = {n["ref"]: n for n in bundle["notes"]}
    kickoff = next(n for n in bundle["notes"] if n.get("title") == "Kickoff")
    assert kickoff["person_names"] == ["Anna Berg", "Ben Tech"]
    assert kickoff["customer_refs"] == [bundle["customers"][0]["ref"]]
    assert kickoff["tags"] == ["kickoff", "strategy"]
    assert [v["version_number"] for v in kickoff["versions"]] == [1, 2]
    assert kickoff["attachments"][0]["filename"].endswith(".png") and base64.b64decode(kickoff["attachments"][0]["data_b64"]) == PNG
    followup = next(n for n in bundle["notes"] if n.get("title") == "Follow-up")
    assert followup["parent_ref"] == kickoff["ref"]
    assert followup["links"] == [{"target_ref": kickoff["ref"], "link_type": "follows"}]
    assert kickoff["links"] == []  # the link to the other account is not exported
    assert any("outside this export" in w for w in bundle["export_warnings"])
    assert next(n for n in bundle["notes"] if n.get("title") == "Old stuff")["is_archived"] is True
    assert len(notes) == 4

    activity = next(a for a in bundle["activities"] if a["title"] == "Send proposal")
    assert activity["status"] == "in_progress" and activity["due_time"] == "09:30:00"
    assert activity["person_names"] == ["Anna Berg"] and activity["note_refs"] == [kickoff["ref"]]
    assert activity["recurring_ref"] == bundle["recurring"][0]["ref"]
    assert [r["title"] for r in bundle["recurring"]] == ["Weekly sync"]
    renewal = next(o for o in bundle["opportunities"] if o["title"] == "Renewal")
    assert renewal["stage"] == "propose" and renewal["amount"] == 25000 and renewal["note_refs"] == [kickoff["ref"]] and renewal["activity_refs"] == [activity["ref"]]
    assert next(o for o in bundle["opportunities"] if o["title"] == "Box folder")["archived"] is True


def test_export_never_contains_data_of_other_accounts(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)
    dumped = json.dumps(full_bundle(db, ids), ensure_ascii=False)
    for token in LEAK_TOKENS:
        assert token not in dumped, token
    # and the other way round: exporting the other account carries nothing of Acme
    other = json.dumps(svc.export_account(db, ids["other"], list(svc.SECTIONS)))
    for token in ["Kickoff", "Anna Berg", "Carla", "DACH", "Weekly sync", "Renewal", "SECRET-SALARY"]:
        assert token not in other, token


def test_section_selection_and_assignments(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)

    notes_only = svc.export_account(db, ids["acme"], ["notes"])
    assert notes_only["sections"] == ["notes"]
    assert notes_only["people"] == [] and notes_only["customers"] == [] and notes_only["activities"] == []
    assert notes_only["opportunities"] == [] and notes_only["tags"] == [] and notes_only["clusters"] == []
    kickoff = next(n for n in notes_only["notes"] if n.get("title") == "Kickoff")
    assert kickoff["person_names"] == [] and kickoff["customer_refs"] == [] and kickoff["tags"] == []
    assert kickoff["versions"] == [] and kickoff["attachments"] == [] and kickoff["links"] == []

    no_people = svc.export_account(db, ids["acme"], ["notes", "activities", "customers"])
    assert no_people["people"] == []
    assert all(n["person_names"] == [] for n in no_people["notes"])
    assert all(a["person_names"] == [] for a in no_people["activities"])
    assert no_people["customers"] and next(n for n in no_people["notes"] if n.get("title") == "Kickoff")["customer_refs"]

    only_activities = svc.export_account(db, ids["acme"], ["activities"])
    assert only_activities["activities"] and all(a["note_refs"] == [] for a in only_activities["activities"])

    only_opps = svc.export_account(db, ids["acme"], ["opportunities"])
    assert [o["title"] for o in only_opps["opportunities"]] == ["Renewal", "Box folder"]
    assert all(o["note_refs"] == [] and o["activity_refs"] == [] for o in only_opps["opportunities"])


def test_note_dependent_sections_are_ignored_without_notes(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)
    bundle = svc.export_account(db, ids["acme"], ["attachments", "note_versions", "note_links", "activities"])
    assert bundle["sections"] == ["activities"]
    assert bundle["notes"] == []
    assert any("need the notes section" in w for w in bundle["export_warnings"])


def test_unknown_section_and_unknown_account(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)
    with pytest.raises(svc.AccountExportError, match="Unknown section"):
        svc.export_account(db, ids["acme"], ["notes", "nonsense"])
    with pytest.raises(svc.AccountNotFoundError):
        svc.export_account(db, 9999, ["notes"])


def test_sensitive_notes_are_redacted_by_default(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)
    bundle = full_bundle(db, ids)
    dumped = json.dumps(bundle)
    assert "SECRET-SALARY" not in dumped and "Salary talks" not in dumped
    placeholder = next(n for n in bundle["notes"] if n["redacted"])
    assert placeholder["is_sensitive"] is True and placeholder["title"] is None and placeholder["content"] is None
    assert placeholder["tags"] == [] and placeholder["person_names"] == [] and placeholder["attachments"] == []
    assert bundle["contains_sensitive"] is False
    assert any("sensitive note" in w for w in bundle["export_warnings"])


def test_include_sensitive_needs_an_encrypted_bundle(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)
    with pytest.raises(svc.SensitiveRequiresEncryption):
        full_bundle(db, ids, include_sensitive=True, encrypted=False)
    with pytest.raises(svc.SensitiveRequiresEncryption):
        full_bundle(db, ids, include_sensitive=True)
    bundle = full_bundle(db, ids, include_sensitive=True, encrypted=True)
    salary = next(n for n in bundle["notes"] if n.get("title") == "Salary talks")
    assert salary["content"] == "SECRET-SALARY 99k" and salary["is_sensitive"] and not salary["redacted"]
    assert bundle["contains_sensitive"] is True


def test_attachment_options(tmp_path):
    db = make_db(tmp_path, "a")
    ids = seed(db)
    without = full_bundle(db, ids, include_attachments=False)
    assert "attachments" not in without["sections"]
    assert all(n["attachments"] == [] for n in without["notes"])
    assert any("Attachments were left out" in w for w in without["export_warnings"])

    tiny_limit = full_bundle(db, ids, max_attachment_mb=0.00001)
    entry = next(n for n in tiny_limit["notes"] if n.get("title") == "Kickoff")["attachments"][0]
    assert entry["data_b64"] is None and entry["skipped_reason"] == "too_large" and entry["size"] == len(PNG)
    assert any("left out (limit" in w for w in tiny_limit["export_warnings"])


def test_audit_notes_are_not_exported(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    ids = seed(a)
    svc.import_bundle(b, full_bundle(a, ids), {"mode": "new"})
    account = b.query(Account).one()
    again = svc.export_account(b, account.id, ["notes"])
    assert not any((n.get("title") or "").startswith("Account import") for n in again["notes"])


# ---------------------------------------------------------------------------- identity


def test_fingerprints():
    base = svc.note_fingerprint("T", datetime(2026, 1, 1, 10, 0, 0), "body")
    assert base == svc.note_fingerprint("T", "2026-01-01T10:00:00", "body")
    assert base == svc.note_fingerprint("T", "2026-01-01T11:00:00+01:00", "body")  # same instant
    assert base != svc.note_fingerprint("T2", datetime(2026, 1, 1, 10, 0, 0), "body")
    assert base != svc.note_fingerprint("T", datetime(2026, 1, 1, 10, 0, 1), "body")
    assert base != svc.note_fingerprint("T", datetime(2026, 1, 1, 10, 0, 0), "body!")
    # the id inside an image link does not matter (attachments may get a new id on import)
    a = svc.note_fingerprint("T", None, "x ![](/api/images/11111111-1111-1111-1111-111111111111)")
    b = svc.note_fingerprint("T", None, "x ![](/api/images/22222222-2222-2222-2222-222222222222)")
    assert a == b
    assert svc.activity_fingerprint("A", date(2026, 1, 1), datetime(2026, 1, 1)) == svc.activity_fingerprint("A", "2026-01-01", "2026-01-01T00:00:00")
    assert svc.activity_fingerprint("A", None, None) != svc.activity_fingerprint("A", date(2026, 1, 1), None)
    assert svc.opportunity_key("https://x/y/", "T") == svc.opportunity_key(" https://x/y ", "other title")
    assert svc.opportunity_key("", "T") == ("title", "T")


# ---------------------------------------------------------------------------- import: round trip and modes


def test_round_trip_between_two_databases(tmp_path, reindex_spy):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    ids = seed(a)
    bundle = full_bundle(a, ids)
    bundle = json.loads(json.dumps(bundle))  # a bundle travels as a file

    result = svc.import_bundle(b, bundle, {})
    assert result["mode"] == "merge" and result["account_name"] == "Acme"
    assert result["created"] == {
        "people": 2, "customers": 1, "notes": 3, "attachments": 1, "note_versions": 2, "note_links": 1,
        "activities": 2, "recurring": 1, "opportunities": 2, "tags": 2, "clusters": 1,
    }
    assert all(v == 0 for v in result["skipped_existing"].values())
    assert result["archived_by_replace"] == {}
    assert result["redacted"] == {"notes": 1}
    assert any("sensitive note" in w for w in result["warnings"])

    account = b.query(Account).filter(Account.name == "Acme").one()
    assert (account.color, account.icon_name, account.location_city, account.regional_zuordnung) == ("#112233", "Building2", "Berlin", "Nord")
    assert [p.name for p in account.assigned_persons] == ["Anna Berg"]
    assert [c.name for c in account.assigned_customers] == ["Carla Kunde"]
    assert [c.name for c in account.clusters] == ["DACH"]
    anna = b.query(Person).filter(Person.name == "Anna Berg").one()
    assert anna.role.name == "Architect"

    notes = {n.title: n for n in b.query(Note).filter(Note.account_id == account.id)}
    assert set(notes) == {"Kickoff", "Follow-up", "Old stuff", f"Account import {TODAY}"}
    assert "Salary talks" not in notes and not b.query(Note).filter(Note.is_sensitive.is_(True)).count()
    kickoff = notes["Kickoff"]
    assert kickoff.created_at == datetime(2026, 1, 5, 9, 0, 0) and kickoff.updated_at == datetime(2026, 1, 6, 9, 0, 0)
    assert kickoff.due_date == date(2026, 1, 5) and kickoff.meeting_type == "customer"
    assert sorted(t.tag_name for t in kickoff.tags) == ["kickoff", "strategy"]
    assert sorted(x.person.name for x in kickoff.assignments) == ["Anna Berg", "Ben Tech"]
    assert [c.name for c in kickoff.assigned_customers] == ["Carla Kunde"]
    assert [v.version_number for v in sorted(kickoff.versions, key=lambda v: v.version_number)] == [1, 2]
    image = b.query(NoteImage).one()
    assert image.data == PNG and image.note_id == kickoff.id and image.id == ids["image"] and image.original_filename == "shot.png"
    assert f"/api/images/{ids['image']}" in kickoff.content
    assert notes["Follow-up"].parent_note_id == kickoff.id
    assert notes["Old stuff"].is_archived is True
    link = b.query(NoteLink).one()
    assert (link.source_note_id, link.target_note_id, link.link_type) == (notes["Follow-up"].id, kickoff.id, "follows")
    # the same fingerprints on both instances
    assert svc.note_fingerprint(kickoff.title, kickoff.created_at, kickoff.content) == svc.note_fingerprint(
        "Kickoff", datetime(2026, 1, 5, 9, 0, 0), a.query(Note).get(ids["n1"]).content
    )

    send = b.query(ActionItem).filter(ActionItem.title == "Send proposal").one()
    assert send.status == ActionItemStatus.IN_PROGRESS and send.due_time == time(9, 30) and send.due_date == date(2026, 2, 1)
    assert send.created_at == datetime(2026, 1, 6, 8, 0, 0)
    assert [x.note_id for x in send.note_assignments] == [kickoff.id]
    assert [x.person.name for x in send.person_assignments] == ["Anna Berg"]
    assert [c.name for c in send.assigned_customers] == ["Carla Kunde"]
    weekly = b.query(RecurringActionItem).one()
    assert send.parent_recurring_id == weekly.id and weekly.recurrence_pattern == RecurrencePattern.WEEKLY and weekly.recurrence_day == 2
    assert b.query(ActionItem).filter(ActionItem.title == "Old task").one().is_archived is True
    renewal = b.query(Opportunity).filter(Opportunity.title == "Renewal").one()
    assert (renewal.stage, renewal.amount, renewal.currency, renewal.last_checked) == ("propose", 25000, "EUR", date(2026, 1, 20))
    assert renewal.sf_id == "006gR000006VfcvQAC"
    assert renewal.note_ids == [kickoff.id] and renewal.action_item_ids == [send.id]
    assert b.query(Opportunity).filter(Opportunity.title == "Box folder").one().archived is True

    # nothing of the other account came along
    assert b.query(Account).count() == 1
    assert b.query(Person).count() == 2 and b.query(Customer).count() == 1 and b.query(Cluster).count() == 1

    # audit trail
    record = b.query(AccountImport).one()
    assert record.bundle_id == bundle["bundle_id"] and record.account_id == account.id and record.mode == "merge"
    assert record.audit_note_id == result["audit_note_id"] and result["import_id"] == record.id
    assert json.loads(record.counts_json)["created"]["notes"] == 3
    audit = b.query(Note).get(result["audit_note_id"])
    assert audit.title == f"Account import {TODAY}" and [t.tag_name for t in audit.tags] == [AUDIT_TAG] and audit.position == 0
    assert "merge" in audit.content and bundle["bundle_id"] in audit.content and "3 notes" in audit.content
    assert is_audit_note(b, audit.id) and not is_audit_note(b, kickoff.id)

    # indexing: the three new notes and the audit note
    assert result["reindex_queued"] == 4
    assert len(reindex_spy) == 1 and sorted(reindex_spy[0]) == sorted([notes["Kickoff"].id, notes["Follow-up"].id, notes["Old stuff"].id, audit.id])


def test_merge_twice_is_a_no_op(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))
    first = svc.import_bundle(b, bundle, {})
    before = table_counts(b)
    second = svc.import_bundle(b, bundle, {})
    after = table_counts(b)

    assert all(v == 0 for v in second["created"].values()), second["created"]
    assert second["skipped_existing"] == first["created"]
    # only the new audit row and audit note (+ its tag) were added
    delta = {t: after[t] - before[t] for t in before if after[t] != before[t]}
    assert delta.keys() <= {"notes", "note_tags", "account_imports", "entity_events", "notes_fts", "notes_fts_data", "notes_fts_idx", "notes_fts_docsize"}
    assert delta["notes"] == 1 and delta["account_imports"] == 1 and delta["note_tags"] == 1
    assert b.query(Account).count() == 1
    # a third time, and the bundle was recognised
    preview = svc.preview_import(b, bundle, {})
    assert len(preview["bundle"]["already_imported"]) == 2
    assert any("already imported" in w for w in preview["warnings"])
    assert preview["blockers"] == []


def test_merge_into_the_source_database_changes_nothing(tmp_path):
    a = make_db(tmp_path, "a")
    ids = seed(a)
    bundle = full_bundle(a, ids)
    before = table_counts(a)
    result = svc.import_bundle(a, bundle, {"mode": "merge"})  # same name -> same account
    assert all(v == 0 for v in result["created"].values()), result["created"]
    assert result["account_id"] == ids["acme"]
    after = table_counts(a)
    assert {t: after[t] - before[t] for t in before if after[t] != before[t]}.keys() <= {"notes", "note_tags", "account_imports", "entity_events"}


def test_new_mode_always_creates_a_fresh_account(tmp_path):
    a = make_db(tmp_path, "a")
    ids = seed(a)
    bundle = full_bundle(a, ids)

    first = svc.import_bundle(a, bundle, {"mode": "new"})
    assert first["account_name"] == f"Acme (imported {TODAY})"
    assert first["account_id"] != ids["acme"]
    new_account = a.query(Account).get(first["account_id"])
    assert len(new_account.notes) == 4  # 3 notes + the audit note
    # attachment ids are taken in this database: the copy got its own id and its text points to it
    images = a.query(NoteImage).order_by(NoteImage.created_at).all()
    assert len(images) == 2 and images[0].id != images[1].id
    copy = next(i for i in images if i.note_id != ids["n1"])
    kickoff_copy = a.query(Note).filter(Note.account_id == new_account.id, Note.title == "Kickoff").one()
    assert f"/api/images/{copy.id}" in kickoff_copy.content and ids["image"] not in kickoff_copy.content
    # people / customers / clusters are shared, not duplicated
    assert a.query(Person).filter(Person.name == "Anna Berg").count() == 1
    assert a.query(Customer).filter(Customer.email == "carla@kunde.example").count() == 1
    assert a.query(Cluster).filter(Cluster.name == "DACH").count() == 1

    preview = svc.preview_import(a, bundle, {"mode": "new"})
    assert preview["blockers"] and "allow_reimport" in preview["blockers"][0]
    assert preview["bundle"]["already_imported"][0]["account_id"] == first["account_id"]
    with pytest.raises(svc.ImportBlocked, match="allow_reimport"):
        svc.import_bundle(a, bundle, {"mode": "new"})

    second = svc.import_bundle(a, bundle, {"mode": "new", "allow_reimport": True})
    assert second["account_id"] not in (ids["acme"], first["account_id"])
    assert a.query(Account).filter(Account.name == f"Acme (imported {TODAY})").count() == 2
    assert second["created"]["notes"] == 3  # everything again, in the second copy


def test_replace_archives_what_is_not_in_the_bundle(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))
    svc.import_bundle(b, bundle, {})
    account = b.query(Account).one()
    # local work that the sender does not have
    local = Note(account_id=account.id, title="Local only", content="mine", created_at=datetime(2026, 3, 1))
    local_task = ActionItem(account_id=account.id, title="Local task", created_at=datetime(2026, 3, 1))
    local_opp = Opportunity(account_id=account.id, title="Local deal", link="https://local.example/deal")
    local_rec = RecurringActionItem(account_id=account.id, title="Local weekly", recurrence_pattern=RecurrencePattern.DAILY, next_generation_date=date(2026, 5, 1))
    b.add_all([local, local_task, local_opp, local_rec])
    b.commit()
    counts_before = {k: v for k, v in table_counts(b).items() if k in ("notes", "action_items", "opportunities", "recurring_action_items")}

    preview = svc.preview_import(b, bundle, {"mode": "replace"})
    assert preview["target"]["account_id"] == account.id and preview["blockers"] == []
    assert {k: table_counts(b)[k] for k in counts_before} == counts_before

    result = svc.import_bundle(b, bundle, {"mode": "replace"})
    assert result["archived_by_replace"] == {"notes": 1, "activities": 1, "recurring": 1, "opportunities": 1}
    assert all(v == 0 for v in result["created"].values())  # the bundle's items were already there
    b.expire_all()
    assert b.query(Note).get(local.id).is_archived is True
    assert b.query(ActionItem).get(local_task.id).is_archived is True and b.query(ActionItem).get(local_task.id).archived_by == "user"
    assert b.query(Opportunity).get(local_opp.id).archived is True
    assert b.query(RecurringActionItem).get(local_rec.id).is_archived is True
    # nothing was deleted, bundle items stay as they were, the audit note of the first import is untouched
    assert b.query(Note).filter(Note.title == "Kickoff").one().is_archived is False
    assert b.query(Note).filter(Note.title.like("Account import%")).filter(Note.is_archived.is_(True)).count() == 0
    after = {k: table_counts(b)[k] for k in counts_before}
    assert after["notes"] == counts_before["notes"] + 1  # only the new audit note
    assert after["action_items"] == counts_before["action_items"]

    again = svc.import_bundle(b, bundle, {"mode": "replace"})
    assert again["archived_by_replace"] == {"notes": 0, "activities": 0, "recurring": 0, "opportunities": 0}


def test_replace_reimports_into_an_empty_target_and_creates_the_account(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))
    preview = svc.preview_import(b, bundle, {"mode": "replace"})
    assert preview["target"]["account_id"] is None and any("nothing is archived" in w for w in preview["warnings"])
    result = svc.import_bundle(b, bundle, {"mode": "replace"})
    assert result["created"]["notes"] == 3 and b.query(Account).count() == 1


def test_merge_target_account_and_missing_target(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))
    target = Account(name="Renamed Acme", location_city="Munich")
    b.add(target)
    b.commit()

    preview = svc.preview_import(b, bundle, {"target_account_id": target.id})
    assert preview["target"] == {"mode": "merge", "account_id": target.id, "account_name": "Renamed Acme"}
    result = svc.import_bundle(b, bundle, {"target_account_id": target.id})
    assert result["account_id"] == target.id
    b.refresh(target)
    assert target.name == "Renamed Acme" and target.location_city == "Munich"  # never overwritten
    assert target.color == "#112233"  # gaps are filled
    assert b.query(Account).count() == 1

    missing = svc.preview_import(b, bundle, {"target_account_id": 4242})
    assert missing["blockers"] and "4242" in missing["blockers"][0]
    with pytest.raises(svc.ImportBlocked):
        svc.import_bundle(b, bundle, {"target_account_id": 4242})
    # the match by name is case-insensitive
    other = make_db(tmp_path, "c")
    other.add(Account(name="ACME"))
    other.commit()
    assert svc.preview_import(other, bundle, {})["target"]["account_name"] == "ACME"


def test_section_selection_on_import(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))

    result = svc.import_bundle(b, bundle, {"sections": ["notes", "tags"]})
    assert set(result["created"]) == {"notes", "tags"}
    assert b.query(Person).count() == 0 and b.query(Customer).count() == 0
    assert b.query(ActionItem).count() == 0 and b.query(Opportunity).count() == 0 and b.query(NoteImage).count() == 0
    kickoff = b.query(Note).filter(Note.title == "Kickoff").one()
    assert kickoff.assignments == [] and kickoff.assigned_customers == [] and sorted(t.tag_name for t in kickoff.tags) == ["kickoff", "strategy"]
    assert b.query(NoteVersion).count() == 0 and b.query(NoteLink).count() == 0

    # the rest can follow later: known notes gain their attachments, versions and links
    later = svc.import_bundle(b, bundle, {"sections": ["notes", "attachments", "note_versions", "note_links", "people", "activities"]})
    assert later["created"]["notes"] == 0 and later["skipped_existing"]["notes"] == 3
    assert later["created"]["attachments"] == 1 and later["created"]["note_versions"] == 2 and later["created"]["note_links"] == 1
    assert later["created"]["people"] == 2 and later["created"]["activities"] == 2
    assert b.query(NoteImage).one().note_id == kickoff.id
    send = b.query(ActionItem).filter(ActionItem.title == "Send proposal").one()
    assert [x.note_id for x in send.note_assignments] == [kickoff.id]  # resolved to the note that was imported earlier
    final = svc.import_bundle(b, bundle, {})
    assert final["created"]["attachments"] == 0 and final["created"]["note_versions"] == 0 and final["created"]["note_links"] == 0

    # dependent sections without notes are dropped with a warning
    c = make_db(tmp_path, "c")
    dropped = svc.import_bundle(c, bundle, {"sections": ["attachments", "activities"]})
    assert "attachments" not in dropped["created"] and any("notes section" in w for w in dropped["warnings"])
    assert c.query(NoteImage).count() == 0
    # a section the bundle does not have
    notes_only = svc.export_account(a, 1, ["notes"])
    partial = svc.preview_import(c, notes_only, {"sections": ["notes", "people"]})
    assert any("Not in this bundle" in w for w in partial["warnings"]) and "people" not in partial["sections"]


def test_people_matching_rules(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))
    existing = Person(name="anna berg", role=Role(name="Somebody Else"))  # same person, different case and role
    b.add(existing)
    b.commit()

    preview = svc.preview_import(b, bundle, {})
    people = {p["name"]: p for p in preview["people"]}
    assert people["Anna Berg"]["action"] == "match" and people["Anna Berg"]["match"] == {"id": existing.id, "name": "anna berg"}
    assert people["Ben Tech"]["action"] == "create" and people["Ben Tech"]["match"] is None
    assert preview["sections"]["people"] == {"total": 2, "new": 1, "existing": 1, "redacted": 0}

    svc.import_bundle(b, bundle, {})
    assert b.query(Person).count() == 2  # no duplicate Anna
    b.refresh(existing)
    assert existing.role.name == "Somebody Else"  # a matched person is not changed
    assert existing in b.query(Account).one().assigned_persons
    assert b.query(Person).filter(Person.name == "Ben Tech").one().role.name == "Tech Sales"
    assert b.query(NoteAssignment).count() == 2  # both resolved on the Kickoff note

    # match only: nobody is created, assignments to unknown people are dropped
    c = make_db(tmp_path, "c")
    c.add(Person(name="Anna Berg"))
    c.commit()
    preview = svc.preview_import(c, bundle, {"people": "match_only"})
    assert {p["name"]: p["action"] for p in preview["people"]} == {"Anna Berg": "match", "Ben Tech": "skip"}
    assert any("Ben Tech" in w for w in preview["warnings"])
    result = svc.import_bundle(c, bundle, {"people": "match_only"})
    assert c.query(Person).count() == 1 and c.query(Role).count() == 0
    assert result["created"]["people"] == 0 and result["skipped_existing"]["people"] == 1
    assert c.query(NoteAssignment).count() == 1  # only Anna


def test_customer_matching_rules(tmp_path):
    a = make_db(tmp_path, "a")
    ids = seed(a)
    carla2 = Customer(name="Carla Kunde", title="Other Carla", email="carla.other@elsewhere.example")
    a.add(carla2)
    a.commit()
    bundle = full_bundle(a, ids)

    b = make_db(tmp_path, "b")
    by_email = Customer(name="Totally different name", email="CARLA@kunde.example")
    same_name_other_mail = Customer(name="Carla Kunde", email="carla.somewhere@else.example")
    b.add_all([by_email, same_name_other_mail])
    b.commit()
    preview = svc.preview_import(b, bundle, {})
    assert preview["customers"][0]["match"]["id"] == by_email.id  # e-mail wins, case-insensitive
    svc.import_bundle(b, bundle, {})
    assert b.query(Customer).count() == 2

    # name match is refused when both sides have different e-mail addresses
    c = make_db(tmp_path, "c")
    c.add(Customer(name="Carla Kunde", email="someone.else@other.example"))
    c.commit()
    assert svc.preview_import(c, bundle, {})["customers"][0]["action"] == "create"
    # ... but accepted when one side has no e-mail
    d = make_db(tmp_path, "d")
    nameonly = Customer(name="carla kunde")
    d.add(nameonly)
    d.commit()
    assert svc.preview_import(d, bundle, {})["customers"][0]["match"]["id"] == nameonly.id

    # skip / match_only
    e = make_db(tmp_path, "e")
    skipped = svc.import_bundle(e, bundle, {"customers": "skip"})
    assert e.query(Customer).count() == 0 and skipped["created"]["customers"] == 0
    assert e.query(Note).filter(Note.title == "Kickoff").one().assigned_customers == []
    f = make_db(tmp_path, "f")
    svc.import_bundle(f, bundle, {"customers": "match_only"})
    assert f.query(Customer).count() == 0


# ---------------------------------------------------------------------------- preview, format, sensitive, audit


def test_preview_reports_counts_and_writes_nothing(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))

    before = table_counts(b)
    preview = svc.preview_import(b, bundle, {})
    assert table_counts(b) == before

    assert preview["bundle"]["bundle_id"] == bundle["bundle_id"] and preview["bundle"]["account_name"] == "Acme"
    assert preview["bundle"]["schema_version"] == 1 and preview["bundle"]["already_imported"] == []
    assert preview["target"] == {"mode": "merge", "account_id": None, "account_name": "Acme"}
    notes = preview["sections"]["notes"]
    assert notes == {"total": 4, "new": 3, "existing": 0, "redacted": 1}
    assert preview["sections"]["activities"] == {"total": 2, "new": 2, "existing": 0, "redacted": 0}
    assert preview["sections"]["attachments"]["new"] == 1 and preview["sections"]["note_links"]["new"] == 1
    assert preview["blockers"] == [] and any("sensitive" in w for w in preview["warnings"])

    # after a real import everything shows up as existing
    svc.import_bundle(b, bundle, {})
    again = svc.preview_import(b, bundle, {})
    assert again["target"]["account_id"] == b.query(Account).one().id
    assert again["sections"]["notes"] == {"total": 4, "new": 0, "existing": 3, "redacted": 1}
    assert all(s["new"] == 0 for s in again["sections"].values())
    assert again["sections"]["tags"]["existing"] == 2 and again["sections"]["clusters"]["existing"] == 1
    assert [p["action"] for p in again["people"]] == ["match", "match"]


def test_schema_version_and_damaged_bundles(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))

    future = dict(bundle, schema_version=2)
    preview = svc.preview_import(b, future, {})
    assert preview["blockers"] and "newer" in preview["blockers"][0] and preview["sections"] == {}
    with pytest.raises(BundleFormatError, match="newer"):
        svc.import_bundle(b, future, {})
    with pytest.raises(BundleFormatError):
        svc.import_bundle(b, {k: v for k, v in bundle.items() if k != "schema_version"}, {})
    with pytest.raises(BundleFormatError):
        svc.import_bundle(b, ["not", "a", "bundle"], {})
    with pytest.raises(BundleFormatError, match="damaged"):
        svc.import_bundle(b, dict(bundle, notes="oops"), {})
    assert svc.preview_import(b, "nonsense", {})["blockers"]
    # unknown extra keys are ignored (forward compatible within a version)
    svc.import_bundle(b, dict(bundle, something_new={"x": 1}), {})
    assert b.query(Account).count() == 1
    # bad options
    with pytest.raises(svc.AccountExportError, match="mode"):
        svc.import_bundle(b, bundle, {"mode": "sideways"})
    with pytest.raises(svc.AccountExportError, match="Unknown section"):
        svc.import_bundle(b, bundle, {"sections": ["nonsense"]})


def test_sensitive_notes_in_audit_note_and_warnings_never_show_content(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    ids = seed(a)
    bundle = full_bundle(a, ids, include_sensitive=True, encrypted=True)
    assert bundle["contains_sensitive"] is True

    result = svc.import_bundle(b, bundle, {})
    assert result["created"]["notes"] == 4
    salary = b.query(Note).filter(Note.title == "Salary talks").one()
    assert salary.is_sensitive is True and salary.content == "SECRET-SALARY 99k"
    audit = b.query(Note).get(result["audit_note_id"])
    assert "Salary talks" in audit.content  # the title only
    assert "SECRET-SALARY" not in audit.content
    assert "SECRET-SALARY" not in json.dumps(result)
    preview = svc.preview_import(make_db(tmp_path, "c"), bundle, {})
    assert "SECRET-SALARY" not in json.dumps(preview)

    # a bundle without sensitive notes: placeholders are reported, nothing is created for them
    d = make_db(tmp_path, "d")
    plain = svc.import_bundle(d, full_bundle(a, ids), {})
    assert plain["redacted"] == {"notes": 1} and d.query(Note).filter(Note.is_sensitive.is_(True)).count() == 0
    assert "left out by the sender" in d.query(Note).get(plain["audit_note_id"]).content


def test_bundle_cannot_forge_an_audit_note(tmp_path):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    ids = seed(a)
    bundle = full_bundle(a, ids)
    for note in bundle["notes"]:
        if note.get("title") == "Kickoff":
            note["tags"].append(AUDIT_TAG)
    svc.import_bundle(b, bundle, {})
    kickoff = b.query(Note).filter(Note.title == "Kickoff").one()
    assert AUDIT_TAG not in [t.tag_name for t in kickoff.tags]
    assert [n.title for n in b.query(Note) if is_audit_note(b, n.id)] == [f"Account import {TODAY}"]


def test_reindex_queue_failure_does_not_undo_an_import(tmp_path, monkeypatch):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))
    monkeypatch.undo()  # use the real _queue_reindex, with a queue that explodes

    import app.services.embedding_queue as queue_module

    monkeypatch.setattr(queue_module, "mark_pending", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("down")))
    result = svc.import_bundle(b, bundle, {})
    assert result["reindex_queued"] == 0 and result["created"]["notes"] == 3
    assert b.query(Note).count() == 4


def test_real_queue_marks_new_notes_pending(tmp_path, monkeypatch):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))
    monkeypatch.undo()
    import app.services.embedding_queue as queue_module

    enqueued = []
    monkeypatch.setattr(queue_module.embedding_queue, "enqueue", lambda ids: enqueued.append(sorted(ids)))
    result = svc.import_bundle(b, bundle, {})
    assert result["reindex_queued"] == 4 and len(enqueued[0]) == 4
    assert {n.embedding_status for n in b.query(Note)} == {"pending"}


# ---------------------------------------------------------------------------- audit note cannot be deleted


def test_audit_note_cannot_be_deleted_but_normal_notes_can(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    import app.api.notes as notes_api
    from app.database import SessionLocal, init_db
    from app.main import app as fastapi_app
    from app.api.mcp import _delete_note

    import app.services.embedding_queue as queue_module

    monkeypatch.setattr(notes_api, "forget_notes", lambda ids: True)  # no vector store in this test
    monkeypatch.setattr(queue_module, "forget_notes", lambda ids: True)
    init_db()
    notes_api._upsert_note_embedding = lambda *args, **kwargs: None
    client = TestClient(fastapi_app)

    source = make_db(tmp_path, "src")
    bundle = full_bundle(source, seed(source))
    db = SessionLocal()
    try:
        # a throw-away account name so parallel test modules sharing this database do not collide
        bundle["account"]["name"] = f"Audit test {uuid.uuid4().hex[:8]}"
        result = svc.import_bundle(db, bundle, {})
        audit_id = result["audit_note_id"]
        kickoff_id = db.query(Note).filter(Note.account_id == result["account_id"], Note.title == "Kickoff").one().id

        response = client.delete(f"/api/notes/{audit_id}")
        assert response.status_code == 409 and "cannot be deleted" in response.json()["detail"]
        with pytest.raises(AuditNoteProtected):
            ensure_note_deletable(db, audit_id)
        with pytest.raises(ValueError, match="cannot be deleted"):
            _delete_note(db, {"note_id": audit_id})

        # editing is fine, but the marker tag stays
        put = client.put(f"/api/notes/{audit_id}", json={"tags": ["mine"], "content": "Reviewed by me"})
        assert put.status_code == 200, put.text
        assert sorted(put.json()["tags"]) == sorted(["mine", AUDIT_TAG])
        assert client.delete(f"/api/notes/{audit_id}").status_code == 409
        assert client.get(f"/api/notes/{audit_id}").status_code == 200

        # ordinary notes are unaffected
        assert client.delete(f"/api/notes/{kickoff_id}").status_code == 204
        # deleting the whole account is a deliberate act and still works
        assert client.delete(f"/api/accounts/{result['account_id']}").status_code in (200, 204)
        assert client.get(f"/api/notes/{audit_id}").status_code == 404
    finally:
        db.close()


def test_a_failed_import_leaves_nothing_behind(tmp_path, monkeypatch):
    a, b = make_db(tmp_path, "a"), make_db(tmp_path, "b")
    bundle = full_bundle(a, seed(a))

    def boom(*args, **kwargs):
        raise RuntimeError("disk full")

    monkeypatch.setattr(svc, "_audit_text", boom)
    with pytest.raises(RuntimeError):
        svc.import_bundle(b, bundle, {})
    assert all(count == 0 for name, count in table_counts(b).items() if not name.startswith("notes_fts")), table_counts(b)
