#!/bin/sh
# One browser check of Bublex in ONE command: starts the demo instance (fictional example data, backend
# :8100, frontend :5273, data in a temp folder; scripts/demo/run_demo.sh), runs the agent-browser steps,
# then stops the demo. In the factory each shell command has its own sandbox, which stops what it started
# when it ends, so the demo cannot be started in one command and used in the next.
#   sh openfabriq/skills/browser-evidence/scripts/demo-check.sh "<step>" ["<step>" ...]
#   sh openfabriq/skills/browser-evidence/scripts/demo-check.sh "open http://127.0.0.1:5273/settings" "set viewport 1280 900" "screenshot evidence/116/settings.png"
# EMPTY=1 starts an empty instance instead (empty states). Reads nothing outside the checkout and the temp folder.
set -u
if [ $# -lt 1 ]; then
	echo 'usage: sh demo-check.sh "<agent-browser step>" ["<step>" ...]' >&2
	exit 2
fi
tmp=${TMPDIR:-/tmp}
export DEMO_DIR="$tmp/bublex-demo" DEMO_WAIT_INDEX=0 AGENT_BROWSER_SOCKET_DIR="$tmp/agent-browser"
stop() {
	agent-browser close >/dev/null 2>&1
	bash scripts/demo/run_demo.sh stop >/dev/null 2>&1
}
trap stop EXIT
if [ "${EMPTY:-0}" = "1" ]; then
	bash scripts/demo/run_demo.sh fresh --empty >"$tmp/demo.log" 2>&1 || { tail -n 30 "$tmp/demo.log" >&2; exit 1; }
else
	bash scripts/demo/run_demo.sh fresh >"$tmp/demo.log" 2>&1 || { tail -n 30 "$tmp/demo.log" >&2; exit 1; }
fi
for step in "$@"; do
	case $step in
	screenshot*/*) mkdir -p "$(dirname "${step##* }")" ;;
	esac
done
agent-browser batch "$@"
