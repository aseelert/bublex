"""Database models."""
from app.models.account import Account
from app.models.note import Note, NoteAssignment, NoteTag
from app.models.note_image import NoteImage
from app.models.note_version import NoteVersion
from app.models.person import Person
from app.models.customer import Customer, customer_accounts, note_customers, action_item_customers
from app.models.user_preference import UserPreference
from app.models.action_item import ActionItem, ActionItemStatus, ActionItemNote, ActionItemPerson
from app.models.opportunity import Opportunity, OpportunityNote, OpportunityActionItem
from app.models.recurring_action_item import RecurringActionItem, RecurrencePattern
from app.models.ai_settings import AISettings
from app.models.cluster import Cluster
from app.models.role import Role
from app.models.product_highlight import ProductHighlight
from app.models.backup_settings import BackupSettings
from app.models.activity_settings import ActivitySettings
from app.models.email_capture import EmailCapture, EmailCaptureSettings
from app.models.calendar_import import CalendarImport
from app.models.saved_view import SavedView
from app.models.mcp_settings import McpSettings
from app.models.notification_state import NotificationState
from app.models.account_import import AccountImport
from app.models.linkedin import LinkedInContact, LinkedInOutreach
from app.models.entity_event import EntityEvent
from app.models.sponsor_state import SponsorState
from app.models.goal import Goal, GoalAchievement, GoalAchievementSource, GoalGroup, GoalReviewRun
from app.models import note_visibility  # noqa: F401 - hides notes in Recently deleted from every query

__all__ = ["Account", "Note", "NoteAssignment", "NoteTag", "NoteImage", "NoteVersion", "Person", "Customer", "customer_accounts", "note_customers", "action_item_customers", "UserPreference", "ActionItem", "ActionItemStatus", "ActionItemNote", "ActionItemPerson", "Opportunity", "OpportunityNote", "OpportunityActionItem", "RecurringActionItem", "RecurrencePattern", "AISettings", "Cluster", "Role", "ProductHighlight", "BackupSettings", "ActivitySettings", "EmailCapture", "EmailCaptureSettings", "SavedView", "CalendarImport", "McpSettings", "NotificationState", "AccountImport", "LinkedInContact", "LinkedInOutreach", "EntityEvent", "Goal", "GoalAchievement", "GoalGroup", "GoalAchievementSource", "GoalReviewRun", "SponsorState"]
