#!/bin/sh
# The frontend checks: `typecheck` (tsc --noEmit), `test` (vitest run) or `build` (vite build into a
# temporary folder, so the tracked frontend/dist is never changed; CLAUDE.md section 4). No secret.
set -eu
cd frontend
case "${1:-}" in
typecheck) exec npx tsc --noEmit -p . ;;
test) exec npx vitest run ;;
build)
	out=$(mktemp -d)
	npx tsc && npx vite build --outDir "$out" --emptyOutDir
	rm -rf "$out"
	;;
*)
	echo "usage: frontend.sh typecheck|test|build" >&2
	exit 2
	;;
esac
