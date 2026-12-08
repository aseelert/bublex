"""scripts/send_to_bublex.sh against a real backend on a temp database and a free port (never :8000)."""
import os
import socket
import subprocess
import sys
import tempfile
import time

import pytest
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SCRIPT = os.path.join(ROOT, "scripts", "send_to_bublex.sh")
EML = os.path.join(os.path.dirname(__file__), "fixtures", "eml", "plain_with_attachments.eml")
ICS = os.path.join(os.path.dirname(__file__), "fixtures", "ics", "outlook_invite.ics")


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def server():
    tmp = tempfile.mkdtemp(prefix="bublex_send_script_")
    port = _free_port()
    env = dict(os.environ, DATABASE_URL=f"sqlite:///{tmp}/notes.db", HOME=tmp, BUBLEX_DATA_DIR=tmp, SYNAPTIK_DATA_DIR=tmp)
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port), "--log-level", "warning"],
                            cwd=os.path.join(ROOT, "backend"), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    for _ in range(120):
        try:
            urllib.request.urlopen(url + "/health", timeout=1)
            break
        except Exception:
            time.sleep(0.5)
    else:
        proc.kill()
        pytest.skip("test backend did not start")
    yield url
    proc.terminate()


def _run(server, *args, stdin=None):
    return subprocess.run(["bash", SCRIPT, "--api", server, *args], input=stdin, capture_output=True, text=True, timeout=90)


def test_eml_file_creates_note_then_reports_duplicate(server):
    first = _run(server, EML)
    assert first.returncode == 0, first.stderr
    assert "Created note" in first.stdout and "/notes/" in first.stdout
    second = _run(server, EML)
    assert second.returncode == 0 and "Already in Bublex" in second.stdout


def test_stdin_and_quiet_prints_only_link(server):
    text = open(EML).read().replace("caf123.plain@customer.example", "stdin.one@customer.example")
    out = _run(server, "--quiet", stdin=text)
    assert out.returncode == 0, out.stderr
    assert out.stdout.strip().startswith("http://localhost:5173/notes/")


def test_ics_is_detected_and_account_by_name(server):
    import json
    req = urllib.request.Request(server + "/api/accounts", data=json.dumps({"name": "Script Account"}).encode(),
                                 headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req)
    out = _run(server, "--account", "script account", ICS)
    assert out.returncode == 0, out.stderr
    assert "Account: Script Account" in out.stdout


def test_unknown_account_and_non_local_api_are_refused(server):
    assert _run(server, "--account", "No Such Account", EML).returncode == 1
    bad = subprocess.run(["bash", SCRIPT, "--api", "http://example.com", EML], capture_output=True, text=True)
    assert bad.returncode == 1 and "only localhost" in bad.stderr
    assert _run(server, stdin="").returncode == 1
