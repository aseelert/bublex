#!/usr/bin/env bash
#
# migrate-to-github.sh - move an existing Bublex checkout to the new GitHub repository.
#
#   ./scripts/migrate-to-github.sh [--force] [--yes] [--dry-run] [--data CHOICE]
#   ./scripts/migrate-to-github.sh --from <old checkout> [--data CHOICE] [--yes]     (run inside a fresh clone)
#
# Bublex moved from its old Git server to a new GitHub repository with a
# fresh history (no shared commits, so `git pull` cannot work). This script switches your existing checkout to
# the new history and leaves your data alone. It
#   1. refuses to run with uncommitted changes to tracked files (unless --force),
#   2. stops Bublex and backs up database/ (SQLite online backup + tar) to ~/Bublex-backups/pre-github-move-<time>/,
#   3. points `origin` at the new repository (the old one stays as remote `old-origin`) and fetches,
#   4. checks out the new `main` WITHOUT touching ignored files (database/, venv, node_modules, .run/ ...),
#   5. runs setup, starts Bublex and compares note and account counts before and after.
#
# It never deletes user data and never runs `git clean`. Running it again on a migrated checkout only updates.
#
# Your data (database, search index, attachments, backups) can stay, be copied or be moved. --data CHOICE, or the
# question the script asks:
#   here            keep it in this checkout's database/ (default when switching a checkout in place)
#   copy            --from: copy it from the old checkout into this one (default with --from; the old one is untouched)
#   move            --from: copy it, check every file, then put the old data aside into the backup folder
#   keep            --from: leave it in the old checkout; this checkout uses it from there (database/data-location)
#   copy-to:PATH    copy it to PATH (an empty folder) and use it from there
#   move-to:PATH    the same, then put the old data aside into the backup folder
# Copies are checked file by file (sha256). An attachment folder inside the data folder moves with it and its setting
# is updated; an attachment folder elsewhere stays where it is.
#
# Environment overrides (mostly for tests):
#   BUBLEX_NEW_REMOTE=...      new repository URL (default https://github.com/aseelert/bublex.git)
#   BUBLEX_CHECKOUT=...        the checkout to migrate (default: the folder this script is in); lets you run a copy
#                              of the script that you downloaded or cloned elsewhere
#   BUBLEX_NEW_BRANCH=main     branch to switch to
#   BUBLEX_BACKUP_ROOT=...     where backups go (default ~/Bublex-backups)
#   BUBLEX_SKIP_START=1        do not stop, set up or start Bublex (git and backup steps only)
#   BUBLEX_BACKEND_PORT / BACKEND_PORT  backend port used for the health check (default 8000)
#
# Written for bash 3.2 (the macOS default). Everything is inside main() and the script ends with `exit`, because
# the checkout replaces this very file while it runs.

set -u
set -o pipefail

main() {
  local FORCE=0 YES=0 DRY=0 FROM="" DATA=""
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --force) FORCE=1 ;;
      --yes|-y) YES=1 ;;
      --dry-run) DRY=1 ;;
      --from) shift; FROM="${1:-}" ;;
      --from=*) FROM="${1#--from=}" ;;
      --data) shift; DATA="${1:-}" ;;
      --data=*) DATA="${1#--data=}" ;;
      -h|--help) sed -n 2,40p "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; return 0 ;;
      *) echo "Unknown option '$1'. Use: --force --yes --dry-run --from <old checkout> --data <choice>" >&2; return 1 ;;
    esac
    shift
  done
  case "${DATA}" in
    ""|here|copy|move|keep|copy-to:?*|move-to:?*) ;;
    *) echo "Unknown --data '${DATA}'. Use: here, copy, move, keep, copy-to:PATH or move-to:PATH" >&2; return 1 ;;
  esac
  if [[ -z "${FROM}" && ( "${DATA}" == "copy" || "${DATA}" == "move" || "${DATA}" == "keep" ) ]]; then
    echo "--data ${DATA} needs --from <old checkout>. To put the data somewhere else use copy-to:PATH or move-to:PATH." >&2
    return 1
  fi

  local NEW_REMOTE="${BUBLEX_NEW_REMOTE:-https://github.com/aseelert/bublex.git}"
  local NEW_BRANCH="${BUBLEX_NEW_BRANCH:-main}"
  local BACKUP_ROOT="${BUBLEX_BACKUP_ROOT:-${HOME}/Bublex-backups}"
  local PORT="${BUBLEX_BACKEND_PORT:-${BACKEND_PORT:-8000}}"
  local SKIP_START="${BUBLEX_SKIP_START:-0}"

  say()  { printf '%s\n' "$*"; }
  step() { printf '\n== %s\n' "$*"; }
  die()  { printf '\nSTOPPED: %s\n' "$*" >&2; }

  local ROOT
  ROOT="$(cd "${BUBLEX_CHECKOUT:-$(dirname "${BASH_SOURCE[0]}")/..}" && pwd)" || { echo "Folder not found: ${BUBLEX_CHECKOUT:-}" >&2; return 1; }
  cd "${ROOT}" || return 1

  # ---- Homebrew install: no checkout to move ---------------------------------------------------------------
  if [[ ! -d "${ROOT}/.git" ]]; then
    step "This folder is not a git checkout"
    if [[ "${BUBLEX_INSTALL:-}" == "homebrew" ]] || { command -v brew >/dev/null 2>&1 && brew list --formula 2>/dev/null | grep -qi bublex; }; then
      say "Looks like a Homebrew install. Your data lives outside the formula, so reinstalling keeps it:"
      say "  brew uninstall bublex            # or the old formula name from the old tap"
      say "  brew untap <old tap>             # see 'brew tap' for the old one"
      say "  brew install aseelert/bublex/bublex   # the new tap (check the README of the new repository)"
      say "  bublex start"
      say "The Bublex.app menu bar app points at a folder or at the 'bublex' command, so it keeps working."
    else
      say "No .git folder in ${ROOT}. Nothing to migrate here; clone the new repository instead:"
      say "  git clone ${NEW_REMOTE}"
    fi
    return 1
  fi

  command -v git >/dev/null 2>&1 || { die "git is not installed."; return 1; }
  command -v sqlite3 >/dev/null 2>&1 || { die "sqlite3 is not installed (needed for the backup)."; return 1; }

  # ---- Data helpers (shared by both modes) -------------------------------------------------------------------
  abspath() { local p="${1/#\~/${HOME}}"; if [[ -d "${p}" ]]; then (cd "${p}" && pwd -P); else printf '%s\n' "${p}"; fi; }
  # Data folder a checkout uses: the path in its database/data-location, else <checkout>/database.
  data_dir_of() {
    local co="$1" loc=""
    if [[ -f "${co}/database/data-location" ]]; then
      loc="$(head -n 1 "${co}/database/data-location" | tr -d '\r')"; loc="${loc/#\~/${HOME}}"
    fi
    if [[ -n "${loc}" && -d "${loc}" ]]; then abspath "${loc}"; else abspath "${co}/database"; fi
  }
  # Top-level entries of a data folder that hold data (not the tracked README/.gitkeep, not the pointer file).
  data_items() {
    local e
    for e in "$1"/* "$1"/.[!.]*; do
      [[ -e "${e}" ]] || continue
      case "${e##*/}" in README.md|.gitkeep|data-location|.DS_Store) continue ;; esac
      printf '%s\n' "${e##*/}"
    done
  }
  # "sha256 size path" for every data file below $1, paths relative to $1.
  data_manifest() {
    local d="$1" item f
    data_items "${d}" | while IFS= read -r item; do (cd "${d}" && find "${item}" -type f); done | LC_ALL=C sort |
      while IFS= read -r f; do
        printf '%s %s %s\n' "$(shasum -a 256 "${d}/${f}" | cut -d' ' -f1)" \
          "$(wc -c < "${d}/${f}" | tr -d ' ')" "${f}"
      done
  }
  # Copy the data of $1 into $2 (no existing entry is overwritten) and check every file; $3 = folder for the manifests.
  copy_data() {
    local src="$1" dst="$2" logdir="$3" item
    mkdir -p "${dst}" || { die "Cannot create ${dst}."; return 1; }
    while IFS= read -r item; do
      if [[ -e "${dst}/${item}" ]]; then die "${dst}/${item} already exists. Nothing was overwritten; move it away first."; return 1; fi
    done <<EOF
$(data_items "${src}")
EOF
    data_manifest "${src}" > "${logdir}/data.manifest.source"
    say "Copying $(wc -l < "${logdir}/data.manifest.source" | tr -d ' ') files from ${src} to ${dst} ..."
    while IFS= read -r item; do
      [[ -z "${item}" ]] && continue
      cp -Rp "${src}/${item}" "${dst}/" || { die "Copying ${item} failed. The source is untouched."; return 1; }
    done <<EOF
$(data_items "${src}")
EOF
    data_manifest "${dst}" > "${logdir}/data.manifest.copy"
    if ! diff -q "${logdir}/data.manifest.source" "${logdir}/data.manifest.copy" >/dev/null; then
      diff "${logdir}/data.manifest.source" "${logdir}/data.manifest.copy" | head -20
      die "The copy differs from the source (listed above). The source is untouched; remove the copy in ${dst} and try again."
      return 1
    fi
    say "Copy checked: every file is identical (sha256 and size)."
  }
  # After a checked copy: put the old data aside into the backup folder (never deleted).
  set_aside() {
    local src="$1" aside="$2" item
    mkdir -p "${aside}" || return 1
    while IFS= read -r item; do
      [[ -z "${item}" ]] && continue
      mv "${src}/${item}" "${aside}/" || { say "WARNING: could not move ${src}/${item} aside; it stays where it is."; }
    done <<EOF
$(data_items "${src}")
EOF
    say "Old data set aside in ${aside} (delete it once you are happy with the new place)."
  }
  # The attachment folder setting: follows the data when it was inside it, otherwise stays.
  fix_attachment_folder() {
    local db="$1" src="$2" dst="$3" row folder real new
    row="$(sqlite3 -separator '|' "${db}" "SELECT coalesce(attachment_storage,''), coalesce(attachment_folder,'') FROM backup_settings WHERE id = 1" 2>/dev/null || true)"
    folder="${row#*|}"
    if [[ -z "${row}" || -z "${folder}" ]]; then
      local where="${row%%|*}"
      say "Attachments: stored in the ${where:-database} at the default place (they move with the data)."
      return 0
    fi
    real="$(abspath "${folder}")"
    case "${real}/" in
      "${src}/"*)
        new="${dst}${real#${src}}"
        sqlite3 "${db}" "UPDATE backup_settings SET attachment_folder = '${new//\'/\'\'}' WHERE id = 1" \
          || { die "Could not update the attachment folder setting."; return 1; }
        say "Attachment folder moved with the data: ${real} -> ${new}"
        ;;
      *)
        say "Attachment folder stays at ${real} (outside the data folder). Bublex keeps using it there;"
        say "  to move it later use Settings -> Backup & Scheduler -> Attachment storage."
        ;;
    esac
  }
  # Point a checkout at a data folder (or back at its own database/ when $2 is empty).
  point_to() {
    local co="$1" dir="$2"
    mkdir -p "${co}/database"
    if [[ -z "${dir}" ]]; then rm -f "${co}/database/data-location"; return 0; fi
    printf '%s\n' "${dir}" > "${co}/database/data-location" || { die "Cannot write ${co}/database/data-location."; return 1; }
    say "This checkout now uses the data in ${dir} (database/data-location)."
  }
  # Ask where the data should live; prints the choice. $1 = from|inplace, $2 = source folder.
  ask_data() {
    local mode="$1" src="$2" answer="" path=""
    say "" >&2
    say "Where should your data live? It is now in ${src}" >&2
    if [[ "${mode}" == "from" ]]; then
      say "  1) Copy it into this checkout (recommended; the old folder stays as it is)" >&2
      say "  2) Move it into this checkout (checked copy; the old data goes into the backup folder)" >&2
      say "  3) Keep it where it is (this checkout uses it from the old folder)" >&2
    else
      say "  1) Keep it in this checkout (recommended)" >&2
    fi
    say "  4) Copy it to another folder" >&2
    say "  5) Move it to another folder" >&2
    printf 'Choice [1]: ' >&2; read -r answer || answer=""
    case "${answer:-1}" in
      1) [[ "${mode}" == "from" ]] && echo copy || echo here ;;
      2) [[ "${mode}" == "from" ]] && echo move || echo "?" ;;
      3) [[ "${mode}" == "from" ]] && echo keep || echo "?" ;;
      4|5)
        printf 'Folder (empty or new), e.g. ~/Bublex-data: ' >&2; read -r path || path=""
        [[ -z "${path}" ]] && { echo "?"; return 0; }
        [[ "${answer}" == "4" ]] && echo "copy-to:${path}" || echo "move-to:${path}" ;;
      *) echo "?" ;;
    esac
  }
  # Apply a copy-to/move-to/copy/move choice: copy, check, fix the attachment setting, point, set aside.
  apply_data_choice() {
    local choice="$1" src="$2" co="$3" logdir="$4" dst
    case "${choice}" in
      here|"") return 0 ;;
      keep) point_to "${co}" "${src}"; return $? ;;
      copy|move) dst="$(abspath "${co}/database")" ;;
      copy-to:*|move-to:*) dst="$(abspath "${choice#*:}")" ;;
    esac
    if [[ "${dst}" == "${src}" ]]; then say "Data is already in ${dst}; nothing to move."; return 0; fi
    case "${dst}/" in "${src}/"*) die "The new folder ${dst} is inside the data folder ${src}. Choose another one."; return 1 ;; esac
    copy_data "${src}" "${dst}" "${logdir}" || return 1
    if [[ -f "${dst}/structured/notes.db" ]]; then fix_attachment_folder "${dst}/structured/notes.db" "${src}" "${dst}" || return 1; fi
    case "${choice}" in
      copy|move) point_to "${co}" "" ;;
      *) point_to "${co}" "${dst}" || return 1 ;;
    esac
    case "${choice}" in move|move-to:*) set_aside "${src}" "${logdir}/moved-data" ;; esac
    return 0
  }

  # ---- Fresh clone + old checkout: bring the data over (--from) ----------------------------------------------
  if [[ -n "${FROM}" ]]; then
    local OLD src stamp backup_dir src_db nb ab
    OLD="$(abspath "${FROM}")"
    step "Bring your data from ${OLD}"
    [[ -d "${OLD}" ]] || { die "Folder not found: ${FROM}"; return 1; }
    [[ "${OLD}" != "$(abspath "${ROOT}")" ]] || { die "--from must be the OLD checkout, not this one (${ROOT})."; return 1; }
    src="$(data_dir_of "${OLD}")"
    src_db="${src}/structured/notes.db"
    [[ -f "${src_db}" ]] || { die "No database in ${src} (expected structured/notes.db). Nothing was changed."; return 1; }
    say "This checkout : ${ROOT}"
    say "Old checkout  : ${OLD}"
    say "Data now in   : ${src}"
    if [[ -f "${ROOT}/database/structured/notes.db" && "$(data_dir_of "${ROOT}")" != "${src}" ]]; then
      die "This checkout already has its own database (${ROOT}/database/structured/notes.db). Nothing was overwritten.
  Move it away first if it is a test database, then run again."
      return 1
    fi
    if [[ -z "${DATA}" ]]; then
      if [[ ${YES} -eq 0 && -t 0 ]]; then DATA="$(ask_data from "${src}")"; else DATA="copy"; fi
    fi
    case "${DATA}" in copy|move|keep|copy-to:?*|move-to:?*) ;; *) die "No valid choice (${DATA}). Nothing was changed."; return 1 ;; esac
    say "Choice        : ${DATA}"
    if [[ ${DRY} -eq 1 ]]; then say "Dry run: stopping here. Nothing was changed."; return 0; fi
    if [[ ${YES} -eq 0 && -t 0 ]]; then
      printf 'Stop Bublex in both folders, back up the database and do this? [y/N] '
      local ok=""; read -r ok || ok=""
      case "${ok}" in y|Y|yes|YES) ;; *) say "Aborted. Nothing was changed."; return 0 ;; esac
    fi

    local old_script=""
    for old_script in "${OLD}/scripts/bublex.sh" "${OLD}/scripts/synaptik.sh"; do
      [[ -x "${old_script}" ]] && break
      old_script=""
    done
    if [[ "${SKIP_START}" != "1" ]]; then
      [[ -n "${old_script}" ]] && { "${old_script}" stop >/dev/null 2>&1 || say "WARNING: could not stop Bublex in the old checkout."; }
      [[ -x "${ROOT}/scripts/bublex.sh" ]] && "${ROOT}/scripts/bublex.sh" stop >/dev/null 2>&1
    fi

    stamp="$(date +%Y%m%d-%H%M%S)"
    backup_dir="${BACKUP_ROOT}/pre-github-move-${stamp}"
    mkdir -p "${backup_dir}" || { die "Cannot create ${backup_dir}."; return 1; }
    sqlite3 "${src_db}" ".backup '${backup_dir}/notes.db'" || { die "SQLite backup failed. Nothing was changed."; return 1; }
    [[ "$(sqlite3 "${backup_dir}/notes.db" 'PRAGMA integrity_check;' 2>&1 | head -1)" == "ok" ]] \
      || { die "Backup integrity check failed. Backup kept in ${backup_dir}; nothing was changed."; return 1; }
    nb="$(sqlite3 -readonly "${src_db}" 'select count(*) from notes' 2>/dev/null || echo n/a)"
    ab="$(sqlite3 -readonly "${src_db}" 'select count(*) from accounts' 2>/dev/null || echo n/a)"
    { echo "date: $(date)"; echo "old checkout: ${OLD}"; echo "data: ${src}"; echo "new checkout: ${ROOT}"; echo "choice: ${DATA}"; } > "${backup_dir}/move.txt"
    say "Backup: ${backup_dir}/notes.db (integrity_check: ok). Counts before: notes ${nb}, accounts ${ab}"

    apply_data_choice "${DATA}" "${src}" "${ROOT}" "${backup_dir}" || {
      say "Your data in ${src} is unchanged; the backup is in ${backup_dir}."
      [[ -n "${old_script}" && "${SKIP_START}" != "1" ]] && "${old_script}" start >/dev/null 2>&1
      return 1
    }
    if [[ "${DATA}" == "keep" ]]; then
      say "Start Bublex only from this checkout from now on: both folders would use the same data."
    fi

    local new_db
    new_db="$(data_dir_of "${ROOT}")/structured/notes.db"
    if [[ "${SKIP_START}" != "1" ]]; then
      step "Set up, start and verify"
      "${ROOT}/scripts/bublex.sh" setup || { die "setup failed. Your data is safe; fix setup and run ./scripts/bublex.sh start."; return 1; }
      "${ROOT}/scripts/bublex.sh" start || say "WARNING: start reported a problem; checking anyway."
    fi
    local na nn
    nn="$(sqlite3 -readonly "${new_db}" 'select count(*) from notes' 2>/dev/null || echo n/a)"
    na="$(sqlite3 -readonly "${new_db}" 'select count(*) from accounts' 2>/dev/null || echo n/a)"
    say "Database now : ${new_db}"
    say "Counts after : notes ${nn}, accounts ${na}"
    if [[ "${nn}" != "${nb}" || "${na}" != "${ab}" ]]; then
      die "Counts differ from before (notes ${nb}, accounts ${ab}). Your backup: ${backup_dir}/notes.db"
      return 1
    fi
    say "Counts match. Done. Backup: ${backup_dir}"
    [[ "${DATA}" == "copy" || "${DATA}" == copy-to:* ]] && say "The old data in ${src} is untouched; delete it once you are happy."
    return 0
  fi

  # ---- 1. Preflight ---------------------------------------------------------------------------------------
  step "1/5 Preflight"
  local cur_url old_state head_commit head_branch
  cur_url="$(git remote get-url origin 2>/dev/null || true)"
  head_commit="$(git rev-parse HEAD 2>/dev/null || echo none)"
  head_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo none)"
  if [[ -z "${cur_url}" ]]; then
    old_state="no-origin"
  elif [[ "${cur_url%.git}" == "${NEW_REMOTE%.git}" ]]; then
    old_state="new"
  else
    old_state="old"
  fi
  say "Checkout : ${ROOT}"
  say "Branch   : ${head_branch} (${head_commit:0:7})"
  say "origin   : ${cur_url:-<none>}  [${old_state}]"
  say "New repo : ${NEW_REMOTE}"

  local dirty
  dirty="$(git status --porcelain --untracked-files=no 2>/dev/null || true)"
  if [[ -n "${dirty}" && ${FORCE} -eq 0 ]]; then
    printf '%s\n' "${dirty}" | head -20
    die "You have uncommitted changes to tracked files (listed above). Commit them on a branch
  (git checkout -b my-work && git commit -am 'my work'), or stash them (git stash), or run again with --force
  (--force switches anyway; changes that clash with the new files are lost, the data backup does not cover code).
  Nothing was changed."
    return 1
  fi
  if [[ -n "${dirty}" ]]; then
    say "WARNING: --force given, continuing with uncommitted changes."
  fi

  if [[ ${DRY} -eq 1 ]]; then
    say "Dry run: would back up database/, set origin to ${NEW_REMOTE}, fetch, switch to ${NEW_BRANCH}. Stopping here."
    return 0
  fi

  if [[ ${YES} -eq 0 && -t 0 ]]; then
    printf 'Stop Bublex, back up your data and switch this checkout to the new repository? [y/N] '
    local answer=""; read -r answer || answer=""
    case "${answer}" in y|Y|yes|YES) ;; *) say "Aborted. Nothing was changed."; return 0 ;; esac
  fi

  # ---- 2. Stop and back up ---------------------------------------------------------------------------------
  step "2/5 Stop Bublex and back up your data"
  local can_run=0
  [[ "${SKIP_START}" != "1" && -x "${ROOT}/scripts/bublex.sh" ]] && can_run=1
  if [[ ${can_run} -eq 1 ]]; then
    "${ROOT}/scripts/bublex.sh" stop || say "WARNING: could not stop Bublex cleanly; continuing (the backup is an online backup)."
  fi

  local stamp backup_dir db count_notes_before count_accounts_before
  stamp="$(date +%Y%m%d-%H%M%S)"
  backup_dir="${BACKUP_ROOT}/pre-github-move-${stamp}"
  db="${ROOT}/database/structured/notes.db"
  mkdir -p "${backup_dir}" || { die "Cannot create ${backup_dir}."; return 1; }

  {
    echo "date: $(date)"
    echo "checkout: ${ROOT}"
    echo "old origin: ${cur_url}"
    echo "branch: ${head_branch}"
    echo "commit: ${head_commit}"
    echo "new remote: ${NEW_REMOTE}"
    echo "--- git branch -vv"
    git branch -vv 2>/dev/null
    echo "--- local commits not on any remote branch"
    git log --oneline --branches --not --remotes 2>/dev/null | head -50
  } > "${backup_dir}/old-repo.txt"

  count_notes_before="n/a"; count_accounts_before="n/a"
  if [[ -f "${db}" ]]; then
    sqlite3 "${db}" ".backup '${backup_dir}/notes.db'" || { die "SQLite backup failed."; return 1; }
    local ic
    ic="$(sqlite3 "${backup_dir}/notes.db" 'PRAGMA integrity_check;' 2>&1 | head -1)"
    if [[ "${ic}" != "ok" ]]; then
      die "Backup integrity check failed (${ic}). Backup kept in ${backup_dir}; nothing was changed."
      return 1
    fi
    say "SQLite backup: ${backup_dir}/notes.db (integrity_check: ok)"
    count_notes_before="$(sqlite3 -readonly "${db}" 'select count(*) from notes' 2>/dev/null || echo n/a)"
    count_accounts_before="$(sqlite3 -readonly "${db}" 'select count(*) from accounts' 2>/dev/null || echo n/a)"
  else
    say "No ${db} yet (nothing to back up)."
  fi
  if [[ -d "${ROOT}/database" ]]; then
    tar -cf "${backup_dir}/database.tar" -C "${ROOT}" database || { die "tar of database/ failed."; return 1; }
    tar -tf "${backup_dir}/database.tar" >/dev/null || { die "tar of database/ is unreadable."; return 1; }
    say "Folder backup: ${backup_dir}/database.tar ($(du -h "${backup_dir}/database.tar" | cut -f1))"
  fi
  say "Counts before: notes ${count_notes_before}, accounts ${count_accounts_before}"

  # manifest of the data files that git does not track (must be identical after the switch)
  manifest() {
    [[ -d "${ROOT}/database" ]] || return 0
    local f tracked
    tracked="$(git ls-files -- database 2>/dev/null)"
    (cd "${ROOT}" && find database -type f | LC_ALL=C sort) | while IFS= read -r f; do
      if printf '%s\n' "${tracked}" | grep -Fxq -- "${f}"; then continue; fi
      printf '%s %s %s\n' "$(shasum -a 256 "${ROOT}/${f}" | cut -d' ' -f1)" \
        "$(if stat --version >/dev/null 2>&1; then stat -c '%s %Y' "${ROOT}/${f}"; else stat -f '%z %m' "${ROOT}/${f}"; fi)" "${f}"
    done
  }
  manifest > "${backup_dir}/database.manifest.before"
  say "Data manifest: $(wc -l < "${backup_dir}/database.manifest.before" | tr -d ' ') untracked data files recorded"

  # keep every local commit reachable, whatever happens to the branches
  local keep_branch="pre-github-move-${stamp}"
  if [[ "${old_state}" != "new" ]]; then
    git branch -f "${keep_branch}" HEAD >/dev/null 2>&1 && say "Old state kept as local branch ${keep_branch} (${head_commit:0:7})."
  fi

  restore_hint() {
    cat <<EOF

How to get back to the old state (nothing was deleted):
  ./scripts/bublex.sh stop
  git checkout -f ${keep_branch}          # your old code
  git remote remove origin; git remote rename old-origin origin   # if old-origin exists
  cp '${backup_dir}/notes.db' '${db}'     # only if the database is damaged
  tar -xf '${backup_dir}/database.tar' -C '${ROOT}'   # only if other data files are damaged
  ./scripts/bublex.sh start
EOF
  }

  undo_remote() {
    if [[ "${old_state}" == "old" ]]; then
      git remote remove origin 2>/dev/null; git remote rename old-origin origin 2>/dev/null
    elif [[ "${old_state}" == "no-origin" ]]; then
      git remote remove origin 2>/dev/null
    fi
    [[ ${can_run} -eq 1 ]] && "${ROOT}/scripts/bublex.sh" start >/dev/null 2>&1
    return 0
  }

  # ---- 3. Remote and access check ---------------------------------------------------------------------------
  step "3/5 Point origin at the new repository"
  if [[ "${old_state}" == "old" ]]; then
    if git remote get-url old-origin >/dev/null 2>&1; then
      die "A remote named old-origin already exists. Remove or rename it (git remote -v), then run again."
      return 1
    fi
    git remote rename origin old-origin || { die "Could not rename origin."; return 1; }
    say "Old remote kept as old-origin (${cur_url})."
    git remote add origin "${NEW_REMOTE}" || { undo_remote; die "Could not add origin."; return 1; }
  elif [[ "${old_state}" == "no-origin" ]]; then
    git remote add origin "${NEW_REMOTE}" || { die "Could not add origin."; return 1; }
  fi

  if ! git fetch origin "${NEW_BRANCH}" 2>"${backup_dir}/fetch.err"; then
    cat "${backup_dir}/fetch.err" >&2
    undo_remote
    die "Cannot fetch ${NEW_REMOTE}. The new repository is private. Make sure your GitHub account has access, then
  sign in once:   gh auth login      (GitHub.com, HTTPS, log in with the browser)
  or use a personal access token or an SSH key, and test with:  git ls-remote ${NEW_REMOTE}
  Then run this script again. Your remotes were restored, Bublex was started again, your data was not changed
  (a backup was taken anyway: ${backup_dir})."
    return 1
  fi
  say "Fetched origin/${NEW_BRANCH}: $(git rev-parse --short "origin/${NEW_BRANCH}")"

  # ---- 4. Switch the working tree --------------------------------------------------------------------------
  step "4/5 Switch to the new history (ignored files stay untouched)"
  local newref="origin/${NEW_BRANCH}"

  # A file tracked in the new tree at a path where you have ignored local data would be overwritten by checkout.
  local ignored clash="" p
  ignored="$(git ls-files --others --ignored --exclude-standard --directory 2>/dev/null)"
  while IFS= read -r p; do
    [[ -z "${p}" ]] && continue
    if [[ "${p}" == */ ]]; then
      if git ls-tree -r --name-only "${newref}" -- "${p%/}" 2>/dev/null | grep -q .; then clash="${clash}${p}"$'\n'; fi
    elif git cat-file -e "${newref}:${p}" 2>/dev/null; then
      clash="${clash}${p}"$'\n'
    fi
  done <<EOF
${ignored}
EOF
  if [[ -n "${clash}" ]]; then
    printf '%s' "${clash}" | head -20
    undo_remote
    die "The new repository tracks files at paths where you have ignored local data (listed above). Switching
  would overwrite them. Move them away yourself first (${backup_dir} holds a copy of database/), then run
  this script again. Remotes were restored and nothing else was changed."
    return 1
  fi
  say "Pre-check: no ignored local data path is tracked in the new tree."

  if git merge-base HEAD "${newref}" >/dev/null 2>&1; then
    # same history (already migrated): a normal fast-forward update
    if [[ "${head_branch}" != "${NEW_BRANCH}" ]]; then
      git checkout "${NEW_BRANCH}" 2>&1 || { say "ERROR: git checkout failed."; restore_hint; return 1; }
    fi
    git merge --ff-only "${newref}" 2>&1 || say "Cannot fast-forward ${NEW_BRANCH} (local commits on it); left as is."
  else
    # unrelated histories: move the branch to the new commit; the working tree follows, ignored files are not touched
    git checkout -B "${NEW_BRANCH}" "${newref}" 2>&1 || { say "ERROR: git checkout failed."; restore_hint; return 1; }
    git branch --set-upstream-to="${newref}" "${NEW_BRANCH}" >/dev/null 2>&1
  fi
  say "Now on ${NEW_BRANCH} at $(git rev-parse --short HEAD)."

  manifest > "${backup_dir}/database.manifest.after"
  if diff -q "${backup_dir}/database.manifest.before" "${backup_dir}/database.manifest.after" >/dev/null; then
    say "Data check: all untracked database/ files are identical to before (sha256, size, mtime)."
  else
    say "ERROR: database/ files changed during the switch:"
    diff "${backup_dir}/database.manifest.before" "${backup_dir}/database.manifest.after" | head -20
    restore_hint
    return 1
  fi

  # ---- Optional: put the data somewhere else ----------------------------------------------------------------
  if [[ -z "${DATA}" && ${YES} -eq 0 && -t 0 ]]; then
    DATA="$(ask_data inplace "$(data_dir_of "${ROOT}")")"
    [[ "${DATA}" == "?" ]] && { say "No valid choice; your data stays in this checkout."; DATA="here"; }
  fi
  if [[ -n "${DATA}" && "${DATA}" != "here" ]]; then
    step "Put your data into ${DATA#*:}"
    apply_data_choice "${DATA}" "$(data_dir_of "${ROOT}")" "${ROOT}" "${backup_dir}" || {
      say "Your data stays in $(data_dir_of "${ROOT}") and was not changed."
    }
    db="$(data_dir_of "${ROOT}")/structured/notes.db"
  fi

  # ---- 5. Setup, start, verify ------------------------------------------------------------------------------
  step "5/5 Set up, start and verify"
  if [[ "${SKIP_START}" == "1" ]]; then
    say "BUBLEX_SKIP_START=1: not running setup or start."
  else
    [[ -x "${ROOT}/scripts/bublex.sh" ]] || { say "ERROR: scripts/bublex.sh is missing in the new tree."; restore_hint; return 1; }
    "${ROOT}/scripts/bublex.sh" setup || { say "ERROR: setup failed."; restore_hint; return 1; }
    "${ROOT}/scripts/bublex.sh" start || say "WARNING: start reported a problem; checking anyway."
    local i ok=0 ver=""
    for i in $(seq 1 90); do
      ver="$(curl -fsS --max-time 3 "http://localhost:${PORT}/api/admin/version" 2>/dev/null || true)"
      if [[ -n "${ver}" ]]; then ok=1; break; fi
      sleep 2
    done
    if [[ ${ok} -eq 0 ]]; then
      say "ERROR: the backend did not answer on port ${PORT} within 3 minutes. See: ./scripts/bublex.sh logs backend"
      restore_hint
      return 1
    fi
    say "Backend version: ${ver}"
    say "Git commit     : $(git rev-parse --short HEAD) (${NEW_BRANCH})"
    local mig
    mig="$(curl -fsS --max-time 10 "http://localhost:${PORT}/api/admin/migrations" 2>/dev/null || true)"
    if [[ -n "${mig}" ]]; then printf 'Migrations     : %s\n' "$(printf '%s' "${mig}" | cut -c1-600)"; fi
  fi

  if [[ -f "${db}" ]]; then
    local nn na
    nn="$(sqlite3 -readonly "${db}" 'select count(*) from notes' 2>/dev/null || echo n/a)"
    na="$(sqlite3 -readonly "${db}" 'select count(*) from accounts' 2>/dev/null || echo n/a)"
    say "Counts after : notes ${nn}, accounts ${na}"
    if [[ "${nn}" != "${count_notes_before}" || "${na}" != "${count_accounts_before}" ]]; then
      say "ERROR: counts differ from before (notes ${count_notes_before}, accounts ${count_accounts_before})."
      restore_hint
      return 1
    fi
    say "Counts match."
  fi

  say ""
  say "Done. Backup: ${backup_dir}"
  say "From now on: git pull   (or ./scripts/bublex.sh update)"
  say "Settings in ~/.bublex (or ~/.synaptik) were not touched. Bublex.app keeps working: it points at this folder."
  say "Homebrew users: brew uninstall the old formula, then brew install from the new tap; data is kept."
  return 0
}

main "$@"
exit $?
