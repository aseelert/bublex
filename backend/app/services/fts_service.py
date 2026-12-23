"""
SQLite FTS5 index over notes
============================

Keyword (bm25) search over note title, content and tags, used by the "hybrid" search mode.

Table ``notes_fts(title, content, tags)`` is a regular FTS5 table whose rowid is the note id.
It is *not* an external-content table: the ``tags`` column is an aggregate of the ``note_tags``
rows, which a single content table cannot provide. The index is kept in sync by SQL triggers on
``notes`` and ``note_tags``, so every write path (REST, MCP, CSV import, raw SQL) is covered
without touching application code. Migration ``0013`` creates it and backfills existing notes;
``rebuild_fts()`` repairs drift (admin endpoint ``POST /api/admin/search/rebuild-fts``).

Tokenizer: ``trigram`` (case-insensitive, diacritics removed where SQLite supports it).
    - German compounds: "Migration" finds "Datenbankmigration" because trigram matches any
      substring of three or more characters, which also covers prefix queries.
    - Dotted product names: "nimbus.data" is indexed and queried verbatim (punctuation is part
      of the trigrams), and "nimbus data" still finds it because each word is matched as a
      substring.
    Terms shorter than three characters cannot be matched; when nothing usable is left in the
    query, ``fts_search`` returns ``None`` so callers fall back to LIKE matching.

Query semantics: every usable word is OR-ed together and ranked by bm25 (title weighted over
tags over content), so natural-language questions still return the notes sharing the most
distinctive words; common question words are dropped.

If the SQLite build has no FTS5/trigram support the migration is a no-op and ``fts_search``
returns ``None`` (search degrades to the LIKE fallback instead of failing). Because the migration
is recorded as applied either way, ``ensure_fts_at_startup`` re-checks on every start: a database
migrated on a build without FTS5 gets its index as soon as the build supports it. ``fts_status``
describes the state for the admin/health output.

A database made on a newer SQLite can carry a tokenizer this build cannot construct (``remove_diacritics``
needs 3.45; Debian bookworm and the official Docker image have 3.40): every read of ``notes_fts`` and every
note write (through the triggers) then fails with "error in tokenizer constructor", and even ``DROP TABLE``
fails. ``drop_unreadable_fts`` removes such an index (schema entry, internal tables, triggers) before the
migrations run, and ``ensure_fts`` rebuilds it with the best tokenizer this build has. The index is derived
from the notes, so no note data is touched.

Index content is *cleaned* first (``clean_for_index``): inline ``data:`` URIs (base64 images), very
long unbroken tokens and control characters are dropped, otherwise one pasted screenshot would add
megabytes of useless trigrams. ``rebuild_fts`` and the ORM hook (``sync_note_content``) use the same
cleaning; the SQL trigger only blanks content that contains ``data:`` and the hook re-indexes it
cleaned right after, so raw-SQL writes of such notes stay title-only until ``rebuild_fts`` runs.
"""
import json
import logging
import re
import string
from typing import Iterable, List, Optional, Tuple

from sqlalchemy import bindparam, text
from sqlalchemy.exc import OperationalError

logger = logging.getLogger(__name__)

FTS_TABLE = "notes_fts"

# remove_diacritics for trigram needs SQLite >= 3.45; fall back to plain trigram on older builds.
_TOKENIZERS = ("trigram case_sensitive 0 remove_diacritics 1", "trigram case_sensitive 0")

_TAGS_OF = "(SELECT group_concat(tag_name, ' ') FROM note_tags WHERE note_id = {note_id})"

# Content holding a data: URI is blanked by the trigger and indexed cleaned by sync_note_content.
_TRIGGER_CONTENT = "CASE WHEN instr(coalesce(new.content, ''), 'data:') > 0 THEN '' ELSE new.content END"

_TRIGGERS = {
    "notes_fts_ai": (
        "CREATE TRIGGER IF NOT EXISTS notes_fts_ai AFTER INSERT ON notes BEGIN "
        f"INSERT INTO notes_fts(rowid, title, content, tags) VALUES (new.id, new.title, {_TRIGGER_CONTENT}, ''); END"
    ),
    "notes_fts_au": (
        "CREATE TRIGGER IF NOT EXISTS notes_fts_au AFTER UPDATE OF title, content ON notes BEGIN "
        f"UPDATE notes_fts SET title = new.title, content = {_TRIGGER_CONTENT} WHERE rowid = new.id; END"
    ),
    "notes_fts_ad": (
        "CREATE TRIGGER IF NOT EXISTS notes_fts_ad AFTER DELETE ON notes BEGIN "
        "DELETE FROM notes_fts WHERE rowid = old.id; END"
    ),
    "note_tags_fts_ai": (
        "CREATE TRIGGER IF NOT EXISTS note_tags_fts_ai AFTER INSERT ON note_tags BEGIN "
        f"UPDATE notes_fts SET tags = {_TAGS_OF.format(note_id='new.note_id')} WHERE rowid = new.note_id; END"
    ),
    "note_tags_fts_ad": (
        "CREATE TRIGGER IF NOT EXISTS note_tags_fts_ad AFTER DELETE ON note_tags BEGIN "
        f"UPDATE notes_fts SET tags = {_TAGS_OF.format(note_id='old.note_id')} WHERE rowid = old.note_id; END"
    ),
    "note_tags_fts_au": (
        "CREATE TRIGGER IF NOT EXISTS note_tags_fts_au AFTER UPDATE ON note_tags BEGIN "
        f"UPDATE notes_fts SET tags = {_TAGS_OF.format(note_id='old.note_id')} WHERE rowid = old.note_id; "
        f"UPDATE notes_fts SET tags = {_TAGS_OF.format(note_id='new.note_id')} WHERE rowid = new.note_id; END"
    ),
}

# Question/filler words (en + de) that would otherwise match almost every note.
_STOPWORDS = frozenset(
    """
    the and for with what which who whom whose when where why how did does was were are has have had
    can could should would about from into over this that these those there their them they you your
    our not but all any one also than then very just more most some such only
    der die das den dem des ein eine einer einen und oder mit von zu zur zum fuer für ist sind war
    waren hat haben wurde wurden wie was wer wo wann warum welche welcher welches nicht auch noch
    aber bei nach auf aus als dass sich über uber
    """.split()
)
STOPWORDS = _STOPWORDS  # shared with app/services/search_snippet.py
_EDGE_PUNCTUATION = string.punctuation + "„“”‚‘’«»…"
_MAX_TERMS = 12


# ---------------------------------------------------------------- content cleaning

# Inline data URIs (``data:image/png;base64,....``, also svg+xml payloads) up to the next delimiter.
_DATA_URI = re.compile(r"data:[A-Za-z0-9.+-]+/[A-Za-z0-9.+-]+[^\s)\"'<>\]]*", re.IGNORECASE)
# Unbroken runs of base64/hex-like characters (raw base64 without a data: prefix, hashes, tokens).
_LONG_TOKEN = re.compile(r"[A-Za-z0-9+/=_-]{120,}")
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean_for_index(value: Optional[str]) -> str:
    """Text to index for a note body: no inline data URIs, no giant opaque tokens, no control chars."""
    if not value:
        return ""
    value = _DATA_URI.sub(" ", value)
    value = _LONG_TOKEN.sub(" ", value)
    return _CONTROL_CHARS.sub(" ", value)


# ---------------------------------------------------------------- availability

def _table_exists(conn, name: str) -> bool:
    return conn.execute(text("SELECT 1 FROM sqlite_master WHERE name = :n"), {"n": name}).first() is not None


def fts_exists(conn) -> bool:
    """True when the FTS table is present in this database."""
    try:
        return _table_exists(conn, FTS_TABLE)
    except OperationalError:
        return False


def fts_supported(conn) -> bool:
    """True when this SQLite build can create an FTS5 table with the trigram tokenizer."""
    try:
        conn.execute(text("CREATE VIRTUAL TABLE temp.notes_fts_probe USING fts5(x, tokenize = 'trigram')"))
    except OperationalError:
        return False
    try:
        conn.execute(text("DROP TABLE temp.notes_fts_probe"))
    except OperationalError:  # pragma: no cover - the probe table is temporary anyway
        pass
    return True


_SHADOW_TABLES = tuple(f"{FTS_TABLE}_{part}" for part in ("data", "idx", "content", "docsize", "config"))
# Errors that mean "this SQLite cannot open the table at all" (tokenizer or FTS5 module missing), as opposed to
# a busy or locked database, which must never cause the index to be dropped.
_UNREADABLE_MARKERS = ("tokenize", "no such module")


def _unreadable_reason(conn) -> Optional[str]:
    """The error when ``notes_fts`` exists but this SQLite cannot open it, else None."""
    if not fts_exists(conn):
        return None
    try:
        conn.execute(text(f"SELECT 1 FROM {FTS_TABLE} LIMIT 0"))
    except OperationalError as exc:
        message = str(getattr(exc, "orig", exc))
        if any(marker in message.lower() for marker in _UNREADABLE_MARKERS):
            return message
    return None


def drop_unreadable_fts(conn) -> bool:
    """Remove ``notes_fts`` when this SQLite build cannot open it (for example a tokenizer option written by a
    newer SQLite). Returns True when it was removed; ``ensure_fts`` then creates and fills it again.

    ``DROP TABLE`` cannot be used: it has to construct the tokenizer first and fails the same way. So the schema
    entry of the virtual table is deleted with ``writable_schema`` (the schema version is bumped so every
    connection reloads the schema), and its internal tables, now ordinary tables, are dropped. The sync triggers
    go too, so note writes keep working even when this build cannot create the index again. All in the caller's
    transaction; notes and tags are not touched.
    """
    reason = _unreadable_reason(conn)
    if reason is None:
        return False
    sqlite_version = conn.execute(text("SELECT sqlite_version()")).scalar()
    logger.warning(
        "The keyword index (%s) cannot be opened by SQLite %s (%s); it was probably made by a newer SQLite. "
        "Removing it so it is rebuilt from the notes (no note is changed).",
        FTS_TABLE, sqlite_version, reason,
    )
    schema_version = int(conn.execute(text("PRAGMA schema_version")).scalar() or 0)
    conn.execute(text("PRAGMA writable_schema = ON"))
    try:
        conn.execute(text("DELETE FROM sqlite_master WHERE type = 'table' AND name = :n"), {"n": FTS_TABLE})
        conn.execute(text(f"PRAGMA schema_version = {schema_version + 1}"))
    finally:
        conn.execute(text("PRAGMA writable_schema = OFF"))
    for table in _SHADOW_TABLES:
        conn.execute(text(f"DROP TABLE IF EXISTS {table}"))
    for trigger in _TRIGGERS:
        conn.execute(text(f"DROP TRIGGER IF EXISTS {trigger}"))
    return True


def drop_unreadable_fts_at_startup(engine) -> bool:
    """``drop_unreadable_fts`` in its own transaction, before the migrations run (a migration that writes notes
    would otherwise fail in the triggers). Never raises; ``ensure_fts_at_startup`` rebuilds the index later."""
    try:
        with engine.begin() as conn:
            return drop_unreadable_fts(conn)
    except Exception as exc:  # noqa: BLE001 - startup must go on; search falls back to LIKE matching
        logger.warning("Could not repair the keyword index: %s", exc)
        return False


def fts_status(conn) -> dict:
    """Describe the keyword index for the admin/health output. Never raises."""
    status = {
        "supported": False,
        "table_exists": False,
        "available": False,
        "triggers": 0,
        "expected_triggers": len(_TRIGGERS),
        "notes": 0,
        "indexed_notes": 0,
        "in_sync": False,
        "mode": "like_fallback",
    }
    try:
        status["supported"] = fts_supported(conn)
        if _table_exists(conn, "notes"):
            status["notes"] = conn.execute(text("SELECT count(*) FROM notes")).scalar() or 0
        status["table_exists"] = fts_exists(conn)
        status["triggers"] = conn.execute(
            text("SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND name IN :names").bindparams(
                bindparam("names", expanding=True)
            ),
            {"names": list(_TRIGGERS)},
        ).scalar() or 0
        if status["table_exists"]:
            status["indexed_notes"] = conn.execute(text(f"SELECT count(*) FROM {FTS_TABLE}")).scalar() or 0
            status["available"] = True
            status["mode"] = "fts5"
            status["in_sync"] = (
                status["indexed_notes"] == status["notes"] and status["triggers"] == status["expected_triggers"]
            )
        else:
            status["reason"] = (
                "index table missing; it is created on the next start" if status["supported"]
                else "this SQLite build lacks FTS5 with the trigram tokenizer"
            )
    except Exception as exc:  # noqa: BLE001 - a broken/unreadable index must not break the health output
        status["available"] = False
        status["mode"] = "like_fallback"
        status["error"] = str(exc)
    return status


def _sync_triggers(conn) -> None:
    """Create missing triggers and replace ones whose definition changed (e.g. older cleaning-less ones)."""
    existing = {
        name: sql
        for name, sql in conn.execute(text("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'")).fetchall()
    }
    for name, statement in _TRIGGERS.items():
        wanted = " ".join(statement.replace(" IF NOT EXISTS", "").split())
        if name in existing and " ".join((existing[name] or "").split()) == wanted:
            continue
        conn.execute(text(f"DROP TRIGGER IF EXISTS {name}"))
        conn.execute(text(statement))


def ensure_fts(conn) -> bool:
    """Create the FTS table and its sync triggers if missing; backfill when the table is new.

    Idempotent; also upgrades outdated trigger definitions. Returns False (and creates nothing)
    when the SQLite build lacks FTS5/trigram or the notes tables do not exist yet.
    """
    if not (_table_exists(conn, "notes") and _table_exists(conn, "note_tags")):
        return False
    drop_unreadable_fts(conn)  # an index this SQLite cannot open is removed here and created again below
    created = None
    if not _table_exists(conn, FTS_TABLE):
        for tokenizer in _TOKENIZERS:
            try:
                conn.execute(text(
                    f"CREATE VIRTUAL TABLE notes_fts USING fts5(title, content, tags, tokenize = '{tokenizer}')"
                ))
                created = tokenizer
                break
            except OperationalError as exc:
                logger.warning("FTS5 table creation with tokenizer '%s' failed: %s", tokenizer, exc)
        if not created:
            logger.warning("SQLite FTS5/trigram is unavailable; hybrid search will use LIKE matching")
            return False
    _sync_triggers(conn)
    if created:
        indexed = rebuild_fts(conn)
        logger.info("Built the keyword index for %d notes with tokenizer '%s'", indexed, created)
    return True


def ensure_fts_at_startup(engine) -> dict:
    """Create the keyword index if it is missing (migration 0013 is recorded as applied even on a SQLite
    build without FTS5, so this runs on every start). Never raises; returns ``fts_status``."""
    try:
        with engine.begin() as conn:
            ensure_fts(conn)
    except Exception as exc:  # noqa: BLE001 - search degrades to LIKE matching, startup must go on
        logger.warning("Could not ensure the FTS index: %s", exc)
    try:
        with engine.connect() as conn:
            status = fts_status(conn)
    except Exception as exc:  # noqa: BLE001
        status = {"available": False, "mode": "like_fallback", "error": str(exc)}
    if not status.get("available"):
        logger.warning(
            "Keyword search index unavailable (%s); using LIKE matching", status.get("reason") or status.get("error")
        )
    return status


def rebuild_fts(conn, batch_size: int = 500) -> int:
    """Re-index every note from scratch (with cleaned content). Returns the number of notes indexed."""
    conn.execute(text("DELETE FROM notes_fts"))
    last_id = -1
    while True:
        rows = conn.execute(
            text(
                f"SELECT n.id, n.title, n.content, {_TAGS_OF.format(note_id='n.id')} AS tags "
                "FROM notes n WHERE n.id > :last ORDER BY n.id LIMIT :limit"
            ),
            {"last": last_id, "limit": batch_size},
        ).fetchall()
        if not rows:
            break
        conn.execute(
            text("INSERT INTO notes_fts(rowid, title, content, tags) VALUES (:id, :title, :content, :tags)"),
            [
                {"id": r[0], "title": r[1] or "", "content": clean_for_index(r[2]), "tags": r[3] or ""}
                for r in rows
            ],
        )
        last_id = rows[-1][0]
    return conn.execute(text("SELECT count(*) FROM notes_fts")).scalar() or 0


def sync_note_content(connection, note_id: int, content: Optional[str]) -> None:
    """Index the cleaned content of one note. No-op when cleaning changes nothing (the trigger already
    indexed it as is) or when there is no FTS table (unsupported build)."""
    cleaned = clean_for_index(content)
    if cleaned == (content or ""):
        return
    try:
        connection.execute(
            text(f"UPDATE {FTS_TABLE} SET content = :content WHERE rowid = :id"), {"content": cleaned, "id": note_id}
        )
    except OperationalError:
        pass



_hooks_installed = False


def install_note_sync_hooks() -> None:
    """Register the ORM hooks that index cleaned note content (idempotent). Called from init_db()."""
    global _hooks_installed
    if _hooks_installed:
        return
    from sqlalchemy import event

    from app.models.note import Note

    def _after_write(mapper, connection, target):  # noqa: ARG001
        sync_note_content(connection, target.id, target.content)

    event.listen(Note, "after_insert", _after_write)
    event.listen(Note, "after_update", _after_write)
    _hooks_installed = True


def build_match_query(query: str) -> Optional[str]:
    """Turn free text into an FTS5 MATCH expression, or None when no usable term remains."""
    terms: List[str] = []
    seen = set()
    for raw in (query or "").split():
        term = raw.strip(_EDGE_PUNCTUATION)
        key = term.lower()
        if len(term) < 3 or key in _STOPWORDS or key in seen:
            continue
        seen.add(key)
        terms.append('"' + term.replace('"', '""') + '"')
        if len(terms) >= _MAX_TERMS:
            break
    return " OR ".join(terms) or None


def fts_search(
    db,
    query: str,
    note_ids: Optional[Iterable[int]] = None,
    limit: int = 100,
) -> Optional[List[Tuple[int, float]]]:
    """
    Rank notes for ``query`` with bm25.

    Returns ``[(note_id, bm25), ...]`` best match first (bm25 is negative, lower = better), an
    empty list when nothing matches, or ``None`` when FTS cannot answer (no table, no usable
    terms, unsupported build) so the caller can fall back to LIKE matching.
    ``note_ids`` restricts the candidates (the caller's account/tag/archive filters).
    """
    match = build_match_query(query)
    if match is None or not fts_exists(db):
        return None
    sql = f"SELECT rowid, bm25({FTS_TABLE}, 10.0, 1.0, 4.0) AS rank FROM {FTS_TABLE} WHERE {FTS_TABLE} MATCH :q"
    sql += " AND rowid NOT IN (SELECT id FROM notes WHERE deleted_at IS NOT NULL)"  # raw SQL: not covered by note_visibility
    params = {"q": match, "limit": limit}
    if note_ids is not None:
        sql += " AND rowid IN (SELECT value FROM json_each(:ids))"
        params["ids"] = json.dumps(sorted(int(i) for i in note_ids))
    sql += " ORDER BY rank LIMIT :limit"
    try:
        rows = db.execute(text(sql), params).fetchall()
    except OperationalError as exc:
        logger.warning("FTS query failed (%s); falling back to LIKE matching", exc)
        return None
    return [(int(row[0]), float(row[1])) for row in rows]


def substring_filter(db, term: str):
    """SQLAlchemy clause for the notes list text filter: notes whose title or content contains ``term``.

    Same meaning as ``title ILIKE '%term%' OR content ILIKE '%term%'``, answered by the trigram index instead
    of scanning every note: a quoted FTS5 phrase over a trigram table matches exactly the notes holding the
    text as a substring (case-insensitive; diacritics are folded where SQLite supports it, so "uber" also finds
    "Über"). Only ``title`` and ``content`` are searched (not the tags column), and content is the same cleaned
    text the index holds (inline ``data:`` URIs and giant opaque tokens are not searchable).

    Returns ``None`` when the caller must use LIKE: no index (unsupported build), fewer than three characters
    (a trigram needs three), or a ``%`` / ``_`` in the term (LIKE treats those as wildcards; keeping LIKE keeps
    the old behaviour for them exactly).
    """
    term = term or ""
    if len(term.strip()) < 3 or "%" in term or "_" in term or not fts_exists(db):
        return None
    from app.models.note import Note

    phrase = '"' + term.replace('"', '""') + '"'
    return Note.id.in_(
        text(f"SELECT rowid FROM {FTS_TABLE} WHERE {FTS_TABLE} MATCH :fts_q").bindparams(fts_q=f"{{title content}} : {phrase}")
    )
