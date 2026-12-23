"""
Note API Endpoints
==================

REST API endpoints for note CRUD operations and embedding management.

Endpoints:
    GET  /accounts/{account_id}/notes    - List notes for an account (paged; X-Total-Count header)
    GET  /notes/{note_id}                - Get single note by ID
    POST /accounts/{account_id}/notes    - Create new note (auto-generates embedding)
    POST /notes/suggest-metadata         - Tag, person and customer suggestions for a note text
                                           (read-only, rule based, never changes data)
    PUT  /notes/{note_id}                - Update note (auto-regenerates embedding). Optional body field
                                           ``expected_updated_at`` (the updated_at the client loaded):
                                           a different stored value answers 409 with
                                           ``detail = {code: "edit_conflict", message, current_updated_at, current: <note>}``
                                           and changes nothing; absent = last write wins (old behaviour).
    PUT  /notes/{note_id}/position       - Update note position (drag-and-drop)
    PUT  /notes/{note_id}/pin | /unpin   - Pin or unpin a note (``is_pinned``; updated_at stays as it is)
    POST /notes/{note_id}/embedding      - Force regenerate embedding
    DELETE /notes/{note_id}              - Delete note: to Recently deleted or for good (?permanent=), also from Milvus
    POST   /notes/restore                - Bring notes back from Recently deleted: body {ids}
    POST /notes/bulk                     - One action on up to 200 notes (BulkRequest, see below)
    POST /notes/merge                    - Merge 2-20 notes of one account into one (see MergeRequest;
                                           originals archived by default, dry_run previews)

Bulk: ``POST /notes/bulk`` body ``{"ids": [..max 200], "action": archive | unarchive | add_tag | remove_tag |
assign_person | unassign_person | move, "tag", "person_id", "account_id", "dry_run"}``. One transaction, answer
``{action, dry_run, total, ok, failed, results: [{id, status: ok|failed, changed | reason}]}``; unknown ids and the audit
tag fail per id, an invalid request (unknown action, missing parameter, empty or more than 200 ids) answers 422.
Changed notes are re-queued for indexing like ``PUT /notes/{id}``; results carry no titles or text (sensitive notes stay
sealed). Optional ``Idempotency-Key`` header: a repeated key returns the first answer (``replayed: true``) without writing
again. See app/services/bulk_actions.py.

Response shape: ``parent_note`` is a compact reference (id, title, type, dates, tags; no body,
persons or customers). The list endpoint loads people, customers, tags and parents in a fixed
number of queries (see tests/test_query_counts.py); filters/sorts of the list are documented on
``list_account_notes`` (``search`` is a substring match on title and text; ``pinned`` = only pinned or only other
notes; ``pinned_first`` puts pinned notes before the rest in any sort). People filter of that list:
``assigned_person_id`` (one person) and ``person_ids`` (comma separated; notes assigned to ANY of them,
union with ``assigned_person_id``, empty entries ignored, non-integers answer 422).

Key Functions:
    - _upsert_note_embedding(): Generates and stores embeddings in Milvus
    - _cleanup_orphaned_images(): Removes images no longer in note content
    - _extract_image_ids_from_content(): Parses markdown for image references
    - _get_note_opportunity_titles(): Gets linked opportunity titles for context

Embedding Flow (on create/update):
    1. Build context from note fields (title, content, tags, persons, etc.)
    2. Chunk long content (1200 chars, 200 overlap)
    3. Generate embedding for each chunk via EmbeddingService
    4. Delete old embeddings in Milvus (by note_id)
    5. Insert new embeddings with metadata

Image Handling:
    - Images are stored as BLOBs in note_images table
    - Referenced in content as markdown: ![alt](/api/images/{uuid})
    - Orphaned images (removed from content) are auto-deleted on save

Related Files:
    - app/models/note.py: Note, NoteAssignment, NoteTag models
    - app/models/note_image.py: NoteImage model
    - app/schemas/note.py: Pydantic request/response schemas
    - app/services/embedding_service.py: Embedding generation
    - app/services/milvus_service.py: Vector storage
    - frontend/src/components/NoteEditor.tsx: Note editing UI
    - frontend/src/components/NoteCard.tsx: Note preview card
"""
import logging
from typing import List, Literal, Optional

from pydantic import BaseModel, Field

from fastapi.encoders import jsonable_encoder
from app.services.optimistic_lock import EditConflict, check_expected
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from sqlalchemy import func, text, or_
from sqlalchemy.orm import Session, joinedload, object_session, selectinload

from app.api.note_versions import snapshot_before_update
from app.database import get_db
from app.models.account import Account as AccountModel
from app.models.note import Note as NoteModel, NoteAssignment, NoteTag
from app.models.note_image import NoteImage as NoteImageModel
from app.models.person import Person as PersonModel
from app.models.customer import Customer as CustomerModel
from app.schemas.note import MetadataSuggestRequest, MetadataSuggestions, Note, NoteCreate, NoteUpdate
from app.services.metadata_suggestions import suggest_metadata
from app.services.person_filter import PERSON_IDS_DESCRIPTION, person_ids_or_422
from app.services.embedding_service import EmbeddingService
from app.config import MILVUS_EMBEDDING_DIMENSION
from app.services.fts_service import substring_filter
from app.services.milvus_service import MilvusService
from app.services.embedding_queue import embedding_queue, forget_notes, schedule_note_embedding

from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts

router = APIRouter()
logger = logging.getLogger(__name__)


def _load_persons_or_404(person_ids: List[int], db: Session) -> List[PersonModel]:
    """Return persons for note assignments, rejecting unknown IDs."""
    unique_ids = list(dict.fromkeys(person_ids or []))
    if not unique_ids:
        return []
    persons = db.query(PersonModel).filter(PersonModel.id.in_(unique_ids)).all()
    found_ids = {person.id for person in persons}
    missing_ids = [person_id for person_id in unique_ids if person_id not in found_ids]
    if missing_ids:
        raise HTTPException(
            status_code=404,
            detail=f"One or more assigned persons not found: {missing_ids}",
        )
    return persons


def _load_customers_or_404(customer_ids: List[int], db: Session) -> List[CustomerModel]:
    """Return customer contacts for note assignments, rejecting unknown IDs."""
    unique_ids = list(dict.fromkeys(customer_ids or []))
    if not unique_ids:
        return []
    customers = db.query(CustomerModel).filter(CustomerModel.id.in_(unique_ids)).all()
    found_ids = {customer.id for customer in customers}
    missing_ids = [customer_id for customer_id in unique_ids if customer_id not in found_ids]
    if missing_ids:
        raise HTTPException(
            status_code=404,
            detail=f"One or more customers not found: {missing_ids}",
        )
    return customers


def _parent_ref(parent: Optional[NoteModel]) -> Optional[dict]:
    """Compact reference to a note's parent for responses.

    The UI only needs the parent's id and title. Serializing the full ORM parent shipped its
    whole body, lazy-loaded its customers (one extra query per note) and failed validation
    (HTTP 500) as soon as the parent had tags, because ORM tag rows are not strings. The
    reference carries no body, persons or customers.
    """
    if parent is None:
        return None
    return {
        "id": parent.id,
        "account_id": parent.account_id,
        "title": parent.title,
        "due_date": parent.due_date,
        "position": parent.position,
        "meeting_type": parent.meeting_type,
        "is_archived": parent.is_archived,
        "is_sensitive": parent.is_sensitive,
        "location_visited": parent.location_visited,
        "location_city": parent.location_city,
        "location_address": parent.location_address,
        "parent_note_id": parent.parent_note_id,
        "created_at": parent.created_at,
        "updated_at": parent.updated_at,
        "tags": [tag.tag_name for tag in parent.tags],
        "embedding_status": parent.embedding_status,
    }


def _extract_image_ids_from_content(content: str) -> set[str]:
    """
    Extract image IDs from note content (markdown image references).
    
    Args:
        content: Note content with markdown image references like ![alt](/api/images/{uuid})
    
    Returns:
        Set of image IDs (UUIDs) found in the content
    """
    if not content:
        return set()
    
    import re
    # Pattern to match markdown image syntax: ![alt](/api/images/{uuid})
    # Also matches plain URLs: /api/images/{uuid}
    # UUID format: 8-4-4-4-12 hex chars with dashes (36 chars total)
    # Example: /api/images/550e8400-e29b-41d4-a716-446655440000
    pattern = r'/api/images/([a-f0-9-]{36})'
    matches = re.findall(pattern, content, re.IGNORECASE)
    return set(matches)


def _cleanup_orphaned_images(note_id: int, content: str, db: Session):
    """
    Delete images that are no longer referenced in the note content.
    Also link referenced images to the note if they're not already linked.
    
    Args:
        note_id: ID of the note
        content: Updated note content
        db: Database session
    """
    # Extract image IDs from current content
    referenced_image_ids = _extract_image_ids_from_content(content)
    
    # Find all images currently linked to this note
    linked_images = db.query(NoteImageModel).filter(NoteImageModel.note_id == note_id).all()
    
    # Delete images that are no longer referenced.
    # NOTE: only inline content images are cleaned up this way. File attachments
    # (kind='file', e.g. PDFs / Office docs / Teams transcripts) are intentional
    # attachments that never appear as ![](...) in the content, so they must be
    # preserved across note saves.
    deleted_count = 0
    for img in linked_images:
        if getattr(img, "kind", "image") == "file":
            continue
        if img.id not in referenced_image_ids:
            logger.info(f"Deleting orphaned image {img.id} from note {note_id} (no longer in content)")
            db.delete(img)
            deleted_count += 1
    
    if deleted_count > 0:
        logger.info(f"Deleted {deleted_count} orphaned image(s) from note {note_id}")
    
    # Link referenced images to this note if they exist but aren't linked
    for image_id in referenced_image_ids:
        img = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
        if img:
            if img.note_id != note_id:
                # Link this image to the note
                img.note_id = note_id
                logger.info(f"Linking image {image_id} to note {note_id}")
        else:
            logger.warning(f"Image {image_id} referenced in note {note_id} but not found in database")
    
    # Also clean up images that are referenced but not yet linked to this note
    # Link them if they exist
    for image_id in referenced_image_ids:
        img = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
        if img and img.note_id != note_id:
            # Link this image to the note
            img.note_id = note_id
            logger.info(f"Linking image {image_id} to note {note_id}")


def _get_note_opportunity_titles(account: AccountModel, note_id: int) -> List[str]:
    if not account:
        return []
    titles = []
    for opportunity in account.salesforce_opportunities:
        note_ids = opportunity.get("note_ids") or []
        if note_id in note_ids:
            title = opportunity.get("title")
            if isinstance(title, str) and title.strip():
                titles.append(title.strip())
    return titles


def _get_note_opportunity_links(account: AccountModel, note_id: int) -> List[str]:
    if not account:
        return []
    links = []
    for opportunity in account.salesforce_opportunities:
        note_ids = opportunity.get("note_ids") or []
        if note_id in note_ids:
            title = opportunity.get("title")
            link = opportunity.get("link")
            if isinstance(title, str) and title.strip() and isinstance(link, str) and link.strip():
                links.append(f"[{title.strip()}]({link.strip()})")
    return links


def _get_account_person_strings(account: AccountModel) -> List[str]:
    if not account:
        return []
    entries = []
    for person in account.assigned_persons:
        if person and person.name:
            # Role label derived from person.role (FK), falling back to legacy role_type
            role_label = None
            if person.role and person.role.name:
                role_label = person.role.name
            elif person.role_type:
                role_label = person.role_type
            if role_label:
                entries.append(f"{role_label}: {person.name}")
            else:
                entries.append(person.name)
    return entries


def _upsert_note_embedding(note: NoteModel, account: AccountModel):
    """Index one note (thin wrapper; the work is in ``_upsert_note_embedding_impl``)."""
    return _upsert_note_embedding_impl(note, account)


def _upsert_note_embedding_impl(note: NoteModel, account: AccountModel):
    """
    Generate and upsert embeddings for a note in Milvus.
    
    This function:
    1. Deletes existing embeddings for the note in Milvus
    2. Generates new embeddings with all metadata (title, content, tags, persons, location, date, etc.)
    3. Inserts the new embeddings into Milvus
    
    The note parameter should be the NoteModel instance with all relationships loaded.
    """
    if note.is_sensitive:
        # Sensitive notes are never embedded: vectors feed the AI context and may reach
        # external providers. Remove anything a former, non-sensitive state left behind.
        MilvusService().delete_embeddings([note.id])
        logger.info(f"Note {note.id} is sensitive: not embedded, vectors removed")
        return
    embedding_service = EmbeddingService()
    milvus_service = MilvusService()
    logger.info(f"Starting embedding upsert for note {note.id} (title: {note.title[:50] if note.title else 'N/A'})")
    assigned_persons = [
        assignment.person.name
        for assignment in note.assignments
        if assignment.person and assignment.person.name
    ]
    tags = [tag.tag_name for tag in note.tags if tag.tag_name]
    opportunities = _get_note_opportunity_titles(account, note.id)
    opportunity_links = _get_note_opportunity_links(account, note.id)
    account_persons = _get_account_person_strings(account)
    assigned_persons_text = ", ".join(assigned_persons)
    tags_text = ", ".join(tags)
    opportunities_text = ", ".join(opportunity_links) if opportunity_links else ", ".join(opportunities)
    account_persons_text = ", ".join(account_persons)
    
    # Language-neutral, short metadata (the embedding service caps every field).
    location_parts = []
    if note.location_visited:
        location_parts.append("on site")
    if note.location_city:
        location_parts.append(note.location_city)
    if note.location_address:
        location_parts.append(note.location_address)
    location_text = ", ".join(location_parts)

    due_date_text = ""
    if note.due_date:
        due_date_str = str(note.due_date)
        due_date_text = due_date_str
        try:
            from datetime import datetime
            due_date_text = f"{due_date_str} ({datetime.strptime(due_date_str, '%Y-%m-%d').strftime('%B %Y')})"
        except Exception:
            pass

    # Remove base64 images from content for embedding generation (they're too large and not useful for embeddings)
    # Keep images in stored content, but exclude from embeddings
    content_for_embedding = note.content or ""
    if content_for_embedding:
        import re
        # Remove base64 image data URLs (data:image/...;base64,...)
        # This pattern matches: ![alt](data:image/type;base64,very_long_string)
        content_for_embedding = re.sub(
            r'!\[[^\]]*\]\(data:image/[^;]+;base64,[^\)]+\)',
            '[Image attached]',
            content_for_embedding
        )
        # Also handle plain base64 data URLs without markdown
        content_for_embedding = re.sub(
            r'data:image/[^;]+;base64,[A-Za-z0-9+/=]{100,}',
            '[Image attached]',
            content_for_embedding
        )
    
    # Append text extracted from vectorized attachments (note_images where
    # vectorize=True and extracted_text present) so those files become part of
    # the note's embeddings. Clearly delimited per attachment.
    try:
        from app.models.note_image import NoteImage as _NoteImageModel
        _db = object_session(note)
        if _db is not None:
            _attachments = (
                _db.query(_NoteImageModel)
                .filter(
                    _NoteImageModel.note_id == note.id,
                    _NoteImageModel.vectorize.is_(True),
                    _NoteImageModel.extracted_text.isnot(None),
                )
                .all()
            )
            for _att in _attachments:
                _att_text = (_att.extracted_text or "").strip()
                if not _att_text:
                    continue
                _att_name = _att.original_filename or _att.filename or "attachment"
                content_for_embedding += f"\n\n[Attachment: {_att_name}]\n{_att_text}"
    except Exception as _att_err:  # noqa: BLE001 - attachment text is best-effort
        logger.warning(f"Failed to append attachment text for note {note.id}: {_att_err}")

    content_text = content_for_embedding[:16000]
    embedding_content = content_for_embedding[:4000]

    # Chunk the text properly - no truncation, all data is preserved across chunks
    # Chunk size: 1100 chars (leaves ~400 chars for metadata in 1500 char limit)
    # Overlap: 200 chars (ensures context continuity between chunks)
    chunks = embedding_service.chunk_text(content_for_embedding, max_chars=1100, overlap=200)
    if not chunks:
        # If no chunks, try to use title as a single chunk
        if note.title:
            chunks = [note.title]
        else:
            logger.warning(f"Note {note.id} has no content and no title, cannot generate embeddings")
            return  # Exit early without inserting embeddings
    
    chunk_payloads = []
    failed_chunks = []
    first_error = None  # the first reason a chunk failed, for the note's index error
    
    for index, chunk in enumerate(chunks):
        try:
            # Use the full chunk - no truncation needed
            # The chunk size (1100) + metadata (~400) should fit within the 1500 char limit
            # The embedding service will handle any edge cases
            chunk_for_embedding = chunk  # Use full chunk, no truncation
            
            # Log chunk details before embedding generation
            logger.info(
                f"Processing chunk {index}/{len(chunks)-1} for note {note.id}: "
                f"chunk_length={len(chunk)}, "
                f"chunk_for_embedding_length={len(chunk_for_embedding)}, "
                f"first_50_chars={chunk_for_embedding[:50]}..."
            )
            
            embedding = embedding_service.generate_note_embedding(
                title=note.title,
                content=chunk_for_embedding,
                account_name=account.name if account else "",
                assigned_persons=assigned_persons,
                tags=tags,
                opportunities=opportunities,
                account_persons=account_persons,
                location=location_text,
                due_date=due_date_text,
            )
            if not embedding or len(embedding) == 0:
                logger.error(f"Failed to generate embedding for chunk {index} of note {note.id} (empty embedding returned)")
                failed_chunks.append(index)
                continue
            
            # Verify embedding dimension matches the index (1024 by default; another size with an outside model, #98)
            expected_dim = getattr(milvus_service, "embedding_dimension", MILVUS_EMBEDDING_DIMENSION)
            if len(embedding) != expected_dim:
                logger.error(f"Embedding dimension mismatch for chunk {index} of note {note.id}: expected {expected_dim}, got {len(embedding)}")
                first_error = first_error or (f"the model returned vectors of {len(embedding)} numbers, the index expects "
                                              f"{expected_dim}; test the search index model again in Settings, AI")
                failed_chunks.append(index)
                continue
            
            # Store the original readable chunk text (without metadata prepended)
            # The metadata is already included in the embedding context for better search
            # but chunk_text should be readable original text
            # Log embedding details for debugging
            logger.info(f"Chunk {index} for note {note.id}: embedding dimension={len(embedding)}, first 3 values={embedding[:3] if len(embedding) >= 3 else 'N/A'}")
            
            chunk_payloads.append({
                "chunk_index": index,
                "title": note.title or "",
                "chunk_text": chunk,  # Original readable chunk text
                "account_name": account.name if account else "",
                "account_persons": account_persons_text,
                "assigned_persons": assigned_persons_text,
                "tags": tags_text,
                "opportunities": opportunities_text,
                "embedding": embedding,
            })
        except Exception as e:
            logger.exception(f"Failed to generate embedding for chunk {index} of note {note.id}: {e}")
            first_error = first_error or str(e)[:300]
            failed_chunks.append(index)
            continue
    
    if not chunk_payloads:
        error_msg = f"No valid embeddings generated for note {note.id} (title: {note.title[:50] if note.title else 'N/A'})"
        if failed_chunks:
            error_msg += f". Failed chunks: {failed_chunks} out of {len(chunks)} total chunks"
        if first_error:  # the reason the user can act on (server refused the key, wrong vector size, ...)
            error_msg += f". {first_error}"
        logger.error(error_msg)
        # Raise exception so caller knows embedding generation failed
        raise Exception(error_msg)
    
    # Log summary before insertion
    logger.info(f"Preparing to insert {len(chunk_payloads)} chunks for note {note.id}. Embedding dimensions: {[len(chunk.get('embedding', [])) for chunk in chunk_payloads]}")
    
    if failed_chunks:
        logger.warning(f"Note {note.id}: {len(failed_chunks)} out of {len(chunks)} chunks failed to generate embeddings, but {len(chunk_payloads)} chunks were successful")
    
    # Convert timestamps to ISO format string for Milvus
    # created_at: Use original note creation time (preserves history)
    # updated_at: Use current time to reflect when embedding was last updated in Milvus
    from datetime import datetime
    created_at_str = note.created_at.isoformat() if note.created_at else None
    # Use current time for updated_at to reflect when embedding was regenerated
    updated_at_str = datetime.utcnow().isoformat()
    
    logger.info(f"Inserting {len(chunk_payloads)} chunks for note {note.id} into Milvus (account_id: {note.account_id})")
    logger.info(f"Timestamps - created_at: {created_at_str}, updated_at: {updated_at_str} (current time)")
    # This will delete old embeddings and insert new ones for this specific note_id
    try:
        milvus_service.insert_embeddings(
            note_id=note.id,  # Always use note.id to ensure we update the correct note
            account_id=note.account_id,
            chunks=chunk_payloads,
            created_at=created_at_str,
            updated_at=updated_at_str,
            is_archived=bool(note.is_archived),
            is_personal=bool(getattr(account, "is_personal", False)),
        )
        logger.info(f"Successfully completed embedding upsert for note {note.id}")
    except Exception as e:
        logger.error(f"Failed to insert embeddings into Milvus for note {note.id}: {e}", exc_info=True)
        raise  # Re-raise so the caller knows insertion failed


@router.get("/accounts/{account_id}/notes", response_model=List[Note])
def list_account_notes(
    account_id: int,
    response: Response,
    skip: int = Query(default=0, ge=0, description="Number of records to skip"),
    limit: int = Query(default=50, ge=1, le=200, description="Maximum number of records to return"),
    meeting_type: Optional[str] = Query(default=None, description="Filter by meeting type"),
    tags: Optional[str] = Query(default=None, description="Filter by tags (comma-separated)"),
    assigned_person_id: Optional[int] = Query(default=None, description="Filter by assigned person ID"),
    person_ids: Optional[str] = Query(default=None, description=PERSON_IDS_DESCRIPTION),
    date_from: Optional[str] = Query(default=None, description="Filter by due date from (YYYY-MM-DD)"),
    date_to: Optional[str] = Query(default=None, description="Filter by due date to (YYYY-MM-DD)"),
    location_visited: Optional[bool] = Query(default=None, description="Filter by location visited"),
    search: Optional[str] = Query(default=None, description="Search in title and content"),
    sort: str = Query(default="position", pattern="^(position|updated|created)$", description="position = custom order (default), updated / created = newest first"),
    archived: Optional[bool] = Query(default=None, description="true = only archived notes, false = only active notes, omitted = both"),
    pinned: Optional[bool] = Query(default=None, description="true = only pinned notes, false = only notes that are not pinned, omitted = both"),
    pinned_first: bool = Query(default=False, description="Pinned notes before the others, each part in the chosen sort"),
    db: Session = Depends(get_db)
):
    """
    List notes for an account with advanced faceted filtering and pagination.
    
    Supports multiple simultaneous filters for refined search results.

    Paging: ``skip`` / ``limit`` (default 50, max 200). The body stays a plain list; the number of
    notes matching the filters (before paging) is returned in the ``X-Total-Count`` response header,
    so a client knows when a list is incomplete and can load the rest with a larger ``skip``.
    """
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()

    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    # Build query with filters
    query = db.query(NoteModel).filter(NoteModel.account_id == account_id)
    
    # Apply meeting type filter
    if meeting_type:
        query = query.filter(NoteModel.meeting_type == meeting_type)
    
    # Apply date range filters
    if date_from:
        from datetime import datetime
        date_from_obj = datetime.strptime(date_from, "%Y-%m-%d").date()
        query = query.filter(NoteModel.due_date >= date_from_obj)
    
    if date_to:
        from datetime import datetime
        date_to_obj = datetime.strptime(date_to, "%Y-%m-%d").date()
        query = query.filter(NoteModel.due_date <= date_to_obj)
    
    # Apply location visited filter
    if location_visited is not None:
        query = query.filter(NoteModel.location_visited == location_visited)
    
    # Apply assigned person filter (any of the given people; EXISTS keeps one row per note)
    wanted_people = person_ids_or_422(assigned_person_id, person_ids)
    if wanted_people:
        query = query.filter(NoteModel.assignments.any(NoteAssignment.person_id.in_(wanted_people)))
    
    # Apply tags filter
    if tags:
        tag_list = [tag.strip() for tag in tags.split(",") if tag.strip()]
        if tag_list:
            query = query.join(NoteTag).filter(NoteTag.tag_name.in_(tag_list))
    
    # Apply archive filter
    if archived is True:
        query = query.filter(NoteModel.is_archived.is_(True))
    elif archived is False:
        query = query.filter(NoteModel.is_archived.is_(False))

    if pinned is not None:
        query = query.filter(NoteModel.is_pinned.is_(pinned))

    # Apply search filter
    if search:
        # FTS5 trigram index (migration 0013, app/services/fts_service.py) when it can answer, else LIKE.
        fts_clause = substring_filter(db, search)
        if fts_clause is not None:
            query = query.filter(fts_clause)
        else:
            search_term = f"%{search}%"
            query = query.filter(
                or_(
                    NoteModel.title.ilike(search_term),
                    NoteModel.content.ilike(search_term)
                )
            )
    
    # Total before paging, so clients can tell when the list is incomplete
    total = query.with_entities(func.count(func.distinct(NoteModel.id))).scalar() or 0
    response.headers["X-Total-Count"] = str(total)

    # Ordering: custom position by default; newest first for the account page
    if sort == "updated":
        order_by = (func.coalesce(NoteModel.updated_at, NoteModel.created_at).desc(), NoteModel.id.desc())
    elif sort == "created":
        order_by = (NoteModel.created_at.desc(), NoteModel.id.desc())
    else:
        order_by = (NoteModel.position, NoteModel.created_at)
    if pinned_first:
        order_by = (NoteModel.is_pinned.desc(), *order_by)

    # Apply options and ordering
    notes = (
        query
        .options(
            selectinload(NoteModel.assignments).joinedload(NoteAssignment.person),
            selectinload(NoteModel.tags),
            selectinload(NoteModel.assigned_customers),
            joinedload(NoteModel.parent_note).selectinload(NoteModel.tags),
        )
        .order_by(*order_by)
        .offset(skip)
        .limit(limit)
        .all()
    )

    embedding_lookup = MilvusService().has_embeddings([note.id for note in notes])

    # Format response
    result = []
    for note in notes:
        note_dict = {
            "id": note.id,
            "account_id": note.account_id,
            "title": note.title,
            "content": note.content,
            "due_date": note.due_date,
            "position": note.position,
            "meeting_type": note.meeting_type,
            "is_archived": note.is_archived,
            "is_sensitive": note.is_sensitive,
            "is_pinned": note.is_pinned,
            "location_visited": note.location_visited,
            "location_city": note.location_city,
            "location_address": note.location_address,
            "parent_note_id": note.parent_note_id,
            "created_at": note.created_at,
            "updated_at": note.updated_at,
            "assigned_persons": [assignment.person for assignment in note.assignments],
            "assigned_customers": list(note.assigned_customers),
            "tags": [tag.tag_name for tag in note.tags],
            "parent_note": _parent_ref(note.parent_note),
            "embedding_ready": note.id in embedding_lookup,
            "embedding_status": note.embedding_status,
        }
        result.append(note_dict)

    return result


@router.get("/notes/recent/latest", response_model=Note)
def get_most_recent_note(include_private: bool = False, db: Session = Depends(get_db)):
    """Get the most recently created or updated note across all accounts (personal accounts only with ``include_private=true``)."""
    note = (
        db.query(NoteModel)
        .options(
            joinedload(NoteModel.assignments).joinedload(NoteAssignment.person),
            joinedload(NoteModel.tags),
            joinedload(NoteModel.parent_note),
        )
        .order_by(NoteModel.updated_at.desc())
    )
    note = exclude_personal_accounts(exclude_archived_accounts(note, NoteModel.account_id), NoteModel.account_id, include_private).first()

    if not note:
        raise HTTPException(status_code=404, detail="No notes found")

    embedding_lookup = MilvusService().has_embeddings([note.id])

    return {
        "id": note.id,
        "account_id": note.account_id,
        "title": note.title,
        "content": note.content,
        "due_date": note.due_date,
        "position": note.position,
        "meeting_type": note.meeting_type,
        "is_archived": note.is_archived,
        "is_sensitive": note.is_sensitive,
        "is_pinned": note.is_pinned,
        "location_visited": note.location_visited,
        "location_city": note.location_city,
        "location_address": note.location_address,
        "parent_note_id": note.parent_note_id,
        "created_at": note.created_at,
        "updated_at": note.updated_at,
        "assigned_persons": [assignment.person for assignment in note.assignments],
        "assigned_customers": list(note.assigned_customers),
        "tags": [tag.tag_name for tag in note.tags],
        "parent_note": _parent_ref(note.parent_note),
        "embedding_ready": note.id in embedding_lookup,
        "embedding_status": note.embedding_status,
    }


@router.get("/notes/{note_id}", response_model=Note)
def get_note(note_id: int, db: Session = Depends(get_db)):
    """Get a single note by ID."""
    note = (
        db.query(NoteModel)
        .options(
            joinedload(NoteModel.assignments).joinedload(NoteAssignment.person),
            joinedload(NoteModel.tags),
            joinedload(NoteModel.parent_note),
        )
        .filter(NoteModel.id == note_id)
        .first()
    )

    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    embedding_lookup = MilvusService().has_embeddings([note.id])

    # Format response
    return {
        "id": note.id,
        "account_id": note.account_id,
        "title": note.title,
        "content": note.content,
        "due_date": note.due_date,
        "position": note.position,
        "meeting_type": note.meeting_type,
        "is_archived": note.is_archived,
        "is_sensitive": note.is_sensitive,
        "is_pinned": note.is_pinned,
        "location_visited": note.location_visited,
        "location_city": note.location_city,
        "location_address": note.location_address,
        "parent_note_id": note.parent_note_id,
        "created_at": note.created_at,
        "updated_at": note.updated_at,
        "assigned_persons": [assignment.person for assignment in note.assignments],
        "assigned_customers": list(note.assigned_customers),
        "tags": [tag.tag_name for tag in note.tags],
        "parent_note": _parent_ref(note.parent_note),
        "embedding_ready": note.id in embedding_lookup,
        "embedding_status": note.embedding_status,
    }


@router.post("/notes/suggest-metadata", response_model=MetadataSuggestions)
def suggest_note_metadata(request: MetadataSuggestRequest, db: Session = Depends(get_db)):
    """Suggest tags, keywords, people and customer contacts found in the note text (BL-018).

    Matches the text against product highlights, tags used on other notes and existing
    People / Customer records. With ``account_id`` people and customers come from that account only. Items already on the note (``tags``, ``assigned_person_ids``,
    ``customer_ids``) are left out. Nothing is saved; the caller applies what the user accepts.
    """
    return suggest_metadata(
        db,
        title=request.title,
        content=request.content,
        tags=request.tags,
        person_ids=request.assigned_person_ids,
        customer_ids=request.customer_ids,
        account_id=request.account_id,
    )


@router.post("/accounts/{account_id}/notes", response_model=Note, status_code=201)
def create_note(account_id: int, note: NoteCreate, db: Session = Depends(get_db)):
    """Create a new note for an account."""
    # Verify account exists
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    # Create note
    note_data = note.model_dump(exclude={"assigned_person_ids", "customer_ids", "tags"})
    note_data["account_id"] = account_id

    # Shift all existing notes' positions by 1 to make room at position 0
    # Use raw SQL to avoid triggering updated_at timestamp changes
    db.execute(
        text("UPDATE notes SET position = position + 1 WHERE account_id = :account_id"),
        {"account_id": account_id}
    )
    
    # New note gets position 0 (first/top)
    note_data["position"] = 0

    db_note = NoteModel(**note_data)
    db.add(db_note)
    db.flush()

    # Add person assignments
    if note.assigned_person_ids:
        _load_persons_or_404(note.assigned_person_ids, db)
        for person_id in dict.fromkeys(note.assigned_person_ids):
            assignment = NoteAssignment(note_id=db_note.id, person_id=person_id)
            db.add(assignment)

    # Add customer (external contact) assignments
    if note.customer_ids:
        db_note.assigned_customers = _load_customers_or_404(note.customer_ids, db)

    # Add tags
    if note.tags:
        for tag_name in note.tags:
            tag = NoteTag(note_id=db_note.id, tag_name=tag_name)
            db.add(tag)

    # Link any images referenced in content to this note
    if db_note.content:
        _cleanup_orphaned_images(db_note.id, db_note.content, db)

    db.commit()
    db.refresh(db_note)

    # Load relationships
    db.refresh(
        db_note,
        [
            "assignments",
            "tags",
            "parent_note",
        ],
    )

    from app.services import webhooks
    webhooks.emit(db, "note.created", webhooks.note_payload(db_note))

    # Indexing happens in the background worker so saving never waits for (or fails
    # because of) Ollama/Milvus; the note is flagged "pending" until it is done.
    embedding_ready = False
    if account:
        schedule_note_embedding(db_note.id, db)
    else:
        logger.warning(f"Account not found for note {db_note.id}, skipping embedding creation")
    # Yearly goals: does the new note count for one? (background, only when active goals exist)
    from app.services import goal_matching

    goal_matching.schedule_if_goals(db, db_note.id)

    return {
        "id": db_note.id,
        "account_id": db_note.account_id,
        "title": db_note.title,
        "content": db_note.content,
        "due_date": db_note.due_date,
        "position": db_note.position,
        "meeting_type": db_note.meeting_type,
        "is_archived": db_note.is_archived,
        "is_sensitive": db_note.is_sensitive,
        "is_pinned": db_note.is_pinned,
        "location_visited": db_note.location_visited,
        "location_city": db_note.location_city,
        "location_address": db_note.location_address,
        "parent_note_id": db_note.parent_note_id,
        "created_at": db_note.created_at,
        "updated_at": db_note.updated_at,
        "assigned_persons": [assignment.person for assignment in db_note.assignments],
        "assigned_customers": list(db_note.assigned_customers),
        "tags": [tag.tag_name for tag in db_note.tags],
        "parent_note": _parent_ref(db_note.parent_note),
        "embedding_ready": embedding_ready,
        "embedding_status": db_note.embedding_status,
    }


@router.put("/notes/{note_id}", response_model=Note)
def update_note(note_id: int, note_update: NoteUpdate, db: Session = Depends(get_db)):
    """
    Update a note.
    
    This always regenerates embeddings for the note specified by note_id,
    ensuring that Milvus embeddings match SQLite data.
    """
    try:
        db_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()

        if not db_note:
            raise HTTPException(status_code=404, detail="Note not found")
        
    except HTTPException:
        raise
    except Exception as e:
        logger.exception(f"Error in update_note for note {note_id}: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to update note: {str(e)}")

    # Optimistic locking: refuse when the note changed since the client loaded it.
    try:
        check_expected(note_update.expected_updated_at, db_note.updated_at)
    except EditConflict as conflict:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "edit_conflict",
                "message": str(conflict),
                "current_updated_at": conflict.current_updated_at,
                "current": jsonable_encoder(get_note(note_id, db)),
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    # Snapshot the previous title/content as a version (throttled so autosave does not
    # spam). Added to the session here, so it commits atomically with the update below.
    changes = note_update.model_dump(exclude_unset=True, exclude={"expected_updated_at"})
    if "title" in changes or "content" in changes:
        snapshot_before_update(
            db_note,
            changes["title"] if "title" in changes else db_note.title,
            changes["content"] if "content" in changes else db_note.content,
            db,
        )

    # Handle account_id change if provided
    if "account_id" in note_update.model_dump(exclude_unset=True):
        new_account_id = note_update.account_id
        if new_account_id != db_note.account_id:
            # Verify new account exists
            new_account = db.query(AccountModel).filter(AccountModel.id == new_account_id).first()
            if not new_account:
                raise HTTPException(status_code=404, detail=f"Account {new_account_id} not found")
            
            # Update account_id
            db_note.account_id = new_account_id
            logger.info(f"Note {note_id} moved from account {db_note.account_id} to account {new_account_id}")

    # Update basic fields (excluding account_id which was handled above)
    update_data = note_update.model_dump(exclude_unset=True, exclude={"assigned_person_ids", "customer_ids", "tags", "account_id", "expected_updated_at"})
    for field, value in update_data.items():
        setattr(db_note, field, value)

    # Force update of updated_at timestamp even if no fields changed
    from datetime import datetime
    db_note.updated_at = datetime.utcnow()

    # Update person assignments if provided
    if note_update.assigned_person_ids is not None:
        _load_persons_or_404(note_update.assigned_person_ids, db)

        # Delete existing assignments
        db.query(NoteAssignment).filter(NoteAssignment.note_id == note_id).delete()

        # Add new assignments
        for person_id in dict.fromkeys(note_update.assigned_person_ids):
            assignment = NoteAssignment(note_id=note_id, person_id=person_id)
            db.add(assignment)

    # Update customer (external contact) assignments if provided
    if note_update.customer_ids is not None:
        if note_update.customer_ids:
            db_note.assigned_customers = _load_customers_or_404(note_update.customer_ids, db)
        else:
            db_note.assigned_customers = []

    # Update tags if provided
    if note_update.tags is not None:
        from app.services.audit_note import AUDIT_TAG, AUDIT_TAGS, is_audit_note
        new_tags = list(note_update.tags)
        if not any(t in new_tags for t in AUDIT_TAGS) and is_audit_note(db, note_id):
            new_tags.append(AUDIT_TAG)  # the audit marker of an account import cannot be removed

        # Delete existing tags
        db.query(NoteTag).filter(NoteTag.note_id == note_id).delete()

        # Add new tags
        for tag_name in new_tags:
            tag = NoteTag(note_id=note_id, tag_name=tag_name)
            db.add(tag)

    # Clean up orphaned images if content was updated
    if "content" in update_data:
        _cleanup_orphaned_images(note_id, db_note.content or "", db)

    db.commit()
    db.refresh(db_note)

    # Load relationships - ensure all data is available for embedding generation
    db.refresh(
        db_note,
        [
            "assignments",
            "tags",
            "parent_note",
        ],
    )
    
    # Reload note with all relationships to ensure fresh data
    # This ensures we have the latest data from SQLite, including all relationships
    db_note = (
        db.query(NoteModel)
        .options(
            joinedload(NoteModel.assignments).joinedload(NoteAssignment.person),
            joinedload(NoteModel.tags),
        )
        .filter(NoteModel.id == note_id)  # Always use note_id from URL to ensure correct note
        .first()
    )
    
    # Verify note was found (should never happen, but safety check)
    if not db_note:
        raise HTTPException(status_code=404, detail=f"Note {note_id} not found after update")

    account = db.query(AccountModel).filter(AccountModel.id == db_note.account_id).first()
    # Always re-index on update so Milvus matches SQLite; done by the background worker
    # (see services/embedding_queue.py) so the save returns immediately.
    embedding_ready = False
    if account:
        logger.info(f"Queueing embedding refresh for note {note_id} (title: {db_note.title[:50] if db_note.title else 'N/A'})")
        schedule_note_embedding(note_id, db)
    else:
        logger.warning(f"Account not found for note {note_id}, skipping embedding update")
    from app.services import goal_matching

    goal_matching.schedule_if_goals(db, note_id)

    return {
        "id": db_note.id,
        "account_id": db_note.account_id,
        "title": db_note.title,
        "content": db_note.content,
        "due_date": db_note.due_date,
        "position": db_note.position,
        "meeting_type": db_note.meeting_type,
        "is_archived": db_note.is_archived,
        "is_sensitive": db_note.is_sensitive,
        "is_pinned": db_note.is_pinned,
        "location_visited": db_note.location_visited,
        "location_city": db_note.location_city,
        "location_address": db_note.location_address,
        "parent_note_id": db_note.parent_note_id,
        "created_at": db_note.created_at,
        "updated_at": db_note.updated_at,
        "assigned_persons": [assignment.person for assignment in db_note.assignments],
        "assigned_customers": list(db_note.assigned_customers),
        "tags": [tag.tag_name for tag in db_note.tags],
        "parent_note": _parent_ref(db_note.parent_note),
        "embedding_ready": embedding_ready,
        "embedding_status": db_note.embedding_status,
    }


@router.put("/notes/{note_id}/position", response_model=Note)
def update_note_position(
    note_id: int,
    position: int,
    db: Session = Depends(get_db),
):
    """Update note position for drag-and-drop ordering."""
    db_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()

    if not db_note:
        raise HTTPException(status_code=404, detail="Note not found")

    # Update position using raw SQL to avoid triggering updated_at timestamp
    db.execute(
        text("UPDATE notes SET position = :position WHERE id = :note_id"),
        {"position": position, "note_id": note_id}
    )
    db.commit()
    db.refresh(db_note)
    
    logger.info(f"Updated position for note {note_id} to {position}")

    return {
        "id": db_note.id,
        "account_id": db_note.account_id,
        "title": db_note.title,
        "content": db_note.content,
        "due_date": db_note.due_date,
        "position": db_note.position,
        "meeting_type": db_note.meeting_type,
        "is_archived": db_note.is_archived,
        "is_sensitive": db_note.is_sensitive,
        "is_pinned": db_note.is_pinned,
        "location_visited": db_note.location_visited,
        "location_city": db_note.location_city,
        "location_address": db_note.location_address,
        "parent_note_id": db_note.parent_note_id,
        "created_at": db_note.created_at,
        "updated_at": db_note.updated_at,
        "assigned_persons": [],
        "tags": [],
        "parent_note": None,
    }


@router.post("/notes/{note_id}/embedding", response_model=Note)
def regenerate_note_embedding(note_id: int, db: Session = Depends(get_db)):
    """
    Regenerate embedding for a note.
    
    This ALWAYS regenerates embeddings, even if embedding_ready=True.
    It will delete old embeddings and create new ones with the latest note data.
    409 ``vector_store_off`` / ``vector_store_unavailable`` while search by meaning is off (#114).
    """
    from app.services import vector_store

    vector_store.require()
    note = (
        db.query(NoteModel)
        .options(
            joinedload(NoteModel.assignments).joinedload(NoteAssignment.person),
            joinedload(NoteModel.tags),
            joinedload(NoteModel.parent_note),
        )
        .filter(NoteModel.id == note_id)
        .first()
    )

    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    account = db.query(AccountModel).filter(AccountModel.id == note.account_id).first()
    embedding_ready = False
    try:
        if account:
            # ALWAYS regenerate embeddings, regardless of embedding_ready status
            # This ensures embeddings are always in sync with SQLite data
            logger.info(f"Force regenerating embeddings for note {note_id} (title: {note.title[:50] if note.title else 'N/A'})")
            # Runs here (the user asked and waits) but through the queue's indexer so the
            # note's embedding_status/error/model are recorded like a background run.
            outcome, index_error = embedding_queue.index_now(note_id)
            if outcome == "failed":
                raise Exception(index_error)

            # Verify embeddings were actually inserted
            milvus_service = MilvusService()
            chunks = milvus_service.get_chunks_for_note(note_id, output_fields=["id"])
            if chunks:
                embedding_ready = True
                logger.info(f"Successfully force regenerated embeddings for note {note_id}: {len(chunks)} chunks stored")
            else:
                embedding_ready = False
                logger.error(f"Embedding generation reported success but no chunks found in Milvus for note {note_id}")
        else:
            logger.warning(f"Account not found for note {note.id}, skipping embedding regeneration")
    except Exception as e:
        error_msg = f"Failed to upsert embedding for note {note.id}: {str(e)}"
        logger.exception(error_msg)
        embedding_ready = False
        # Also log to help with debugging
        logger.error(f"Embedding generation failed. Error details: {type(e).__name__}: {str(e)}")
        # Store error message for debugging (will be visible in response if we add it)
        import traceback
        error_traceback = traceback.format_exc()
        logger.error(f"Full traceback:\n{error_traceback}")

    return {
        "id": note.id,
        "account_id": note.account_id,
        "title": note.title,
        "content": note.content,
        "due_date": note.due_date,
        "position": note.position,
        "meeting_type": note.meeting_type,
        "is_archived": note.is_archived,
        "is_sensitive": note.is_sensitive,
        "is_pinned": note.is_pinned,
        "location_visited": note.location_visited,
        "location_city": note.location_city,
        "location_address": note.location_address,
        "parent_note_id": note.parent_note_id,
        "created_at": note.created_at,
        "updated_at": note.updated_at,
        "assigned_persons": [assignment.person for assignment in note.assignments],
        "assigned_customers": list(note.assigned_customers),
        "tags": [tag.tag_name for tag in note.tags],
        "parent_note": _parent_ref(note.parent_note),
        "embedding_ready": embedding_ready,
        "embedding_status": db.query(NoteModel.embedding_status).filter(NoteModel.id == note_id).scalar(),
    }


@router.put("/notes/{note_id}/archive", response_model=Note)
def archive_note(note_id: int, db: Session = Depends(get_db)):
    """Archive a note (hide from main view but keep accessible)."""
    db_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()

    if not db_note:
        raise HTTPException(status_code=404, detail="Note not found")

    # Update is_archived flag using raw SQL to avoid triggering updated_at timestamp
    db.execute(
        text("UPDATE notes SET is_archived = 1 WHERE id = :note_id"),
        {"note_id": note_id}
    )
    db.commit()
    db.refresh(db_note)
    schedule_note_embedding(note_id, db)  # is_archived is a scalar filter field of the vector index
    
    logger.info(f"Archived note {note_id}")

    return {
        "id": db_note.id,
        "account_id": db_note.account_id,
        "title": db_note.title,
        "content": db_note.content,
        "due_date": db_note.due_date,
        "position": db_note.position,
        "meeting_type": db_note.meeting_type,
        "is_archived": db_note.is_archived,
        "is_sensitive": db_note.is_sensitive,
        "is_pinned": db_note.is_pinned,
        "location_visited": db_note.location_visited,
        "location_city": db_note.location_city,
        "location_address": db_note.location_address,
        "parent_note_id": db_note.parent_note_id,
        "created_at": db_note.created_at,
        "updated_at": db_note.updated_at,
        "assigned_persons": [],
        "tags": [],
        "parent_note": None,
    }


@router.put("/notes/{note_id}/unarchive", response_model=Note)
def unarchive_note(note_id: int, db: Session = Depends(get_db)):
    """Unarchive a note (restore to main view)."""
    db_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()

    if not db_note:
        raise HTTPException(status_code=404, detail="Note not found")

    # Update is_archived flag using raw SQL to avoid triggering updated_at timestamp
    db.execute(
        text("UPDATE notes SET is_archived = 0 WHERE id = :note_id"),
        {"note_id": note_id}
    )
    db.commit()
    db.refresh(db_note)
    schedule_note_embedding(note_id, db)  # is_archived is a scalar filter field of the vector index
    
    logger.info(f"Unarchived note {note_id}")

    return {
        "id": db_note.id,
        "account_id": db_note.account_id,
        "title": db_note.title,
        "content": db_note.content,
        "due_date": db_note.due_date,
        "position": db_note.position,
        "meeting_type": db_note.meeting_type,
        "is_archived": db_note.is_archived,
        "is_sensitive": db_note.is_sensitive,
        "is_pinned": db_note.is_pinned,
        "location_visited": db_note.location_visited,
        "location_city": db_note.location_city,
        "location_address": db_note.location_address,
        "parent_note_id": db_note.parent_note_id,
        "created_at": db_note.created_at,
        "updated_at": db_note.updated_at,
        "assigned_persons": [],
        "tags": [],
        "parent_note": None,
    }


@router.put("/notes/{note_id}/sensitive", response_model=Note)
def sensitive_note(note_id: int, db: Session = Depends(get_db)):
    """Mark a note as sensitive."""
    db_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()

    if not db_note:
        raise HTTPException(status_code=404, detail="Note not found")

    # Update is_sensitive flag using raw SQL to avoid triggering updated_at timestamp
    db.execute(
        text("UPDATE notes SET is_sensitive = 1 WHERE id = :note_id"),
        {"note_id": note_id}
    )
    db.commit()
    db.refresh(db_note)

    # Sensitive notes are not embedded: drop the vectors and leave the indexing queue.
    forget_notes([note_id])
    logger.info(f"Marked note {note_id} as sensitive")

    return {
        "id": db_note.id,
        "account_id": db_note.account_id,
        "title": db_note.title,
        "content": db_note.content,
        "due_date": db_note.due_date,
        "position": db_note.position,
        "meeting_type": db_note.meeting_type,
        "is_archived": db_note.is_archived,
        "is_sensitive": db_note.is_sensitive,
        "is_pinned": db_note.is_pinned,
        "location_visited": db_note.location_visited,
        "location_city": db_note.location_city,
        "location_address": db_note.location_address,
        "parent_note_id": db_note.parent_note_id,
        "created_at": db_note.created_at,
        "updated_at": db_note.updated_at,
        "assigned_persons": [],
        "tags": [],
        "parent_note": None,
    }


@router.put("/notes/{note_id}/unsensitive", response_model=Note)
def unsensitive_note(note_id: int, db: Session = Depends(get_db)):
    """Unmark a note as sensitive."""
    db_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()

    if not db_note:
        raise HTTPException(status_code=404, detail="Note not found")

    # Update is_sensitive flag using raw SQL to avoid triggering updated_at timestamp
    db.execute(
        text("UPDATE notes SET is_sensitive = 0 WHERE id = :note_id"),
        {"note_id": note_id}
    )
    db.commit()
    db.refresh(db_note)

    # Now a normal note: index it (in the background).
    schedule_note_embedding(note_id, db)
    logger.info(f"Unmarked note {note_id} as sensitive")

    return {
        "id": db_note.id,
        "account_id": db_note.account_id,
        "title": db_note.title,
        "content": db_note.content,
        "due_date": db_note.due_date,
        "position": db_note.position,
        "meeting_type": db_note.meeting_type,
        "is_archived": db_note.is_archived,
        "is_sensitive": db_note.is_sensitive,
        "is_pinned": db_note.is_pinned,
        "location_visited": db_note.location_visited,
        "location_city": db_note.location_city,
        "location_address": db_note.location_address,
        "parent_note_id": db_note.parent_note_id,
        "created_at": db_note.created_at,
        "updated_at": db_note.updated_at,
        "assigned_persons": [],
        "tags": [],
        "parent_note": None,
    }


def _set_pinned(note_id: int, pinned: bool, db: Session) -> dict:
    from app.services.note_pins import set_pinned

    db_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not db_note:
        raise HTTPException(status_code=404, detail="Note not found")
    set_pinned(db, db_note, pinned)
    db.commit()
    return get_note(note_id, db)


@router.put("/notes/{note_id}/pin", response_model=Note)
def pin_note(note_id: int, db: Session = Depends(get_db)):
    """Pin a note: it comes first in the notes list. Pinning a pinned note changes nothing."""
    return _set_pinned(note_id, True, db)


@router.put("/notes/{note_id}/unpin", response_model=Note)
def unpin_note(note_id: int, db: Session = Depends(get_db)):
    """Unpin a note. Unpinning a note that is not pinned changes nothing."""
    return _set_pinned(note_id, False, db)


class MergeRequest(BaseModel):
    note_ids: List[int] = Field(..., description="2-20 notes of the same account")
    target_id: Optional[int] = Field(None, description="Main note; default: the newest by meeting date")
    title: Optional[str] = Field(None, max_length=500, description="Title of the merged note; default: the main note's title")
    originals: Literal["archive", "delete", "keep"] = "archive"
    dry_run: bool = False


class BulkRequest(BaseModel):
    ids: List[int] = Field(..., description="Note ids, 1 to 200")
    action: str
    tag: Optional[str] = None
    person_id: Optional[int] = None
    account_id: Optional[int] = None
    dry_run: bool = False


@router.post("/notes/bulk")
def bulk_notes_endpoint(
    request: BulkRequest,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
):
    """Apply one action to many notes in one transaction; per-id result list."""
    from app.services import bulk_actions

    def run():
        try:
            return bulk_actions.bulk_notes(
                db, request.ids, request.action,
                {"tag": request.tag, "person_id": request.person_id, "account_id": request.account_id}, request.dry_run,
            )
        except bulk_actions.BulkError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    return bulk_actions.idempotent(None if request.dry_run else idempotency_key, "notes", run)


@router.post("/notes/merge")
def merge_notes_endpoint(request: MergeRequest, db: Session = Depends(get_db)):
    """Merge several notes into one: tags, people, contacts, files, links, activities and opportunities move
    to the main note, its text is kept as version "Before merge". Returns ``{note, merged_ids, originals, moved}``
    (with ``dry_run``: ``{content, title, merged_ids, originals, moved}`` and nothing written)."""
    from app.services.note_merge import MergeError, merge_notes

    try:
        result = merge_notes(db, request.note_ids, request.target_id, request.title, request.originals, request.dry_run)
    except MergeError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message)
    if request.dry_run:
        return result
    return {
        "note": get_note(result["target_id"], db),
        "merged_ids": result["merged_ids"],
        "originals": result["originals"],
        "moved": result["moved"],
    }


@router.delete("/notes/{note_id}", status_code=204)
def delete_note(
    note_id: int,
    permanent: Optional[bool] = Query(default=None, description="true = for good, also from Recently deleted; false = to Recently deleted; left out = the feature recently_deleted decides"),
    db: Session = Depends(get_db),
):
    """Delete a note: to Recently deleted or for good (see ``permanent`` and app/services/note_bin.py)."""
    from app.services import note_bin

    try:
        note_bin.delete_note(db, note_id, permanent=permanent)
    except note_bin.NoteNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except note_bin.NoteProtected as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return None


class RestoreRequest(BaseModel):
    ids: List[int] = Field(..., min_length=1, max_length=200, description="Notes in Recently deleted")


@router.post("/notes/restore")
def restore_notes(request: RestoreRequest, db: Session = Depends(get_db)):
    """Bring notes back from Recently deleted exactly as they were; one ok / failed result per id."""
    from app.services import note_bin

    results = note_bin.restore_notes(db, request.ids)
    ok = sum(1 for r in results if r["status"] == "ok")
    return {"total": len(results), "ok": ok, "failed": len(results) - ok, "results": results}


@router.get("/milvus/chunks")
def get_milvus_chunks(
    account_id: Optional[int] = None,
    note_id: Optional[int] = None,
    limit: int = 100,
    show_embedding: bool = False,
    db: Session = Depends(get_db),
):
    """
    Get chunks from Milvus for verification.
    
    This endpoint allows you to see what data is stored in Milvus:
    - account_id: The account ID
    - account_name: The account name
    - note_id: The original SQLite note ID
    - chunk_text: The original readable chunk text
    - chunk_index: The chunk index within the note
    - embedding: The embedding vector (shown as length only unless show_embedding=true)
    
    Query parameters:
    - account_id: Filter by account ID
    - note_id: Filter by note ID
    - limit: Maximum number of chunks to return (default: 100)
    - show_embedding: If true, include full embedding vector (default: false)
    """
    from app.services import vector_store

    vector_store.require()  # search by meaning off (#114): 409, the store is not opened
    milvus_service = MilvusService()
    
    # Always include embedding in query to get dimension, but only return full vector if show_embedding=true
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
        "embedding",  # Always query embedding to get dimension
    ]
    
    if note_id is not None:
        chunks = milvus_service.get_chunks_for_note(note_id, output_fields)
    else:
        chunks = milvus_service.get_all_chunks(limit=limit, output_fields=output_fields, account_id=account_id)
    
    # Format response
    result = []
    for chunk in chunks:
        chunk_dict = {
            "id": chunk.get("id"),
            "account_id": chunk.get("account_id"),
            "account_name": chunk.get("account_name"),
            "note_id": chunk.get("note_id"),
            "chunk_index": chunk.get("chunk_index"),
            "title": chunk.get("title"),
            "chunk_text": chunk.get("chunk_text"),
            "account_persons": chunk.get("account_persons"),
            "assigned_persons": chunk.get("assigned_persons"),
            "tags": chunk.get("tags"),
            "opportunities": chunk.get("opportunities"),
            "created_at": chunk.get("created_at"),
            "updated_at": chunk.get("updated_at"),
        }
        
        # Always get embedding to determine dimension
        embedding = chunk.get("embedding")
        if embedding:
            chunk_dict["embedding_dimension"] = len(embedding)
            # Only include full embedding vector if requested
            if show_embedding:
                chunk_dict["embedding"] = embedding
            else:
                # Don't include full vector, just dimension
                pass
        else:
            chunk_dict["embedding_dimension"] = 0
            if show_embedding:
                chunk_dict["embedding"] = None
        
        result.append(chunk_dict)
    
    return {
        "count": len(result),
        "chunks": result,
    }


@router.get("/milvus/stats")
def get_milvus_stats(account_id: Optional[int] = None, db: Session = Depends(get_db)):
    """
    Get statistics about Milvus data.
    
    Returns:
        - total_chunks: Total number of chunks in Milvus
        - unique_notes: Number of unique notes with embeddings
        - unique_accounts: Number of unique accounts with embeddings
    """
    from app.services import vector_store

    vector_store.require()  # search by meaning off (#114): 409, the store is not opened
    milvus_service = MilvusService()
    
    total_chunks = milvus_service.count_chunks(account_id=account_id)
    
    # Get unique note IDs and account IDs
    chunks = milvus_service.get_all_chunks(limit=100000, account_id=account_id)
    unique_notes = set()
    unique_accounts = set()
    
    for chunk in chunks:
        note_id = chunk.get("note_id")
        acc_id = chunk.get("account_id")
        if note_id is not None:
            unique_notes.add(note_id)
        if acc_id is not None:
            unique_accounts.add(acc_id)
    
    return {
        "total_chunks": total_chunks,
        "unique_notes": len(unique_notes),
        "unique_accounts": len(unique_accounts),
        "note_ids": sorted(list(unique_notes)),
        "account_ids": sorted(list(unique_accounts)),
    }


@router.delete("/milvus/chunks", status_code=204)
def delete_all_milvus_chunks(db: Session = Depends(get_db)):
    """
    Delete all chunks from Milvus (for cleanup/rebuild).
    
    WARNING: This will delete all embeddings. Use with caution.
    Original data in SQLite is not affected.
    """
    from app.services import vector_store

    vector_store.require()  # search by meaning off (#114): 409, the store is not opened
    milvus_service = MilvusService()
    milvus_service.delete_all_chunks()
    return None
