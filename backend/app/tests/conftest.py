"""Test session setup: the update check must never fetch from a real git remote, secrets never go into the real
OS credential store, the vector store is a temporary one, and no test reaches a local Ollama (a closed port:
code that forgets to fake the model fails instead of sending test data to it), while tests run."""
import os
import tempfile

os.environ.setdefault("BUBLEX_UPDATE_CHECK_NETWORK", "off")
os.environ["BUBLEX_SECRET_STORE"] = "file"
os.environ["MILVUS_DATA_PATH"] = tempfile.mkdtemp(prefix="bublex_test_milvus_")
# The AI provider file (external providers, routes, the search index model of #98) and the secrets next to it: never the
# real ~/.bublex/agent_providers.json. Tests that need their own file set BUBLEX_AGENT_CONFIG themselves.
os.environ["BUBLEX_AGENT_CONFIG"] = os.path.join(tempfile.mkdtemp(prefix="bublex_test_agent_"), "agent_providers.json")
os.environ.setdefault("DATABASE_URL", "sqlite:///" + os.path.join(tempfile.mkdtemp(prefix="bublex_test_db_"), "notes.db"))  # modules imported early never touch database/
os.environ["OLLAMA_BASE_URL"] = "http://127.0.0.1:9"
os.environ["BUBLEX_MCP_USAGE_FILE"] = os.path.join(tempfile.mkdtemp(prefix="bublex_test_mcp_usage_"), "mcp_usage.json")  # the call counter never writes into the real data folder
# Sponsorship: tests never read the real token file and never call a token page. The whole suite shares one database
# and creates far more notes than the free limit, so it runs as a sponsor: with a key pair made here for this run
# (the real private key is not in the repository) and a token signed with it. test_sponsor.py takes that away again
# and tests the free plan.
os.environ["BUBLEX_SPONSOR_FILE"] = os.path.join(tempfile.mkdtemp(prefix="bublex_test_sponsor_"), "sponsor.json")
for _name in ("BUBLEX_SPONSOR_URL", "SYNAPTIK_SPONSOR_TOKEN", "SYNAPTIK_SPONSOR_URL"):
    os.environ.pop(_name, None)


def _sponsor_the_test_run():
    import importlib.util
    import sys

    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    backend = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    if backend not in sys.path:
        sys.path.insert(0, backend)
    from app import sponsor

    spec = importlib.util.spec_from_file_location("sign_token", os.path.join(backend, "..", "scripts", "sponsor", "sign_token.py"))
    sign_token = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sign_token)
    key = Ed25519PrivateKey.generate()
    sponsor.DEFAULT_SPONSOR_URL = ""  # no test ever calls the real token page; tests that need one set BUBLEX_SPONSOR_URL
    sponsor.PUBLIC_KEYS["test-suite"] = sign_token.public_key_text(key)
    os.environ["BUBLEX_SPONSOR_TOKEN"] = sign_token.sign(key, "test-suite", "test-suite", "lifetime")


_sponsor_the_test_run()

# Milvus Lite's server keeps its mmap files in $HOME/.cache/milvus. When it cannot write there it starts anyway, and
# then every create_collection fails with 'Assert "init_flag_ == true" => Mmap manager has not been init'. The
# openfabriq factory runs this suite in a sandbox where everything outside the worktree and TMPDIR is read-only, the
# home folder included, so every test that made a real Milvus Lite collection failed there. The Milvus Lite servers of
# the test run (and the child processes that start one themselves, see test_milvus_client_reads_old_store.py) get a
# temporary HOME; the test process keeps its own.
os.environ["BUBLEX_TEST_MILVUS_HOME"] = tempfile.mkdtemp(prefix="bublex_test_milvus_home_")


def _milvus_lite_servers_get_a_writable_home():
    try:
        import milvus_lite.server as lite_server
    except Exception:  # noqa: BLE001 - no milvus-lite: the vector store tests skip or fail on their own
        return
    import subprocess
    import types

    real_popen = subprocess.Popen

    def popen(*args, env=None, **kwargs):
        env = dict(os.environ if env is None else env)
        env["HOME"] = os.environ["BUBLEX_TEST_MILVUS_HOME"]
        return real_popen(*args, env=env, **kwargs)

    patched = types.ModuleType("subprocess")
    patched.__dict__.update(subprocess.__dict__)
    patched.Popen = popen
    lite_server.subprocess = patched  # only milvus_lite.server sees it; subprocess itself stays untouched


_milvus_lite_servers_get_a_writable_home()

import gc  # noqa: E402
import sqlite3  # noqa: E402
import sys  # noqa: E402
import time  # noqa: E402

import pytest  # noqa: E402

# How long a test's write lock may outlive the test before the test fails. A background worker of the app (the
# embedding queue, for example) may be in the middle of a short write; a session a test forgot to close never lets go.
_LOCK_GRACE_SECONDS = 3.0


def _write_lock_is_free(path: str) -> bool:
    """Can a new connection take the write lock of the SQLite file right now?"""
    probe = sqlite3.connect(path, timeout=0, isolation_level=None)
    try:
        probe.execute("BEGIN IMMEDIATE")
        probe.execute("ROLLBACK")
        return True
    except sqlite3.OperationalError as exc:
        return "locked" not in str(exc) and "busy" not in str(exc)
    finally:
        probe.close()


@pytest.fixture(autouse=True)
def _no_write_lock_left_behind():
    """Fail the test that leaves a write transaction open on the test database.

    All test modules of a run share one SQLite file. A session that wrote something (even a DELETE that matched no
    row) and was neither committed, rolled back nor closed keeps the write lock until Python happens to garbage
    collect it; meanwhile every write of the following tests fails with "database is locked". That made unrelated
    tests fail at random (test_content_guidelines, test_csv_import, test_database_browser_hardening). The check
    points at the test that caused it instead.
    """
    yield
    database = sys.modules.get("app.database")
    if database is None:
        return
    url = database.engine.url
    path = url.database
    if url.get_backend_name() != "sqlite" or not path or path == ":memory:" or not os.path.exists(path):
        return
    deadline = time.monotonic() + _LOCK_GRACE_SECONDS
    while not _write_lock_is_free(path):
        if time.monotonic() >= deadline:
            gc.collect()  # let go of the forgotten session, so the tests after this one are not hit as well
            pytest.fail(
                "This test left a write transaction open on the test database: a session wrote and was not committed, "
                "rolled back or closed (use `with SessionLocal() as db:`). The write lock would make later tests fail "
                "with 'database is locked'.",
                pytrace=False,
            )
        time.sleep(0.05)


@pytest.fixture(autouse=True, scope="module")
def _no_index_state_left_behind():
    """Notes that a test module marked as indexed by another embedding model, or as waiting for the index, stay in the
    shared database. The next modules would then search words only, or see one more waiting note (#250)."""
    yield
    database = sys.modules.get("app.database")
    if database is None or database.engine.url.get_backend_name() != "sqlite":
        return
    from sqlalchemy import text
    from sqlalchemy.exc import OperationalError

    try:
        with database.engine.begin() as connection:
            connection.execute(text("UPDATE notes SET embedding_model = NULL, embedding_status = NULL "
                                    "WHERE embedding_model IS NOT NULL OR embedding_status IS NOT NULL"))
    except OperationalError:  # the module used a database without notes
        pass
