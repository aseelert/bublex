#!/usr/bin/env python3
"""
Sign Bublex sponsor tokens (maintainer tool).

A sponsor token is a compact signed text (``header.payload.signature``, Ed25519). Bublex checks the signature with
the public key built into ``backend/app/sponsor.py``; only the holder of the private key can make a token. The
private key is NEVER stored in this repository: keep it in a password manager and on the token page only.

    # once: make a key pair; the private key goes to the file, the public key is printed
    backend/venv/bin/python scripts/sponsor/sign_token.py keygen --out ~/.config/bublex-sponsor/signing-key.pem

    # a token for a GitHub user
    backend/venv/bin/python scripts/sponsor/sign_token.py sign --key ~/.config/bublex-sponsor/signing-key.pem \
        --sub octocat --plan friend

Plans and their default validity: ``monthly`` 40 days (renewed by the token page), ``yearly`` 365 days,
``lifetime`` no end, ``friend`` and ``contributor`` 365 days (renewed by the token page). ``--days`` overrides it.
"""
import argparse
import base64
import json
import os
import sys
import time
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

ISSUER = "bublex-sponsor"
PLAN_DAYS = {"monthly": 40, "yearly": 365, "lifetime": None, "friend": 365, "contributor": 365}
RENEWED_PLANS = {"monthly", "friend", "contributor"}  # the token page hands out a fresh token while the grant lasts


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def public_key_text(key: Ed25519PrivateKey) -> str:
    raw = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return _b64(raw)


def sign(key: Ed25519PrivateKey, key_id: str, subject: str, plan: str, days=None, now=None) -> str:
    if plan not in PLAN_DAYS:
        raise ValueError(f"unknown plan {plan!r}; use one of {', '.join(PLAN_DAYS)}")
    now = int(now if now is not None else time.time())
    days = PLAN_DAYS[plan] if days is None else days
    payload = {"iss": ISSUER, "sub": subject, "plan": plan, "iat": now, "renew": plan in RENEWED_PLANS}
    if days is not None:
        payload["exp"] = now + int(days) * 86400
    header = {"alg": "EdDSA", "typ": "JWT", "kid": key_id}
    signing_input = _b64(json.dumps(header, separators=(",", ":")).encode()) + "." + _b64(json.dumps(payload, separators=(",", ":")).encode())
    return signing_input + "." + _b64(key.sign(signing_input.encode()))


def _load(path: str) -> Ed25519PrivateKey:
    key = serialization.load_pem_private_key(Path(path).expanduser().read_bytes(), password=None)
    if not isinstance(key, Ed25519PrivateKey):
        raise SystemExit("The key file does not hold an Ed25519 private key.")
    return key


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    gen = sub.add_parser("keygen", help="make a key pair; never overwrites a file")
    gen.add_argument("--out", required=True)
    one = sub.add_parser("sign", help="print a token")
    one.add_argument("--key", required=True, help="private key file (PEM)")
    one.add_argument("--kid", default=None, help="key id; default: the one in backend/app/sponsor.py that matches the key")
    one.add_argument("--sub", required=True, help="GitHub user name (or another name shown as 'licensed to')")
    one.add_argument("--plan", required=True, choices=sorted(PLAN_DAYS))
    one.add_argument("--days", type=int, default=None, help="validity in days (default: by plan)")
    pub = sub.add_parser("public", help="print the public key of a private key file")
    pub.add_argument("--key", required=True)
    args = parser.parse_args()

    if args.command == "keygen":
        out = Path(args.out).expanduser()
        if out.exists():
            raise SystemExit(f"{out} exists; a signing key is never overwritten.")
        out.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(out.parent, 0o700)
        key = Ed25519PrivateKey.generate()
        pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(pem)
        print(public_key_text(key))
        return 0
    key = _load(args.key)
    if args.command == "public":
        print(public_key_text(key))
        return 0
    kid = args.kid
    if kid is None:
        sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
        from app import sponsor  # noqa: E402

        mine = public_key_text(key)
        kid = next((k for k, v in sponsor.PUBLIC_KEYS.items() if v == mine), None)
        if kid is None:
            raise SystemExit("This key is not one of the public keys in backend/app/sponsor.py; pass --kid.")
    print(sign(key, kid, args.sub, args.plan, args.days))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
