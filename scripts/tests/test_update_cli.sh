#!/usr/bin/env bash
# Tests for `bublex.sh update`, with a stub in place of the Python core.
# Run: bash scripts/tests/test_update_cli.sh
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${HERE}/../bublex.sh"
T="$(mktemp -d)"
trap 'rm -rf "${T}"' EXIT
FAILS=0
RC=0

cat >"${T}/python" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "-m" && "${2:-}" == "app.services.update_apply" ]]; then
  echo "$*" >>"${STUB_LOG}"
  case "${3:-}" in
    plan) cat "${STUB_PLAN}" ;;
    apply) cat "${STUB_EVENTS}"; exit "${STUB_RC:-0}" ;;
  esac
  exit 0
fi
exec python3 "$@"
STUB
chmod +x "${T}/python"

BK="/data/backups/pre-update/2026-10-14_101500_5ec32aa"

plan() { # plan <can_apply> <blockers-json> <behind> [method]
  cat >"${T}/plan.json" <<JSON
{"install_method":"${4:-git}","can_apply":$1,"blockers":$2,"current":{"version":"1.0.0","commit":"5ec32aa1","branch":"main"},
 "target":{"commit":"abc1234def","behind_count":$3},"dependency_files_changed":["backend/requirements.txt"],
 "backup":{"directory":"${BK}","will_write":["${BK}/notes.db","${BK}/milvus.db"],"free_bytes":5000000000,"encrypted":false},
 "steps":["Backup","Pull"],"upgrade_command":"brew upgrade bublex"}
JSON
}
events_ok() {
  cat >"${T}/events.json" <<'JSON'
{"event":"step","name":"backup","state":"done","detail":"saved"}
{"event":"step","name":"pull","state":"done","detail":""}
{"event":"result","state":"done","error":null,"backup":{"directory":"/data/backups/pre-update/X","files":[{"path":"notes.db","size":2000000}]},"before":{"commit":"5ec32aa","notes":10,"activities":4},"after":{"commit":"abc1234","notes":10,"activities":4}}
JSON
  export STUB_RC=0
}
events_fail() {
  cat >"${T}/events.json" <<'JSON'
{"event":"step","name":"backup","state":"done","detail":""}
{"event":"step","name":"pull","state":"failed","detail":"not ff"}
{"event":"result","state":"failed","error":"pull failed","backup":{"directory":"/data/backups/pre-update/X","files":[]},"before":{"commit":"5ec32aa","notes":1,"activities":1},"after":null}
JSON
  export STUB_RC=1
}

run() { # run <stdin> args...
  local input="$1"; shift
  : >"${T}/log"
  printf '%s' "${input}" | STUB_LOG="${T}/log" STUB_PLAN="${T}/plan.json" STUB_EVENTS="${T}/events.json" \
    BUBLEX_VENV_PY="${T}/python" BUBLEX_RUN_DIR="${T}/run" NO_COLOR=1 \
    bash "${SCRIPT}" update "$@" >"${T}/out" 2>&1
  RC=$?
}
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; FAILS=$((FAILS + 1)); }
expect_rc() { if [[ ${RC} -eq $2 ]]; then pass "$1"; else fail "$1 (exit ${RC}, wanted $2)"; fi; }
expect_out() { if grep -q -- "$2" "${T}/out"; then pass "$1"; else fail "$1"; fi; }
expect_called() { if grep -q -- "$2" "${T}/log"; then pass "$1"; else fail "$1"; fi; }
expect_not_called() { if grep -q -- "$2" "${T}/log"; then fail "$1"; else pass "$1"; fi; }

events_ok
plan true '[]' 3
run "" --check
expect_rc "--check exits 0" 0
expect_out "--check shows backup folder" "pre-update"
expect_not_called "--check never calls apply" "update_apply apply"

plan false '["working tree not clean"]' 3
run "" --check
expect_rc "--check blocked exits 2" 2
expect_out "blocker is printed" "working tree not clean"

run "y
" --yes
expect_rc "blocked update exits 2" 2
expect_not_called "blocked update does not call apply" "update_apply apply"

plan true '[]' 3
run "n
"
expect_rc "answering n exits 0" 0
expect_not_called "n does not call apply" "update_apply apply"
if python3 - "${T}/out" <<'PY'
import sys
t = open(sys.argv[1]).read()
sys.exit(0 if 0 <= t.find("pre-update") < t.find("Continue?") else 1)
PY
then pass "backup location printed before the question"; else fail "backup location printed before the question"; fi

run "y
"
expect_called "y calls apply" "apply --yes --json"
expect_rc "apply ok exits 0" 0
expect_out "step lines are readable" "✓ backup"
expect_out "result shows backup folder" "Backup : /data/backups/pre-update/X"

run "" --yes --no-restart
expect_called "--no-restart passes through" "apply --yes --json --no-restart"

events_fail
run "" --yes
expect_rc "failed apply exits 1" 1
expect_out "failed step marked" "✗ pull"
expect_out "restore hint shown" "Restore"

events_ok
plan true '[]' 0
run "" --yes
expect_rc "up to date exits 0" 0
expect_not_called "up to date does not call apply" "update_apply apply"

plan true '[]' 2 homebrew
run "" --yes
expect_out "homebrew prints upgrade command" "brew upgrade bublex"
expect_not_called "homebrew does not call apply" "update_apply apply"

BUBLEX_VENV_PY="${T}/nonexistent" BUBLEX_RUN_DIR="${T}/run" bash "${SCRIPT}" update --check >"${T}/out" 2>&1
RC=$?
expect_rc "missing venv refuses" 1
expect_out "missing venv points to setup" "setup"

echo
if [[ ${FAILS} -eq 0 ]]; then echo "all passed"; else echo "${FAILS} failed"; exit 1; fi
