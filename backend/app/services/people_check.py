"""Check the people a local model names in a playbook answer against the org chart and the account's contacts.

A small model given a few hundred org chart lines sometimes writes a person with the unit and title of somebody else,
or a name that is in none of the sources. Wherever the answer writes "Name (unit · title)", the unit and title are
replaced by the real ones, and a name that is in no source is marked. Reasons the model gives ("attended the
webinar") cannot be checked this way and are left as written.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Dict, Iterable, List, Optional, Tuple

NOT_FOUND = "⚠ not in your org chart or contacts"
_HONORIFIC = re.compile(r"^(?:dr|prof|mr|mrs|ms)\.?$", re.I)
# Two to four capitalised words (the first may be an initial such as "S."), optionally after Dr./Prof., right
# before an opening parenthesis; markdown emphasis around the name (**Name** (…)) is allowed.
_NAME_BEFORE_PAREN = re.compile(
    r"((?:(?:Dr|Prof)\.\s+)?(?:[A-ZÄÖÜ]\.|[A-ZÄÖÜ][\w'’\-]+)(?:\s+(?:\([^()\s]+\)\s+)?[A-ZÄÖÜ][\w'’\-]+){1,3})[*_]{0,2}\s*\(")


def _fold(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def name_key(name: str) -> str:
    """First and last name, folded: 'Dr. Murat Caliskan' and 'Murat Caliskan' give the same key."""
    words = [w for w in re.split(r"\s+", re.sub(r"\([^)]*\)", " ", name).strip()) if w and not _HONORIFIC.match(w)]
    return f"{_fold(words[0])} {_fold(words[-1])}" if len(words) >= 2 else ""


def _closing(text: str, start: int) -> Optional[int]:
    """Index of the parenthesis closing the one at start, or None."""
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                return i
    return None


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", _fold(text)).strip(" .")


def _agrees(claimed: str, real: str) -> bool:
    """The unit must be the same; the title written may be shortened but must be part of the real one."""
    c_unit, _, c_title = (s.strip() for s in claimed.partition("·"))
    r_unit, _, r_title = (s.strip() for s in real.partition("·"))
    if _norm(c_unit) != _norm(r_unit):
        return False
    return not c_title or not r_title or _norm(c_title) in _norm(r_title) or _norm(r_title) in _norm(c_title)


def directory(org: Iterable[Dict[str, str]], contacts: Iterable[Dict[str, str]]) -> Dict[str, str]:
    """name key → "unit · title" from the org chart, then contacts (their title field already reads "unit · title")."""
    out: Dict[str, str] = {}
    for p in org:
        key = name_key(p.get("name", ""))
        if key and key not in out:
            out[key] = " · ".join(s for s in (p.get("unit", ""), p.get("title", "")) if s)
    for c in contacts:
        key = name_key(c.get("name", ""))
        if key and key not in out:
            out[key] = c.get("title", "") or ""
    return out


def lookup(known: Dict[str, str], key: str) -> Optional[str]:
    """The entry for a name key; "s. kasischke" finds "stephan kasischke" when only one known name fits."""
    if key in known:
        return known[key]
    first, _, last = key.partition(" ")
    if len(first.rstrip(".")) == 1:
        hits = [k for k in known if k.endswith(f" {last}") and k.startswith(first[0])]
        if len(hits) == 1:
            return known[hits[0]]
    return None


def verify_people(output: str, known: Dict[str, str], others: Iterable[str] = ()) -> Tuple[str, List[Dict[str, str]]]:
    """Correct "Name (unit · title)" in output against known; mark names found nowhere.

    others are names that are fine without a unit (the account team). Returns the checked text and one entry per change.
    """
    skip = {name_key(n) for n in others}
    changes: List[Dict[str, str]] = []
    parts: List[str] = []
    pos = 0
    for m in _NAME_BEFORE_PAREN.finditer(output):
        if m.start() < pos:
            continue
        open_at = m.end() - 1
        close_at = _closing(output, open_at)
        if close_at is None:
            continue
        claimed = output[open_at + 1:close_at]
        if "·" not in claimed:  # "(recent engagement)" is not a unit and title
            continue
        name, key = m.group(1), name_key(m.group(1))
        if not key or key in skip:
            continue
        real = lookup(known, key)
        if real is None:
            parts.append(output[pos:close_at + 1] + f" {NOT_FOUND}")
            changes.append({"name": name, "kind": "not_found", "claimed": claimed})
        elif real and not _agrees(claimed, real):
            parts.append(output[pos:open_at + 1] + real + ")")
            changes.append({"name": name, "kind": "corrected", "claimed": claimed, "real": real})
        else:
            continue
        pos = close_at + 1
    parts.append(output[pos:])
    return "".join(parts), changes


def footnote(changes: List[Dict[str, str]]) -> str:
    """One line under the answer saying what the check changed; empty when nothing changed."""
    fixed = [c["name"] for c in changes if c["kind"] == "corrected"]
    missing = [c["name"] for c in changes if c["kind"] == "not_found"]
    bits = []
    if fixed:
        bits.append(f"unit and title corrected from the org chart for {', '.join(fixed)}")
    if missing:
        bits.append(f"not found in your org chart or contacts: {', '.join(missing)}")
    return f"\n\n_Checked by Bublex: {'; '.join(bits)}. Reasons given by the model are not checked._" if bits else ""
