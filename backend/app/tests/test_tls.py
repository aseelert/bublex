"""HTTPS for the container: certificates (app.tls), the start command, the health check, trusted proxies."""
import os
import socket
import ssl
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_tls.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import config, container, tls  # noqa: E402
from app.api import auth as auth_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import auth_service as auth  # noqa: E402

init_db()
ROOT = Path(__file__).resolve().parents[3]
PASSWORD = "correct horse battery"


@pytest.fixture
def clean_env(monkeypatch, tmp_path):
    for name in ("BUBLEX_TLS", "BUBLEX_TLS_CERT", "BUBLEX_TLS_KEY", "BUBLEX_TLS_NAMES", "BUBLEX_TRUSTED_PROXIES"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("BUBLEX_STATE_DIR", str(tmp_path / "config"))
    return tmp_path


# ------------------------------------------------------------------ certificates

def test_mode_follows_the_settings(clean_env, monkeypatch):
    assert tls.mode() == "off" and tls.prepare() is None
    monkeypatch.setenv("BUBLEX_TLS", "selfsigned")
    assert tls.mode() == "selfsigned"
    monkeypatch.setenv("BUBLEX_TLS", "off")
    assert tls.mode() == "off"
    monkeypatch.setenv("BUBLEX_TLS", "letsencrypt")
    with pytest.raises(tls.TlsError, match="not known"):
        tls.mode()
    monkeypatch.setenv("BUBLEX_TLS_CERT", "/certs/fullchain.pem")   # own files win over BUBLEX_TLS
    assert tls.mode() == "files"


def test_names_always_contain_localhost(clean_env, monkeypatch):
    monkeypatch.setenv("BUBLEX_TLS_NAMES", " NAS.lan , 192.168.1.20, [fd00::5], nas.lan ")
    names = tls.names()
    assert names[:3] == ["nas.lan", "192.168.1.20", "fd00::5"]
    assert "localhost" in names and "127.0.0.1" in names and names.count("nas.lan") == 1
    assert names == ["nas.lan", "192.168.1.20", "fd00::5", "localhost", "127.0.0.1", "::1"]   # nothing that changes between starts


def test_self_signed_is_made_once_and_kept(clean_env):
    folder = clean_env / "tls"
    cert, key, made = tls.ensure_self_signed(folder, ["nas.lan", "192.168.1.20", "localhost"])
    assert made and cert.is_file() and key.is_file()
    assert (key.stat().st_mode & 0o777) == 0o600 and (folder.stat().st_mode & 0o777) == 0o700
    assert 390 <= tls.check_pair(cert, key) <= tls.VALID_DAYS
    assert len(tls.fingerprint(cert).split(":")) == 32
    assert b"PRIVATE KEY" not in cert.read_bytes()
    again = tls.ensure_self_signed(folder, ["nas.lan", "192.168.1.20", "localhost"])
    assert again == (cert, key, False)
    ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER).load_cert_chain(str(cert), str(key))   # a server can use it


def test_self_signed_is_renewed_with_the_same_key(clean_env):
    folder = clean_env / "tls"
    cert, key, _ = tls.ensure_self_signed(folder, ["nas.lan"])
    first_print, first_key = tls.fingerprint(cert), key.read_bytes()
    assert tls.ensure_self_signed(folder, ["nas.lan", "other.lan"])[2] is True      # a new name
    assert tls.fingerprint(cert) != first_print and key.read_bytes() == first_key
    soon = datetime.now(timezone.utc) + timedelta(days=tls.VALID_DAYS - 10)          # ten days before the end
    second_print = tls.fingerprint(cert)
    assert tls.ensure_self_signed(folder, ["nas.lan", "other.lan"], now=soon)[2] is True
    assert tls.fingerprint(cert) != second_print and key.read_bytes() == first_key
    cert.write_text("broken")
    assert tls.ensure_self_signed(folder, ["nas.lan"])[2] is True                    # a damaged file is replaced


def test_own_certificate_is_checked_before_the_start(clean_env):
    a_cert, a_key, _ = tls.ensure_self_signed(clean_env / "a", ["nas.lan"])
    b_cert, b_key, _ = tls.ensure_self_signed(clean_env / "b", ["nas.lan"])
    assert tls.check_pair(a_cert, a_key) > 0
    with pytest.raises(tls.TlsError, match="do not belong together"):
        tls.check_pair(a_cert, b_key)
    with pytest.raises(tls.TlsError, match="does not exist"):
        tls.check_pair(a_cert, clean_env / "missing.key")
    with pytest.raises(tls.TlsError, match="both BUBLEX_TLS_CERT and BUBLEX_TLS_KEY"):
        tls.check_pair(a_cert, "")
    with pytest.raises(tls.TlsError, match="ran out"):
        tls.check_pair(a_cert, a_key, now=datetime.now(timezone.utc) + timedelta(days=tls.VALID_DAYS + 3))
    (clean_env / "text.pem").write_text("not a certificate")
    with pytest.raises(tls.TlsError, match="not a PEM certificate"):
        tls.check_pair(clean_env / "text.pem", a_key)


def test_prepare_for_both_ways(clean_env, monkeypatch):
    monkeypatch.setenv("BUBLEX_TLS", "selfsigned")
    monkeypatch.setenv("BUBLEX_TLS_NAMES", "nas.lan")
    cert, key, note = tls.prepare()
    assert Path(cert).parent == clean_env / "config" / "tls" and "self-signed" in note and "nas.lan" in note and "(new)" in note
    assert tls.fingerprint(Path(cert)) in note and "PRIVATE" not in note
    assert "(new)" not in tls.prepare()[2]

    monkeypatch.setenv("BUBLEX_TLS_CERT", cert)
    monkeypatch.setenv("BUBLEX_TLS_KEY", key)
    own = tls.prepare()
    assert own[:2] == (cert, key) and "your certificate" in own[2]
    monkeypatch.setenv("BUBLEX_TLS_KEY", str(clean_env / "nowhere.key"))
    with pytest.raises(tls.TlsError):
        tls.prepare()
    # the entrypoint hands over private copies: messages name the owner's files, not the copies
    monkeypatch.setenv("BUBLEX_TLS_KEY", key)
    monkeypatch.setenv("BUBLEX_TLS_CERT_SOURCE", "/certs/fullchain.pem")
    monkeypatch.setenv("BUBLEX_TLS_KEY_SOURCE", "/certs/privkey.pem")
    assert "/certs/fullchain.pem" in tls.prepare()[2] and cert not in tls.prepare()[2]
    other = tls.ensure_self_signed(clean_env / "other", ["nas.lan"])[1]
    monkeypatch.setenv("BUBLEX_TLS_KEY", str(other))
    with pytest.raises(tls.TlsError) as wrong:
        tls.prepare()
    assert "/certs/fullchain.pem" in str(wrong.value) and "/certs/privkey.pem" in str(wrong.value) and str(other) not in str(wrong.value)


# ------------------------------------------------------------------ start command and health check

def test_server_command_adds_the_certificate(clean_env, monkeypatch, capsys):
    plain = container.server_command()
    assert plain[1:4] == ["-m", "uvicorn", "app.main:app"] and "--ssl-certfile" not in plain and "--no-access-log" in plain
    assert "plain HTTP" in capsys.readouterr().err
    monkeypatch.setenv("BUBLEX_TLS", "selfsigned")
    secure = container.server_command()
    cert = secure[secure.index("--ssl-certfile") + 1]
    key = secure[secure.index("--ssl-keyfile") + 1]
    assert tls.check_pair(Path(cert), Path(key)) > 0
    err = capsys.readouterr().err
    assert "self-signed" in err and tls.fingerprint(Path(cert)) in err


def test_serve_refuses_a_bad_certificate_instead_of_starting_without(clean_env, monkeypatch, capsys):
    started = []
    monkeypatch.setattr(container, "check_storage", lambda: 0)
    monkeypatch.setattr(container.os, "execv", lambda exe, args: started.append(args))
    monkeypatch.setenv("BUBLEX_TLS_CERT", str(clean_env / "missing.pem"))
    monkeypatch.setenv("BUBLEX_TLS_KEY", str(clean_env / "missing.key"))
    assert container.serve() == 1 and started == []
    assert "does not exist" in capsys.readouterr().err
    monkeypatch.delenv("BUBLEX_TLS_CERT")
    monkeypatch.delenv("BUBLEX_TLS_KEY")
    container.serve()
    assert len(started) == 1 and "uvicorn" in started[0]
    monkeypatch.setattr(container, "check_storage", lambda: 1)   # a bad data folder stops it before anything else
    assert container.serve() == 1 and len(started) == 1


def test_health_check_reports_a_server_that_is_down(clean_env, monkeypatch):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        free_port = probe.getsockname()[1]
    monkeypatch.setattr(container, "PORT", free_port)
    assert container.health() == 1
    monkeypatch.setenv("BUBLEX_TLS", "selfsigned")
    assert container.health() == 1
    assert container.main(["nonsense"]) == 2


# ------------------------------------------------------------------ trusted proxies

def test_only_listed_proxies_are_believed(clean_env, monkeypatch):
    headers = {"x-forwarded-for": "203.0.113.7"}
    assert auth.trusted_proxies() == [] and not auth.is_trusted_proxy("172.31.250.250")
    assert auth.client_address("172.31.250.250", headers) == "172.31.250.250"      # nobody listed: the peer counts

    monkeypatch.setenv("BUBLEX_TRUSTED_PROXIES", "172.31.250.250, 10.0.0.0/8, nonsense")
    assert auth.is_trusted_proxy("172.31.250.250") and auth.is_trusted_proxy("10.4.5.6") and auth.is_trusted_proxy("::ffff:10.4.5.6")
    assert not auth.is_trusted_proxy("172.31.250.3") and not auth.is_trusted_proxy(None) and not auth.is_trusted_proxy("proxy")
    assert auth.client_address("172.31.250.250", headers) == "203.0.113.7"
    assert auth.client_address("198.51.100.9", headers) == "198.51.100.9"      # not our proxy: its header is ignored
    # the client wrote "1.2.3.4" itself; our proxy added the real address at the end
    assert auth.client_address("172.31.250.250", {"x-forwarded-for": "1.2.3.4, 203.0.113.7"}) == "203.0.113.7"
    # two of our proxies in a row
    assert auth.client_address("172.31.250.250", {"x-forwarded-for": "1.2.3.4, 203.0.113.7, 10.0.0.5"}) == "203.0.113.7"
    # nothing usable: keep the peer, never fall back to what the client wrote
    assert auth.client_address("172.31.250.250", {}) == "172.31.250.250"
    assert auth.client_address("172.31.250.250", {"x-forwarded-for": "1.2.3.4, unknown"}) == "172.31.250.250"
    assert auth.client_address("172.31.250.250", {"x-forwarded-for": "10.0.0.5"}) == "172.31.250.250"


def test_wrong_tries_slow_down_one_browser_not_everybody_behind_the_proxy(clean_env, monkeypatch):
    monkeypatch.setenv("BUBLEX_AUTH_DB", str(clean_env / "login" / "auth.db"))
    monkeypatch.setenv("BUBLEX_LOGIN", "required")
    monkeypatch.setenv("BUBLEX_TRUSTED_PROXIES", "172.31.250.250")
    monkeypatch.setenv("BUBLEX_ALLOWED_HOSTS", "*")
    monkeypatch.setattr(config, "DATA_DIR", clean_env / "data")
    (clean_env / "data").mkdir()
    monkeypatch.setattr(auth_api, "_peer", lambda request: "172.31.250.250")     # every request arrives from the proxy
    auth.forget_cache()
    auth.limiter.clear()
    try:
        auth.set_password(PASSWORD, keep_token=None)
        client = TestClient(app, base_url="https://notes.example", follow_redirects=False)
        client.no_mcp_token = True
        one, two = {"X-Forwarded-For": "203.0.113.7"}, {"X-Forwarded-For": "203.0.113.8"}
        for _ in range(5):
            assert client.post("/api/auth/login", json={"password": "wrong wrong wrong"}, headers=one).status_code == 401
        assert client.post("/api/auth/login", json={"password": PASSWORD}, headers=one).status_code == 429
        ok = client.post("/api/auth/login", json={"password": PASSWORD}, headers=two)
        assert ok.status_code == 200
        assert "secure" in ok.headers["set-cookie"].lower()                    # the page came over https
        sessions = client.get("/api/auth/sessions").json()
        listed = sessions["sessions"] if isinstance(sessions, dict) else sessions
        assert any(item.get("ip") == "203.0.113.8" for item in listed)
    finally:
        auth.forget_cache()
        auth.limiter.clear()


def test_a_trusted_proxy_can_say_the_page_came_over_https(clean_env, monkeypatch):
    from starlette.datastructures import Headers

    from app.middleware import request_guard

    def scheme_for(peer, proto, start="http"):
        raw = [(b"host", b"notes.example")] + ([(b"x-forwarded-proto", proto.encode())] if proto else [])
        scope = {"type": "http", "scheme": start, "client": (peer, 40000) if peer else None, "headers": raw}
        request_guard._apply_forwarded_scheme(scope, Headers(scope=scope))
        return scope["scheme"]

    assert scheme_for("172.31.250.250", "https") == "http"              # nobody is trusted yet
    monkeypatch.setenv("BUBLEX_TRUSTED_PROXIES", "172.31.250.250")
    assert scheme_for("172.31.250.250", "https") == "https"
    assert scheme_for("172.31.250.250", "https, http") == "https"
    assert scheme_for("172.31.250.250", "https", start="ws") == "wss"
    assert scheme_for("172.31.250.250", "http") == "http"
    assert scheme_for("172.31.250.250", None) == "http"
    assert scheme_for("198.51.100.9", "https") == "http"                # somebody else sends the header
    assert scheme_for(None, "https") == "http"
    assert scheme_for("172.31.250.250", "http", start="https") == "https"   # never downgrades a real HTTPS request


# ------------------------------------------------------------------ the files

def test_compose_files_for_https():
    base = (ROOT / "compose.yaml").read_text()
    assert "BUBLEX_TLS: ${BUBLEX_TLS:-}" in base and "BUBLEX_TLS_NAMES: ${BUBLEX_TLS_NAMES:-}" in base
    own = (ROOT / "docker" / "compose.tls.yaml").read_text()
    assert "${BUBLEX_CERTS:?" in own and ":/certs:ro" in own
    assert "BUBLEX_TLS_CERT: /certs/${BUBLEX_TLS_CERT_FILE:-fullchain.pem}" in own
    caddy = (ROOT / "docker" / "compose.caddy.yaml").read_text()
    assert "BUBLEX_TRUSTED_PROXIES: ${BUBLEX_PROXY_IP:-172.31.250.250}" in caddy
    assert "ipv4_address: ${BUBLEX_PROXY_IP:-172.31.250.250}" in caddy and "bublex-caddy:/data" in caddy
    caddyfile = (ROOT / "docker" / "Caddyfile").read_text()
    assert "reverse_proxy bublex:8000" in caddyfile and "tls {$BUBLEX_ACME_EMAIL}" in caddyfile and "encode" in caddyfile


def test_entrypoint_hands_the_certificate_to_the_bublex_user():
    text = (ROOT / "docker" / "entrypoint.sh").read_text()
    assert "install -m 0600 -o \"${PUID}\" -g \"${PGID}\" \"${BUBLEX_TLS_KEY}\"" in text
    assert text.index("install -m 0600") < text.index("exec setpriv")   # copied while still root
    assert "exec python -m app.container serve" in text
    assert '"python", "-m", "app.container", "health"' in (ROOT / "Dockerfile").read_text()
