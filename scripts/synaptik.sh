#!/usr/bin/env bash
# synaptik.sh is the old name of bublex.sh. This wrapper keeps old commands, aliases and menu-bar setups working.
echo "synaptik.sh is now bublex.sh" >&2
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/bublex.sh" "$@"
