"""
AI/Chat API Endpoints
=====================

REST API endpoints for AI-powered features: chat, summarization, rewriting.

Endpoints:
    POST /api/ai/chat              - Send chat message with note context
    GET  /api/ai/ollama/status     - Check Ollama connection and models
    POST /api/ai/ollama/pull       - Pull/download Ollama model
    POST /api/ai/ollama/pull-embedding - Pull embedding model
    GET  /api/ai/milvus/context    - Get Milvus context (note titles)
    POST /api/ai/summarize-note    - Generate AI summary of a note
    POST /api/ai/rewrite-note      - Rewrite note content with AI

Chat Flow:
    1. Receive message, account_id, model selection
    2. Detect language (German/English) for response
    3. QueryService processes query (metadata/content/hybrid)
    4. Build context from Milvus search results
    5. OllamaService.chat() generates response
    6. Return response with source note titles and structured `citations`
       (note id, title, account, date; sensitive notes title only, no snippet)

Summarization:
    - Uses summary_prompt from ai_settings
    - Includes account context and note content
    - Responds in detected language

Rewriting:
    - Uses rewrite_prompt_de or rewrite_prompt_en based on language
    - Includes context: account info, tags, assigned persons
    - Preserves all information, improves formatting

Language Detection:
    detect_language() function checks for German patterns:
    - Common German words (der, die, das, und, etc.)
    - German-specific characters (ä, ö, ü, ß)
    The chat no longer uses it to choose the answer language (the model follows the question; see
    services/rag_guard.py); it only picks the language of the fixed "found nothing" sentence and of the
    German/English prompts of rewrite, title and note summaries.

Related Files:
    - app/services/ollama_service.py: Ollama API client
    - app/services/query_service.py: Query classification and processing
    - app/services/milvus_service.py: Semantic search
    - app/models/ai_settings.py: Prompts and configuration
    - frontend/src/components/AIChat.tsx: Chat UI
"""
import logging
import re
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import SessionLocal, get_db
from app.services import ai_activity, ai_status
from app.services.ai_activity import AiStopped
from app.services.ai_status import AiUnavailableError
from app.services.citations import build_citations
from app.services.milvus_service import MilvusService
from app.services.ollama_service import OllamaService
from app.services.text_generation import TextGenerationError, complete, complete_stream, model_used
from app.services.sse import sse_response
from app.services.query_service import QueryService
from app.services.rag_guard import LANGUAGE_INSTRUCTION, answer_language, check_citations, no_context_answer


def detect_language(text: str) -> str:
    """
    Detect if text is primarily German or English.
    
    Args:
        text: Text to analyze
        
    Returns:
        'de' for German, 'en' for English (default)
    """
    if not text or not text.strip():
        return 'en'
    
    text_lower = text.lower()
    
    # German-specific characters and common words
    german_chars = len(re.findall(r'[äöüßÄÖÜ]', text))
    german_words = [
        'der', 'die', 'das', 'und', 'ist', 'für', 'mit', 'auf', 'von', 'zu',
        'sind', 'wird', 'werden', 'haben', 'hat', 'kann', 'können', 'muss',
        'müssen', 'soll', 'sollen', 'wird', 'wurde', 'wurden', 'wurde',
        'über', 'unter', 'nach', 'vor', 'bei', 'durch', 'gegen', 'ohne',
        'während', 'wegen', 'trotz', 'statt', 'außer', 'seit', 'bis', 'ab'
    ]
    
    # Count German words
    german_word_count = sum(1 for word in german_words if word in text_lower)
    
    # English-specific common words (to avoid false positives)
    english_words = [
        'the', 'is', 'are', 'and', 'for', 'with', 'from', 'to', 'have', 'has',
        'can', 'will', 'would', 'should', 'could', 'may', 'might', 'must',
        'this', 'that', 'these', 'those', 'was', 'were', 'been', 'being'
    ]
    
    english_word_count = sum(1 for word in english_words if word in text_lower)
    
    # Heuristic: need strong evidence for German
    # - Multiple German umlauts (not just in names) OR
    # - Significantly more German words than English words
    # Single umlaut might just be a German name in English text
    if german_chars >= 2 or (german_word_count > english_word_count + 2 and german_word_count >= 3):
        return 'de'
    
    # If roughly equal or English dominates, return English
    return 'en'

router = APIRouter()


class ChatRequest(BaseModel):
    """Chat request schema."""

    message: str
    account_id: Optional[int] = None
    use_all_notes: bool = False
    milvus_only: bool = True
    model: Optional[str] = None  # Optional model name, uses default if not specified
    selected_note_ids: Optional[List[int]] = None  # Specific note IDs to filter by
    include_archived: bool = False  # Include archived notes (default: False)
    include_private: bool = False  # Allow personal accounts in answers across accounts (default: False)
    answer_language: Optional[str] = None  # 'de' or 'en' forces the answer language; unset = the language of the question


class Citation(BaseModel):
    """A source note of a chat answer; the UI links it to the note in the workspace."""

    note_id: int
    title: str
    account_id: int
    account_name: Optional[str] = None
    date: Optional[str] = None
    # Sensitive notes are cited by title only: no snippet.
    is_sensitive: bool = False
    snippet: Optional[str] = None


class ChatResponse(BaseModel):
    """Chat response schema."""

    response: str
    milvus_titles: List[str] = []
    milvus_sources: List[str] = []
    citations: List[Citation] = []
    debug_info: Optional[dict] = None


class MilvusContextResponse(BaseModel):
    """Milvus context response."""

    titles: List[str]


class SummarizeRequest(BaseModel):
    """Summarize request schema."""

    note_ids: Optional[List[int]] = None
    account_id: Optional[int] = None
    all_notes: bool = False


class SummarizeNoteRequest(BaseModel):
    """Summarize single note request schema."""

    note_id: int
    account_id: int


class ContextAttachment(BaseModel):
    """An attachment considered for the AI summary and what became of it."""

    id: str
    name: str
    is_transcript: bool = False
    # included | truncated | failed | unreadable | skipped
    status: str
    detail: Optional[str] = None


class SummarizeNoteResponse(BaseModel):
    """Summarize single note response schema."""

    summary: str
    llm_model_used: Optional[str] = None
    context_attachments: List[ContextAttachment] = []
    
    model_config = {"protected_namespaces": ()}


class RewriteNoteRequest(BaseModel):
    """Rewrite note content request schema."""

    content: str
    account_id: Optional[int] = None  # none: a general activity
    note_id: Optional[int] = None
    note_title: Optional[str] = None
    tags: Optional[List[str]] = None
    assigned_person_ids: Optional[List[int]] = None
    target_language: Optional[str] = "auto"  # "auto", "de", "en"


class RewriteNoteResponse(BaseModel):
    """Rewrite note content response schema."""

    rewritten_content: str
    llm_model_used: Optional[str] = None
    
    model_config = {"protected_namespaces": ()}

class GenerateTitleRequest(BaseModel):
    """Generate title request schema."""
    
    content: str
    max_length: int = 60
    target_language: Optional[str] = "auto"  # "auto", "de", "en"


class GenerateTitleResponse(BaseModel):
    """Generate title response schema."""
    
    title: str
    llm_model_used: Optional[str] = None
    
    model_config = {"protected_namespaces": ()}



class OllamaStatusResponse(BaseModel):
    """Ollama status response."""

    connected: bool
    available_models: List[str]
    chat_model: str
    embedding_model: str
    chat_model_available: bool
    embedding_model_available: bool


class OllamaPullRequest(BaseModel):
    """Ollama pull request."""

    name: str


class OllamaPullResponse(BaseModel):
    """Ollama pull response."""

    success: bool
    status: Optional[str] = None
    error: Optional[str] = None


def _format_date(iso_timestamp: str) -> str:
    """Format ISO timestamp to human-readable date."""
    if not iso_timestamp:
        return ""
    try:
        from datetime import datetime
        # Try ISO format first
        if 'T' in iso_timestamp:
            dt = datetime.fromisoformat(iso_timestamp.replace('Z', '+00:00'))
        else:
            # Try SQLite format (YYYY-MM-DD HH:MM:SS)
            dt = datetime.strptime(iso_timestamp, '%Y-%m-%d %H:%M:%S')
        return dt.strftime('%b %d, %Y')
    except Exception as e:
        # Return empty string if parsing fails
        return ""

def _deduplicate_sources(results: List[dict], use_all_accounts: bool) -> List[str]:
    """
    Deduplicate sources by note_id and format them.
    
    Args:
        results: List of Milvus search results
        use_all_accounts: Whether searching all accounts (affects formatting)
    
    Returns:
        List of formatted source strings
    """
    seen_note_ids = set()
    unique_sources = []
    
    for result in results:
        note_id = result.get('note_id')
        if note_id and note_id not in seen_note_ids:
            seen_note_ids.add(note_id)
            
            if use_all_accounts:
                # Format: Account | Title | Date
                account_name = result.get('account_name', 'Unknown')
                title = result.get('title', 'Untitled')
                date = _format_date(result.get('created_at', ''))
                if date:
                    unique_sources.append(f"{account_name} | {title} | {date}")
                else:
                    unique_sources.append(f"{account_name} | {title}")
            else:
                # Format: Title only
                title = result.get('title', 'Untitled')
                unique_sources.append(title)
    
    return unique_sources

def _format_metadata_response(metadata_result: dict) -> str:
    """Format metadata query results for direct response."""
    if not metadata_result:
        return "No metadata available."
    if metadata_result.get("message"):
        return metadata_result["message"]
    lines: List[str] = []
    account = metadata_result.get("account")
    if account:
        lines.append(f"Account: {account}")
    account_info = metadata_result.get("account_info")
    if account_info:
        lines.append(f"Account: {account_info.get('name', '')}".strip())
        regional = account_info.get("regional_zuordnung")
        if regional:
            lines.append(f"Regional Assignment: {regional}")
        persons = account_info.get("persons") or []
        if persons:
            lines.append("Assigned Persons:")
            for person in persons:
                lines.append(f"- {person.get('role')}: {person.get('name')} ({person.get('role_type')})")
    persons = metadata_result.get("persons") or []
    if persons:
        lines.append("Assigned Persons:")
        for person in persons:
            lines.append(f"- {person.get('role')}: {person.get('name')} ({person.get('role_type')})")
    meetings = metadata_result.get("meeting_participants") or []
    if meetings:
        lines.append("Recent Meeting Participants:")
        for meeting in meetings:
            lines.append(f"- {meeting.get('note_title')} ({meeting.get('created_at')})")
            for participant in meeting.get("participants", []):
                lines.append(f"  - {participant.get('name')} ({participant.get('role_type')})")
    return "\n".join([line for line in lines if line])


@router.post("/ai/chat", response_model=ChatResponse)
def chat(request: ChatRequest, db: Session = Depends(get_db)):
    """Chat with notes using AI with hybrid context."""
    try:
        gen = _chat_run(request, db, lambda prompt, **kw: [complete(prompt, **kw)])
        while True:
            next(gen)
    except StopIteration as stop:
        return stop.value
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except (AiUnavailableError, AiStopped):
        raise
    except Exception:
        logging.getLogger(__name__).exception("Processing chat failed")
        raise HTTPException(status_code=500, detail="The question could not be answered. See the server log for details.")


@router.post("/ai/chat/stream")
def chat_stream(request: ChatRequest, http_request: Request):
    """Same as POST /ai/chat, streamed as server-sent events (see services/sse.py).

    ``token`` events carry the raw model text as it is written; the final ``done`` event carries the complete
    ChatResponse (answer with the sources section, citations, debug info) and replaces the streamed text.
    A disconnect of the browser stops the model. A stop from the AI indicator ends the stream with an ``error``
    event ``{"status": 499, "error": "ai_stopped"}``; the text streamed until then is not an answer."""
    def events():
        db = SessionLocal()  # own session: the stream outlives the request's dependency scope
        try:
            gen = _chat_run(request, db, lambda prompt, **kw: complete_stream(prompt, **kw))
            try:
                while True:
                    yield ("token", {"t": next(gen)})
            except StopIteration as stop:
                yield ("done", stop.value.model_dump())
        except TextGenerationError as e:
            yield ("error", {"detail": str(e), "status": 502})
        except AiStopped:  # stopped from the AI indicator: the text streamed so far is not an answer
            yield ("error", STOPPED_EVENT)
        except AiUnavailableError as exc:  # unreachable, or switched off (error ai_off)
            yield ("error", {"detail": str(exc), "status": 503, "error": exc.code})
        except Exception:
            logging.getLogger(__name__).exception("Processing chat failed")
            yield ("error", {"detail": "The question could not be answered. See the server log for details.", "status": 500})
        finally:
            db.close()

    return sse_response(http_request, events)


def _chat_run(request: ChatRequest, db: Session, text_source):
    """Generator behind both chat endpoints: yields the model's text pieces, returns the ChatResponse.
    ``text_source(prompt, **kwargs)`` gives the pieces (one piece for the non-streaming call)."""
    if True:
        query_service = QueryService(db)
        ollama_service = OllamaService()
        milvus_titles: List[str] = []
        milvus_sources: List[str] = []

        # Classify query
        # Selected notes always answer from those notes (a "hybrid" or "metadata" guess would ignore them)
        query_type = "content" if (request.milvus_only or request.selected_note_ids) else query_service.classify_query(request.message)

        # Process query
        if query_type == "metadata":
            query_result = query_service.process_metadata_query(request.message)
            response = _format_metadata_response(query_result)
            return ChatResponse(response=response, milvus_titles=[])
        elif query_type == "content":
            query_result = query_service.process_content_query(
                request.message,
                account_id=None if request.use_all_notes else request.account_id,
                selected_note_ids=request.selected_note_ids,
                include_archived=request.include_archived,
                include_private=request.include_private,
            )
            milvus_results = query_result.get("results", [])
            milvus_titles = [result.get("title") for result in milvus_results if result.get("title")]
            # Deduplicate and format sources
            milvus_sources = _deduplicate_sources(milvus_results, request.use_all_notes)
        else:  # hybrid
            if request.use_all_notes:
                metadata_result = query_service.process_metadata_query(request.message)
                content_result = query_service.process_content_query(
                    request.message,
                    account_id=None,
                    selected_note_ids=request.selected_note_ids,
                    include_archived=request.include_archived,
                    include_private=request.include_private,
                )
                query_result = {
                    "type": "hybrid",
                    "metadata": metadata_result,
                    "content": content_result,
                }
                milvus_results = content_result.get("results", [])
                milvus_titles = [
                    result.get("title")
                    for result in milvus_results
                    if result.get("title")
                ]
                # Deduplicate and format sources
                milvus_sources = _deduplicate_sources(milvus_results, use_all_accounts=True)
            else:
                query_result = query_service.process_hybrid_query(request.message, include_archived=request.include_archived, include_private=request.include_private)
                milvus_results = query_result.get("content", {}).get("results", [])
                milvus_titles = [
                    result.get("title")
                    for result in milvus_results
                    if result.get("title")
                ]
                # Deduplicate and format sources
                milvus_sources = _deduplicate_sources(milvus_results, use_all_accounts=False)

        # Embedding failed: the query service answered from keyword matches; the user is told below.
        retrieval_notice = query_result.get("notice") or (query_result.get("content") or {}).get("notice")

        # Format context
        context = query_service.format_context_for_ollama(query_result)
        
        # No-context path: nothing retrieved -> a fixed answer in the question's language, the model is not called.
        if not context or len(context.strip()) < 50:
            forced = answer_language(request.answer_language)
            return ChatResponse(
                response=no_context_answer(forced or detect_language(request.message)),
                milvus_titles=[],
                milvus_sources=[],
                debug_info={
                    "query_type": query_type,
                    "account_id": request.account_id,
                    "use_all_notes": request.use_all_notes,
                    "milvus_only": request.milvus_only,
                    "context_length": len(context) if context else 0,
                    "has_context": False,
                    "error": "No context found",
                    "retrieval": "keyword" if retrieval_notice else "semantic",
                    "notice": retrieval_notice,
                }
            )

        people_from_sources: List[str] = []
        opportunities_from_sources: List[str] = []
        tags_from_sources: List[str] = []
        if query_result.get("type") == "content":
            for result in query_result.get("results", []):
                assigned = result.get("assigned_persons") or ""
                for name in [entry.strip() for entry in assigned.split(",") if entry.strip()]:
                    people_from_sources.append(name)
                opportunities = result.get("opportunities") or ""
                for item in [entry.strip() for entry in opportunities.split(",") if entry.strip()]:
                    opportunities_from_sources.append(item)
                # Extract tags
                tags_str = result.get("tags") or ""
                if tags_str:
                    tags_list = [tag.strip() for tag in tags_str.split(",") if tag.strip()]
                    tags_from_sources.extend(tags_list)
        elif query_result.get("type") == "hybrid":
            for result in query_result.get("content", {}).get("results", []):
                assigned = result.get("assigned_persons") or ""
                for name in [entry.strip() for entry in assigned.split(",") if entry.strip()]:
                    people_from_sources.append(name)
                opportunities = result.get("opportunities") or ""
                for item in [entry.strip() for entry in opportunities.split(",") if entry.strip()]:
                    opportunities_from_sources.append(item)
                # Extract tags
                tags_str = result.get("tags") or ""
                if tags_str:
                    tags_list = [tag.strip() for tag in tags_str.split(",") if tag.strip()]
                    tags_from_sources.extend(tags_list)
        # Add opportunities and tags to context (always useful)
        if opportunities_from_sources:
            unique_opps = sorted(set(opportunities_from_sources))
            context = f"{context}\n\nOpportunities: {', '.join(unique_opps)}"
        if tags_from_sources:
            unique_tags = sorted(set(tags_from_sources))
            context = f"{context}\n\nTags in Notes: {', '.join(unique_tags)}"

        # Classify query to determine if people section is needed
        query_classification = _classify_query(ollama_service, request.message, request.model)
        
        # Only add people to context if this is a people-focused query
        if people_from_sources and query_classification == 'people_focused':
            unique_people = sorted(set(people_from_sources))
            context = f"{context}\n\nPeople Mentioned: {', '.join(unique_people)}"

        # The model answers in the language of the question; only an explicit override forces one.
        forced_lang = answer_language(request.answer_language)
        lang_prefix = f"{LANGUAGE_INSTRUCTION[forced_lang]}\n\n" if forced_lang else ""

        # Get AI response using specified model or default, passing classification
        pieces: List[str] = []
        for piece in text_source(
            f"{lang_prefix}{request.message}",
            feature="chat",
            context=context,
            model=request.model,
            query_classification=query_classification,
        ):
            pieces.append(piece)
            yield piece
        response = "".join(pieces)

        def _strip_section(text: str, headings: List[str]) -> str:
            lines = text.splitlines()
            result = []
            skip = False
            for line in lines:
                normalized = line.strip().lower()
                if any(normalized.startswith(h) for h in headings):
                    skip = True
                    continue
                if skip and normalized.startswith("#"):
                    skip = False
                if not skip:
                    result.append(line)
            return "\n".join(result).strip()

        response = _strip_section(
            response,
            headings=[
                "##### people mentioned",
                "#### people mentioned",
                "### people mentioned",
                "## people mentioned",
                "# people mentioned",
                "##### sources",
                "#### sources",
                "### sources",
                "## sources",
                "# sources",
                "##### opportunities",
                "#### opportunities",
                "### opportunities",
                "## opportunities",
                "# opportunities",
            ],
        )

        # Citation check: a [Note N] marker must point to a note that was retrieved.
        response, dropped_citations = check_citations(
            response, [r.get("note_id") for r in (milvus_results or [])]
        )

        if milvus_sources:
            response = (
                f"{response}\n\n##### Sources\n"
                + "\n".join([f"- {source}" for source in milvus_sources])
            )
        # Only show People Mentioned for people-focused queries
        if people_from_sources and query_classification == 'people_focused':
            response = (
                f"{response}\n\n##### People Mentioned (from sources)\n"
                + "\n".join([f"- {person}" for person in sorted(set(people_from_sources))])
            )
        if opportunities_from_sources:
            response = (
                f"{response}\n\n##### Opportunities (from sources)\n"
                + "\n".join([f"- {item}" for item in sorted(set(opportunities_from_sources))])
            )

        # Collect debug information
        # Count unique notes (not chunks)
        unique_note_ids = set()
        if milvus_results:
            for result in milvus_results:
                note_id = result.get('note_id')
                if note_id:
                    unique_note_ids.add(note_id)
        
        if retrieval_notice:
            response = f"> {retrieval_notice}\n\n{response}"

        debug_info = {
            "retrieval": "keyword" if retrieval_notice else "semantic",
            "notice": retrieval_notice,
            "query_type": query_type,
            "account_id": request.account_id,
            "use_all_notes": request.use_all_notes,
            "milvus_only": request.milvus_only,
            "context_length": len(context),
            "results_count": len(unique_note_ids),
            "has_context": bool(context and len(context.strip()) > 50),
            "dropped_citations": dropped_citations,
        }
        
        return ChatResponse(
            response=response,
            milvus_titles=milvus_titles,
            milvus_sources=milvus_sources,
            citations=build_citations(db, milvus_results),
            debug_info=debug_info,
        )


@router.get("/ai/milvus/context", response_model=MilvusContextResponse)
def milvus_context(
    account_id: Optional[int] = None,
    use_all_notes: bool = False,
    include_private: bool = False,
    db: Session = Depends(get_db),
):
    """List note titles stored in Milvus (all notes: personal accounts only with ``include_private=true``)."""
    from app.services import vector_store
    from app.services.archive_filter import personal_account_ids

    all_accounts = use_all_notes or account_id is None
    if not vector_store.enabled():  # search by meaning off (#114): the titles from the database (never sensitive notes)
        from app.models.note import Note as NoteModel

        query = db.query(NoteModel.title).filter(NoteModel.is_sensitive.isnot(True), NoteModel.is_archived.is_(False))
        if not use_all_notes and account_id is not None:
            query = query.filter(NoteModel.account_id == account_id)
        elif not include_private:
            hidden = list(personal_account_ids(db))
            if hidden:
                query = query.filter(NoteModel.account_id.notin_(hidden))
        return MilvusContextResponse(titles=sorted({row[0] for row in query.all() if row[0]}))
    milvus_service = MilvusService()
    titles = milvus_service.list_titles(
        account_id=None if use_all_notes else account_id,
        exclude_account_ids=list(personal_account_ids(db)) if (all_accounts and not include_private) else None,
    )
    return MilvusContextResponse(titles=titles)


@router.get("/ai/milvus/debug")
def milvus_debug(
    account_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    """Debug endpoint to see what's in Milvus (409 while search by meaning is off, #114)."""
    import logging
    from app.services import vector_store

    logger = logging.getLogger(__name__)
    vector_store.require()
    milvus_service = MilvusService()
    
    # Get all data from Milvus for this account
    try:
        if account_id is not None:
            expr = f"account_id == {account_id}"
        else:
            expr = "note_id >= 0"

        results = milvus_service.query(expr, ["note_id", "account_id", "title", "chunk_index"], limit=100)
        
        logger.info(f"Milvus debug query returned {len(results)} chunks")
        
        # Group by note_id
        notes_data = {}
        for row in results:
            note_id = row.get("note_id")
            if note_id not in notes_data:
                notes_data[note_id] = {
                    "note_id": note_id,
                    "account_id": row.get("account_id"),
                    "title": row.get("title"),
                    "chunk_count": 0
                }
            notes_data[note_id]["chunk_count"] += 1
        
        return {
            "account_id_filter": account_id,
            "total_chunks": len(results),
            "unique_notes": len(notes_data),
            "notes": list(notes_data.values())
        }
    except Exception as e:
        logger.error(f"Error in milvus debug: {e}", exc_info=True)
        return {
            "error": str(e),
            "account_id_filter": account_id
        }


@router.get("/ai/notes/list")
def list_account_notes(
    account_id: int,
    include_archived: bool = False,
    db: Session = Depends(get_db),
):
    """
    List all notes for an account with full details.
    Returns only notes that have embeddings in Milvus (every note while search by meaning is off, #114).
    By default, excludes archived notes unless include_archived=True.
    """
    import logging
    from app.models.note import Note as NoteModel
    from datetime import datetime, timedelta
    
    logger = logging.getLogger(__name__)
    
    try:
        # Get all notes for this account (filter archived by default)
        query = db.query(NoteModel).filter(NoteModel.account_id == account_id)
        
        if not include_archived:
            query = query.filter(NoteModel.is_archived == False)
        
        all_notes = query.order_by(NoteModel.created_at.desc()).all()
        
        logger.info(f"Found {len(all_notes)} total notes for account {account_id}")
        
        from app.services import vector_store

        if vector_store.enabled():
            # Filter to only notes that exist in Milvus
            milvus_service = MilvusService()
            note_ids_in_milvus = set(milvus_service.list_note_ids(account_id=account_id))

            logger.info(f"Found {len(note_ids_in_milvus)} note IDs in Milvus for account {account_id}")

            # Only include notes that have embeddings
            notes = [note for note in all_notes if note.id in note_ids_in_milvus]
        else:  # search by meaning off (#114): every note of the account (the AI context reads them from the database)
            notes = list(all_notes)
        
        logger.info(f"Filtered to {len(notes)} notes with embeddings")
        
        # Get all tags used in this account's notes
        all_tags = set()
        for note in notes:
            for tag in note.tags:
                all_tags.add(tag.tag_name)
        
        # Group notes by time period
        now = datetime.utcnow()
        today = now.date()
        week_ago = today - timedelta(days=7)
        month_ago = today - timedelta(days=30)
        
        def get_time_group(note):
            # the meeting date when the note has one (an imported note about May is not "today"), else creation
            note_day = note.due_date or note.created_at.date()
            if note_day == today:
                return "today"
            elif note_day >= week_ago:
                return "this_week"
            elif note_day >= month_ago:
                return "this_month"
            else:
                return "older"
        
        # Format notes with full details
        formatted_notes = []
        for note in notes:
            # Get content preview (first 150 chars)
            content_preview = ""
            if note.content:
                content_preview = note.content[:150].replace("\n", " ")
                if len(note.content) > 150:
                    content_preview += "..."
            
            formatted_notes.append({
                "id": note.id,
                "title": note.title,
                "created_at": note.created_at.isoformat(),
                "updated_at": note.updated_at.isoformat(),
                "tags": [tag.tag_name for tag in note.tags],
                "assigned_persons": [
                    {
                        "id": assignment.person.id,
                        "name": assignment.person.name,
                        "role_type": assignment.person.role_type,
                    }
                    for assignment in note.assignments
                ],
                "content_preview": content_preview,
                "time_group": get_time_group(note),
                "meeting_type": note.meeting_type,
                "due_date": note.due_date.isoformat() if note.due_date else None,
            })
        
        return {
            "notes": formatted_notes,
            "total_count": len(formatted_notes),
            "available_tags": sorted(list(all_tags)),
        }
    except Exception as e:
        logger.error(f"Error in list_account_notes: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Error listing notes: {str(e)}")


@router.post("/ai/summarize")
def summarize(request: SummarizeRequest, db: Session = Depends(get_db)):
    """Summarize notes."""
    # TODO: Implement summarization
    return {"summary": "Summarization feature coming soon"}


def _build_relationship_context(note) -> str:
    """Build extra summary context from a note's relationships so the model knows
    *who* people are (internal team vs external customer/business-partner),
    which other notes this one relates to (and how), and which activities are
    linked. Returns a newline-joined block of clearly-labelled sections (empty
    string if the note has no such relationships)."""
    parts: list[str] = []

    # Internal team (assigned persons, with their role).
    team = []
    for a in (getattr(note, "assignments", None) or []):
        p = getattr(a, "person", None)
        if not p:
            continue
        role = (getattr(p.role, "name", None) if getattr(p, "role", None) else None) or getattr(p, "role_type", None) or ""
        team.append(f"{p.name}{f' ({role})' if role else ''}")
    if team:
        parts.append(
            "INTERNAL TEAM on this note (colleagues, NOT customers; reference "
            "only — do not invent task owners from this list): " + "; ".join(team)
        )

    # External customer / business-partner contacts.
    custs = []
    for c in (getattr(note, "assigned_customers", None) or []):
        title = getattr(c, "title", None)
        custs.append(f"{c.name}{f' ({title})' if title else ''}")
    if custs:
        parts.append(
            "CUSTOMER / BUSINESS-PARTNER contacts on this note (EXTERNAL — customers or "
            "business partners, NOT your own staff). If one of these names appears in the note "
            "(e.g. 'Alex will send the offer'), treat them as the customer/partner: "
            + "; ".join(custs)
        )

    # Related notes: relationship from this note's point of view, a short excerpt of each
    # and its open activities (shared with the activity suggestion).
    from app.services.related_notes_context import format_related_notes_block
    related_block = format_related_notes_block(note)
    if related_block:
        parts.append(related_block)

    # Linked action items / activities (status, due date, owners).
    acts = []
    for na in (getattr(note, "action_item_assignments", None) or []):
        ai = getattr(na, "action_item", None)
        if not ai or getattr(ai, "is_archived", False):
            continue
        owners = []
        for pa in (getattr(ai, "person_assignments", None) or []):
            if getattr(pa, "person", None):
                owners.append(pa.person.name)
        for c in (getattr(ai, "assigned_customers", None) or []):
            owners.append(f"{c.name} (customer)")
        status = getattr(ai.status, "value", ai.status)
        due = f", due {ai.due_date}" if getattr(ai, "due_date", None) else ""
        own = f", owner: {', '.join(owners)}" if owners else ""
        acts.append(f'"{ai.title}" (status: {status}{due}{own})')
    if acts:
        parts.append("ACTION ITEMS / ACTIVITIES linked to this note: " + "; ".join(acts))

    return "\n".join(parts)


# Per-document summary tuning (map-reduce bounds so huge docs stay bounded).
DOC_SUMMARY_WINDOW = 7000        # chars per map window
DOC_SUMMARY_MAX_WINDOWS = 3      # only the start of an ordinary document (~21k characters) is read
TRANSCRIPT_MAX_WINDOWS = 14      # transcripts are long: allow ~98k characters
DOC_SUMMARY_MAX_DOCS = 6         # cap documents summarised per note


# what a streaming endpoint sends when the user stopped the answer (same fields as the 499 of a plain endpoint)
STOPPED_EVENT = {"detail": ai_activity.STOPPED_MESSAGE, "status": ai_activity.STOPPED_STATUS, "error": ai_activity.STOPPED_CODE}


class SummaryCancelled(Exception):
    """The browser dropped the request (the user pressed stop); no further model calls are made."""


def _client_gone(http_request: Request) -> bool:
    """True once the caller disconnected. Runs in the endpoint's worker thread."""
    try:
        from anyio import from_thread
        return bool(from_thread.run(http_request.is_disconnected))
    except Exception:  # not in a request thread (tests, scripts): never cancel
        return False


def _classify_query(ollama_service, message: str, model) -> str:
    """people_focused or content_focused: the local model, or the provider chosen for "chat_understanding"."""
    from app.services import text_generation

    if not text_generation.routed_elsewhere("chat_understanding"):
        from app.services import ai_activity

        with ai_activity.for_feature("chat_understanding"):
            return ollama_service.classify_query_type(message, model=model)
    from app.models.ai_settings import DEFAULT_CLASSIFICATION_PROMPT

    try:
        template = ollama_service.get_prompt("classification_prompt", DEFAULT_CLASSIFICATION_PROMPT)
        answer = text_generation.complete(template.format(query=message), feature="chat_understanding").lower()
    except AiStopped:
        raise
    except Exception:  # the provider failed: the safe default, as the local path does
        return "content_focused"
    return "people_focused" if ("people_focused" in answer or "people focused" in answer) else "content_focused"


def _summarize_document(text: str, filename: str, ollama, template: str, max_windows: int = DOC_SUMMARY_MAX_WINDOWS,
                        should_stop=None):
    """Summarize one attached document's extracted text into a concise digest.

    Returns ``(digest, truncated)``. Huge documents (e.g. long meeting transcripts)
    are handled with map-reduce: each window is summarised, then the window-digests
    are summarised again into a single digest; text beyond ``max_windows`` windows is
    not read and ``truncated`` is True. Language is detected from the document
    content itself, so a German contract gets a German digest even on an English note."""
    text = (text or "").strip()
    if not text:
        return "", False

    def _one(content: str, fn: str) -> str:
        if should_stop and should_stop():
            raise SummaryCancelled()
        lang = detect_language(content[:2000])
        li = "Antworte auf Deutsch." if lang == "de" else "Respond in English."
        try:
            prompt = template.format(lang_instruction=li, filename=fn, content=content)
        except Exception:
            from app.models.ai_settings import DEFAULT_DOCUMENT_SUMMARY_PROMPT
            prompt = DEFAULT_DOCUMENT_SUMMARY_PROMPT.format(lang_instruction=li, filename=fn, content=content)
        from app.services import text_generation

        if text_generation.routed_elsewhere("document_summary"):
            return (text_generation.complete(prompt, feature="document_summary") or "").strip()
        from app.services import ai_activity

        with ai_activity.for_feature("document_summary"):
            return (ollama.chat(prompt, context=None) or "").strip()

    if len(text) <= DOC_SUMMARY_WINDOW:
        return _one(text, filename), False

    end = DOC_SUMMARY_WINDOW * max_windows
    windows = [text[i:i + DOC_SUMMARY_WINDOW] for i in range(0, min(len(text), end), DOC_SUMMARY_WINDOW)]
    partials = [_one(w, f"{filename} (part {i + 1}/{len(windows)})") for i, w in enumerate(windows)]
    digest = _one("\n\n".join(p for p in partials if p), filename)
    truncated = len(text) > end
    if truncated:
        digest += f"\n\n_(Long document — only the first {end:,} of {len(text):,} characters were summarised.)_"
    return digest, truncated


@router.post("/ai/summarize-note", response_model=SummarizeNoteResponse)
def summarize_note(request: SummarizeNoteRequest, http_request: Request, db: Session = Depends(get_db)):
    """
    Summarize a single note using AI with best practices.
    
    Data Source Priority:
        1. Milvus (preferred): Uses chunked embeddings from Milvus for better context
           - Retrieves all chunks for the note from Milvus
           - Includes metadata (assigned persons, tags, opportunities)
           - Preserves chunk order for coherent context
        2. SQLite (fallback): Used only if no Milvus embeddings exist
           - Falls back to raw note content from SQLite
           - Logs a warning when fallback occurs
        
    This ensures summaries work even if embeddings haven't been generated yet,
    but prefers Milvus data when available for better semantic understanding.

    Stopping: when the browser aborts the request (the AI button is clicked again) the
    remaining model calls are skipped and nothing is returned (HTTP 499).
    """

    import logging
    logger = logging.getLogger(__name__)
    try:
        gen = _summarize_run(request, http_request, db, lambda prompt, **kw: [complete(prompt, **kw)])
        while True:
            next(gen)
    except StopIteration as stop:
        return stop.value
    except HTTPException:
        raise
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except AiStopped:
        raise
    except SummaryCancelled:
        logger.info("Summary of note %s stopped by the user", request.note_id)
        raise HTTPException(status_code=499, detail="Summary stopped")
    except AiUnavailableError:
        raise
    except Exception:
        logger.exception("Summarizing note %s failed", request.note_id)
        raise HTTPException(status_code=500, detail="The summary could not be created. See the server log for details.")


@router.post("/ai/summarize-note/stream")
def summarize_note_stream(request: SummarizeNoteRequest, http_request: Request):
    """Same as POST /ai/summarize-note, streamed as server-sent events (see services/sse.py).

    The attached documents are digested first (no tokens yet); then ``token`` events carry the note summary as it is
    written, and ``done`` carries the complete SummarizeNoteResponse (including the document section). The HTTP errors
    of the plain endpoint (404, 400, 502, 500) arrive as an ``error`` event with the same status. A disconnect stops the model."""
    def events():
        db = SessionLocal()
        try:
            gen = _summarize_run(request, http_request, db, lambda prompt, **kw: complete_stream(prompt, **kw))
            try:
                while True:
                    yield ("token", {"t": next(gen)})
            except StopIteration as stop:
                yield ("done", stop.value.model_dump())
        except HTTPException as e:
            yield ("error", {"detail": str(e.detail), "status": e.status_code})
        except TextGenerationError as e:
            yield ("error", {"detail": str(e), "status": 502})
        except SummaryCancelled:
            return
        except AiStopped:  # stopped from the AI indicator: the text streamed so far is not a summary
            yield ("error", STOPPED_EVENT)
        except AiUnavailableError as exc:  # unreachable, or switched off (error ai_off)
            yield ("error", {"detail": str(exc), "status": 503, "error": exc.code})
        except Exception:
            logging.getLogger(__name__).exception("Summarizing note failed")
            yield ("error", {"detail": "The summary could not be created. See the server log for details.", "status": 500})
        finally:
            db.close()

    return sse_response(http_request, events)


def _summarize_run(request: SummarizeNoteRequest, http_request: Request, db: Session, text_source):
    """Generator behind both summary endpoints: yields the note summary's text pieces, returns the SummarizeNoteResponse."""
    import logging
    logger = logging.getLogger(__name__)

    def _stop() -> bool:
        return _client_gone(http_request)

    if True:

        from app.models.note import Note as NoteModel
        from app.models.account import Account as AccountModel
        
        # Get the note
        note = db.query(NoteModel).filter(NoteModel.id == request.note_id).first()
        if not note:
            raise HTTPException(status_code=404, detail="Note not found")
        
        # Get the account
        account = db.query(AccountModel).filter(AccountModel.id == request.account_id).first()
        if not account:
            raise HTTPException(status_code=404, detail="Account not found")
        
        # Verify note belongs to account
        if note.account_id != request.account_id:
            raise HTTPException(status_code=400, detail="Note does not belong to the specified account")
        
        # Build the note's OWN context from its title + content (SQLite). We do
        # NOT use the merged Milvus chunks here: vectorized attachments are folded
        # into those chunks, but documents are summarised separately below so the
        # note summary stays about the note itself.
        import re as _re
        note_text = _re.sub(
            r'data:image/[^;]+;base64,[A-Za-z0-9+/=]{100,}', '[image]', note.content or ""
        ).strip()
        context = f"Note Title: {note.title}"
        if note_text:
            context += f"\nNote Content:\n{note_text}"
        else:
            context += "\nNote Content: (this note has no written content of its own — rely on the attached documents below.)"
        tag_names = [getattr(t, "tag_name", None) for t in (getattr(note, "tags", None) or [])]
        tag_names = [t for t in tag_names if t]
        if tag_names:
            context += f"\nTags: {', '.join(tag_names)}"

        # Enrich with the note's relationships (internal team vs customer/BP,
        # related notes + their link type, and linked action items) so the
        # summary has the context to identify people and reference activities.
        rel_context = _build_relationship_context(note)
        if rel_context:
            context = f"{context}\n{rel_context}"

        ollama_service = OllamaService()

        # Per-document digests: summarise each vectorized or transcript FILE attachment
        # (not images) separately. The digests are also fed into the note context so
        # the note summary can reference the parts of a document that relate to it.
        from sqlalchemy.orm import defer
        from app.features import is_enabled as _feature_enabled
        from app.models.note_image import NoteImage as _NoteImageModel
        from app.models.ai_settings import DEFAULT_DOCUMENT_SUMMARY_PROMPT
        from app.services import transcripts as _transcripts

        transcripts_on = _feature_enabled(db, "transcript_context")
        file_rows = (
            db.query(_NoteImageModel)
            .options(defer(_NoteImageModel.data_blob))
            .filter(_NoteImageModel.note_id == note.id, _NoteImageModel.kind == "file")
            .all()
        )
        marks = _transcripts.get_marks(db, [r.id for r in file_rows]) if transcripts_on else {}

        def _is_transcript(row) -> bool:
            return transcripts_on and _transcripts.effective(marks, row.id, row.original_filename or row.filename)[0]

        # A file feeds the summary when it is vectorized, or is a transcript (read even
        # without vectorizing); transcripts first, they carry the meeting content.
        # Spreadsheets/data files (csv, xlsx, json...) are never read: they take many model
        # calls and give poor digests. Vectorize still indexes them for search.
        wanted = [r for r in file_rows
                  if (bool(r.vectorize) or _is_transcript(r))
                  and (_is_transcript(r) or not _transcripts.is_tabular(r.original_filename or r.filename))]
        wanted.sort(key=lambda r: not _is_transcript(r))

        doc_template = OllamaService.get_prompt("document_summary_prompt", DEFAULT_DOCUMENT_SUMMARY_PROMPT)
        doc_summaries = []  # (filename, digest)
        context_attachments = []
        for index, row in enumerate(wanted):
            fn = row.original_filename or row.filename or "document"
            is_tr = _is_transcript(row)
            entry = {"id": row.id, "name": fn, "is_transcript": is_tr}
            if index >= DOC_SUMMARY_MAX_DOCS:
                context_attachments.append({**entry, "status": "skipped", "detail": f"Only the first {DOC_SUMMARY_MAX_DOCS} documents are summarised"})
                continue
            if not row.extracted_text:
                context_attachments.append({**entry, "status": "unreadable", "detail": "No text could be extracted from this file"})
                continue
            try:
                digest, truncated = _summarize_document(
                    row.extracted_text, fn, ollama_service, doc_template,
                    TRANSCRIPT_MAX_WINDOWS if is_tr else DOC_SUMMARY_MAX_WINDOWS,
                    should_stop=_stop,
                )
            except (SummaryCancelled, AiStopped):
                raise
            except Exception as doc_error:  # one bad document must not sink the whole summary
                logger.warning("Summarising attachment %s failed: %s", fn, doc_error)
                context_attachments.append({**entry, "status": "failed", "detail": "The model could not summarise this file"})
                continue
            if digest:
                doc_summaries.append((fn, digest))
                context_attachments.append({**entry, "status": "truncated" if truncated else "included",
                                            "detail": "Only the start was read (very long file)" if truncated else None})
        if doc_summaries:
            doc_block = "\n\n".join(f"[Attached document: {fn}]\n{dg}" for fn, dg in doc_summaries)
            context = f"{context}\n\nATTACHED DOCUMENTS (digests of files attached to this note):\n{doc_block}"

        # Detect language from note content
        note_content = note.content or ""
        detected_lang = detect_language(note_content)
        lang_instruction = "Antworte auf Deutsch." if detected_lang == 'de' else "Respond in English."

        # Get summary prompt from settings (database) - allows customization via UI
        summary_template = OllamaService.get_summary_prompt(detected_lang)

        # Replace placeholders in template
        prompt = summary_template.format(
            lang_instruction=lang_instruction,
            account_name=account.name,
            context=context
        )

        # Get AI response
        if _stop():
            raise SummaryCancelled()
        pieces: List[str] = []
        for piece in text_source(prompt, feature="summary"):
            pieces.append(piece)
            yield piece
        summary = "".join(pieces)

        # Compose: the note summary, then a per-document summary section.
        if doc_summaries:
            parts = [f"## Note Summary\n\n{summary.strip()}", "## Attached Documents"]
            for fn, dg in doc_summaries:
                parts.append(f"### {fn}\n\n{dg.strip()}")
            summary = "\n\n".join(parts)

        return SummarizeNoteResponse(
            summary=summary,
            llm_model_used=model_used("summary", ollama_service.model),
            context_attachments=context_attachments,
        )


@router.get("/ai/ollama/status", response_model=OllamaStatusResponse)
def ollama_status():
    """Return Ollama connection and model status."""
    ollama_service = OllamaService()
    try:
        models = ollama_service.list_models()
        connected = True
    except Exception:
        models = []
        connected = False
    chat_model = ollama_service.model
    embedding_model = ollama_service.embedding_model
    resolved_chat_model = ollama_service.resolve_model_name(chat_model, models) or chat_model
    resolved_embedding_model = (
        ollama_service.resolve_model_name(embedding_model, models) or embedding_model
    )
    return OllamaStatusResponse(
        connected=connected,
        available_models=models,
        chat_model=resolved_chat_model,
        embedding_model=resolved_embedding_model,
        chat_model_available=ollama_service.resolve_model_name(chat_model, models) is not None,
        embedding_model_available=ollama_service.resolve_model_name(embedding_model, models)
        is not None,
    )


@router.post("/ai/ollama/pull", response_model=OllamaPullResponse)
def ollama_pull(request: OllamaPullRequest):
    """Pull an Ollama model by name."""
    ollama_service = OllamaService()
    try:
        result = ollama_service.pull_model(request.name)
        return OllamaPullResponse(success=True, status=result.get("status"))
    except AiStopped:
        raise
    except Exception as e:
        return OllamaPullResponse(success=False, error=str(e))


@router.post("/ai/ollama/pull-embedding", response_model=OllamaPullResponse)
def ollama_pull_embedding():
    """Pull the configured embedding model."""
    ollama_service = OllamaService()
    try:
        if ollama_service.is_model_available(ollama_service.embedding_model):
            return OllamaPullResponse(success=True, status="already available")
        result = ollama_service.pull_model(ollama_service.embedding_model)
        return OllamaPullResponse(success=True, status=result.get("status") or "pulled")
    except AiStopped:
        raise
    except Exception as e:
        return OllamaPullResponse(success=False, error=str(e))


@router.post("/ai/rewrite-note", response_model=RewriteNoteResponse)
def rewrite_note(request: RewriteNoteRequest, db: Session = Depends(get_db)):
    """Rewrite/improve note content using AI while preserving all context and information."""
    try:
        from app.models.account import Account as AccountModel
        from app.models.note import Note as NoteModel
        from app.models.person import Person as PersonModel
        
        # Get the account for context
        account = db.query(AccountModel).filter(AccountModel.id == request.account_id).first() if request.account_id else None
        if request.account_id and not account:
            raise HTTPException(status_code=404, detail="Account not found")
        
        if not request.content or not request.content.strip():
            raise HTTPException(status_code=400, detail="Content cannot be empty")
        
        # Get note details if note_id is provided
        note = None
        if request.note_id:
            note = db.query(NoteModel).filter(NoteModel.id == request.note_id).first()
        
        # Get assigned persons
        assigned_persons = []
        if request.assigned_person_ids:
            assigned_persons = db.query(PersonModel).filter(PersonModel.id.in_(request.assigned_person_ids)).all()
        elif note:
            assigned_persons = [assignment.person for assignment in note.assignments]
        
        # Get tags
        tags = request.tags or []
        if note and not tags:
            tags = [tag.tag_name for tag in note.tags]
        
        # Get Salesforce opportunities for this note
        opportunities = []
        if request.note_id and account:
            account_opps = account.salesforce_opportunities or []
            opportunities = [opp for opp in account_opps if request.note_id in (opp.get("note_ids") or [])]
        
        # Build context string
        context_parts = [f"Account: {account.name} (ID: {account.id})"] if account else []
        if request.note_title:
            context_parts.append(f"Note Title: {request.note_title}")
        if tags:
            context_parts.append(f"Tags: {', '.join(tags)}")
        if assigned_persons:
            person_names = [f"{p.name} ({p.role_type})" for p in assigned_persons]
            context_parts.append(f"Assigned Persons: {', '.join(person_names)}")
        if opportunities:
            opp_titles = [opp.get("title", "") for opp in opportunities]
            context_parts.append(f"Salesforce Opportunities: {', '.join(opp_titles)}")
        
        context = "\n".join(context_parts)
        
        # Determine target language
        # If target_language is "auto", detect from content and use same language
        # Otherwise, use the specified target language
        if request.target_language == "auto":
            target_lang = detect_language(request.content)
        elif request.target_language in ["de", "en"]:
            target_lang = request.target_language
        else:
            # Default to auto-detect if invalid value
            target_lang = detect_language(request.content)
        
        ollama_service = OllamaService()
        
        # Get prompts from settings (database) - allows customization via UI
        prompts = OllamaService.get_rewrite_prompts()
        
        # Use prompt from settings based on target language, replacing {content} placeholder
        # NEW: Send full content with all markdown, URLs, and images intact
        # The improved prompts instruct the AI to preserve everything
        if target_lang == 'de':
            prompt_template = prompts.get('de', '')
            if '{content}' in prompt_template:
                rewrite_prompt = prompt_template.replace('{content}', request.content)
            else:
                # Fallback if template doesn't have placeholder
                rewrite_prompt = f"{prompt_template}\n\n{request.content}"
        else:
            prompt_template = prompts.get('en', '')
            if '{content}' in prompt_template:
                rewrite_prompt = prompt_template.replace('{content}', request.content)
            else:
                # Fallback if template doesn't have placeholder
                rewrite_prompt = f"{prompt_template}\n\n{request.content}"
        
        rewritten_content = complete(rewrite_prompt, feature="rewrite")
        
        # Minimal cleanup - only remove obvious AI meta-commentary if present
        # The improved prompt should prevent this, but keep as safety net
        import re
        lines = rewritten_content.split('\n')
        cleaned_lines = []
        
        # Only skip very obvious meta-commentary that AI sometimes adds at the start
        skip_patterns = [
            'here is the rewritten', 'hier ist der umgeschriebene',
            'here is the improved', 'hier ist der verbesserte',
            'i have rewritten', 'ich habe umgeschrieben',
        ]
        
        for line in lines:
            line_lower = line.lower().strip()
            
            # Skip empty lines at the very start
            if not cleaned_lines and not line.strip():
                continue
                
            # Only skip if line starts with meta-commentary (first line only)
            should_skip = False
            if not cleaned_lines:  # Only check first content line
                for pattern in skip_patterns:
                    if line_lower.startswith(pattern):
                        should_skip = True
                        break
            
            if not should_skip:
                cleaned_lines.append(line)
        
        rewritten_content = '\n'.join(cleaned_lines).strip()
        
        return RewriteNoteResponse(
            rewritten_content=rewritten_content.strip(),
            llm_model_used=model_used("rewrite", ollama_service.model)
        )
    except HTTPException:
        raise
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except (AiUnavailableError, AiStopped):
        raise
    except Exception:
        logging.getLogger(__name__).exception("Rewriting note failed")
        raise HTTPException(status_code=500, detail="The text could not be rewritten. See the server log for details.")

@router.post("/ai/generate-title", response_model=GenerateTitleResponse)
def generate_title(request: GenerateTitleRequest, db: Session = Depends(get_db)):
    """
    Generate a concise title from content using AI.
    
    Args:
        request: Title generation request with content and options
        db: Database session
        
    Returns:
        Generated title and model used
    """
    try:
        # Detect language if auto
        if request.target_language == "auto":
            target_lang = detect_language(request.content)
        elif request.target_language in ["de", "en"]:
            target_lang = request.target_language
        else:
            target_lang = detect_language(request.content)
        
        # Generate title using Ollama (prompt templates editable via AISettings)
        ollama_service = OllamaService()

        from app.models.ai_settings import DEFAULT_TITLE_PROMPT_DE, DEFAULT_TITLE_PROMPT_EN
        if target_lang == 'de':
            template = ollama_service.get_prompt("title_prompt_de", DEFAULT_TITLE_PROMPT_DE)
        else:
            template = ollama_service.get_prompt("title_prompt_en", DEFAULT_TITLE_PROMPT_EN)

        prompt = template.format(
            max_length=request.max_length,
            content=request.content[:500],
        )

        response = complete(prompt, feature="title")
        
        # Clean up response - remove quotes and extra whitespace
        title = response.strip().strip('"').strip("'").strip()
        
        # Truncate if too long
        if len(title) > request.max_length:
            title = title[:request.max_length].rsplit(' ', 1)[0] + '...'
        
        return GenerateTitleResponse(
            title=title,
            llm_model_used=model_used("title", ollama_service.model)
        )
    except HTTPException:
        raise
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except (AiUnavailableError, AiStopped):
        raise
    except Exception:
        logging.getLogger(__name__).exception("Generating title failed")
        raise HTTPException(status_code=500, detail="The title could not be created. See the server log for details.")



class SuggestActivityRequest(BaseModel):
    """Suggest-activity request schema."""

    note_id: int


@router.post("/ai/suggest-activity")
def suggest_activity(request: SuggestActivityRequest, db: Session = Depends(get_db)):
    """
    Draft an activity (action item) from a note. Nothing is saved; the client
    opens the draft in the editor for review. Falls back to a plain draft when
    the model is unavailable.
    """
    from app.features import is_enabled
    from app.models.note import Note as NoteModel
    from app.services.activity_suggestion import suggest_activity_from_note

    if not is_enabled(db, "ai_activity_from_note"):
        raise HTTPException(status_code=403, detail="Feature 'AI activity from note' is disabled in Settings → Admin")

    note = db.query(NoteModel).filter(NoteModel.id == request.note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    return suggest_activity_from_note(note, OllamaService())


class FindPromisesRequest(BaseModel):
    """Find-promises request: ``use_model=false`` reads only checkboxes and next steps (instant, no AI)."""

    use_model: bool = True


@router.post("/ai/notes/{note_id}/promises")
def find_note_promises(note_id: int, request: FindPromisesRequest = FindPromisesRequest(), db: Session = Depends(get_db)):
    """
    Every commitment in a note for the review card: text, owner_side ("ours" | "customer"), owner (matched to the
    account's person / customer contact), due_date, source_quote. Nothing is saved; the client creates the
    activities after the user confirms. Sensitive notes are refused (403). Without ``ai_activity_from_note`` only
    the deterministic part (checkboxes, next steps) runs.
    """
    from app.features import is_enabled
    from app.models.note import Note as NoteModel
    from app.services.promises import find_promises

    if not is_enabled(db, "promises_tracker"):
        raise HTTPException(status_code=403, detail="Feature 'Promises tracker' is disabled in Settings → Admin")
    note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    if note.is_sensitive:
        raise HTTPException(status_code=403, detail="Sensitive notes are not sent to the AI")
    use_model = request.use_model and is_enabled(db, "ai_activity_from_note")
    try:
        return find_promises(db, note, use_model=use_model)
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/ai/generate-note")
def generate_note(account_id: int, db: Session = Depends(get_db)):
    """Generate note title and content using AI."""
    # TODO: Implement note generation
    return {"title": "Generated Note", "content": "Note generation feature coming soon"}


@router.post("/ai/search")
def semantic_search(query: str, account_id: Optional[int] = None, db: Session = Depends(get_db)):
    """Semantic search for notes."""
    # TODO: Implement semantic search with Milvus
    return {"results": []}
