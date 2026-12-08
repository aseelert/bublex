#!/usr/bin/env bash
#
# bublex - command installed by the Homebrew formula (bin/bublex).
#
#   bublex start|stop|restart|status|logs|open|setup|doctor   same as scripts/bublex.sh
#                                                        (setup only verifies: the formula installed everything)
#   bublex foreground                                  start, stay in the foreground, stop on SIGTERM
#                                                        (what `brew services start bublex` runs)
#   bublex backup-before-upgrade                       back up SQLite AND Milvus, print where
#   bublex upgrade                                     backup-before-upgrade, then brew upgrade bublex
#   bublex data-dir                                    print where your data lives
#
# Your data lives OUTSIDE the Homebrew prefix, so brew upgrade / brew uninstall never touch it:
#   $BUBLEX_DATA_DIR  (default: ~/Library/Application Support/Bublex on macOS,
#                        ~/.local/share/bublex on Linux; an existing Synaptik folder is used or moved,
#                        and the old SYNAPTIK_DATA_DIR still works)
#     structured/notes.db        SQLite database
#     unstructured/milvus_data   Milvus Lite vector index
#     backups/                   backups (pre-upgrade backups in backups/pre-update/)
#     run/                       pid files and the backend/frontend/setup logs
#     logs/                      application logs (app.log, uvicorn.log)
#
# The formula sets BUBLEX_APP_DIR (the installed code) and APP_GIT_COMMIT / APP_GIT_BRANCH.
set -u
set -o pipefail

# Bublex was called Synaptik: old SYNAPTIK_* variables still work (copied to BUBLEX_* unless that is set).
for _legacy in $(compgen -e | grep '^SYNAPTIK_' || true); do
  _new="BUBLEX_${_legacy#SYNAPTIK_}"
  if [[ -z "${!_new+x}" ]]; then export "${_new}=${!_legacy}"; fi
done
unset _legacy _new

APP_DIR="${BUBLEX_APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
if [[ -z "${BUBLEX_DATA_DIR:-}" ]]; then
  if [[ "$(uname -s)" == "Darwin" ]]; then
    BUBLEX_DATA_DIR="${HOME}/Library/Application Support/Bublex"
    LEGACY_DATA_DIR="${HOME}/Library/Application Support/Synaptik"
  else
    BUBLEX_DATA_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/bublex"
    LEGACY_DATA_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/synaptik"
  fi
  # An existing Synaptik data folder is moved once (rename, then a symlink at the old path; never copy and delete)
  # unless BUBLEX_MIGRATE_DIRS=0; then it simply stays in use.
  if [[ ! -e "${BUBLEX_DATA_DIR}" && -d "${LEGACY_DATA_DIR}" && ! -L "${LEGACY_DATA_DIR}" ]]; then
    if [[ "${BUBLEX_MIGRATE_DIRS:-1}" == "1" ]] && mv "${LEGACY_DATA_DIR}" "${BUBLEX_DATA_DIR}" 2>/dev/null; then
      ln -s "${BUBLEX_DATA_DIR}" "${LEGACY_DATA_DIR}" 2>/dev/null || true
    else
      BUBLEX_DATA_DIR="${LEGACY_DATA_DIR}"
    fi
  fi
fi

export BUBLEX_INSTALL=homebrew
export BUBLEX_DATA_DIR
export DATABASE_URL="${DATABASE_URL:-sqlite:///${BUBLEX_DATA_DIR}/structured/notes.db}"
export MILVUS_DATA_PATH="${MILVUS_DATA_PATH:-${BUBLEX_DATA_DIR}/unstructured/milvus_data}"
export BACKUP_DIR="${BACKUP_DIR:-${BUBLEX_DATA_DIR}/backups}"
export BUBLEX_RUN_DIR="${BUBLEX_RUN_DIR:-${BUBLEX_DATA_DIR}/run}"
export BUBLEX_LOG_DIR="${BUBLEX_LOG_DIR:-${BUBLEX_DATA_DIR}/logs}"
export BUBLEX_RELOAD="${BUBLEX_RELOAD:-0}"   # installed code does not change: no auto-reload watcher

# Print the SQLite file path from DATABASE_URL (sqlite:///path).
db_file() { printf '%s' "${DATABASE_URL#sqlite:///}"; }

ensure_dirs() {
  mkdir -p "${BUBLEX_DATA_DIR}/structured" "${BUBLEX_DATA_DIR}/unstructured" \
           "${BACKUP_DIR}" "${BUBLEX_RUN_DIR}" "${BUBLEX_LOG_DIR}"
}

backend_running() { curl -fs -m 2 --noproxy '*' "http://127.0.0.1:${BACKEND_PORT:-8000}/api/admin/version" >/dev/null 2>&1; }

backup_before_upgrade() {
  local stamp dest db ok
  # A live copy of the Milvus Lite file can be torn: no consistent vector backup, so no upgrade. Check this
  # first, so a refused backup does not leave a half-filled folder behind.
  if [[ -d "${MILVUS_DATA_PATH}" ]] && backend_running; then
    echo "The backend is running, so the vector index cannot be copied consistently. Run 'bublex stop' and try again. Not upgrading." >&2
    return 1
  fi
  stamp="$(date +%Y-%m-%d_%H%M%S)"
  dest="${BACKUP_DIR}/pre-update/${stamp}_brew-${APP_GIT_COMMIT:-unknown}"
  db="$(db_file)"
  echo "Backup folder: ${dest}"
  mkdir -p "${dest}" || { echo "Cannot create ${dest}. Not upgrading." >&2; return 1; }

  if [[ -f "${db}" ]]; then
    command -v sqlite3 >/dev/null || { echo "sqlite3 not found. Not upgrading." >&2; return 1; }
    sqlite3 "${db}" ".backup '${dest//\'/\'\'}/notes.db'" || { echo "SQLite backup failed. Not upgrading." >&2; return 1; }
    ok="$(sqlite3 "${dest}/notes.db" 'PRAGMA integrity_check;' | head -1)"
    [[ "${ok}" == "ok" ]] || { echo "SQLite backup failed integrity_check (${ok}). Not upgrading." >&2; return 1; }
    echo "  SQLite : ${dest}/notes.db (integrity ok)"
  else
    echo "  SQLite : no database yet at ${db}, nothing to back up"
  fi

  if [[ -d "${MILVUS_DATA_PATH}" ]]; then
    cp -R "${MILVUS_DATA_PATH}" "${dest}/milvus_data" || { echo "Milvus backup failed. Not upgrading." >&2; return 1; }
    echo "  Milvus : ${dest}/milvus_data"
  else
    echo "  Milvus : no vector index yet at ${MILVUS_DATA_PATH}, nothing to back up"
  fi
  echo "Restore: stop Bublex, copy these files back to ${BUBLEX_DATA_DIR}, start again."
}

case "${1:-help}" in
  backup-before-upgrade) ensure_dirs; backup_before_upgrade ;;
  upgrade)
    ensure_dirs
    backup_before_upgrade || exit 1
    brew upgrade bublex && echo "Upgraded. Run 'bublex restart' to use the new version (migrations run at start)."
    ;;
  data-dir) echo "${BUBLEX_DATA_DIR}" ;;
  foreground)
    # For `brew services`: launchd wants a process that stays. Start both services, wait, stop on SIGTERM.
    ensure_dirs
    trap '"${APP_DIR}/scripts/bublex.sh" stop; exit 0' TERM INT
    "${APP_DIR}/scripts/bublex.sh" start || { "${APP_DIR}/scripts/bublex.sh" stop; exit 1; }
    misses=0
    while [[ ${misses} -lt 3 ]]; do
      sleep 5 &
      wait $!
      if curl -fs -m 3 --noproxy '*' "http://127.0.0.1:${BACKEND_PORT:-8000}/health" >/dev/null 2>&1; then misses=0; else misses=$((misses + 1)); fi
    done
    echo "The backend stopped answering. Stopping." >&2
    "${APP_DIR}/scripts/bublex.sh" stop
    exit 1
    ;;
  help|-h|--help)
    sed -n '3,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' ;;
  *) ensure_dirs; exec "${APP_DIR}/scripts/bublex.sh" "$@" ;;
esac
