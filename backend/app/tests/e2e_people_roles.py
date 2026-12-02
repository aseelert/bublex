"""
End-to-end functional test for the People-Roles feature (run by test_people_roles_e2e.py,
or directly: python app/tests/e2e_people_roles.py).

Runs against the real FastAPI app via TestClient on a FRESH TEMP SQLite DB
(DATABASE_URL is set to /tmp before app import, so notes.db is never touched).

Scenario:
  PHASE A  - single happy path: cluster -> account(+cluster) -> role -> person(+role)
             -> assign person to account -> CHANGE everything -> DELETE cleanup
             (incl. 409-on-delete-while-role-in-use).
  PHASE B  - two clusters + two accounts: assign / remove / reassign every way,
             multi-cluster membership, then filtering (by person) and roles tests.
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

# MUST set env before importing app.config / app.main
_TMP_DB = os.path.join(tempfile.gettempdir(), "people_roles_e2e.db")
if os.path.exists(_TMP_DB):
    os.remove(_TMP_DB)
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP_DB}"

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from app.database import init_db  # noqa: E402

init_db()  # create tables + seed 9 canonical roles on the empty DB
client = TestClient(app)

# ---- tiny assertion harness ----
_passed = 0
_failed = 0
def check(label, cond, detail=""):
    global _passed, _failed
    if cond:
        _passed += 1
        print(f"  PASS  {label}")
    else:
        _failed += 1
        print(f"  FAIL  {label}   {detail}")

def j(resp):
    try:
        return resp.json()
    except Exception:
        return resp.text

# convenience wrappers
def get(path, **kw):  return client.get(path, **kw)
def post(path, body): return client.post(path, json=body)
def put(path, body):  return client.put(path, json=body)
def delete(path):     return client.delete(path)


print("\n================ BASELINE (empty DB) ================")
r = get("/api/roles")
roles = j(r)
seeded = {x["name"] for x in roles}
expected_seed = {"CrossSalesManager","SalesProfessional","ATL","DataPlatformSales",
                 "AITechsales","DataTechsales","BusinessAutomationTechsales",
                 "SecurityTechsales","Architect"}
check("GET /api/roles returns 200", r.status_code == 200, f"status={r.status_code}")
check("empty DB pre-seeded with 9 canonical roles", expected_seed.issubset(seeded), f"got={seeded}")
check("no accounts on empty DB", get("/api/accounts").json() == [], )
check("no clusters on empty DB", get("/api/clusters").json() == [], )
check("no persons on empty DB", get("/api/persons").json() == [], )


print("\n================ PHASE A: single happy path ================")
# 1. create cluster
r = post("/api/clusters", {"name": "Alpha Cluster", "description": "phase A"})
check("create cluster -> 201", r.status_code == 201, j(r))
cA = j(r)["id"]

# 2. create account assigned to the new cluster
r = post("/api/accounts", {"name": "Acme Corp", "cluster_ids": [cA]})
check("create account -> 201", r.status_code == 201, j(r))
acc = j(r); aA = acc["id"]
check("account is linked to the new cluster",
      any(c["id"] == cA for c in (acc.get("clusters") or [])), acc.get("clusters"))
# verify from the cluster side too
clu_accts = get(f"/api/clusters/{cA}/accounts").json()
check("cluster lists the new account", any(a["id"] == aA for a in clu_accts), clu_accts)

# 3. create a NEW role
r = post("/api/roles", {"name": "QA Engineer", "color": "#11aa33"})
check("create role -> 201", r.status_code == 201, j(r))
rQA = j(r)["id"]
# duplicate name rejected
check("duplicate role name -> 400", post("/api/roles", {"name": "QA Engineer"}).status_code == 400)

# 4. create a person with that new role
r = post("/api/persons", {"name": "Alice", "role_id": rQA, "role_type": "QA Engineer"})
check("create person -> 201", r.status_code == 201, j(r))
pA = j(r)
check("person carries nested role object",
      (pA.get("role") or {}).get("name") == "QA Engineer", pA.get("role"))

# 5. assign person to the account (person-centric PUT /persons/{id}/accounts : raw int[])
r = put(f"/api/persons/{pA['id']}/accounts", [aA])
check("assign person -> account (200)", r.status_code == 200, j(r))
acc = get(f"/api/accounts/{aA}").json()
ap = acc.get("assigned_persons") or []
check("account.assigned_persons now contains the person",
      any(p["id"] == pA["id"] for p in ap), ap)
check("assigned person carries nested role (for team-view label)",
      any((p.get("role") or {}).get("name") == "QA Engineer" for p in ap), ap)

# 6. CHANGE everything (update)
check("rename cluster -> 200",
      put(f"/api/clusters/{cA}", {"name": "Alpha Cluster RENAMED"}).status_code == 200)
check("rename account -> 200",
      put(f"/api/accounts/{aA}", {"name": "Acme Corp GmbH"}).status_code == 200)
# create a 2nd role and move the person to it
rDev = post("/api/roles", {"name": "Developer"}).json()["id"]
put(f"/api/persons/{pA['id']}", {"role_id": rDev, "role_type": "Developer"})
moved = get(f"/api/persons/{pA['id']}").json()
check("person role changed to Developer",
      (moved.get("role") or {}).get("name") == "Developer", moved.get("role"))

# 7. DELETE cleanup, incl 409-while-in-use
r = delete(f"/api/roles/{rDev}")
check("delete role while a person holds it -> 409", r.status_code == 409, f"status={r.status_code}")
# unassign person from account, then delete person
put(f"/api/persons/{pA['id']}/accounts", [])
acc = get(f"/api/accounts/{aA}").json()
check("person unassigned from account", not (acc.get("assigned_persons") or []), acc.get("assigned_persons"))
check("delete person -> 204", delete(f"/api/persons/{pA['id']}").status_code == 204)
check("role now deletable (no holders) -> 204", delete(f"/api/roles/{rDev}").status_code == 204)
check("delete QA role -> 204", delete(f"/api/roles/{rQA}").status_code == 204)
check("delete account -> 204", delete(f"/api/accounts/{aA}").status_code == 204)
check("delete cluster -> 204", delete(f"/api/clusters/{cA}").status_code == 204)
check("account is gone -> 404", get(f"/api/accounts/{aA}").status_code == 404)
check("cluster is gone -> 404", get(f"/api/clusters/{cA}").status_code == 404)


print("\n================ PHASE B: two clusters / two accounts / all assignment paths ================")
c1 = post("/api/clusters", {"name": "North"}).json()["id"]
c2 = post("/api/clusters", {"name": "South"}).json()["id"]
a1 = post("/api/accounts", {"name": "AccountOne", "cluster_ids": [c1]}).json()["id"]
a2 = post("/api/accounts", {"name": "AccountTwo", "cluster_ids": [c2]}).json()["id"]
check("two clusters + two accounts created", all([c1, c2, a1, a2]))

# multi-cluster membership: put AccountOne into BOTH clusters, then back to one
put(f"/api/accounts/{a1}", {"cluster_ids": [c1, c2]})
a1c = {c["id"] for c in (get(f"/api/accounts/{a1}").json().get("clusters") or [])}
check("account can belong to two clusters", a1c == {c1, c2}, a1c)
put(f"/api/accounts/{a1}", {"cluster_ids": [c1]})
a1c = {c["id"] for c in (get(f"/api/accounts/{a1}").json().get("clusters") or [])}
check("account cluster membership reduced back to one", a1c == {c1}, a1c)

# roles + persons
r1 = post("/api/roles", {"name": "SolutionArchitect"}).json()["id"]
r2 = post("/api/roles", {"name": "AccountExec"}).json()["id"]
p1 = post("/api/persons", {"name": "Bob", "role_id": r1, "role_type": "SolutionArchitect",
                           "show_in_main_filter": True}).json()["id"]
p2 = post("/api/persons", {"name": "Carol", "role_id": r2, "role_type": "AccountExec",
                           "show_in_main_filter": True}).json()["id"]

def persons_on(acc_id):
    return {p["id"] for p in (get(f"/api/accounts/{acc_id}").json().get("assigned_persons") or [])}
def accounts_of(person_id):
    return {a["id"] for a in get(f"/api/persons/{person_id}/accounts").json()}

# assign P1->A1, P2->A2
put(f"/api/persons/{p1}/accounts", [a1])
put(f"/api/persons/{p2}/accounts", [a2])
check("P1 assigned to A1", persons_on(a1) == {p1}, persons_on(a1))
check("P2 assigned to A2", persons_on(a2) == {p2}, persons_on(a2))

# REMOVE P1 from A1
put(f"/api/persons/{p1}/accounts", [])
check("P1 removed from A1", persons_on(a1) == set(), persons_on(a1))

# REASSIGN P1 -> A2 (now A2 has P1 + P2)
put(f"/api/persons/{p1}/accounts", [a2])
check("P1 reassigned to A2 (A2 now has both)", persons_on(a2) == {p1, p2}, persons_on(a2))

# P1 on BOTH accounts (count badge should be 2)
put(f"/api/persons/{p1}/accounts", [a1, a2])
check("P1 on both accounts", accounts_of(p1) == {a1, a2}, accounts_of(p1))
check("count badge value for P1 == 2", len(accounts_of(p1)) == 2)

print("\n---- filtering ----")
# filter accounts by person (header filter backend)
f_p1 = {a["id"] for a in get("/api/accounts", params={"person_id": p1}).json()}
f_p2 = {a["id"] for a in get("/api/accounts", params={"person_id": p2}).json()}
check("GET /accounts?person_id=P1 returns both accounts", f_p1 == {a1, a2}, f_p1)
check("GET /accounts?person_id=P2 returns only A2", f_p2 == {a2}, f_p2)

print("\n---- roles ----")
# persons holding a role
holders_r1 = {p["id"] for p in get(f"/api/roles/{r1}/persons").json()}
check("GET /roles/{R1}/persons -> [P1]", holders_r1 == {p1}, holders_r1)
# delete-in-use guard, then reassign + delete
check("delete role R1 while held -> 409", delete(f"/api/roles/{r1}").status_code == 409)
put(f"/api/persons/{p1}", {"role_id": r2, "role_type": "AccountExec"})
check("P1 role reassigned R1 -> R2",
      (get(f"/api/persons/{p1}").json().get("role") or {}).get("name") == "AccountExec")
check("R1 now deletable -> 204", delete(f"/api/roles/{r1}").status_code == 204)
check("R1 gone -> 404", get(f"/api/roles/{r1}").status_code == 404)
# both persons now hold R2
check("both persons hold R2 now", {p["id"] for p in get(f"/api/roles/{r2}/persons").json()} == {p1, p2})

# main-filter route (the bug we fixed) must not be shadowed by /{person_id}
mf = get("/api/persons/main-filter")
check("GET /persons/main-filter resolves (route-order bug fixed)", mf.status_code == 200, f"status={mf.status_code}")
check("main-filter returns the show_in_main_filter persons",
      {p["id"] for p in mf.json()} == {p1, p2}, j(mf))


print("\n==================================================")
print(f"RESULT: {_passed} passed, {_failed} failed")
print("==================================================")
sys.exit(1 if _failed else 0)
