#!/usr/bin/env bash
#
# move-app.sh - move the whole Bublex folder (program, and the data when it is inside) to another place.
#
#   ./scripts/bublex.sh move <new folder> [--yes]
#
# For an install from GitHub (git clone or download). It
#   1. stops Bublex,
#   2. moves the folder; on another drive it copies it, checks the data file by file and leaves the old folder as it is,
#   3. corrects the places that name the old folder: data-location, the backup and attachment folder in the database,
#      the Python environment and linked git worktrees,
#   4. runs setup, starts Bublex from the new folder and compares the number of notes.
#
# A folder that exists already gets the program as a folder inside it. Nothing is ever overwritten.
# To move only the data or the backups, use Settings, Admin, Data storage. A Homebrew install stays where Homebrew puts it;
# its data moves in Settings too.
#
#   BUBLEX_SKIP_START=1   move only, no stop, setup or start (tests)
#
# Written for bash 3.2. Everything is in main(), because the script moves its own file.
set -u
set -o pipefail

main() {
  local TARGET="" YES=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --yes|-y) YES=1 ;;
      -h|--help) sed -n '3,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; return 0 ;;
      -*) echo "Unknown option '$1'. Use: move <new folder> [--yes]" >&2; return 1 ;;
      *) [[ -z "${TARGET}" ]] || { echo "Give one folder. Put a path with spaces in quotes." >&2; return 1; }; TARGET="$1" ;;
    esac
    shift
  done
  die() { printf '\nSTOPPED: %s\n' "$*" >&2; }

  local OLD NEW PARENT
  OLD="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
  if [[ "${BUBLEX_INSTALL:-}" == "homebrew" || ! -w "${OLD}" ]]; then
    die "This program folder is managed by a package. Move your data in Bublex: Settings, Admin, Data storage."; return 1
  fi
  [[ -f "${OLD}/.git" ]] && { die "${OLD} is a linked git worktree. Move the main checkout."; return 1; }
  [[ -n "${TARGET}" ]] || { echo "Usage: ./scripts/bublex.sh move <new folder> [--yes]" >&2; return 1; }
  NEW="${TARGET/#\~/${HOME}}"
  case "${NEW}" in /*) ;; *) NEW="${PWD}/${NEW}" ;; esac
  NEW="${NEW%/}"
  [[ -d "${NEW}" ]] && NEW="$(cd "${NEW}" && pwd -P)/$(basename "${OLD}")"
  [[ -e "${NEW}" ]] && { die "${NEW} already exists. Nothing was changed."; return 1; }
  PARENT="$(dirname "${NEW}")"
  local base="${PARENT}" rest=""
  while [[ ! -d "${base}" ]]; do rest="/$(basename "${base}")${rest}"; base="$(dirname "${base}")"; done
  base="$(cd "${base}" && pwd -P)"
  PARENT="${base%/}${rest}"
  NEW="${PARENT%/}/$(basename "${NEW}")"
  case "${NEW}/" in "${OLD}/"*) die "The new folder is inside the current one (${OLD}). Nothing was changed."; return 1 ;; esac
  [[ -w "${base}" ]] || { die "You may not write to ${base}. Nothing was changed."; return 1; }

  local SAME=0
  [[ "$(device_of "${OLD}")" == "$(device_of "${base}")" ]] && SAME=1
  echo "From : ${OLD}"
  echo "To   : ${NEW}"
  if [[ ${SAME} -eq 1 ]]; then echo "How  : the folder is moved"; else echo "How  : another drive, so it is copied and checked. The old folder stays."; fi
  if [[ ${YES} -eq 0 ]]; then
    local answer=""
    printf 'Stop Bublex and continue? [y/N] '; read -r answer || answer=""
    case "${answer}" in y|Y|yes|YES) ;; *) echo "Aborted. Nothing was changed."; return 0 ;; esac
  fi

  if [[ "${BUBLEX_SKIP_START:-0}" != "1" ]]; then
    "${OLD}/scripts/bublex.sh" stop || { die "Bublex could not be stopped. Nothing was moved."; return 1; }
  fi
  local before; before="$(count_notes "$(data_dir_of "${OLD}")")"

  mkdir -p "${PARENT}" || { die "Cannot create ${PARENT}. Nothing was moved."; return 1; }
  cd / || return 1   # do not stand in the folder that moves
  if [[ ${SAME} -eq 1 ]]; then
    mv "${OLD}" "${NEW}" || { die "The folder could not be moved. It is still ${OLD}."; return 1; }
  else
    mkdir "${NEW}" || { die "Cannot create ${NEW}. Nothing was moved."; return 1; }
    # the Python environment and node_modules are installed again by setup
    if ! tar -C "${OLD}" --exclude ./backend/venv --exclude ./frontend/node_modules -cf - . | tar -C "${NEW}" -xpf -; then
      die "The copy failed. Bublex is still in ${OLD}; delete the unfinished copy ${NEW}."; return 1
    fi
    if [[ -d "${OLD}/database" ]] && ! diff -r "${OLD}/database" "${NEW}/database" >/dev/null; then
      die "The copied data is not identical. Bublex is still in ${OLD}; delete the copy ${NEW}."; return 1
    fi
  fi

  fix_paths "${OLD}" "${NEW}"

  if [[ "${BUBLEX_SKIP_START:-0}" != "1" ]]; then
    if ! "${NEW}/scripts/bublex.sh" setup || ! "${NEW}/scripts/bublex.sh" start; then
      die "Bublex is in ${NEW} now, but it did not start. Your data is safe. Try there: ./scripts/bublex.sh setup"; return 1
    fi
  fi
  local after; after="$(count_notes "$(data_dir_of "${NEW}")")"
  if [[ "${after}" != "${before}" ]]; then
    die "The number of notes differs (before ${before}, now ${after}). Check ${NEW} before you delete anything."; return 1
  fi
  echo
  echo "Done. Bublex is in ${NEW} (notes: ${after})."
  [[ ${SAME} -eq 0 ]] && echo "The old folder ${OLD} was not changed. Delete it once you are happy, and do not start Bublex there."
  echo "If you use Bublex.app, choose the new folder in its Preferences."
}

# Linux first: its "stat -f" means something else and prints text before it fails.
device_of() { stat -c %d "$1" 2>/dev/null || stat -f %d "$1"; }

# The data folder of a checkout: BUBLEX_DATA_DIR, the folder in database/data-location, or database/.
data_dir_of() {
  local dir="${BUBLEX_DATA_DIR:-}"
  [[ -z "${dir}" && -f "$1/database/data-location" ]] && dir="$(head -n 1 "$1/database/data-location" | tr -d '\r')"
  dir="${dir/#\~/${HOME}}"
  printf '%s' "${dir:-$1/database}"
}

count_notes() { sqlite3 "$1/structured/notes.db" 'SELECT count(*) FROM notes' 2>/dev/null || printf 'unknown'; }

fix_paths() {
  local old="$1" new="$2" file db
  export MOVE_OLD="${old}" MOVE_NEW="${new}"
  if [[ -f "${new}/database/data-location" ]]; then
    perl -pi -e 's/^\Q$ENV{MOVE_OLD}\E(?=\/|\s*$)/$ENV{MOVE_NEW}/' "${new}/database/data-location"
  fi
  db="$(data_dir_of "${new}")/structured/notes.db"
  if [[ -f "${db}" ]]; then
    local o="${old//\'/\'\'}" n="${new//\'/\'\'}" column
    for column in backup_directory attachment_folder; do
      sqlite3 "${db}" "UPDATE backup_settings SET ${column} = '${n}' || substr(${column}, length('${o}') + 1)
        WHERE ${column} = '${o}' OR substr(${column}, 1, length('${o}') + 1) = '${o}/';" \
        || echo "WARNING: check the backup and attachment folder in Settings, Backup." >&2
    done
  fi
  if [[ -d "${new}/backend/venv/bin" && ! -L "${new}/backend/venv" ]]; then
    for file in "${new}"/backend/venv/bin/* "${new}/backend/venv/pyvenv.cfg"; do
      [[ -f "${file}" && ! -L "${file}" ]] && grep -Iq . "${file}" && perl -pi -e 's/\Q$ENV{MOVE_OLD}\E(?=\/)/$ENV{MOVE_NEW}/g' "${file}"
    done
  fi
  if [[ -d "${new}/.git/worktrees" ]]; then
    local moved=() line
    for file in "${new}"/.git/worktrees/*/gitdir; do
      [[ -f "${file}" ]] || continue
      line="$(head -n 1 "${file}")"; line="${line%/.git}"
      case "${line}" in "${old}/"*) line="${new}${line#"${old}"}" ;; esac
      [[ -d "${line}" ]] && moved+=("${line}")
    done
    [[ ${#moved[@]} -gt 0 ]] && git -C "${new}" worktree repair "${moved[@]}" >/dev/null 2>&1
  fi
  return 0
}

main "$@"
exit $?
