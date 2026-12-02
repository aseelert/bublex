"""Document folders: account per folder or per subfolder, delta reads, cloud-only files skipped."""
import os
from types import SimpleNamespace

from app.services.document_folders import DocumentIndex, best_passages, is_cloud_placeholder, update_index

ACCOUNTS = {"Acme Motors": SimpleNamespace(id=1, name="Acme Motors"), "Globex": SimpleNamespace(id=2, name="Globex")}


def account_of(name):
    return ACCOUNTS.get(name)


def test_subfolders_are_accounts_and_a_fixed_account_wins(tmp_path):
    root, room = tmp_path / "Customers", tmp_path / "Deal room"
    (root / "Acme Motors" / "2026").mkdir(parents=True)
    (root / "Globex").mkdir()
    (root / "Unknown Inc").mkdir()
    room.mkdir()
    (root / "Acme Motors" / "2026" / "Kickoff_notes.md").write_text("Data platform kickoff with streaming")
    (root / "Globex" / "offer.txt").write_text("Offer for observability")
    (root / "Unknown Inc" / "x.md").write_text("nobody")
    (root / "top-level.md").write_text("no account")
    (room / "minutes.md").write_text("streaming workshop minutes")
    (room / "picture.png").write_bytes(b"\x89PNG")
    calls = []

    def extract(p):
        calls.append(p.name)
        return p.read_text()

    index = DocumentIndex(tmp_path / "idx.json")
    rep = update_index([{"path": str(root)}, {"path": str(room), "account": "Acme Motors"}], account_of, index, extract)
    assert rep["files"] == 3 and rep["read"] == 3 and set(rep["no_account"]) == {"Unknown Inc", "Customers"}
    acme = index.for_account(1)
    assert {d["title"] for d in acme} == {"Kickoff notes", "minutes"} and acme[0]["text"]
    assert [d["title"] for d in index.for_account(2)] == ["offer"]
    calls.clear()
    again = update_index([{"path": str(root)}, {"path": str(room), "account": "Acme Motors"}], account_of, index, extract)
    assert again["read"] == 0 and again["unchanged"] == 3 and calls == []          # delta: nothing read twice
    passages = best_passages(index.for_account(1), ["streaming"])
    assert len(passages) == 2 and "streaming" in passages[0]["text"]


def test_missing_folders_and_broken_files_are_reported(tmp_path):
    (tmp_path / "Acme Motors").mkdir()
    (tmp_path / "Acme Motors" / "broken.pdf").write_bytes(b"not a pdf")
    rep = update_index([{"path": str(tmp_path / "nope")}, {"path": str(tmp_path)}], account_of, DocumentIndex(tmp_path / "i.json"),
                       lambda p: (_ for _ in ()).throw(ValueError("bad")))
    assert rep["missing_folders"] == [str(tmp_path / "nope")] and rep["unreadable"] == 1


def test_cloud_placeholders_are_recognised(tmp_path):
    f = tmp_path / "a.txt"
    f.write_text("local content")
    assert not is_cloud_placeholder(f, f.stat())
    fake = SimpleNamespace(st_size=1000, st_blocks=0, st_flags=0)
    assert is_cloud_placeholder(f, fake)
    assert is_cloud_placeholder(f, SimpleNamespace(st_size=10, st_file_attributes=0x400000))
    if os.name == "posix":
        assert not is_cloud_placeholder(f, SimpleNamespace(st_size=0, st_blocks=0, st_flags=0))   # empty file is local
