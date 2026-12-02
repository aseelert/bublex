"""Synaptik -> Bublex rename: folder migration, env fallback, stored tool selections, export extensions.

Every test uses a temporary HOME; nothing here may touch the real ~/.synaptik or ~/.bublex."""
import json
import os
from pathlib import Path

import pytest

from app import branding
from app.services import account_export_transport as transport
from app.services import agent_providers


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    for name in ("BUBLEX_MIGRATE_DIRS", "SYNAPTIK_MIGRATE_DIRS"):
        monkeypatch.delenv(name, raising=False)
    return tmp_path


def test_fresh_install_uses_the_new_folders_and_creates_nothing(home):
    assert branding.data_dir() == home / ".bublex"
    assert branding.config_dir() == home / ".config" / "bublex"
    result = branding.migrate_legacy_dirs(force=True)
    assert result["data"] == "fresh" and result["config"] == "fresh"
    assert not (home / ".bublex").exists() and not (home / ".synaptik").exists()


def test_old_folder_only_is_moved_and_leaves_a_symlink(home):
    (home / ".synaptik").mkdir()
    (home / ".synaptik" / "agent_providers.json").write_text("{}")
    (home / ".config" / "synaptik").mkdir(parents=True)
    (home / ".config" / "synaptik" / "monday_token").write_text("t")
    assert branding.data_dir() == home / ".synaptik"  # before the move the old one is used
    result = branding.migrate_legacy_dirs(force=True)
    assert result["data"] == "moved" and result["config"] == "moved"
    assert (home / ".bublex" / "agent_providers.json").read_text() == "{}"
    assert (home / ".synaptik").is_symlink() and os.readlink(home / ".synaptik") == str(home / ".bublex")
    assert (home / ".synaptik" / "agent_providers.json").exists()  # old path still works through the link
    assert (home / ".config" / "bublex" / "monday_token").read_text() == "t"
    assert branding.data_dir() == home / ".bublex"
    again = branding.migrate_legacy_dirs(force=True)  # idempotent
    assert again["data"] == "already" and again["config"] == "already"


def test_both_folders_exist_nothing_changes(home):
    (home / ".synaptik").mkdir()
    (home / ".synaptik" / "old.txt").write_text("o")
    (home / ".bublex").mkdir()
    (home / ".bublex" / "new.txt").write_text("n")
    assert branding.migrate_legacy_dirs(force=True)["data"] == "both"
    assert (home / ".synaptik" / "old.txt").exists() and (home / ".bublex" / "new.txt").exists()
    assert not (home / ".synaptik").is_symlink()
    assert branding.data_dir() == home / ".bublex"  # the new one wins


def test_rename_failure_keeps_the_old_folder_in_use(home, monkeypatch):
    (home / ".synaptik").mkdir()

    def boom(src, dst):
        raise OSError(18, "Invalid cross-device link")

    monkeypatch.setattr(branding.os, "rename", boom)
    assert branding.migrate_legacy_dirs(force=True)["data"] == "failed"
    assert (home / ".synaptik").is_dir() and not (home / ".synaptik").is_symlink()
    assert not (home / ".bublex").exists()
    assert branding.data_dir() == home / ".synaptik"


def test_migration_is_on_by_default_and_can_be_switched_off(home, monkeypatch):
    (home / ".synaptik").mkdir()
    monkeypatch.setenv("BUBLEX_MIGRATE_DIRS", "0")
    assert branding.migrate_legacy_dirs() == {"enabled": False}
    assert not (home / ".bublex").exists()
    monkeypatch.delenv("BUBLEX_MIGRATE_DIRS", raising=False)
    monkeypatch.delenv("SYNAPTIK_MIGRATE_DIRS", raising=False)
    assert branding.migrate_legacy_dirs()["data"] == "moved"


def test_env_reads_the_new_name_first_then_the_old_one(monkeypatch):
    for n in ("BUBLEX_X_TEST", "SYNAPTIK_X_TEST"):
        monkeypatch.delenv(n, raising=False)
    assert branding.env("X_TEST") is None and branding.env("X_TEST", "d") == "d"
    monkeypatch.setenv("SYNAPTIK_X_TEST", "old")
    assert branding.env("X_TEST") == "old"
    monkeypatch.setenv("BUBLEX_X_TEST", "new")
    assert branding.env("X_TEST") == "new"
    assert branding.env("BUBLEX_X_TEST") == "new"  # the prefix is tolerated


def test_old_env_name_still_drives_the_services(tmp_path, monkeypatch):
    monkeypatch.delenv("BUBLEX_AGENT_CONFIG", raising=False)
    monkeypatch.setenv("SYNAPTIK_AGENT_CONFIG", str(tmp_path / "old-name.json"))
    assert agent_providers.config_path() == tmp_path / "old-name.json"


def test_canonical_tool_name():
    assert branding.canonical_tool_name("synaptik_find") == "bublex_find"
    assert branding.canonical_tool_name("bublex_find") == "bublex_find"
    assert branding.canonical_tool_name("other") == "other"
    assert branding.canonical_tool_name(None) is None


def test_stored_tool_selections_with_old_names_are_mapped_on_read(tmp_path, monkeypatch):
    cfg = tmp_path / "agent.json"
    cfg.write_text(json.dumps({"tools": ["synaptik_find", "bublex_find", "synaptik_get_note", 5],
                               "tools_external": ["synaptik_list_notes"]}))
    monkeypatch.setenv("BUBLEX_AGENT_CONFIG", str(cfg))
    assert agent_providers.get_tools("local") == ["bublex_find", "bublex_get_note"]
    assert agent_providers.get_tools("external") == ["bublex_list_notes"]


def test_export_extensions_new_and_old_are_both_accepted(tmp_path):
    assert transport.EXTENSION == ".bublex-account" and transport.ENCRYPTED_EXTENSION == ".bublex-account.enc"
    assert transport.export_filename("Müller GmbH", False).endswith(".bublex-account")
    for name in ("a.bublex-account", "b.bublex-account.enc", "c.synaptik-account", "d.synaptik-account.enc"):
        (tmp_path / name).write_bytes(b"x")
        assert transport.resolve_export_file(str(tmp_path), name).endswith(name)
    (tmp_path / "e.txt").write_bytes(b"x")
    with pytest.raises(transport.BundleRejected):
        transport.resolve_export_file(str(tmp_path), "e.txt")
    assert transport.unique_path(str(tmp_path), "c.synaptik-account").endswith("c-2.synaptik-account")
    assert transport.unique_path(str(tmp_path), "a.bublex-account").endswith("a-2.bublex-account")


def test_old_audit_tag_is_still_recognised():
    from app.services import audit_note

    assert audit_note.AUDIT_TAG == "bublex:audit" and "synaptik:audit" in audit_note.AUDIT_TAGS
