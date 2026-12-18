# Notes and search

Notes are the core record: text with type, tags, people, files, links, versions and lineage. Saving a note indexes it for word search and for search by meaning.

- Model: [note.py](../../backend/app/models/note.py) holds the `Note` and the free note limit check (`_free_note_limit`); related: [note_link.py](../../backend/app/models/note_link.py), [note_version.py](../../backend/app/models/note_version.py), [note_template.py](../../backend/app/models/note_template.py), [note_image.py](../../backend/app/models/note_image.py).
- API: [notes.py](../../backend/app/api/notes.py), [note_links.py](../../backend/app/api/note_links.py), [note_versions.py](../../backend/app/api/note_versions.py), [note_templates.py](../../backend/app/api/note_templates.py), [images.py](../../backend/app/api/images.py), [merge.py](../../backend/app/api/merge.py), [duplicates.py](../../backend/app/api/duplicates.py).
- Search: [search.py](../../backend/app/api/search.py), [hybrid_search.py](../../backend/app/services/hybrid_search.py) (words plus meaning), [fts_service.py](../../backend/app/services/fts_service.py), [milvus_service.py](../../backend/app/services/milvus_service.py), [vector_store.py](../../backend/app/services/vector_store.py), [embedding_service.py](../../backend/app/services/embedding_service.py), [embedding_queue.py](../../backend/app/services/embedding_queue.py), [index_health.py](../../backend/app/api/index_health.py).
- Related notes and lineage: [related_notes.py](../../backend/app/services/related_notes.py), [note_lineage.py](../../backend/app/services/note_lineage.py), [note_stacks.py](../../backend/app/services/note_stacks.py), [note_merge.py](../../backend/app/services/note_merge.py).
- Privacy: sensitive notes never show content in snippets, MCP or reports ([search_snippet.py](../../backend/app/services/search_snippet.py), [note_redaction.py](../../backend/app/services/note_redaction.py)).
- Attachments: [attachment_store.py](../../backend/app/services/attachment_store.py), [file_extraction.py](../../backend/app/services/file_extraction.py), [file_safety.py](../../backend/app/services/file_safety.py).

Called by: [AI and the agent](ai-and-agent.md) (context for answers), [MCP server](mcp.md). Calls: Ollama for embeddings. Data: tables `notes`, `note_links`, `note_versions`, full-text table from migration [m0013](../../backend/app/migrations/scripts/m0013_notes_fts.py).

## Sources
- backend/app/models/note.py
- backend/app/models/note_link.py
- backend/app/models/note_version.py
- backend/app/models/note_template.py
- backend/app/models/note_image.py
- backend/app/api/notes.py
- backend/app/api/note_links.py
- backend/app/api/note_versions.py
- backend/app/api/note_templates.py
- backend/app/api/images.py
- backend/app/api/merge.py
- backend/app/api/duplicates.py
- backend/app/api/search.py
- backend/app/api/index_health.py
- backend/app/services/hybrid_search.py
- backend/app/services/fts_service.py
- backend/app/services/milvus_service.py
- backend/app/services/vector_store.py
- backend/app/services/embedding_service.py
- backend/app/services/embedding_queue.py
- backend/app/services/related_notes.py
- backend/app/services/note_lineage.py
- backend/app/services/note_stacks.py
- backend/app/services/note_merge.py
- backend/app/services/search_snippet.py
- backend/app/services/note_redaction.py
- backend/app/services/attachment_store.py
- backend/app/services/file_extraction.py
- backend/app/services/file_safety.py
- backend/app/migrations/scripts/m0013_notes_fts.py
