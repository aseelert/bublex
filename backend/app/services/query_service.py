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
    the keyword index only (vector_state.vector_search_paused).
    When even the best result scores below the threshold, no results are returned
"""
import re
import logging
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
from app.services.vector_state import vector_search_paused

logger = logging.getLogger(__name__)


class QueryService:
    """Service for classifying and processing queries."""

    def __init__(self, db: Session):
        """Initialize query service."""
        self.db = db
        self.milvus_service = MilvusService()
        self.embedding_service = EmbeddingService()

    def classify_query(self, query: str) -> str:
        """
        Classify query type: metadata, content, or hybrid.

        Args:
            query: User query

        Returns:
            Query type: 'metadata', 'content', or 'hybrid'
        """
        query_lower = query.lower()

        # Metadata query patterns
        metadata_patterns = [
            r'who\s+(works|is assigned|is part)',
            r'which\s+(persons|people|team members)',
            r'who\s+(was|is)\s+(the|a)',
            r'show\s+me\s+all\s+(accounts|persons)',
            r'what\s+(tags|persons|accounts)',
        ]

        # Content query patterns
        content_patterns = [
            r'summarize',
            r'what\s+(were|are)\s+(the|main)',
            r'find\s+notes\s+(related|about)',
            r'discussions?\s+about',
            r'action\s+items?',
        ]

        # Check for metadata patterns
        has_metadata = any(re.search(pattern, query_lower) for pattern in metadata_patterns)

        # Check for content patterns
        has_content = any(re.search(pattern, query_lower) for pattern in content_patterns)

        # Check for account name (indicates metadata query)
        has_account = bool(re.search(r'account\s+([A-Z][A-Z0-9\s]+)', query, re.IGNORECASE))

        if has_metadata or has_account:
            if has_content:
                return 'hybrid'
            return 'metadata'
        elif has_content:
            return 'content'
        else:
            # Default to hybrid for ambiguous queries
            return 'hybrid'

    def extract_account_name(self, query: str) -> Optional[str]:
        """Extract account name from query."""
        match = re.search(r'account\s+([A-Z][A-Z0-9\s]+)', query, re.IGNORECASE)
        if match:
            return match.group(1).strip()
        return None

    def process_metadata_query(self, query: str) -> Dict:
        """
        Process metadata query using SQLite.

        Args:
            query: User query

        Returns:
            Query results with metadata
        """
        query_lower = query.lower()
        account_name = self.extract_account_name(query)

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
            try:
                query_embedding = self.embedding_service.generate_embedding(query)
            except Exception as e:
                logger.error(f"Failed to generate embedding for query: {query[:100]}... Error: {e}")
                return {"type": "content", "error": "Failed to generate embedding"}

            # Search Milvus
            logger.info(f"Searching Milvus for query: {query[:100]}... (account_id={account_id})")
            search_results = self.milvus_service.search(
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
        
        return {
            "type": "content",
            "results": results,
        }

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
        for note_id in list(dict.fromkeys(selected_note_ids))[: self.SELECTED_NOTES_LIMIT]:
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
        account_name = self.extract_account_name(query)
        account = None
        if account_name:
            account = (
                self.db.query(AccountModel)
                .filter(AccountModel.name.ilike(f"%{account_name}%"))
                .first()
            )

        # Get metadata
        metadata_result = self.process_metadata_query(query)

        # Get content
        content_result = self.process_content_query(query, account_id=account.id if account else None, include_archived=include_archived, include_private=include_private)

        return {
            "type": "hybrid",
            "metadata": metadata_result,
            "content": content_result,
        }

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
                    context_parts.append(f"[Note] {note['title']}")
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
