"""Child process of test_note_bin.py: seed one database, delete the marker note (``bin`` or ``permanent``), then print
the answer of every GET route and read-only MCP tool as JSON. Both runs must read the same, or the bin leaks."""
import json
import os
import re
import sys
from datetime import datetime

mode, db_path = sys.argv[1], sys.argv[2]
os.environ["DATABASE_URL"] = f"sqlite:///{db_path}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import app.tests.conftest  # noqa: E402,F401 - the same isolation as the suite: no real folders, no network, sponsored
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import case  # noqa: E402

from app.api import mcp  # noqa: E402
from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.features import FEATURES, set_enabled  # noqa: E402
from app.main import app  # noqa: E402
from app.models import note_visibility  # noqa: E402

MARK = "zanzibarmark"
SEEDED = datetime.utcnow().replace(microsecond=0)
init_db()
client = TestClient(app, raise_server_exceptions=False)


def post(path, body, **kw):
    r = client.post(f"/api{path}", json=body, **kw)
    assert r.status_code in (200, 201), (path, r.status_code, r.text)
    return r.json()


def put(path, body=None):
    r = client.put(f"/api{path}", json=body)
    assert r.status_code == 200, (path, r.text)
    return r.json()


with SessionLocal() as db:
    for feature in FEATURES:
        if feature.key in ("goals", "recently_deleted", "personal_sources"):
            set_enabled(db, feature.key, True)

account = post("/accounts", {"name": "Acme Retail"})["id"]
person = post("/persons", {"name": "Alex Morgan"})["id"]
customer = post("/customers", {"name": "Priya Nair"})["id"]
keep = post(f"/accounts/{account}/notes", {"title": "Stays", "content": "plain text"})["id"]
marker = post(f"/accounts/{account}/notes", {
    "title": f"{MARK} title", "content": f"{MARK} text", "tags": [f"{MARK}tag"], "assigned_person_ids": [person],
    "customer_ids": [customer], "parent_note_id": None})["id"]
put(f"/notes/{marker}", {"content": f"{MARK} text, second version"})
activity = post("/action-items", {"title": "Call back", "account_id": account, "note_ids": [marker, keep]})["id"]
opportunity = post("/opportunities", {"account_id": account, "title": "Renewal", "link": "https://example.com/deal"})["id"]
post(f"/notes/{keep}/links", {"target_note_id": marker, "link_type": "related"})
put(f"/notes/{marker}/pin")
post("/recent-items/track", {"item_type": "note", "item_id": marker})
with SessionLocal() as db:
    from app.models import NoteImage, OpportunityNote

    db.add(OpportunityNote(opportunity_id=opportunity, note_id=marker))
    db.add(NoteImage(id="11111111-1111-1111-1111-111111111111", note_id=marker, filename="x.txt", size_bytes=3, data_blob=b"abc",
                     original_filename=f"{MARK}.txt", mime_type="text/plain"))
    # One time for all rows: lists sorted by time must not differ because a second ended while seeding
    from app.database import Base

    for table in Base.metadata.sorted_tables:
        stamps = [c for c in ("created_at", "updated_at") if c in table.c]
        if stamps:
            db.execute(table.update().values({c: case((table.c[c].is_(None), None), else_=SEEDED) for c in stamps}))
    db.commit()

r = client.delete(f"/api/notes/{marker}", params={"permanent": mode == "permanent"})
assert r.status_code == 204, r.text
if len(sys.argv) > 3:  # the planted failure: without the central rule the probe must notice the note
    note_visibility._HIDE_DELETED.clear()

IDS = {"account_id": account, "person_id": person, "customer_id": customer, "action_item_id": activity, "activity_id": activity,
       "opportunity_id": opportunity, "image_id": "11111111-1111-1111-1111-111111111111", "version_number": 1, "table_name": "note_tags"}
SKIP = re.compile(r"stream|/docs|/redoc|openapi|debug|filesystem|/admin/(doctor|update|version)|backup|ollama|sqlite|starter|/agent|voice|"
                  r"ai-activity|/index/activity|/mcp|account-matches|/admin/migrations")
QUERIES = [{}, {"q": MARK, "query": MARK, "search": MARK}]
STAMP = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(\+00:00|Z)?|\d{8}T\d{6}Z?")


def clean(text):
    return STAMP.sub("<time>", text).replace(os.path.dirname(db_path), "<dir>").replace(os.environ["BUBLEX_AGENT_CONFIG"].rsplit("/", 1)[0], "<agent>")


out = {}
for route in app.routes:
    path = getattr(route, "path", "")
    if "GET" not in (getattr(route, "methods", None) or ()) or SKIP.search(path):
        continue
    names = re.findall(r"{(\w+)(?::\w+)?}", path)
    for note_id in ((marker, keep) if "note_id" in names else (None,)):
        known = {**IDS, "note_id": note_id, "kind": "notes"}
        if any(n not in known for n in names):
            continue
        url = re.sub(r"{(\w+)(?::\w+)?}", lambda m: str(known[m.group(1)]), path)
        for query in QUERIES:
            answer = client.get(url, params=query)
            key = f"GET {url}{' ?' + MARK if query else ''}"
            out[key] = [answer.status_code, clean(answer.text)]

SKIP_TOOLS = re.compile(r"ollama|voice|update_status|doctor|ai_activity|backups|personal_sources|account_news|account_matches|preview|ask_|suggest|transcribe")
for tool in mcp.TOOLS:
    if not (tool["name"].startswith(mcp._READ_PREFIXES) or "export" in tool["name"]) or SKIP_TOOLS.search(tool["name"]):
        continue
    props, required = tool["inputSchema"].get("properties", {}), tool["inputSchema"].get("required", [])
    for note_id in ((marker, keep) if "note_id" in props else (None,)):
        args = {k: {**IDS, "note_id": note_id}[k] for k in props if k in IDS and k != "version_number" or k == "note_id"}
        args.update({k: MARK for k in ("query", "q", "text") if k in required})
        if any(k not in args for k in required):
            continue
        with SessionLocal() as db:
            answer = mcp._call_tool({"name": tool["name"], "arguments": args})
        out[f"MCP {tool['name']} {note_id or ''}"] = [bool(answer.get("isError")), clean(json.dumps(answer, sort_keys=True, default=str))]

engine.dispose()
with open(db_path + ".json", "w") as handle:
    json.dump(out, handle)
