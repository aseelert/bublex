#!/bin/sh
# The full backend test suite, as CI runs it. The tests make their own temporary databases (conftest.py);
# nothing reads database/ of the checkout. Exit code = pytest's. No secret.
set -eu
cd backend
exec ./venv/bin/python -m pytest -q -p no:cacheprovider
