#!/usr/bin/env bash
# Tests for single-port mode in bublex.sh (BUBLEX_FRONTEND_MODE=backend). Spare ports, nothing is started.
# Never touches :8000/:5173. Run: bash scripts/tests/test_single_port_cli.sh
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${HERE}/../bublex.sh"
T="$(mktemp -d)"
FAILS=0
trap 'rm -rf "${T}"' EXIT

run() { # run <mode> <args...>
  local mode="$1"; shift
  BUBLEX_FRONTEND_MODE="${mode}" BUBLEX_FRONTEND_DIST="${T}/no-dist" BACKEND_PORT=18941 FRONTEND_PORT=18942 \
    BUBLEX_RUN_DIR="${T}/run" BUBLEX_VENV_PY="${T}/fakepython" OLLAMA_URL="http://127.0.0.1:18940" NO_COLOR=1 \
    bash "${SCRIPT}" "$@" >"${T}/out" 2>&1
  RC=$?
}
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; FAILS=$((FAILS + 1)); cat "${T}/out"; }
has() { if grep -q -- "$2" "${T}/out"; then pass "$1"; else fail "$1"; fi; }

# An unknown mode is refused before anything runs
run nonsense status
[[ ${RC} -eq 2 ]] && pass "unknown mode exits 2" || fail "unknown mode exits 2 (${RC})"
has "unknown mode names the choices" "dev, preview or backend"

# Without a built web UI the backend is not started
run backend start backend
[[ ${RC} -eq 1 ]] && pass "missing build exits 1" || fail "missing build exits 1 (${RC})"
has "missing build says how to build" "npm run build"

# The frontend has no process of its own
run backend start frontend
[[ ${RC} -eq 1 ]] && pass "start frontend alone exits 1" || fail "start frontend alone exits 1 (${RC})"
has "start frontend points to the backend" "served by the backend"

# status --json: the web UI is on the backend port
run backend status --json
has "status reports the backend port for the web UI" '"frontend": {"running": false, "pid": null, "port": 18941'
has "status marks single-port mode" '"served_by_backend": true'

# The default mode is unchanged
run dev status --json
has "dev mode keeps the frontend port" '"port": 18942, "url": "http://localhost:18942", "served_by_backend": false'

echo
[[ ${FAILS} -eq 0 ]] && echo "All tests passed." || { echo "${FAILS} failed."; exit 1; }
