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

![Settings, Debug: the backend log searched for API requests, with level chips, Copy and Download](../assets/screenshots/settings-debug.png)
*Settings → Debug, Backend monitoring: the latest lines of the backend log, searched for `GET /api`.*

Debug has three tabs, the same as the three sub-items of **Debug** in the Settings menu: **Backend monitoring**,
**Frontend console** and **FastAPI docs**. Both logs work the same way:

- **Start stream** (backend) or **Start capture** and **Start stream** (frontend) follow new lines live; the pill next
  to the title says *Streaming*, *Capturing* or *Not streaming*. The backend stream keeps running while you look at
  another tab, and the tab shows *live*.
- **Search** finds words in the message, the logger and the place in the code (all words must match).
- **Level chips** (`DEBUG` to `CRITICAL`, or `LOG` to `DEBUG` in the browser) show how many lines of each level are in
  the buffer; click one to hide or show it, **All levels** shows all again.
- **Auto-scroll** follows new lines inside the log box only (the page stays where it is). It pauses by itself when you
  scroll up to read; click it to follow again.
- **Copy** and **Download** take the lines shown, so filter first to share only what matters. The download is a
  text file such as `bublex-backend-log-2026-12-18-0915.log`.
- **Clear** empties the buffer on the server and in the view.
- Each line shows time, level, the message and, on the right, the logger and the place in the code. The time,
  logger and level that the backend writes at the start of each message are not repeated; Copy and Download keep
  the full line.

Tip: start the stream, repeat what misbehaves, then show only `ERROR` and `WARNING`.

**FastAPI docs** shows the interactive API documentation (`http://localhost:8000/docs`) inside Settings, to browse
every endpoint and try calls; **Open in a new tab** opens it in its own window. The backend must be running.

## For API and MCP users

- REST: `GET /api/database/sqlite/stats`, `POST /api/database/sqlite/compact`,
  `GET /api/database/sqlite/migration-backups`, `POST /api/database/sqlite/migration-backups/cleanup`,
  `/api/debug/logs/stream`.
- Database administration is deliberately **not** available through MCP.
