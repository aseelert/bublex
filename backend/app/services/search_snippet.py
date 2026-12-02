"""
Search result helpers: query terms, matched terms and the passage shown under a hit.

Pure functions (no database), used by ``app/api/search.py`` and the MCP search tool.

- ``query_terms("How did Harbor price it?")`` -> ``["harbor", "price"]`` (lower case,
  punctuation stripped, one-letter words and filler words such as "how", "did", "it" dropped,
  duplicates removed, order kept; a query made only of filler words keeps them).
- ``matched_terms(terms, title, content, tags)`` -> the terms found in any of them.
- ``make_snippet(text, terms)`` -> about 240 characters around the first hit, with "…" where
  text was cut; the start of the text when no term occurs (a meaning-only hit).
"""
import re
from typing import Iterable, List

from app.services.fts_service import STOPWORDS

# Short filler words the FTS list leaves out (it ignores words under three characters anyway).
_SHORT_FILLER = frozenset("a an am as at be by do if in is it me my no of on or so to up us we im zu da du er es ja".split())
SNIPPET_WIDTH = 240
_WORD = re.compile(r"[\w][\w\-.]*", re.UNICODE)
_MD_NOISE = re.compile(r"^\s{0,3}(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s?)", re.MULTILINE)
# The same markers inside already flattened text (vector chunks), plus task boxes.
_MD_INLINE = re.compile(r"(?:(?<=\s)|^)(?:#{1,6}|[-*+](?=\s\[[ xX]\]))\s+|\[[ xX]\]\s*")


def query_terms(query: str) -> List[str]:
    """Lower-case search words of a query, punctuation stripped, in order, without duplicates."""
    seen: List[str] = []
    for match in _WORD.finditer((query or "").lower()):
        word = match.group(0).strip(".-")
        if len(word) >= 2 and word not in seen:
            seen.append(word)
    useful = [w for w in seen if w not in STOPWORDS and w not in _SHORT_FILLER]
    return useful or seen


def matched_terms(terms: Iterable[str], *texts: str, tags: Iterable[str] = ()) -> List[str]:
    """The terms that occur (as substrings, case-insensitive) in any text or tag."""
    haystack = "\n".join(t or "" for t in texts).lower() + "\n" + "\n".join(tags).lower()
    return [term for term in terms if term in haystack]


def _flatten(text: str) -> str:
    """One line of plain-ish text: markdown list/heading markers removed, whitespace collapsed."""
    text = _MD_NOISE.sub("", text or "")
    text = _MD_INLINE.sub("", text)
    return re.sub(r"\s+", " ", text).strip()


def make_snippet(text: str, terms: Iterable[str], width: int = SNIPPET_WIDTH) -> str:
    """About ``width`` characters around the earliest term hit, cut at word boundaries."""
    flat = _flatten(text)
    if not flat:
        return ""
    lower = flat.lower()
    hits = [lower.find(term) for term in terms if term and lower.find(term) >= 0]
    if not hits or len(flat) <= width:
        return flat if len(flat) <= width else flat[:width].rsplit(" ", 1)[0] + " …"
    first = min(hits)
    start = max(0, first - width // 3)
    if start > 0:  # begin on a word boundary
        space = flat.rfind(" ", 0, start)
        start = space + 1 if space >= 0 and start - space < 30 else start
    end = min(len(flat), start + width)
    if end < len(flat):
        space = flat.rfind(" ", start, end)
        end = space if space > first else end
    return ("… " if start > 0 else "") + flat[start:end].strip() + (" …" if end < len(flat) else "")
