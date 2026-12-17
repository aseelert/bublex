#!/bin/bash
# Checks the rules for a Bublex on another machine (address, plain HTTP, certificate fingerprints, states,
# texts) without Xcode or the app.
# Usage: ./Tests/remote_logic_check.sh   (needs swiftc, which comes with the Command Line Tools)
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cp "$DIR/HorizonNotesMenu/RemoteLogic.swift" "$TMP/RemoteLogic.swift"
cp "$DIR/Tests/remote_logic_main.swift" "$TMP/main.swift"
swiftc -o "$TMP/check" "$TMP/RemoteLogic.swift" "$TMP/main.swift"
"$TMP/check"
