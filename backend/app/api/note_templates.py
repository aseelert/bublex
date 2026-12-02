"""
Note Templates API Endpoints
=============================

REST API endpoints for managing reusable note templates.

Endpoints:
    GET  /note-templates              - List all templates
    GET  /note-templates/{id}         - Get single template
    POST /note-templates              - Create custom template
    PUT  /note-templates/{id}         - Update template
    DELETE /note-templates/{id}       - Delete template (not system templates)
    POST /note-templates/initialize   - Initialize system templates

Related Files:
    - app/models/note_template.py: NoteTemplate model and SYSTEM_TEMPLATES
    - frontend/src/components/notes/NoteTemplateSelector.tsx: UI component
"""
import logging
from typing import List
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel

from app.database import get_db
from app.models.note_template import NoteTemplate as NoteTemplateModel, SYSTEM_TEMPLATES

router = APIRouter()
logger = logging.getLogger(__name__)


class NoteTemplateBase(BaseModel):
    """Base note template schema."""
    name: str
    description: str | None = None
    content_template: str
    meeting_type: str = "internal"
    default_tags: List[str] = []


class NoteTemplateCreate(NoteTemplateBase):
    """Schema for creating a note template."""
    pass


class NoteTemplateUpdate(BaseModel):
    """Schema for updating a note template."""
    name: str | None = None
    description: str | None = None
    content_template: str | None = None
    meeting_type: str | None = None
    default_tags: List[str] | None = None


class NoteTemplateResponse(NoteTemplateBase):
    """Schema for note template response."""
    id: int
    is_system: bool
    created_at: str
    updated_at: str

    class Config:
        from_attributes = True


class ApplyTemplateRequest(BaseModel):
    """Schema for applying a template to create note content."""
    template_id: int
    account_name: str | None = None
    attendees: str | None = None
    previous_notes: str | None = None


class ApplyTemplateResponse(BaseModel):
    """Schema for template application response."""
    content: str
    title: str
    meeting_type: str
    tags: List[str]


@router.get("/note-templates", response_model=List[NoteTemplateResponse])
def list_templates(db: Session = Depends(get_db)):
    """
    List all note templates (system and custom).
    
    Returns:
        List of note templates
    """
    templates = db.query(NoteTemplateModel).order_by(
        NoteTemplateModel.is_system.desc(),
        NoteTemplateModel.name
    ).all()
    
    return [
        NoteTemplateResponse(
            id=t.id,
            name=t.name,
            description=t.description,
            content_template=t.content_template,
            meeting_type=t.meeting_type,
            default_tags=t.default_tags or [],
            is_system=t.is_system,
            created_at=t.created_at.isoformat(),
            updated_at=t.updated_at.isoformat()
        )
        for t in templates
    ]


@router.get("/note-templates/{template_id}", response_model=NoteTemplateResponse)
def get_template(template_id: int, db: Session = Depends(get_db)):
    """
    Get a single note template by ID.
    
    Args:
        template_id: Template ID
        db: Database session
    
    Returns:
        Note template
    """
    template = db.query(NoteTemplateModel).filter(
        NoteTemplateModel.id == template_id
    ).first()
    
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")
    
    return NoteTemplateResponse(
        id=template.id,
        name=template.name,
        description=template.description,
        content_template=template.content_template,
        meeting_type=template.meeting_type,
        default_tags=template.default_tags or [],
        is_system=template.is_system,
        created_at=template.created_at.isoformat(),
        updated_at=template.updated_at.isoformat()
    )


@router.post("/note-templates", response_model=NoteTemplateResponse)
def create_template(
    template: NoteTemplateCreate,
    db: Session = Depends(get_db)
):
    """
    Create a custom note template.
    
    Args:
        template: Template data
        db: Database session
    
    Returns:
        Created template
    """
    # Check if template with same name exists
    existing = db.query(NoteTemplateModel).filter(
        NoteTemplateModel.name == template.name
    ).first()
    
    if existing:
        raise HTTPException(
            status_code=400,
            detail=f"Template with name '{template.name}' already exists"
        )
    
    new_template = NoteTemplateModel(
        name=template.name,
        description=template.description,
        content_template=template.content_template,
        meeting_type=template.meeting_type,
        default_tags=template.default_tags,
        is_system=False
    )
    
    db.add(new_template)
    db.commit()
    db.refresh(new_template)
    
    logger.info(f"Created custom template: {template.name}")
    
    return NoteTemplateResponse(
        id=new_template.id,
        name=new_template.name,
        description=new_template.description,
        content_template=new_template.content_template,
        meeting_type=new_template.meeting_type,
        default_tags=new_template.default_tags or [],
        is_system=new_template.is_system,
        created_at=new_template.created_at.isoformat(),
        updated_at=new_template.updated_at.isoformat()
    )


@router.put("/note-templates/{template_id}", response_model=NoteTemplateResponse)
def update_template(
    template_id: int,
    template_update: NoteTemplateUpdate,
    db: Session = Depends(get_db)
):
    """
    Update a note template (cannot update system templates).
    
    Args:
        template_id: Template ID
        template_update: Updated template data
        db: Database session
    
    Returns:
        Updated template
    """
    template = db.query(NoteTemplateModel).filter(
        NoteTemplateModel.id == template_id
    ).first()
    
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")
    
    if template.is_system:
        raise HTTPException(
            status_code=403,
            detail="Cannot update system templates"
        )
    
    # Update fields
    if template_update.name is not None:
        # Check for name conflicts
        existing = db.query(NoteTemplateModel).filter(
            NoteTemplateModel.name == template_update.name,
            NoteTemplateModel.id != template_id
        ).first()
        if existing:
            raise HTTPException(
                status_code=400,
                detail=f"Template with name '{template_update.name}' already exists"
            )
        template.name = template_update.name
    
    if template_update.description is not None:
        template.description = template_update.description
    
    if template_update.content_template is not None:
        template.content_template = template_update.content_template
    
    if template_update.meeting_type is not None:
        template.meeting_type = template_update.meeting_type
    
    if template_update.default_tags is not None:
        template.default_tags = template_update.default_tags
    
    db.commit()
    db.refresh(template)
    
    logger.info(f"Updated template: {template.name}")
    
    return NoteTemplateResponse(
        id=template.id,
        name=template.name,
        description=template.description,
        content_template=template.content_template,
        meeting_type=template.meeting_type,
        default_tags=template.default_tags or [],
        is_system=template.is_system,
        created_at=template.created_at.isoformat(),
        updated_at=template.updated_at.isoformat()
    )


@router.delete("/note-templates/{template_id}")
def delete_template(template_id: int, db: Session = Depends(get_db)):
    """
    Delete a note template (cannot delete system templates).
    
    Args:
        template_id: Template ID
        db: Database session
    
    Returns:
        Success message
    """
    template = db.query(NoteTemplateModel).filter(
        NoteTemplateModel.id == template_id
    ).first()
    
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")
    
    if template.is_system:
        raise HTTPException(
            status_code=403,
            detail="Cannot delete system templates"
        )
    
    db.delete(template)
    db.commit()
    
    logger.info(f"Deleted template: {template.name}")
    
    return {"message": "Template deleted successfully"}


@router.post("/note-templates/initialize")
def initialize_system_templates(db: Session = Depends(get_db)):
    """
    Initialize system templates (idempotent - won't create duplicates).
    
    Args:
        db: Database session
    
    Returns:
        Number of templates created
    """
    created_count = 0
    
    for template_data in SYSTEM_TEMPLATES:
        # Check if template already exists
        existing = db.query(NoteTemplateModel).filter(
            NoteTemplateModel.name == template_data["name"],
            NoteTemplateModel.is_system == True
        ).first()
        
        if not existing:
            template = NoteTemplateModel(
                name=template_data["name"],
                description=template_data["description"],
                content_template=template_data["content_template"],
                meeting_type=template_data["meeting_type"],
                default_tags=template_data["default_tags"],
                is_system=True
            )
            db.add(template)
            created_count += 1
    
    db.commit()
    
    logger.info(f"Initialized {created_count} system templates")
    
    return {
        "message": f"Initialized {created_count} system templates",
        "created_count": created_count
    }


@router.post("/note-templates/apply", response_model=ApplyTemplateResponse)
def apply_template(
    request: ApplyTemplateRequest,
    db: Session = Depends(get_db)
):
    """
    Apply a template with placeholder substitution.
    
    Args:
        request: Template application request
        db: Database session
    
    Returns:
        Processed template content with substitutions
    """
    template = db.query(NoteTemplateModel).filter(
        NoteTemplateModel.id == request.template_id
    ).first()
    
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")
    
    # Perform placeholder substitutions
    content = template.content_template
    
    # Replace placeholders
    if request.account_name:
        content = content.replace("{{account_name}}", request.account_name)
    
    content = content.replace("{{date}}", datetime.now().strftime("%Y-%m-%d"))
    
    if request.attendees:
        content = content.replace("{{attendees}}", request.attendees)
    else:
        content = content.replace("{{attendees}}", "")
    
    if request.previous_notes:
        content = content.replace("{{previous_notes}}", request.previous_notes)
    else:
        content = content.replace("{{previous_notes}}", "")
    
    # Generate title
    title = f"{template.name}"
    if request.account_name:
        title += f" - {request.account_name}"
    
    return ApplyTemplateResponse(
        content=content,
        title=title,
        meeting_type=template.meeting_type,
        tags=template.default_tags or []
    )