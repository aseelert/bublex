#!/usr/bin/env bash
# Tests for `bublex.sh doctor`: a fake Ollama on a spare port, spare Bublex ports. Never touches :8000/:5173.
# Run: bash scripts/tests/test_doctor_cli.sh
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${HERE}/../bublex.sh"
T="$(mktemp -d)"
FAILS=0
SRV=""
cleanup() { [[ -n "${SRV}" ]] && kill "${SRV}" 2>/dev/null; rm -rf "${T}"; }
trap cleanup EXIT

mkdir -p "${T}/py"
cat >"${T}/py/serve.py" <<'PY'
import http.server, sys
body = sys.argv[2].encode()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY

doctor() { # doctor <ollama_url>
  OLLAMA_URL="$1" BACKEND_PORT=18931 FRONTEND_PORT=18932 BUBLEX_RUN_DIR="${T}/run" BUBLEX_VENV_PY="${T}/py/fakepython" NO_COLOR=1 \
    bash "${SCRIPT}" doctor >"${T}/out" 2>&1
  RC=$?
}
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; FAILS=$((FAILS + 1)); }
has() { if grep -q -- "$2" "${T}/out"; then pass "$1"; else fail "$1"; cat "${T}/out"; fi; }
hasnt() { if grep -q -- "$2" "${T}/out"; then fail "$1"; else pass "$1"; fi; }

# No Python environment: error and exit 1
doctor "http://127.0.0.1:18930"
[[ ${RC} -eq 1 ]] && pass "missing venv exits 1" || fail "missing venv exits 1 (${RC})"
has "points to setup" "bublex.sh setup"
has "ports reported free" "Backend port 18931 is free"
has "no Ollama is only a warning" "Ollama not found\|does not answer"

# Fake python so the environment check passes
printf '#!/usr/bin/env bash\nexit 0\n' >"${T}/py/fakepython"; chmod +x "${T}/py/fakepython"

# Ollama with only one model
python3 "${T}/py/serve.py" 18930 '{"models":[{"name":"llama3.2:latest"}]}' & SRV=$!
sleep 1
doctor "http://127.0.0.1:18930"
has "Ollama answers" "Ollama answers"
has "present model ok" "Model llama3.2 is available"
has "missing model hint" "ollama pull mxbai-embed-large"
hasnt "no pull hint for present model" "ollama pull llama3.2"
kill "${SRV}"; SRV=""

# Both models present
python3 "${T}/py/serve.py" 18930 '{"models":[{"name":"llama3.2:latest"},{"name":"mxbai-embed-large:latest"}]}' & SRV=$!
sleep 1
doctor "http://127.0.0.1:18930"
hasnt "no missing model" "is missing"
if command -v node >/dev/null; then [[ ${RC} -eq 0 ]] && pass "all good exits 0" || fail "all good exits 0 (${RC})"; fi

# Foreign program on the backend port
kill "${SRV}"; SRV=""
python3 "${T}/py/serve.py" 18931 '{}' & SRV=$!
sleep 1
doctor "http://127.0.0.1:18930"
[[ ${RC} -eq 1 ]] && pass "foreign port exits 1" || fail "foreign port exits 1 (${RC})"
has "foreign port named" "used by another program"

echo
if [[ ${FAILS} -eq 0 ]]; then echo "all passed"; else echo "${FAILS} failed"; exit 1; fi
