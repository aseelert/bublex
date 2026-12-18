"""HTTPS for a Bublex that serves its own port (the container).

Two ways, chosen by the environment (``settings()``):

* **Your own certificate**: ``BUBLEX_TLS_CERT`` and ``BUBLEX_TLS_KEY`` name the two PEM files (the certificate with
  its chain, and the private key). They are checked before the server starts: readable, belonging together, not expired.
* **A self-signed certificate**: ``BUBLEX_TLS=selfsigned``. Bublex makes one in ``<state folder>/tls`` on the first
  start and renews it before it runs out, keeping the same key. ``BUBLEX_TLS_NAMES`` lists the names and addresses
  you open Bublex with (comma separated); ``localhost`` is always in it. The browser warns once, because nobody
  vouches for the certificate; the connection is encrypted all the same. The log shows the fingerprint to compare.

Without either, the port speaks plain HTTP: right behind a proxy that does HTTPS (see docker/compose.caddy.yaml),
and on ``127.0.0.1``.

The private key never leaves its file and is never logged.
"""
from __future__ import annotations

import ipaddress
import os
import ssl
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional, Tuple

from app import branding

VALID_DAYS = 397          # browsers refuse server certificates that live longer
RENEW_BEFORE_DAYS = 30
CERT_NAME = "selfsigned.crt"
KEY_NAME = "selfsigned.key"


class TlsError(Exception):
    """The certificate cannot be used; the message says why, in words for the log."""


def mode() -> str:
    """``files`` (own certificate), ``selfsigned`` or ``off``."""
    if (os.getenv("BUBLEX_TLS_CERT") or "").strip() or (os.getenv("BUBLEX_TLS_KEY") or "").strip():
        return "files"
    value = (branding.env("TLS", "") or "").strip().lower()
    if value in ("selfsigned", "self-signed", "self_signed"):
        return "selfsigned"
    if value in ("", "off", "0", "false", "no", "none"):
        return "off"
    raise TlsError(f"BUBLEX_TLS={value!r} is not known. Use 'selfsigned', or set BUBLEX_TLS_CERT and BUBLEX_TLS_KEY for your own certificate.")


def names() -> List[str]:
    """Names and addresses for a self-signed certificate: ``BUBLEX_TLS_NAMES`` plus localhost.

    Not the machine's own name: in a container that is a random id which changes with every new container, and
    each change would make a new certificate the browser has to be told to accept again."""
    wanted = [item.strip() for item in (branding.env("TLS_NAMES", "") or "").split(",") if item.strip()]
    result: List[str] = []
    for item in wanted + ["localhost", "127.0.0.1", "::1"]:
        item = item.strip("[]").lower()
        if item and item not in result and len(item) <= 253:
            result.append(item)
    return result


def _folder() -> Path:
    return branding.data_path("tls")


# ------------------------------------------------------------------ reading a certificate

def _load(cert_path: Path):
    from cryptography import x509

    try:
        data = Path(cert_path).read_bytes()
    except OSError as exc:
        raise TlsError(f"The certificate file {cert_path} cannot be read: {exc.strerror or exc}") from exc
    try:
        return x509.load_pem_x509_certificate(data)   # the first one in the file is the server certificate
    except ValueError as exc:
        raise TlsError(f"The file {cert_path} is not a PEM certificate.") from exc


def _not_after(cert) -> datetime:
    value = getattr(cert, "not_valid_after_utc", None)
    return value if value is not None else cert.not_valid_after.replace(tzinfo=timezone.utc)


def _cert_names(cert) -> List[str]:
    from cryptography import x509

    try:
        san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
    except x509.ExtensionNotFound:
        return []
    return [str(v).lower() for v in san.get_values_for_type(x509.DNSName)] + [str(v) for v in san.get_values_for_type(x509.IPAddress)]


def fingerprint(cert_path: Path) -> str:
    """SHA-256 fingerprint as the browser shows it: ``AB:CD:...``."""
    from cryptography.hazmat.primitives import hashes

    digest = _load(cert_path).fingerprint(hashes.SHA256()).hex().upper()
    return ":".join(digest[i:i + 2] for i in range(0, len(digest), 2))


def days_left(cert_path: Path, now: Optional[datetime] = None) -> int:
    now = now or datetime.now(timezone.utc)
    return int((_not_after(_load(cert_path)) - now).total_seconds() // 86400)


def check_pair(cert_path: Path, key_path: Path, now: Optional[datetime] = None) -> int:
    """Raise ``TlsError`` unless the two files are a usable certificate and key. Returns the days it is still valid."""
    for label, path in (("certificate", cert_path), ("key", key_path)):
        if not str(path or "").strip():
            raise TlsError(f"The {label} file is not set. Your own certificate needs both BUBLEX_TLS_CERT and BUBLEX_TLS_KEY.")
        if not Path(path).is_file():
            raise TlsError(f"The {label} file {path} does not exist in the container. Is the folder with your certificate mounted?")
        if not os.access(path, os.R_OK):
            raise TlsError(f"The {label} file {path} cannot be read by user {os.getuid()}:{os.getgid()}.")
    left = days_left(Path(cert_path), now)
    if left < 0:
        raise TlsError(f"The certificate {cert_path} ran out {-left} day(s) ago. Renew it, then start Bublex again.")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    try:
        context.load_cert_chain(str(cert_path), str(key_path))
    except ssl.SSLError as exc:
        raise TlsError(f"The certificate {cert_path} and the key {key_path} do not belong together, or the key has a password ({exc.reason or exc}).") from exc
    except OSError as exc:
        raise TlsError(f"The certificate or key cannot be loaded: {exc}") from exc
    return left


# ------------------------------------------------------------------ self-signed

def _write_private(path: Path, data: bytes) -> None:
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)
    os.chmod(path, 0o600)


def ensure_self_signed(folder: Optional[Path] = None, wanted: Optional[List[str]] = None, now: Optional[datetime] = None) -> Tuple[Path, Path, bool]:
    """The self-signed certificate and key, made or renewed when needed. Returns ``(cert, key, was_made)``.

    Renewed when it is missing, runs out within ``RENEW_BEFORE_DAYS``, or does not cover a wanted name.
    The key is kept across renewals, so only the certificate changes."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    folder = Path(folder or _folder())
    wanted = wanted or names()
    now = now or datetime.now(timezone.utc)
    cert_path, key_path = folder / CERT_NAME, folder / KEY_NAME
    folder.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(folder, 0o700)
    except OSError:
        pass

    if cert_path.is_file() and key_path.is_file():
        try:
            covered = set(_cert_names(_load(cert_path)))
            if check_pair(cert_path, key_path, now) > RENEW_BEFORE_DAYS and all(name in covered for name in wanted):
                return cert_path, key_path, False
        except TlsError:
            pass   # unreadable or broken: make a new one below

    key = None
    if key_path.is_file():
        try:
            key = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
        except (ValueError, TypeError, OSError):
            key = None
    if key is None:
        key = ec.generate_private_key(ec.SECP256R1())
        _write_private(key_path, key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))

    alt = []
    for name in wanted:
        try:
            alt.append(x509.IPAddress(ipaddress.ip_address(name)))
        except ValueError:
            alt.append(x509.DNSName(name))
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Bublex (self-signed)"), x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Bublex")])
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject).issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=VALID_DAYS))
        .add_extension(x509.SubjectAlternativeName(alt), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.KeyUsage(digital_signature=True, key_encipherment=False, content_commitment=False, data_encipherment=False,
                                     key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .sign(key, hashes.SHA256())
    )
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    os.chmod(cert_path, 0o644)
    return cert_path, key_path, True


# ------------------------------------------------------------------ for the start-up

def prepare() -> Optional[Tuple[str, str, str]]:
    """``(cert, key, note)`` for the server, or None for plain HTTP. Raises ``TlsError`` with the reason."""
    kind = mode()
    if kind == "off":
        return None
    if kind == "files":
        cert, key = (os.getenv("BUBLEX_TLS_CERT") or "").strip(), (os.getenv("BUBLEX_TLS_KEY") or "").strip()
        # The entrypoint hands the server private copies; messages name the files the owner knows.
        shown_cert = (os.getenv("BUBLEX_TLS_CERT_SOURCE") or "").strip() or cert
        shown_key = (os.getenv("BUBLEX_TLS_KEY_SOURCE") or "").strip() or key
        try:
            left = check_pair(Path(cert), Path(key))
        except TlsError as exc:
            text = str(exc)
            if cert and shown_cert != cert:
                text = text.replace(cert, shown_cert)
            if key and shown_key != key:
                text = text.replace(key, shown_key)
            raise TlsError(text) from exc
        note = f"HTTPS with your certificate {shown_cert} (valid for {left} more day(s))."
        if left <= RENEW_BEFORE_DAYS:
            note += " It runs out soon: renew it and restart Bublex."
        return cert, key, note
    cert_path, key_path, made = ensure_self_signed()
    note = (f"HTTPS with a self-signed certificate for {', '.join(names())}{' (new)' if made else ''}. "
            f"The browser will warn once; compare its SHA-256 fingerprint with: {fingerprint(cert_path)}")
    return str(cert_path), str(key_path), note
