"""Recently deleted (#244): a deleted note is gone everywhere, comes back complete, and can be deleted for good."""
import json
import os
import subprocess
import sys
import uuid
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_note_bin.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.features import set_enabled  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
from app.models.note_version import NoteVersion  # noqa: E402

init_db()
client = TestClient(app)
PROBE = os.path.join(os.path.dirname(__file__), "note_bin_probe.py")


@pytest.fixture(autouse=True)
def _bin_on():
    _switch(True)
    yield
    _switch(False)


def _switch(value):
    with SessionLocal() as db:
        set_enabled(db, "recently_deleted", value)


def _post(path, body):
    r = client.post(f"/api{path}", json=body)
    assert r.status_code in (200, 201), r.text
    return r.json()


def _account(name):
    return _post("/accounts", {"name": name})["id"]


def _note(account_id, title, **more):
    return _post(f"/accounts/{account_id}/notes", {"title": title, "content": f"{title} text", **more})["id"]


def _delete(note_id, **params):
    assert client.delete(f"/api/notes/{note_id}", params=params).status_code == 204


def _scalar(sql, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar()


def _bin(**params):
    r = client.get("/api/archive", params={"kind": "deleted", **params})
    assert r.status_code == 200, r.text
    return r.json()


def _mcp(name, arguments):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
    return r.json()["result"]


def test_deleted_note_comes_back_complete():
    acc = _account("Bin Acme Retail")
    person = _post("/persons", {"name": "Bin Alex Morgan"})["id"]
    other = _note(acc, "Other")
    note = _note(acc, "Kickoff", tags=["bin-tag"], assigned_person_ids=[person])
    client.put(f"/api/notes/{note}", json={"content": "second version"})
    client.put(f"/api/notes/{note}/pin")
    _post(f"/notes/{note}/links", {"target_note_id": other})
    parts = ("", "/links", "/versions")
    volatile = {"embedding_ready", "embedding_status"}

    def read():
        body = [client.get(f"/api/notes/{note}{p}").json() for p in parts]
        body[0] = {k: v for k, v in body[0].items() if k not in volatile}
        return body

    before = read()
    _delete(note)
    assert client.get(f"/api/notes/{note}").status_code == 404
    assert client.put(f"/api/notes/{note}", json={"title": "x"}).status_code == 404
    assert client.delete(f"/api/notes/{note}").status_code == 404
    assert client.get(f"/api/notes/{other}/links").json() == []

    page = _bin(account_id=acc)
    assert [(r["id"], r["title"], r["date_kind"]) for r in page["items"]] == [(note, "Kickoff", "deleted")]
    assert "second version" not in json.dumps(page)
    assert page["counts"]["deleted"] >= 1 and page["counts"]["total"] == sum(v for k, v in page["counts"].items() if k not in ("total", "deleted"))

    answer = _post("/notes/restore", {"ids": [note, 999999]})
    assert (answer["ok"], answer["failed"]) == (1, 1)
    assert read() == before  # text, tags, people, pin, links, versions and the updated date
    assert _bin(account_id=acc)["total"] == 0


def test_permanent_delete_and_switch_off():
    acc = _account("Bin Bluefield Energy")
    first, second, third = (_note(acc, t) for t in ("One", "Two", "Three"))
    _delete(first)
    _delete(first, permanent=True)  # reaches a note in the bin
    _delete(second, permanent=True)
    _switch(False)
    _delete(third)
    assert _scalar("SELECT count(*) FROM notes WHERE account_id = :a", a=acc) == 0


def test_bulk_delete_takes_only_notes_in_the_bin():
    acc = _account("Bin Harbor Insurance")
    gone, live = _note(acc, "Gone"), _note(acc, "Live")
    _delete(gone)
    results = {r["id"]: r["status"] for r in _post("/archive/delete", {"kind": "deleted", "ids": [gone, live]})["results"]}
    assert results == {gone: "ok", live: "failed"}
    assert _scalar("SELECT count(*) FROM notes WHERE id = :i", i=gone) == 0
    assert client.get(f"/api/notes/{live}").status_code == 200


def test_deleting_an_account_or_person_leaves_nothing_behind():
    acc = _account("Bin Account To Delete")
    person = _post("/persons", {"name": "Bin Priya Nair"})["id"]
    note = _note(acc, "In the bin", tags=["x"], assigned_person_ids=[person])
    _delete(note)
    assert client.delete(f"/api/persons/{person}").status_code in (200, 204)
    assert _scalar("SELECT count(*) FROM note_assignments WHERE note_id = :i", i=note) == 0
    assert _scalar("SELECT count(*) FROM notes WHERE id = :i", i=note) == 1
    assert client.delete(f"/api/accounts/{acc}").status_code in (200, 204)
    for table in ("notes WHERE id", "note_tags WHERE note_id", "note_versions WHERE note_id"):
        assert _scalar(f"SELECT count(*) FROM {table} = :i", i=note) == 0
    with engine.connect() as conn:
        assert conn.execute(text("PRAGMA foreign_key_check")).fetchall() == []


def test_merged_account_takes_its_deleted_notes_along():
    target, source = _account("Bin Target"), _account("Bin Source")
    note = _note(source, "Moves in the bin")
    _delete(note)
    r = client.post("/api/merge/account", json={"target_id": target, "source_ids": [source]})
    assert r.status_code == 200, r.text
    assert [i["id"] for i in _bin(account_id=target)["items"]] == [note]
    assert _post("/notes/restore", {"ids": [note]})["ok"] == 1
    assert client.get(f"/api/notes/{note}").json()["account_id"] == target


def test_restore_keeps_a_newer_place_in_a_stack():
    acc = _account("Bin Stacks")
    old, new, child = _note(acc, "Old"), _note(acc, "New"), _note(acc, "Child")
    link = "SELECT group_concat(source_note_id) FROM note_links WHERE target_note_id = :i AND link_type = 'stacked'"
    assert client.post(f"/api/notes/{child}/stack", json={"under_note_id": old}).status_code == 200
    _delete(old)
    assert client.post(f"/api/notes/{child}/stack", json={"under_note_id": new}).status_code == 200
    assert _post("/notes/restore", {"ids": [old]})["ok"] == 1
    assert _scalar(link, i=child) == str(new)


def test_mcp_deletes_lists_and_restores():
    acc = _account("Bin Assistants")
    note = _note(acc, "From an assistant", is_sensitive=True)
    assert _mcp("bublex_delete_note", {"note_id": note})["structuredContent"]["recently_deleted"] is True
    listed = _mcp("bublex_list_archive", {"kind": "deleted", "account_id": acc})["structuredContent"]
    assert [r["id"] for r in listed["items"]] == [note] and "From an assistant text" not in json.dumps(listed)
    assert _mcp("bublex_restore", {"kind": "note", "id": note})["structuredContent"]["restored"] is True
    assert _mcp("bublex_restore", {"kind": "note", "id": note})["isError"] is True
    assert _mcp("bublex_delete_note", {"note_id": note, "permanent": True})["structuredContent"]["recently_deleted"] is False
    assert _scalar("SELECT count(*) FROM notes WHERE id = :i", i=note) == 0


def test_editing_an_activity_keeps_its_link_to_a_deleted_note():
    acc = _account("Bin Links")
    kept, gone = _note(acc, "Kept"), _note(acc, "Gone for now")
    links = "SELECT group_concat(note_id) FROM (SELECT note_id FROM action_item_notes WHERE action_item_id = :i ORDER BY note_id)"
    activity = _post("/action-items", {"title": "Call back", "account_id": acc, "note_ids": [kept, gone]})["id"]
    _delete(gone)
    assert client.put(f"/api/action-items/{activity}", json={"title": "Call", "note_ids": [kept]}).status_code == 200
    _mcp("bublex_update_action_item", {"action_item_id": activity, "note_ids": [kept]})
    assert _scalar(links, i=activity) == f"{kept},{gone}"
    assert client.put(f"/api/action-items/{activity}", json={"note_ids": []}).status_code == 200
    assert _post("/notes/restore", {"ids": [gone]})["ok"] == 1
    assert _scalar(links, i=activity) == str(gone)


def test_deleting_an_account_runs_the_cleanup_of_its_deleted_notes():
    """The pin and the file of a note go with it by ORM hooks, so the cascade has to see notes in the bin."""
    acc = _account("Bin Cleanup")
    note = _note(acc, "Pinned and deleted")
    assert client.put(f"/api/notes/{note}/pin").status_code == 200
    _delete(note)
    assert client.delete(f"/api/accounts/{acc}").status_code in (200, 204)
    assert _scalar("SELECT count(*) FROM user_favorites WHERE item_type = 'note' AND item_id = :i", i=note) == 0


def test_a_deleted_email_note_is_not_listed_as_captured():
    from app.models.email_capture import EmailCapture
    from app.services.email_capture import recent_captures

    note = _note(_account("Bin Mail"), "Mail")
    with SessionLocal() as db:
        db.add(EmailCapture(message_id="bin-mail@example.com", note_id=note, subject="Bin offer"))
        db.commit()
        assert "Bin offer" in [r["subject"] for r in recent_captures(db)]
    _delete(note)
    with SessionLocal() as db:
        assert "Bin offer" not in [r["subject"] for r in recent_captures(db)]
    assert client.post("/api/recent-items/track", json={"item_type": "note", "item_id": note}).status_code == 404


# What may tell a note in the bin from one deleted for good: the bin's own number, the count for the free limit, sizes and
# rows on disk, the change history, and what deleting the account would take along. A note deleted for good also leaves
# an empty row in the recent items.
_ALLOWED = ("/archive", "/sponsor", "/admin/storage", "/attachment-storage", "/history", "/impact", "/recent-items", "/admin/search/status", "bublex_list_archive", "bublex_get_sponsorship",
            "bublex_get_storage_info", "bublex_get_attachment_storage", "bublex_get_history", "bublex_get_account_impact")


def _differences(a, b):
    assert a.keys() == b.keys() and len(a) > 150
    return sorted(k for k in a if a[k] != b[k] and not any(x in k for x in _ALLOWED))


def test_no_route_or_tool_tells_a_deleted_note_from_one_that_is_gone(tmp_path):
    runs = {"bin": ["bin"], "gone": ["permanent"], "leaky": ["bin", "no-rule"]}
    children = {}
    for name, (mode, *extra) in runs.items():
        (tmp_path / name).mkdir()
        path = str(tmp_path / name / "notes.db")
        children[name] = path, subprocess.Popen([sys.executable, PROBE, mode, path, *extra], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    seen = {}
    for name, (path, child) in children.items():
        output = child.communicate(timeout=300)[0]
        assert child.returncode == 0, output[-3000:]
        with open(path + ".json") as handle:
            seen[name] = json.load(handle)
    assert [k for k, v in seen["bin"].items() if v[0] == 500] == []
    assert _differences(seen["bin"], seen["gone"]) == []
    assert len(_differences(seen["leaky"], seen["gone"])) > 20  # the probe does notice a leak


def _picture(note_id):
    """A picture stored with ``note_id``; returns its address."""
    picture = str(uuid.uuid4())
    with SessionLocal() as db:
        db.add(NoteImage(id=picture, note_id=note_id, filename=f"{picture}.png", original_filename="plan.png",
                         mime_type="image/png", size_bytes=3, data_blob=b"abc", kind="image"))
        db.commit()
    return f"/api/images/{picture}"


def _save(note_id, text):
    r = client.put(f"/api/notes/{note_id}", json={"content": text})
    assert r.status_code == 200, r.text


def test_a_picture_of_a_deleted_note_stays_for_the_note_that_shows_it_too():
    account = _account("Picture Harbor Insurance")
    first, second = _note(account, "First"), _note(account, "Second")
    url = _picture(first)
    _save(first, f"![plan]({url})")
    _save(second, f"copied ![plan]({url})")

    _delete(first)
    assert client.get(url).status_code == 200
    _delete(first, permanent=True)
    assert client.get(url).status_code == 200


def test_a_restored_note_has_its_picture_whatever_happened_to_the_others():
    account = _account("Picture Harbor Insurance")
    first, second = _note(account, "First"), _note(account, "Second")
    url = _picture(first)
    _save(first, f"![plan]({url})")
    _save(second, f"copied ![plan]({url})")
    _delete(second)
    _save(first, "the picture is gone here")
    with SessionLocal() as db:  # nor does a saved version hold it
        db.query(NoteVersion).filter(NoteVersion.note_id == first).delete()
        db.commit()
    _save(first, "and once more")
    _delete(first, permanent=True)
    assert client.get(url).status_code == 404  # hidden with its note

    assert client.post("/api/notes/restore", json={"ids": [second]}).json()["ok"] == 1
    assert client.get(url).status_code == 200


def test_a_picture_only_a_deleted_note_has_goes_with_it_and_can_be_used_again_before():
    account = _account("Picture Harbor Insurance")
    first, second = _note(account, "First"), _note(account, "Second")
    url, other = _picture(first), _picture(first)
    _save(first, f"![plan]({url}) ![b]({other})")
    _delete(first)
    assert client.get(url).status_code == 404
    _save(second, f"pasted ![plan]({url})")
    assert client.get(url).status_code == 200
    _delete(first, permanent=True)
    assert client.get(url).status_code == 200
    with SessionLocal() as db:
        assert db.query(NoteImage).filter(NoteImage.id == other[-36:]).count() == 0


def test_deleting_an_account_leaves_the_picture_to_a_deleted_note_elsewhere():
    going, staying = _account("Picture Acme Retail"), _account("Picture Bluefield Energy")
    first, second = _note(going, "First"), _note(staying, "Second")
    url = _picture(first)
    _save(first, f"![plan]({url})")
    _save(second, f"copied ![plan]({url})")
    _delete(second)
    _delete(first)
    assert client.delete(f"/api/accounts/{going}").status_code == 204
    assert client.post("/api/notes/restore", json={"ids": [second]}).json()["ok"] == 1
    assert client.get(url).status_code == 200


@pytest.mark.parametrize("back", [0, 1])
def test_one_of_two_deleted_notes_comes_back_with_the_picture_both_show(back):
    account = _account("Picture Harbor Insurance")
    notes = [_note(account, "First"), _note(account, "Second")]
    url = _picture(notes[0])
    for note in notes:
        _save(note, f"![plan]({url})")
    for note in notes:
        _delete(note)
    for note in (notes[back], notes[1 - back]):
        assert client.post("/api/notes/restore", json={"ids": [note]}).json()["ok"] == 1
        assert client.get(url).status_code == 200


def test_an_account_file_can_be_imported_while_its_note_is_deleted():
    account = _account("Picture Export Acme Retail")
    note = _note(account, "Plan")
    url = _picture(note)
    _save(note, f"![plan]({url})")
    with SessionLocal() as db:
        set_enabled(db, "account_export_import", True)
    bundle = client.post(f"/api/accounts/{account}/export", json={}).json()
    _delete(note)
    answer = client.post("/api/accounts/import", files={"file": ("a.json", json.dumps(bundle))})
    assert answer.status_code == 200, answer.text
    assert _scalar("SELECT count(*) FROM notes WHERE title = 'Plan' AND deleted_at IS NULL") == 1
    assert _scalar("SELECT count(*) FROM note_images WHERE filename = :f", f=f"{url[-36:]}.png") == 2  # the old one, and its own


def test_an_installation_with_only_deleted_notes_is_not_empty():
    from app.api.starter import is_empty_installation

    assert not is_empty_installation({"notes": 1})
    note = _note(_account("Picture Harbor Insurance"), "Only")
    _delete(note)
    assert client.get("/api/starter").json()["is_empty"] is False


def test_two_notes_with_one_picture_come_back_from_an_account_file():
    """#270: the second note showed the address of the picture of the deleted one (404)."""
    account = _account("Shared Picture Retail")
    first, second = _note(account, "Shared A"), _note(account, "Shared B")
    url = _picture(first)
    _save(first, f"A ![plan]({url})")
    _save(second, f"B ![plan]({url})")
    with SessionLocal() as db:
        set_enabled(db, "account_export_import", True)
    bundle = client.post(f"/api/accounts/{account}/export", json={}).json()
    _delete(first)
    _delete(second)
    answer = client.post("/api/accounts/import", files={"file": ("a.json", json.dumps(bundle))})
    assert answer.status_code == 200, answer.text
    for title in ("Shared A", "Shared B"):
        content = _scalar("SELECT content FROM notes WHERE title = :t AND deleted_at IS NULL", t=title)
        address = content[content.index("(") + 1:-1]
        assert address != url and client.get(address).status_code == 200


def test_a_deleted_note_cannot_become_a_favourite():
    """#270: a pinned note in Recently deleted answered 500."""
    note = _note(_account("Pinned Retail"), "Pinned")
    body = {"item_type": "note", "item_id": note}
    assert client.post("/api/favorites", json=body).status_code == 200
    _delete(note)
    assert client.post("/api/favorites", json=body).status_code == 404


def test_recent_items_and_favourites_go_with_their_account():
    account = _account("Recent Retail")
    note = _note(account, "Recent")
    activity = _post("/action-items", {"account_id": account, "title": "Recent call"})["id"]
    for kind, item in (("account", account), ("note", note), ("action_item", activity)):
        _post("/recent-items/track", {"item_type": kind, "item_id": item})
        _post("/favorites", {"item_type": kind, "item_id": item})
    assert client.delete(f"/api/accounts/{account}").status_code == 204
    for table in ("recent_items", "user_favorites"):
        assert _scalar(f"SELECT count(*) FROM {table} WHERE (item_type = 'account' AND item_id = :a) OR (item_type = 'note' AND item_id = :n) "
                       "OR (item_type = 'action_item' AND item_id = :i)", a=account, n=note, i=activity) == 0


def test_the_number_of_a_deleted_note_is_not_given_again():
    """#270: SQLite gives the highest number to the next note once its note is deleted for good."""
    account = _account("Number Retail")
    last = _note(account, "Last one")
    _delete(last, permanent=True)
    assert _scalar("SELECT count(*) FROM notes WHERE id = :i", i=last) == 0
    assert [_note(account, "Next"), _note(account, "Next but one")] == [last + 1, last + 2]
