"""Single-port mode (BUBLEX_SERVE_FRONTEND): the backend serves the built web UI without changing the API."""
import os
import sys
import tempfile

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_frontend_static.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import frontend_static  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import restore_service  # noqa: E402

init_db()

INDEX = "<!doctype html><html><body><div id=\"root\"></div></body></html>"


def _uninstall():
    app.router.routes[:] = [r for r in app.router.routes if not isinstance(r, frontend_static._WebUiRoute)]
    frontend_static._dist = None


@pytest.fixture
def dist(tmp_path, monkeypatch):
    """A small built web UI in a temp folder; the route is removed again afterwards (the app is shared by all tests)."""
    folder = tmp_path / "dist"
    (folder / "assets").mkdir(parents=True)
    (folder / "index.html").write_text(INDEX, encoding="utf-8")
    (folder / "favicon.ico").write_bytes(b"ICON")
    (folder / "assets" / "index-abc123.js").write_text("console.log('ui')", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("outside the folder", encoding="utf-8")
    monkeypatch.setenv("BUBLEX_SERVE_FRONTEND", "1")
    monkeypatch.setenv("BUBLEX_FRONTEND_DIST", str(folder))
    try:
        yield folder
    finally:
        _uninstall()


@pytest.fixture
def client():
    return TestClient(app, follow_redirects=False)


def test_off_by_default(client):
    assert not frontend_static.active()
    assert client.get("/").json()["message"] == "Bublex API"
    assert client.get("/accounts/12").status_code == 404


def test_not_installed_without_the_variable(client, dist, monkeypatch):
    monkeypatch.delenv("BUBLEX_SERVE_FRONTEND")
    assert frontend_static.install(app) is False
    assert client.get("/").json()["message"] == "Bublex API"


def test_missing_build_keeps_the_api_running(client, dist):
    (dist / "index.html").unlink()
    assert frontend_static.install(app) is False
    assert not frontend_static.active()
    assert client.get("/").json()["message"] == "Bublex API"
    assert client.get("/health").json() == {"status": "healthy"}


def test_pages_get_index_html_and_are_not_cached(client, dist):
    assert frontend_static.install(app) is True
    for path in ("/", "/accounts/12", "/settings/backup", "/index.html"):
        response = client.get(path)
        assert response.status_code == 200, path
        assert response.text == INDEX, path
        assert response.headers["content-type"].startswith("text/html"), path
        assert response.headers["cache-control"] == "no-cache", path
    assert client.head("/accounts/12").status_code == 200


def test_files_are_served_with_the_right_cache_rule(client, dist):
    frontend_static.install(app)
    hashed = client.get("/assets/index-abc123.js")
    assert hashed.status_code == 200 and hashed.text == "console.log('ui')"
    assert "javascript" in hashed.headers["content-type"]
    assert hashed.headers["cache-control"] == "public, max-age=31536000, immutable"
    icon = client.get("/favicon.ico")
    assert icon.content == b"ICON"
    assert icon.headers["cache-control"] == "no-cache"
    assert icon.headers["x-content-type-options"] == "nosniff"


def test_missing_files_are_404_not_the_page(client, dist):
    frontend_static.install(app)
    for path in ("/assets/index-old999.js", "/assets/nothing", "/logo.png", "/sub/app.css"):
        response = client.get(path)
        assert response.status_code == 404, path
        assert INDEX not in response.text, path


def test_api_paths_are_unchanged(client, dist):
    before = {
        "unknown": client.get("/api/does-not-exist"),
        "slash": client.get("/api/accounts/"),
        "docs": client.get("/docs"),
        "mcp": client.get("/mcp/unknown"),
    }
    frontend_static.install(app)
    after = {
        "unknown": client.get("/api/does-not-exist"),
        "slash": client.get("/api/accounts/"),
        "docs": client.get("/docs"),
        "mcp": client.get("/mcp/unknown"),
    }
    for key in before:
        assert after[key].status_code == before[key].status_code, key
        assert after[key].headers.get("location") == before[key].headers.get("location"), key
        assert INDEX not in after[key].text, key
    assert after["unknown"].status_code == 404 and after["unknown"].json() == {"detail": "Not Found"}
    assert client.get("/health").json() == {"status": "healthy"}
    assert client.get("/api/accounts").status_code == 200
    assert client.get("/openapi.json").json()["info"]["title"]


def test_only_get_and_head(client, dist):
    frontend_static.install(app)
    assert client.post("/accounts/12", json={}).status_code == 405
    assert client.delete("/assets/index-abc123.js").status_code == 405


def test_nothing_outside_the_folder_is_served(client, dist):
    frontend_static.install(app)
    link = dist / "leak.txt"
    try:
        link.symlink_to(dist.parent / "secret.txt")
    except OSError:
        link = None
    paths = ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/../../secret.txt", "/assets/%2e%2e/%2e%2e/secret.txt"]
    if link is not None:
        paths.append("/leak.txt")
    for path in paths:
        response = client.get(path)
        assert "outside the folder" not in response.text, path
        assert response.status_code == 404, path


def test_reserved_and_serves():
    assert frontend_static.is_reserved("/api/notes") and frontend_static.is_reserved("/mcp") and frontend_static.is_reserved("/openapi.json")
    assert not frontend_static.is_reserved("/apiary") and not frontend_static.is_reserved("/")
    assert frontend_static.serves("/accounts") is False  # not active


def test_host_check_still_applies_to_pages(client, dist):
    frontend_static.install(app)
    assert client.get("/accounts/12", headers={"Host": "evil.example"}).status_code == 403


def test_page_loads_during_a_restore_but_the_api_waits(client, dist, monkeypatch):
    frontend_static.install(app)
    monkeypatch.setattr(restore_service, "is_restoring", lambda: True)
    assert client.get("/accounts/12").status_code == 200
    assert client.get("/assets/index-abc123.js").status_code == 200
    assert client.get("/api/accounts").status_code == 503


def test_large_text_files_are_compressed_when_the_browser_accepts_it(client, dist):
    import gzip

    script = "console.log('a rather repetitive line of the web interface');\n" * 400
    (dist / "assets" / "big-def456.js").write_text(script, encoding="utf-8")
    (dist / "assets" / "photo-1.png").write_bytes(b"\x89PNG" + b"\x00" * 5000)
    frontend_static.install(app)

    packed = client.get("/assets/big-def456.js", headers={"Accept-Encoding": "gzip, br"})
    assert packed.status_code == 200 and packed.headers["content-encoding"] == "gzip"
    assert packed.headers["vary"] == "Accept-Encoding" and "immutable" in packed.headers["cache-control"]
    assert "javascript" in packed.headers["content-type"]
    assert packed.text == script                                   # the client unpacks it
    raw = client.get("/assets/big-def456.js", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in raw.headers and raw.text == script and raw.headers["vary"] == "Accept-Encoding"
    assert len(gzip.compress(script.encode())) < len(script) / 4

    assert "content-encoding" not in client.get("/assets/index-abc123.js", headers={"Accept-Encoding": "gzip"}).headers   # tiny
    assert "content-encoding" not in client.get("/assets/photo-1.png", headers={"Accept-Encoding": "gzip"}).headers       # a picture
    assert "content-encoding" not in client.get("/assets/big-def456.js", headers={"Accept-Encoding": "gzip;q=0"}).headers
    assert "content-encoding" not in client.head("/assets/big-def456.js", headers={"Accept-Encoding": "gzip"}).headers

    (dist / "assets" / "big-def456.js").write_text(script + "// rebuilt\n", encoding="utf-8")   # a new build is picked up
    assert client.get("/assets/big-def456.js", headers={"Accept-Encoding": "gzip"}).text.endswith("// rebuilt\n")

