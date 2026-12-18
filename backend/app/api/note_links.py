"""
Note Links API Endpoints
========================

REST API endpoints for managing bi-directional note relationships.

Endpoints:
    GET  /notes/{note_id}/links          - Get all links for a note
    POST /notes/{note_id}/links          - Create a link between notes
    DELETE /note-links/{link_id}         - Delete a note link
    POST /notes/{note_id}/stack          - Body {"under_note_id": N}: stack this note under note N (same account;
                                           moves it when it was stacked elsewhere; 400 when it would loop)
    DELETE /notes/{note_id}/stack        - Take this note out of its stack
    GET  /notes/{note_id}/related        - Suggested related notes (similar meaning, not yet linked; titles only;
                                           by tags and words with ``mode: "words"`` while search by meaning is off, #114)
    GET  /notes/{note_id}/graph          - Get graph data for visualization
    GET  /notes/{note_id}/lineage        - Lineage graph + linked activities in one call

GET /notes/{note_id}/lineage
    Query: ``depth`` (levels of links to follow, 0-6, default 3), ``include_archived``
    (include archived activities, default false). Returns ``root_note_id``, ``depth``,
    ``truncated`` (true when more than 150 notes were connected and the walk stopped),
    ``nodes`` (title, account, note type, created_at, is_sensitive, is_archived: never
    content), ``edges`` (source -> target as stored, plus ``link_type``) and ``activities``
    linked to any node (status, due_date, completed_at, owners, note_ids). It uses one query
    per level, not one per note. The same data is available to MCP clients as
    ``bublex_get_note_lineage``.

Related Files:
    - app/services/note_lineage.py: builds the lineage data
    - frontend/src/utils/lineage.ts: layout and timeline maths
    - app/models/note_link.py: NoteLink model
    - app/models/note.py: Note model
    - frontend/src/components/notes/NoteGraphView.tsx: Graph visualization
"""
import logging
from typing import List, Dict, Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models.note import Note as NoteModel
from app.models.note_link import NoteLink as NoteLinkModel, NoteLinkType
from app.services.note_lineage import build_note_lineage, DEFAULT_DEPTH
from pydantic import BaseModel

router = APIRouter()
logger = logging.getLogger(__name__)


class NoteLinkCreate(BaseModel):
    """Schema for creating a note link."""
    target_note_id: int
    link_type: str = "related"


class NoteLinkResponse(BaseModel):
    """Schema for note link response."""
    id: int
    source_note_id: int
    target_note_id: int
    link_type: str
    created_at: str
    source_note_title: str
    target_note_title: str

    class Config:
        from_attributes = True


class NoteGraphNode(BaseModel):
    """Schema for graph node."""
    id: int
    title: str
    account_id: int
    meeting_type: str
    created_at: str


class NoteGraphEdge(BaseModel):
    """Schema for graph edge."""
    source: int
    target: int
    link_type: str


class NoteGraphData(BaseModel):
    """Schema for graph visualization data."""
    nodes: List[NoteGraphNode]
    edges: List[NoteGraphEdge]


class LineageNode(BaseModel):
    """A note in the lineage graph (title and metadata only, never content)."""
    id: int
    title: str
    account_id: int
    account_name: Optional[str] = None
    meeting_type: str
    is_sensitive: bool = False
    is_archived: bool = False
    created_at: Optional[str] = None


class LineageEdge(BaseModel):
    """A stored note link: ``source`` -> ``target`` with its type."""
    id: int
    source: int
    target: int
    link_type: str


class LineageActivity(BaseModel):
    """An activity linked to at least one note of the graph."""
    id: int
    title: str
    status: str
    due_date: Optional[str] = None
    completed_at: Optional[str] = None
    is_archived: bool = False
    account_id: int
    note_ids: List[int]
    owners: List[str]


class NoteLineage(BaseModel):
    """Lineage graph of a note plus the activities linked to its notes."""
    root_note_id: int
    depth: int
    truncated: bool
    nodes: List[LineageNode]
    edges: List[LineageEdge]
    activities: List[LineageActivity]


@router.get("/notes/{note_id}/links", response_model=List[NoteLinkResponse])
def get_note_links(note_id: int, db: Session = Depends(get_db)):
    """
    Get all links for a note (both outgoing and incoming).
    
    Args:
        note_id: ID of the note
        db: Database session
    
    Returns:
        List of note links with source and target note titles
    """
    # Check if note exists
    note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Get outgoing links
    outgoing = db.query(NoteLinkModel).filter(
        NoteLinkModel.source_note_id == note_id
    ).options(
        joinedload(NoteLinkModel.source_note),
        joinedload(NoteLinkModel.target_note)
    ).all()
    
    # Get incoming links
    incoming = db.query(NoteLinkModel).filter(
        NoteLinkModel.target_note_id == note_id
    ).options(
        joinedload(NoteLinkModel.source_note),
        joinedload(NoteLinkModel.target_note)
    ).all()
    
    # Combine and format
    links = []
    for link in outgoing + incoming:
        links.append(NoteLinkResponse(
            id=link.id,
            source_note_id=link.source_note_id,
            target_note_id=link.target_note_id,
            link_type=link.link_type,
            created_at=link.created_at.isoformat(),
            source_note_title=link.source_note.title,
            target_note_title=link.target_note.title
        ))
    
    return links


@router.post("/notes/{note_id}/links", response_model=NoteLinkResponse)
def create_note_link(
    note_id: int,
    link_data: NoteLinkCreate,
    db: Session = Depends(get_db)
):
    """
    Create a link between two notes.
    
    Args:
        note_id: Source note ID
        link_data: Link creation data
        db: Database session
    
    Returns:
        Created note link
    """
    # Validate link type
    if link_data.link_type not in [lt.value for lt in NoteLinkType]:
        raise HTTPException(status_code=400, detail=f"Invalid link type: {link_data.link_type}")
    if link_data.link_type == NoteLinkType.STACKED.value:
        # stacks keep their rules (one place per note, no loops): the target goes under this note
        from app.services import note_stacks

        try:
            result = note_stacks.stack_note(db, link_data.target_note_id, note_id)
        except note_stacks.StackError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc))
        stacked = db.query(NoteLinkModel).filter(NoteLinkModel.id == result["link_id"]).first()
        return NoteLinkResponse(
            id=stacked.id, source_note_id=stacked.source_note_id, target_note_id=stacked.target_note_id,
            link_type=stacked.link_type, created_at=stacked.created_at.isoformat(),
            source_note_title=stacked.source_note.title, target_note_title=stacked.target_note.title,
        )
    
    # Check if both notes exist
    source_note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not source_note:
        raise HTTPException(status_code=404, detail="Source note not found")
    
    target_note = db.query(NoteModel).filter(NoteModel.id == link_data.target_note_id).first()
    if not target_note:
        raise HTTPException(status_code=404, detail="Target note not found")
    
    # Prevent self-linking
    if note_id == link_data.target_note_id:
        raise HTTPException(status_code=400, detail="Cannot link a note to itself")
    
    # Check if link already exists
    existing_link = db.query(NoteLinkModel).filter(
        NoteLinkModel.source_note_id == note_id,
        NoteLinkModel.target_note_id == link_data.target_note_id,
        NoteLinkModel.link_type == link_data.link_type
    ).first()
    
    if existing_link:
        raise HTTPException(status_code=400, detail="Link already exists")
    
    # Create link
    new_link = NoteLinkModel(
        source_note_id=note_id,
        target_note_id=link_data.target_note_id,
        link_type=link_data.link_type
    )
    
    db.add(new_link)
    db.commit()
    db.refresh(new_link)
    
    # Load relationships for response
    db.refresh(new_link, ['source_note', 'target_note'])
    
    logger.info(f"Created note link: {note_id} -> {link_data.target_note_id} ({link_data.link_type})")
    
    return NoteLinkResponse(
        id=new_link.id,
        source_note_id=new_link.source_note_id,
        target_note_id=new_link.target_note_id,
        link_type=new_link.link_type,
        created_at=new_link.created_at.isoformat(),
        source_note_title=new_link.source_note.title,
        target_note_title=new_link.target_note.title
    )


class StackRequest(BaseModel):
    under_note_id: int


@router.post("/notes/{note_id}/stack")
def stack_note(note_id: int, body: StackRequest, db: Session = Depends(get_db)):
    """Stack this note under another note of the same account (a ``stacked`` link). Content and versions stay as they are."""
    from app.services import note_stacks

    try:
        return note_stacks.stack_note(db, note_id, body.under_note_id)
    except note_stacks.StackError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc))


@router.delete("/notes/{note_id}/stack")
def unstack_note(note_id: int, db: Session = Depends(get_db)):
    """Take this note out of its stack. Notes stacked under it stay with it."""
    from app.services import note_stacks

    try:
        return note_stacks.unstack_note(db, note_id)
    except note_stacks.StackError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc))


@router.delete("/note-links/{link_id}")
def delete_note_link(link_id: int, db: Session = Depends(get_db)):
    """
    Delete a note link.
    
    Args:
        link_id: ID of the link to delete
        db: Database session
    
    Returns:
        Success message
    """
    link = db.query(NoteLinkModel).filter(NoteLinkModel.id == link_id).first()
    if not link:
        raise HTTPException(status_code=404, detail="Link not found")
    
    db.delete(link)
    db.commit()
    
    logger.info(f"Deleted note link: {link_id}")
    
    return {"message": "Link deleted successfully"}


@router.get("/notes/{note_id}/lineage", response_model=NoteLineage)
def get_note_lineage(
    note_id: int,
    depth: int = DEFAULT_DEPTH,
    include_archived: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get the lineage graph of a note and the activities linked to its notes.

    Args:
        note_id: Starting note ID
        depth: Levels of links to follow (0-6, default 3)
        include_archived: Include archived activities (default false)
        db: Database session

    Returns:
        Nodes, edges and linked activities (see the module docstring)
    """
    try:
        return build_note_lineage(db, note_id, depth=depth, include_archived_activities=include_archived)
    except LookupError:
        raise HTTPException(status_code=404, detail="Note not found")


class SharedFact(BaseModel):
    kind: str  # product | person | tag
    label: str


class RelatedSuggestion(BaseModel):
    note_id: int
    title: str
    account_id: int
    account_name: Optional[str] = None
    meeting_type: str
    score: float
    created_at: Optional[str] = None
    shared: List[SharedFact] = []  # what it has in common with the open note: products, people, tags (names only)


class RelatedNotes(BaseModel):
    note_id: int
    suggestions: List[RelatedSuggestion]
    # sensitive_note | index_unavailable | ai_off | vector_store_off | vector_store_unavailable | not_indexed | null
    reason: Optional[str] = None
    # meaning (vector store) | words (search by meaning off, #114: shared tags, words and account; score is not a similarity)
    mode: str = "meaning"


@router.get("/notes/{note_id}/related", response_model=RelatedNotes)
def get_related_notes(
    note_id: int,
    limit: int = 5,
    same_account_only: bool = False,
    db: Session = Depends(get_db)
):
    """
    Suggest notes similar in meaning to this note (uses the existing embeddings).

    Not suggested: the note itself, notes already linked to it, archived and sensitive notes,
    notes of personal accounts of another account. A sensitive note gets no suggestions
    (``reason: sensitive_note``). Titles and scores only, never content. ``shared`` lists what a
    suggestion has in common with the note: products, people and tags (names only). Accepting a suggestion
    is a normal ``POST /notes/{id}/links``.
    """
    from app.services.related_notes import find_related_notes
    try:
        return find_related_notes(db, note_id, limit=limit, same_account_only=same_account_only)
    except LookupError:
        raise HTTPException(status_code=404, detail="Note not found")


@router.get("/notes/{note_id}/graph", response_model=NoteGraphData)
def get_note_graph(
    note_id: int,
    depth: int = 2,
    db: Session = Depends(get_db)
):
    """
    Get graph data for visualizing note relationships.
    
    Args:
        note_id: Starting note ID
        depth: How many levels of relationships to include (default: 2)
        db: Database session
    
    Returns:
        Graph data with nodes and edges
    """
    # Check if note exists
    note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Collect nodes and edges
    nodes_dict: Dict[int, NoteGraphNode] = {}
    edges: List[NoteGraphEdge] = []
    visited_notes = set()
    
    def add_note_and_links(current_note_id: int, current_depth: int):
        """Recursively add notes and their links to the graph."""
        if current_depth > depth or current_note_id in visited_notes:
            return
        
        visited_notes.add(current_note_id)
        
        # Get note
        current_note = db.query(NoteModel).filter(NoteModel.id == current_note_id).first()
        if not current_note:
            return
        
        # Add node
        if current_note_id not in nodes_dict:
            nodes_dict[current_note_id] = NoteGraphNode(
                id=current_note.id,
                title=current_note.title,
                account_id=current_note.account_id,
                meeting_type=current_note.meeting_type,
                created_at=current_note.created_at.isoformat()
            )
        
        # Get outgoing links
        outgoing_links = db.query(NoteLinkModel).filter(
            NoteLinkModel.source_note_id == current_note_id,
            NoteLinkModel.link_type != NoteLinkType.STACKED.value,  # stacks group cards only, not part of the graph
        ).all()
        
        for link in outgoing_links:
            edges.append(NoteGraphEdge(
                source=link.source_note_id,
                target=link.target_note_id,
                link_type=link.link_type
            ))
            add_note_and_links(link.target_note_id, current_depth + 1)
        
        # Get incoming links
        incoming_links = db.query(NoteLinkModel).filter(
            NoteLinkModel.target_note_id == current_note_id,
            NoteLinkModel.link_type != NoteLinkType.STACKED.value,
        ).all()
        
        for link in incoming_links:
            # Only add edge if not already added (avoid duplicates)
            edge = NoteGraphEdge(
                source=link.source_note_id,
                target=link.target_note_id,
                link_type=link.link_type
            )
            if edge not in edges:
                edges.append(edge)
            add_note_and_links(link.source_note_id, current_depth + 1)
    
    # Build graph starting from the given note
    add_note_and_links(note_id, 0)
    
    return NoteGraphData(
        nodes=list(nodes_dict.values()),
        edges=edges
    )