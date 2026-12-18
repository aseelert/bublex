# Accounts and people

An **account** is a customer company. It has a team (people of your side), customer contacts, links, files and a one-page brief.

- Models: [account.py](../../backend/app/models/account.py), [person.py](../../backend/app/models/person.py), [customer.py](../../backend/app/models/customer.py), [cluster.py](../../backend/app/models/cluster.py), [role.py](../../backend/app/models/role.py), [product_highlight.py](../../backend/app/models/product_highlight.py).
- API: [accounts.py](../../backend/app/api/accounts.py), [persons.py](../../backend/app/api/persons.py), [customers.py](../../backend/app/api/customers.py), [clusters.py](../../backend/app/api/clusters.py), [roles.py](../../backend/app/api/roles.py), [product_highlights.py](../../backend/app/api/product_highlights.py).
- Account page data: [account_brief.py](../../backend/app/api/account_brief.py), [account_timeline.py](../../backend/app/api/account_timeline.py), [account_changes.py](../../backend/app/api/account_changes.py), [account_health.py](../../backend/app/services/account_health.py).
- Export/import of one account as a file, optionally encrypted: [account_export.py](../../backend/app/api/account_export.py), [account_export_service.py](../../backend/app/services/account_export_service.py), [backup_crypto.py](../../backend/app/backup_crypto.py).
- Personal accounts are hidden or masked on request; archive and merge keep dependent data consistent ([archive_service.py](../../backend/app/services/archive_service.py), [entity_merge.py](../../backend/app/services/entity_merge.py)).

Called by: the account page in the [frontend](frontend.md), [MCP](mcp.md). It owns the entities that [Notes](notes-and-search.md) and [Activities](activities-and-opportunities.md) point at.

## Sources
- backend/app/models/account.py
- backend/app/models/person.py
- backend/app/models/customer.py
- backend/app/models/cluster.py
- backend/app/models/role.py
- backend/app/models/product_highlight.py
- backend/app/api/accounts.py
- backend/app/api/persons.py
- backend/app/api/customers.py
- backend/app/api/clusters.py
- backend/app/api/roles.py
- backend/app/api/product_highlights.py
- backend/app/api/account_brief.py
- backend/app/api/account_timeline.py
- backend/app/api/account_changes.py
- backend/app/api/account_export.py
- backend/app/services/account_health.py
- backend/app/services/account_export_service.py
- backend/app/backup_crypto.py
- backend/app/services/archive_service.py
- backend/app/services/entity_merge.py
