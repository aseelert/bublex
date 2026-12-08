"""Guards around the chat answer (A7): the no-context path, the answer language and the citation check.

- ``no_context_answer``: when retrieval finds nothing the chat answers with a fixed sentence and never calls the
  model, so it cannot invent an answer from general knowledge.
- ``answer_language``: the model answers in the language of the question. Only an explicit override (the
  ``answer_language`` field of the chat request, or ``BUBLEX_ANSWER_LANGUAGE`` = ``de`` / ``en``) forces one.
- ``check_citations``: ``[Note 12]`` markers in the answer must point to a note that was retrieved; others are
  removed and reported.
"""
from __future__ import annotations

import re
from typing import Iterable, List, Optional, Tuple

from app import branding

NO_CONTEXT = {
    "en": "I found nothing about that in the available notes. Try other search terms, or check that notes exist and are indexed.",
    "de": "Dazu habe ich in den vorhandenen Notizen nichts gefunden. Versuche andere Suchbegriffe oder prüfe, ob Notizen vorhanden und indexiert sind.",
}
LANGUAGE_INSTRUCTION = {"de": "Antworte auf Deutsch.", "en": "Respond in English."}
_CITATION = re.compile(r"\[Note\s+(\d+)\]")


def normalize_language(value: Optional[str]) -> Optional[str]:
    """'de' or 'en' for an explicit choice, None for anything else (including 'auto')."""
    value = (value or "").strip().lower()
    return value if value in LANGUAGE_INSTRUCTION else None


def answer_language(requested: Optional[str] = None) -> Optional[str]:
    """The forced answer language: the request's choice, else ``BUBLEX_ANSWER_LANGUAGE``, else None (answer in the question's language)."""
    return normalize_language(requested) or normalize_language(branding.env("ANSWER_LANGUAGE"))


def no_context_answer(language: str) -> str:
    return NO_CONTEXT.get(language, NO_CONTEXT["en"])


def check_citations(text: str, retrieved_note_ids: Iterable[int]) -> Tuple[str, List[int]]:
    """Remove ``[Note N]`` markers whose id was not retrieved. Returns the cleaned text and the dropped ids."""
    allowed = {int(i) for i in retrieved_note_ids if i is not None}
    dropped: List[int] = []

    def _keep(match: "re.Match[str]") -> str:
        note_id = int(match.group(1))
        if note_id in allowed:
            return match.group(0)
        dropped.append(note_id)
        return ""

    cleaned = _CITATION.sub(_keep, text or "")
    if dropped:
        cleaned = re.sub(r"[ \t]+([.,;:!?])", r"\1", re.sub(r"[ \t]{2,}", " ", cleaned))
    return cleaned, dropped
