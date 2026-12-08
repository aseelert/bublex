# Databases and maintenance

The two **Developer** sections of Settings are for looking under the hood: **Databases** shows where the disk space
goes, keeps the database lean and lets you browse the raw data; **Debug** shows live logs and the API documentation.
You do not need them for daily work, but they help when something looks wrong.

![Settings, Databases: storage overview, maintenance and the SQLite browser](../assets/screenshots/settings-databases.png)
*Settings → Databases opens with the storage overview and the maintenance actions.*

## Storage: where the space goes

The **Storage** card at the top of the SQLite browser shows, read-only:

- the size of the database file, split into tables, indexes and free pages (space that compacting would give back);
- the biggest tables and their share;
- how much attachments take (in the database, or in the attachment folder) and the ten largest files (click one to
  open its note);
- the size of the search index, the backup folder and the migration copies.

## Maintenance

Both actions ask before they run.

- **Compact database** gives free space back to the disk, for example after deleting many notes or moving attachments
  into a folder. It takes a verified backup first (the newest 2 are kept), needs about twice the database size in free
  disk space, and shows the size before and after.
- **Migration copies.** Before a version changes the database, Bublex keeps a verified copy in `migration-backups`
  (named with the first migration id and the time). After every
  successful start, old copies are cleaned up: the newest 3 and every copy younger than 14 days are kept, and the
  newest is never deleted. The card shows the rule and the list; **Clean up now** runs it at once.

Bublex also runs a quick database optimisation at every start.

## Browse the data

Both browsers are **read-only**: you look, nothing is changed.

### SQLite browser

The structured database (`database/structured/notes.db`): accounts, people, notes, activities, settings and more.

- Pick a **table** to load its rows; page through them (50 rows per page), **sort** by a column, **search** in all text
  columns.
- Preview pictures stored in a row; **Export CSV** downloads the table.
- Only real table and column names and valid values are accepted; anything else is refused with an error.

Use it to confirm what was stored, for example after an assistant created accounts through
[MCP](../features/mcp-service.md).

### Vector browser (Milvus)

The search index (`database/unstructured/milvus_data/`) behind search by meaning and AI questions.

- **Collections** with their number of vectors and dimension.
- Page through the stored chunks and their details (vectors are shortened for display).
- **Filter by note** to see the chunks of one note. A note missing from search? Check here whether it has chunks.

To rebuild the index use **Reindex all** in [AI and models](ai-ollama.md#search-index), or
`venv/bin/python scripts/reindex_embeddings.py` from the `backend` folder.

## Debug

- **Backend monitoring:** a live view of the backend log. **Start stream**, filter by level (`DEBUG` to `CRITICAL`),
  auto-scroll, **Clear**. Each line shows level, time, logger and the place in the code. Tip: start the stream, repeat
  what misbehaves, then filter to `ERROR` and `WARNING`.
- **Frontend console:** the browser's console messages in the same kind of view, without opening developer tools.
- **FastAPI docs:** the interactive API documentation (`http://localhost:8000/docs`) inside Settings, to browse every
  endpoint and try calls. The backend must be running.

## For API and MCP users

- REST: `GET /api/database/sqlite/stats`, `POST /api/database/sqlite/compact`,
  `GET /api/database/sqlite/migration-backups`, `POST /api/database/sqlite/migration-backups/cleanup`,
  `/api/debug/logs/stream`.
- Database administration is deliberately **not** available through MCP.
