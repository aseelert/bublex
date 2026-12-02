"""Runs the restore/encryption REST scenario in its own process (it swaps the process's database file)."""
import os
import subprocess
import sys

BACKEND = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SCENARIO = os.path.join(os.path.dirname(__file__), "scenario_backup_restore_api.py")


def test_restore_and_encryption_scenario(tmp_path):
    env = dict(os.environ)
    env.update(
        DATABASE_URL=f"sqlite:///{tmp_path / 'db' / 'notes.db'}",
        BACKUP_KEY_FILE=str(tmp_path / "keys" / "backup.key"),
        MILVUS_DATA_PATH=str(tmp_path / "milvus"),
    )
    env.pop("BUBLEX_BACKUP_PASSPHRASE", None)
    (tmp_path / "db").mkdir()
    result = subprocess.run(
        [sys.executable, "-m", "pytest", SCENARIO, "-q", "-p", "no:cacheprovider", "-W", "ignore", "--tb=short"],
        capture_output=True, text=True, cwd=BACKEND, env=env, timeout=300,
    )
    assert result.returncode == 0, result.stdout[-6000:] + result.stderr[-2000:]
    assert " passed" in result.stdout and " failed" not in result.stdout
