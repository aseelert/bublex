#!/bin/sh
# Start Bublex in the container.
#
# 1. As root: make /data and /backups belong to PUID:PGID (default 1000:1000), then give up root.
#    Started with `--user`, the container is not root and this part is skipped: the folders must then
#    already be writable for that user.
# 2. Check that the data folder can hold a SQLite database (file locks, write-ahead log). Refuse to start if not.
# 3. Run the server on port 8000. With arguments, run those instead, as the same user:
#      docker exec bublex bublex-entrypoint python -m app.auth_cli status
set -eu

DATA_DIR="${BUBLEX_DATA_DIR:-/data}"
STATE_DIR="${BUBLEX_STATE_DIR:-${DATA_DIR}/config}"
LOG_DIR="${BUBLEX_LOG_DIR:-${DATA_DIR}/logs}"
BACKUPS="${BACKUP_DIR:-/backups}"

say() { printf '%s\n' "bublex: $*" >&2; }

if [ "$(id -u)" = "0" ]; then
  PUID="${PUID:-1000}"
  PGID="${PGID:-1000}"
  case "${PUID}${PGID}" in
    *[!0-9]*|"") say "PUID and PGID must be numbers (got PUID=${PUID} PGID=${PGID})."; exit 64 ;;
  esac
  mkdir -p "${DATA_DIR}" "${STATE_DIR}" "${LOG_DIR}" "${BACKUPS}" 2>/dev/null || true
  if [ "${PUID}" != "0" ]; then
    # The data folder: everything in it must belong to the Bublex user. Only when the owner is wrong
    # (first start on a new volume, or PUID changed), so a large folder is not walked on every start.
    if [ "$(stat -c '%u:%g' "${DATA_DIR}")" != "${PUID}:${PGID}" ]; then
      say "Setting the owner of ${DATA_DIR} to ${PUID}:${PGID} ..."
      chown -R "${PUID}:${PGID}" "${DATA_DIR}" || say "Could not change the owner of ${DATA_DIR}. Set PUID/PGID to its owner instead."
    fi
    for dir in "${STATE_DIR}" "${LOG_DIR}"; do
      [ "$(stat -c '%u:%g' "${dir}")" = "${PUID}:${PGID}" ] || chown -R "${PUID}:${PGID}" "${dir}" 2>/dev/null || true
    done
    # The backup folder may be a network share where the owner cannot be changed: only the folder itself, and quietly.
    [ "$(stat -c '%u' "${BACKUPS}")" = "${PUID}" ] || chown "${PUID}:${PGID}" "${BACKUPS}" 2>/dev/null || true
    export HOME="${STATE_DIR}"
    exec setpriv --reuid "${PUID}" --regid "${PGID}" --clear-groups "$0" "$@"
  fi
  say "PUID=0: running as root. Not recommended."
fi

export HOME="${STATE_DIR}"
umask "${UMASK:-027}"
cd /app/backend

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

mkdir -p "${STATE_DIR}" "${LOG_DIR}" 2>/dev/null || true
python -m app.container check || exit 1
# No access log on the console (the health check alone writes a line every 30 seconds); requests are in /data/logs.
exec python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --no-access-log
