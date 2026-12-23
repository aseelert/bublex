"""
Image API Endpoints
===================

REST API endpoints for image upload, retrieval, and management.

Purpose:
    Handles image storage for notes. Images are stored as BLOBs in SQLite,
    not on the filesystem. This ensures data portability and simplifies backups.

Endpoints:
    POST /api/images/upload              - Upload image (base64 data URL)
    GET  /api/images/{image_id}          - Retrieve image by UUID
    DELETE /api/images/{image_id}        - Delete image
    PUT  /api/images/link-to-note        - Link images to a note
    GET  /api/images/note/{note_id}      - Get all images for a note
    GET  /api/images                     - List all images in system

Upload Flow:
    1. Frontend pastes image → converts to base64 data URL
    2. POST /api/images/upload with body: "data:image/png;base64,..."
    3. Backend decodes base64, generates UUID, stores in note_images table
    4. Returns {id, filename, url, mime_type}
    5. Frontend inserts markdown: ![alt](/api/images/{uuid})

Supported Formats:
    - PNG, JPEG/JPG, GIF, WebP (content is verified with Pillow; the stored MIME type is the detected one)

Serving rules (BL-003, see services/file_safety.py):
    - GET /api/images/{id} shows inline only verified raster images, PDFs (``%PDF-`` header) and plain text.
      Everything else (html, htm, svg, xml, js, unknown) is ``Content-Disposition: attachment``.
    - Every response has ``X-Content-Type-Options: nosniff``; inline text and all downloads also carry
      ``Content-Security-Policy: sandbox; default-src 'none'``.
    - Content-Disposition follows RFC 6266 (ASCII ``filename`` plus ``filename*``); quotes and CR/LF are stripped.
    - Uploads are capped at ``UPLOAD_MAX_MB`` (default 100): 413 for the base64 upload and the file upload.
      The voice endpoint keeps its own limit (``VOICE_MAX_AUDIO_MB``).
    - html/htm stay accepted as attachments (exported notebooks, vectorize) but are never rendered by the API.

Image Lifecycle:
    1. Upload: Image stored with note_id=NULL if note doesn't exist yet
    2. Link: When note is saved, images are linked via note_id
    3. Cleanup: When note content changes, images that no note and no saved version shows are deleted
    4. Delete: Images cascade-delete when note is deleted, unless another note uses them (they move to that note)

An image that only a saved version of its note still shows is kept for the version history and left out of the lists
(GET /images, GET /images/note/{id}).

Related Files:
    - app/models/note_image.py: NoteImage model (BLOB storage)
    - app/services/image_refs.py: which note still needs an image
    - frontend/src/components/NoteEditor.tsx: Paste handling, uploadImage()
    - frontend/src/services/api.ts: uploadImage(), getImageUrl(), deleteImage()

URL Format:
    Images are served at /api/images/{uuid}
    Cached for 1 year (immutable content, UUID-based)
"""
import base64
import logging
import re
import uuid
from typing import Optional

from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, Response, Query, Request, UploadFile, File, Form
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel
from sqlalchemy import not_
from sqlalchemy.orm import Session
from io import BytesIO

from app.database import get_db
from app.models.note import Note as NoteModel
from app.models.note_image import NoteImage as NoteImageModel
from app.services import file_safety
from app.services.image_refs import only_in_history

logger = logging.getLogger(__name__)


class _UploadSizeRoute(APIRoute):
    """Refuse oversized uploads from the Content-Length header before the body is read or spooled to disk.

    Clients that send no Content-Length (chunked) are still caught by the exact checks in the handlers.
    The allowance covers base64 (4/3) and multipart framing.
    """

    def get_route_handler(self) -> Callable:
        original = super().get_route_handler()

        async def handler(request: Request) -> Response:
            if request.method == "POST" and request.url.path.rstrip("/").endswith(("/upload", "/upload-file")):
                try:
                    declared = int(request.headers.get("content-length", ""))
                except ValueError:
                    declared = 0
                if declared > file_safety.upload_max_bytes() * 4 // 3 + 1024 * 1024:
                    return JSONResponse(status_code=413, content={"detail": _too_large_message()})
            return await original(request)

        return handler


def _too_large_message() -> str:
    return f"The file is larger than the upload limit of {file_safety.upload_max_mb()} MB (UPLOAD_MAX_MB)."


router = APIRouter(prefix="/api/images", tags=["images"], route_class=_UploadSizeRoute)


# Server-side allowlist for multipart file uploads.
# Maps allowed extension -> canonical MIME type.
_ALLOWED_UPLOAD_TYPES = {
    "pdf": "application/pdf",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "txt": "text/plain",
    "csv": "text/csv",
    "md": "text/markdown",
    "html": "text/html",        # HTML pages / exported notebooks: stored, but always served as attachment
    "htm": "text/html",
    "json": "application/json",
    "vtt": "text/vtt",          # WebVTT — e.g. Microsoft Teams meeting transcripts
    "srt": "application/x-subrip",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
}


class VectorizeToggle(BaseModel):
    """Body for PUT /images/{id}/vectorize."""

    vectorize: bool


def _file_metadata(img: NoteImageModel) -> dict:
    """Serialize attachment row metadata (never includes the BLOB)."""
    return {
        "id": img.id,
        "note_id": img.note_id,
        "filename": img.filename,
        "original_filename": img.original_filename,
        "mime_type": img.mime_type,
        "kind": img.kind,
        "size_bytes": img.size_bytes,
        "vectorize": bool(img.vectorize),
        "extraction_status": img.extraction_status,
        "created_at": img.created_at.isoformat() if img.created_at else None,
        "url": f"/api/images/{img.id}",
    }


def _with_ai_fields(db: Session, items: list) -> list:
    """Add transcript + AI-context info to attachment metadata dicts (see services/transcripts.py)."""
    from app.features import is_enabled
    from app.services import transcripts

    enabled = is_enabled(db, "transcript_context")
    marks = transcripts.get_marks(db, [i["id"] for i in items]) if enabled else {}
    for item in items:
        is_tr, source = transcripts.effective(marks, item["id"], item.get("original_filename") or item.get("filename")) if enabled else (False, None)
        item["is_transcript"] = is_tr
        item["transcript_source"] = source
        item["ai_context"] = transcripts.ai_context(item.get("kind"), item.get("extraction_status"), bool(item.get("vectorize")), is_tr, enabled,
                                                    item.get("original_filename") or item.get("filename"))
    return items


def _auto_mark_transcript(db: Session, image: "NoteImageModel") -> None:
    """Auto-detect transcripts for a file attachment (no-op for images / when the feature is off)."""
    from app.features import is_enabled
    from app.services import transcripts

    if (image.kind or "image") == "file" and is_enabled(db, "transcript_context"):
        transcripts.auto_mark(db, image.id, image.original_filename or image.filename, image.extracted_text)


def _regenerate_note_embedding(note_id: int, db: Session) -> None:
    """Queue a note's Milvus embeddings for rebuild (used after vectorized-file changes)."""
    from app.services.embedding_queue import schedule_note_embedding

    schedule_note_embedding(note_id, db)  # background worker; never raises


@router.post("/upload")
async def upload_image(
    request: Request,
    note_id: Optional[int] = Query(None),  # Optional note_id as query parameter
    db: Session = Depends(get_db),
):
    """
    Upload an image for a note.
    
    Args:
        note_id: ID of the note to attach the image to (optional, can be set later)
        request: FastAPI Request object containing the image data in body
    
    Returns:
        Image ID and URL path
    """
    # Read the request body as text, stopping at the size limit
    limit = file_safety.upload_max_bytes() * 4 // 3 + 64  # base64 text is ~4/3 of the bytes
    try:
        chunks = []
        received = 0
        async for chunk in request.stream():
            received += len(chunk)
            if received > limit:
                raise HTTPException(status_code=413, detail=_too_large_message())
            chunks.append(chunk)
        image_data = b"".join(chunks).decode('utf-8')
    except HTTPException:
        raise
    except Exception as e:
        logger.exception(f"Failed to read request body: {e}")
        raise HTTPException(status_code=400, detail="Failed to read image data from request")
    
    # Verify note exists if provided
    if note_id:
        note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
        if not note:
            raise HTTPException(status_code=404, detail="Note not found")
    
    # Parse base64 data URL
    # Format: data:image/png;base64,iVBORw0KGgo...
    match = re.match(r'data:image/([^;]+);base64,(.+)', image_data)
    if not match:
        raise HTTPException(status_code=400, detail="Invalid image data format. Expected data:image/type;base64,...")
    
    mime_type = match.group(1)
    base64_data = match.group(2)
    
    # Validate mime type
    valid_types = ['png', 'jpeg', 'jpg', 'gif', 'webp']
    if mime_type.lower() not in valid_types:
        raise HTTPException(status_code=400, detail=f"Unsupported image type: {mime_type}. Supported: {', '.join(valid_types)}")
    
    try:
        # Decode base64
        image_bytes = base64.b64decode(base64_data)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 image data")
    if len(image_bytes) > file_safety.upload_max_bytes():
        raise HTTPException(status_code=413, detail=_too_large_message())
    # The declared type is only a hint: the content must really be a PNG/JPEG/GIF/WebP image.
    detected_mime = file_safety.detect_raster_mime(image_bytes)
    if not detected_mime:
        raise HTTPException(status_code=400, detail="The data is not a valid PNG, JPEG, GIF or WebP image")
    mime_type = detected_mime.split("/")[1]  # png, jpeg, gif, webp

    try:
        # Generate unique filename and UUID for image ID
        image_uuid = str(uuid.uuid4())
        filename = f"{uuid.uuid4().hex}.{mime_type.lower()}"
        
        # Create image record (note_id can be None if note doesn't exist yet)
        from datetime import datetime, timezone
        db_image = NoteImageModel(
            id=image_uuid,  # Use UUID as primary key (String)
            note_id=note_id if note_id else None,
            filename=filename,
            mime_type=f"image/{mime_type.lower()}",
            data=image_bytes,
            created_at=datetime.now(timezone.utc),  # Explicitly set created_at
        )
        db.add(db_image)
        try:
            db.commit()
            db.refresh(db_image)
        except Exception as db_error:
            db.rollback()
            # If error is about table structure, log it specifically
            error_str = str(db_error).lower()
            if 'no such table' in error_str or 'no column' in error_str or 'integer' in error_str:
                logger.error(f"Database schema issue with note_images table: {db_error}")
                logger.error("The note_images table may need to be recreated. Please restart the server to create the table with UUID column.")
                raise HTTPException(
                    status_code=500, 
                    detail="Database schema issue. The note_images table may need to be recreated. Please restart the server."
                )
            raise
        
        return {
            "id": db_image.id,
            "filename": db_image.filename,
            "url": f"/api/images/{db_image.id}",
            "mime_type": db_image.mime_type,
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.exception(f"Failed to upload image: {e}")
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to upload image: {str(e)}")


@router.post("/upload-file")
async def upload_file(
    file: UploadFile = File(...),
    note_id: Optional[int] = Form(None),
    vectorize: bool = Form(False),
    db: Session = Depends(get_db),
):
    """
    Upload an arbitrary attachment (image or document) via multipart/form-data.

    Unlike the base64 /upload endpoint (used for editor paste of images), this
    accepts real files: pdf/pptx/docx/xlsx/txt/csv/md/json and images.

    Args:
        file: The uploaded file.
        note_id: Optional note to attach to (can be linked later).
        vectorize: When True, extract text now and include it in the note's embeddings.

    Returns:
        Row metadata (not the BLOB).
    """
    from datetime import datetime, timezone

    # Verify note exists if provided.
    if note_id:
        note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
        if not note:
            raise HTTPException(status_code=404, detail="Note not found")

    # Determine extension from filename, fall back to mime sub-type.
    original_filename = file.filename or "upload"
    ext = original_filename.rsplit(".", 1)[-1].lower().strip() if "." in original_filename else ""
    client_mime = (file.content_type or "").lower()

    # Server-side allowlist check (extension OR canonical mime must be allowed).
    allowed_mimes = set(_ALLOWED_UPLOAD_TYPES.values())
    if ext not in _ALLOWED_UPLOAD_TYPES and client_mime not in allowed_mimes:
        raise HTTPException(
            status_code=415,
            detail=(
                f"Unsupported file type: {original_filename} ({client_mime or 'unknown'}). "
                f"Allowed: {', '.join(sorted(_ALLOWED_UPLOAD_TYPES.keys()))}"
            ),
        )

    # Canonical MIME: prefer allowlist mapping by extension, else client mime.
    mime_type = _ALLOWED_UPLOAD_TYPES.get(ext, client_mime or "application/octet-stream")

    max_bytes = file_safety.upload_max_bytes()
    try:
        parts = []
        total = 0
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise HTTPException(status_code=413, detail=_too_large_message())
            parts.append(chunk)
        data = b"".join(parts)
    except HTTPException:
        raise
    except Exception as e:
        logger.exception(f"Failed to read uploaded file: {e}")
        raise HTTPException(status_code=400, detail="Failed to read uploaded file")

    # Images: trust the content, not the name or the client MIME type (an HTML page named .png is refused).
    if mime_type.startswith("image/"):
        detected_mime = file_safety.detect_raster_mime(data)
        if not detected_mime:
            raise HTTPException(status_code=415, detail=f"{original_filename} is not a valid PNG, JPEG, GIF or WebP image")
        mime_type = detected_mime

    is_image = mime_type.startswith("image/")
    kind = "image" if is_image else "file"

    image_uuid = str(uuid.uuid4())
    # Keep the existing generated-filename scheme: <hex>.<ext>
    gen_ext = ext if ext else (mime_type.split("/")[-1] if "/" in mime_type else "bin")
    filename = f"{uuid.uuid4().hex}.{gen_ext}"

    extracted_text = None
    extraction_status = None
    from app.features import is_enabled
    from app.services.transcripts import looks_like_transcript

    # Transcripts are read for the AI summary even when not vectorized, so extract now.
    is_named_transcript = (
        kind == "file" and is_enabled(db, "transcript_context") and looks_like_transcript(original_filename)
    )
    if vectorize or is_named_transcript:
        from app.services.file_extraction import extract_text

        extracted_text, extraction_status = extract_text(data, mime_type, original_filename)

    db_image = NoteImageModel(
        id=image_uuid,
        note_id=note_id if note_id else None,
        filename=filename,
        original_filename=original_filename,
        mime_type=mime_type,
        data=data,
        size_bytes=len(data),
        kind=kind,
        vectorize=bool(vectorize),
        extracted_text=extracted_text,
        extraction_status=extraction_status,
        created_at=datetime.now(timezone.utc),
    )
    db.add(db_image)
    try:
        db.commit()
        db.refresh(db_image)
    except Exception as db_error:
        db.rollback()
        logger.exception(f"Failed to store uploaded file: {db_error}")
        raise HTTPException(status_code=500, detail=f"Failed to store uploaded file: {db_error}")

    _auto_mark_transcript(db, db_image)

    # If vectorized and attached to a note, refresh embeddings so Milvus picks up the text.
    if vectorize and note_id and extracted_text:
        _regenerate_note_embedding(note_id, db)

    return _with_ai_fields(db, [_file_metadata(db_image)])[0]


@router.get("/{image_id}/download")
def download_image(
    image_id: str,
    db: Session = Depends(get_db),
):
    """
    Download an attachment as a file (Content-Disposition: attachment).

    Use GET /images/{id} for inline image previews instead.
    """
    db_image = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
    if not db_image:
        raise HTTPException(status_code=404, detail="Image not found")

    download_name = db_image.original_filename or db_image.filename
    return Response(
        content=db_image.data,
        media_type=file_safety.attachment_mime(db_image.mime_type),
        headers=file_safety.download_headers(download_name),
    )


@router.get("/{image_id}/text")
def get_image_text(
    image_id: str,
    db: Session = Depends(get_db),
):
    """
    Return an attachment's readable plain text for previewing (read a docx,
    transcript, txt, pdf, …). Extracts on demand for any supported type and
    caches the result; images are not text-extractable.
    """
    db_image = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
    if not db_image:
        raise HTTPException(status_code=404, detail="Image not found")

    name = db_image.original_filename or db_image.filename or "attachment"
    kind = getattr(db_image, "kind", "image") or "image"
    text = db_image.extracted_text
    status = db_image.extraction_status

    if text is None and kind != "image":
        from app.services.file_extraction import extract_text
        text, status = extract_text(
            db_image.data,
            db_image.mime_type or "",
            name,
        )
        # Cache the extraction (does NOT affect embeddings — only vectorize=True
        # files are merged into the note's vectors).
        if text is not None:
            db_image.extracted_text = text
            db_image.extraction_status = status
            db.commit()
            _auto_mark_transcript(db, db_image)

    return {
        "id": db_image.id,
        "filename": name,
        "mime_type": db_image.mime_type,
        "kind": kind,
        "extraction_status": status,
        "text": text or "",
    }


@router.put("/{image_id}/vectorize")
def set_vectorize(
    image_id: str,
    body: VectorizeToggle,
    db: Session = Depends(get_db),
):
    """
    Toggle the vectorize flag for an attachment.

    When turning ON and no extracted_text is cached yet, extract it now.
    Then regenerate the owning note's embeddings so Milvus reflects the change.
    """
    db_image = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
    if not db_image:
        raise HTTPException(status_code=404, detail="Image not found")

    db_image.vectorize = bool(body.vectorize)

    if body.vectorize and db_image.extracted_text is None:
        from app.services.file_extraction import extract_text

        text, status = extract_text(
            db_image.data,
            db_image.mime_type or "",
            db_image.original_filename or db_image.filename or "",
        )
        db_image.extracted_text = text
        db_image.extraction_status = status

    db.commit()
    db.refresh(db_image)
    _auto_mark_transcript(db, db_image)

    # Regenerate embeddings whenever the flag changed for a note-attached file,
    # so toggling OFF removes the text and ON adds it.
    if db_image.note_id:
        _regenerate_note_embedding(db_image.note_id, db)

    return _with_ai_fields(db, [_file_metadata(db_image)])[0]


class TranscriptMark(BaseModel):
    """Body for PUT /images/{id}/transcript. ``null`` = back to automatic detection."""

    transcript: Optional[bool] = None


@router.put("/{image_id}/transcript")
def set_transcript(
    image_id: str,
    body: TranscriptMark,
    db: Session = Depends(get_db),
):
    """
    Mark an attachment as a transcript (or not), or reset it to auto-detection.

    Marking as a transcript extracts the file's text if that has not happened yet, so
    the AI summary can use it without the file being vectorized (the search index is
    unaffected: only Vectorize adds text to embeddings).
    """
    from app.features import is_enabled
    from app.services import transcripts

    if not is_enabled(db, "transcript_context"):
        raise HTTPException(status_code=403, detail="Transcript attachments are disabled in Settings → Admin")
    db_image = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
    if not db_image:
        raise HTTPException(status_code=404, detail="Image not found")
    if (db_image.kind or "image") != "file":
        raise HTTPException(status_code=400, detail="Only file attachments can be transcripts")

    if body.transcript is True and db_image.extracted_text is None:
        from app.services.file_extraction import extract_text

        text, status = extract_text(db_image.data, db_image.mime_type or "", db_image.original_filename or db_image.filename or "")
        db_image.extracted_text = text
        db_image.extraction_status = status
        db.commit()

    transcripts.set_mark(db, db_image.id, body.transcript, "user")
    if body.transcript is None:
        _auto_mark_transcript(db, db_image)  # restore detection if the file still looks like one
    db.refresh(db_image)
    return _with_ai_fields(db, [_file_metadata(db_image)])[0]


@router.get("/{image_id}")
def get_image(
    image_id: str,  # UUID as string
    db: Session = Depends(get_db),
):
    """
    Retrieve an attachment by ID (preview endpoint).

    Verified raster images, PDFs and plain text are shown inline; everything else
    (html, svg, xml, js, unknown types) is sent as an attachment. See services/file_safety.py.

    Args:
        image_id: ID of the image

    Returns:
        File data with nosniff (and, where it applies, a sandbox CSP)
    """
    db_image = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
    if not db_image:
        raise HTTPException(status_code=404, detail="Image not found")
    
    media_type, headers = file_safety.inline_decision(
        db_image.data, db_image.mime_type, db_image.original_filename or db_image.filename
    )
    headers["Cache-Control"] = "public, max-age=31536000"  # Cache for 1 year
    return Response(content=db_image.data, media_type=media_type, headers=headers)


@router.delete("/{image_id}")
def delete_image(
    image_id: str,  # UUID as string
    db: Session = Depends(get_db),
):
    """
    Delete an image.
    
    Args:
        image_id: ID of the image to delete
    """
    db_image = db.query(NoteImageModel).filter(NoteImageModel.id == image_id).first()
    if not db_image:
        raise HTTPException(status_code=404, detail="Image not found")

    # Remember whether this attachment fed the note's embeddings so we can
    # rebuild them (drop its text) after deletion.
    note_id = db_image.note_id
    was_vectorized = bool(getattr(db_image, "vectorize", False))

    db.delete(db_image)
    db.commit()

    if was_vectorized and note_id:
        _regenerate_note_embedding(note_id, db)

    return {"message": "Image deleted successfully"}


@router.put("/link-to-note")
def link_images_to_note(
    note_id: int = Query(...),
    image_ids: list[str] = Query(...),  # UUIDs as strings
    db: Session = Depends(get_db),
):
    """
    Link images to a note (useful when images were uploaded before note was created).
    
    Args:
        note_id: ID of the note
        image_ids: List of image IDs to link
    
    Returns:
        Success message
    """
    note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Update images to link them to the note
    images = db.query(NoteImageModel).filter(NoteImageModel.id.in_(image_ids)).all()
    for img in images:
        img.note_id = note_id
    
    db.commit()
    
    return {"message": f"Linked {len(images)} images to note {note_id}"}


@router.get("/note/{note_id}")
def get_note_images(
    note_id: int,
    db: Session = Depends(get_db),
):
    """
    Get all images for a note.
    
    Args:
        note_id: ID of the note
    
    Returns:
        List of image metadata
    """
    note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Do NOT load the BLOB for listings; select only metadata columns.
    images = (
        db.query(
            NoteImageModel.id,
            NoteImageModel.note_id,
            NoteImageModel.filename,
            NoteImageModel.original_filename,
            NoteImageModel.mime_type,
            NoteImageModel.kind,
            NoteImageModel.size_bytes,
            NoteImageModel.vectorize,
            NoteImageModel.extraction_status,
            NoteImageModel.created_at,
        )
        .filter(NoteImageModel.note_id == note_id, not_(only_in_history()))
        .all()
    )

    return _with_ai_fields(db, [
        {
            "id": img.id,
            "note_id": img.note_id,
            "filename": img.filename,
            "original_filename": img.original_filename,
            "url": f"/api/images/{img.id}",
            "mime_type": img.mime_type,
            "kind": img.kind,
            "size_bytes": img.size_bytes,
            "vectorize": bool(img.vectorize),
            "extraction_status": img.extraction_status,
            "created_at": img.created_at.isoformat() if img.created_at else None,
        }
        for img in images
    ])


@router.get("")
def get_all_images(
    account_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    """
    Get images with metadata including note and account information.

    Args:
        account_id: Only images attached to notes of this account (omit for all images).

    Returns:
        List of images (no binary data) with ``original_filename``, ``kind``, ``size_bytes``,
        ``vectorize``, ``extraction_status``, ``created_at``, the note and account, and
        ``is_transcript`` / ``transcript_source`` / ``ai_context`` (see ``_with_ai_fields``).
    """
    from app.models.account import Account as AccountModel

    # Do NOT load the BLOB for listings; select only metadata columns and use size_bytes.
    query = db.query(
        NoteImageModel.id,
        NoteImageModel.note_id,
        NoteImageModel.filename,
        NoteImageModel.original_filename,
        NoteImageModel.mime_type,
        NoteImageModel.kind,
        NoteImageModel.size_bytes,
        NoteImageModel.vectorize,
        NoteImageModel.extraction_status,
        NoteImageModel.created_at,
    ).filter(not_(only_in_history()))
    if account_id is not None:
        query = query.join(NoteModel, NoteModel.id == NoteImageModel.note_id).filter(NoteModel.account_id == account_id)
    images = query.all()

    # Resolve note titles and account names in two queries instead of two per image.
    note_ids = {img.note_id for img in images if img.note_id}
    notes = {
        n.id: n
        for n in db.query(NoteModel.id, NoteModel.title, NoteModel.account_id).filter(NoteModel.id.in_(note_ids)).all()
    } if note_ids else {}
    account_ids = {n.account_id for n in notes.values()}
    accounts = {
        a.id: a.name
        for a in db.query(AccountModel.id, AccountModel.name).filter(AccountModel.id.in_(account_ids)).all()
    } if account_ids else {}

    result = []
    for img in images:
        note = notes.get(img.note_id) if img.note_id else None
        result.append({
            "id": img.id,
            "filename": img.filename,
            "original_filename": img.original_filename,
            "url": f"/api/images/{img.id}",
            "mime_type": img.mime_type,
            "kind": img.kind,
            "size_bytes": img.size_bytes or 0,
            "vectorize": bool(img.vectorize),
            "extraction_status": img.extraction_status,
            "created_at": img.created_at.isoformat() if img.created_at else None,
            "note_id": img.note_id,
            "note_title": note.title if note else None,
            "account_id": note.account_id if note else None,
            "account_name": accounts.get(note.account_id) if note else None,
        })

    # Transcript flag and whether the file feeds the AI summary, as on the note's attachment list
    return _with_ai_fields(db, result)
