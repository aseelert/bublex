"""
Document passages in the vector store (RAG for personal sources)
================================================================

The text of the files in the document folders, split into passages and embedded with the same model as the
notes, in a Milvus Lite collection of its own (``personal_documents_v1``) next to the notes collection. Notes
and documents never mix: note search does not see documents, and documents are never copied into notes.

Collection schema:
    - id: INT64 (auto)
    - doc_key: VARCHAR(64)  sha1 of the file path, to delete or replace one file's passages
    - source: VARCHAR(16)   "documents" or "wiki"
    - account_id: INT64     the account the file belongs to (from its folder or its links); 0 = every account,
                            -1 = an account that is not in Bublex
    - chunk_index: INT64
    - title: VARCHAR(512)   file name without extension
    - modified: VARCHAR(16) file date (YYYY-MM-DD)
    - chunk_text: VARCHAR(8192)
    - embedding: FLOAT_VECTOR(1024), L2-normalised, metric IP (= cosine), as for notes

``embed`` (text -> vector) is injectable, and so is the Milvus Lite file (``uri``, opened with ``MilvusClient``), so tests run
against a temporary Milvus Lite file with fake vectors and never touch the real store or Ollama.
"""
from __future__ import annotations

import hashlib
import logging
import os
from typing import Callable, Dict, List, Optional

from app import config
from app.config import MILVUS_EMBEDDING_DIMENSION
from app.services.milvus_service import VECTOR_METRIC, normalize_vector, similarity_score

logger = logging.getLogger(__name__)

COLLECTION = "personal_documents_v1"
GENERAL = 0  # account_id of passages that belong to every account (general wiki pages)
OTHER = -1   # account_id of pages about an account that is not in Bublex: kept in the store, never searched
SOURCES = ("documents", "wiki")
MAX_CHUNKS_PER_FILE = 400  # about 400 x 1200 characters; the rest of a very long file is not embedded
MIN_SCORE = 0.35


def doc_key(path: str) -> str:
    return hashlib.sha1(path.encode("utf-8")).hexdigest()


def _quote(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def default_embed(text: str) -> List[float]:
    from app.services.embedding_service import EmbeddingService

    return EmbeddingService().generate_embedding(text)


# mxbai-embed-large is trained with this instruction on queries (not on passages); without it, search is weaker
QUERY_PREFIX = {"mxbai-embed-large": "Represent this sentence for searching relevant passages: "}


def query_text(question: str) -> str:
    from app.config import OLLAMA_EMBEDDING_MODEL
    from app.services import embedding_provider

    if embedding_provider.is_outside():  # the instruction belongs to the local mxbai model only (#98)
        return question
    model = (OLLAMA_EMBEDDING_MODEL or "").split(":")[0]
    return QUERY_PREFIX.get(model, "") + question


def default_chunks(text: str) -> List[str]:
    from app.services.embedding_service import EmbeddingService

    return EmbeddingService.chunk_text(EmbeddingService.__new__(EmbeddingService), text)


def collection_for_model() -> str:
    """The passages collection of the configured embedding model. The local Ollama keeps ``personal_documents_v1``;
    an outside model (#98) gets a collection of its own, so a search never compares vectors of two models."""
    try:
        from app.services import embedding_provider

        if embedding_provider.is_outside():
            label = embedding_provider.model_id()
            return f"{COLLECTION}_{hashlib.sha1(label.encode('utf-8')).hexdigest()[:10]}"
    except Exception:  # noqa: BLE001 - settings unreadable: the local default
        pass
    return COLLECTION


def _configured_dimension() -> int:
    try:
        from app.services import embedding_provider

        return int(embedding_provider.dimension())
    except Exception:  # noqa: BLE001
        return MILVUS_EMBEDDING_DIMENSION


class DocumentVectors:
    """Document passages in the vector store. ``uri`` is the Milvus Lite file (default: the notes store);
    ``alias`` is kept for older callers and no longer used (MilvusClient keeps one client per file).

    ``collection`` and ``dimension`` default to the configured embedding model (``collection_for_model``).
    ``embedded_marker`` is what the sync state stores for a file embedded into this collection: ``True`` for the
    default collection (as before), the model label for an outside model, so a file is embedded again after the
    model was switched (``is_embedded``)."""

    def __init__(self, uri: Optional[str] = None, alias: str = "default", embed: Callable[[str], List[float]] = default_embed,
                 chunks: Callable[[str], List[str]] = default_chunks, dimension: Optional[int] = None,
                 collection: Optional[str] = None):
        self.uri = uri or f"{config.MILVUS_DATA_PATH}/milvus_lite.db"
        self.alias, self.embed, self.chunks = alias, embed, chunks
        self.dimension = int(dimension) if dimension else _configured_dimension()
        self.collection_name = collection or collection_for_model()
        self.embedded_marker = True
        if self.collection_name != COLLECTION:
            from app.services import embedding_provider

            self.embedded_marker = embedding_provider.model_id()
        self._client = None

    def is_embedded(self, value) -> bool:
        """Was a file with this sync-state value embedded into this collection (by this model)?"""
        return value == self.embedded_marker

    # ── connection ───────────────────────────────────────────────────────────
    def client(self):
        """The MilvusClient of the store, with the passages collection created and loaded."""
        if self._client is not None:
            return self._client
        from pymilvus import DataType, MilvusClient

        from app.services.milvus_service import ensure_loaded, get_client, ivf_index

        client = get_client(self.uri)
        if not client.has_collection(self.collection_name):
            schema = MilvusClient.create_schema(auto_id=True, enable_dynamic_field=False,
                                                description="Personal sources: document passages")
            schema.add_field("id", DataType.INT64, is_primary=True, auto_id=True)
            schema.add_field("doc_key", DataType.VARCHAR, max_length=64)
            schema.add_field("source", DataType.VARCHAR, max_length=16)
            schema.add_field("account_id", DataType.INT64)
            schema.add_field("chunk_index", DataType.INT64)
            schema.add_field("title", DataType.VARCHAR, max_length=512)
            schema.add_field("modified", DataType.VARCHAR, max_length=16)
            schema.add_field("chunk_text", DataType.VARCHAR, max_length=8192)
            schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=self.dimension)
            client.create_collection(self.collection_name, schema=schema, index_params=ivf_index(client))
        ensure_loaded(client, self.uri, self.collection_name)
        self._client = client
        return client

    # ── writing ──────────────────────────────────────────────────────────────
    def replace(self, path: str, account_id: int, title: str, modified: str, text: str, source: str = "documents") -> int:
        """Embed one file's text, replacing its earlier passages. Returns the number of passages."""
        key = doc_key(path)
        parts = [c for c in self.chunks(text) if c.strip()][:MAX_CHUNKS_PER_FILE]
        vectors = [normalize_vector(self.embed(f"{title}\n{c}")) for c in parts]  # all before deleting: Ollama may fail
        client = self.client()
        client.delete(self.collection_name, filter=f"doc_key == {_quote(key)}")
        if parts:
            client.insert(self.collection_name, [
                {"doc_key": key, "source": source, "account_id": account_id, "chunk_index": index, "title": title[:500],
                 "modified": modified or "", "chunk_text": part[:8000], "embedding": vector}
                for index, (part, vector) in enumerate(zip(parts, vectors))
            ])
        client.flush(self.collection_name)
        if parts:  # issue #97: a flushed insert is sometimes readable only a moment later
            from app.services.milvus_service import wait_until_visible

            wait_until_visible(client, self.collection_name, f"doc_key == {_quote(key)}", len(parts))
        return len(parts)

    def remove(self, path: str) -> None:
        client = self.client()
        client.delete(self.collection_name, filter=f"doc_key == {_quote(doc_key(path))}")
        client.flush(self.collection_name)

    def keep_only(self, paths: List[str], source: str = "documents") -> int:
        """Delete the passages of every file of ``source`` not in ``paths`` (deleted or moved out of the folders)."""
        client = self.client()
        keep = {doc_key(p) for p in paths}
        stale, offset = set(), 0
        while True:
            rows = client.query(self.collection_name, filter=f"chunk_index == 0 and source == {_quote(source)}", output_fields=["doc_key"],
                                limit=1000, offset=offset)
            stale |= {r["doc_key"] for r in rows if r["doc_key"] not in keep}
            if len(rows) < 1000:
                break
            offset += 1000
        for key in stale:
            client.delete(self.collection_name, filter=f"doc_key == {_quote(key)}")
        if stale:
            client.flush(self.collection_name)
        return len(stale)

    # ── reading ──────────────────────────────────────────────────────────────
    def search(self, question: str, account_id: int, limit: int = 5, per_file: int = 2, source: str = "documents") -> List[Dict[str, object]]:
        """The passages of ``source`` closest in meaning to the question, from the account's own files and (for the
        wiki) the general pages; at most ``per_file`` passages per file."""
        accounts = f"account_id in [{int(account_id)}, {GENERAL}]" if source == "wiki" else f"account_id == {int(account_id)}"
        return self._search(question, f"{accounts} and source == {_quote(source)}", limit, per_file)

    def search_all(self, question: str, limit: int = 8, per_file: int = 1, source: str = "wiki") -> List[Dict[str, object]]:
        """The passages of ``source`` closest in meaning to the question, whatever account they belong to (the
        Search page and the wiki search). The caller decides which of them may be shown."""
        return self._search(question, f"source == {_quote(source)}", limit, per_file)

    def _search(self, question: str, expr: str, limit: int, per_file: int) -> List[Dict[str, object]]:
        client = self.client()
        hits = client.search(self.collection_name, data=[normalize_vector(self.embed(query_text(question)))], anns_field="embedding",
                             search_params={"metric_type": VECTOR_METRIC, "params": {"nprobe": 16}}, limit=limit * 4,
                             filter=expr, output_fields=["doc_key", "account_id", "title", "modified", "chunk_text"])
        out, per = [], {}
        for hit in hits[0] if hits else []:
            score = similarity_score(hit["distance"])
            ent = hit.get("entity") or {}
            key = ent.get("doc_key")
            if score < MIN_SCORE or per.get(key, 0) >= per_file:
                continue
            per[key] = per.get(key, 0) + 1
            out.append({"title": ent.get("title"), "modified": ent.get("modified"), "text": ent.get("chunk_text"),
                        "account_id": ent.get("account_id"), "score": round(score, 3), "key": key})
            if len(out) >= limit:
                break
        return out

    def count(self, account_id: Optional[int] = None, source: str = "documents") -> int:
        client = self.client()
        expr = (f"account_id == {int(account_id)}" if account_id is not None else "chunk_index >= 0") + f" and source == {_quote(source)}"
        return len(client.query(self.collection_name, filter=expr, output_fields=["id"], limit=16384))
