"""Request body of PUT /api/accounts/{id}/health-settings. Only the keys that are sent change; null clears."""
from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel


class HealthSettingsUpdate(BaseModel):
    cadence_days: Optional[int] = None
    snooze_until: Optional[date] = None
    override_level: Optional[Literal["good", "watch", "risk"]] = None
    override_until: Optional[date] = None
    note: Optional[str] = None
