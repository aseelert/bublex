#!/bin/bash
#
# Build the Bublex menu bar app and (optionally) install it to /Applications.
#
#   ./quick-build.sh              build, then ask whether to install
#   ./quick-build.sh --install    build, quit the running app, install, relaunch (no questions)
#   ./quick-build.sh --no-install build only
#
# The app is built into ./.build (git-ignored), never into tracked files.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

MODE="ask"
case "${1:-}" in
  --install) MODE="yes" ;;
  --no-install) MODE="no" ;;
  "") ;;
  *) echo "Usage: $0 [--install|--no-install]"; exit 1 ;;
esac

DERIVED="${SCRIPT_DIR}/.build"
APP_BUILT="${DERIVED}/Build/Products/Release/Bublex.app"
APP_INSTALLED="/Applications/Bublex.app"

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "❌ xcodebuild not found. Install Xcode from the Mac App Store."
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
  yes) install_app ;;
  no)  echo "📦 Not installed. To install: cp -R \"${APP_BUILT}\" /Applications/" ;;
  ask)
    read -p "Install to /Applications? (y/n) " -n 1 -r
    echo ""
    if [[ "${REPLY}" =~ ^[Yy]$ ]]; then install_app; else echo "📦 Not installed: ${APP_BUILT}"; fi
    ;;
esac
