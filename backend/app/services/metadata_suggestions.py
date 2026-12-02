"""Rule-based tag, keyword and entity suggestions for a note (BL-018).

Nothing here changes data and nothing leaves the machine: it only compares the note text with
records that already exist (product highlights, tags used on other notes, people, customer
contacts) and returns what *could* be added. The user accepts each suggestion in the UI; an MCP
client gets the same list from ``bublex_suggest_note_metadata`` and applies it through the
normal ``update_note`` tool.

Matching ignores case and accents ("Hümpel" == "huempel") and only matches whole words, so
"Orbit2" does not match inside "Orbit2x" and "ann" does not match inside "Anna".
"""
from __future__ import annotations

import re
import unicodedata
from collections import Counter
from typing import Any, Dict, Iterable, List, Optional, Sequence

from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.customer import Customer as CustomerModel
from app.models.note import NoteTag
from app.models.person import Person as PersonModel
from app.models.product_highlight import ProductHighlight

MAX_TAGS = 12
MAX_KEYWORDS = 5
MAX_ENTITIES = 10
MIN_FIRST_NAME_LENGTH = 4
MAX_TEXT_LENGTH = 60_000

_STOPWORDS = frozenset(
    """
    about above after again against also although always because been before being between both could
    during each from have having here into just more most much only other over same should since some
    such than that their them then there these they this those through under until very were what when
    where which while will with without would your
    aber alle allem allen aller alles also andere anderen auch auf aus bei beim bereits bitte damit dann
    dass dazu dein deine dem den denn der des die dies diese diesem diesen dieser doch durch eine einem
    einen einer eines einige noch euch fuer für gegen gibt habe haben hatte hier hinter immer ihre ihrem
    ihren ihrer ihres jetzt kann kein keine koennen können machen mehr mein meine muss müssen nach nicht
    noch nur oder ohne schon sein seine sich sind soll sollen sowie über unter viel vom von vor waere war
    waren warum weil wenn werden wie wieder wird wir wird wurde wurden zum zur zwischen
    """.split()
)


def fold(text: str) -> str:
    """Lowercase, accent-free form (German umlauts become ae/oe/ue) used for all comparisons."""
    lowered = (text or "").casefold().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return "".join(ch for ch in unicodedata.normalize("NFKD", lowered) if not unicodedata.combining(ch))


def _contains_phrase(folded_text: str, phrase: str) -> bool:
    folded = fold(phrase).strip()
    if not folded:
        return False
    return re.search(r"(?<![\w])" + re.escape(folded) + r"(?![\w])", folded_text) is not None


def _words(folded_text: str) -> List[str]:
    return re.findall(r"[a-z][a-z0-9\-]{3,}", folded_text)


def extract_keywords(folded_text: str, exclude: Iterable[str] = (), limit: int = MAX_KEYWORDS) -> List[str]:
    """Most frequent meaningful words (appearing at least twice), for tag ideas."""
    skip = {fold(e) for e in exclude}
    counts = Counter(w for w in _words(folded_text) if w not in _STOPWORDS and not w.isdigit())
    ranked = sorted(((n, w) for w, n in counts.items() if n >= 2 and w not in skip), key=lambda item: (-item[0], item[1]))
    return [w for _, w in ranked[:limit]]


def suggest_metadata(
    db: Session,
    *,
    title: Optional[str] = None,
    content: Optional[str] = None,
    tags: Sequence[str] = (),
    person_ids: Sequence[int] = (),
    customer_ids: Sequence[int] = (),
    account_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Return suggestions not yet on the note: ``{"tags": [...], "people": [...], "customers": [...]}``.

    Tag rows carry ``source``: ``product`` / ``competitor`` (product highlights dictionary),
    ``existing_tag`` (a tag already used on other notes) or ``keyword`` (frequent word).
    Entity rows carry ``match``: ``name`` (full name found) or ``first_name`` (only a first name
    that is unique among the records, so a weaker match).

    With ``account_id`` people and customers are limited to that account's team and contacts,
    like the pickers in the note editor. Without it every record is considered.
    """
    text = f"{title or ''}\n{(content or '')[:MAX_TEXT_LENGTH]}"
    folded = fold(text)
    have_tags = {fold(t) for t in tags}
    have_people = set(person_ids)
    have_customers = set(customer_ids)

    suggestions: List[Dict[str, Any]] = []
    seen = set(have_tags)

    def add_tag(value: str, source: str) -> None:
        key = fold(value)
        if key and key not in seen:
            seen.add(key)
            suggestions.append({"tag": value, "source": source})

    for highlight in db.query(ProductHighlight).order_by(ProductHighlight.product_name).all():
        if _contains_phrase(folded, highlight.product_name):
            add_tag(highlight.product_name, "competitor" if highlight.is_competitor else "product")

    for (name,) in db.query(NoteTag.tag_name).distinct().all():
        if name and _contains_phrase(folded, name):
            add_tag(name, "existing_tag")

    product_like = [s["tag"] for s in suggestions]
    people_q, customers_q = db.query(PersonModel), db.query(CustomerModel)
    if account_id is not None:
        people_q = people_q.filter(PersonModel.accounts.any(AccountModel.id == account_id))
        customers_q = customers_q.filter(CustomerModel.accounts.any(AccountModel.id == account_id))
    people = _match_entities(people_q.all(), folded, have_people)
    customers = _match_entities(customers_q.all(), folded, have_customers)
    entity_names = [e["name"] for e in people + customers]
    for word in extract_keywords(folded, exclude=[*product_like, *have_tags, *entity_names, *(n for e in entity_names for n in e.split())]):
        add_tag(word, "keyword")

    return {
        "tags": suggestions[:MAX_TAGS + MAX_KEYWORDS],
        "people": people[:MAX_ENTITIES],
        "customers": customers[:MAX_ENTITIES],
    }


def _match_entities(rows: Sequence[Any], folded_text: str, already: set) -> List[Dict[str, Any]]:
    first_name_counts = Counter(fold(r.name).split()[0] for r in rows if (r.name or "").strip())
    found: List[Dict[str, Any]] = []
    for row in rows:
        if row.id in already or not (row.name or "").strip():
            continue
        if _contains_phrase(folded_text, row.name):
            found.append({"id": row.id, "name": row.name, "match": "name"})
            continue
        first = fold(row.name).split()[0]
        if len(first) >= MIN_FIRST_NAME_LENGTH and first_name_counts[first] == 1 and _contains_phrase(folded_text, first):
            found.append({"id": row.id, "name": row.name, "match": "first_name"})
    found.sort(key=lambda e: (e["match"] != "name", e["name"].casefold()))
    return found
