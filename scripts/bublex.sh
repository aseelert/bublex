#!/usr/bin/env bash
#
# bublex.sh - the one script to set up, start, stop, restart and inspect Bublex.
#
#   ./scripts/bublex.sh setup                  create backend/venv (Python 3.11) and install dependencies
#   ./scripts/bublex.sh start   [all|backend|frontend]
#   ./scripts/bublex.sh stop    [all|backend|frontend]
#   ./scripts/bublex.sh restart [all|backend|frontend]
#   ./scripts/bublex.sh status  [--json]       URLs and health of backend, frontend, MCP and Ollama
#   ./scripts/bublex.sh logs    [backend|frontend] [-f]
#   ./scripts/bublex.sh open                   open the web UI
#   ./scripts/bublex.sh doctor [--json]        health check: Python/Node, ports, Ollama and models, then versions, disk, database integrity, migrations, index, backups
#   ./scripts/bublex.sh update [--check] [--yes] [--no-restart]   back up, pull and restart (docs/getting-started/update.md)
#   ./scripts/bublex.sh reset-password [--yes] forgot the login password or lost the phone: remove the password and the second factor, print a new setup code
#
# One Python environment: backend/venv on Python 3.11, created on demand. The macOS menu
# app calls this same script (including `status --json`), so CLI and app always agree.
#
# Environment overrides:
#   BACKEND_PORT=8000  FRONTEND_PORT=5173  OLLAMA_URL=http://localhost:11434
#   (the old SYNAPTIK_* names still work; BUBLEX_* wins when both are set)
#   BUBLEX_RELOAD=0        run the backend without auto-reload
#   BUBLEX_RUN_DIR=...     where pid files and logs live (default: <repo>/.run)
#   BUBLEX_VENV_PY=...     Python used for the app modules (default: backend/venv/bin/python; used by tests)
#   BUBLEX_INSTALL=homebrew  set by the Homebrew command (bin/bublex): the code folder is managed by
#                            Homebrew, so setup only verifies, nothing is installed at run time, and the
#                            frontend serves the built UI (see BUBLEX_FRONTEND_MODE)
#   BUBLEX_FRONTEND_MODE=dev|preview|backend
#                            dev = Vite dev server (default), preview = serve frontend/dist (default for a
#                            Homebrew install), backend = single-port mode: the backend serves frontend/dist
#                            itself on BACKEND_PORT and no second process runs (backend/app/frontend_static.py)
#   BUBLEX_FRONTEND_DIST=... the built web UI for single-port mode (default: frontend/dist)
#
# Written for bash 3.2 (the macOS default), so it also works when launched from the app.

set -u
set -o pipefail

export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:${PATH}"

# Bublex was called Synaptik. Old SYNAPTIK_* variables still work: each one is copied to BUBLEX_* unless that is set.
for _legacy in $(compgen -e | grep '^SYNAPTIK_' || true); do
  _new="BUBLEX_${_legacy#SYNAPTIK_}"
  if [[ -z "${!_new+x}" ]]; then export "${_new}=${!_legacy}"; fi
done
unset _legacy _new

# One-time move of ~/.synaptik and ~/.config/synaptik to ~/.bublex and ~/.config/bublex (rename, then a symlink at the
# old path; never copy and delete). The backend does the same at start (backend/app/branding.py); switched by
# BUBLEX_MIGRATE_DIRS=0 switches it off (default on).
migrate_legacy_dirs() {
  [[ "${BUBLEX_MIGRATE_DIRS:-1}" == "1" ]] || return 0
  local pair old new
  for pair in "${HOME}/.synaptik:${HOME}/.bublex" "${HOME}/.config/synaptik:${HOME}/.config/bublex"; do
    old="${pair%%:*}"; new="${pair##*:}"
    if [[ -d "${old}" && ! -L "${old}" && ! -e "${new}" ]]; then
      if mv "${old}" "${new}" 2>/dev/null; then
        ln -s "${new}" "${old}" 2>/dev/null || true
        echo "Moved ${old} to ${new} (symlink left at the old path)." >&2
      else
        echo "Could not move ${old} to ${new}; keeping ${old} in use." >&2
      fi
    fi
  done
}
migrate_legacy_dirs

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"
FRONTEND_DIR="${ROOT_DIR}/frontend"

# The data folder: BUBLEX_DATA_DIR, else the folder named in the data-location file (written by the first-start setup and
# by scripts/migrate-to-github.sh), else the default. The backend reads the same file itself (backend/app/config.py), so
# the choice is not exported: it can change while Bublex runs. Here it is only shown.
DATA_LOCATION_FILE="${BUBLEX_DATA_LOCATION_FILE:-${ROOT_DIR}/database/data-location}"
data_folder() {
  local dir="${BUBLEX_DATA_DIR:-}"
  if [[ -z "${dir}" && -f "${DATA_LOCATION_FILE}" ]]; then
    dir="$(head -n 1 "${DATA_LOCATION_FILE}" | tr -d '\r')"
    dir="${dir/#\~/${HOME}}"
    [[ -z "${dir}" || -d "${dir}" ]] || dir="${dir} (NOT FOUND: connect the drive, or open Bublex to choose a folder)"
  fi
  printf '%s' "${dir:-${BUBLEX_DEFAULT_DATA_DIR:-${ROOT_DIR}/database}}"
}

RUN_DIR="${BUBLEX_RUN_DIR:-${ROOT_DIR}/.run}"
LOG_DIR="${RUN_DIR}/logs"
BACKEND_PID_FILE="${RUN_DIR}/backend.pid"
FRONTEND_PID_FILE="${RUN_DIR}/frontend.pid"
BACKEND_LOG="${LOG_DIR}/backend.log"
FRONTEND_LOG="${LOG_DIR}/frontend.log"
SETUP_LOG="${LOG_DIR}/setup.log"
LOCK_DIR="${RUN_DIR}/lock"

# The single Python environment. Anything else (e.g. backend/.venv) is ignored.
VENV_DIR="${BACKEND_DIR}/venv"
VENV_PY="${BUBLEX_VENV_PY:-${VENV_DIR}/bin/python}"
PYTHON_VERSION="3.11"
REQUIREMENTS="${BACKEND_DIR}/requirements.txt"
REQUIREMENTS_STAMP="${VENV_DIR}/.requirements.sha256"

BACKEND_HOST="127.0.0.1"
BACKEND_PORT="${BACKEND_PORT:-8000}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"
RELOAD="${BUBLEX_RELOAD:-1}"
BREW_INSTALL=0
[[ "${BUBLEX_INSTALL:-}" == "homebrew" ]] && BREW_INSTALL=1
if [[ ${BREW_INSTALL} -eq 1 ]]; then
  FRONTEND_MODE="${BUBLEX_FRONTEND_MODE:-preview}"
else
  FRONTEND_MODE="${BUBLEX_FRONTEND_MODE:-dev}"
fi
# Single-port mode: the backend serves the built web UI, so the web UI lives on the backend port.
SINGLE_PORT=0
case "${FRONTEND_MODE}" in
  dev|preview) ;;
  backend) SINGLE_PORT=1 ;;
  *) echo "Unknown BUBLEX_FRONTEND_MODE '${FRONTEND_MODE}'. Use: dev, preview or backend." >&2; exit 2 ;;
esac
UI_DIST="${BUBLEX_FRONTEND_DIST:-${FRONTEND_DIR}/dist}"
if [[ ${SINGLE_PORT} -eq 1 ]]; then UI_PORT="${BACKEND_PORT}"; else UI_PORT="${FRONTEND_PORT}"; fi
BACKEND_TIMEOUT="${BUBLEX_BACKEND_TIMEOUT:-60}"
FRONTEND_TIMEOUT="${BUBLEX_FRONTEND_TIMEOUT:-45}"

# --------------------------------------------------------------------------- output

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_DIM=$'\033[2m'; C_BOLD=$'\033[1m'; C_OFF=$'\033[0m'
else
  C_RED=""; C_GREEN=""; C_YELLOW=""; C_DIM=""; C_BOLD=""; C_OFF=""
fi

info() { printf '%s\n' "$*"; }
ok()   { printf '%s✓%s %s\n' "${C_GREEN}" "${C_OFF}" "$*"; }
warn() { printf '%s!%s %s\n' "${C_YELLOW}" "${C_OFF}" "$*" >&2; }
err()  { printf '%s✗%s %s\n' "${C_RED}" "${C_OFF}" "$*" >&2; }

ensure_dirs() { mkdir -p "${RUN_DIR}" "${LOG_DIR}"; }

# ---------------------------------------------------------------------------- lock

# Several commands may arrive at once (menu app + terminal); run them one at a time.
acquire_lock() {
  local tries=0 holder
  while ! mkdir "${LOCK_DIR}" 2>/dev/null; do
    holder="$(cat "${LOCK_DIR}/pid" 2>/dev/null || true)"
    if [[ -n "${holder}" ]] && ! kill -0 "${holder}" 2>/dev/null; then
      rm -rf "${LOCK_DIR}"   # stale lock from a crashed run
      continue
    fi
    tries=$((tries + 1))
    if [[ ${tries} -gt 240 ]]; then
      err "Another bublex.sh command is still running."
      exit 1
    fi
    sleep 0.5
  done
  echo $$ >"${LOCK_DIR}/pid"
  trap release_lock EXIT
}

release_lock() { rm -rf "${LOCK_DIR}" 2>/dev/null || true; }

# --------------------------------------------------------------------------- probes

# Bypass proxy settings: these are all local addresses.
http_ok() { curl -fsS --noproxy '*' -o /dev/null --max-time "${2:-2}" "$1" >/dev/null 2>&1; }

# With a login required, helpers on this computer use the local helper token the backend keeps in a file only this
# user can read (backend/app/services/auth_service.py). It is passed to curl through a file descriptor, never as an
# argument, so it does not show up in the process list.
if [[ -n "${BUBLEX_AUTH_DB:-}" ]]; then LOCAL_TOKEN_FILE="$(dirname "${BUBLEX_AUTH_DB}")/local-api.token"; else LOCAL_TOKEN_FILE="${HOME}/.bublex/local-api.token"; fi
api_curl() {
  if [[ -r "${LOCAL_TOKEN_FILE}" ]]; then
    curl --noproxy '*' -K <(printf 'header = "Authorization: Bearer %s"\n' "$(cat "${LOCAL_TOKEN_FILE}")") "$@"
  else
    curl --noproxy '*' "$@"
  fi
}

backend_healthy()  { http_ok "http://127.0.0.1:${BACKEND_PORT}/health"; }
# Single-port mode: the backend answers "/" with JSON when it does not serve the web UI, so look for the page itself.
ui_served_by_backend() {
  local body
  body="$(curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:${BACKEND_PORT}/" 2>/dev/null)" || return 1
  case "$(printf '%s' "${body:0:512}" | tr '[:upper:]' '[:lower:]')" in
    *'<!doctype html'*) return 0 ;;
  esac
  return 1
}
frontend_healthy() {
  if [[ ${SINGLE_PORT} -eq 1 ]]; then ui_served_by_backend; else http_ok "http://127.0.0.1:${FRONTEND_PORT}/"; fi
}

listener_pids() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | sort -u; }
proc_cmd()      { ps -o command= -p "$1" 2>/dev/null || true; }
pid_alive()     { [[ -n "${1:-}" ]] && kill -0 "$1" 2>/dev/null; }

# Is this pid Bublex's backend/frontend? Checks the process and its parent, because uvicorn's
# reload worker is a child whose own command line no longer mentions uvicorn.
cmd_is_backend()  { case "$1" in *uvicorn*app.main:app*) return 0 ;; *) return 1 ;; esac; }
cmd_is_frontend() { case "$1" in *vite*|*"npm run dev"*|*"npm run preview"*) return 0 ;; *) return 1 ;; esac; }

pid_is() {
  local check="$1" pid="$2" parent
  "${check}" "$(proc_cmd "${pid}")" && return 0
  parent="$(ps -o ppid= -p "${pid}" 2>/dev/null | tr -d ' ')"
  [[ -n "${parent}" && "${parent}" != "1" ]] && "${check}" "$(proc_cmd "${parent}")"
}
is_backend_pid()  { pid_is cmd_is_backend "$1"; }
is_frontend_pid() { pid_is cmd_is_frontend "$1"; }

# ------------------------------------------------------------------- python / venv

find_python() {
  local candidate resolved
  for candidate in "python${PYTHON_VERSION}" /opt/homebrew/bin/python3.11 /usr/local/bin/python3.11 \
                   /opt/homebrew/opt/python@3.11/bin/python3.11 /usr/bin/python3.11; do
    resolved="$(command -v "${candidate}" 2>/dev/null || true)"
    if [[ -n "${resolved}" && -x "${resolved}" ]]; then
      echo "${resolved}"
      return 0
    fi
  done
  return 1
}

venv_version() { "${VENV_PY}" -c 'import sys; print("%d.%d.%d" % sys.version_info[:3])' 2>/dev/null; }

# Create backend/venv if it is missing or broken (e.g. after a Python upgrade).
ensure_venv() {
  if [[ ${BREW_INSTALL} -eq 1 ]]; then   # the Homebrew formula builds the environment; never create one here
    if [[ -x "${VENV_PY}" ]] && venv_version >/dev/null; then return 0; fi
    err "The Python environment of this Homebrew install is missing or broken. Run: brew reinstall bublex"
    return 1
  fi
  if [[ -d "${BACKEND_DIR}/.venv" ]]; then
    warn "Ignoring backend/.venv. Bublex uses a single environment: backend/venv (you can delete backend/.venv)."
  fi
  if [[ -x "${VENV_PY}" ]] && venv_version >/dev/null; then
    case "$(venv_version)" in
      "${PYTHON_VERSION}".*) ;;
      *) warn "backend/venv uses Python $(venv_version), expected ${PYTHON_VERSION}. Recreate it with: rm -rf backend/venv && ./scripts/bublex.sh setup" ;;
    esac
    return 0
  fi

  local py
  if ! py="$(find_python)"; then
    err "Python ${PYTHON_VERSION} not found. Install it with: brew install python@${PYTHON_VERSION}"
    return 1
  fi
  if [[ -e "${VENV_DIR}" ]]; then
    warn "backend/venv is broken (its Python is missing). Recreating it."
    rm -rf "${VENV_DIR}"
  fi
  info "Creating backend/venv with $("${py}" --version 2>&1) ..."
  if ! "${py}" -m venv "${VENV_DIR}" >>"${SETUP_LOG}" 2>&1; then
    err "Could not create the virtual environment. See ${SETUP_LOG}"
    return 1
  fi
  ok "Created backend/venv"
}

requirements_hash() { shasum -a 256 "${REQUIREMENTS}" | cut -d' ' -f1; }

deps_importable() { "${VENV_PY}" -c 'import fastapi, uvicorn, sqlalchemy, pydantic, httpx' >/dev/null 2>&1; }

# Install backend dependencies when the environment is new or requirements.txt changed.
ensure_python_deps() {
  if [[ ${BREW_INSTALL} -eq 1 ]]; then   # dependencies were installed by the formula (pinned requirements.txt)
    deps_importable && return 0
    err "Backend dependencies are missing in this Homebrew install. Run: brew reinstall bublex"
    return 1
  fi
  local want have=""
  want="$(requirements_hash)"
  [[ -f "${REQUIREMENTS_STAMP}" ]] && have="$(cat "${REQUIREMENTS_STAMP}")"
  if [[ "${want}" == "${have}" ]] && deps_importable; then
    return 0
  fi
  info "Installing backend dependencies (this can take a minute) ..."
  if "${VENV_PY}" -m pip install --disable-pip-version-check -q -r "${REQUIREMENTS}" >>"${SETUP_LOG}" 2>&1; then
    echo "${want}" >"${REQUIREMENTS_STAMP}"
    ok "Backend dependencies are up to date"
    return 0
  fi
  if deps_importable; then
    warn "Could not update dependencies (offline?), continuing with what is installed. See ${SETUP_LOG}"
    return 0
  fi
  err "Installing backend dependencies failed. See ${SETUP_LOG}"
  return 1
}

ensure_frontend_deps() {
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    err "Node.js and npm are required. Install them with: brew install node"
    return 1
  fi
  if [[ ${BREW_INSTALL} -eq 1 ]]; then   # node_modules and dist were built by the formula
    if [[ -x "${FRONTEND_DIR}/node_modules/.bin/vite" && ( "${FRONTEND_MODE}" != "preview" || -f "${FRONTEND_DIR}/dist/index.html" ) ]]; then
      return 0
    fi
    err "The frontend of this Homebrew install is incomplete. Run: brew reinstall bublex"
    return 1
  fi
  local lock="${FRONTEND_DIR}/package-lock.json" marker="${FRONTEND_DIR}/node_modules/.package-lock.json"
  if [[ -d "${FRONTEND_DIR}/node_modules" ]]; then
    [[ ! -f "${lock}" ]] && return 0                                  # nothing to compare against
    [[ -f "${marker}" && ! "${lock}" -nt "${marker}" ]] && return 0   # installed state is newer than the lockfile
  fi
  info "Installing frontend dependencies (this can take a minute) ..."
  if (cd "${FRONTEND_DIR}" && npm install --no-audit --no-fund >>"${SETUP_LOG}" 2>&1); then
    ok "Frontend dependencies are up to date"
    return 0
  fi
  err "npm install failed. See ${SETUP_LOG}"
  return 1
}

# ----------------------------------------------------------------------- start/stop

rotate_log() {
  local file="$1" size
  [[ -f "${file}" ]] || return 0
  size="$(wc -c <"${file}" | tr -d ' ')"
  if [[ "${size}" -gt 5242880 ]]; then
    mv -f "${file}" "${file}.1"
  fi
}

# Wait until `check` succeeds, the launched pid dies, or the timeout runs out.
wait_until_ready() {
  local label="$1" check="$2" pid="$3" timeout="$4" log="$5" waited=0
  while [[ ${waited} -lt $((timeout * 2)) ]]; do
    if ${check}; then
      return 0
    fi
    if ! pid_alive "${pid}"; then
      err "${label} exited during startup. Last log lines:"
      tail -n 15 "${log}" 2>/dev/null | sed 's/^/    /' >&2
      return 1
    fi
    sleep 0.5
    waited=$((waited + 1))
  done
  err "${label} did not become ready within ${timeout}s. See ${log}"
  return 1
}

# Kill the listeners on a port, but only processes that are recognisably ours.
free_port() {
  local port="$1" matcher="$2" label="$3" pid cmd
  for pid in $(listener_pids "${port}"); do
    if ${matcher} "${pid}"; then
      kill "${pid}" 2>/dev/null || true
    else
      cmd="$(proc_cmd "${pid}")"
      err "Port ${port} is used by another program (pid ${pid}: ${cmd:0:80}). Stop it or change the ${label} port."
      return 1
    fi
  done
  local waited=0
  while [[ -n "$(listener_pids "${port}")" && ${waited} -lt 16 ]]; do
    sleep 0.5; waited=$((waited + 1))
  done
  for pid in $(listener_pids "${port}"); do kill -9 "${pid}" 2>/dev/null || true; done
  sleep 0.3
  return 0
}

start_backend() {
  if backend_healthy; then
    ok "Backend already running on port ${BACKEND_PORT}"
    return 0
  fi
  if [[ ${SINGLE_PORT} -eq 1 && ! -f "${UI_DIST}/index.html" ]]; then
    err "Single-port mode needs the built web UI, but ${UI_DIST}/index.html is missing. Build it: (cd frontend && npm run build)"
    return 1
  fi
  if [[ -n "$(listener_pids "${BACKEND_PORT}")" ]]; then
    info "Port ${BACKEND_PORT} is in use but the backend is not answering; freeing it ..."
    free_port "${BACKEND_PORT}" is_backend_pid "backend" || return 1
  fi
  ensure_venv || return 1
  ensure_python_deps || return 1

  rotate_log "${BACKEND_LOG}"
  # Only our own sources; never touch the venv's bytecode.
  find "${BACKEND_DIR}/app" -type d -name "__pycache__" -prune -exec rm -rf {} + 2>/dev/null || true

  local reload_args=()
  if [[ "${RELOAD}" != "0" ]]; then
    reload_args=(--reload --reload-dir "${BACKEND_DIR}/app")
  fi
  info "Starting backend on http://localhost:${BACKEND_PORT} ..."
  (
    cd "${BACKEND_DIR}" || exit 1
    export VIRTUAL_ENV="${VENV_DIR}" PATH="${VENV_DIR}/bin:${PATH}" PYTHONDONTWRITEBYTECODE=1
    # The backend accepts browser requests (Origin) from the frontend/backend ports (BL-001)
    export FRONTEND_PORT BACKEND_PORT
    if [[ ${SINGLE_PORT} -eq 1 ]]; then export BUBLEX_SERVE_FRONTEND=1 BUBLEX_FRONTEND_DIST="${UI_DIST}"; fi
    nohup "${VENV_PY}" -m uvicorn app.main:app --host "${BACKEND_HOST}" --port "${BACKEND_PORT}" \
      ${reload_args[@]+"${reload_args[@]}"} >>"${BACKEND_LOG}" 2>&1 &
    echo $! >"${BACKEND_PID_FILE}"
  )
  if wait_until_ready "Backend" backend_healthy "$(cat "${BACKEND_PID_FILE}")" "${BACKEND_TIMEOUT}" "${BACKEND_LOG}"; then
    ok "Backend ready: http://localhost:${BACKEND_PORT}  (MCP: http://localhost:${BACKEND_PORT}/mcp)"
    return 0
  fi
  return 1
}

start_frontend() {
  if [[ ${SINGLE_PORT} -eq 1 ]]; then   # no process of its own: the backend serves the web UI
    if frontend_healthy; then
      ok "Web UI ready: http://localhost:${BACKEND_PORT}  (served by the backend, single-port mode)"
      return 0
    fi
    if backend_healthy; then
      err "The backend on port ${BACKEND_PORT} runs without the web UI (it was started in another mode). Run: BUBLEX_FRONTEND_MODE=backend ./scripts/bublex.sh restart"
    else
      err "In single-port mode the web UI is served by the backend, which is not running. Run: ./scripts/bublex.sh start"
    fi
    return 1
  fi
  if frontend_healthy; then
    ok "Frontend already running on port ${FRONTEND_PORT}"
    return 0
  fi
  if [[ -n "$(listener_pids "${FRONTEND_PORT}")" ]]; then
    info "Port ${FRONTEND_PORT} is in use but the frontend is not answering; freeing it ..."
    free_port "${FRONTEND_PORT}" is_frontend_pid "frontend" || return 1
  fi
  ensure_frontend_deps || return 1

  rotate_log "${FRONTEND_LOG}"
  info "Starting frontend on http://localhost:${FRONTEND_PORT} ..."
  (
    cd "${FRONTEND_DIR}" || exit 1
    # vite proxies /api to the backend; keep that in step with a non-default port.
    export BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}"
    # preview serves the built frontend/dist (Homebrew install); dev is the Vite dev server (git checkout)
    nohup npm run "$([[ "${FRONTEND_MODE}" == "preview" ]] && echo preview || echo dev)" -- \
      --host 127.0.0.1 --port "${FRONTEND_PORT}" --strictPort >>"${FRONTEND_LOG}" 2>&1 &
    echo $! >"${FRONTEND_PID_FILE}"
  )
  if wait_until_ready "Frontend" frontend_healthy "$(cat "${FRONTEND_PID_FILE}")" "${FRONTEND_TIMEOUT}" "${FRONTEND_LOG}"; then
    ok "Frontend ready: http://localhost:${FRONTEND_PORT}"
    return 0
  fi
  return 1
}

# Stop one service: the pid we recorded, its children, and recognisable listeners on the port.
stop_service() {
  local label="$1" port="$2" pid_file="$3" matcher="$4" pid cmd recorded=""
  [[ -f "${pid_file}" ]] && recorded="$(cat "${pid_file}" 2>/dev/null || true)"

  local pids="" any=0
  if pid_alive "${recorded}"; then pids="${recorded} $(pgrep -P "${recorded}" 2>/dev/null | tr '\n' ' ')"; fi
  for pid in $(listener_pids "${port}"); do
    if ${matcher} "${pid}"; then
      pids="${pids} ${pid}"
    else
      cmd="$(proc_cmd "${pid}")"
      warn "Leaving pid ${pid} on port ${port} alone: it is not Bublex's ${label} (${cmd:0:60})"
    fi
  done

  for pid in ${pids}; do
    if pid_alive "${pid}"; then any=1; kill "${pid}" 2>/dev/null || true; fi
  done
  local waited=0 alive
  while [[ ${waited} -lt 16 ]]; do
    alive=0
    for pid in ${pids}; do pid_alive "${pid}" && alive=1; done
    [[ ${alive} -eq 0 ]] && break
    sleep 0.5; waited=$((waited + 1))
  done
  for pid in ${pids}; do pid_alive "${pid}" && kill -9 "${pid}" 2>/dev/null; done
  rm -f "${pid_file}"

  if [[ ${any} -eq 1 ]]; then ok "${label} stopped"; else info "${label} was not running"; fi
}

stop_backend()  { stop_service "Backend"  "${BACKEND_PORT}"  "${BACKEND_PID_FILE}"  is_backend_pid; }
stop_frontend() {
  # Single-port mode has no frontend process; only a dev or preview server left from another mode is stopped.
  if [[ ${SINGLE_PORT} -eq 1 && -z "$(listener_pids "${FRONTEND_PORT}")" && ! -f "${FRONTEND_PID_FILE}" ]]; then return 0; fi
  stop_service "Frontend" "${FRONTEND_PORT}" "${FRONTEND_PID_FILE}" is_frontend_pid
}

# -------------------------------------------------------------------------- status

# Collect everything in one place; `--json` is what the macOS menu app reads.
status_report() {
  local format="$1" py backend_pid frontend_pid
  py="${VENV_PY}"; [[ -x "${py}" ]] || py="$(command -v python3 || true)"
  if [[ -z "${py}" ]]; then
    err "No Python available to build the status report."
    return 2
  fi
  backend_pid="$(listener_pids "${BACKEND_PORT}" | head -n 1)"
  frontend_pid="$(listener_pids "${UI_PORT}" | head -n 1)"

  FORMAT="${format}" ROOT_DIR="${ROOT_DIR}" LOG_DIR="${LOG_DIR}" VENV_DIR="${VENV_DIR}" PYTHON_WANT="${PYTHON_VERSION}" \
  BACKEND_PORT="${BACKEND_PORT}" FRONTEND_PORT="${UI_PORT}" BACKEND_PID="${backend_pid}" FRONTEND_PID="${frontend_pid}" SINGLE_PORT="${SINGLE_PORT}" LOCAL_TOKEN_FILE="${LOCAL_TOKEN_FILE}" \
  LEGACY_VENV="$([[ -d "${BACKEND_DIR}/.venv" ]] && echo 1 || echo 0)" NO_COLOR="${NO_COLOR:-}" IS_TTY="$([[ -t 1 ]] && echo 1 || echo 0)" \
  "${py}" - <<'PYEOF'
import json, os, subprocess, sys, urllib.request

E = os.environ
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # local addresses: no proxies


def local_token():
    """The helper token for this computer (login required); None when there is none."""
    try:
        with open(E.get("LOCAL_TOKEN_FILE", ""), encoding="utf-8") as f:
            return f.read().strip() or None
    except OSError:
        return None


def fetch(url, timeout=2.0):
    try:
        request = urllib.request.Request(url)
        token = local_token()
        if token and url.startswith("http://127.0.0.1:%s/" % E["BACKEND_PORT"]):   # only to our own backend
            request.add_header("Authorization", "Bearer " + token)
        with opener.open(request, timeout=timeout) as r:
            return r.status, r.read()
    except Exception as exc:  # noqa: BLE001
        return None, str(exc).encode()


def fetch_json(url, timeout=2.0):
    status, body = fetch(url, timeout)
    try:
        return status, json.loads(body)
    except Exception:  # noqa: BLE001
        return status, None


bp, fp = int(E["BACKEND_PORT"]), int(E["FRONTEND_PORT"])
backend_url, frontend_url = f"http://localhost:{bp}", f"http://localhost:{fp}"

backend_ok = fetch(f"http://127.0.0.1:{bp}/health")[0] == 200
single_port = E.get("SINGLE_PORT") == "1"  # the backend serves the web UI: same port, and "/" must be the page
front_status, front_body = fetch(f"http://127.0.0.1:{fp}/")
frontend_ok = front_status == 200 and (not single_port or b"<!doctype html" in front_body[:512].lower())

mcp = {"available": False, "url": f"{backend_url}/mcp", "tools": None, "token_required": None, "token": None}
settings = None
if backend_ok:
    status, data = fetch_json(f"http://127.0.0.1:{bp}/api/mcp/status")
    if data and data.get("running"):
        mcp.update(available=True, url=data.get("endpoint") or mcp["url"], tools=len(data.get("tools", [])))
    else:  # older backend without the status endpoint: the endpoint itself still answers
        status, data = fetch_json(f"http://127.0.0.1:{bp}/mcp")
        if data and "tools" in data:
            mcp.update(available=True, tools=len(data["tools"]))
    # BL-001: /mcp needs a bearer token. The status endpoints above are open; the token itself comes from
    # /api/mcp-settings (no Origin header, so the browser-only checks do not apply). It goes into the --json
    # report only (the menu bar app builds the `claude mcp add` command from it) and is never printed in text mode.
    _, mcp_settings = fetch_json(f"http://127.0.0.1:{bp}/api/mcp-settings")
    if mcp_settings and mcp_settings.get("token"):
        mcp.update(token=mcp_settings["token"], token_required=bool(mcp_settings.get("token_required")))
    _, settings = fetch_json(f"http://127.0.0.1:{bp}/api/ai-settings")

ollama_url = (settings or {}).get("ollama_base_url") or E.get("OLLAMA_URL") or "http://localhost:11434"
ollama = {"connected": False, "url": ollama_url.rstrip("/"), "models": 0,
          "chat_model": (settings or {}).get("chat_model"), "embedding_model": (settings or {}).get("embedding_model"), "error": None}
status, data = fetch_json(ollama["url"] + "/api/tags", timeout=3.0)
if data is not None and status == 200:
    ollama.update(connected=True, models=len(data.get("models", [])))
else:
    ollama["error"] = "not reachable"

venv_py = os.path.join(E["VENV_DIR"], "bin", "python")
python = {"venv": E["VENV_DIR"], "version": None, "ok": False, "expected": E["PYTHON_WANT"], "legacy_venv": E["LEGACY_VENV"] == "1"}
if os.path.exists(venv_py):
    try:
        python["version"] = subprocess.check_output([venv_py, "-c", "import sys;print('%d.%d.%d'%sys.version_info[:3])"], text=True, timeout=5).strip()
        python["ok"] = python["version"].startswith(E["PYTHON_WANT"] + ".")
    except Exception:  # noqa: BLE001
        pass


def pid_or_none(value):
    return int(value) if value.strip().isdigit() else None


running = sum([backend_ok, frontend_ok])
report = {
    "overall": "running" if running == 2 else "partial" if running == 1 else "stopped",
    "backend": {"running": backend_ok, "pid": pid_or_none(E["BACKEND_PID"]), "port": bp, "url": backend_url, "docs_url": f"{backend_url}/docs"},
    "frontend": {"running": frontend_ok, "pid": pid_or_none(E["FRONTEND_PID"]), "port": fp, "url": frontend_url, "served_by_backend": single_port},
    "mcp": mcp,
    "ollama": ollama,
    "python": python,
    "project": E["ROOT_DIR"],
    "logs_dir": E["LOG_DIR"],
}

if E["FORMAT"] == "json":
    print(json.dumps(report))
    sys.exit(0)

color = E["IS_TTY"] == "1" and not E.get("NO_COLOR")
G, R, Y, D, B, O = ("\033[32m", "\033[31m", "\033[33m", "\033[2m", "\033[1m", "\033[0m") if color else ("",) * 6


def line(up, name, state, url, extra=""):
    dot = f"{G}●{O}" if up else f"{R}●{O}"
    print(f"  {dot} {B}{name:<9}{O} {state:<22} {url}{(' ' + D + extra + O) if extra else ''}")


print(f"{B}Bublex{O}  {D}{E['ROOT_DIR']}{O}")
line(backend_ok, "Backend", "running" + (f"  pid {report['backend']['pid']}" if report['backend']['pid'] else "") if backend_ok else "stopped", backend_url, "API docs: /docs" if backend_ok else "")
if single_port:
    line(frontend_ok, "Frontend", "served by the backend" if frontend_ok else "not served", frontend_url, "single-port mode")
else:
    line(frontend_ok, "Frontend", "running" + (f"  pid {report['frontend']['pid']}" if report['frontend']['pid'] else "") if frontend_ok else "stopped", frontend_url)
line(mcp["available"], "MCP", f"{mcp['tools']} tools" if mcp["available"] else "unavailable (backend stopped)", mcp["url"],
     "token required, see Settings > MCP" if mcp["token_required"] else "")
if ollama["connected"]:
    line(True, "Ollama", f"connected, {ollama['models']} models", ollama["url"], f"chat: {ollama['chat_model']}" if ollama["chat_model"] else "")
else:
    line(False, "Ollama", "not reachable", ollama["url"], "start it with: ollama serve")
py_state = f"Python {python['version']}" if python["version"] else "missing, run: ./scripts/bublex.sh setup"
print(f"  {G if python['ok'] else Y}●{O} {B}{'Python':<9}{O} {py_state:<22} {python['venv']}")
if python["legacy_venv"]:
    print(f"  {Y}!{O} backend/.venv is ignored (single environment: backend/venv). You can delete it.")
sys.exit(0 if running == 2 else 1)
PYEOF
}

# --------------------------------------------------------------------------- update

# Reads JSON on stdin. Modes: plan (readable plan) and events (stream of apply events).
# `plan` exit codes: 0 can update, 2 blocked, 10 already up to date, 11 Homebrew install.
render_update() {
  "${VENV_PY}" -c '
import json, sys
mode = sys.argv[1]

def mb(n):
    return "%.1f GB" % (n / 1e9) if n >= 1e9 else "%d MB" % (n // 1000000)

if mode == "plan":
    try:
        plan = json.load(sys.stdin)
    except Exception:
        print("Could not read the update plan.", file=sys.stderr)
        sys.exit(2)
    cur, tgt, bk = plan.get("current") or {}, plan.get("target") or {}, plan.get("backup") or {}
    method = plan.get("install_method")
    print("Bublex update")
    print("  Install type : %s" % method)
    print("  Current      : v%s  %s  (%s)" % (cur.get("version", "?"), (cur.get("commit") or "?")[:7], cur.get("branch", "?")))
    if method == "homebrew":
        print("  This is a Homebrew install. Update it with:\n\n    %s" % (plan.get("upgrade_command") or "brew upgrade bublex"))
        sys.exit(11)
    behind = tgt.get("behind_count") or 0
    print("  Target       : %s  (%d commit%s behind)" % ((tgt.get("commit") or "?")[:7], behind, "" if behind == 1 else "s"))
    deps = plan.get("dependency_files_changed") or []
    print("  Dependencies : %s" % (", ".join(deps) + " would change, setup runs" if deps else "no change"))
    if bk:
        print("")
        print("Backup (made BEFORE anything changes, SQLite and Milvus):")
        print("  Folder : %s" % bk.get("directory"))
        for f in bk.get("will_write") or []:
            print("    - %s" % f)
        extra = ", encrypted" if bk.get("encrypted") else ""
        if bk.get("free_bytes") is not None:
            print("  Free disk space: %s%s" % (mb(bk["free_bytes"]), extra))
    steps = plan.get("steps") or []
    if steps:
        print("")
        print("Steps:")
        for i, st in enumerate(steps, 1):
            print("  %d. %s" % (i, st))
    blockers = [b for b in (plan.get("blockers") or []) if not b.startswith("Already up to date")]  # nothing to pull is not a block
    if blockers or (not plan.get("can_apply", False) and behind > 0):
        print("")
        print("Blocked, nothing was changed:")
        for b in blockers or ["the update cannot run"]:
            print("  ✗ %s" % b)
        sys.exit(2)
    if behind == 0:
        print("")
        print("Already up to date.")
        sys.exit(10)
    sys.exit(0)

result = None
for raw in sys.stdin:
    raw = raw.strip()
    if not raw:
        continue
    try:
        ev = json.loads(raw)
    except Exception:
        print("  " + raw)
        continue
    if ev.get("event") == "step":
        state, name, detail = ev.get("state"), ev.get("name"), ev.get("detail") or ""
        mark = {"done": "✓", "failed": "✗", "running": "…"}.get(state)
        if mark:
            print("%s %s%s" % (mark, name, (" - " + detail) if detail else ""))
            sys.stdout.flush()
    elif ev.get("event") == "result":
        result = ev
if result is None:
    sys.exit(0)
bk = result.get("backup") or {}
before, after = result.get("before") or {}, result.get("after") or {}
print("")
if result.get("state") in ("done", "restarting"):
    print("Update finished.")
else:
    print("Update FAILED: %s" % (result.get("error") or result.get("state")))
if before:
    print("  Before : %s  notes %s, activities %s" % ((before.get("commit") or "?")[:7], before.get("notes"), before.get("activities")))
if after:
    print("  After  : %s  notes %s, activities %s" % ((after.get("commit") or "?")[:7], after.get("notes"), after.get("activities")))
if bk.get("directory"):
    print("  Backup : %s" % bk["directory"])
    for f in bk.get("files") or []:
        print("    - %s (%s)" % (f.get("path"), mb(f.get("size") or 0)))
if result.get("state") not in ("done", "restarting"):
    print("  Restore: backend/venv/bin/python backend/scripts/restore_database.py  or Settings > Backup & Scheduler > Restore")
' "$1"
}

cmd_update() {
  local check=0 yes=0 norestart=0 arg
  for arg in "$@"; do
    case "${arg}" in
      --check) check=1 ;;
      --yes|-y) yes=1 ;;
      --no-restart) norestart=1 ;;
      *) err "Unknown option '${arg}'. Use: update [--check] [--yes] [--no-restart]"; return 1 ;;
    esac
  done
  if [[ ! -x "${VENV_PY}" ]]; then
    err "backend/venv is missing. Run first: ./scripts/bublex.sh setup"
    return 1
  fi

  local plan rc
  plan="$(cd "${BACKEND_DIR}" && "${VENV_PY}" -m app.services.update_apply plan --json)" || {
    err "Could not build the update plan."; return 2; }
  printf '%s' "${plan}" | render_update plan
  rc=$?
  case ${rc} in
    0)  ;;
    10|11) return 0 ;;
    *)  return 2 ;;
  esac
  [[ ${check} -eq 1 ]] && return 0

  echo
  if [[ ${yes} -eq 0 ]]; then
    local answer=""
    printf 'Continue? [y/N] '
    read -r answer || answer=""
    case "${answer}" in
      y|Y|yes|YES) ;;
      *) info "Aborted. Nothing was changed."; return 0 ;;
    esac
  fi

  # The core restarts the backend itself from a detached helper; this script never restarts services here.
  local apply_args=(apply --yes --json)
  [[ ${norestart} -eq 1 ]] && apply_args+=(--no-restart)
  (cd "${BACKEND_DIR}" && "${VENV_PY}" -m app.services.update_apply "${apply_args[@]}") | render_update events
  rc=${PIPESTATUS[0]}
  case ${rc} in
    0) ;;
    2) err "Blocked by the preflight check. Nothing was changed." ;;
    *) err "The update failed. Your data is in the backup shown above." ;;
  esac
  if [[ ${rc} -eq 0 && ${norestart} -eq 1 ]]; then
    info "Restart skipped (--no-restart). Run: ./scripts/bublex.sh restart"
  fi
  return "${rc}"
}

# doctor: ask the running backend (same answer as Settings, Admin); when it is not running, run the same checks in-process.
cmd_doctor_backend() {
  local json=0; [[ "${1:-}" == "--json" ]] && json=1
  local url="http://127.0.0.1:${BACKEND_PORT}/api/admin/doctor"
  if backend_healthy; then
    if [[ ${json} -eq 1 ]]; then
      api_curl -fsS --max-time 60 "${url}"; local rc=$?; echo; return ${rc}
    fi
    api_curl -fsS --max-time 60 "${url}" | "${VENV_PY}" -c 'import json,sys; sys.path.insert(0, sys.argv[1]); from app.services.doctor import format_text; r=json.load(sys.stdin); print(format_text(r)); sys.exit(1 if r["overall"]=="error" else 0)' "${BACKEND_DIR}"
    return $?
  fi
  [[ -x "${VENV_PY}" ]] || { err "No Python environment yet. Run: ./scripts/bublex.sh setup"; return 1; }
  info "The backend is not running; checking the data folder directly (read-only)."
  (
    cd "${BACKEND_DIR}" || exit 1
    if [[ ${json} -eq 1 ]]; then
      "${VENV_PY}" -c 'import json; from app.database import SessionLocal; from app.services.doctor import run_doctor; db=SessionLocal(); print(json.dumps(run_doctor(db), indent=2))'
    else
      "${VENV_PY}" -m app.services.doctor
    fi
  )
}

# ---------------------------------------------------------------------------- doctor

# Models Bublex uses by default (same defaults as backend/app/config.py).
DOCTOR_MODELS="${OLLAMA_MODEL:-llama3.2} ${OLLAMA_EMBEDDING_MODEL:-mxbai-embed-large}"

# One port: free, used by Bublex itself, or used by another program (an error). Returns 1 only for the last case.
doctor_port() {
  local label="$1" port="$2" matcher="$3" pid
  pid="$(listener_pids "${port}" | head -n 1)"
  if [[ -z "${pid}" ]]; then
    ok "${label} port ${port} is free"
  elif ${matcher} "${pid}"; then
    ok "${label} port ${port} is used by Bublex (already running)"
  else
    err "${label} port ${port} is used by another program (pid ${pid}: $(proc_cmd "${pid}" | cut -c1-60)). Stop it, or set $( [[ "${label}" == "Backend" ]] && echo BACKEND_PORT || echo FRONTEND_PORT )=<other port>."
    return 1
  fi
}

# Ollama present and models pulled? Missing pieces are warnings: Bublex starts, only the AI features wait.
doctor_ollama() {
  local url="${OLLAMA_URL:-http://localhost:11434}" tags model missing=""
  tags="$(curl -fsS --noproxy '*' --max-time 3 "${url%/}/api/tags" 2>/dev/null)"
  if [[ -z "${tags}" ]]; then
    if command -v ollama >/dev/null 2>&1; then
      warn "Ollama is installed but does not answer at ${url}. Open the Ollama app (or run: ollama serve)."
    else
      warn "Ollama not found. Install it: brew install ollama (then open the Ollama app once). Without it Bublex starts, but AI features wait."
    fi
    return 0
  fi
  ok "Ollama answers at ${url}"
  for model in ${DOCTOR_MODELS}; do
    case "${tags}" in
      *"\"${model}:"*|*"\"${model}\""*) ok "Model ${model} is available" ;;
      *) missing="${missing} ${model}"; warn "Model ${model} is missing. Run: ollama pull ${model}" ;;
    esac
  done
  return 0
}

# bublex doctor: a first-start check that changes nothing.
cmd_doctor_local() {
  local bad=0
  info "${C_BOLD}Bublex doctor${C_OFF}"
  if [[ ${BREW_INSTALL} -eq 1 ]]; then
    ok "Installed with Homebrew (code and Python environment come with the package)"
  elif [[ -x "${VENV_PY}" ]]; then
    ok "Python environment found (${VENV_PY})"
  else
    err "No Python environment yet. Run: ./scripts/bublex.sh setup"; bad=1
  fi
  if [[ ${BREW_INSTALL} -eq 0 ]]; then
    command -v node >/dev/null 2>&1 && ok "Node.js found ($(node --version 2>/dev/null))" \
      || { err "Node.js not found. Install it: brew install node"; bad=1; }
  fi
  doctor_port "Backend" "${BACKEND_PORT}" is_backend_pid || bad=1
  if [[ ${SINGLE_PORT} -eq 0 ]]; then doctor_port "Frontend" "${FRONTEND_PORT}" is_frontend_pid || bad=1; fi
  doctor_ollama
  info "Data folder: $(data_folder)"
  if [[ ${bad} -eq 0 ]]; then
    ok "Ready. Start it with: $( [[ ${BREW_INSTALL} -eq 1 ]] && echo "bublex start" || echo "./scripts/bublex.sh start" )"
  else
    err "Fix the points marked above, then run doctor again."
  fi
  return ${bad}
}

# After a start: a short hint when Ollama or a model is missing (silent when all is fine).
start_hint() {
  local out; out="$(doctor_ollama 2>&1 | grep -v '^.\{0,12\}✓' || true)"
  [[ -n "${out}" ]] && printf '%s\n' "${out}" >&2
  return 0
}

# doctor: local first-start checks (changes nothing), then the backend checks (API when running, in-process otherwise).
# --json prints only the backend report, for scripts.
cmd_doctor() {
  if [[ "${1:-}" == "--json" ]]; then cmd_doctor_backend "$@"; return $?; fi
  local rc=0
  cmd_doctor_local || rc=1
  if [[ ! -x "${VENV_PY}" && ${BREW_INSTALL} -eq 0 ]]; then return "${rc}"; fi
  echo
  cmd_doctor_backend "$@" || rc=1
  return "${rc}"
}

# ---------------------------------------------------------------------------- main

usage() {
  cat <<'EOF'
Usage: ./scripts/bublex.sh <command> [service]

Commands:
  setup                       Create backend/venv (Python 3.11) and install dependencies
  start   [all|backend|frontend]
  stop    [all|backend|frontend]
  restart [all|backend|frontend]
  status  [--json]            URLs and health of backend, frontend, MCP and Ollama
  logs    [backend|frontend] [-f]
  open                        Open the web UI in the browser
  doctor  [--json]            Health check: Python/Node, ports, Ollama and models, then the backend checks (exit 1 when a check fails)
  reset-password [--yes]      Forgot the password or lost the phone: remove the password and the second factor, end every session, print a new setup code
  move    <new folder> [--yes]
                              Move the whole program folder (and the data inside it) to another place and start it there.
                              Only the data or the backups: Settings, Admin, Data storage
  update  [--check] [--yes] [--no-restart]
                              Back up SQLite and Milvus, pull the new version, restart.
                              --check only shows the plan (exit 2 when blocked)
                              --yes   skip the "Continue?" question

Environment overrides:
  BACKEND_PORT=8001 FRONTEND_PORT=5174 ./scripts/bublex.sh start
  BUBLEX_RELOAD=0           run the backend without auto-reload
  BUBLEX_FRONTEND_MODE=backend   single-port mode: the backend serves the built web UI on BACKEND_PORT
EOF
}

# wants <selected> <service>: does the selection ("all" or one name) include the service?
wants() { [[ "$1" == "all" || "$1" == "$2" ]]; }

service_arg() {
  case "${1:-all}" in
    all|backend|frontend) echo "${1:-all}" ;;
    *) err "Unknown service '${1}'. Use: all, backend or frontend."; return 1 ;;
  esac
}

main() {
  local cmd="${1:-}"
  [[ $# -gt 0 ]] && shift
  ensure_dirs

  case "${cmd}" in
    setup)
      acquire_lock
      ensure_venv && ensure_python_deps && ensure_frontend_deps || exit 1
      if [[ ${BREW_INSTALL} -eq 1 ]]; then
        ok "Homebrew install verified (Python environment, backend dependencies, frontend). Nothing was installed."
        info "Ollama models are not downloaded for you, e.g.: ollama pull llama3.2 && ollama pull mxbai-embed-large"
      else
        ok "Setup complete."
      fi
      ;;
    start)
      local svc rc=0; svc="$(service_arg "${1:-all}")" || exit 1
      acquire_lock
      if wants "${svc}" backend;  then start_backend  || rc=1; fi
      if wants "${svc}" frontend; then start_frontend || rc=1; fi
      [[ ${rc} -eq 0 ]] && wants "${svc}" backend && start_hint
      exit ${rc}
      ;;
    stop)
      local svc; svc="$(service_arg "${1:-all}")" || exit 1
      acquire_lock
      if wants "${svc}" frontend; then stop_frontend; fi
      if wants "${svc}" backend;  then stop_backend;  fi
      exit 0
      ;;
    restart)
      local svc rc=0; svc="$(service_arg "${1:-all}")" || exit 1
      acquire_lock
      if wants "${svc}" frontend; then stop_frontend; fi
      if wants "${svc}" backend;  then stop_backend;  fi
      sleep 1
      if wants "${svc}" backend;  then start_backend  || rc=1; fi
      if wants "${svc}" frontend; then start_frontend || rc=1; fi
      exit ${rc}
      ;;
    status)
      if [[ "${1:-}" == "--json" ]]; then status_report json; else
        status_report text
        echo "Data folder: $(data_folder)"
      fi
      ;;
    logs)
      local which="${1:-backend}" follow=""
      [[ "${2:-}" == "-f" || "${1:-}" == "-f" ]] && follow="-f"
      [[ "${which}" == "-f" ]] && which="backend"
      case "${which}" in
        backend)  tail -n 100 ${follow} "${BACKEND_LOG}" ;;
        frontend) tail -n 100 ${follow} "${FRONTEND_LOG}" ;;
        *) err "Unknown log '${which}'. Use backend or frontend."; exit 1 ;;
      esac
      ;;
    doctor)
      cmd_doctor
      exit $?
      ;;
    open)
      open "http://localhost:${UI_PORT}"
      ;;
    move)
      exec "${ROOT_DIR}/scripts/move-app.sh" "$@"
      ;;
    reset-password)
      [[ -x "${VENV_PY}" ]] || { err "No Python environment yet. Run: ./scripts/bublex.sh setup"; exit 1; }
      ( cd "${BACKEND_DIR}" && "${VENV_PY}" -m app.auth_cli reset-password "$@" )
      exit $?
      ;;
    doctor)
      cmd_doctor "$@"
      exit $?
      ;;
    update)
      cmd_update "$@"
      exit $?
      ;;
    ""|-h|--help|help)
      usage
      ;;
    *)
      err "Unknown command '${cmd}'."
      usage
      exit 1
      ;;
  esac
}

main "$@"
