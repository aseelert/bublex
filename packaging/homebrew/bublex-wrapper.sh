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
#   A folder chosen in Bublex at the first start is remembered in <default folder>/data-location. The database, search
#   index and backups are then there; run/ and logs/ stay in the default folder, so stop and restart always find them.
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
# DATA_DIR is the folder in use. BUBLEX_DATA_DIR is only passed on when you set it yourself: the backend then treats the
# folder as fixed. Otherwise it reads the data-location file, which can change while Bublex runs.
DATA_DIR="${BUBLEX_DATA_DIR:-}"
HOME_DIR="${DATA_DIR}"   # run/ and logs/
if [[ -z "${DATA_DIR}" ]]; then
  if [[ "$(uname -s)" == "Darwin" ]]; then
    DATA_DIR="${HOME}/Library/Application Support/Bublex"
    LEGACY_DIR="${HOME}/Library/Application Support/Synaptik"
  else
    DATA_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/bublex"
    LEGACY_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/synaptik"
  fi
  # An existing Synaptik data folder is moved once (rename, then a symlink at the old path; never copy and delete)
  # unless BUBLEX_MIGRATE_DIRS=0; then it simply stays in use.
  if [[ ! -e "${DATA_DIR}" && -d "${LEGACY_DIR}" && ! -L "${LEGACY_DIR}" ]]; then
    if [[ "${BUBLEX_MIGRATE_DIRS:-1}" == "1" ]] && mv "${LEGACY_DIR}" "${DATA_DIR}" 2>/dev/null; then
      ln -s "${DATA_DIR}" "${LEGACY_DIR}" 2>/dev/null || true
    else
      DATA_DIR="${LEGACY_DIR}"
    fi
  fi
  HOME_DIR="${DATA_DIR}"
  export BUBLEX_DEFAULT_DATA_DIR="${DATA_DIR}"
  export BUBLEX_DATA_LOCATION_FILE="${DATA_DIR}/data-location"
  if [[ -f "${BUBLEX_DATA_LOCATION_FILE}" ]]; then
    _chosen="$(head -n 1 "${BUBLEX_DATA_LOCATION_FILE}" | tr -d '\r')"
    _chosen="${_chosen/#\~/${HOME}}"
    if [[ -n "${_chosen}" && -d "${_chosen}" ]]; then
      DATA_DIR="${_chosen}"
    elif [[ -n "${_chosen}" ]]; then
      DATA_MISSING="${_chosen}"
      echo "WARNING: your data folder ${_chosen} was not found. Connect the drive, or open Bublex to choose a folder." >&2
    fi
    unset _chosen
  fi
fi

export BUBLEX_INSTALL=homebrew
# DATABASE_URL, MILVUS_DATA_PATH and BACKUP_DIR work as before when you set them; the backend derives the same defaults.
DB_FILE="${DATABASE_URL:-sqlite:///${DATA_DIR}/structured/notes.db}"
DB_FILE="${DB_FILE#sqlite:///}"
VECTOR_DIR="${MILVUS_DATA_PATH:-${DATA_DIR}/unstructured/milvus_data}"
BACKUPS="${BACKUP_DIR:-${DATA_DIR}/backups}"
export BUBLEX_RUN_DIR="${BUBLEX_RUN_DIR:-${HOME_DIR}/run}"
export BUBLEX_LOG_DIR="${BUBLEX_LOG_DIR:-${HOME_DIR}/logs}"
export BUBLEX_RELOAD="${BUBLEX_RELOAD:-0}"   # installed code does not change: no auto-reload watcher

ensure_dirs() {
  mkdir -p "${DATA_DIR}/structured" "${DATA_DIR}/unstructured" \
           "${BACKUPS}" "${BUBLEX_RUN_DIR}" "${BUBLEX_LOG_DIR}"
}

backend_running() { curl -fs -m 2 --noproxy '*' "http://127.0.0.1:${BACKEND_PORT:-8000}/api/admin/version" >/dev/null 2>&1; }

backup_before_upgrade() {
  local stamp dest db ok
  if [[ -n "${DATA_MISSING:-}" ]]; then
    echo "The data folder ${DATA_MISSING} was not found, so there is nothing to back up. Connect the drive and try again. Not upgrading." >&2
    return 1
  fi
  # A live copy of the Milvus Lite file can be torn: no consistent vector backup, so no upgrade. Check this
  # first, so a refused backup does not leave a half-filled folder behind.
  if [[ -d "${VECTOR_DIR}" ]] && backend_running; then
    echo "The backend is running, so the vector index cannot be copied consistently. Run 'bublex stop' and try again. Not upgrading." >&2
    return 1
  fi
  stamp="$(date +%Y-%m-%d_%H%M%S)"
  dest="${BACKUPS}/pre-update/${stamp}_brew-${APP_GIT_COMMIT:-unknown}"
  db="${DB_FILE}"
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

  if [[ -d "${VECTOR_DIR}" ]]; then
    cp -R "${VECTOR_DIR}" "${dest}/milvus_data" || { echo "Milvus backup failed. Not upgrading." >&2; return 1; }
    echo "  Milvus : ${dest}/milvus_data"
  else
    echo "  Milvus : no vector index yet at ${VECTOR_DIR}, nothing to back up"
  fi
  echo "Restore: stop Bublex, copy these files back to ${DATA_DIR}, start again."
}

case "${1:-help}" in
  backup-before-upgrade) ensure_dirs; backup_before_upgrade ;;
  upgrade)
    ensure_dirs
    backup_before_upgrade || exit 1
    brew upgrade bublex && echo "Upgraded. Run 'bublex restart' to use the new version (migrations run at start)."
    ;;
  data-dir) echo "${DATA_DIR}" ;;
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
