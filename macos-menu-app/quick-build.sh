#!/bin/bash
#
# Build the Bublex menu bar app and (optionally) install it to /Applications.
#
#   ./quick-build.sh              build, then ask whether to install
#   ./quick-build.sh --install    build, quit the running app, install, relaunch (no questions)
#   ./quick-build.sh --no-install build only
#   ./quick-build.sh --prebuilt   install the ready-made app from prebuilt/ (no Xcode needed)
#   ./quick-build.sh --package    build, then refresh prebuilt/Bublex-macos-arm64.zip (for the repo)
#
# The app is built into ./.build (git-ignored), never into tracked files.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

MODE="ask"
case "${1:-}" in
  --install) MODE="yes" ;;
  --no-install) MODE="no" ;;
  --prebuilt) MODE="prebuilt" ;;
  --package) MODE="package" ;;
  "") ;;
  *) echo "Usage: $0 [--install|--no-install|--prebuilt|--package]"; exit 1 ;;
esac

DERIVED="${SCRIPT_DIR}/.build"
APP_BUILT="${DERIVED}/Build/Products/Release/Bublex.app"
APP_INSTALLED="/Applications/Bublex.app"

PREBUILT_ZIP="${SCRIPT_DIR}/prebuilt/Bublex-macos-arm64.zip"

if [ "${MODE}" = "prebuilt" ]; then
  # Ready-made app from the repo: Apple Silicon only, no Xcode needed.
  if [ "$(uname -m)" != "arm64" ]; then echo "❌ The ready-made app is for Apple Silicon (arm64). Build it with ./quick-build.sh --install."; exit 1; fi
  if [ ! -f "${PREBUILT_ZIP}" ]; then echo "❌ ${PREBUILT_ZIP} not found."; exit 1; fi
  TMP="$(mktemp -d)"
  ditto -x -k "${PREBUILT_ZIP}" "${TMP}"
  APP_BUILT="${TMP}/Bublex.app"
  MODE="yes"
  SKIP_BUILD=1
fi

if [ -z "${SKIP_BUILD:-}" ]; then
if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "❌ xcodebuild not found. Install Xcode from the Mac App Store, or use ./quick-build.sh --prebuilt."
  exit 1
fi

echo "🔨 Building Bublex menu bar app (this may take a minute)..."
rm -rf "${DERIVED}"
if ! xcodebuild -project HorizonNotesMenu.xcodeproj \
                -scheme HorizonNotesMenu \
                -configuration Release \
                -derivedDataPath "${DERIVED}" \
                clean build >"${DERIVED}.log" 2>&1; then
  echo "❌ Build failed. Last lines of ${DERIVED}.log:"
  tail -n 25 "${DERIVED}.log"
  exit 1
fi
rm -f "${DERIVED}.log"
echo "✅ Build successful: ${APP_BUILT}"
fi

quit_running() {
  # $1 = executable name, $2 = bundle id. Quits the menu bar app only; backend and frontend keep running.
  if pgrep -x "$1" >/dev/null 2>&1; then
    echo "   Quitting running $1 ($2) ..."
    osascript -e "tell application id \"$2\" to quit" >/dev/null 2>&1 || pkill -x "$1" || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -x "$1" >/dev/null 2>&1 || break; sleep 0.5; done
  fi
}

install_app() {
  echo "📥 Installing to ${APP_INSTALLED} ..."
  quit_running Synaptik com.synaptik.menu
  quit_running Bublex com.bublex.app
  rm -rf "${APP_INSTALLED}"
  cp -R "${APP_BUILT}" /Applications/
  echo "   Installed ${APP_INSTALLED}"
  # Remove the former names: Bublex replaces them (settings are migrated by the app on first launch).
  for old in /Applications/Synaptik.app /Applications/HorizonNotesMenu.app; do
    if [ -e "${old}" ]; then rm -rf "${old}"; echo "   Removed old ${old}"; fi
  done
  echo "✅ Installed. Launching..."
  open "${APP_INSTALLED}"
  echo "   Look for the Bublex icon in the menu bar. On first launch it imports your Synaptik settings."
  echo "   If you started the app at login, macOS may ask you to approve Bublex in Login Items."
}

case "${MODE}" in
  package)
    mkdir -p "$(dirname "${PREBUILT_ZIP}")"
    rm -f "${PREBUILT_ZIP}"
    ditto -c -k --keepParent "${APP_BUILT}" "${PREBUILT_ZIP}"
    echo "📦 Ready-made app: ${PREBUILT_ZIP} ($(du -h "${PREBUILT_ZIP}" | cut -f1))"
    echo "   Commit it only in a dedicated PR after a change to the app."
    ;;
  yes) install_app ;;
  no)  echo "📦 Not installed. To install: cp -R \"${APP_BUILT}\" /Applications/" ;;
  ask)
    read -p "Install to /Applications? (y/n) " -n 1 -r
    echo ""
    if [[ "${REPLY}" =~ ^[Yy]$ ]]; then install_app; else echo "📦 Not installed: ${APP_BUILT}"; fi
    ;;
esac
