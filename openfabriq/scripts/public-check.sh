#!/bin/sh
# The repository's public-safety check (CLAUDE.md section 6): no real customer or employer names, no
# employer hosts, keys or e-mail addresses outside example domains, in every tracked file.
# Reads scripts/release/check_public.py of the checkout. No secret.
set -eu
exec python3 scripts/release/check_public.py
