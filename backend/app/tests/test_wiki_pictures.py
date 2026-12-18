"""Pictures in the wiki reader (issue #101): a picture inside a wiki folder is shown, served read-only; any path
that leaves the folder, hidden files and files that are no picture are refused. Made-up data only."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_wiki_pictures.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ["PERSONAL_SOURCES_CONFIG"] = os.path.join(tempfile.gettempdir(), "bublex_wiki_pictures.json")
if os.path.exists(os.environ["PERSONAL_SOURCES_CONFIG"]):
    os.remove(os.environ["PERSONAL_SOURCES_CONFIG"])
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api.personal_sources import picture_url  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.personal_sources import Wiki  # noqa: E402

init_db()
client = TestClient(app)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32  # enough to be a .png for the server; it is not decoded


def href(slug):
    return f"/wiki/{slug}"


def folders(root):
    """A knowledge vault with pictures next to the pages and in an attachments folder, a docs folder with a markdown
    picture, and a secret file and a picture outside both folders."""
    v = root / "vault"
    for d in ("products", "attachments", ".obsidian", "products/img"):
        (v / d).mkdir(parents=True)
    (v / "attachments" / "Stream Hub diagram.png").write_bytes(PNG)
    (v / "products" / "img" / "flow.png").write_bytes(PNG)
    (v / ".obsidian" / "hidden.png").write_bytes(PNG)
    (v / "products" / "Stream Hub.md").write_text(
        "# Stream Hub\n\n![[Stream Hub diagram.png]]\n\n![[Stream Hub diagram.png|300]]\n\n![The flow](img/flow.png)\n\n"
        "![[missing.png]] and ![[Report.pdf]] and ![Logo](https://example.com/logo.png)\n\n![[../../secret.png]]\n")
    d = root / "docs"
    (d / "guide" / "img").mkdir(parents=True)
    (d / "guide" / "img" / "screen shot.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    (d / "guide" / "Set up.md").write_text("# Set up\n\n![Screen](img/screen%20shot.svg)\n")
    (d / "notes.txt").write_text("not a picture\n")
    (root / "secret.png").write_bytes(PNG)
    (root / "secret.txt").write_text("outside the wiki\n")
    return v, d


def test_pictures_become_markdown_pictures_inside_the_folders(tmp_path):
    v, d = folders(tmp_path)
    w = Wiki(v, extra_folders=[d])
    md = w.linked(w.text("Stream Hub"), href, "Stream Hub", picture_href=picture_url)
    assert "![Stream Hub diagram](/api/personal-sources/wiki/files/0/attachments/Stream%20Hub%20diagram.png)" in md
    assert md.count("attachments/Stream%20Hub%20diagram.png") == 2 and "300" not in md     # the size is no alt text
    assert "![The flow](/api/personal-sources/wiki/files/0/products/img/flow.png)" in md   # read from the page's folder
    assert "missing.png" in md and "Report.pdf" in md and "![[" not in md                 # not found / no picture: the name
    assert "![Logo](https://example.com/logo.png)" in md                                   # a web picture stays
    assert "secret.png" in md and "files/0/../" not in md and "secret.png)" not in md      # outside the folder: name only
    md = w.linked(w.text("Set up"), href, "Set up", picture_href=picture_url)
    assert "![Screen](/api/personal-sources/wiki/files/1/guide/img/screen%20shot.svg)" in md  # an extra folder is number 1
    # without picture_href (the AI context, the Account Bubbler) a picture is only its name
    assert "/api/" not in w.linked(w.text("Stream Hub"), href, "Stream Hub") and "/api/" not in w.plain(w.text("Stream Hub"), "Stream Hub")


def test_only_pictures_inside_the_folder_are_served(tmp_path):
    v, d = folders(tmp_path)
    w = Wiki(v, extra_folders=[d])
    assert w.picture_file(0, "attachments/Stream Hub diagram.png") == (v / "attachments" / "Stream Hub diagram.png").resolve()
    assert w.picture_file(1, "guide/img/screen shot.svg") is not None
    (v / "products" / "outside.png").symlink_to(tmp_path / "secret.png")             # a link that points outside
    (v / "products" / "inside.png").symlink_to(v / "products" / "img" / "flow.png")  # one that stays inside
    for root, rel in ((0, "../secret.png"), (0, "products/../../secret.png"), (0, str(tmp_path / "secret.png")),
                      (0, "/etc/hosts"), (0, ".obsidian/hidden.png"), (0, "products/outside.png"), (1, "../secret.txt"),
                      (1, "notes.txt"), (0, "products/Stream Hub.md"), (2, "attachments/Stream Hub diagram.png"),
                      (-1, "attachments/Stream Hub diagram.png"), (0, ""), (0, "products/./img/flow.png"),
                      (0, "C:/secret.png"), (0, "products\\..\\..\\secret.png"), (0, "missing.png")):
        assert w.picture_file(root, rel) is None, (root, rel)
    assert w.picture_file(0, "products/inside.png") is not None


@pytest.fixture()
def configured(tmp_path):
    v, d = folders(tmp_path)
    os.environ["BUBLEX_SOURCE_ROOTS"] = str(tmp_path)
    before = client.get("/api/personal-sources").json()
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    assert client.put("/api/personal-sources", json={"wiki": {"path": str(v), "extra_paths": [str(d)]}}).status_code == 200
    try:
        yield tmp_path
    finally:
        wiki = (before.get("config") or {}).get("wiki") or {}
        client.put("/api/personal-sources", json={"wiki": {"path": wiki.get("path", ""), "extra_paths": wiki.get("extra_paths", [])}})
        client.put("/api/admin/features/personal_sources", json={"enabled": bool(before.get("enabled"))})


def test_the_reader_shows_and_the_server_serves_pictures(configured):
    page = client.get("/api/personal-sources/wiki/pages/Stream%20Hub").json()
    url = "/api/personal-sources/wiki/files/0/attachments/Stream%20Hub%20diagram.png"
    assert f"]({url})" in page["markdown"]
    r = client.get(url)
    assert r.status_code == 200 and r.content == PNG and r.headers["content-type"] == "image/png"
    assert r.headers["x-content-type-options"] == "nosniff" and "sandbox" in r.headers["content-security-policy"]
    svg = client.get("/api/personal-sources/wiki/files/1/guide/img/screen%20shot.svg")
    assert svg.status_code == 200 and svg.headers["content-type"].startswith("image/svg+xml") and "script-src" not in svg.headers["content-security-policy"]
    # every way out of the folder is refused (the client sends the dots as they are written, encoded or not)
    for bad in ("0/..%2Fsecret.png", "0/%2E%2E/secret.png", "0/products/%2E%2E/%2E%2E/secret.png", "0/%2Fetc%2Fhosts",
                "1/..%2Fsecret.txt", "1/notes.txt", "0/.obsidian/hidden.png", "0/products/Stream%20Hub.md", "5/x.png",
                "0/attachments%5C..%5C..%5Csecret.png"):
        res = client.get(f"/api/personal-sources/wiki/files/{bad}")
        assert res.status_code == 404 and res.content != PNG, bad
    assert client.get("/api/personal-sources/wiki/files/x/a.png").status_code == 422
    # the MCP page names each picture with its address
    out = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                    "params": {"name": "bublex_get_wiki_page", "arguments": {"slug": "Stream Hub"}}}).json()
    assert url in out["result"]["structuredContent"]["markdown"]
    # off: no pictures either
    client.put("/api/admin/features/personal_sources", json={"enabled": False})
    assert client.get(url).status_code == 403


def test_reading_pictures_writes_nothing_into_the_folder(configured):
    before = sorted((p.as_posix(), p.stat().st_mtime_ns) for p in configured.rglob("*"))
    client.get("/api/personal-sources/wiki/pages/Stream%20Hub")
    client.get("/api/personal-sources/wiki/files/0/attachments/Stream%20Hub%20diagram.png")
    client.get("/api/personal-sources/wiki/files/0/..%2Fsecret.png")
    assert sorted((p.as_posix(), p.stat().st_mtime_ns) for p in configured.rglob("*")) == before
