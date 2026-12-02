#!/bin/bash
#
# post-install.sh - run by the Homebrew formula (post_install_steps) right after the files are installed.
#
#   post-install.sh <libexec> <python3.11> <node bin folder>
#
# Builds the two things that must not be built during `install`: the Python virtualenv with the pinned
# requirements and the frontend (node_modules + the built UI). Homebrew rewrites the install names of
# every library in the keg right after `install`, and that fails for the prebuilt libraries inside pip
# wheels ("Updated load commands do not fit in the header") and makes `brew install` exit with an error.
# Steps that run later are not touched by that.
#
# It can be run by hand to repair an install:
#   packaging/homebrew/post-install.sh "$(brew --prefix bublex)/libexec" "$(brew --prefix python@3.11)/bin/python3.11" "$(brew --prefix node)/bin"
set -euo pipefail

if [[ $# -ne 3 ]]; then
  echo "usage: post-install.sh <libexec> <python3.11> <node bin folder>" >&2
  exit 2
fi
LIBEXEC="$1"
PYTHON="$2"
NODE_BIN="$3"

# Same short commit the git checkout would show; also baked into the built frontend (vite.config.ts).
APP_GIT_COMMIT="$(cat "${LIBEXEC}/.app-git-commit")"
export APP_GIT_COMMIT
export APP_GIT_BRANCH="release"
export PATH="${NODE_BIN}:/usr/bin:/bin:/usr/sbin:/sbin"

# Package caches go to a temporary folder (not into the home folder of whoever runs brew).
CACHE="$(mktemp -d "${TMPDIR:-/tmp}/bublex-install.XXXXXX")"
trap 'rm -rf "${CACHE}"' EXIT
export PIP_CACHE_DIR="${CACHE}/pip" npm_config_cache="${CACHE}/npm"

# Virtualenv with the pinned requirements (backend/requirements.txt: milvus-lite stays on 2.x because
# 3.x cannot open existing milvus_lite.db files). The hash stamp is what scripts/bublex.sh compares.
REQUIREMENTS="${LIBEXEC}/backend/requirements.txt"
VENV="${LIBEXEC}/backend/venv"
rm -rf "${VENV}"   # `brew postinstall` and `brew reinstall` start from a clean environment
"${PYTHON}" -m venv "${VENV}"
"${VENV}/bin/python" -m pip --disable-pip-version-check install -r "${REQUIREMENTS}"
shasum -a 256 "${REQUIREMENTS}" | cut -d' ' -f1 >"${VENV}/.requirements.sha256"

# Frontend: install from the lockfile and build the UI. At run time `bublex start` serves
# frontend/dist with `vite preview` (needs node_modules, not the dev server).
cd "${LIBEXEC}/frontend"
npm ci --no-audit --no-fund
npm run build
