"""Markdown folder import (#245): preview, one transaction, no duplicates when run again, the free note limit."""
import io
import json
import os
import re
import sys
import tempfile
import zipfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_markdown_import.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app import sponsor  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import markdown_import  # noqa: E402

init_db()
client = TestClient(app)


def _png(colour="red"):
    out = io.BytesIO()
    Image.new("RGB", (4, 4), colour).save(out, "PNG")
    return out.getvalue()


KICKOFF = """---
title: "Kickoff"
created: 2026-03-04
tags:
  - pilot
  - "#pricing"
---
# Kickoff

![Plan](../pics/my%20plan.png) and ![[my plan.png|300]]
![gone](gone.png) ![web](https://example.com/a.png)
"""
FOLDER = [("Vault/Notes/a.md", 1767225600, KICKOFF.encode()), ("Vault/Notes/Workshop 0123456789abcdef0123456789abcdef.md", 1767225600, b"Agenda\r\n- [ ] one"),
          ("Vault/pics/my plan.png", 1767225600, _png()), ("Vault/.obsidian/x.md", None, b"hidden"), ("Vault/data.csv", None, b"a;b")]


@pytest.fixture
def account():
    return client.post("/api/accounts", json={"name": f"Markdown Acme Retail {os.urandom(4).hex()}"}).json()["id"]


def _send(account_id, files, dry_run=False, info=True):
    data = {"account_id": str(account_id), "dry_run": str(dry_run).lower()}
    if info:
        data["info"] = json.dumps([{"path": p, "modified": m} for p, m, _ in files])
    return client.post("/api/import/markdown", data=data, files=[("files", (p.rsplit("/", 1)[-1], d)) for p, _, d in files])


def _notes(account_id):
    return {n["title"]: n for n in client.get(f"/api/accounts/{account_id}/notes").json()}


def _zip(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for path, _, data in files:
            archive.writestr(path, data)
    return out.getvalue()


def test_preview_writes_nothing_and_says_what_would_happen(account):
    r = _send(account, FOLDER, dry_run=True)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["files"], body["new"], body["existing"], body["images"], body["fits"]) == (2, 2, 0, 1, True)
    assert body["missing_images"] == [{"path": "Vault/Notes/a.md", "image": "gone.png"}]
    assert _notes(account) == {}


def test_import_keeps_title_date_tags_and_pictures(account):
    assert _send(account, FOLDER).json()["new"] == 2
    notes = _notes(account)
    assert set(notes) == {"Kickoff", "Workshop"}
    kickoff = client.get(f"/api/notes/{notes['Kickoff']['id']}").json()
    assert kickoff["created_at"].startswith("2026-03-04") and sorted(kickoff["tags"]) == ["pilot", "pricing"]
    assert "# Kickoff" not in kickoff["content"] and "https://example.com/a.png" in kickoff["content"] and "![gone](gone.png)" in kickoff["content"]
    pictures = client.get(f"/api/images/note/{kickoff['id']}").json()
    assert len(pictures) == 1 and kickoff["content"].count(f"/api/images/{pictures[0]['id']}") == 2
    assert client.get(f"/api/images/{pictures[0]['id']}").content == _png()
    assert notes["Workshop"]["created_at"].startswith("2026-01-01") and notes["Workshop"]["content"] == "Agenda\n- [ ] one"


def test_running_it_again_creates_nothing_even_after_an_edit(account):
    _send(account, FOLDER)
    note = _notes(account)["Kickoff"]["id"]
    assert client.put(f"/api/notes/{note}", json={"content": "rewritten in Bublex"}).status_code == 200
    again = _send(account, FOLDER).json()
    assert (again["new"], again["existing"], again["created_ids"]) == (0, 2, [])
    # without file dates the text decides
    assert _send(account, [FOLDER[1]], info=False).json()["existing"] == 1
    assert len(_notes(account)) == 2


def _plan(text, path="Note.md"):
    return markdown_import._parse(markdown_import.Source(path, None, text if isinstance(text, bytes) else text.encode()))


def test_no_text_is_lost_at_the_top_of_a_file():
    prose = "---\nWe decided to go\n\n---\nrest"
    assert _plan(prose).content == prose
    assert _plan("---\nImportant decision: go\n\n---\nrest").content == "- Important decision: go\n\nrest"
    assert _plan("---\n---\nReal text\n\n---\nmore").content == "Real text\n\n---\nmore"
    plan = _plan("---\ntitle: >-\n  Long\n  title\nstatus: open\naliases:\n  - A\n  - B\ncreated: soon\ntags: x\n---\nText")
    assert (plan.title, plan.tags) == ("Long title", ["x"])
    assert plan.content == "- status: open\n- aliases:\n  - A\n  - B\n- created: soon\n\nText"


def test_encodings():
    assert _plan("Grüße".encode("utf-16")).content == "Grüße"
    assert _plan("Grüße".encode("cp1252")).content == "Grüße"
    assert _plan("Grüße aus Köln ".encode() + b"\xff").content.startswith("Grüße aus Köln")


def _pictures(*paths):
    return markdown_import._Pictures(markdown_import.Source(p, None, _png()) for p in paths)


def test_the_right_picture_is_found():
    pictures = _pictures("Vault/A/image.png", "Vault/B/image.png", "Vault/plan (1).png", "Vault/Übersicht.png")
    assert pictures.find("Vault/Notes/a.md", "B/image.png").path == "Vault/B/image.png"
    assert pictures.find("Vault/Notes/a.md", "image.png") is None  # two of them: said as missing, not guessed
    for text in ("![x](plan (1).png)", "![x](<plan (1).png>)", "![x](plan%20(1).png)", "![[U\u0308bersicht.png]]", '![x](plan%20(1).png "Plan")'):
        plan = _plan(text, "Vault/Notes/a.md")
        pictures.attach(plan)
        assert len(plan.images) == 1 and plan.content.endswith(f"/api/images/{plan.images[0].id})"), text


def test_code_stays_as_it_is():
    text = "`![[p.png]]`\n\n```md\n![[p.png]]\n```\n![[p.png]]"
    plan = _plan(text, "a.md")
    _pictures("p.png").attach(plan)
    assert plan.content.startswith(text[:-len("![[p.png]]")]) and plan.content.count("/api/images/") == 1


def test_crafted_text_is_read_in_time():
    import time

    start = time.perf_counter()
    for bad in ("![[" * 40000, "![](" * 30000, "![](" + "(" * 60000, "`" * 60000, "![](a" + "(b)" * 30000):
        _pictures("p.png").attach(_plan(bad))
    assert time.perf_counter() - start < 5


def test_two_notes_that_only_hold_a_picture(account):
    other = io.BytesIO()
    Image.new("RGB", (4, 4), "blue").save(other, "PNG")
    files = [("A/Scan.md", None, b"![](one.png)"), ("A/one.png", None, _png()), ("B/Scan.md", None, b"![](two.png)"), ("B/two.png", None, other.getvalue()),
             ("C/Scan.md", None, b"![](one.png)"), ("C/one.png", None, other.getvalue())]
    assert _send(account, files).json()["new"] == 3
    assert _send(account, files).json()["new"] == 0


def test_zip_from_a_mac_and_damaged_zips(account):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("MXXller.md", "Text")
        archive.writestr("inner.zip", b"x")
    mac = out.getvalue().replace(b"MXXller", "Müller".encode())
    body = _send(account, [("mac.zip", None, mac), ("bad.zip", None, b"PK not a zip")]).json()
    assert [n["title"] for n in body["notes"]] == ["Müller"]
    assert [s["path"] for s in body["skipped"]] == ["mac.zip/inner.zip", "bad.zip"]


def test_same_title_in_two_folders_are_two_notes(account):
    files = [("A/Meeting.md", 1767225600, b"first"), ("B/Meeting.md", 1767225600, b"second"), ("C/Meeting.md", 1767225600, b"second")]
    assert _send(account, files).json()["new"] == 2
    assert _send(account, files).json()["new"] == 0


def test_preview_lists_the_files_in_reading_order(account):
    files = [(f"n/{name}.md", None, name.encode()) for name in ("Meeting 10", "Meeting 2", "10 first", "Agenda")]
    assert [n["title"] for n in _send(account, files, dry_run=True).json()["notes"]] == ["10 first", "Agenda", "Meeting 2", "Meeting 10"]


def test_zip_is_read_and_a_broken_one_refused(account):
    zipped = [("export.zip", None, _zip(FOLDER))]
    assert _send(account, zipped).json()["new"] == 2
    assert _send(account, zipped).json()["new"] == 0
    r = _send(account, [("export.zip", None, b"PK not a zip")])
    assert r.status_code == 422 and ".zip" in r.json()["detail"]


def test_limits(account, monkeypatch):
    monkeypatch.setattr(markdown_import, "MAX_NOTE_BYTES", 10)
    body = _send(account, [("big.zip", None, _zip([("big.md", None, b"x" * 11), ("ok.md", None, b"x")]))]).json()
    assert body["new"] == 1 and [s["path"] for s in body["skipped"]] == ["big.md"]
    monkeypatch.setattr(markdown_import, "MAX_FILES", 1)
    assert _send(account, [("a.md", None, b"a"), ("b.md", None, b"b")]).status_code == 422
    assert _send(999999, [("a.md", None, b"a")]).status_code == 404
    assert client.post("/api/import/markdown", data={"account_id": "x"}, files=[("files", ("a.md", b"a"))]).status_code == 422


def test_more_than_a_thousand_files(account):
    files = [(f"n/{i}.md", 1767225600, f"text {i}".encode()) for i in range(1100)]
    body = _send(account, files, dry_run=True)
    assert body.status_code == 200 and body.json()["new"] == 1100


def test_an_import_that_does_not_fit_writes_nothing(account, monkeypatch):
    monkeypatch.delenv("BUBLEX_SPONSOR_TOKEN", raising=False)
    from app.database import engine

    with engine.connect() as conn:
        monkeypatch.setattr(sponsor, "FREE_NOTE_LIMIT", sponsor.count_notes(conn) + 1)
    preview = _send(account, FOLDER, dry_run=True).json()
    assert (preview["room"], preview["fits"]) == (1, False)
    r = _send(account, FOLDER)
    assert r.status_code == 402 and r.json()["error"] == "note_limit"
    assert _notes(account) == {}
    assert _send(account, FOLDER[1:2]).json()["new"] == 1


def test_properties_keep_their_lines():
    plan = _plan("---\n# made by a tool\ntitle: X\ntags: [a]\naliases:\nstatus: 'open'\nTasks:\n- [ ] call Alex\n- [x] send offer\n---\nb")
    assert (plan.title, plan.tags) == ("X", ["a"])
    assert plan.content == "- made by a tool\n- status: open\n- Tasks:\n  - [ ] call Alex\n  - [x] send offer\n\nb"
    for text in ("---\nOpen questions:\n\n---\nrest", "---\n# Heading\nstatus: open\n---\nrest"):
        assert _plan(text).content == text


def test_odd_dates_and_names_do_not_stop_the_import(account):
    r = _send(account, [("5²3.md", None, b"a"), ("b.md", None, b"---\ncreated: 0001-01-01T00:00:00+02:00\n---\nb")])
    assert r.status_code == 200 and r.json()["new"] == 2


@pytest.mark.parametrize("text,name", [
    ("```npm i``` is it\n![[a.png]]", "a.png"), ("![](Shot%20%231.png)", "Shot #1.png"), ("![](a.png#small)", "a.png"),
    ("| ![[a.png\\|300]] |", "a.png"), ("``` \ncode\n```\n![[a.png]]", "a.png"), ("- ```\n  code\n  ```\n![[a.png]]", "a.png"),
])
def test_pictures_in_unusual_places(text, name):
    source = markdown_import.Source(name, None, _png())
    plan = _plan(text)
    markdown_import._Pictures([source]).attach(plan)
    assert len(plan.images) == 1 and not plan.missing and name not in plan.content


def test_names_that_differ_only_in_case():
    pictures = _pictures("p/A.png", "p/a.png")
    assert pictures.find("p/n.md", "a.png").path == "p/a.png" and pictures.find("p/n.md", "A.PNG") is None


def _stored(account_id, title):
    notes = [n for n in client.get(f"/api/accounts/{account_id}/notes").json() if n["title"] == title]
    return {client.get(re.search(r"/api/images/[0-9a-f-]+", n["content"]).group(0)).content for n in notes}


def test_two_zips_with_the_same_picture_name(account):
    red, blue = _png(), _png("blue")
    zips = [("one.zip", None, _zip([("Visit.md", None, b"![](images/image1.png)"), ("images/image1.png", None, red)])),
            ("two.zip", None, _zip([("Workshop.md", None, b"![](images/image1.png)"), ("images/image1.png", None, blue)]))]
    assert _send(account, zips).json()["images"] == 2
    assert _stored(account, "Visit") == {red} and _stored(account, "Workshop") == {blue}


def test_a_later_import_compares_the_pictures(account):
    red, blue = _png(), _png("blue")
    first = [("A/Scan.md", 1767225600, b"![](image.png)"), ("A/image.png", None, red)]
    second = [("B/Scan.md", 1767312000, b"![](image.png)"), ("B/image.png", None, blue)]
    assert _send(account, first).json()["new"] == 1
    assert _send(account, second).json()["new"] == 1
    assert _stored(account, "Scan") == {red, blue}
    again = [("C/Scan.md", 1767398400, b"![](image.png)"), ("C/image.png", None, blue)]
    assert _send(account, again).json()["existing"] == 1


def test_an_unreadable_zip_does_not_stop_the_others(account, monkeypatch):
    import lzma

    def damaged(path, stream, out, folder):
        raise lzma.LZMAError("bad")

    monkeypatch.setattr(markdown_import, "_read_zip", damaged)
    r = _send(account, [("x.zip", None, b"PK"), ("ok.md", None, b"fine")])
    assert r.status_code == 200 and r.json()["new"] == 1 and len(r.json()["skipped"]) == 1


def test_a_comment_line_between_properties_keeps_its_text():
    plan = _plan("---\nDate: Monday\n# Decision: we cancel the contract\n---\nbody")
    assert plan.content == "- Date: Monday\n- Decision: we cancel the contract\n\nbody"


@pytest.mark.parametrize("first,second", [(["a.png"], ["a.png", "b.png"]), (["a.png", "b.png"], ["b.png"]), ([], ["a.png", "b.png"])])
def test_a_picture_that_came_along_only_once_makes_no_second_note(account, first, second):
    data = {"a.png": _png(), "b.png": _png("blue")}
    for day, names in enumerate((first, second)):
        files = [("n.md", 1767225600 + day * 86400, b"![x](a.png) ![y](b.png)"), *((n, None, data[n]) for n in names)]
        assert _send(account, files).json()["new"] == (0 if day else 1)


def test_the_same_text_with_a_picture_of_another_name_is_another_note(account):
    for day, name in enumerate(("a.png", "b.png")):
        files = [("n.md", 1767225600 + day * 86400, f"![plan]({name})".encode()), *([(name, None, _png())] if day else [])]
        assert _send(account, files).json()["new"] == 1


def test_a_stored_picture_without_its_file_does_not_stop_the_import(account, monkeypatch):
    from app.services import attachment_store

    files = [("n.md", 1767225600, b"![](a.png)"), ("a.png", None, _png())]
    assert _send(account, files).json()["new"] == 1

    read = attachment_store.read_bytes

    def gone(image):
        if image.note_id:
            raise attachment_store.AttachmentFileMissing("a.png")
        return read(image)

    monkeypatch.setattr(attachment_store, "read_bytes", gone)
    again = _send(account, [("n.md", 1767312000, b"![](a.png)"), files[1]], dry_run=True)
    assert again.status_code == 200 and again.json()["existing"] == 1


def test_a_missing_picture_is_never_replaced_by_one_of_the_same_name(account, monkeypatch):
    pictures = _pictures("V/P2/images/image1.png")
    assert pictures.find("V/P1/n.md", "images/image1.png") is None
    assert pictures.find("V/P1/n.md", "image1.png") is not None  # Obsidian: the name alone, there once
    assert _pictures("image1.png").find("n.md", "images/image1.png") is not None  # files picked one by one

    zips = [("A.zip", None, _zip([("n.md", None, b"![a](images/image1.png) ![b](image1.png)")])),
            ("B.zip", None, _zip([("m.md", None, b"m"), ("images/image1.png", None, _png())]))]
    answer = _send(account, zips, dry_run=True).json()
    assert answer["images"] == 0 and [m["image"] for m in answer["missing_images"]] == ["images/image1.png", "image1.png"]

    monkeypatch.setattr(markdown_import, "MAX_IMAGE_BYTES", len(_png()))
    files = [("V/P1/n.md", None, b"![](image1.png)"), ("V/P1/image1.png", None, _png() + b"0"), ("V/P2/image1.png", None, _png())]
    answer = _send(account, files, dry_run=True).json()
    assert answer["images"] == 0 and len(answer["missing_images"]) == 1 and len(answer["skipped"]) == 1


def test_each_zip_is_read_by_itself(account):
    lonely = _zip([("n.md", None, b"![a](image1.png) ![b](images/image1.png)")])
    other = _zip([("image1.png", None, _png()), ("images/image1.png", None, _png())])
    loose = [("V/image1.png", None, _png()), ("V/images/image1.png", None, _png())]
    for files in ([("V/A.zip", None, lonely), ("V/B.zip", None, other)], [("V/A.zip", None, lonely), *loose]):
        answer = _send(account, files, dry_run=True).json()
        assert answer["images"] == 0 and len(answer["missing_images"]) == 2


@pytest.mark.parametrize("one,two", [("https://example.com/1/i.png", "https://example.com/2/i.png"), ("a.png", "b.png")])
def test_notes_whose_pictures_are_not_there_stay_apart(account, one, two):
    files = [(f"V/{day}/Shot.md", 1767225600 + day * 86400, f"See ![image]({name})".encode()) for day, name in enumerate((one, two))]
    assert _send(account, files, dry_run=True).json()["new"] == 2
    assert [_send(account, [f]).json()["new"] for f in files] == [1, 1]


def test_an_address_with_a_size_or_a_stored_picture_makes_no_second_note(account):
    text = b"![[a.png#center]] ![x](/api/images/00000000-0000-4000-8000-000000000000)"
    assert _send(account, [("n.md", 1767225600, text)]).json()["new"] == 1
    assert _send(account, [("n.md", 1767312000, text), ("a.png", None, _png())]).json()["existing"] == 1


def test_equal_notes_in_two_folders_with_missing_pictures_stay_two(account):
    """#270: the picture that is missing may be another one in every folder."""
    files = [(f"V/{folder}/Shot.md", None, b"See ![](image1.png)") for folder in ("A", "B")]
    assert _send(account, files, dry_run=True).json()["new"] == 2
    web = [(f"V/{folder}/Web.md", None, b"See ![](https://example.com/i.png)") for folder in ("A", "B")]
    assert _send(account, web, dry_run=True).json()["new"] == 1


def test_a_zip_with_paths_from_the_root(account):
    files = [("V/x.zip", None, _zip([("/Notes/n.md", None, b"![a](pics/a.png)"), ("/Notes/pics/a.png", None, _png())]))]
    answer = _send(account, files, dry_run=True).json()
    assert answer["images"] == 1 and "//" not in answer["notes"][0]["path"]


def test_a_picture_path_above_the_chosen_folder(account):
    """"../../Vault/pics/a.png" leaves the chosen folder "Vault" and comes back into it."""
    files = [("Vault/n.md", None, b"![a](../../Documents/Vault/pics/a.png)"), ("Vault/pics/a.png", None, _png())]
    answer = _send(account, files, dry_run=True).json()
    assert answer["images"] == 1 and answer["missing_images"] == []
    outside = [("Vault/n.md", None, b"![a](../../Other/pics/a.png)"), ("Vault/pics/a.png", None, _png())]
    assert _send(account, outside, dry_run=True).json()["images"] == 0
