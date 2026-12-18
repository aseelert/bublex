# Glossary

- **Account**: a customer company. [account.py](../backend/app/models/account.py).
- **Activity / action item**: a to-do with owner and due date. [action_item.py](../backend/app/models/action_item.py).
- **Recurring action item**: template that generates activities. [recurring_action_item.py](../backend/app/models/recurring_action_item.py).
- **Opportunity**: a deal linked to an account. [opportunity.py](../backend/app/models/opportunity.py).
- **Person**: a team member; **customer**: a contact at the account. [person.py](../backend/app/models/person.py), [customer.py](../backend/app/models/customer.py).
- **Cluster**: a group of accounts. [cluster.py](../backend/app/models/cluster.py).
- **Sensitive note**: a note whose content never appears in search snippets, MCP, reports. [note.py](../backend/app/models/note.py).
- **Lineage / stack**: related follow-up notes. [note_lineage.py](../backend/app/services/note_lineage.py).
- **Promise**: a commitment found in a note. [promises.py](../backend/app/services/promises.py).
- **Bubbler**: the AI assistant (`AgentChat`). [agent_service.py](../backend/app/services/agent_service.py).
- **Bubble / Insights**: the two UI layouts.
- **Feature flag**: admin switch. [features.py](../backend/app/features.py).
- **Starter**: example database loaded on request. [starter.py](../backend/app/api/starter.py).
- **Sponsor token**: signed token lifting the 150-note limit. [sponsor.py](../backend/app/sponsor.py).
- **Personal source**: read-only wiki, documents or feeds. [personal_sources.py](../backend/app/api/personal_sources.py).
- **Synaptik**: the old product name; still accepted. [branding.py](../backend/app/branding.py).

## Sources
- backend/app/models/account.py
- backend/app/models/action_item.py
- backend/app/models/recurring_action_item.py
- backend/app/models/opportunity.py
- backend/app/models/person.py
- backend/app/models/customer.py
- backend/app/models/cluster.py
- backend/app/models/note.py
- backend/app/services/note_lineage.py
- backend/app/services/promises.py
- backend/app/services/agent_service.py
- backend/app/features.py
- backend/app/api/starter.py
- backend/app/sponsor.py
- backend/app/api/personal_sources.py
- backend/app/branding.py
