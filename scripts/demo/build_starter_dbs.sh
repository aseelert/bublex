#!/usr/bin/env bash
# Build the two starter databases that ship with Bublex:
#
#   scripts/demo/build_starter_dbs.sh            build both  -> backend/app/starter/horizon.db and example.db
#   scripts/demo/build_starter_dbs.sh horizon    build one
#   scripts/demo/build_starter_dbs.sh example
#
# For each one it starts a SEPARATE temporary backend (port 8101, its own empty database in a temp
# folder), fills it through the API with seed_horizon.py / seed_example.py, stops it and writes a compact
# copy (VACUUM INTO) to backend/app/starter/. Your real instance (port 8000, database/) is never touched.
# The Example starter is the rich fictional data of scripts/demo/seed_example.py (the same data the demo instance and the
# documentation screenshots use). Horizon is PASSWORD PROTECTED: it needs scripts/demo/data/horizon_seed.json.enc (created by export_horizon_seed.py)
# and the environment variable HORIZON_STARTER_PASSPHRASE (never stored in the repository). The output is
# backend/app/starter/horizon.db.enc; the plain Horizon database is only ever written inside the temporary folder.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PORT="${STARTER_BUILD_PORT:-8101}"
PY="${ROOT}/backend/venv/bin/python"
OUT="${ROOT}/backend/app/starter"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/bublex-starter.XXXXXX")"
PID=""

if [[ "${PORT}" == "8000" ]]; then echo "Refusing port 8000: that is your real instance." >&2; exit 1; fi
[[ -x "${PY}" ]] || { echo "Backend venv missing: run ./scripts/bublex.sh setup first." >&2; exit 1; }

cleanup() { [[ -n "${PID}" ]] && kill "${PID}" 2>/dev/null || true; rm -rf "${WORK}"; }
trap cleanup EXIT

build_one() {  # build_one <horizon|example>
  local name="$1" dir="${WORK}/$1"
  mkdir -p "${dir}" "${OUT}"
  echo "== ${name}: starting a temporary backend on :${PORT} =="
  (
    cd "${dir}"
    DATABASE_URL="sqlite:///${dir}/notes.db" MILVUS_DATA_PATH="${dir}/milvus" BACKUP_DIR="backups" BACKEND_PORT="${PORT}" \
      nohup "${PY}" -m uvicorn app.main:app --app-dir "${ROOT}/backend" --host 127.0.0.1 --port "${PORT}" \
      > "${dir}/backend.log" 2>&1 &
    echo $! > "${dir}/backend.pid"
  )
  PID="$(cat "${dir}/backend.pid")"
  for _ in $(seq 1 90); do curl -fs -o /dev/null "http://127.0.0.1:${PORT}/api/accounts" && break; sleep 1; done
  curl -fs -o /dev/null "http://127.0.0.1:${PORT}/api/accounts" || { echo "Backend did not start, see ${dir}/backend.log" >&2; tail -20 "${dir}/backend.log" >&2; exit 1; }
  if [[ "${name}" == "horizon" ]]; then
    # decrypt the seed into the temporary folder only; it is removed with the folder on exit
    "${PY}" "${ROOT}/scripts/demo/_horizon_crypto.py" decrypt "${ROOT}/scripts/demo/data/horizon_seed.json.enc" "${dir}/horizon_seed.json" || exit 1
    python3 "${ROOT}/scripts/demo/seed_horizon.py" --api "http://127.0.0.1:${PORT}/api" --seed "${dir}/horizon_seed.json"
  else
    # the rich example data needs Pillow (backend venv) and --db to back-date created / updated timestamps
    "${PY}" "${ROOT}/scripts/demo/seed_${name}.py" --api "http://127.0.0.1:${PORT}/api" --db "${dir}/notes.db"
  fi
  # let the background indexer finish so nothing writes while we copy
  for _ in $(seq 1 60); do
    [[ "$(curl -fs "http://127.0.0.1:${PORT}/api/index/activity" | python3 -c 'import json,sys; print(json.load(sys.stdin)["index"]["backlog"])' 2>/dev/null || echo 0)" == "0" ]] && break
    sleep 1
  done
  kill "${PID}"; wait "${PID}" 2>/dev/null || true; PID=""
  python3 "${ROOT}/scripts/demo/_finish_highlights.py" "${dir}/notes.db"
  # starter files must not carry local state: no MCP token, no index status, no backup folder
  sqlite3 "${dir}/notes.db" "DELETE FROM mcp_settings; UPDATE notes SET embedding_status='pending', embedding_error=NULL;" 2>/dev/null || true
  sqlite3 "${dir}/notes.db" "VACUUM INTO '${dir}/${name}.compact.db'"
  local final="${OUT}/${name}.db"
  if [[ "${name}" == "horizon" ]]; then
    final="${OUT}/horizon.db.enc"
    rm -f "${OUT}/horizon.db" "${final}"
    "${PY}" "${ROOT}/scripts/demo/_horizon_crypto.py" encrypt "${dir}/${name}.compact.db" "${final}" || exit 1
  else
    rm -f "${final}"
    cp "${dir}/${name}.compact.db" "${final}"
  fi
  python3 - "${OUT}/meta.json" "${name}" "${dir}/${name}.compact.db" <<'PYEOF'
import json, os, sys, datetime, sqlite3
path, name, db = sys.argv[1:4]
meta = json.load(open(path)) if os.path.exists(path) else {}
entry = {"built_on": datetime.date.today().isoformat()}
if name == "horizon":  # a protected file cannot be opened to count it, so the counts are kept here
    conn = sqlite3.connect(db)
    entry["encrypted"] = True
    entry["counts"] = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("accounts", "persons", "customers", "notes", "action_items", "note_images")}
    conn.close()
meta[name] = entry
json.dump(meta, open(path, "w"), indent=1, sort_keys=True)
open(path, "a").write("\n")
PYEOF
  echo "== ${name}: wrote ${final} ($(du -h "${final}" | cut -f1)) =="
}

case "${1:-all}" in
  horizon) [[ -n "${HORIZON_STARTER_PASSPHRASE:-}" ]] || { echo "Set HORIZON_STARTER_PASSPHRASE: the Horizon starter data is password protected." >&2; exit 1; }; build_one horizon ;;
  example) build_one example ;;
  all) [[ -n "${HORIZON_STARTER_PASSPHRASE:-}" ]] || { echo "Set HORIZON_STARTER_PASSPHRASE: the Horizon starter data is password protected." >&2; exit 1; }; build_one horizon; build_one example ;;
  *) sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
