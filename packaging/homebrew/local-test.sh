#!/usr/bin/env bash
#
# local-test.sh - maintainer helper: try the Bublex formula with a REAL `brew install` without
# touching github.com. Nothing here is used by users.
#
#   packaging/homebrew/local-test.sh <workdir> <tag>
#
# What it does:
#   1. clones this repository (its current commit, so COMMIT your changes first) into <workdir>/src,
#      or reuses <workdir>/src when it exists. To test an upgrade, commit something in <workdir>/src
#      (for example a new migration) and run this script again with the next tag.
#   2. tags the HEAD of <workdir>/src with <tag> (a git url needs a tag and a full revision)
#   3. creates the throwaway tap local/bublex-test (`brew tap-new --no-git`) when it is missing
#   4. writes a COPY of Formula/bublex.rb into that tap, with the github.com url replaced by the local
#      git repository (file://), tag/revision set and `using: :git` added (Homebrew only detects the git
#      strategy by itself for https/ssh/git urls). The formula in the repository is not changed.
#
# Then install with the commands the script prints. Clean up afterwards with:
#   brew uninstall bublex && brew untap local/bublex-test && rm -rf <workdir>
set -euo pipefail

if [[ $# -ne 2 ]]; then
  sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
fi
WORKDIR="$(mkdir -p "$1" && cd "$1" && pwd)"
TAG="$2"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${HERE}/../.." && pwd)"
SRC="${WORKDIR}/src"
TAP="local/bublex-test"

if [[ ! -d "${SRC}/.git" ]]; then
  git clone --quiet "file://${REPO_ROOT}" "${SRC}"
  git -C "${SRC}" checkout --quiet "$(git -C "${REPO_ROOT}" rev-parse HEAD)"
fi
git -C "${SRC}" tag -f "${TAG}" HEAD >/dev/null
REVISION="$(git -C "${SRC}" rev-parse HEAD)"

if ! brew tap | grep -qx "${TAP}"; then
  brew tap-new --no-git "${TAP}" >/dev/null
fi
FORMULA="$(brew --repository)/Library/Taps/local/homebrew-bublex-test/Formula/bublex.rb"

# The committed formula is the single source: only the url block and the head url are replaced.
cp "${REPO_ROOT}/Formula/bublex.rb" "${FORMULA}"
SRC_URL="file://${SRC}" TAG="${TAG}" REVISION="${REVISION}" perl -0pi -e '
  s{url "https://github\.com/[^"]+\.git",\s*using:\s*:git,\s*tag:\s*"[^"]*",[^\n]*\n\s*revision:\s*"[0-9a-f]+"[^\n]*}
   {url "$ENV{SRC_URL}",\n      using:    :git,\n      tag:      "$ENV{TAG}",\n      revision: "$ENV{REVISION}"}s or die "url block not found";
  s{head "https://github\.com/[^"]+\.git"}{head "$ENV{SRC_URL}"} or die "head url not found";
' "${FORMULA}"

echo "Test formula: ${FORMULA}"
echo "Source repo : ${SRC} (tag ${TAG} = ${REVISION})"
echo "Install     : brew install --build-from-source --without-ollama ${TAP}/bublex"
echo "Upgrade     : brew upgrade --build-from-source ${TAP}/bublex   (after a new tag)"
