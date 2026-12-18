# Integrations and capture

Ways data gets in or out besides typing a note.

- **E-mail capture**: [email_capture.py](../../backend/app/api/email_capture.py), [email_capture.py](../../backend/app/services/email_capture.py), watcher [email_watcher.py](../../backend/app/services/email_watcher.py) (every 5 minutes); a helper script [send_to_bublex.sh](../../scripts/send_to_bublex.sh).
- **Calendar (ICS)**: [calendar_ics.py](../../backend/app/services/calendar_ics.py), [calendar_import.py](../../backend/app/services/calendar_import.py).
- **Personal sources** (read-only wiki folder, documents, news feeds, Monday): [personal_sources.py](../../backend/app/api/personal_sources.py), [personal_sources_sync.py](../../backend/app/services/personal_sources_sync.py), [personal_sources_schedule.py](../../backend/app/services/personal_sources_schedule.py), [wiki_search.py](../../backend/app/services/wiki_search.py), [news_feeds.py](../../backend/app/services/news_feeds.py), [monday_source.py](../../backend/app/services/monday_source.py). Tokens go to the OS keyring ([secret_store.py](../../backend/app/services/secret_store.py)).
- **Teams transcripts**: [transcripts.py](../../backend/app/services/transcripts.py).
- **CSV import and data export**: [import_api.py](../../backend/app/api/import_api.py), [csv_import_service.py](../../backend/app/services/csv_import_service.py), [data_export.py](../../backend/app/api/data_export.py).
- **Webhooks** (called when something changes): [webhooks.py](../../backend/app/api/webhooks.py), [webhooks.py](../../backend/app/services/webhooks.py).
- **LinkedIn outreach drafts**: [linkedin.py](../../backend/app/api/linkedin.py), [linkedin.py](../../backend/app/models/linkedin.py).
- **Starter data**: [starter.py](../../backend/app/api/starter.py) loads the example database in [starter/](../../backend/app/starter/meta.json).

All note creation goes through the ORM, so the free note limit applies ([Data safety](data-and-safety.md)).

## Sources
- backend/app/api/email_capture.py
- backend/app/services/email_capture.py
- backend/app/services/email_watcher.py
- scripts/send_to_bublex.sh
- backend/app/services/calendar_ics.py
- backend/app/services/calendar_import.py
- backend/app/api/personal_sources.py
- backend/app/services/personal_sources_sync.py
- backend/app/services/personal_sources_schedule.py
- backend/app/services/wiki_search.py
- backend/app/services/news_feeds.py
- backend/app/services/monday_source.py
- backend/app/services/secret_store.py
- backend/app/services/transcripts.py
- backend/app/api/import_api.py
- backend/app/services/csv_import_service.py
- backend/app/api/data_export.py
- backend/app/api/webhooks.py
- backend/app/services/webhooks.py
- backend/app/api/linkedin.py
- backend/app/models/linkedin.py
- backend/app/api/starter.py
- backend/app/starter/meta.json
