"""
Roles API Endpoints
===================

REST API endpoints for managing person roles.

A Person has exactly ONE role. Roles describe the function a person performs on
the accounts they are assigned to (e.g., "CrossSalesManager", "Architect").

Endpoints:
    GET    /api/roles              - List all roles
    POST   /api/roles              - Create a new role (400 on duplicate name)
    GET    /api/roles/{id}         - Get role by ID
    PUT    /api/roles/{id}         - Update role
    DELETE /api/roles/{id}         - Delete role (409 if any person holds it)
    GET    /api/roles/{id}/persons - Get persons holding this role

Related Files:
    - app/models/role.py: Role model
    - app/schemas/role.py: Pydantic schemas
    - app/models/person.py: Person model with role_id FK + role relationship
"""
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.role import Role as RoleModel
from app.models.person import Person as PersonModel
from app.schemas.role import Role, RoleCreate, RoleUpdate
from app.schemas.person import Person

router = APIRouter(prefix="/roles", tags=["roles"])


@router.get("", response_model=List[Role])
def list_roles(db: Session = Depends(get_db)):
    """List all roles."""
    return db.query(RoleModel).order_by(RoleModel.name).all()


@router.post("", response_model=Role, status_code=201)
def create_role(role: RoleCreate, db: Session = Depends(get_db)):
    """Create a new role."""
    existing = db.query(RoleModel).filter(RoleModel.name == role.name).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Role with name '{role.name}' already exists")

    db_role = RoleModel(
        name=role.name,
        description=role.description,
        color=role.color,
        icon_name=role.icon_name,
    )
    db.add(db_role)
    db.commit()
    db.refresh(db_role)
    return db_role


@router.get("/{role_id}", response_model=Role)
def get_role(role_id: int, db: Session = Depends(get_db)):
    """Get role by ID."""
    role = db.query(RoleModel).filter(RoleModel.id == role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")
    return role


@router.put("/{role_id}", response_model=Role)
def update_role(role_id: int, role_update: RoleUpdate, db: Session = Depends(get_db)):
    """Update a role."""
    role = db.query(RoleModel).filter(RoleModel.id == role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")

    # Check if name is being changed and if new name already exists
    if role_update.name and role_update.name != role.name:
        existing = db.query(RoleModel).filter(
            RoleModel.name == role_update.name,
            RoleModel.id != role_id,
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"Role with name '{role_update.name}' already exists")

    if role_update.name is not None:
        role.name = role_update.name
    if role_update.description is not None:
        role.description = role_update.description
    if role_update.color is not None:
        role.color = role_update.color
    if role_update.icon_name is not None:
        role.icon_name = role_update.icon_name

    db.commit()
    db.refresh(role)
    return role


@router.delete("/{role_id}", status_code=204)
def delete_role(role_id: int, db: Session = Depends(get_db)):
    """Delete a role. Blocked with HTTP 409 if any person currently holds it."""
    role = db.query(RoleModel).filter(RoleModel.id == role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")

    person_count = db.query(PersonModel).filter(PersonModel.role_id == role_id).count()
    if person_count > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot delete role '{role.name}': {person_count} person(s) still hold this role",
        )

    db.delete(role)
    db.commit()
    return None


@router.get("/{role_id}/persons", response_model=List[Person])
def get_role_persons(role_id: int, db: Session = Depends(get_db)):
    """Get all persons holding this role."""
    role = db.query(RoleModel).filter(RoleModel.id == role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")

    return (
        db.query(PersonModel)
        .filter(PersonModel.role_id == role_id)
        .order_by(PersonModel.name)
        .all()
    )
