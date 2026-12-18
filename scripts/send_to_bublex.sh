#!/usr/bin/env bash
#
# Send an e-mail (.eml or pasted text) or a calendar invitation (.ics) to Bublex as a note.
#
#   send_to_bublex.sh message.eml                 # a file
#   pbpaste | send_to_bublex.sh                   # stdin
#   send_to_bublex.sh --clipboard                 # the clipboard (macOS pbpaste)
#   send_to_bublex.sh --account "Acme Retail" mail.eml
#
# Options:
#   --account NAME|ID   account for the note (name must match exactly, ignoring case); default: the
#                       default account of E-mail capture (Settings), else General Activities
#   --kind email|ics|auto   what the input is (default auto: BEGIN:VCALENDAR means a calendar event)
#   --sensitive         mark the note sensitive
#   --allow-duplicate   create the note even when the same Message-ID / event UID was imported before
#   --clipboard         read the clipboard
#   --api URL           backend address (default $BUBLEX_API or http://localhost:8000)
#   --ui URL            address used for the printed link (default $BUBLEX_UI or http://localhost:5173)
#   --quiet             print only the link
#
# Nothing leaves your Mac: the script only talks to the Bublex backend on this machine.
# $BUBLEX_TOKEN (optional) is sent as a bearer token: a script token from Settings -> Security when a login is
# required. Without it the helper token of this computer (~/.bublex/local-api.token) is used when it exists.
# Exit codes: 0 created or already there, 1 usage/input error, 2 backend refused or not reachable.

set -euo pipefail

API="${BUBLEX_API:-http://localhost:8000}"
UI="${BUBLEX_UI:-http://localhost:5173}"
ACCOUNT=""; KIND="auto"; SENSITIVE="false"; DUP="false"; CLIP=0; QUIET=0; INPUT=""

usage() { sed -n '3,22p' "$0" | sed 's/^# \{0,1\}//'; }
die() { echo "send_to_bublex: $*" >&2; exit "${2:-1}"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --account) ACCOUNT="${2:-}"; shift 2 ;;
    --kind) KIND="${2:-}"; shift 2 ;;
    --sensitive) SENSITIVE="true"; shift ;;
    --allow-duplicate) DUP="true"; shift ;;
    --clipboard) CLIP=1; shift ;;
    --api) API="${2:-}"; shift 2 ;;
    --ui) UI="${2:-}"; shift 2 ;;
    --quiet) QUIET=1; shift ;;
    -h|--help) usage; exit 0 ;;
    -) INPUT="-"; shift ;;
    -*) die "unknown option $1 (see --help)" ;;
    *) INPUT="$1"; shift ;;
  esac
done
case "$KIND" in email|ics|auto) ;; *) die "--kind must be email, ics or auto" ;; esac
API="${API%/}"; UI="${UI%/}"

# Only a local backend is allowed: mail must not be sent anywhere else by accident.
case "$API" in
  http://localhost|http://localhost:*|http://127.0.0.1|http://127.0.0.1:*|http://\[::1\]*) ;;
  *) die "refusing to send to $API: only localhost addresses are allowed" ;;
esac

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
BODY="$TMP/input"
if [ -n "$INPUT" ] && [ "$INPUT" != "-" ]; then
  [ -r "$INPUT" ] || die "cannot read $INPUT"
  cp "$INPUT" "$BODY"
elif [ "$INPUT" = "-" ] || { [ "$CLIP" = 0 ] && [ ! -t 0 ]; }; then
  cat > "$BODY"
else
  command -v pbpaste >/dev/null 2>&1 || die "no input: give a file, pipe text in, or use --clipboard on a Mac"
  pbpaste > "$BODY"
fi
[ -s "$BODY" ] || die "the input is empty"

if [ "$KIND" = "auto" ]; then
  if head -c 4096 "$BODY" | grep -qi "BEGIN:VCALENDAR"; then KIND="ics"; else KIND="email"; fi
fi

# With a login required (Settings -> Security) and no $BUBLEX_TOKEN, use the helper token of this computer.
if [ -z "${BUBLEX_TOKEN:-}" ] && [ -r "${HOME}/.bublex/local-api.token" ]; then BUBLEX_TOKEN="$(cat "${HOME}/.bublex/local-api.token")"; fi
AUTH=()
[ -n "${BUBLEX_TOKEN:-}" ] && AUTH=(-H "Authorization: Bearer $BUBLEX_TOKEN")

json_get() { # json_get <python expression on d>, JSON on stdin
  python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))' "$1"
}

ACCOUNT_ID=""
if [ -n "$ACCOUNT" ]; then
  case "$ACCOUNT" in
    ''|*[!0-9]*)
      accounts="$(curl -sS --fail --max-time 15 ${AUTH[@]+"${AUTH[@]}"} "$API/api/accounts?limit=100&include_archived=false")" \
        || die "cannot reach Bublex at $API (is it running? ./scripts/bublex.sh status)" 2
      ACCOUNT_ID="$(printf '%s' "$accounts" | python3 -I -c '
import json,sys
want=sys.argv[1].strip().lower()
hits=[a["id"] for a in json.load(sys.stdin) if a.get("name","").strip().lower()==want]
print(hits[0] if len(hits)==1 else ("AMBIGUOUS" if hits else ""))' "$ACCOUNT")"
      [ "$ACCOUNT_ID" = "AMBIGUOUS" ] && die "several accounts are called \"$ACCOUNT\"; use the account number"
      [ -n "$ACCOUNT_ID" ] || die "no account called \"$ACCOUNT\""
      ;;
    *) ACCOUNT_ID="$ACCOUNT" ;;
  esac
fi

if [ "$KIND" = "ics" ]; then ENDPOINT="$API/api/calendar/import"; else ENDPOINT="$API/api/email-capture/import"; fi
FORM=(--form-string "is_sensitive=$SENSITIVE" --form-string "allow_duplicate=$DUP")
[ -n "$ACCOUNT_ID" ] && FORM+=(--form-string "account_id=$ACCOUNT_ID")
# raw_text is read from the file so that large mails need no shell quoting.
FORM+=(--form "raw_text=<$BODY")

HTTP="$(curl -sS --max-time 60 -o "$TMP/out.json" -w '%{http_code}' ${AUTH[@]+"${AUTH[@]}"} "${FORM[@]}" "$ENDPOINT")" \
  || die "cannot reach Bublex at $API (is it running? ./scripts/bublex.sh status)" 2
if [ "$HTTP" != "200" ] && [ "$HTTP" != "201" ]; then
  detail="$(json_get 'd.get("detail", d)' < "$TMP/out.json" 2>/dev/null || cat "$TMP/out.json")"
  die "Bublex answered $HTTP: $detail" 2
fi

NOTE_ID="$(json_get 'd["note"]["note_id"]' < "$TMP/out.json")"
TITLE="$(json_get 'd["note"]["title"]' < "$TMP/out.json")"
ACCT="$(json_get 'd["note"].get("account_name","")' < "$TMP/out.json" 2>/dev/null || true)"
DUPLICATE="$(json_get 'd.get("duplicate", False)' < "$TMP/out.json")"
LINK="$UI/notes/$NOTE_ID"
if [ "$QUIET" = 1 ]; then echo "$LINK"; exit 0; fi
if [ "$DUPLICATE" = "True" ]; then echo "Already in Bublex (not created again): $TITLE"; else echo "Created note: $TITLE"; fi
[ -n "$ACCT" ] && echo "Account: $ACCT"
echo "$LINK"
