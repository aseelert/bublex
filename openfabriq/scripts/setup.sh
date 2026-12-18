#!/bin/sh
# Prepares a fresh checkout of bublex for the agents and the checks: the backend virtualenv at
# backend/venv (what CLAUDE.md and the tests expect) and frontend/node_modules from package-lock.json.
# Reads: backend/requirements.txt, frontend/package-lock.json. Needs: python3 with venv, npm. No secret.
set -eu
python3 -m venv backend/venv
backend/venv/bin/pip install --quiet --disable-pip-version-check -r backend/requirements.txt
cd frontend
npm ci --no-audit --no-fund --loglevel=error
