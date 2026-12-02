"""
Product Highlight Model
=======================

SQLAlchemy ORM model for storing product names to be highlighted in the UI.

Purpose:
    Stores product names that should be highlighted in note content.
    - own products: highlighted with blue color and bold text
    - Competitor products: highlighted with red color and bold text

Fields:
    - id: Primary key
    - product_name: The product name to highlight (unique)
    - is_competitor: Boolean flag (True for competitors, False for own products)
    - created_at, updated_at: Timestamps

Related Files:
    - app/api/product_highlights.py: CRUD endpoints for product highlights
    - frontend/src/components/SettingsPage.tsx: UI for managing product names
    - frontend/src/components/NoteViewer.tsx: Applies highlighting to note content

Usage:
    Product names are case-insensitive when matching in the UI.
    Each product name should be unique in the database.
"""
from sqlalchemy import Column, Integer, String, Boolean, DateTime, func

from app.database import Base


class ProductHighlight(Base):
    """Product highlight model for storing product names to highlight in UI."""

    __tablename__ = "product_highlights"

    id = Column(Integer, primary_key=True, index=True)
    product_name = Column(String(200), unique=True, nullable=False, index=True)
    is_competitor = Column(Boolean, default=False, nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<ProductHighlight(id={self.id}, product_name='{self.product_name}', is_competitor={self.is_competitor})>"