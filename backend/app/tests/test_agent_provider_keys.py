"""API keys of the AI providers live in the secret store, never in agent_providers.json (#144).
The tests use the file store (conftest sets BUBLEX_SECRET_STORE=file) and a temporary config folder."""
import json

import pytest

from app.services import agent_providers, secret_store

KEY = "sk-test-key-0123456789abcdef"


@pytest.fixture()
def cfg(tmp_path, monkeypatch):
    path = tmp_path / "agent_providers.json"
    monkeypatch.setenv("BUBLEX_AGENT_CONFIG", str(path))
    return path


def _claude(**extra):
    return {"name": "Claude", "kind": "anthropic", "base_url": "https://api.anthropic.com", "model": "m", **extra}


def test_save_keeps_the_key_out_of_the_json(cfg):
    out = agent_providers.save_provider(_claude(api_key=KEY))
    assert out["has_key"] is True and "api_key" not in out
    assert KEY not in cfg.read_text()
    assert "api_key" not in json.loads(cfg.read_text())["providers"][0]
    assert secret_store.get_secret(cfg.parent, "agent_provider_claude") == KEY
    assert agent_providers.get_provider("claude")["api_key"] == KEY


def test_bob_key_goes_to_the_store(cfg):
    agent_providers.save_provider({"kind": "bob", "api_key": KEY})
    assert KEY not in cfg.read_text()
    assert agent_providers.get_provider("bob")["api_key"] == KEY


def test_empty_key_on_update_keeps_the_stored_key(cfg):
    agent_providers.save_provider(_claude(api_key=KEY))
    agent_providers.save_provider(_claude(id="claude", model="other"))
    assert agent_providers.get_provider("claude")["api_key"] == KEY
    assert agent_providers.get_provider("claude")["model"] == "other"


def test_delete_removes_the_secret(cfg):
    agent_providers.save_provider(_claude(api_key=KEY))
    assert agent_providers.delete_provider("claude")
    assert secret_store.get_secret(cfg.parent, "agent_provider_claude") is None


def test_migration_moves_keys_and_is_idempotent(cfg):
    cfg.write_text(json.dumps({"providers": [
        {"id": "a", "name": "A", "kind": "openai", "base_url": "https://api.openai.com/v1", "model": "m", "api_key": KEY},
        {"id": "bob", "name": "Bob", "kind": "bob", "api_key": KEY + "2", "expires_at": None}]}))
    assert agent_providers.migrate_keys() == 2
    text = cfg.read_text()
    assert KEY not in text and "api_key" not in text
    assert agent_providers.get_provider("a")["api_key"] == KEY
    assert agent_providers.get_provider("bob")["api_key"] == KEY + "2"
    before = text
    assert agent_providers.migrate_keys() == 0
    assert cfg.read_text() == before
    assert agent_providers.get_provider("a")["api_key"] == KEY


def test_migration_failure_keeps_the_key_in_the_file(cfg, monkeypatch, caplog):
    cfg.write_text(json.dumps({"providers": [
        {"id": "a", "name": "A", "kind": "openai", "base_url": "https://api.openai.com/v1", "model": "m", "api_key": KEY}]}))
    monkeypatch.setattr(secret_store, "set_secret", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("locked")))
    assert agent_providers.migrate_keys() == 0
    assert KEY in cfg.read_text()
    assert KEY not in caplog.text
    assert agent_providers.get_provider("a")["api_key"] == KEY  # still usable


def test_migration_keeps_the_key_when_it_does_not_read_back(cfg, monkeypatch):
    cfg.write_text(json.dumps({"providers": [
        {"id": "a", "name": "A", "kind": "openai", "base_url": "https://api.openai.com/v1", "model": "m", "api_key": KEY}]}))
    monkeypatch.setattr(secret_store, "set_secret", lambda *a, **k: "private file")
    monkeypatch.setattr(secret_store, "get_secret", lambda *a, **k: None)
    assert agent_providers.migrate_keys() == 0
    assert KEY in cfg.read_text()
