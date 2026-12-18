"""
Embedding Service for Text Embeddings
======================================

Service class for generating text embeddings using Ollama.

Purpose:
    Converts note text and metadata into vector embeddings for semantic search.
    Handles text chunking for long documents and context building.

Key Methods:
    - generate_embedding(): Generate embedding for arbitrary text
    - generate_note_embedding(): Generate embedding of one chunk with note metadata in front
    - build_metadata(): The small, language-neutral metadata header
    - chunk_text(): Split markdown into section based chunks

Context Building (generate_note_embedding):
    Title, location, date, account, assigned persons, tags, opportunities and the account team,
    then the content chunk. The labels are language neutral (Title, Location, Date, Account,
    Team, Tags ...). Metadata has a small fixed budget (METADATA_BUDGET characters, each field
    capped), so the content chunk always fits into MAX_CONTEXT_LENGTH and is never cut.
    Persons come from the structured assignments only; nothing is guessed from the text.

Chunking Strategy (chunk_text):
    - Markdown aware: one chunk per section (heading plus the paragraphs under it); very small
      sections are joined with the next one. Line breaks are kept.
    - Tables and code blocks stay in one piece; a table that is too big is split by rows and
      every part repeats the header row
    - A long section is split at paragraph boundaries, the heading is repeated in every part,
      and the last paragraph is carried over as overlap when it is short enough
    - A single paragraph longer than the chunk size is split at word boundaries with an overlap
    - Max chunk size: 1100 characters by default, overlap 200
    - Base64 images are replaced with "[Image attached]"

Related Files:
    - app/services/ollama_service.py: Calls Ollama API for embeddings
    - app/services/milvus_service.py: Stores the generated embeddings
    - app/api/notes.py: _upsert_note_embedding() calls this service
    - app/config.py: OLLAMA_EMBEDDING_MODEL setting

Embedding Model:
    Default: mxbai-embed-large (1024 dimensions)
    Configurable via ai_settings table or OLLAMA_EMBEDDING_MODEL env var
"""
import re
from typing import List

from app.config import OLLAMA_EMBEDDING_MODEL
from app.services.ai_status import AiUnavailableError
from app.services.ollama_service import OllamaService

_TABLE_SEPARATOR = re.compile(r"^\s*\|[\s:|-]+\|?\s*$")


class EmbeddingService:
    """Service for generating text embeddings."""

    # Fixed budget: the metadata never grows beyond METADATA_BUDGET characters; the rest of
    # MAX_CONTEXT_LENGTH is for the content chunk (chunk size 1100 fits with room to spare).
    MAX_CONTEXT_LENGTH = 1500
    METADATA_BUDGET = 380
    FIELD_CAPS = {
        "title": 110, "location": 70, "date": 30, "account": 50,
        "team": 60, "tags": 60, "opportunities": 50, "account_team": 50,
    }
    MIN_SECTION_CHARS = 150

    _HEADING = re.compile(r"^\s{0,3}#{1,6}\s+\S")
    _TABLE_LINE = re.compile(r"^\s*\|")
    _FENCE = re.compile(r"^\s*(```|~~~)")

    def __init__(self):
        """Initialize embedding service."""
        self.ollama_service = OllamaService()
        self.embedding_model = OLLAMA_EMBEDDING_MODEL

    def generate_embedding(self, text: str) -> List[float]:
        """Generate embedding for text: with the local Ollama, or with the OpenAI-compatible server chosen in
        Settings → AI → Search index model (``embedding_provider``, #98). Refused (``VectorStoreOffError``) while
        search by meaning is off (#114): no embedding request leaves the app then."""
        from app.services import embedding_provider, vector_store
        from app.services.ai_switch import require_ai

        require_ai()  # AI off: the AI error (ai_off), as before
        vector_store.require()

        if embedding_provider.is_outside():
            return embedding_provider.embed(text)
        try:
            return self.ollama_service.generate_embedding(text)
        except AiUnavailableError:
            raise
        except Exception as e:
            raise Exception(f"Failed to generate embedding: {str(e)}")

    # ------------------------------------------------------------------
    # Context
    # ------------------------------------------------------------------

    @staticmethod
    def _cap(value: str, limit: int) -> str:
        value = " ".join((value or "").split())
        return value if len(value) <= limit else value[: max(limit - 3, 0)].rstrip() + "..."

    def build_metadata(
        self,
        title: str = "",
        account_name: str = "",
        assigned_persons: List[str] = None,
        tags: List[str] = None,
        opportunities: List[str] = None,
        account_persons: List[str] = None,
        location: str = "",
        due_date: str = "",
    ) -> str:
        """Language-neutral metadata header, at most METADATA_BUDGET characters."""
        caps = self.FIELD_CAPS
        fields = [
            ("Title", title, "title"),
            ("Location", location, "location"),
            ("Date", due_date, "date"),
            ("Account", account_name, "account"),
            ("Team", ", ".join(assigned_persons or []), "team"),
            ("Tags", ", ".join(tags or []), "tags"),
            ("Opportunities", ", ".join(opportunities or []), "opportunities"),
            ("Account team", ", ".join(account_persons or []), "account_team"),
        ]
        parts: List[str] = []
        used = 0
        for label, value, key in fields:
            if not value:
                continue
            part = f"{label}: {self._cap(value, caps[key])}"
            if used + len(part) + 1 > self.METADATA_BUDGET:
                continue  # skip what no longer fits; title, location and date come first
            parts.append(part)
            used += len(part) + 1
        return "\n".join(parts)

    def generate_note_embedding(
        self,
        title: str,
        content: str,
        account_name: str = "",
        assigned_persons: List[str] = None,
        tags: List[str] = None,
        opportunities: List[str] = None,
        account_persons: List[str] = None,
        location: str = "",
        due_date: str = "",
    ) -> List[float]:
        """
        Generate the embedding of one content chunk with the note metadata in front.

        The chunk comes from chunk_text() (at most ~1100 characters) and the metadata has a fixed
        budget, so together they stay below MAX_CONTEXT_LENGTH and the content is not cut. If a
        caller still passes a longer chunk it is cut at the limit and a warning is logged.
        """
        import logging

        logger = logging.getLogger(__name__)
        metadata = self.build_metadata(
            title=title, account_name=account_name, assigned_persons=assigned_persons, tags=tags,
            opportunities=opportunities, account_persons=account_persons, location=location, due_date=due_date,
        )
        room = self.MAX_CONTEXT_LENGTH - len(metadata) - 1
        content = content or ""
        if len(content) > room:
            logger.warning(
                "Content chunk longer than the embedding budget (%s > %s chars) for note %r; cut. Use chunk_text().",
                len(content), room, (title or "")[:50],
            )
            content = content[:room]
        context = f"{metadata}\n{content}" if metadata else content
        return self.generate_embedding(context)

    # ------------------------------------------------------------------
    # Chunking
    # ------------------------------------------------------------------

    @classmethod
    def _sections(cls, text: str) -> List[dict]:
        """Split markdown into sections: {"heading": str, "blocks": [str]}; a block is a paragraph, table or code block."""
        sections: List[dict] = [{"heading": "", "blocks": []}]
        current: List[str] = []

        def flush():
            if current:
                block = "\n".join(current).strip("\n")
                if block.strip():
                    sections[-1]["blocks"].append(block)
                current.clear()

        in_fence = False
        previous_table = False
        for line in text.split("\n"):
            line = line.rstrip()
            if cls._FENCE.match(line):
                if not in_fence:
                    flush()
                current.append(line)
                if in_fence:
                    flush()
                in_fence = not in_fence
                continue
            if in_fence:
                current.append(line)
                continue
            if cls._HEADING.match(line):
                flush()
                sections.append({"heading": line.strip(), "blocks": []})
                previous_table = False
                continue
            if not line.strip():
                flush()
                previous_table = False
                continue
            is_table = bool(cls._TABLE_LINE.match(line))
            if current and is_table != previous_table:
                flush()  # a table and the paragraph next to it are separate blocks
            current.append(line)
            previous_table = is_table
        flush()
        return [s for s in sections if s["heading"] or s["blocks"]]

    @staticmethod
    def _split_words(text: str, max_chars: int, overlap: int) -> List[str]:
        """Split one long paragraph at word boundaries with an overlap."""
        flat = " ".join(text.split())
        pieces: List[str] = []
        start, length = 0, len(flat)
        while start < length:
            end = min(start + max_chars, length)
            if end < length:
                cut = flat.rfind(" ", start, end)
                if cut > start + max_chars // 4:
                    end = cut
            piece = flat[start:end].strip()
            if piece:
                pieces.append(piece)
            if end >= length:
                break
            start = max(end - overlap, start + 1)
        return pieces

    @staticmethod
    def _split_lines(lines: List[str], max_chars: int) -> List[str]:
        pieces: List[str] = []
        current: List[str] = []
        size = 0
        for line in lines:
            line = line[:max_chars]
            if current and size + len(line) + 1 > max_chars:
                pieces.append("\n".join(current))
                current, size = [], 0
            current.append(line)
            size += len(line) + 1
        if current:
            pieces.append("\n".join(current))
        return pieces

    @classmethod
    def _split_block(cls, block: str, max_chars: int, overlap: int) -> List[str]:
        """Pieces of one block, each <= max_chars; tables split by rows and repeat the header."""
        if len(block) <= max_chars:
            return [block]
        lines = block.split("\n")
        if cls._TABLE_LINE.match(lines[0]):
            header = lines[:2] if len(lines) > 1 and _TABLE_SEPARATOR.match(lines[1]) else lines[:1]
            head_text = "\n".join(header)
            pieces: List[str] = []
            current = list(header)
            size = len(head_text)
            for row in lines[len(header):]:
                if len(row) + len(head_text) + 1 > max_chars:  # a monster row: split its text
                    if len(current) > len(header):
                        pieces.append("\n".join(current))
                    for part in cls._split_words(row, max(max_chars - len(head_text) - 1, 50), 0):
                        pieces.append(head_text + "\n" + part)
                    current, size = list(header), len(head_text)
                    continue
                if size + len(row) + 1 > max_chars and len(current) > len(header):
                    pieces.append("\n".join(current))
                    current, size = list(header), len(head_text)
                current.append(row)
                size += len(row) + 1
            if len(current) > len(header):
                pieces.append("\n".join(current))
            return pieces
        if block.lstrip().startswith(("```", "~~~")):
            return cls._split_lines(lines, max_chars)
        return cls._split_words(block, max_chars, overlap)

    @classmethod
    def _section_chunks(cls, section: dict, max_chars: int, overlap: int) -> List[str]:
        heading = section["heading"]
        blocks = list(section["blocks"])
        prefix = heading + "\n" if heading else ""
        if len(prefix) > max_chars // 2:  # absurd heading: treat it as plain text
            blocks = [heading] + blocks
            heading, prefix = "", ""
        room = max_chars - len(prefix)
        chunks: List[str] = []
        current: List[str] = []
        size = 0
        for block in blocks:
            for piece in cls._split_block(block, room, overlap):
                if current and size + len(piece) + 2 > room:
                    chunks.append(prefix + "\n\n".join(current))
                    last = current[-1]
                    keep = len(last) <= overlap and len(last) + len(piece) + 2 <= room
                    current = [last] if keep else []
                    size = sum(len(c) + 2 for c in current)
                current.append(piece)
                size += len(piece) + 2
        if current:
            chunks.append(prefix + "\n\n".join(current))
        elif heading:
            chunks.append(heading)
        return chunks

    def chunk_text(self, text: str, max_chars: int = 1100, overlap: int = 200) -> List[str]:
        """
        Split markdown into chunks of at most ``max_chars`` characters.

        One chunk per section (heading plus the text under it); tables and code blocks stay
        whole; a long section is split between paragraphs and repeats its heading; tiny
        sections are joined with the next one. Line breaks are kept.
        """
        if not text:
            return []
        # Remove base64 images before chunking (they're too large)
        text = re.sub(r'!\[[^\]]*\]\(data:image/[^;]+;base64,[^\)]+\)', '[Image attached]', text)
        text = re.sub(r'data:image/[^;]+;base64,[A-Za-z0-9+/=]{100,}', '[Image attached]', text)
        text = text.replace("\r\n", "\n").replace("\r", "\n")

        raw: List[str] = []
        for section in self._sections(text):
            raw.extend(self._section_chunks(section, max_chars, overlap))

        # A heading-only or one-line section would become a useless vector: join it with the next.
        chunks: List[str] = []
        carry = ""
        for index, piece in enumerate(raw):
            if carry:
                joined = f"{carry}\n\n{piece}"
                if len(joined) <= max_chars:
                    piece = joined
                else:
                    chunks.append(carry)
                carry = ""
            if len(piece) < self.MIN_SECTION_CHARS and index < len(raw) - 1:
                carry = piece
            else:
                chunks.append(piece)
        if carry:
            chunks.append(carry)
        return [c.strip() for c in chunks if c.strip()]
