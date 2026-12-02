"""
User Preferences API Endpoints
==============================

REST API endpoints for managing user preferences.

Purpose:
    Stores UI preferences that persist across sessions. Uses a singleton
    pattern (id=1) for single-user mode.

Endpoints:
    GET  /api/user-preferences     - Get current preferences
    PUT  /api/user-preferences     - Update preferences

Preference Fields:
    - mask_account_names: Boolean to hide account names (privacy mode)
    - hide_personal_accounts: Boolean; personal accounts disappear from lists, sidebar, Home and Today (migration 0030)
    - only_accounts_with_notes: Boolean to filter account list
    - selected_chat_model: User's preferred AI chat model name

Singleton Pattern:
    Only one row exists in the database (id=1). If no row exists,
    GET creates one with default values.

Related Files:
    - app/models/user_preference.py: UserPreference model
    - frontend/src/services/api.ts: getUserPreferences(), updateUserPreferences()
    - frontend/src/components/AIChat.tsx: Uses selected_chat_model
    - frontend/src/components/AccountList.tsx: Uses filter preferences

Migration from localStorage:
    selected_chat_model was previously stored in browser localStorage.
    Now stored in SQLite for consistency and cross-device persistence.
"""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user_preference import UserPreference as UserPreferenceModel

router = APIRouter()


class UserPreferenceResponse(BaseModel):
    """User preference response schema."""
    mask_account_names: bool
    only_accounts_with_notes: bool
    selected_chat_model: Optional[str] = None
    hide_personal_accounts: bool = False

    model_config = ConfigDict(from_attributes=True)


class UserPreferenceUpdate(BaseModel):
    """User preference update schema."""
    mask_account_names: bool = None
    only_accounts_with_notes: bool = None
    selected_chat_model: Optional[str] = None
    hide_personal_accounts: Optional[bool] = None


@router.get("/user-preferences", response_model=UserPreferenceResponse)
def get_user_preferences(db: Session = Depends(get_db)):
    """Get user preferences. Creates default if not exists."""
    # For now, we use a single global preference (id=1)
    # In the future, this could be extended to support multiple users
    preference = db.query(UserPreferenceModel).filter(UserPreferenceModel.id == 1).first()
    
    if not preference:
        # Create default preference
        preference = UserPreferenceModel(id=1, mask_account_names=False, only_accounts_with_notes=False, selected_chat_model=None)
        db.add(preference)
        db.commit()
        db.refresh(preference)
    
    return UserPreferenceResponse(
        mask_account_names=preference.mask_account_names,
        only_accounts_with_notes=preference.only_accounts_with_notes,
        selected_chat_model=preference.selected_chat_model,
        hide_personal_accounts=bool(preference.hide_personal_accounts),
    )


@router.put("/user-preferences", response_model=UserPreferenceResponse)
def update_user_preferences(
    update: UserPreferenceUpdate,
    db: Session = Depends(get_db),
):
    """Update user preferences."""
    # For now, we use a single global preference (id=1)
    preference = db.query(UserPreferenceModel).filter(UserPreferenceModel.id == 1).first()
    
    if not preference:
        preference = UserPreferenceModel(
            id=1,
            mask_account_names=update.mask_account_names if update.mask_account_names is not None else False,
            only_accounts_with_notes=update.only_accounts_with_notes if update.only_accounts_with_notes is not None else False,
            selected_chat_model=update.selected_chat_model,
            hide_personal_accounts=bool(update.hide_personal_accounts),
        )
        db.add(preference)
    else:
        if update.mask_account_names is not None:
            preference.mask_account_names = update.mask_account_names
        if update.only_accounts_with_notes is not None:
            preference.only_accounts_with_notes = update.only_accounts_with_notes
        if update.selected_chat_model is not None:
            preference.selected_chat_model = update.selected_chat_model
        if update.hide_personal_accounts is not None:
            preference.hide_personal_accounts = update.hide_personal_accounts
    
    db.commit()
    db.refresh(preference)
    
    return UserPreferenceResponse(
        mask_account_names=preference.mask_account_names,
        only_accounts_with_notes=preference.only_accounts_with_notes,
        selected_chat_model=preference.selected_chat_model,
        hide_personal_accounts=bool(preference.hide_personal_accounts),
    )
