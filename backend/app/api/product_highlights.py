"""
Product Highlights API Endpoints
=================================

REST API endpoints for managing own product names to highlight in the UI.

Purpose:
    Allows users to add, edit, and delete product names that should be
    highlighted with blue color and bold text in note content.

Endpoints:
    GET    /api/product-highlights     - Get all product highlights
    POST   /api/product-highlights     - Create a new product highlight
    PUT    /api/product-highlights/:id - Update a product highlight
    DELETE /api/product-highlights/:id - Delete a product highlight

Related Files:
    - app/models/product_highlight.py: ProductHighlight model
    - frontend/src/components/SettingsPage.tsx: UI for managing product names
    - frontend/src/components/NoteViewer.tsx: Applies highlighting to note content
"""
from typing import List
import logging
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func

from app.database import get_db
from app.models.product_highlight import ProductHighlight as ProductHighlightModel

logger = logging.getLogger(__name__)

router = APIRouter()


class ProductHighlightResponse(BaseModel):
    """Product highlight response schema."""
    id: int
    product_name: str
    is_competitor: bool = False

    model_config = ConfigDict(from_attributes=True)


class ProductHighlightCreate(BaseModel):
    """Product highlight creation schema."""
    product_name: str
    is_competitor: bool = False


class ProductHighlightUpdate(BaseModel):
    """Product highlight update schema."""
    product_name: str
    is_competitor: bool = False


@router.get("/product-highlights", response_model=List[ProductHighlightResponse])
def get_product_highlights(db: Session = Depends(get_db)):
    """Get all product highlights."""
    highlights = db.query(ProductHighlightModel).order_by(ProductHighlightModel.product_name).all()
    return highlights


@router.post("/product-highlights", response_model=ProductHighlightResponse, status_code=201)
def create_product_highlight(
    highlight: ProductHighlightCreate,
    db: Session = Depends(get_db),
):
    """Create a new product highlight."""
    try:
        product_name = (highlight.product_name or "").strip()
        if not product_name:
            raise HTTPException(
                status_code=400,
                detail="Product name cannot be empty"
            )

        existing = db.query(ProductHighlightModel).filter(
            func.lower(ProductHighlightModel.product_name) == func.lower(product_name)
        ).first()
        if existing:
            raise HTTPException(
                status_code=400,
                detail=f"Product name '{product_name}' already exists (ID: {existing.id})"
            )

        new_highlight = ProductHighlightModel(
            product_name=product_name,
            is_competitor=highlight.is_competitor
        )
        db.add(new_highlight)
        db.commit()
        db.refresh(new_highlight)
        category = "competitor" if highlight.is_competitor else "own"
        logger.info(f"Created {category} product highlight: '{product_name}' (ID: {new_highlight.id})")
        return new_highlight

    except HTTPException:
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail=f"Database error: Product name conflicts with existing entry"
        )
    except Exception as e:
        db.rollback()
        logger.error(f"Error creating product highlight: {e}", exc_info=True)
        raise HTTPException(
            status_code=500,
            detail="Internal server error"
        )


@router.put("/product-highlights/{highlight_id}", response_model=ProductHighlightResponse)
def update_product_highlight(
    highlight_id: int,
    highlight: ProductHighlightUpdate,
    db: Session = Depends(get_db),
):
    """Update a product highlight."""
    db_highlight = db.query(ProductHighlightModel).filter(
        ProductHighlightModel.id == highlight_id
    ).first()
    
    if not db_highlight:
        raise HTTPException(status_code=404, detail="Product highlight not found")
    
    try:
        db_highlight.product_name = highlight.product_name.strip()
        db_highlight.is_competitor = highlight.is_competitor
        db.commit()
        db.refresh(db_highlight)
        return db_highlight
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail=f"Product name '{highlight.product_name}' already exists"
        )


@router.delete("/product-highlights/{highlight_id}", status_code=204)
def delete_product_highlight(
    highlight_id: int,
    db: Session = Depends(get_db),
):
    """Delete a product highlight."""
    db_highlight = db.query(ProductHighlightModel).filter(
        ProductHighlightModel.id == highlight_id
    ).first()
    
    if not db_highlight:
        raise HTTPException(status_code=404, detail="Product highlight not found")
    
    db.delete(db_highlight)
    db.commit()
    return None