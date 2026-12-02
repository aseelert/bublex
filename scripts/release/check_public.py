#!/usr/bin/env python3
"""Scan the files of the repository for things that must not be published.

Usage:
    python3 scripts/release/check_public.py [NAMES_FILE ...]

Each NAMES_FILE holds one name per line (accounts, people). The files are read
from the path you give and are never copied into the repository.

Checks (all files that git tracks or would add, i.e. ignored files are skipped):
  a) every name from the given name files (case-insensitive, whole words)
  b) ibm.com hosts
  c) key / token patterns
  d) e-mail addresses outside example domains

Exit code 0 = clean, 1 = findings.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKIP_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".icns", ".woff", ".woff2", ".ttf",
                 ".pdf", ".zip", ".gz", ".db", ".sqlite", ".svg", ".webp", ".mp4", ".mov"}
SKIP_FILES = {"package-lock.json", "check_public.py", "mermaid.min.js"}  # vendored library
OK_EMAIL_DOMAINS = {"example.com", "example.org", "example.net", "example.de", "acme.test",
                    "acme.example", "localhost", "noreply.github.com", "users.noreply.github.com",
                    "anthropic.com", "github.com", "domain.com", "email.com", "test.com", "your.email", "company.com",
                    "acme.com", "x.org", "x.io", "b.com", "word.word", "domain.tld", "company.co.uk"}
# obviously fake values used by tests and docs
FAKE_SECRET = re.compile(r"abcdefghijklmnop|Very-Secret-Pass|0123456789|example|dummy|fake", re.I)
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
IBM_RE = re.compile(r"(?i)[a-z0-9.-]*\bibm\.com\b")
KEY_RES = [
    ("private key block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b")),
    ("API key (sk-...)", re.compile(r"\bsk-[A-Za-z0-9_-]{24,}\b")),
    ("Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}\b")),
    ("bearer/secret assignment", re.compile(
        r"(?i)\b(api[_-]?key|secret|token|passw(?:or)?d)\b\s*[:=]\s*[\"'][A-Za-z0-9+/_\-]{24,}[\"']")),
]


# "General Activities" is the product's built-in default account; the owner's name is allowed in the app credit.
GENERIC_NAMES = {"general activities"}
CREDIT_NAME = "alexander seelert"
CREDIT_LINE = re.compile(r"(?i)made by|site_author|credit")


def load_names(paths: list[str]) -> list[tuple[str, re.Pattern]]:
    names: set[str] = set()
    for p in paths:
        for line in Path(p).read_text(encoding="utf-8").splitlines():
            n = line.strip()
            if len(n) >= 3:
                names.add(n)
    out = []
    for n in sorted(names):
        pat = r"(?<![\w])" + re.escape(n).replace(r"\ ", r"\s+") + r"(?![\w])"
        out.append((n, re.compile(pat, re.IGNORECASE)))
    return out


def files() -> list[Path]:
    res = subprocess.run(["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=ROOT,
                         capture_output=True, check=True)
    out = []
    for raw in res.stdout.split(b"\0"):
        if not raw:
            continue
        p = ROOT / raw.decode("utf-8")
        if p.is_file() and not p.is_symlink() and p.suffix.lower() not in SKIP_SUFFIXES \
                and p.name not in SKIP_FILES:
            out.append(p)
    return out


def main(argv: list[str]) -> int:
    names = load_names(argv[1:])
    findings: list[str] = []
    paths = files()
    for p in paths:
        rel = p.relative_to(ROOT)
        try:
            data = p.read_bytes()
        except OSError:
            continue
        if b"\0" in data[:4096]:
            findings.append(f"{rel}: binary file (not scanned) - check it by hand")
            continue
        text = data.decode("utf-8", errors="replace")
        for n, pat in names:
            if n.lower() in GENERIC_NAMES:
                continue
            for m in pat.finditer(text):
                ls = text.rfind("\n", 0, m.start()) + 1
                le = text.find("\n", m.end())
                if n.lower() == CREDIT_NAME and CREDIT_LINE.search(text[ls:le if le >= 0 else len(text)]):
                    continue
                line = text.count("\n", 0, m.start()) + 1
                findings.append(f"{rel}:{line}: name '{n}'")
                break
        for m in IBM_RE.finditer(text):
            if text.startswith("/data/dtd/", m.end()):  # the legacy HTML doctype URL inside bundled parsers
                continue
            findings.append(f"{rel}:{text.count(chr(10), 0, m.start()) + 1}: ibm.com host '{m.group(0)}'")
        for label, pat in KEY_RES:
            for m in pat.finditer(text):
                if FAKE_SECRET.search(m.group(0)):
                    continue
                findings.append(f"{rel}:{text.count(chr(10), 0, m.start()) + 1}: {label}")
                break
        for m in EMAIL_RE.finditer(text):
            dom = m.group(1).lower()
            if dom in OK_EMAIL_DOMAINS or dom.endswith((".example", ".test", ".invalid", ".local")):
                continue
            if re.fullmatch(r"[\d.]+", dom):  # package@version, e.g. python@3.11
                continue
            if re.search(r"\.(png|jpe?g|svg|css|js|ts|tsx|json|gif|webp)$", dom):
                continue
            findings.append(f"{rel}:{text.count(chr(10), 0, m.start()) + 1}: e-mail '{m.group(0)}'")
    for f in findings:
        print(f)
    print(f"\n{len(paths)} files scanned, {len(names)} names, {len(findings)} findings")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
