#!/usr/bin/env python3
"""
Fill an EMPTY Bublex instance with the rich "Example" data: a fictional but realistic working setup.

It is used for the Example starter database (backend/app/starter/example.db), for the demo instance
(scripts/demo/run_demo.sh) and for all documentation screenshots. Nothing in it relates to a real customer,
company or colleague: companies like "Acme Retail" or "Evergreen Bank", the people and every e-mail address
(example.com) are made up. Product names (Nimbus Data Platform, Atlas Warehouse, Currents Streaming, Sentinel Data Security, Brook Event Bus, Ember Analytics Engine ...) are real
product names on purpose.

Contents (counts are printed at the end): 5 groups (+1 archived), 28 accounts (+2 archived, +2 personal), about
40 colleagues with roles and titles, about 38 customer contacts, about 160 notes over the last 14 months
(meeting types, tags, people, lineage chains, sensitive notes, promises as "- [ ]" lines, a merged note, archived
notes, recent and long-ago edits), about 40 opportunities and 20 other links, about 85 activities (open, in
progress, done, overdue, due soon, owed by customer contacts, recurring, archived by hand and automatically),
15 generated images and 8 files (one transcript marked), product highlights, note templates, LinkedIn
contacts and outreach messages, saved views and account health settings.

    backend/venv/bin/python scripts/demo/seed_example.py --api http://127.0.0.1:8100/api --db /path/notes.db

Dates are relative to the day it runs, so screenshots always look current. Every write goes through the app's
own REST API (same code paths as the UI), except the back-dating of created / updated timestamps, which needs
``--db`` (the database file of the SAME instance; the API always stamps "now").

It refuses port 8000 (your real instance). Needs Pillow (backend venv); openpyxl is optional.
"""
import argparse
import json
import os
import random
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _example_assets as assets  # noqa: E402
import _example_business as biz  # noqa: E402
import _example_notes as texts  # noqa: E402
import _example_people as people_data  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("--api", default="http://127.0.0.1:8101/api")
parser.add_argument("--db", help="database file of the same instance, used to back-date created / updated timestamps")
parser.add_argument("--demo", action="store_true", help="demo instance: also set a short generic backup folder")
parser.add_argument("--wait-index", type=int, default=0, metavar="SECONDS", help="wait up to this long for note embeddings (needs Ollama)")
args = parser.parse_args()
API = args.api.rstrip("/")
if re.search(r":8000(/|$)", API):
    sys.exit("Refusing to seed port 8000 (that is the default real instance). Use a separate backend.")

TODAY = date.today()
NOW = datetime.now(timezone.utc)


def starter_notes(value=None):
    """The example notes are starter data: like a loaded starter database they do not use up the free note limit
    (backend/app/sponsor.py, ``starter_notes`` in the table ``sponsor_state``). ``None`` = the notes there are now."""
    conn = sqlite3.connect(args.db, timeout=60)
    try:
        if value is None:
            value = conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0]
        conn.execute("DELETE FROM sponsor_state WHERE key = 'starter_notes'")
        conn.execute("INSERT INTO sponsor_state (key, value) VALUES ('starter_notes', ?)", (str(value),))
        conn.commit()
    finally:
        conn.close()


if args.db:
    starter_notes(400)  # room while seeding; set to the real count at the end
else:
    print("Note: without --db the example (about 160 notes) does not fit the free note limit of 150; pass --db.")


def day(offset):
    return (TODAY + timedelta(days=offset)).isoformat()


def call(method, path, body=None, soft=False):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{API}{path}", data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=600) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        if soft:
            return None
        sys.exit(f"{method} {path} -> {exc.code}: {exc.read().decode()[:400]}")


def upload(filename, content, mime, note_id):
    boundary = uuid.uuid4().hex
    parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="note_id"\r\n\r\n{note_id}\r\n'.encode(),
             f'--{boundary}\r\nContent-Disposition: form-data; name="vectorize"\r\n\r\nfalse\r\n'.encode(),
             f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: {mime}\r\n\r\n'.encode() + content + b"\r\n",
             f"--{boundary}--\r\n".encode()]
    req = urllib.request.Request(f"{API}/images/upload-file", data=b"".join(parts), method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    try:
        with urllib.request.urlopen(req, timeout=120) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as exc:
        sys.exit(f"upload {filename} -> {exc.code}: {exc.read().decode()[:300]}")


def say(text):
    print(text, flush=True)


counts = {}

# ---------------------------------------------------------------- roles and people
say("People and contacts ...")
roles = {r["name"]: r["id"] for r in call("GET", "/roles")}
for name, desc, color in people_data.ROLES:
    if name not in roles:
        roles[name] = call("POST", "/roles", {"name": name, "description": desc, "color": color})["id"]

people = {}  # first name -> id
for first, last, role, title, main in people_data.PEOPLE:
    full = f"{first} {last}"
    person = call("POST", "/persons", {"name": full, "role_id": roles[role], "title": title, "email": f"{first.lower()}.{last.lower()}@ourcompany.example.com"})
    people[first] = person["id"]
    if main:
        call("PUT", f"/persons/{person['id']}/main-filter?show_in_filter=true")
counts["people"] = len(people)


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("é", "e").replace("á", "a")).strip("-")


contacts = {}  # first name -> id
contact_account = {}
for first, last, title, account in people_data.CONTACTS:
    full = f"{first} {last}"
    domain = slug(account) + ".example.com"
    mail = f"{slug(first)}.{slug(last)}@{domain}"
    phone = f"+49 40 555 0{len(contacts) + 100}"
    contacts[first] = call("POST", "/customers", {"name": full, "title": title, "email": mail, "phone": phone})["id"]
    contact_account[account] = contact_account.get(account, []) + [first]
counts["customer contacts"] = len(contacts)

# ---------------------------------------------------------------- groups and accounts
say("Groups and accounts ...")
cluster_ids = {}
for name, desc in people_data.CLUSTERS + [people_data.ARCHIVED_CLUSTER]:
    cluster_ids[name] = call("POST", "/clusters", {"name": name, "description": desc})["id"]

accounts = {}  # name -> id
profile = {}   # name -> account tuple
STREETS = ["Hafenstraße 12", "Industrieweg 4", "Am Markt 7", "Werftstraße 21", "Parkallee 3", "Bahnhofstraße 18"]
all_accounts = people_data.ACCOUNTS + people_data.ARCHIVED_ACCOUNTS + people_data.PERSONAL_ACCOUNTS
for entry in all_accounts:
    name, icon, color, cluster, city, n_notes, last_age, lang, products, topic, team = entry
    personal = cluster is None
    body = {"name": name, "icon_name": icon, "color": color, "icon_color": "#FFFFFF", "is_personal": personal,
            "assigned_person_ids": [people[p] for p in team], "assigned_customer_ids": [contacts[c] for c in contact_account.get(name, [])]}
    if not personal:
        body.update({"regional_zuordnung": cluster, "cluster_ids": [cluster_ids[cluster]], "location_city": city, "location_address": random.Random(name).choice(STREETS)})
    accounts[name] = call("POST", "/accounts", body)["id"]
    profile[name] = entry
counts["accounts"] = sum(1 for e in people_data.ACCOUNTS)

# ---------------------------------------------------------------- notes
say("Notes ...")
PRIORITY = ["kickoff", "workshop", "sizing", "demo", "security", "partner", "pricing", "onsite", "email", "poc", "exec", "weekly", "qbr", "renewal", "competitor", "idea"]
SENSITIVE_PRICING = {"Acme Retail", "Evergreen Bank", "Harbor Insurance", "Northwind Logistics"}
notes = {}       # (account, scenario) -> [ids]
note_info = {}   # id -> dict(account, scenario, days_ago, title)
by_account = {}  # account -> [ids oldest first]
note_age = {}    # id -> days ago


def pick(rng, options):
    return options[rng.randrange(len(options))]


def fill(template, ctx):
    return template.format(**ctx)


def make_note(account, scenario, days_ago, lang, idx, rng, title_count):
    name, _, _, cluster, city, n_notes, _, _, products, topic, team = profile[account]
    meeting_type, tags, variants = texts.SCENARIOS[scenario]
    cons = contact_account.get(account, [])
    c1 = f"{cons[idx % len(cons)]} {next(l for f, l, _, a in people_data.CONTACTS if f == cons[idx % len(cons)])}" if cons else "der Kunde"
    c2 = f"{cons[(idx + 1) % len(cons)]} {next(l for f, l, _, a in people_data.CONTACTS if f == cons[(idx + 1) % len(cons)])}" if cons else c1
    t = [team[(idx + k) % len(team)] for k in range(3)]
    p1 = products[0]
    p2 = products[1] if len(products) > 1 else ("das Bestandssystem" if lang == "de" else "the existing platform")
    detail = texts.DETAILS.get(p1, texts.GENERIC_DETAILS)[lang]
    ctx = {"acct": account, "c1": c1, "c2": c2, "t1": t[0], "t2": t[1], "t3": t[2], "p1": p1, "p2": p2,
           "topic": topic[0] if lang == "de" else topic[1], "d1": pick(rng, detail),
           "n1": pick(rng, [3, 4, 5, 6, 8, 12]), "n2": pick(rng, [4, 6, 8, 10, 15]), "n3": pick(rng, [5, 8, 10, 12]),
           "wd": pick(rng, ["Freitag", "Mittwoch", "Ende der Woche", "Montag"] if lang == "de" else ["Friday", "Wednesday", "the end of the week", "Monday"])}
    title_t, body_t = variants[lang]
    title = fill(title_t, ctx)
    seen = title_count.get(title, 0)
    title_count[title] = seen + 1
    if seen:
        title += f" – Runde {seen + 1}" if lang == "de" else f" – round {seen + 1}"
    content = fill(body_t, ctx)
    sensitive = scenario == "pricing" and account in SENSITIVE_PRICING and not any(i for i in notes.get((account, "pricing"), []))
    note_tags = list(tags) + [slug(p1)]
    payload = {"title": title, "content": content, "meeting_type": meeting_type, "tags": note_tags, "position": days_ago,
               "due_date": day(-days_ago), "is_sensitive": sensitive,
               "assigned_person_ids": [people[p] for p in (t[:3] if meeting_type in ("customer", "onsite") else t[:2])],
               "customer_ids": [contacts[c] for c in cons[:2]] if (meeting_type in ("customer", "onsite", "email") and cons) else []}
    if meeting_type == "onsite" and city:
        payload.update({"location_visited": True, "location_city": city, "location_address": random.Random(account).choice(STREETS)})
    note = call("POST", f"/accounts/{accounts[account]}/notes", payload)
    return note["id"], title


for entry in all_accounts:
    account = entry[0]
    name, _, _, cluster, city, n_notes, last_age, lang_pref, products, topic, team = entry
    rng = random.Random(f"notes-{account}")
    ids = []
    if cluster is None:  # personal space
        spans = [last_age, last_age + 18, last_age + 60]
        for i, (title, tags, content) in enumerate(texts.PERSONAL_NOTES[account]):
            days_ago = spans[i]
            note = call("POST", f"/accounts/{accounts[account]}/notes", {"title": title, "content": content, "meeting_type": "generic" if i % 2 else "internal",
                                                                        "tags": tags, "position": days_ago, "due_date": day(-days_ago)})
            note_info[note["id"]] = {"account": account, "scenario": "personal", "days_ago": days_ago, "title": title}
            ids.append(note["id"])
        by_account[account] = ids
        continue
    scenarios = sorted(PRIORITY[:n_notes], key=texts.STORY.index)
    start = min(425, 300 + rng.randint(0, 100)) if n_notes >= 8 else min(425, last_age + 22 * n_notes + rng.randint(0, 50))
    start = max(start, last_age + n_notes)
    ages = [round(start + (last_age - start) * i / max(n_notes - 1, 1)) for i in range(n_notes)]
    ages = [a + (rng.randint(-3, 3) if 0 < i < n_notes - 1 else 0) for i, a in enumerate(ages)]
    ages = [max(a, last_age) for a in ages]
    title_count = {}
    for i, (scenario, days_ago) in enumerate(zip(scenarios, ages)):
        lang = lang_pref if lang_pref != "mix" else ("de" if (i + len(account)) % 2 == 0 else "en")
        note_id, title = make_note(account, scenario, days_ago, lang, i, rng, title_count)
        notes.setdefault((account, scenario), []).append(note_id)
        note_info[note_id] = {"account": account, "scenario": scenario, "days_ago": days_ago, "title": title}
        ids.append(note_id)
    by_account[account] = ids

# merge three short call notes of Evergreen Bank into one (originals are archived, the text stays as a version)
say("Merging, archiving, linking ...")
parts = []
for k, (title, body) in enumerate([
    ("Risikoreporting: Telefonat Teil 1", "Ablauf des Quartalsberichts besprochen. Heute 9 Tage, davon 4 Tage für das Zusammentragen der Zahlen.\n\n- [ ] **Mei Tanaka**: Zeitaufstellung pro Bericht schicken"),
    ("Risikoreporting: Telefonat Teil 2", "Datenquellen geprüft: Kreditsystem, Liquiditätsplanung, Excel-Abgleich. Die Excel-Schritte sind die Hauptursache für Verzögerungen."),
    ("Risikoreporting: Telefonat Teil 3", "Zielbild: zwei Tage bis zum Bericht. Erste Stufe ist ein gemeinsamer Datenbestand für Kredit- und Liquiditätsrisiko.\n\n## Next steps\n- [ ] **Jordan**: Skizze für den gemeinsamen Datenbestand"),
]):
    nid = call("POST", f"/accounts/{accounts['Evergreen Bank']}/notes", {
        "title": title, "content": body, "meeting_type": "customer", "tags": ["risk", "reporting"], "position": 150 - k, "due_date": day(-(150 - k)),
        "assigned_person_ids": [people["Jonas"], people["Jordan"]], "customer_ids": [contacts["Mei"]]})["id"]
    parts.append(nid)
merged = call("POST", "/notes/merge", {"note_ids": parts, "title": "Risikoreporting: Telefonatreihe (zusammengeführt)", "originals": "archive"})
merged_id = merged["note"]["id"]
note_info[merged_id] = {"account": "Evergreen Bank", "scenario": "merged", "days_ago": 148, "title": merged["note"]["title"]}
for pid in parts:
    note_info.setdefault(pid, {"account": "Evergreen Bank", "scenario": "merged-part", "days_ago": 150, "title": "part"})
by_account["Evergreen Bank"].insert(2, merged_id)

# lineage: each note follows the one before it; extra link types where they make sense
linked = 0


def link(a, b, kind):
    global linked
    if call("POST", f"/notes/{a}/links", {"target_note_id": b, "link_type": kind}, soft=True) is not None:
        linked += 1


def first_note(account, scenario):
    ids = notes.get((account, scenario))
    return ids[0] if ids else None


for account, ids in by_account.items():
    if profile[account][1] is None or len(ids) < 3:
        continue
    rng = random.Random(f"links-{account}")
    for prev, cur in zip(ids, ids[1:]):
        if rng.random() < 0.8:
            link(cur, prev, "follows")
    kick, workshop, pricing = first_note(account, "kickoff"), first_note(account, "workshop"), first_note(account, "pricing")
    if first_note(account, "partner") and workshop:
        link(first_note(account, "partner"), workshop, "related")
    if first_note(account, "security") and kick:
        link(first_note(account, "security"), kick, "references")
    if first_note(account, "sizing") and pricing:
        link(first_note(account, "sizing"), pricing, "blocks")
    if first_note(account, "competitor") and workshop:
        link(first_note(account, "competitor"), workshop, "references")
    if first_note(account, "idea") and workshop:
        link(first_note(account, "idea"), workshop, "references")
link(first_note("Sunrise Supermarkets", "weekly") or by_account["Sunrise Supermarkets"][-1], first_note("Sunrise Supermarkets", "email") or by_account["Sunrise Supermarkets"][0], "duplicate")

# stacks: a few notes put under another one in the notes list (a "stacked" link; text and lineage stay)
stacked = 0
for account in ("Acme Retail", "Bluefield Energy"):
    ids = [i for i in by_account.get(account, []) if note_info[i]["scenario"] not in ("personal", "merged", "merged-part")]
    if len(ids) < 4:
        continue
    top = ids[-2]  # a recent note, so the stack shows near the top of the list
    for child in (ids[-3], ids[-4]):
        if call("POST", f"/notes/{child}/stack", {"under_note_id": top}, soft=True) is not None:
            stacked += 1

# edits create versions: about every eighth older note gets an update line
edited = []
all_ids = [i for a in by_account.values() for i in a if note_info[i]["days_ago"] > 25 and note_info[i]["scenario"] not in ("personal", "merged")]
for k, nid in enumerate(all_ids):
    if k % 8 != 5:
        continue
    current = call("GET", f"/notes/{nid}")
    if current.get("is_sensitive"):
        continue
    extra = "\n\n_Update:_ Kunde hat zusätzliche Rückfragen geschickt, Antworten sind in den Aufgaben verlinkt." if k % 2 else "\n\n_Update:_ the customer added follow-up questions, answers are tracked in the linked activities."
    call("PUT", f"/notes/{nid}", {"content": (current.get("content") or "") + extra})
    edited.append(nid)

# archived notes: the oldest note of three small accounts
archived_notes = []
for account in ("Corner Café Group", "Tulip Home & Garden", "Orchard Foods"):
    nid = by_account[account][0]
    call("PUT", f"/notes/{nid}/archive")
    archived_notes.append(nid)

# ---------------------------------------------------------------- opportunities and links
say("Opportunities and links ...")
rng = random.Random("opps")


def sf_id():
    return "006" + "".join(rng.choice("ABCDEFGHJKLMNPQRSTUVWXYZ0123456789") for _ in range(12)) + "AAA"


opp_checked = {}
for account, title, stage, amount, outcome, checked, scenario in biz.OPPORTUNITIES:
    body = {"account_id": accounts[account], "title": title, "link": f"https://example.lightning.force.com/lightning/r/Opportunity/{sf_id()}/view",
            "stage": stage, "amount": amount, "currency": "EUR"}
    if outcome:
        body["outcome"] = outcome
    if checked is not None:
        body["last_checked"] = day(-checked)
    linked_note = (first_note(account, scenario) if scenario else None) or first_note(account, "workshop") or first_note(account, "kickoff")
    if linked_note:
        body["note_ids"] = [linked_note]
    created = call("POST", "/opportunities", body)
    opp_checked[created["id"]] = checked
for k, (account, title, url) in enumerate(biz.LINKS):
    body = {"account_id": accounts[account], "title": title, "link": url}
    anchor = first_note(account, "workshop") or first_note(account, "kickoff")
    if anchor and k % 5 != 4:  # most links hang on a note, a few stay loose (they show up in Clean-up)
        body["note_ids"] = [anchor]
    call("POST", "/opportunities", body)
counts["opportunities"] = len(biz.OPPORTUNITIES)
counts["other links"] = len(biz.LINKS)
counts["stacked notes"] = stacked

# ---------------------------------------------------------------- activities
say("Activities ...")
activity_rows = []  # (id, due, status)
for account, title, due, status, team, customers, scenario, extra in biz.ACTIVITIES:
    note_id = first_note(account, scenario) if scenario else None
    body = {"account_id": accounts[account], "title": title, "status": status, "due_date": day(due), "description": extra.get("description", ""),
            "assigned_person_ids": [people[p] for p in team], "customer_ids": [contacts[c] for c in customers],
            "note_ids": [note_id] if note_id else []}
    for key in ("due_time", "due_end_time"):
        if key in extra:
            body[key] = extra[key]
    item = call("POST", "/action-items", body)
    activity_rows.append((item["id"], due, status, title))
for title in biz.ARCHIVED_BY_USER:
    row = next((r for r in activity_rows if r[3] == title), None)
    if row:
        call("PUT", f"/action-items/{row[0]}/archive")
for account, title, desc, pattern, rday, nxt in biz.RECURRING:
    call("POST", "/recurring-action-items", {"account_id": accounts[account], "title": title, "description": desc, "recurrence_pattern": pattern,
                                             "recurrence_day": rday, "next_generation_date": day(nxt)})
counts["activities"] = len(activity_rows)

# ---------------------------------------------------------------- attachments
say("Attachments ...")
IMAGE_TARGETS = [
    ("Acme Retail", "workshop", "architecture-overview.png"), ("Acme Retail", "workshop", "target-state-sketch.png"), ("Acme Retail", "sizing", "sizing-chart.png"),
    ("Acme Retail", "onsite", "server-room.png"), ("Bluefield Energy", "onsite", "data-center-entrance.png"), ("Evergreen Bank", "exec", "risk-report-timeline.png"),
    ("Harbor Insurance", "workshop", "use-case-board.png"), ("Harbor Insurance", "demo", "claims-funnel.png"), ("Northwind Logistics", "workshop", "supply-chain-map.png"),
    ("Northwind Logistics", "demo", "latency-comparison.png"), ("Aurora Solar", "demo", "pipeline-overview.png"), ("Cedar Health", "workshop", "patient-data-flow.png"),
    ("Cedar Health", "kickoff", "org-chart-sketch.png"), ("Bluefield Energy", "sizing", "meter-readings-chart.png"), ("Skyline Airways", "workshop", "retention-roadmap.png"),
]
FILE_TARGETS = [
    ("Acme Retail", "sizing", "sizing-model.xlsx"), ("Acme Retail", "sizing", "event-volumes.csv"), ("Acme Retail", "security", "questionnaire-status.csv"),
    ("Acme Retail", "workshop", "teams-transcript-workshop.vtt"), ("Evergreen Bank", "kickoff", "report-timings.xlsx"),
    ("Bluefield Energy", "sizing", "meter-readings-sample.csv"), ("Cedar Health", "workshop", "reference-architecture.pdf"),
    ("Northwind Logistics", "demo", "teams-transcript-demo.vtt"),
]
images = assets.images()
files = assets.files()
attachments = []  # (image id, note id)
for account, scenario, filename in IMAGE_TARGETS:
    nid = first_note(account, scenario)
    if nid:
        meta = upload(filename, images[filename], "image/png", nid)
        attachments.append((meta["id"], nid))
transcripts = 0
for account, scenario, filename in FILE_TARGETS:
    nid = first_note(account, scenario)
    key = filename if filename in files else filename.replace(".xlsx", ".csv")
    if nid and key in files:
        data, mime = files[key]
        meta = upload(key, data, mime, nid)
        attachments.append((meta["id"], nid))
        if key.endswith(".vtt") and call("PUT", f"/images/{meta['id']}/transcript", {"transcript": True}, soft=True) is not None:
            transcripts += 1
counts["images"] = sum(1 for a, s, f in IMAGE_TARGETS if first_note(a, s))
counts["files"] = len(attachments) - counts["images"]

# ---------------------------------------------------------------- highlights, templates, LinkedIn, views, health
say("Highlights, templates, LinkedIn, views, health ...")
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "product_highlights.json"), encoding="utf-8") as handle:
    highlights = json.load(handle)
have = {h["product_name"].lower() for h in call("GET", "/product-highlights")}
for highlight in highlights:
    if highlight["product_name"].lower() not in have:
        have.add(highlight["product_name"].lower())
        call("POST", "/product-highlights", highlight, soft=True)
for name, desc, mtype, tags, content in biz.TEMPLATES:
    call("POST", "/note-templates", {"name": name, "description": desc, "meeting_type": mtype, "default_tags": tags, "content_template": content}, soft=True)

contact_ids = {}
linkedin_since = {}
for account, first, status, note, days_ago in biz.LINKEDIN_CONTACTS:
    last = next(l for f, l, _, a in people_data.CONTACTS if f == first)
    title = next(t for f, _, t, a in people_data.CONTACTS if f == first)
    created = call("POST", "/linkedin/contacts", {"account_id": accounts[account], "name": f"{first} {last}", "title": title,
                                                  "linkedin_url": f"https://www.linkedin.com/in/example-{slug(first)}-{slug(last)}", "customer_id": contacts[first],
                                                  "status": status, "notes": note}, soft=True)
    if created:
        contact_ids[first] = created["id"]
        linkedin_since[created["id"]] = days_ago
for account, first, message, days_ago in biz.LINKEDIN_OUTREACH:
    call("POST", "/linkedin/outreaches", {"account_id": accounts[account], "contact_id": contact_ids.get(first), "message": message,
                                          "prompt_name": "Warm follow-up", "sent_on": day(-days_ago)}, soft=True)

for scope, name, filters in biz.SAVED_VIEWS:
    f = dict(filters)
    if "person" in f:
        f["person_ids"] = [people[f.pop("person")]]
    call("POST", "/saved-views", {"scope": scope, "name": name, "filters": f}, soft=True)

for account, settings in biz.HEALTH.items():
    body = {k: v for k, v in settings.items() if k not in ("snooze_days",)}
    if "snooze_days" in settings:
        body["snooze_until"] = day(settings["snooze_days"])
    call("PUT", f"/accounts/{accounts[account]}/health-settings", body, soft=True)

# wiki and personal sources stay off in the example (they read folders of the computer)
call("PUT", "/personal-sources", {"wiki": {"enabled": False}, "presales_loop": {"enabled": False}, "bob": {"enabled": False}}, soft=True)
if args.demo:
    call("PUT", "/backup-settings", {"backup_directory": "backups"}, soft=True)

# ---------------------------------------------------------------- back-date (database file of the same instance)
if args.db:
    say("Back-dating timestamps ...")
    conn = sqlite3.connect(args.db, timeout=60)
    fmt = "%Y-%m-%d %H:%M:%S"
    rng = random.Random("dates")

    def stamp(days_ago, hour=10, minute=15):
        moment = (NOW - timedelta(days=days_ago)).replace(hour=hour, minute=minute, second=0, microsecond=0)
        if moment > NOW - timedelta(minutes=30):  # never in the future (today's notes)
            moment = NOW - timedelta(hours=2, minutes=(hour * 7 + minute) % 50)
        return moment.strftime(fmt)

    edited_set = set(edited)
    recent_edits = {}
    for k, nid in enumerate(edited):
        recent_edits[nid] = k % 2 == 1  # every second edited note was changed again recently
    for nid, info in note_info.items():
        created = stamp(info["days_ago"], 9 + nid % 8, (nid * 7) % 60)
        updated = created
        if nid in edited_set:
            updated = stamp(rng.randint(0, 9), 8 + nid % 9, (nid * 11) % 60) if recent_edits[nid] else stamp(max(info["days_ago"] - rng.randint(1, 6), 0), 15, 30)
        if info["scenario"] == "merged":
            updated = stamp(4, 11, 5)
        conn.execute("UPDATE notes SET created_at = ?, updated_at = ? WHERE id = ?", (created, updated, nid))
        conn.execute("UPDATE note_versions SET created_at = ? WHERE note_id = ?", (stamp(max(info["days_ago"] - 1, 0), 9, 0), nid))
    for image_id, nid in attachments:
        conn.execute("UPDATE note_images SET created_at = ? WHERE id = ?", (stamp(note_info[nid]["days_ago"], 11, 0), image_id))
    for item_id, due, status, _ in activity_rows:
        # lead times differ per activity (1 to 25 days, and every fifth one is finished a few days late)
        # so the Statistics > Runtime tab shows a real spread, not one identical number
        lead = 1 + (item_id * 7) % 25 if status == "completed" else 7 + (item_id * 3) % 20
        done_days_ago = max(max(-due, 0) - (4 if item_id % 5 == 0 else 0), 0)
        created = stamp(done_days_ago + lead, 9, 30)
        completed = stamp(done_days_ago, 16, 0) if status == "completed" else None
        conn.execute("UPDATE action_items SET created_at = ?, updated_at = ?, completed_at = ? WHERE id = ?",
                     (created, completed or stamp(done_days_ago, 12, 0), completed, item_id))
    for contact_id, days_ago in linkedin_since.items():
        conn.execute("UPDATE linkedin_contacts SET status_changed_at = ? WHERE id = ?", (stamp(days_ago, 14, 0), contact_id))
    for opp_id, checked in opp_checked.items():
        conn.execute("UPDATE opportunities SET created_at = ? WHERE id = ?", (stamp(90 + (opp_id * 13) % 200, 10, 0), opp_id))
    conn.commit()
    conn.close()

archived_count = call("POST", "/activity-settings/auto-archive/run", {}, soft=True)

# archived accounts, then the archived group
for entry in people_data.ARCHIVED_ACCOUNTS:
    call("POST", f"/accounts/{accounts[entry[0]]}/archive")
call("POST", f"/clusters/{cluster_ids[people_data.ARCHIVED_CLUSTER[0]]}/archive")

# yearly goals with achievements (Goals page): some from notes, some by hand, one suggestion to review
goal_rows = 0
goal_year = TODAY.year


call("POST", "/goal-groups/defaults", {"year": goal_year}, soft=True)  # Business Outcomes, Skills, Behaviors


def goal(title, text, yr=goal_year, status="active", category=None):
    return call("POST", "/goals", {"title": title, "goal_text": text, "year": yr, "status": status, "group": category}, soft=True)


def achieve(g, title=None, note=None, when=None, description=None):
    global goal_rows
    if not g:
        return None
    body = {"title": title, "description": description, "achieved_on": when, "note_id": note}
    row = call("POST", f"/goals/{g['id']}/achievements", {k: v for k, v in body.items() if v}, soft=True)
    goal_rows += 1 if row else 0
    return row


refs = goal("Win two reference customers", "Two customers agree to be a public reference for the data platform after a successful pilot or proof of concept.", category="Business Outcomes")
achieve(refs, "Evergreen Bank pilot accepted, reference talk agreed", first_note("Evergreen Bank", "poc"),
        description="I led the proof of concept with Evergreen Bank's data team. The pilot met all acceptance criteria, and the bank agreed to a joint reference talk at the user group, the first of the two references this goal asks for.")
achieve(refs, "Harbor Insurance proof of concept readout: 4x faster claims analytics", first_note("Harbor Insurance", "poc"),
        description="I presented the proof of concept results to Harbor Insurance: claims analytics ran four times faster. The customer is now reviewing a public reference for the data platform.")
# two more steps of the same story: the year review proposes to merge them with the pilot into one entry
achieve(refs, "Evergreen Bank: kick-off workshop for the pilot", when=day(-200),
        description="I ran the kick-off workshop with the bank's data team and agreed the three acceptance criteria for the pilot.")
achieve(refs, "Evergreen Bank: joint reference talk at the user group", when=day(-25),
        description="I gave the reference talk together with the bank's head of data at the user group; 60 people attended.")
talks = goal("Speak at two industry events", "Talks, workshops or panels at user groups and conferences about data platforms and streaming.", category="Behaviors", status="overachieved")
achieve(talks, "Talk at the data platform user group in Hamburg", when=day(-120), description="40 people, two follow-up meetings from it.")
stream = goal("Grow the event streaming pipeline", "New opportunities for event streaming in energy and logistics accounts.", category="Business Outcomes")
achieve(stream, "Brook Event Bus demo at Bluefield Energy", first_note("Bluefield Energy", "demo"))
maybe = achieve(stream, "Currents Streaming demo for Northwind Logistics, price indication requested", first_note("Northwind Logistics", "demo") or first_note("Delta Freight", "demo"),
               description="I demonstrated Currents Streaming with the pilot data to five people from the business and IT at Northwind Logistics. They liked the response times and the easy link to their BI tools; three topics already run in production, and a price indication for three scenarios is being prepared.")
if maybe:  # a suggestion to review, as the AI writes it
    call("PUT", f"/goal-achievements/{maybe['id']}", {"state": "suggested"}, soft=True)
maybe2 = achieve(refs, "Acme Retail pilot finished: queries 15 times faster", first_note("Acme Retail", "poc"),
                 description="I ran the customer data platform pilot with six users at Acme Retail; queries ran 15 times faster than on the old system. The customer asked for an offer and a rollout in two waves, a step towards Acme Retail as a reference.")
if maybe2:
    call("PUT", f"/goal-achievements/{maybe2['id']}", {"state": "suggested"}, soft=True)
goal("Finish the cloud architect certification", "Pass the professional cloud architect exam.", category="Skills")
goal("120 learning hours", "At least 30 learning hours per quarter and one level 4 badge.", category="Skills", status="achieved")
goal("Three new contacts per quarter", "Build relationships through events, webinars and meetings.", category="Behaviors", status="not_achieved")
partner_goal = goal("Build the partner network", "Two delivery partners with a joint offering.", yr=goal_year - 1, status="achieved")
achieve(partner_goal, "Joint offering with the integration partner published", when=f"{goal_year - 1}-10-14")
spanish = goal("Learn Spanish for the Madrid account", "Hold a short meeting in Spanish.", status="dropped")
if spanish:
    call("POST", f"/goals/{spanish['id']}/archive", soft=True)
counts["goal achievements"] = goal_rows

# a few opportunities checked today (the pipeline review shows "checked today")
for opp in call("GET", "/opportunities?stage=closing") or []:
    call("POST", f"/opportunities/{opp['id']}/checked", {}, soft=True)

if args.wait_index:
    say(f"Waiting up to {args.wait_index}s for embeddings (needs Ollama) ...")
    deadline = time.time() + args.wait_index
    while time.time() < deadline:
        state = call("GET", "/index/activity", soft=True)
        if not state or state["index"]["backlog"] == 0:
            break
        time.sleep(3)

total_notes = len(note_info)
say("")
say(f"Example data: {counts['accounts']} accounts (+2 archived, +2 personal), {counts['people']} colleagues, {counts['customer contacts']} customer contacts, "
    f"{total_notes} notes ({len(archived_notes) + len(parts)} archived, 1 merged, {len(edited)} edited, {linked} links), {counts['opportunities']} opportunities, {counts['other links']} links, "
    f"{counts['activities']} activities, {counts['images']} images, {counts['files']} files ({transcripts} transcripts).")

if args.db:
    starter_notes()  # the example notes are starter data, the free note limit starts after them
