# Activities and opportunities

In the code an *activity* is an **action item**: a to-do with owner, due date and status. **Opportunities** are deals tied to accounts and notes.

- Models: [action_item.py](../../backend/app/models/action_item.py), [recurring_action_item.py](../../backend/app/models/recurring_action_item.py), [opportunity.py](../../backend/app/models/opportunity.py), [activity_settings.py](../../backend/app/models/activity_settings.py).
- API: [action_items.py](../../backend/app/api/action_items.py), [recurring_action_items.py](../../backend/app/api/recurring_action_items.py), [opportunities.py](../../backend/app/api/opportunities.py), [activity_settings.py](../../backend/app/api/activity_settings.py), [calendar.py](../../backend/app/api/calendar.py).
- Logic: [action_item_status.py](../../backend/app/services/action_item_status.py), [action_item_archive.py](../../backend/app/services/action_item_archive.py), [recurring_action_items_service.py](../../backend/app/services/recurring_action_items_service.py), [promises.py](../../backend/app/services/promises.py) (commitments found in notes), [activity_suggestion.py](../../backend/app/services/activity_suggestion.py), [bulk_actions.py](../../backend/app/services/bulk_actions.py).
- Today and the bell: [notifications.py](../../backend/app/api/notifications.py), [notifications.py](../../backend/app/services/notifications.py), [cleanup.py](../../backend/app/api/cleanup.py).
- Recurring items are generated daily at 06:00; completed activities are auto-archived ([auto_archive.py](../../backend/app/services/auto_archive.py)), reversibly.

Calls: [Notes](notes-and-search.md) and [Accounts](accounts-and-people.md). Called by the frontend board/list views and [MCP](mcp.md).

## Sources
- backend/app/models/action_item.py
- backend/app/models/recurring_action_item.py
- backend/app/models/opportunity.py
- backend/app/models/activity_settings.py
- backend/app/api/action_items.py
- backend/app/api/recurring_action_items.py
- backend/app/api/opportunities.py
- backend/app/api/activity_settings.py
- backend/app/api/calendar.py
- backend/app/services/action_item_status.py
- backend/app/services/action_item_archive.py
- backend/app/services/recurring_action_items_service.py
- backend/app/services/promises.py
- backend/app/services/activity_suggestion.py
- backend/app/services/bulk_actions.py
- backend/app/api/notifications.py
- backend/app/services/notifications.py
- backend/app/api/cleanup.py
- backend/app/services/auto_archive.py
