"""
Note Image Model
================

SQLAlchemy ORM model for storing images as BLOBs in SQLite.

Purpose:
    Stores images that are pasted or uploaded into notes. Images are stored
    directly in the database as binary BLOBs, not on the filesystem.

Fields:
    - id: UUID string (primary key, auto-generated)
    - note_id: Foreign key to notes (nullable - images can exist before note is saved)
    - filename: Generated filename (UUID.extension)
    - mime_type: Image MIME type (e.g., "image/png", "image/jpeg")
    - data: Binary image data (BLOB)
    - created_at: Timestamp

Relationships:
    - note → Note (many-to-one, cascade delete)

Related Files:
    - app/api/images.py: Upload, retrieve, delete images
    - app/services/image_refs.py: deletes, keeps or moves images when a note changes or is deleted
    - frontend/src/components/NoteEditor.tsx: Paste image handling

Image Flow:
    1. User pastes image in NoteEditor → converts to base64
    2. Frontend calls POST /api/images/upload with base64 data
    3. Backend decodes base64, stores in note_images table
    4. Returns image ID and URL (/api/images/{uuid})
    5. Frontend inserts markdown: ![alt](/api/images/{uuid})
    6. When note is saved, images are linked via note_id
    7. When note is updated, images that no note and no saved version shows any more are deleted

Supported Formats:
    - PNG, JPEG, GIF, WebP

URL Format:
    Images are served at /api/images/{uuid}
    Referenced in note content as markdown: ![description](/api/images/{uuid})
"""
import uuid
from sqlalchemy import Column, Integer, String, Text, Boolean, LargeBinary, DateTime, ForeignKey, func
from sqlalchemy import event
from sqlalchemy.dialects.sqlite import BLOB
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import relationship

from app.database import Base


class NoteImage(Base):
    """Note image model for storing images as BLOBs."""

    __tablename__ = "note_images"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)  # UUID as string
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=True, index=True)  # Can be None initially
    filename = Column(String, nullable=False)  # Original filename or generated UUID
    mime_type = Column(String, nullable=False)  # e.g., "image/png", "image/jpeg"
    # The BLOB column is "data" in the table. It is empty (b"") when the attachment is stored in the attachment
    # folder (storage_path set). Always use ``.data`` (the hybrid below) to read bytes: it reads from either place.
    data_blob = Column("data", LargeBinary, nullable=False)
    storage_path = Column(String, nullable=True)  # relative path inside the attachment folder; NULL = in the database
    created_at = Column(DateTime(timezone=True), server_default=func.now(), default=func.now(), nullable=False)

    # Generalized-attachment columns (nullable; existing image rows keep working)
    kind = Column(String, nullable=True, default="image")  # 'image' | 'file'
    size_bytes = Column(Integer, nullable=True)  # size of stored data in bytes
    vectorize = Column(Boolean, nullable=True, default=False)  # per-file vectorization toggle (default OFF)
    extracted_text = Column(Text, nullable=True)  # cached text extraction
    extraction_status = Column(String, nullable=True)  # null|pending|done|unsupported|error
    original_filename = Column(String, nullable=True)  # real upload filename (filename is a generated id)

    # Relationships
    note = relationship("Note", back_populates="images")

    @hybrid_property
    def data(self) -> bytes:
        from app.services import attachment_store

        return attachment_store.read_bytes(self)

    @data.setter
    def data(self, value: bytes) -> None:
        from app.services import attachment_store

        if self.storage_path:
            attachment_store.write_bytes(self, value)
        else:
            self.data_blob = value

    @data.expression
    def data(cls):  # noqa: N805 - SQL side: the BLOB column (empty for attachments stored in a folder)
        return cls.data_blob

    def __repr__(self):
        return f"<NoteImage(id={self.id}, note_id={self.note_id}, filename='{self.filename}')>"


@event.listens_for(NoteImage, "before_insert")
def _place_new_attachment(mapper, connection, target):
    from app.services import attachment_store

    attachment_store.place_new_attachment(connection, target)


@event.listens_for(NoteImage, "after_delete")
def _schedule_file_removal(mapper, connection, target):
    from app.services import attachment_store

    attachment_store.schedule_file_removal(connection, target)
