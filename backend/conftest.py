"""Pytest bootstrap: give every pytest run its own private temp directory.

Many tests build SQLite files under ``tempfile.gettempdir()`` with fixed names
(``bublex_*.db``, ``suggest_activity.db``, ...) and delete them at import time.
When two pytest runs overlapped they deleted each other's database and failed
randomly ("attempt to write a readonly database").

This file sits in the rootdir (``backend/``), so pytest loads it before it imports any
test module. It points ``tempfile.tempdir`` and ``TMPDIR`` at a fresh ``mkdtemp()``
directory, so every ``tempfile.gettempdir()`` call in the tests (and in the app code
they import, and in subprocesses) resolves inside it. The directory is removed when the
session ends. Nothing here touches the real databases under ``database/``.

Keep the directory path short: Milvus Lite binds a unix socket at
``<tempdir>/tmpXXXXXXXX_<db>.sock`` and unix socket paths are limited to about 104
characters on macOS. Under the long default macOS ``$TMPDIR`` (``/var/folders/...``) the
extra directory level pushes it over the limit, the bind fails and every vector call
waits for its connect timeout (one test went from 1s to 70s). So the private directory
is created under ``/tmp`` when that exists, and under the default temp dir otherwise.
"""
import os
import shutil
import tempfile

_BASE = "/tmp" if os.path.isdir("/tmp") and os.access("/tmp", os.W_OK) else None
_RUN_TMP = tempfile.mkdtemp(prefix="sp-", dir=_BASE)
tempfile.tempdir = _RUN_TMP
os.environ["TMPDIR"] = _RUN_TMP
os.environ["TEMP"] = _RUN_TMP
os.environ["TMP"] = _RUN_TMP
# Never let tests touch the real vector store: app.config reads this at import time (the default points
# into the repository's database/unstructured/milvus_data, i.e. the live data when run in the main checkout).
os.environ["MILVUS_DATA_PATH"] = os.path.join(_RUN_TMP, "milvus")

# The Host allowlist (BL-001) must accept the host name Starlette's TestClient uses.
os.environ["BUBLEX_ALLOWED_HOSTS"] = "testserver"

# Login: the test client is not a loopback address, so without this every request would need a login. The
# login tests switch it on themselves. The login file never is the real ~/.bublex/auth.db.
os.environ["BUBLEX_LOGIN"] = "off"
os.environ["BUBLEX_AUTH_DB"] = os.path.join(_RUN_TMP, "auth", "auth.db")


def _install_test_client_mcp_token():
    """Existing tests call ``/mcp`` through ``TestClient`` without knowing about the MCP token (BL-001).
    Requests to ``/mcp`` that carry no ``Authorization`` header get the token of the test database,
    created lazily. A client with ``client.no_mcp_token = True`` is left alone (used by the token tests)."""
    from starlette.testclient import TestClient

    original = TestClient.request

    def request(self, method, url, *args, **kwargs):
        if str(url).split("?")[0].rstrip("/") == "/mcp" and not getattr(self, "no_mcp_token", False):
            headers = dict(kwargs.get("headers") or {})
            if not any(key.lower() == "authorization" for key in headers):
                try:
                    from app.database import SessionLocal
                    from app.services.mcp_token import get_or_create_token

                    db = SessionLocal()
                    try:
                        headers["Authorization"] = f"Bearer {get_or_create_token(db)}"
                    finally:
                        db.close()
                    kwargs["headers"] = headers
                except Exception:  # noqa: BLE001 - tables not created yet: send the request as it is
                    pass
        return original(self, method, url, *args, **kwargs)

    TestClient.request = request


_install_test_client_mcp_token()


def pytest_sessionfinish(session, exitstatus):
    shutil.rmtree(_RUN_TMP, ignore_errors=True)
