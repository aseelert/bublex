#!/usr/bin/env python3
"""Release helpers used by .github/workflows/release.yml (and runnable by hand).

    python3 scripts/release/finish_release.py check   2.1.0           # version.py and package.json say 2.1.0
    python3 scripts/release/finish_release.py notes   2.1.0 out.md    # the changelog section of 2.1.0 -> out.md
    python3 scripts/release/finish_release.py formula v2.1.0 <full sha>  # point Formula/bublex.rb at the tag

A release is cut on `main` (see CLAUDE.md section 8): the changelog section `## [X.Y.Z]` exists and
`BACKEND_VERSION` is X.Y.Z. Pushing the tag `vX.Y.Z` then runs the workflow, which checks this, writes the
GitHub release from the changelog and commits the formula change, so a Homebrew install sees the release.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")


def _fail(msg: str) -> None:
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(1)


def check(version: str) -> None:
    if not VERSION_RE.match(version):
        _fail(f"'{version}' is not X.Y.Z")
    backend = re.search(r'^BACKEND_VERSION = "([^"]+)"', (ROOT / "backend/app/version.py").read_text(), re.M)
    frontend = json.loads((ROOT / "frontend/package.json").read_text()).get("version")
    problems = []
    if not backend or backend.group(1) != version:
        problems.append(f"backend/app/version.py has {backend.group(1) if backend else '?'}")
    if frontend != version:
        problems.append(f"frontend/package.json has {frontend}")
    if not section(version):
        problems.append(f"docs/changelog.md has no '## [{version}]' section")
    if problems:
        _fail(f"release {version} is not prepared: " + "; ".join(problems))
    print(f"release {version}: versions and changelog match")


def section(version: str) -> str:
    """The text of the changelog section `## [version]` (without its heading), or ''."""
    text = (ROOT / "docs/changelog.md").read_text()
    m = re.search(rf"^## \[{re.escape(version)}\][^\n]*\n(.*?)(?=^## \[|\Z)", text, re.M | re.S)
    return m.group(1).strip().rstrip("-").strip() if m else ""


def notes(version: str, out: str) -> None:
    body = section(version)
    if not body:
        _fail(f"no changelog section for {version}")
    Path(out).write_text(body + "\n\nInstall or upgrade: `brew update && brew upgrade bublex`, or `git pull` and "
                         "`./scripts/bublex.sh restart` in a clone. Full changelog: docs/changelog.md\n")
    print(f"wrote {out} ({len(body)} characters)")


def formula(tag: str, sha: str) -> None:
    if not re.match(r"^v\d+\.\d+\.\d+$", tag) or not re.match(r"^[0-9a-f]{40}$", sha):
        _fail("usage: formula vX.Y.Z <full 40-character commit>")
    path = ROOT / "Formula/bublex.rb"
    text = path.read_text()
    new = re.sub(r'(tag:\s+)"[^"]*"', rf'\g<1>"{tag}"', text, count=1)
    new = re.sub(r'(revision:\s+)"[^"]*"', rf'\g<1>"{sha}"', new, count=1)
    if new == text:
        print(f"Formula/bublex.rb already points at {tag}")
        return
    path.write_text(new)
    print(f"Formula/bublex.rb now points at {tag} ({sha[:7]})")


if __name__ == "__main__":
    cmd, *args = sys.argv[1:] or ["help"]
    if cmd == "check" and len(args) == 1:
        check(args[0])
    elif cmd == "notes" and len(args) == 2:
        notes(*args)
    elif cmd == "formula" and len(args) == 2:
        formula(*args)
    else:
        print(__doc__)
        sys.exit(2)
