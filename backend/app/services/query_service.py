"""
Query Classification and Hybrid Query Service
==============================================

Service class for processing user queries using both SQLite and Milvus.

Purpose:
    Classifies user queries and routes them to appropriate data sources:
    - Metadata queries → SQLite (accounts, persons, relationships)
    - Content queries → Milvus (semantic search on note embeddings)
    - Hybrid queries → Both sources combined

Query Types:
    - 'metadata': Questions about account structure, persons, assignments
      Example: "Who works for account XYZ?"
    - 'content': Questions about note content, discussions, action items
      Example: "What were the main topics in the last meeting?"
    - 'hybrid': Questions requiring both metadata and content
      Example: "Summarize everything about account XYZ"

Key Methods:
    - classify_query(): Determine query type from patterns
    - process_metadata_query(): Query SQLite for structured data
    - process_content_query(): Query Milvus for semantic matches
    - process_hybrid_query(): Combine both approaches
    - format_context_for_ollama(): Format results as LLM context

Special Query Handling:
    - Tag searches: "notes with tag nimbus.data" → filter by tag
    - Generic queries: "tell me everything" → fetch all notes for account
    - Person queries: "who was part of meetings" → join with assignments

Related Files:
    - app/api/ai.py: Uses QueryService for chat context
    - app/services/milvus_service.py: Semantic search
    - app/services/embedding_service.py: Query embedding generation
    - app/models/account.py, note.py, person.py: SQLite models

Context Formatting:
    Results are formatted as structured text for the LLM:
    - Account info, persons, roles
    - Note titles, content chunks, tags
    - Meeting participants, opportunities

Similarity Thresholds:
    - Default: SEARCH_MIN_SCORE (cosine score, see app/config.py), or the value of the
      configured embedding model from SEARCH_SCORES_BY_MODEL (config.score_thresholds)
    - Team/person queries: SEARCH_MIN_SCORE_TEAM (more lenient)
    While the embedding model has changed and the index is not rebuilt, content questions use
    the keyword index only (vector_state.vector_search_paused). The same while search by meaning is off (#114,
    services/vector_store.py): then Milvus is not asked at all; an account's notes and selected notes come from the
    database.
    When even the best result scores below the threshold, no results are returned
"""
import json
import re
import logging
import unicodedata
from typing import Dict, List, Optional, Tuple

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.note import Note as NoteModel, NoteAssignment
from app.models.person import Person as PersonModel
from app.config import score_thresholds
from app.services.milvus_service import MilvusService
from app.services.embedding_service import EmbeddingService
from app.services.embedding_queue import configured_embedding_model
from app.services import vector_store
from app.services.vector_state import vector_search_paused

logger = logging.getLogger(__name__)


KEYWORD_FALLBACK_NOTICE = "Semantic search is unavailable (the question could not be embedded), so this answer uses keyword matches only."


class QueryService:
    """Service for classifying and processing queries."""

    def __init__(self, db: Session):
        """Initialize query service."""
        self.db = db
        self.milvus_service = MilvusService()
        self.embedding_service = EmbeddingService()

    def classify_query(self, query: str) -> str:
        """
        Route a question. Language-neutral: every question is answered from both sources ('hybrid').

        The old English word patterns sent German questions to 'hybrid' by accident and made English ones
        'metadata' or 'content' by the luck of the wording. Entities (account, person, period) come from
        ``extract_entities`` now, not from words in the question. Kept as a method so callers that ask for a
        route keep working.
        """
        return 'hybrid'

    # -- entity extraction (account / person / period), language neutral ---------------------------------------

    @staticmethod
    def _fold(text: str) -> str:
        """Lower-case and accent-free ('Müller' -> 'muller'), so matching does not depend on typing accents."""
        decomposed = unicodedata.normalize("NFKD", text or "")
        return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).casefold()

    def _match_names(self, query: str, names: List[str]) -> Optional[str]:
        """The longest known name that occurs in the question as a whole word, or None."""
        folded = self._fold(query)
        best: Optional[str] = None
        best_len = 0
        for name in names:
            key = self._fold(name).strip()
            if len(key) < 3:
                continue
            if re.search(r'(?<!\w)' + re.escape(key) + r'(?!\w)', folded) and len(key) > best_len:
                best, best_len = name, len(key)
        return best

    def _known_names(self) -> Tuple[List[str], List[str]]:
        accounts = [row[0] for row in self.db.query(AccountModel.name).filter(AccountModel.archived_at.is_(None)).all() if row[0]]
        people = [row[0] for row in self.db.query(PersonModel.name).all() if row[0]]
        return accounts, people

    def extract_entities_fallback(self, query: str) -> Dict:
        """Deterministic extraction without a model: known account and person names found in the question."""
        accounts, people = self._known_names()
        return {"account": self._match_names(query, accounts), "person": self._match_names(query, people), "date_from": None, "date_to": None, "source": "names"}

    def extract_entities(self, query: str, use_llm: bool = True) -> Dict:
        """
        Account, person and date range of a question, in any language.

        A small Ollama call with a JSON schema reads the question (it sees only the known names, and what it
        returns is checked against them). When Ollama is down, answers badly or ``use_llm`` is False, the
        deterministic name matching of ``extract_entities_fallback`` is used.

        Returns:
            {"account": str|None, "person": str|None, "date_from": 'YYYY-MM-DD'|None, "date_to": ...|None, "source": 'llm'|'names'}
        """
        fallback = self.extract_entities_fallback(query)
        if not use_llm:
            return fallback
        accounts, people = self._known_names()
        try:
            from datetime import date
            from app.services.ollama_service import OllamaService
            schema = {
                "type": "object",
                "properties": {
                    "account": {"type": ["string", "null"]},
                    "person": {"type": ["string", "null"]},
                    "date_from": {"type": ["string", "null"]},
                    "date_to": {"type": ["string", "null"]},
                },
                "required": ["account", "person", "date_from", "date_to"],
            }
            prompt = (
                "Read the question (any language) and extract what it is about. Reply with JSON only.\n"
                "- account: the exact name from the account list that the question is about, else null\n"
                "- person: the exact name from the people list that the question is about, else null\n"
                "- date_from, date_to: the period the question restricts to as YYYY-MM-DD, else null\n"
                f"Today is {date.today().isoformat()}.\n"
                f"Accounts: {json.dumps(accounts[:300], ensure_ascii=False)}\n"
                f"People: {json.dumps(people[:300], ensure_ascii=False)}\n"
                f"Question: {query}\nJSON:"
            )
            from app.services import text_generation

            if text_generation.routed_elsewhere("chat_understanding"):
                answer = text_generation.complete(prompt, feature="chat_understanding")
                match = re.search(r"\{.*\}", answer or "", re.S)
                data = json.loads(match.group(0)) if match else None
            else:
                from app.services import ai_activity

                with ai_activity.for_feature("chat_understanding"):
                    data = OllamaService().generate_json(prompt, schema)
            if not isinstance(data, dict):
                raise ValueError("not an object")
        except Exception as exc:  # Ollama down, timeout, bad JSON: fall back
            logger.info("Entity extraction by model failed, using name matching: %s", exc)
            return fallback

        def _valid_date(value) -> Optional[str]:
            if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value.strip()):
                return value.strip()
            return None

        def _known(value, names: List[str]) -> Optional[str]:
            if not isinstance(value, str) or not value.strip():
                return None
            return next((n for n in names if self._fold(n) == self._fold(value).strip()), None)

        return {
            "account": _known(data.get("account"), accounts) or fallback["account"],
            "person": _known(data.get("person"), people) or fallback["person"],
            "date_from": _valid_date(data.get("date_from")),
            "date_to": _valid_date(data.get("date_to")),
            "source": "llm",
        }

    def extract_account_name(self, query: str) -> Optional[str]:
        """The known account named in the question (any language), or None."""
        return self.extract_entities_fallback(query)["account"]

    def process_metadata_query(self, query: str, account_name: Optional[str] = None) -> Dict:
        """
        Process metadata query using SQLite.

        Args:
            query: User query

        Returns:
            Query results with metadata
        """
        query_lower = query.lower()
        account_name = account_name or self.extract_account_name(query)

        # Find account if mentioned
        account = None
        if account_name:
            account = (
                self.db.query(AccountModel)
                .filter(AccountModel.name.ilike(f"%{account_name}%"))
                .first()
            )

        # Who works for account?
        if account and re.search(r'who\s+(works|is assigned)', query_lower):
            return {
                "type": "metadata",
                "account": account.name,
                "persons": self._get_account_persons(account),
            }

        # Which persons work for account?
        if account and re.search(r'which\s+(persons|people)', query_lower):
            return {
                "type": "metadata",
                "account": account.name,
                "persons": self._get_account_persons(account),
            }

        # Who was part of last meetings?
        if account and re.search(r'who\s+was\s+part\s+of\s+(the\s+)?last\s+meetings?', query_lower):
            return {
                "type": "metadata",
                "account": account.name,
                "meeting_participants": self._get_last_meeting_participants(account.id),
            }

        # Default: return account info
        if account:
            return {
                "type": "metadata",
                "account": account.name,
                "account_info": {
                    "name": account.name,
                    "regional_zuordnung": account.regional_zuordnung,
                    "persons": self._get_account_persons(account),
                },
            }

        return {"type": "metadata", "message": "No account found in query"}

    def _get_account_persons(self, account: AccountModel) -> List[Dict]:
        """Get all persons assigned to an account."""
        persons = []
        for person in account.assigned_persons:
            if not person:
                continue
            role_name = person.role.name if person.role else person.role_type
            persons.append({
                "name": person.name,
                "role": role_name,
                "role_type": person.role_type,
            })

        return persons

    def _get_last_meeting_participants(self, account_id: int, limit: int = 5) -> List[Dict]:
        """Get participants from last meetings for an account."""
        notes = (
            self.db.query(NoteModel)
            .filter(NoteModel.account_id == account_id)
            .order_by(NoteModel.created_at.desc())
            .limit(limit)
            .all()
        )

        participants = []
        for note in notes:
            note_participants = (
                self.db.query(PersonModel)
                .join(NoteAssignment)
                .filter(NoteAssignment.note_id == note.id)
                .all()
            )
            participants.append({
                "note_id": note.id,
                "note_title": note.title,
                "created_at": note.created_at.isoformat(),
                "participants": [{"name": p.name, "role_type": p.role_type} for p in note_participants],
            })

        return participants

    def _is_generic_everything_query(self, query: str) -> bool:
        """
        Detect if query is a generic "everything" query that should use all notes.

        Args:
            query: User query

        Returns:
            True if this is a generic everything query
        """
        query_lower = query.lower()
        generic_patterns = [
            r'tell\s+me\s+(everything|all|anything)',
            r'what\s+(do\s+you\s+know|is\s+there|are\s+there)',
            r'summarize\s+(everything|all|this\s+account)',
            r'everything\s+(about|of|for)',
            r'all\s+(notes|information|content)',
            r'what\s+(is|are)\s+(in|about)\s+(this\s+)?account',
        ]
        return any(re.search(pattern, query_lower) for pattern in generic_patterns)

    def _extract_tag_from_query(self, query: str) -> Optional[str]:
        """
        Extract tag name from query if it's a tag search query.
        
        Args:
            query: User query
            
        Returns:
            Tag name if found, None otherwise
        """
        query_lower = query.lower()
        # Patterns for tag searches - more flexible, match "tag X" or "mit tag X"
        tag_patterns = [
            r'mit\s+tag\s+([a-z0-9\s\-_\.]+?)(?:\s|$|,|\.|für|for)',
            r'with\s+tag\s+([a-z0-9\s\-_\.]+?)(?:\s|$|,|\.|für|for)',
            r'tag\s+([a-z0-9\s\-_\.]+?)(?:\s|$|,|\.|für|for)',
            r'notes?\s+mit\s+tag\s+([a-z0-9\s\-_\.]+?)(?:\s|$|,|\.)',
            r'notes?\s+with\s+tag\s+([a-z0-9\s\-_\.]+?)(?:\s|$|,|\.)',
            r'zeige\s+mir\s+notes?\s+mit\s+tag\s+([a-z0-9\s\-_\.]+?)(?:\s|$|,|\.)',
            r'show\s+me\s+notes?\s+with\s+tag\s+([a-z0-9\s\-_\.]+?)(?:\s|$|,|\.)',
        ]
        for pattern in tag_patterns:
            match = re.search(pattern, query_lower)
            if match:
                tag = match.group(1).strip()
                # Remove trailing punctuation and stop words
                tag = re.sub(r'[.,;:!?]+$', '', tag).strip()
                if tag and len(tag) > 1:
                    return tag
        return None

    def process_content_query(self, query: str, account_id: Optional[int] = None, selected_note_ids: Optional[List[int]] = None, include_archived: bool = False, include_private: bool = False) -> Dict:
        """
        Process content query using Milvus.

        Args:
            query: User query
            account_id: Optional account ID to filter by
            selected_note_ids: Optional list of specific note IDs to filter by (exclusive)
            include_archived: Whether to include archived notes (default: False)
            include_private: Whether notes of personal accounts may reach the context when no account
                or note selection is given (default: False)

        Returns:
            Query results with relevant note content
        """
        query_lower = query.lower()
        keyword_fallback = False

        # Check if this is a tag search query
        searched_tag = self._extract_tag_from_query(query)
        
        # For tag searches or generic "everything" queries with an account_id, fetch all notes
        is_tag_search = searched_tag is not None
        if selected_note_ids:
            # The user picked the notes: use all of them, whatever the question's wording.
            # A similarity search would only keep the selected notes that happen to be in its
            # top 10 and above the score threshold ("Summarize" matched none of them).
            search_results = self._chunks_for_selected_notes(selected_note_ids)
            searched_tag = None
        elif account_id is not None and (self._is_generic_everything_query(query) or is_tag_search) and not vector_store.enabled():
            # Search by meaning off (#114): every note of the account from the database, in the same shape
            search_results = self._note_chunks(
                self.db.query(NoteModel).filter(NoteModel.account_id == account_id).order_by(NoteModel.created_at.desc()).limit(self.KEYWORD_LIMIT * 5).all()
            )
            if searched_tag:
                wanted = searched_tag.lower()
                search_results = [r for r in search_results if wanted in (r.get("tags") or "").lower()]
        elif account_id is not None and (self._is_generic_everything_query(query) or is_tag_search):
            # Get all notes for this account
            search_results = self.milvus_service.get_all_notes_for_account(
                account_id=account_id,
                output_fields=[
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
                ],
            )
            # Filter by tag if tag search
            if searched_tag:
                filtered_results = []
                searched_tag_lower = searched_tag.lower()
                for result in search_results:
                    tags_str = result.get("tags", "") or ""
                    if not tags_str:
                        continue
                    # Handle both comma-separated and other formats
                    tags_list = [t.strip().lower() for t in re.split(r'[,|]', tags_str) if t.strip()]
                    # Also check if tag appears in tags string directly (case-insensitive)
                    tag_found = (
                        searched_tag_lower in tags_list or 
                        searched_tag_lower in tags_str.lower() or
                        any(searched_tag_lower == t.lower() for t in tags_list)
                    )
                    if tag_found:
                        filtered_results.append(result)
                if filtered_results:
                    search_results = filtered_results
                else:
                    # If no results found, return empty to indicate tag not found
                    search_results = []
        else:
            # Embedding model changed and the index not rebuilt yet: old vectors are not comparable
            # with a new-model query, so the chat answers from keyword matches (FTS) only.
            if vector_search_paused(self.db):
                logger.info("Chat search: vector index is being rebuilt for a new embedding model; keyword-only")
                return self._keyword_content_results(query, account_id, selected_note_ids, include_archived, include_private)
            # Generate embedding for query
            query_embedding = None
            try:
                from app.services import ai_activity

                with ai_activity.for_feature("search"):
                    query_embedding = self.embedding_service.generate_embedding(query)
            except Exception as e:
                logger.warning(f"Failed to generate embedding for query: {query[:100]}... Error: {e}")
                keyword_fallback = True

            # Search Milvus (or, without an embedding, the keyword index)
            logger.info(f"Searching Milvus for query: {query[:100]}... (account_id={account_id})")
            search_results = [] if query_embedding is None else self.milvus_service.search(
                query_embedding,
                account_id=account_id,
                limit=10,
                is_archived=None if include_archived else False,
                is_personal=None if (include_private or account_id is not None) else False,
                output_fields=[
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
                ],
            )
            logger.info(f"Milvus search returned {len(search_results)} results")
            
            if search_results:
                scores = [r.get("score") for r in search_results if r.get("score") is not None]
                if scores:
                    logger.info(f"Score range: min={min(scores):.4f}, max={max(scores):.4f}")

            if keyword_fallback:
                search_results = self._keyword_chunks(query, account_id)

            # Filter by exact title mention if present
            filtered_results = [
                result
                for result in search_results
                if result.get("title") and result.get("title").lower() in query_lower
            ]
            has_title_match = bool(filtered_results)
            if filtered_results:
                logger.info(f"Filtered by exact title match: {len(filtered_results)} results")
                search_results = filtered_results

            # Drop results when similarity is too weak for this query. Scores are cosine
            # similarity in [0, 1] (higher = better); thresholds come from app/config.py.
            thresholds = score_thresholds(configured_embedding_model())
            similarity_threshold = thresholds["min"]
            if re.search(r'\b(team|assigned|who)\b', query_lower):
                similarity_threshold = thresholds["team"]

            scores = [result.get("score") for result in search_results if result.get("score") is not None]
            if scores and max(scores) < similarity_threshold:
                logger.warning(f"All results filtered out due to similarity threshold. Max score {max(scores):.4f} < threshold {similarity_threshold}")
                search_results = []
            elif scores:
                filtered_count = sum(1 for score in scores if score < similarity_threshold)
                if filtered_count > 0:
                    logger.info(f"Filtered out {filtered_count} results below threshold {similarity_threshold}")

        # Sensitive notes never reach the prompt, even when the user selected them or when
        # an old vector of a note that became sensitive is still in the index.
        search_results = self._without_sensitive(search_results)

        # Filter out archived notes if include_archived is False
        if not include_archived and search_results:
            # Get note IDs from search results
            note_ids = list(set(r.get("note_id") for r in search_results if r.get("note_id")))
            if note_ids:
                # Query SQLite to check which notes are archived
                archived_note_ids = set()
                notes = self.db.query(NoteModel).filter(
                    NoteModel.id.in_(note_ids),
                    NoteModel.is_archived == True
                ).all()
                archived_note_ids = {note.id for note in notes}
                
                # Filter out archived notes from results
                if archived_note_ids:
                    search_results = [r for r in search_results if r.get("note_id") not in archived_note_ids]
                    logger.info(f"Filtered out {len(archived_note_ids)} archived notes from search results")
        
        # Cross-account search: notes of archived accounts (and of personal accounts, unless include_private) never reach the AI context
        if account_id is None and search_results:
            hidden = {
                row[0]
                for row in self.db.query(NoteModel.id)
                .join(AccountModel, AccountModel.id == NoteModel.account_id)
                .filter(
                    NoteModel.id.in_([r.get("note_id") for r in search_results if r.get("note_id")]),
                    or_(AccountModel.archived_at.isnot(None), AccountModel.is_personal.is_(True)) if (not include_private and not selected_note_ids)
                    else AccountModel.archived_at.isnot(None),
                )
                .all()
            }
            if hidden:
                search_results = [r for r in search_results if r.get("note_id") not in hidden]

        # Format results from Milvus
        results = []
        for result in search_results:
            # CRITICAL: Filter by selected_note_ids if provided (exclusive filter)
            if selected_note_ids is not None and len(selected_note_ids) > 0:
                result_note_id = result.get("note_id")
                if result_note_id not in selected_note_ids:
                    continue
            
            # Filter by tag if tag search and not already filtered in "everything" query
            if searched_tag and not (account_id is not None and (self._is_generic_everything_query(query) or is_tag_search)):
                tags_str = result.get("tags", "") or ""
                # Handle both comma-separated and other formats
                tags_list = [t.strip().lower() for t in re.split(r'[,|]', tags_str) if t.strip()]
                searched_tag_lower = searched_tag.lower()
                # Check if tag is in list or appears in tags string
                if searched_tag_lower not in tags_list and searched_tag_lower not in tags_str.lower():
                    continue
            
            results.append({
                "note_id": result.get("note_id"),
                "chunk_index": result.get("chunk_index"),
                "title": result.get("title"),
                "content": result.get("chunk_text"),
                "account_id": account_id,
                "account_name": result.get("account_name"),
                "account_persons": result.get("account_persons"),
                "assigned_persons": result.get("assigned_persons"),
                "tags": result.get("tags"),
                "opportunities": result.get("opportunities"),
                "distance": result.get("distance", 0.0),
                "score": result.get("score"),
                "title_match": False,  # Not applicable for generic queries
            })

        logger.info(f"Returning {len(results)} content results for query: {query[:100]}...")
        if results:
            note_titles = [r.get("title") for r in results[:3] if r.get("title")]
            logger.info(f"Top results: {', '.join(note_titles)}")
        else:
            logger.warning(f"No results found for query: {query}")
        
        out: Dict = {"type": "content", "results": results}
        if keyword_fallback:
            out["retrieval"] = "keyword"
            out["notice"] = KEYWORD_FALLBACK_NOTICE
        return out

    KEYWORD_LIMIT = 10

    def _keyword_chunks(self, query: str, account_id: Optional[int]) -> List[Dict]:
        """Chunk-shaped rows from the keyword (FTS5 / LIKE) index, used when the query cannot be embedded.

        Archived notes and notes of archived or personal accounts are filtered by the caller exactly like
        vector hits; sensitive notes are handled like in the vector index (their text is part of the local context).
        """
        from app.services import fts_service

        base = self.db.query(NoteModel.id)
        if account_id is not None:
            base = base.filter(NoteModel.account_id == account_id)
        ids = [row[0] for row in base.all()]
        ranked = fts_service.fts_search(self.db, query, note_ids=ids, limit=self.KEYWORD_LIMIT) if ids else []
        if ranked is None:  # no FTS table or no usable terms: plain LIKE on the longest words
            words = [w for w in re.findall(r"\w{4,}", query)][:5]
            if not words or not ids:
                return []
            cond = or_(*[or_(NoteModel.title.ilike(f"%{w}%"), NoteModel.content.ilike(f"%{w}%")) for w in words])
            ranked = [(r[0], 0.0) for r in self.db.query(NoteModel.id).filter(NoteModel.id.in_(ids), cond).limit(self.KEYWORD_LIMIT).all()]
        notes = [self.db.query(NoteModel).filter(NoteModel.id == note_id).first() for note_id, _rank in ranked]
        return self._note_chunks([n for n in notes if n is not None])

    def _note_chunks(self, notes: List[NoteModel]) -> List[Dict]:
        """One chunk-shaped row per note, from the database (the keyword fallback and search by meaning off, #114)."""
        out: List[Dict] = []
        for note in notes:
            account = self.db.query(AccountModel).filter(AccountModel.id == note.account_id).first()
            text = re.sub(r"data:image/[^;]+;base64,[A-Za-z0-9+/=]{100,}", "[image]", note.content or "")
            out.append({
                "note_id": note.id,
                "chunk_index": 0,
                "title": note.title,
                "chunk_text": text[:4000],
                "account_name": account.name if account else "",
                "account_persons": "",
                "assigned_persons": ", ".join(a.person.name for a in note.assignments if getattr(a, "person", None)),
                "tags": ", ".join(t.tag_name for t in note.tags),
                "opportunities": "",
                "created_at": str(note.created_at or ""),
                "score": None,
            })
        return out

    def _keyword_content_results(self, query: str, account_id: Optional[int], selected_note_ids: Optional[List[int]],
                                 include_archived: bool, include_private: bool) -> Dict:
        """Content results from the keyword index (FTS) alone, used while the vector index is rebuilt.

        Same result shape as the vector path. Sensitive notes are never returned as content here
        either (they have no vectors, so they never showed up in the vector path).
        """
        from app.services.fts_service import fts_search

        base = self.db.query(NoteModel).join(AccountModel, AccountModel.id == NoteModel.account_id).filter(
            NoteModel.is_sensitive.isnot(True), AccountModel.archived_at.is_(None)
        )
        if account_id is not None:
            base = base.filter(NoteModel.account_id == account_id)
        elif not include_private:
            base = base.filter(AccountModel.is_personal.is_(False))
        if not include_archived:
            base = base.filter(NoteModel.is_archived.is_(False))
        allowed = {row.id for row in base.with_entities(NoteModel.id).all()}
        hits = fts_search(self.db, query, note_ids=allowed, limit=10)
        if hits is None:  # FTS cannot answer this query: substring match on the title
            like = f"%{query.strip()[:80]}%"
            hits = [(row.id, 0.0) for row in base.filter(NoteModel.title.ilike(like)).with_entities(NoteModel.id).limit(10).all()]
        results = []
        for note_id, _rank in hits:
            note = self.db.query(NoteModel).filter(NoteModel.id == note_id).first()
            if note is None:
                continue
            account = self.db.query(AccountModel).filter(AccountModel.id == note.account_id).first()
            results.append({
                "note_id": note.id,
                "chunk_index": 0,
                "title": note.title,
                "content": (note.content or "")[:1500],
                "account_id": account_id,
                "account_name": account.name if account else None,
                "account_persons": None,
                "assigned_persons": ", ".join(a.person.name for a in note.assignments if a.person and a.person.name),
                "tags": ", ".join(t.tag_name for t in note.tags),
                "opportunities": None,
                "distance": 0.0,
                "score": None,
                "title_match": False,
            })
        return {"type": "content", "results": results, "keyword_only": True}

    SELECTED_NOTES_LIMIT = 50

    def _without_sensitive(self, chunks: List[Dict]) -> List[Dict]:
        """Drop chunks of sensitive notes (they are kept out of the AI context)."""
        note_ids = {c.get("note_id") for c in chunks if c.get("note_id") is not None}
        if not note_ids:
            return chunks
        hidden = {
            row[0]
            for row in self.db.query(NoteModel.id)
            .filter(NoteModel.id.in_(note_ids), NoteModel.is_sensitive.is_(True))
            .all()
        }
        if not hidden:
            return chunks
        logger.info(f"Left {len(hidden)} sensitive note(s) out of the AI context")
        return [c for c in chunks if c.get("note_id") not in hidden]

    def _chunks_for_selected_notes(self, selected_note_ids: List[int]) -> List[Dict]:
        """All indexed chunks of the selected notes, in the order they were picked.

        A note that is not in the search index (yet) is read from the database instead.
        """
        fields = [
            "note_id", "chunk_index", "title", "chunk_text", "account_name", "account_persons",
            "assigned_persons", "tags", "opportunities", "created_at",
        ]
        out: List[Dict] = []
        missing: List[int] = []
        use_index = vector_store.enabled()  # off (#114): every selected note comes from the database
        for note_id in list(dict.fromkeys(selected_note_ids))[: self.SELECTED_NOTES_LIMIT]:
            if not use_index:
                missing.append(int(note_id))
                continue
            try:
                chunks = self.milvus_service.get_chunks_for_note(int(note_id), output_fields=fields)
            except Exception as e:  # index unavailable: fall back to the database
                logger.warning(f"Could not read chunks of note {note_id} from the index: {e}")
                chunks = []
            if chunks:
                out.extend(sorted(chunks, key=lambda c: c.get("chunk_index") or 0))
            else:
                missing.append(int(note_id))
        if missing:
            for note in self.db.query(NoteModel).filter(NoteModel.id.in_(missing), NoteModel.is_sensitive.is_(False)).all():
                account = self.db.query(AccountModel).filter(AccountModel.id == note.account_id).first()
                out.append({
                    "note_id": note.id,
                    "chunk_index": 0,
                    "title": note.title,
                    "chunk_text": f"{note.title or ''}\n{note.content or ''}".strip(),
                    "account_name": account.name if account else None,
                    "created_at": str(note.created_at or ""),
                })
        return out

    def process_hybrid_query(self, query: str, include_archived: bool = False, include_private: bool = False) -> Dict:
        """
        Process hybrid query using both SQLite and Milvus.

        Args:
            query: User query
            include_archived: Whether to include archived notes (default: False)
            include_private: Whether personal accounts may be used when the question names no account

        Returns:
            Combined query results
        """
        entities = self.extract_entities(query)
        account_name = entities.get("account")
        account = None
        if account_name:
            account = (
                self.db.query(AccountModel)
                .filter(AccountModel.name == account_name)
                .first()
            )

        # Get metadata
        metadata_result = self.process_metadata_query(query, account_name=account_name)

        # Get content
        content_result = self.process_content_query(query, account_id=account.id if account else None, include_archived=include_archived, include_private=include_private)
        self._apply_period(content_result, entities.get("date_from"), entities.get("date_to"))

        return {
            "type": "hybrid",
            "metadata": metadata_result,
            "content": content_result,
        }

    @staticmethod
    def _apply_period(content_result: Dict, date_from: Optional[str], date_to: Optional[str]) -> None:
        """Keep the retrieved notes created inside the period the question names. A period that matches nothing is ignored."""
        results = content_result.get("results")
        if not results or not (date_from or date_to):
            return
        kept = []
        for r in results:
            day = str(r.get("created_at") or "")[:10]
            if day and (not date_from or day >= date_from) and (not date_to or day <= date_to):
                kept.append(r)
        if kept:
            content_result["results"] = kept

    def format_context_for_ollama(self, query_result: Dict) -> str:
        """
        Format query results as context for Ollama.

        Args:
            query_result: Query result dictionary

        Returns:
            Formatted context string
        """
        context_parts = []

        if query_result.get("type") == "metadata":
            if "account_info" in query_result:
                info = query_result["account_info"]
                context_parts.append(f"Account: {info['name']}")
                if info.get("regional_zuordnung"):
                    context_parts.append(f"Regional Assignment: {info['regional_zuordnung']}")
                if info.get("persons"):
                    context_parts.append("Assigned Persons:")
                    for person in info["persons"]:
                        context_parts.append(f"  - {person['role']}: {person['name']} ({person['role_type']})")

            if "meeting_participants" in query_result:
                context_parts.append("Recent Meeting Participants:")
                for meeting in query_result["meeting_participants"]:
                    context_parts.append(f"  Meeting: {meeting['note_title']} ({meeting['created_at']})")
                    for participant in meeting["participants"]:
                        context_parts.append(f"    - {participant['name']} ({participant['role_type']})")

        elif query_result.get("type") == "content":
            if query_result.get("results"):
                context_parts.append("Relevant Notes:")
                for note in query_result["results"]:
                    context_parts.append(f"[Note {note['note_id']}] {note['title']}" if note.get("note_id") else f"[Note] {note['title']}")
                    if note.get("chunk_index") is not None:
                        context_parts.append(f"Chunk: {note['chunk_index']}")
                    context_parts.append(f"Account: {note['account_name']}")
                    # Tags prominently displayed for better filtering
                    if note.get("tags"):
                        tags_list = note['tags'].split(", ") if isinstance(note['tags'], str) else note['tags']
                        context_parts.append(f"Tags: {', '.join(tags_list)}")
                        # Also add tags separately for better matching
                        for tag in tags_list:
                            context_parts.append(f"Tag: {tag}")
                    if note.get("assigned_persons"):
                        context_parts.append(f"Assigned Persons: {note['assigned_persons']}")
                    if note.get("account_persons") and not note.get("title_match"):
                        context_parts.append(f"Account Persons: {note['account_persons']}")
                    if note.get("opportunities"):
                        context_parts.append(f"Opportunities: {note['opportunities']}")
                    context_parts.append(f"Content: {note['content']}")
                    context_parts.append("")

        elif query_result.get("type") == "hybrid":
            if "metadata" in query_result:
                context_parts.append(self.format_context_for_ollama(query_result["metadata"]))
            if "content" in query_result:
                context_parts.append(self.format_context_for_ollama(query_result["content"]))

        return "\n".join(context_parts)
