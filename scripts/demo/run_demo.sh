#!/usr/bin/env bash
# Run a separate DEMO instance of Bublex with the fictional example data.
#
#   scripts/demo/run_demo.sh fresh        wipe the demo data, start backend + frontend, seed the example data, print the URL
#   scripts/demo/run_demo.sh fresh --empty  same, but no example data: an EMPTY instance to check the empty states
#   scripts/demo/run_demo.sh start        start the existing demo data again (no reseed)
#   scripts/demo/run_demo.sh screenshots  take the documentation screenshots into docs/assets/screenshots (+ manifest.json)
#   scripts/demo/run_demo.sh status       show whether the demo backend and frontend run
#   scripts/demo/run_demo.sh stop         stop the demo backend and frontend
#
# The demo is completely separate from your real instance:
#   - its own database, vector store, logs, backups, personal-sources file and "home" folder in $DEMO_DIR
#     (default $TMPDIR/bublex-demo); HOME is redirected for the backend, so ~/.bublex is never read or written
#   - backend on port 8100, frontend on port 5273 (your real ones use 8000 and 5173); override with
#     DEMO_BACKEND_PORT / DEMO_FRONTEND_PORT. The default ports are refused.
# It never touches database/ in the repository. Embeddings of the demo notes are computed when Ollama is
# reachable (set DEMO_WAIT_INDEX=0 to skip waiting for them).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEMO_DIR="${DEMO_DIR:-${TMPDIR:-/tmp}/bublex-demo}"
DEMO_DIR="${DEMO_DIR%/}"
BACKEND_PORT="${DEMO_BACKEND_PORT:-8100}"
FRONTEND_PORT="${DEMO_FRONTEND_PORT:-5273}"
WAIT_INDEX="${DEMO_WAIT_INDEX:-240}"
PY="${ROOT}/backend/venv/bin/python"

if [[ "${BACKEND_PORT}" == "8000" || "${FRONTEND_PORT}" == "5173" ]]; then
  echo "Refusing to use the default ports (8000 / 5173): that is your real instance." >&2
  exit 1
fi

stop_one() {  # stop_one <pidfile>
  local f="${DEMO_DIR}/$1"
  if [[ -f "${f}" ]]; then
    local pid; pid="$(cat "${f}")"
    # the pid is the process group leader of the nohup'ed child: stop it and its children (vite starts esbuild)
    pkill -P "${pid}" 2>/dev/null || true
    kill "${pid}" 2>/dev/null || true
    rm -f "${f}"
  fi
}

wait_for() {  # wait_for <url> <seconds>
  for _ in $(seq 1 "$2"); do
    curl -fs -o /dev/null "$1" && return 0
    sleep 1
  done
  echo "Timed out waiting for $1" >&2
  return 1
}

start_backend() {
  [[ -x "${PY}" ]] || { echo "Backend venv missing: run ./scripts/bublex.sh setup first." >&2; exit 1; }
  mkdir -p "${DEMO_DIR}/home" "${DEMO_DIR}/logs"
  echo "Starting demo backend on :${BACKEND_PORT} (data in ${DEMO_DIR}) ..."
  (
    cd "${DEMO_DIR}"   # BACKUP_DIR=backups is relative, so the Backup screen shows a short generic path
    # FRONTEND_PORT/BACKEND_PORT: the backend accepts browser requests (Origin) from these local ports (BL-001)
    HOME="${DEMO_DIR}/home" DATABASE_URL="sqlite:///${DEMO_DIR}/notes.db" MILVUS_DATA_PATH="${DEMO_DIR}/milvus" \
      BACKUP_DIR="backups" BACKUP_KEY_FILE="${DEMO_DIR}/backup.key" BUBLEX_LOG_DIR="${DEMO_DIR}/logs" \
      PERSONAL_SOURCES_CONFIG="${DEMO_DIR}/personal_sources.json" \
      BUBLEX_SOURCE_ROOTS="${ROOT}/scripts/demo/example_wiki" \
      FRONTEND_PORT="${FRONTEND_PORT}" BACKEND_PORT="${BACKEND_PORT}" \
      nohup "${PY}" -m uvicorn app.main:app --app-dir "${ROOT}/backend" --host 127.0.0.1 --port "${BACKEND_PORT}" \
      > "${DEMO_DIR}/backend.log" 2>&1 &
    echo $! > "${DEMO_DIR}/backend.pid"
  )
  wait_for "http://127.0.0.1:${BACKEND_PORT}/api/accounts" 90
}

start_frontend() {
  echo "Starting demo frontend on :${FRONTEND_PORT} ..."
  (
    cd "${ROOT}/frontend"
    BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}" nohup npx vite --host 127.0.0.1 --port "${FRONTEND_PORT}" --strictPort \
      > "${DEMO_DIR}/frontend.log" 2>&1 &
    echo $! > "${DEMO_DIR}/frontend.pid"
  )
  wait_for "http://127.0.0.1:${FRONTEND_PORT}/" 90
}

case "${1:-}" in
  fresh)
    stop_one backend.pid; stop_one frontend.pid
    # refuse to wipe anything that is not a demo folder
    case "${DEMO_DIR}" in /|""|"${HOME}"|"${ROOT}"|"${ROOT}"/*) echo "Refusing to wipe ${DEMO_DIR}" >&2; exit 1;; esac
    rm -rf "${DEMO_DIR}"
    mkdir -p "${DEMO_DIR}"
    start_backend
    if [[ "${2:-}" == "--empty" ]]; then
      echo "Empty demo instance: no example data seeded (for checking empty states)."
    else
      echo "Seeding the example data (takes a minute) ..."
      "${PY}" "${ROOT}/scripts/demo/seed_example.py" --api "http://127.0.0.1:${BACKEND_PORT}/api" --db "${DEMO_DIR}/notes.db" --demo --wait-index "${WAIT_INDEX}"
    fi
    start_frontend
    echo "Demo ready: http://127.0.0.1:${FRONTEND_PORT}   (backend http://127.0.0.1:${BACKEND_PORT}, data ${DEMO_DIR})"
    ;;
  start)
    [[ -f "${DEMO_DIR}/notes.db" ]] || { echo "No demo data in ${DEMO_DIR}: run '$0 fresh' first." >&2; exit 1; }
    stop_one backend.pid; stop_one frontend.pid
    start_backend
    start_frontend
    echo "Demo ready: http://127.0.0.1:${FRONTEND_PORT}"
    ;;
  screenshots)
    shift
    node "${ROOT}/scripts/demo/screenshots.mjs" --base "http://127.0.0.1:${FRONTEND_PORT}" --api "http://127.0.0.1:${BACKEND_PORT}" "$@"
    ;;
  status)
    for n in backend frontend; do
      if [[ -f "${DEMO_DIR}/${n}.pid" ]] && kill -0 "$(cat "${DEMO_DIR}/${n}.pid")" 2>/dev/null; then echo "${n}: running (pid $(cat "${DEMO_DIR}/${n}.pid"))"; else echo "${n}: stopped"; fi
    done
    ;;
  stop)
    stop_one backend.pid; stop_one frontend.pid
    echo "Demo stopped."
    ;;
  *)
    sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
