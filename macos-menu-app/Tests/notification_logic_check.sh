#!/bin/bash
# Checks the notification rules (dedupe, quiet hours, grouping, routes) without Xcode or the app.
# Usage: ./Tests/notification_logic_check.sh   (needs swiftc, which comes with the Command Line Tools)
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cp "$DIR/HorizonNotesMenu/NotificationLogic.swift" "$TMP/NotificationLogic.swift"
cp "$DIR/Tests/notification_logic_main.swift" "$TMP/main.swift"
swiftc -o "$TMP/check" "$TMP/NotificationLogic.swift" "$TMP/main.swift"
"$TMP/check"
