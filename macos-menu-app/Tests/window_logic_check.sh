#!/bin/bash
# Checks which page the window opens and where the app looks for the project, without Xcode or the app.
# Usage: ./Tests/window_logic_check.sh   (needs swiftc, which comes with the Command Line Tools)
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cp "$DIR/HorizonNotesMenu/WindowLogic.swift" "$TMP/WindowLogic.swift"
cp "$DIR/Tests/window_logic_main.swift" "$TMP/main.swift"
swiftc -o "$TMP/check" "$TMP/WindowLogic.swift" "$TMP/main.swift"
"$TMP/check"
