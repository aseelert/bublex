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

Chunking:
    Long notes are split into overlapping chunks (1200 chars, 200 overlap).
    Each chunk gets its own embedding and is stored as a separate row.
    The primary key is note_id * 10000 + chunk_index to ensure uniqueness.
"""
from typing import List, Optional
import logging
import math
import os

from pymilvus import (
    Collection,
    CollectionSchema,
    DataType,
    FieldSchema,
    connections,
    utility,
)

from app.config import (
    MILVUS_DATA_PATH,
    MILVUS_COLLECTION_NAME,
    MILVUS_EMBEDDING_DIMENSION,
    MILVUS_LEGACY_COLLECTION_NAME,
)

logger = logging.getLogger(__name__)

VECTOR_METRIC = "IP"  # inner product == cosine on normalized vectors

# Every column except the vector, in insert order (the vector is appended last).
_COLUMNS = [
    "id", "account_id", "note_id", "chunk_index", "title", "chunk_text", "account_name",
    "account_persons", "assigned_persons", "tags", "opportunities", "created_at", "updated_at",
]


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


class MilvusService:
    """Service for Milvus vector database operations."""

    # True when this class can push is_archived / is_personal into the search expression. The
    # collection of an older install lacks those fields until the search index is rebuilt; search()
    # then ignores the filters and the caller keeps filtering afterwards.
    supports_scalar_filters = True

    @staticmethod
    def _collection_has_flags(collection) -> bool:
        names = {field.name for field in collection.schema.fields}
        return all(name in names for name in SCALAR_FILTER_FIELDS)

    def rebuild_collection(self) -> None:
        """Drop and recreate the collection with the current schema (all vectors are gone; re-index afterwards)."""
        collection = self._ensure_collection()
        collection.drop()
        self._create_collection()

    def has_scalar_filter_fields(self) -> bool:
        """True when the active collection has the is_archived / is_personal fields."""
        try:
            collection = self._ensure_collection()
            names = {field.name for field in collection.schema.fields}
            return all(name in names for name in SCALAR_FILTER_FIELDS)
        except Exception:  # noqa: BLE001 - unknown: behave as the old schema
            return False

    def __init__(self):
        """Initialize Milvus service."""
        self.collection_name = MILVUS_COLLECTION_NAME
        self.embedding_dimension = MILVUS_EMBEDDING_DIMENSION
        self._connect()

    def _connect(self):
        """Connect to Milvus."""
        try:
            # Try to connect to Milvus Lite (embedded)
            # Milvus Lite automatically creates connection when needed
            # We'll connect when collection is accessed
            pass
        except Exception:
            # If connection fails, we'll create it when needed
            pass

    def _connect_lite(self):
        """Ensure the default Milvus Lite connection exists."""
        os.makedirs(MILVUS_DATA_PATH, exist_ok=True)
        try:
            connections.connect(
                alias="default",
                uri=f"{MILVUS_DATA_PATH}/milvus_lite.db",
            )
        except Exception as exc:  # noqa: BLE001 - best effort, but not silent
            logger.warning("Could not pre-connect to the local vector store: %s", exc)

    def _ensure_collection(self) -> Collection:
        """Ensure collection exists, create if not."""
        self._connect_lite()

        if utility.has_collection(self.collection_name):
            collection = Collection(self.collection_name)
            embedding_field = next(
                (field for field in collection.schema.fields if field.name == "embedding"),
                None,
            )
            existing_dim = None
            if embedding_field:
                existing_dim = embedding_field.params.get("dim")
            schema_fields = {field.name for field in collection.schema.fields}
            required_fields = {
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
                "embedding",
                "created_at",
                "updated_at",
            }
            if existing_dim and existing_dim != self.embedding_dimension:
                collection.drop()
                return self._create_collection()
            # is_archived / is_personal are optional: an older collection keeps working without them
            # (filters are applied after the search) until the index is rebuilt, see rebuild_collection().
            if not required_fields.issubset(schema_fields):
                collection.drop()
                return self._create_collection()
            return collection
        return self._create_collection()

    def _create_collection(self) -> Collection:
        """Create Milvus collection."""
        # Define schema
        fields = [
            FieldSchema(name="id", dtype=DataType.INT64, is_primary=True, auto_id=False),
            FieldSchema(name="account_id", dtype=DataType.INT64),
            FieldSchema(name="note_id", dtype=DataType.INT64),
            FieldSchema(name="chunk_index", dtype=DataType.INT64),
            FieldSchema(name="title", dtype=DataType.VARCHAR, max_length=512),
            FieldSchema(name="chunk_text", dtype=DataType.VARCHAR, max_length=8192),  # Increased for longer readable chunks
            FieldSchema(name="account_name", dtype=DataType.VARCHAR, max_length=256),
            FieldSchema(name="account_persons", dtype=DataType.VARCHAR, max_length=2048),
            FieldSchema(name="assigned_persons", dtype=DataType.VARCHAR, max_length=1024),
            FieldSchema(name="tags", dtype=DataType.VARCHAR, max_length=1024),
            FieldSchema(name="opportunities", dtype=DataType.VARCHAR, max_length=2048),
            FieldSchema(name="created_at", dtype=DataType.VARCHAR, max_length=64),  # ISO format timestamp
            FieldSchema(name="updated_at", dtype=DataType.VARCHAR, max_length=64),  # ISO format timestamp
            FieldSchema(name="is_archived", dtype=DataType.BOOL),  # scalar filter, see SCALAR_FILTER_FIELDS
            FieldSchema(name="is_personal", dtype=DataType.BOOL),  # scalar filter (note of a personal account)
            FieldSchema(
                name="embedding",
                dtype=DataType.FLOAT_VECTOR,
                dim=self.embedding_dimension,
            ),
        ]

        schema = CollectionSchema(fields, "Notes embeddings collection")
        collection = Collection(self.collection_name, schema)

        # Create index
        index_params = {
            "metric_type": VECTOR_METRIC,
            "index_type": "IVF_FLAT",
            "params": {"nlist": 128},
        }
        collection.create_index("embedding", index_params)

        if self.collection_name != MILVUS_LEGACY_COLLECTION_NAME and utility.has_collection(MILVUS_LEGACY_COLLECTION_NAME):
            logger.warning(
                "Created empty collection %s next to the legacy L2 collection %s; run "
                "POST /api/admin/search/rebuild-vectors to copy the existing embeddings over.",
                self.collection_name,
                MILVUS_LEGACY_COLLECTION_NAME,
            )

        return collection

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
        collection = self._ensure_collection()
        collection.load()

        # Delete existing embedding for this note if it exists
        try:
            collection.delete(f'note_id == {note_id}')
            collection.flush()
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
        if self._collection_has_flags(collection):
            data += [[bool(is_archived)], [bool(is_personal)]]
        data.append([normalize_vector(embedding)])

        collection.insert(data)
        collection.flush()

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
        import logging
        logger = logging.getLogger(__name__)
        
        if not chunks:
            logger.warning(f"No chunks provided for note {note_id}")
            return
        
        try:
            collection = self._ensure_collection()
            collection.load()  # Ensure collection is loaded before operations
            
            # ALWAYS delete existing embeddings for this note first
            # This ensures embeddings are always regenerated, even if embedding_ready=True
            # This is critical for manual regenerate button and save button functionality
            delete_expr = f'note_id == {note_id}'
            try:
                logger.info(f"Force deleting existing embeddings for note {note_id} before inserting new ones")
                collection.delete(delete_expr)
                collection.flush()  # Ensure deletion is committed before inserting new data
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
            has_flags = self._collection_has_flags(collection)
            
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
            collection.insert(data)
            collection.flush()  # Ensure new data is committed
            logger.info(f"Successfully inserted embeddings for note {note_id}")
            
            # Verify insertion by querying back
            verify_expr = f"note_id == {note_id}"
            verify_results = collection.query(expr=verify_expr, output_fields=["id"], limit=1)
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
            self._connect_lite()
            if not utility.has_collection(self.collection_name):
                return

            collection = Collection(self.collection_name)
            collection.delete(f'note_id == {note_id}')
            collection.flush()
        except Exception:
            # Collection might not exist yet
            pass

    def delete_embeddings(self, note_ids: List[int]) -> None:
        """Delete all vectors of several notes (chunked). Raises on a real Milvus error."""
        ids = [int(note_id) for note_id in note_ids]
        if not ids:
            return
        # The first call after a start (or on a fresh install) has no connection yet.
        self._connect_lite()
        if not utility.has_collection(self.collection_name):
            return
        collection = Collection(self.collection_name)
        for start in range(0, len(ids), 200):
            chunk = ids[start:start + 200]
            collection.delete(f"note_id in [{', '.join(str(i) for i in chunk)}]")
        collection.flush()

    def delete_stale_notes(self, valid_note_ids, batch_size: int = 200) -> List[int]:
        """Delete the chunks of every note id that is not in ``valid_note_ids`` (notes deleted from SQLite
        whose embeddings were left behind). Returns the removed note ids; does not create the collection."""
        valid = {int(i) for i in valid_note_ids}
        self._connect_lite()
        if not utility.has_collection(self.collection_name):
            return []
        collection = Collection(self.collection_name)
        collection.load()
        stored = {row["note_id"] for row in self._iter_rows(collection, "note_id >= 0", ["note_id"])}
        stale = sorted(stored - valid)
        for start in range(0, len(stale), batch_size):
            batch = stale[start:start + batch_size]
            collection.delete(f"note_id in [{','.join(str(n) for n in batch)}]")
        if stale:
            collection.flush()
        return stale

    def has_embeddings(self, note_ids: List[int]) -> set:
        """Check which note IDs have embeddings stored."""
        if not note_ids:
            return set()
        try:
            collection = self._ensure_collection()
            expr = f"note_id in [{','.join(str(note_id) for note_id in note_ids)}]"
            results = collection.query(expr=expr, output_fields=["note_id"])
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
        collection = self._ensure_collection()
        collection.load()

        ids = {int(i) for i in (account_ids or [])}
        if account_id is not None:
            ids.add(int(account_id))

        # Build filter expression (None = no filter)
        has_flags = self._collection_has_flags(collection)
        expr = build_filter_expr(
            ids,
            is_archived=is_archived if has_flags else None,
            is_personal=is_personal if has_flags else None,
        )
        if ids:
            try:
                count_expr = f"account_id in [{','.join(str(i) for i in sorted(ids))}]"
                count = collection.query(expr=count_expr, output_fields=["note_id"], limit=1)
                if not count:
                    return []
            except Exception as exc:  # noqa: BLE001 - best effort, but not silent
                logger.debug("Account pre-check on the vector store failed: %s", exc)

        # Build search parameters
        search_params = {
            "metric_type": VECTOR_METRIC,
            "params": {"nprobe": 10},
        }

        try:
            results = collection.search(
                data=[query_embedding],
                anns_field="embedding",
                param=search_params,
                limit=limit,
                expr=expr,
                output_fields=output_fields,
            )
        except Exception:
            results = collection.search(
                data=[query_embedding],
                anns_field="embedding",
                param=search_params,
                limit=limit,
                expr=expr,
            )

        # Format results
        formatted_results = []
        fallback_ids = []
        for hits in results:
            for hit in hits:
                entity = getattr(hit, "entity", None)
                note_id = hit.id
                if entity and hasattr(entity, "get"):
                    note_id = entity.get("note_id") or note_id
                score = similarity_score(hit.distance)
                item = {
                    "note_id": note_id,
                    "score": score,
                    "distance": 1.0 - score,
                }
                if output_fields:
                    if entity and hasattr(entity, "get") and any(entity.get(f) is not None for f in output_fields):
                        for field in output_fields:
                            item[field] = entity.get(field)
                    else:
                        fallback_ids.append(hit.id)
                        item["id"] = hit.id
                formatted_results.append(item)

        if output_fields and fallback_ids:
            try:
                expr_ids = ",".join(str(value) for value in set(fallback_ids))
                rows = collection.query(expr=f"id in [{expr_ids}]", output_fields=output_fields)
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
            collection = self._ensure_collection()
            collection.load()  # Ensure collection is loaded
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"
            results = collection.query(expr=expr, output_fields=["note_id"])
            # Get unique note IDs (since we may have multiple chunks per note)
            note_ids = list(set([row["note_id"] for row in results if "note_id" in row]))
            return note_ids
        except Exception as e:
            import logging
            logger = logging.getLogger(__name__)
            logger.error(f"Error listing note IDs from Milvus: {e}")
            return []

    def list_titles(self, account_id: Optional[int] = None, exclude_account_ids: Optional[List[int]] = None) -> List[str]:
        """List note titles stored in Milvus (``exclude_account_ids``: leave out the notes of these accounts)."""
        try:
            collection = self._ensure_collection()
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"
            results = collection.query(expr=expr, output_fields=["title", "account_id"])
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
            collection = self._ensure_collection()
            collection.load()
            
            expr = f"account_id == {account_id}"
            results = collection.query(expr=expr, output_fields=output_fields)
            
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

    def get_chunk_by_id(self, chunk_id: int, output_fields: Optional[List[str]] = None) -> Optional[dict]:
        """
        Get a single chunk by its ID (note_id * 10000 + chunk_index).
        
        Args:
            chunk_id: The chunk ID (note_id * 10000 + chunk_index)
            output_fields: Optional list of fields to return
            
        Returns:
            Dictionary with chunk data or None if not found
        """
        if output_fields is None:
            output_fields = [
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
        
        try:
            collection = self._ensure_collection()
            collection.load()
            
            expr = f"id == {chunk_id}"
            results = collection.query(expr=expr, output_fields=output_fields)
            
            if results:
                return results[0]
            return None
        except Exception as e:
            import logging
            logger = logging.getLogger(__name__)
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
        if output_fields is None:
            output_fields = [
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
        
        try:
            collection = self._ensure_collection()
            collection.load()
            
            expr = f"note_id == {note_id}"
            results = collection.query(expr=expr, output_fields=output_fields)
            
            # Sort by chunk_index
            results.sort(key=lambda x: x.get("chunk_index", 0))
            
            return results
        except Exception as e:
            import logging
            logger = logging.getLogger(__name__)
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
        if output_fields is None:
            output_fields = [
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
        
        try:
            collection = self._ensure_collection()
            collection.load()

            # Milvus Lite rejects `id >= 0` and limits above its 16384 query
            # window; `note_id >= 0` matches every chunk and works reliably.
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"

            results = collection.query(expr=expr, output_fields=output_fields, limit=min(limit, 16384))

            return results
        except Exception as e:
            import logging
            logger = logging.getLogger(__name__)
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
            collection = self._ensure_collection()
            collection.load()

            # Milvus Lite rejects `id >= 0` and limits above its 16384 query
            # window; `note_id >= 0` matches every chunk and works reliably.
            expr = "note_id >= 0"
            if account_id is not None:
                expr = f"account_id == {account_id}"

            # Use query with limit to count (16384 = Milvus Lite max query window)
            results = collection.query(expr=expr, output_fields=["id"], limit=16384)
            return len(results)
        except Exception as e:
            import logging
            logger = logging.getLogger(__name__)
            logger.error(f"Error counting chunks: {e}")
            return 0

    def delete_all_chunks(self):
        """
        Delete all chunks from Milvus (for cleanup/rebuild).
        """
        try:
            collection = self._ensure_collection()
            collection.load()
            
            # Delete all chunks
            collection.delete("id >= 0")
            collection.flush()
            
            import logging
            logger = logging.getLogger(__name__)
            logger.info("Deleted all chunks from Milvus")
        except Exception as e:
            import logging
            logger = logging.getLogger(__name__)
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
            self._connect_lite()
            return utility.has_collection(MILVUS_LEGACY_COLLECTION_NAME)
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
        try:
            self._connect_lite()
            if utility.has_collection(self.collection_name):
                status["exists"] = True
                status["chunks"] = self._count(Collection(self.collection_name))
            if self.legacy_collection_exists():
                status["legacy_exists"] = True
                status["legacy_chunks"] = self._count(Collection(MILVUS_LEGACY_COLLECTION_NAME))
        except Exception as exc:
            status["error"] = str(exc)
        return status

    @staticmethod
    def _iter_rows(collection: Collection, expr: str, output_fields: List[str], batch_size: int = 1000):
        """Yield every matching row. A plain query() is capped at 16384 rows in Milvus Lite, which would
        silently truncate big collections; the iterator pages through all of them."""
        iterator = collection.query_iterator(batch_size=batch_size, expr=expr, output_fields=output_fields)
        try:
            while True:
                page = iterator.next()
                if not page:
                    break
                yield from page
        finally:
            iterator.close()

    @classmethod
    def _count(cls, collection: Collection) -> int:
        collection.load()
        return sum(1 for _ in cls._iter_rows(collection, "note_id >= 0", ["note_id"]))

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

        legacy = Collection(MILVUS_LEGACY_COLLECTION_NAME)
        legacy.load()
        legacy_fields = {field.name for field in legacy.schema.fields}
        if "embedding" not in legacy_fields or "note_id" not in legacy_fields:
            logger.warning("Legacy collection has no usable schema; nothing to copy")
            return result
        dim = next(f for f in legacy.schema.fields if f.name == "embedding").params.get("dim")
        if dim and dim != self.embedding_dimension:
            raise ValueError(
                f"Legacy collection has {dim}-dimensional vectors but {self.embedding_dimension} are expected; "
                "re-embed the notes instead (mode=reembed)."
            )
        fields = [name for name in _COLUMNS if name in legacy_fields] + ["embedding"]

        note_ids = sorted({row["note_id"] for row in self._iter_rows(legacy, "note_id >= 0", ["note_id"])})
        collection = self._ensure_collection()
        collection.load()
        # Not has_embeddings(): it swallows errors and would report "nothing copied yet", duplicating chunks.
        already = {row["note_id"] for row in self._iter_rows(collection, "note_id >= 0", ["note_id"])}

        unusable = 0
        pending = [note_id for note_id in note_ids if note_id not in already]
        result["skipped_notes"] = len(note_ids) - len(pending)
        for start in range(0, len(pending), batch_notes):
            batch = pending[start:start + batch_notes]
            rows = list(self._iter_rows(legacy, f"note_id in [{','.join(str(n) for n in batch)}]", fields, batch_size=500))
            usable = [r for r in rows if r.get("embedding") is not None and len(r["embedding"]) == self.embedding_dimension]
            unusable += len(rows) - len(usable)
            rows = usable
            if not rows:
                continue
            columns = []
            for name in _COLUMNS:
                default = 0 if name in ("id", "account_id", "note_id", "chunk_index") else ""
                columns.append([r.get(name) if r.get(name) is not None else default for r in rows])
            if self._collection_has_flags(collection):
                # Unknown for copied rows: False never hides a note; the exact filter still runs after the search
                # and a note is flagged correctly the next time it is indexed.
                columns += [[False] * len(rows), [False] * len(rows)]
            columns.append([normalize_vector(list(r["embedding"])) for r in rows])
            collection.insert(columns)
            collection.flush()
            result["copied_chunks"] += len(rows)
            result["copied_notes"] += len({r["note_id"] for r in rows})

        result["unusable_chunks"] = unusable
        if drop_legacy and unusable:
            logger.warning("Not dropping the legacy collection: %d chunks could not be copied", unusable)
        elif drop_legacy:
            legacy.release()
            utility.drop_collection(MILVUS_LEGACY_COLLECTION_NAME)
            result["legacy_dropped"] = True
        return result
