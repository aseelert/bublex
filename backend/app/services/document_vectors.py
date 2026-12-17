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

``embed`` (text -> vector) is injectable, and so is the Milvus connection (``uri``/``alias``), so tests run
against a temporary Milvus Lite file with fake vectors and never touch the real store or Ollama.
"""
from __future__ import annotations

import hashlib
import logging
import os
from typing import Callable, Dict, List, Optional

from app.config import MILVUS_DATA_PATH, MILVUS_EMBEDDING_DIMENSION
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

    model = (OLLAMA_EMBEDDING_MODEL or "").split(":")[0]
    return QUERY_PREFIX.get(model, "") + question


def default_chunks(text: str) -> List[str]:
    from app.services.embedding_service import EmbeddingService

    return EmbeddingService.chunk_text(EmbeddingService.__new__(EmbeddingService), text)


class DocumentVectors:
    def __init__(self, uri: Optional[str] = None, alias: str = "default", embed: Callable[[str], List[float]] = default_embed,
                 chunks: Callable[[str], List[str]] = default_chunks, dimension: int = MILVUS_EMBEDDING_DIMENSION):
        self.uri = uri or f"{MILVUS_DATA_PATH}/milvus_lite.db"
        self.alias, self.embed, self.chunks, self.dimension = alias, embed, chunks, dimension
        self._collection = None

    # ── connection ───────────────────────────────────────────────────────────
    def collection(self):
        if self._collection is not None:
            return self._collection
        from pymilvus import Collection, CollectionSchema, DataType, FieldSchema, connections, utility

        os.makedirs(os.path.dirname(self.uri) or ".", exist_ok=True)
        if not connections.has_connection(self.alias):
            connections.connect(alias=self.alias, uri=self.uri)
        if utility.has_collection(COLLECTION, using=self.alias):
            col = Collection(COLLECTION, using=self.alias)
        else:
            fields = [
                FieldSchema(name="id", dtype=DataType.INT64, is_primary=True, auto_id=True),
                FieldSchema(name="doc_key", dtype=DataType.VARCHAR, max_length=64),
                FieldSchema(name="source", dtype=DataType.VARCHAR, max_length=16),
                FieldSchema(name="account_id", dtype=DataType.INT64),
                FieldSchema(name="chunk_index", dtype=DataType.INT64),
                FieldSchema(name="title", dtype=DataType.VARCHAR, max_length=512),
                FieldSchema(name="modified", dtype=DataType.VARCHAR, max_length=16),
                FieldSchema(name="chunk_text", dtype=DataType.VARCHAR, max_length=8192),
                FieldSchema(name="embedding", dtype=DataType.FLOAT_VECTOR, dim=self.dimension),
            ]
            col = Collection(COLLECTION, CollectionSchema(fields, "Personal sources: document passages"), using=self.alias)
            col.create_index("embedding", {"metric_type": VECTOR_METRIC, "index_type": "IVF_FLAT", "params": {"nlist": 128}})
        col.load()
        self._collection = col
        return col

    # ── writing ──────────────────────────────────────────────────────────────
    def replace(self, path: str, account_id: int, title: str, modified: str, text: str, source: str = "documents") -> int:
        """Embed one file's text, replacing its earlier passages. Returns the number of passages."""
        key = doc_key(path)
        parts = [c for c in self.chunks(text) if c.strip()][:MAX_CHUNKS_PER_FILE]
        vectors = [normalize_vector(self.embed(f"{title}\n{c}")) for c in parts]  # all before deleting: Ollama may fail
        col = self.collection()
        col.delete(f"doc_key == {_quote(key)}")
        if parts:
            col.insert([[key] * len(parts), [source] * len(parts), [account_id] * len(parts), list(range(len(parts))),
                        [title[:500]] * len(parts), [modified or ""] * len(parts), [c[:8000] for c in parts], vectors])
        col.flush()
        return len(parts)

    def remove(self, path: str) -> None:
        col = self.collection()
        col.delete(f"doc_key == {_quote(doc_key(path))}")
        col.flush()

    def keep_only(self, paths: List[str], source: str = "documents") -> int:
        """Delete the passages of every file of ``source`` not in ``paths`` (deleted or moved out of the folders)."""
        col = self.collection()
        keep = {doc_key(p) for p in paths}
        stale, offset = set(), 0
        while True:
            rows = col.query(expr=f"chunk_index == 0 and source == {_quote(source)}", output_fields=["doc_key"], limit=1000, offset=offset)
            stale |= {r["doc_key"] for r in rows if r["doc_key"] not in keep}
            if len(rows) < 1000:
                break
            offset += 1000
        for key in stale:
            col.delete(f"doc_key == {_quote(key)}")
        if stale:
            col.flush()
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
        col = self.collection()
        hits = col.search(data=[normalize_vector(self.embed(query_text(question)))], anns_field="embedding",
                          param={"metric_type": VECTOR_METRIC, "params": {"nprobe": 16}}, limit=limit * 4,
                          expr=expr, output_fields=["doc_key", "account_id", "title", "modified", "chunk_text"])
        out, per = [], {}
        for hit in hits[0] if hits else []:
            score = similarity_score(hit.distance)
            ent = hit.entity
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
        col = self.collection()
        expr = (f"account_id == {int(account_id)}" if account_id is not None else "chunk_index >= 0") + f" and source == {_quote(source)}"
        return len(col.query(expr=expr, output_fields=["id"], limit=16384))
