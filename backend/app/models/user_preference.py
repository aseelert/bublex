"""
User Preference Model
=====================

SQLAlchemy ORM model for storing user-specific settings.

Purpose:
    Stores UI preferences that persist across sessions. Currently uses a
    singleton pattern (id=1) for single-user mode. Can be extended for
    multi-user support in the future.

Fields:
    - id: Primary key (always 1 - singleton pattern)
    - mask_account_names: Boolean to hide account names in UI (privacy mode)
    - only_accounts_with_notes: Boolean to filter account list to those with notes
    - selected_chat_model: User's preferred AI chat model name
    - created_at, updated_at: Timestamps

Related Files:
    - app/api/user_preferences.py: GET/PUT endpoints for preferences
    - frontend/src/services/api.ts: getUserPreferences(), updateUserPreferences()
    - frontend/src/components/AIChat.tsx: Uses selected_chat_model
    - frontend/src/components/AccountList.tsx: Uses mask_account_names filter

Singleton Pattern:
    Only one row exists (id=1). Created automatically on first access.
    All queries filter by id=1.

Migration History:
    - Initial: mask_account_names
    - Added: only_accounts_with_notes (see database.py)
    - Added: selected_chat_model (moved from browser localStorage)

Future Extension:
    For multi-user support, add user_id field and remove singleton pattern.
"""
from sqlalchemy import Column, Integer, Boolean, String, DateTime, func

from app.database import Base


class UserPreference(Base):
    """User preference model for storing user-specific settings."""

    __tablename__ = "user_preferences"

    id = Column(Integer, primary_key=True, index=True)
    mask_account_names = Column(Boolean, default=False, nullable=False)
    only_accounts_with_notes = Column(Boolean, default=False, nullable=False)
    hide_personal_accounts = Column(Boolean, default=False, nullable=False, server_default="0")  # migration 0030
    selected_chat_model = Column(String(100), nullable=True)  # User's preferred AI chat model
    goal_tool_url = Column(String(2000), nullable=True)  # Goals page: link to the company goal tool (migration 0035)
    goal_tool_label = Column(String(100), nullable=True)  # its name, e.g. "SAP SuccessFactors"
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<UserPreference(id={self.id}, mask_account_names={self.mask_account_names}, only_accounts_with_notes={self.only_accounts_with_notes}, selected_chat_model={self.selected_chat_model})>"
