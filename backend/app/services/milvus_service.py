"""
Milvus Service for Vector Storage and Search
=============================================

Service class for managing vector embeddings in Milvus Lite.

Purpose:
    Stores and searches note embeddings for semantic similarity search.
    Uses Milvus Lite (embedded mode) with SQLite-like file storage.

Storage:
    - Location: milvus_data/milvus_lite.db (configured in app/config.py)
    - Collection: "notes_embeddings_v2" (the pre-cosine "notes_embeddings" is the legacy collection)
    - Vector dimension: 1024 (mxbai-embed-large default)

Collection Schema:
    - id: INT64 (primary key, computed as note_id * 10000 + chunk_index)
    - account_id: INT64 (for filtering by account)
    - note_id: INT64 (original note ID from SQLite)
    - chunk_index: INT64 (chunk number within note)
    - title: VARCHAR(512) (note title)
    - chunk_text: VARCHAR(2048) (text content of this chunk)
    - account_name: VARCHAR(256)
    - account_persons: VARCHAR(2048) (all persons assigned to account)
    - assigned_persons: VARCHAR(1024) (persons assigned to this note)
    - tags: VARCHAR(1024) (comma-separated tag names)
    - opportunities: VARCHAR(2048) (linked opportunity titles)
    - updated_at: VARCHAR(64) (ISO timestamp from SQLite)
    - embedding: FLOAT_VECTOR(1024) (the actual embedding vector)

Key Methods:
    - insert_embeddings(): Store embeddings for a note (deletes old first)
    - delete_embedding(): Remove all embeddings for a note
    - delete_stale_notes(): Remove chunks whose note no longer exists (used by the reembed job)
    - search(): Semantic similarity search with optional account filter
    - has_embeddings(): Check which note IDs have embeddings
    - get_all_notes_for_account(): Get all note chunks for an account

Related Files:
    - app/api/notes.py: Calls insert_embeddings() on note create/update
    - app/services/embedding_service.py: Generates the embedding vectors
    - app/services/query_service.py: Uses search() for AI chat context
    - app/config.py: MILVUS_DATA_PATH, MILVUS_COLLECTION_NAME, MILVUS_EMBEDDING_DIMENSION

Index:
    - Type: IVF_FLAT with nlist=128
    - Metric: IP (inner product) on L2-normalized vectors, i.e. cosine similarity.
      Vectors are normalized on insert and on query, so the raw value is the cosine
      in [-1, 1]; search() reports score = clamp(cosine, 0, 1) and distance = 1 - score.

Collection versioning:
    The first release used metric L2 in "notes_embeddings". A metric cannot be changed
    in place, so the cosine index lives in a new collection ("notes_embeddings_v2") and the
    old one is left untouched. Startup never touches the legacy collection; copy_legacy()
    (admin endpoint POST /api/admin/search/rebuild-vectors) copies its rows over, normalizing
    the stored vectors, so no re-embedding (and no Ollama) is needed.

Client:
    All calls go through ``MilvusClient`` (the ORM-style ``connections`` / ``utility`` / ``Collection``
    API is deprecated and removed in PyMilvus 3.1, issue #106). One client is kept per Milvus Lite
    file (``get_client()``); a ``milvus_lite.db`` written by the ORM API opens unchanged, because both
    APIs talk to the same Milvus Lite server and the collection schema and index are stored in the file.

Read after write (issue #97):
    In Milvus Lite a row is sometimes not visible to query() or search() right after insert() and
    flush() return; one more round trip later it is. Consistency level ``Strong`` does not change
    that (measured: 21 misses in 180 reads with Strong, 7 without, 15 without the delete before the
    insert). So every insert waits until its rows can be read (``wait_until_visible``, at most
    ``VISIBLE_TIMEOUT`` seconds, normally one or two extra queries of about a millisecond). Without
    the wait the check after insert_embeddings() failed now and then, and the embedding queue
    marked a note "failed" and embedded it again 30 seconds later although its vectors were stored.

Chunking:
    Long notes are split into overlapping chunks (1200 chars, 200 overlap).
    Each chunk gets its own embedding and is stored as a separate row.
    The primary key is note_id * 10000 + chunk_index to ensure uniqueness.
"""
from __future__ import annotations

from typing import Dict, Iterable, List, Optional, Set
import logging
import math
import os
import threading
import time

try:  # a host without pymilvus / milvus-lite still starts: search by meaning is then off (#114)
    from pymilvus import DataType, MilvusClient
    PYMILVUS_ERROR: Optional[str] = None
except Exception as _exc:  # noqa: BLE001 - ImportError, or a broken native build of milvus-lite
    DataType = MilvusClient = None  # type: ignore[assignment,misc]
    PYMILVUS_ERROR = f"{type(_exc).__name__}: {_exc}"

from app import config
from app.config import (
    MILVUS_COLLECTION_NAME,
    MILVUS_EMBEDDING_DIMENSION,
    MILVUS_LEGACY_COLLECTION_NAME,
)

logger = logging.getLogger(__name__)

VECTOR_METRIC = "IP"  # inner product == cosine on normalized vectors
INDEX_PARAMS = {"nlist": 128}
SEARCH_PARAMS = {"metric_type": VECTOR_METRIC, "params": {"nprobe": 10}}
QUERY_WINDOW = 16384  # Milvus Lite rejects a plain query() above this limit
VISIBLE_TIMEOUT = 5.0  # seconds an insert waits until its rows can be read (issue #97)

# Every column except the vector, in insert order (the vector is appended last).
_COLUMNS = [
    "id", "account_id", "note_id", "chunk_index", "title", "chunk_text", "account_name",
    "account_persons", "assigned_persons", "tags", "opportunities", "created_at", "updated_at",
]

# ── one MilvusClient per Milvus Lite file ────────────────────────────────────
_CLIENTS: Dict[str, MilvusClient] = {}
_LOADED: Set[tuple] = set()  # (uri, collection) already loaded in this process
_CLIENTS_LOCK = threading.Lock()


def lite_uri() -> str:
    """Path of the Milvus Lite file (read at call time: the first-start setup and tests point it elsewhere)."""
    return f"{config.MILVUS_DATA_PATH}/milvus_lite.db"


FIRST_LAUNCH_SECONDS = 15


def _connect(uri: str) -> MilvusClient:
    """Milvus Lite gives its server half a second to start. The first launch after an installation takes longer (macOS
    checks the new program), and one failed attempt would leave search by meaning off until the next restart (#249)."""
    deadline = time.monotonic() + FIRST_LAUNCH_SECONDS
    while True:
        try:
            return MilvusClient(uri=uri)
        except Exception as exc:  # noqa: BLE001 - only "server not reachable yet" is tried again
            if "Fail connecting to server" not in str(exc) or time.monotonic() > deadline:
                raise
            time.sleep(0.5)


def get_client(uri: Optional[str] = None) -> MilvusClient:
    """The shared MilvusClient for a Milvus Lite file (default: the notes store). Starts the local
    Milvus Lite server for that file on first use; the folder is created when missing.

    The only place a MilvusClient is made. Raises ``vector_store.VectorStoreOffError`` while search by meaning is off
    (#114), so nothing opens the store (and no ``milvus_lite.db`` is created) then."""
    from app.services import vector_store

    vector_store.require()
    uri = uri or lite_uri()
    with _CLIENTS_LOCK:
        client = _CLIENTS.get(uri)
        if client is None:
            if MilvusClient is None:
                raise RuntimeError(f"pymilvus is not installed or cannot be loaded ({PYMILVUS_ERROR})")
            os.makedirs(os.path.dirname(uri) or ".", exist_ok=True)
            client = _connect(uri)
            _CLIENTS[uri] = client
        return client


def close_clients(uri: Optional[str] = None) -> None:
    """Close the cached client of one file (or of all files). Used by tests between temp stores."""
    with _CLIENTS_LOCK:
        for key in [uri] if uri else list(_CLIENTS):
            client = _CLIENTS.pop(key, None)
            for loaded in [k for k in _LOADED if k[0] == key]:
                _LOADED.discard(loaded)
            if client is not None:
                try:
                    client.close()
                except Exception as exc:  # noqa: BLE001 - closing is best effort
                    logger.debug("Closing the vector store client failed: %s", exc)


def ensure_loaded(client: MilvusClient, uri: str, name: str) -> None:
    """Load a collection once per process (a collection must be loaded before search and query)."""
    key = (uri, name)
    if key in _LOADED:
        return
    client.load_collection(name)
    _LOADED.add(key)


def forget_loaded(uri: str, name: str) -> None:
    _LOADED.discard((uri, name))


def field_names(fields: Iterable[dict]) -> Set[str]:
    return {field["name"] for field in fields}


def vector_dim(fields: Iterable[dict]) -> Optional[int]:
    """The dimension of the vector field, from describe_collection()["fields"]."""
    for field in fields:
        if field.get("type") == DataType.FLOAT_VECTOR:
            dim = (field.get("params") or {}).get("dim")
            return int(dim) if dim is not None else None
    return None


def ivf_index(client: MilvusClient, metric: str = VECTOR_METRIC):
    """IVF_FLAT index on the "embedding" field, as every vector collection of Bublex uses."""
    index_params = client.prepare_index_params()
    index_params.add_index(field_name="embedding", index_type="IVF_FLAT", metric_type=metric, params=dict(INDEX_PARAMS))
    return index_params


def columns_to_rows(names: List[str], columns: List[list]) -> List[dict]:
    """Turn column lists (the ORM insert format) into the row dicts MilvusClient.insert() takes."""
    return [dict(zip(names, values)) for values in zip(*columns)]


def wait_until_visible(client: MilvusClient, name: str, expr: str, expected: int,
                       timeout: Optional[float] = None) -> bool:
    """Wait until ``expr`` matches at least ``expected`` rows (issue #97: in Milvus Lite a flushed insert is
    sometimes readable only a moment later). True when visible; False after ``timeout`` (logged, not raised)."""
    timeout = VISIBLE_TIMEOUT if timeout is None else timeout
    deadline = time.monotonic() + timeout
    delay = 0.005
    while True:
        rows = client.query(name, filter=expr, output_fields=["id"], limit=max(1, min(int(expected), QUERY_WINDOW)))
        if len(rows) >= min(expected, QUERY_WINDOW):
            return True
        if time.monotonic() >= deadline:
            logger.warning("Vector store: %s row(s) for %s in %s not readable after %.1fs", expected, expr, name, timeout)
            return False
        time.sleep(delay)
        delay = min(delay * 2, 0.2)


def iter_rows(client: MilvusClient, name: str, expr: str, output_fields: List[str], batch_size: int = 1000):
    """Yield every matching row. A plain query() is capped at 16384 rows in Milvus Lite, which would
    silently truncate big collections; the iterator pages through all of them."""
    iterator = client.query_iterator(name, batch_size=batch_size, filter=expr, output_fields=output_fields)
    try:
        while True:
            page = iterator.next()
            if not page:
                break
            yield from page
    finally:
        iterator.close()


def normalize_vector(vector: List[float]) -> List[float]:
    """Scale a vector to unit length (a zero vector is returned unchanged)."""
    norm = math.sqrt(sum(value * value for value in vector))
    if norm == 0:
        return list(vector)
    return [value / norm for value in vector]


def similarity_score(inner_product: float) -> float:
    """Map the raw IP/cosine value of unit vectors to a [0, 1] score (negatives clamp to 0)."""
    return max(0.0, min(1.0, float(inner_product)))


SCALAR_FILTER_FIELDS = ("is_archived", "is_personal")
REQUIRED_FIELDS = {
    "id", "account_id", "note_id", "chunk_index", "title", "chunk_text", "account_name", "account_persons",
    "assigned_persons", "tags", "opportunities", "embedding", "created_at", "updated_at",
}

def configured_dimension() -> int:
    """Numbers per vector of the configured embedding model (1024 unless an outside model is chosen, #98)."""
    try:
        from app.services import embedding_provider

        return int(embedding_provider.dimension())
    except Exception:  # noqa: BLE001 - settings unreadable: the default size
        return MILVUS_EMBEDDING_DIMENSION


def collection_for(dimension: int) -> str:
    """The notes collection for a vector size: the default size keeps MILVUS_COLLECTION_NAME, any other size gets its
    own collection (``<name>_d<size>``), so switching the model never drops or reshapes the existing index (#98)."""
    if int(dimension) == MILVUS_EMBEDDING_DIMENSION:
        return MILVUS_COLLECTION_NAME
    return f"{MILVUS_COLLECTION_NAME}_d{int(dimension)}"


def build_filter_expr(account_ids=None, is_archived: Optional[bool] = None, is_personal: Optional[bool] = None) -> Optional[str]:
    """Milvus boolean expression for the scalar filters (None = no filter). Pure, so it can be tested."""
    parts = []
    ids = sorted({int(i) for i in (account_ids or [])})
    if ids:
        parts.append(f"account_id in [{','.join(str(i) for i in ids)}]")
    if is_archived is not None:
        parts.append(f"is_archived == {'true' if is_archived else 'false'}")
    if is_personal is not None:
        parts.append(f"is_personal == {'true' if is_personal else 'false'}")
    return " and ".join(parts) if parts else None


def _hit_value(hit, key, default=None):
    """Read a field of a search hit (a dict-like Hit in MilvusClient results)."""
    try:
        value = hit.get(key)
    except AttributeError:
        value = getattr(hit, key, None)
    return default if value is None else value


class MilvusService:
    """Service for Milvus vector database operations."""

    # True when this class can push is_archived / is_personal into the search expression. The
    # collection of an older install lacks those fields until the search index is rebuilt; search()
    # then ignores the filters and the caller keeps filtering afterwards.
    supports_scalar_filters = True

    def __init__(self):
        """Initialize Milvus service (the connection is made on first use). The vector size follows the configured
        embedding model (#98): 1024 uses the collection as before, any other size a collection of its own."""
        self.embedding_dimension = configured_dimension()
        self.collection_name = collection_for(self.embedding_dimension)
        self._schema_fields: Set[str] = set()

    # ── connection and collection ────────────────────────────────────────────
    def _connect_lite(self) -> MilvusClient:
        """The client of the Milvus Lite file (connects on first use)."""
        return get_client(lite_uri())

    def _fields(self, name: Optional[str] = None) -> List[dict]:
        return self._connect_lite().describe_collection(name or self.collection_name)["fields"]

    def _has_flags(self) -> bool:
        return all(name in self._schema_fields for name in SCALAR_FILTER_FIELDS)

    def rebuild_collection(self) -> None:
        """Drop and recreate the collection with the current schema (all vectors are gone; re-index afterwards)."""
        self._ensure_collection()
        self._drop(self.collection_name)
        self._create_collection()

    def has_scalar_filter_fields(self) -> bool:
        """True when the active collection has the is_archived / is_personal fields."""
        try:
            self._ensure_collection()
            return self._has_flags()
        except Exception:  # noqa: BLE001 - unknown: behave as the old schema
            return False

    def _drop(self, name: str) -> None:
        client = self._connect_lite()
        client.drop_collection(name)
        forget_loaded(lite_uri(), name)

    def _ensure_collection(self) -> str:
        """Ensure the collection exists (create it if not), is loaded, and return its name."""
        client = self._connect_lite()
        name = self.collection_name
        if client.has_collection(name):
            fields = self._fields(name)
            existing_dim = vector_dim(fields)
            schema_fields = field_names(fields)
            if existing_dim and existing_dim != self.embedding_dimension:
                self._drop(name)
                return self._create_collection()
            # is_archived / is_personal are optional: an older collection keeps working without them
            # (filters are applied after the search) until the index is rebuilt, see rebuild_collection().
            if not REQUIRED_FIELDS.issubset(schema_fields):
                self._drop(name)
                return self._create_collection()
            self._schema_fields = schema_fields
            ensure_loaded(client, lite_uri(), name)
            return name
        return self._create_collection()

    def _create_collection(self) -> str:
        """Create the Milvus collection with its index (and load it)."""
        client = self._connect_lite()
        schema = MilvusClient.create_schema(auto_id=False, enable_dynamic_field=False, description="Notes embeddings collection")
        schema.add_field("id", DataType.INT64, is_primary=True)
        schema.add_field("account_id", DataType.INT64)
        schema.add_field("note_id", DataType.INT64)
        schema.add_field("chunk_index", DataType.INT64)
        schema.add_field("title", DataType.VARCHAR, max_length=512)
        schema.add_field("chunk_text", DataType.VARCHAR, max_length=8192)  # Increased for longer readable chunks
        schema.add_field("account_name", DataType.VARCHAR, max_length=256)
        schema.add_field("account_persons", DataType.VARCHAR, max_length=2048)
        schema.add_field("assigned_persons", DataType.VARCHAR, max_length=1024)
        schema.add_field("tags", DataType.VARCHAR, max_length=1024)
        schema.add_field("opportunities", DataType.VARCHAR, max_length=2048)
        schema.add_field("created_at", DataType.VARCHAR, max_length=64)  # ISO format timestamp
        schema.add_field("updated_at", DataType.VARCHAR, max_length=64)  # ISO format timestamp
        schema.add_field("is_archived", DataType.BOOL)  # scalar filter, see SCALAR_FILTER_FIELDS
        schema.add_field("is_personal", DataType.BOOL)  # scalar filter (note of a personal account)
        schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=self.embedding_dimension)

        # create_collection with index params creates the index and loads the collection
        client.create_collection(self.collection_name, schema=schema, index_params=ivf_index(client))
        ensure_loaded(client, lite_uri(), self.collection_name)
        self._schema_fields = field_names(self._fields())

        if self.collection_name != MILVUS_LEGACY_COLLECTION_NAME and client.has_collection(MILVUS_LEGACY_COLLECTION_NAME):
            logger.warning(
                "Created empty collection %s next to the legacy L2 collection %s; run "
                "POST /api/admin/search/rebuild-vectors to copy the existing embeddings over.",
                self.collection_name,
                MILVUS_LEGACY_COLLECTION_NAME,
            )

        return self.collection_name

    def query(self, expr: str, output_fields: List[str], limit: Optional[int] = None) -> List[dict]:
        """Rows of the active collection matching a filter expression (creates the collection when missing)."""
        name = self._ensure_collection()
        kwargs = {"limit": min(int(limit), QUERY_WINDOW)} if limit is not None else {}
        return list(self._connect_lite().query(name, filter=expr, output_fields=output_fields, **kwargs))

    # ── writing ──────────────────────────────────────────────────────────────
    def _insert_columns(self, names: List[str], columns: List[list]) -> None:
        """Insert rows, flush, and wait until they can be read (see "Read after write" above)."""
        client = self._connect_lite()
        rows = columns_to_rows(names, columns)
        client.insert(self.collection_name, rows)
        client.flush(self.collection_name)
        ids = sorted({int(row["id"]) for row in rows})
        if ids:
            probe = ids if len(ids) <= 1000 else [ids[0], ids[-1]]  # one request: the rows become readable together
            wait_until_visible(client, self.collection_name, f"id in [{','.join(str(i) for i in probe)}]", len(probe))

    def _column_names(self) -> List[str]:
        return _COLUMNS + (list(SCALAR_FILTER_FIELDS) if self._has_flags() else []) + ["embedding"]

    def _delete(self, expr: str, flush: bool = True) -> None:
        client = self._connect_lite()
        client.delete(self.collection_name, filter=expr)
        if flush:
            client.flush(self.collection_name)

    def insert_embedding(
        self,
        note_id: int,
        account_id: int,
        embedding: List[float],
        chunk_index: int = 0,
        title: str = "",
        chunk_text: str = "",
        account_name: str = "",
        account_persons: str = "",
        assigned_persons: str = "",
        tags: str = "",
        opportunities: str = "",
        created_at: str = None,
        updated_at: str = None,
        is_archived: bool = False,
        is_personal: bool = False,
    ):
        """
        Insert or update embedding for a note.

        Args:
            note_id: Note ID
            account_id: Account ID
            embedding: Embedding vector
            created_at: Creation timestamp from SQLite (ISO format string)
            updated_at: Update timestamp from SQLite (ISO format string)
        """
        self._ensure_collection()

        # Delete existing embedding for this note if it exists
        try:
            self._delete(f'note_id == {note_id}')
        except Exception as exc:  # noqa: BLE001 - best effort, but not silent
            logger.warning("Could not delete the previous vectors of note %s before re-indexing: %s", note_id, exc)

        # Use provided timestamps or current time
        from datetime import datetime
        timestamp = updated_at or datetime.utcnow().isoformat()
        created_timestamp = created_at or timestamp

        # Insert new embedding
        chunk_id = (note_id * 10000) + chunk_index
        data = [
            [chunk_id],  # id (using chunk id as primary key)
            [account_id],
            [note_id],
            [chunk_index],
            [title],
            [chunk_text],
            [account_name],
            [account_persons],
            [assigned_persons],
            [tags],
            [opportunities],
            [created_timestamp],  # created_at timestamp from SQLite
            [timestamp],  # updated_at timestamp from SQLite
        ]
        if self._has_flags():
            data += [[bool(is_archived)], [bool(is_personal)]]
        data.append([normalize_vector(embedding)])

        self._insert_columns(self._column_names(), data)

    def insert_embeddings(
        self,
        note_id: int,
        account_id: int,
        chunks: List[dict],
        created_at: str = None,
        updated_at: str = None,
        is_archived: bool = False,
        is_personal: bool = False,
    ):
        """Insert embeddings for multiple chunks of a note (is_archived / is_personal: scalar search filters)."""
        if not chunks:
            logger.warning(f"No chunks provided for note {note_id}")
            return

        try:
            self._ensure_collection()

            # ALWAYS delete existing embeddings for this note first
            # This ensures embeddings are always regenerated, even if embedding_ready=True
            # This is critical for manual regenerate button and save button functionality
            delete_expr = f'note_id == {note_id}'
            try:
                logger.info(f"Force deleting existing embeddings for note {note_id} before inserting new ones")
                self._delete(delete_expr)  # flushed, so the deletion is committed before inserting new data
                logger.info(f"Successfully deleted old embeddings for note {note_id}")
            except Exception as e:
                # If delete fails (e.g., no existing data), continue with insert
                # This is OK if embeddings don't exist yet
                logger.debug(f"Delete expression '{delete_expr}' returned no results for note {note_id}: {e} (this is OK if no embeddings existed)")

            # Use provided timestamps or current time
            from datetime import datetime
            timestamp = updated_at or datetime.utcnow().isoformat()
            created_timestamp = created_at or timestamp

            data = [
                [],  # 0: id
                [],  # 1: account_id
                [],  # 2: note_id
                [],  # 3: chunk_index
                [],  # 4: title
                [],  # 5: chunk_text
                [],  # 6: account_name
                [],  # 7: account_persons
                [],  # 8: assigned_persons
                [],  # 9: tags
                [],  # 10: opportunities
                [],  # 11: created_at
                [],  # 12: updated_at
                [],  # 13: is_archived (only when the collection has the field)
                [],  # 14: is_personal (only when the collection has the field)
                [],  # 15: embedding
            ]
            has_flags = self._has_flags()

            for chunk in chunks:
                chunk_index = chunk.get("chunk_index", 0)
                chunk_id = (note_id * 10000) + chunk_index
                embedding = chunk.get("embedding", [])

                if not embedding:
                    logger.warning(f"Chunk {chunk_index} for note {note_id} has no embedding - skipping")
                    continue

                # Validate embedding dimension
                if not isinstance(embedding, list) or len(embedding) != self.embedding_dimension:
                    logger.error(f"Chunk {chunk_index} for note {note_id} has invalid embedding: expected {self.embedding_dimension} dimensions, got {len(embedding) if isinstance(embedding, list) else 'not a list'}")
                    continue

                data[0].append(chunk_id)
                data[1].append(account_id)
                data[2].append(note_id)
                data[3].append(chunk_index)
                data[4].append(chunk.get("title", ""))
                data[5].append(chunk.get("chunk_text", ""))
                data[6].append(chunk.get("account_name", ""))
                data[7].append(chunk.get("account_persons", ""))
                data[8].append(chunk.get("assigned_persons", ""))
                data[9].append(chunk.get("tags", ""))
                data[10].append(chunk.get("opportunities", ""))
                data[11].append(created_timestamp)  # created_at timestamp from SQLite
                data[12].append(timestamp)  # updated_at timestamp from SQLite
                data[13].append(bool(is_archived))
                data[14].append(bool(is_personal))
                data[15].append(normalize_vector(embedding))

            if not has_flags:
                del data[13:15]  # old collection without the scalar filter fields

            if not any(data[0]):  # Check if any chunks were added
                logger.error(f"No valid chunks to insert for note {note_id}")
                return

            logger.info(f"Inserting {len(data[0])} chunks for note {note_id}")
            self._insert_columns(self._column_names(), data)  # flushed, so the new data is committed
            logger.info(f"Successfully inserted embeddings for note {note_id}")

            # Verify insertion by querying back
            verify_results = self._connect_lite().query(
                self.collection_name, filter=f"note_id == {note_id}", output_fields=["id"], limit=1,
            )
            if not verify_results:
                raise Exception(f"Insertion appeared to succeed but no chunks found for note {note_id} after insertion")
            logger.info(f"Verified: {len(verify_results)} chunk(s) found for note {note_id} after insertion")
        except Exception as e:
            logger.error(f"Failed to insert embeddings for note {note_id}: {e}", exc_info=True)
            raise

    def delete_embedding(self, note_id: int):
        """
        Delete embedding for a note.

        Args:
            note_id: Note ID
        """
        try:
            client = self._connect_lite()
            if not client.has_collection(self.collection_name):
                return
            self._delete(f'note_id == {note_id}')
        except Exception:
            # Collection might not exist yet
            pass

    def delete_embeddings(self, note_ids: List[int]) -> None:
        """Delete all vectors of several notes (chunked). Raises on a real Milvus error."""
        ids = [int(note_id) for note_id in note_ids]
        if not ids:
            return
        # The first call after a start (or on a fresh install) connects first.
        client = self._connect_lite()
        if not client.has_collection(self.collection_name):
            return
        for start in range(0, len(ids), 200):
            chunk = ids[start:start + 200]
            self._delete(f"note_id in [{', '.join(str(i) for i in chunk)}]", flush=False)
        client.flush(self.collection_name)

    def delete_stale_notes(self, valid_note_ids, batch_size: int = 200) -> List[int]:
        """Delete the chunks of every note id that is not in ``valid_note_ids`` (notes deleted from SQLite
        whose embeddings were left behind). Returns the removed note ids; does not create the collection."""
        valid = {int(i) for i in valid_note_ids}
        client = self._connect_lite()
        if not client.has_collection(self.collection_name):
            return []
        ensure_loaded(client, lite_uri(), self.collection_name)
        stored = {row["note_id"] for row in iter_rows(client, self.collection_name, "note_id >= 0", ["note_id"])}
        stale = sorted(stored - valid)
        for start in range(0, len(stale), batch_size):
            batch = stale[start:start + batch_size]
            self._delete(f"note_id in [{','.join(str(n) for n in batch)}]", flush=False)
        if stale:
            client.flush(self.collection_name)
        return stale

    # ── reading ──────────────────────────────────────────────────────────────
    def has_embeddings(self, note_ids: List[int]) -> set:
        """Check which note IDs have embeddings stored (none while search by meaning is off, #114)."""
        if not note_ids:
            return set()
        from app.services import vector_store

        if not vector_store.enabled():
            return set()
        try:
            expr = f"note_id in [{','.join(str(note_id) for note_id in note_ids)}]"
            results = self.query(expr, ["note_id"])
            return {row["note_id"] for row in results if "note_id" in row}
        except Exception:
            return set()

    def search(
        self,
        query_embedding: List[float],
        account_id: Optional[int] = None,
        limit: int = 10,
        output_fields: Optional[List[str]] = None,
        account_ids: Optional[List[int]] = None,
        is_archived: Optional[bool] = None,
        is_personal: Optional[bool] = None,
    ) -> List[dict]:
        """
        Search for similar notes.

        ``is_archived`` / ``is_personal`` are pushed into the Milvus filter expression (so the
        limit is spent on matching chunks only). A collection built before these fields existed
        ignores them; callers keep their own filtering as a safety net.

        Args:
            query_embedding: Query embedding vector
            account_id: Optional account ID to filter by
            limit: Maximum number of results
            account_ids: Optional list of account IDs to filter by (combined with account_id)

        Returns:
            List of search results with note_id, score (cosine similarity clamped to
            [0, 1], higher = more similar) and distance (1 - score, kept so callers that
            sort ascending keep working).
        """
        query_embedding = normalize_vector(query_embedding)
        name = self._ensure_collection()
        client = self._connect_lite()

        ids = {int(i) for i in (account_ids or [])}
        if account_id is not None:
            ids.add(int(account_id))

        # Build filter expression (None = no filter)
        has_flags = self._has_flags()
        expr = build_filter_expr(
            ids,
            is_archived=is_archived if has_flags else None,
            is_personal=is_personal if has_flags else None,
        )
        if ids:
            try:
                count_expr = f"account_id in [{','.join(str(i) for i in sorted(ids))}]"
                count = client.query(name, filter=count_expr, output_fields=["note_id"], limit=1)
                if not count:
                    return []
            except Exception as exc:  # noqa: BLE001 - best effort, but not silent
                logger.debug("Account pre-check on the vector store failed: %s", exc)

        search_kwargs = dict(data=[query_embedding], anns_field="embedding", search_params=SEARCH_PARAMS,
                             limit=limit, filter=expr or "")
        try:
            results = client.search(name, output_fields=output_fields, **search_kwargs)
        except Exception:
            results = client.search(name, **search_kwargs)

        # Format results
        formatted_results = []
        fallback_ids = []
        for hits in results:
            for hit in hits:
                entity = _hit_value(hit, "entity", {})
                hit_id = _hit_value(hit, "id")
                note_id = entity.get("note_id") or hit_id
                score = similarity_score(_hit_value(hit, "distance", 0.0))
                item = {
                    "note_id": note_id,
                    "score": score,
                    "distance": 1.0 - score,
                }
                if output_fields:
                    if any(entity.get(f) is not None for f in output_fields):
                        for field in output_fields:
                            item[field] = entity.get(field)
                    else:
                        fallback_ids.append(hit_id)
                        item["id"] = hit_id
                formatted_results.append(item)

        if output_fields and fallback_ids:
            try:
                expr_ids = ",".join(str(value) for value in set(fallback_ids))
                fields = list(dict.fromkeys(["id", *output_fields]))
                rows = client.query(name, filter=f"id in [{expr_ids}]", output_fields=fields)
                rows_by_id = {row.get("id", None): row for row in rows}
                for item in formatted_results:
                    row = rows_by_id.get(item.get("note_id")) or rows_by_id.get(item.get("id"))
                    if row:
                        for field in output_fields:
                            item[field] = row.get(field)
            except Exception as exc:  # noqa: BLE001 - best effort, but not silent
                logger.debug("Could not attach extra fields to the search results: %s", exc)

        return formatted_results

    def list_note_ids(self, account_id: Optional[int] = None) -> List[int]:
        """List note IDs stored in Milvus."""
        try:
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"
            results = self.query(expr, ["note_id"])
            # Get unique note IDs (since we may have multiple chunks per note)
            return list({row["note_id"] for row in results if "note_id" in row})
        except Exception as e:
            logger.error(f"Error listing note IDs from Milvus: {e}")
            return []

    def list_titles(self, account_id: Optional[int] = None, exclude_account_ids: Optional[List[int]] = None) -> List[str]:
        """List note titles stored in Milvus (``exclude_account_ids``: leave out the notes of these accounts)."""
        try:
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"
            results = self.query(expr, ["title", "account_id"])
            skip = {int(i) for i in (exclude_account_ids or [])}
            titles = [row["title"] for row in results if row.get("title") and row.get("account_id") not in skip]
            unique_titles = []
            for title in titles:
                if title not in unique_titles:
                    unique_titles.append(title)
            return unique_titles
        except Exception as exc:  # noqa: BLE001 - best effort, but not silent
            logger.warning("Listing note titles from the vector store failed: %s", exc)
            return []

    def get_all_notes_for_account(
        self,
        account_id: int,
        output_fields: Optional[List[str]] = None,
    ) -> List[dict]:
        """
        Get all notes/chunks for a specific account (not semantic search).

        Args:
            account_id: Account ID to filter by
            output_fields: Optional list of fields to return

        Returns:
            List of all notes/chunks for the account
        """
        if output_fields is None:
            output_fields = [
                "note_id",
                "chunk_index",
                "title",
                "chunk_text",
                "account_name",
                "account_persons",
                "assigned_persons",
                "tags",
                "opportunities",
                "embedding",  # Always include embedding to get dimension
            ]

        try:
            results = self.query(f"account_id == {account_id}", output_fields)

            # Format results similar to search results
            formatted_results = []
            for row in results:
                item = {
                    "note_id": row.get("note_id"),
                    "distance": 0.0,  # No distance for non-semantic queries
                }
                for field in output_fields:
                    item[field] = row.get(field)
                formatted_results.append(item)

            return formatted_results
        except Exception as exc:  # noqa: BLE001 - best effort, but not silent
            logger.warning("Reading notes of an account from the vector store failed: %s", exc)
            return []

    _DETAIL_FIELDS = [
        "id",
        "account_id",
        "note_id",
        "chunk_index",
        "title",
        "chunk_text",
        "account_name",
        "account_persons",
        "assigned_persons",
        "tags",
        "opportunities",
        "created_at",
        "updated_at",
        "embedding",  # Always include embedding to get dimension
    ]

    def get_chunk_by_id(self, chunk_id: int, output_fields: Optional[List[str]] = None) -> Optional[dict]:
        """
        Get a single chunk by its ID (note_id * 10000 + chunk_index).

        Args:
            chunk_id: The chunk ID (note_id * 10000 + chunk_index)
            output_fields: Optional list of fields to return

        Returns:
            Dictionary with chunk data or None if not found
        """
        try:
            results = self.query(f"id == {chunk_id}", output_fields or list(self._DETAIL_FIELDS))
            return results[0] if results else None
        except Exception as e:
            logger.error(f"Error getting chunk {chunk_id}: {e}")
            return None

    def get_chunks_for_note(self, note_id: int, output_fields: Optional[List[str]] = None) -> List[dict]:
        """
        Get all chunks for a specific note.

        Args:
            note_id: The note ID
            output_fields: Optional list of fields to return

        Returns:
            List of chunks for the note
        """
        try:
            results = self.query(f"note_id == {note_id}", output_fields or list(self._DETAIL_FIELDS))
            # Sort by chunk_index
            results.sort(key=lambda x: x.get("chunk_index", 0))
            return results
        except Exception as e:
            logger.error(f"Error getting chunks for note {note_id}: {e}")
            return []

    def get_all_chunks(
        self,
        limit: int = 100,
        output_fields: Optional[List[str]] = None,
        account_id: Optional[int] = None,
    ) -> List[dict]:
        """
        Get all chunks from Milvus (for verification/debugging).

        Args:
            limit: Maximum number of chunks to return
            output_fields: Optional list of fields to return
            account_id: Optional account ID to filter by

        Returns:
            List of all chunks
        """
        try:
            # Milvus Lite rejects `id >= 0` and limits above its 16384 query
            # window; `note_id >= 0` matches every chunk and works reliably.
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"
            return self.query(expr, output_fields or list(self._DETAIL_FIELDS), limit=limit)
        except Exception as e:
            logger.error(f"Error getting all chunks: {e}")
            return []

    def count_chunks(self, account_id: Optional[int] = None) -> int:
        """
        Count total number of chunks in Milvus.

        Args:
            account_id: Optional account ID to filter by

        Returns:
            Number of chunks
        """
        try:
            # Milvus Lite rejects `id >= 0` and limits above its 16384 query
            # window; `note_id >= 0` matches every chunk and works reliably.
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"
            return len(self.query(expr, ["id"], limit=QUERY_WINDOW))
        except Exception as e:
            logger.error(f"Error counting chunks: {e}")
            return 0

    def delete_all_chunks(self):
        """
        Delete all chunks from Milvus (for cleanup/rebuild).
        """
        try:
            self._ensure_collection()
            self._delete("id >= 0")
            logger.info("Deleted all chunks from Milvus")
        except Exception as e:
            logger.error(f"Error deleting all chunks: {e}")
            raise

    # ------------------------------------------------------------------
    # Legacy (L2) collection handling
    # ------------------------------------------------------------------

    def legacy_collection_exists(self) -> bool:
        """True when the pre-cosine L2 collection is still present."""
        if self.collection_name == MILVUS_LEGACY_COLLECTION_NAME:
            return False
        try:
            return bool(self._connect_lite().has_collection(MILVUS_LEGACY_COLLECTION_NAME))
        except Exception:
            return False

    def vector_status(self) -> dict:
        """Describe the active and legacy collections without creating anything."""
        status = {
            "collection": self.collection_name,
            "metric": VECTOR_METRIC,
            "exists": False,
            "chunks": 0,
            "legacy_collection": MILVUS_LEGACY_COLLECTION_NAME,
            "legacy_exists": False,
            "legacy_chunks": 0,
        }
        from app.services import vector_store

        current = vector_store.state()
        if not current["enabled"]:  # off (#114): the store is not opened; say so instead of an error
            status.update(enabled=False, off_reason=current["reason"], off_message=current["message"])
            return status
        status["enabled"] = True
        try:
            client = self._connect_lite()
            if client.has_collection(self.collection_name):
                status["exists"] = True
                status["chunks"] = self._count(self.collection_name)
            if self.legacy_collection_exists():
                status["legacy_exists"] = True
                status["legacy_chunks"] = self._count(MILVUS_LEGACY_COLLECTION_NAME)
        except Exception as exc:
            status["error"] = str(exc)
        return status

    def _count(self, name: str) -> int:
        client = self._connect_lite()
        ensure_loaded(client, lite_uri(), name)
        return sum(1 for _ in iter_rows(client, name, "note_id >= 0", ["note_id"]))

    def copy_legacy(self, drop_legacy: bool = False, batch_notes: int = 200) -> dict:
        """
        Copy the rows of the legacy L2 collection into the active cosine collection.

        Vectors are re-normalized on the way; chunk text and metadata are carried over, so
        no re-embedding is needed. Notes that already have chunks in the active collection
        (edited or re-embedded since the switch) are skipped. Safe to run repeatedly.
        """
        result = {"copied_notes": 0, "copied_chunks": 0, "skipped_notes": 0, "legacy_dropped": False}
        if not self.legacy_collection_exists():
            return result

        client = self._connect_lite()
        legacy = MILVUS_LEGACY_COLLECTION_NAME
        ensure_loaded(client, lite_uri(), legacy)
        legacy_schema = self._fields(legacy)
        legacy_fields = field_names(legacy_schema)
        if "embedding" not in legacy_fields or "note_id" not in legacy_fields:
            logger.warning("Legacy collection has no usable schema; nothing to copy")
            return result
        dim = vector_dim(legacy_schema)
        if dim and dim != self.embedding_dimension:
            raise ValueError(
                f"Legacy collection has {dim}-dimensional vectors but {self.embedding_dimension} are expected; "
                "re-embed the notes instead (mode=reembed)."
            )
        fields = [name for name in _COLUMNS if name in legacy_fields] + ["embedding"]

        note_ids = sorted({row["note_id"] for row in iter_rows(client, legacy, "note_id >= 0", ["note_id"])})
        name = self._ensure_collection()
        # Not has_embeddings(): it swallows errors and would report "nothing copied yet", duplicating chunks.
        already = {row["note_id"] for row in iter_rows(client, name, "note_id >= 0", ["note_id"])}

        unusable = 0
        pending = [note_id for note_id in note_ids if note_id not in already]
        result["skipped_notes"] = len(note_ids) - len(pending)
        for start in range(0, len(pending), batch_notes):
            batch = pending[start:start + batch_notes]
            rows = list(iter_rows(client, legacy, f"note_id in [{','.join(str(n) for n in batch)}]", fields, batch_size=500))
            usable = [r for r in rows if r.get("embedding") is not None and len(r["embedding"]) == self.embedding_dimension]
            unusable += len(rows) - len(usable)
            rows = usable
            if not rows:
                continue
            columns = []
            for column in _COLUMNS:
                default = 0 if column in ("id", "account_id", "note_id", "chunk_index") else ""
                columns.append([r.get(column) if r.get(column) is not None else default for r in rows])
            if self._has_flags():
                # Unknown for copied rows: False never hides a note; the exact filter still runs after the search
                # and a note is flagged correctly the next time it is indexed.
                columns += [[False] * len(rows), [False] * len(rows)]
            columns.append([normalize_vector(list(r["embedding"])) for r in rows])
            self._insert_columns(self._column_names(), columns)
            result["copied_chunks"] += len(rows)
            result["copied_notes"] += len({r["note_id"] for r in rows})

        result["unusable_chunks"] = unusable
        if drop_legacy and unusable:
            logger.warning("Not dropping the legacy collection: %d chunks could not be copied", unusable)
        elif drop_legacy:
            client.release_collection(legacy)
            self._drop(legacy)
            result["legacy_dropped"] = True
        return result
