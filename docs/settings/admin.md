# Admin and feature flags

**Settings → Admin & features** is the control room of your Bublex: whether a newer version exists and how to update,
which optional features are switched on, and the history of database upgrades.

![Settings, Admin: the tabs Status, Features and Migrations, Status open](../assets/screenshots/settings-admin.png)
*Settings → Admin & features opens on the tab Status: updates, Doctor and data storage.*

The page has three tabs:

| Tab | What is on it |
| --- | --- |
| **Status** | [Updates](#updates), the [Doctor](#doctor) and [Data storage](#data-storage). |
| **Features** | The [feature switches](#feature-flags), one tab per area. The tab shows how many are on, for example *28 of 42*. |
| **Migrations** | The [database migrations](#database-migrations). The tab shows how many need a look, otherwise how many are applied. |

The open tab is part of the address (`?tab=features`), so a reload or a copied link opens the same tab. **Find a
setting** in the Settings menu opens the right tab by itself: type *migrations*, *doctor* or *flags* and pick the hit.

## Updates

The **Updates** card tells you whether a newer Bublex exists. It is **on by default**, since Bublex lives in a public
repository on github.com. Switch it off under **Features → Update check** on a computer that must not contact
github.com. Nothing about your data is sent and nothing is updated automatically.

- **Installed with `git clone`:** the card compares your running version with the `main` branch of your folder's git
  server.
- **Installed with Homebrew:** the card compares your version with the newest release (for example `2.0.1`) and shows
  `bublex upgrade` as the step. Homebrew installs are updated in the terminal, never from the app.

- **Check now** compares your running version with the newest one. Without a click it checks at most once a day.
- The result is one of: **Up to date**, **Update available: N new changes** (Homebrew: **Bublex X.Y.Z is
  available**), **Restart to apply the update** (already
  pulled, still running the old version), **Running branch X, not main**, or **Cannot check** (offline, no remote, or
  the server needs a login). *Cannot check* is never shown as an error.
- When an update exists, the card shows the new changelog entries, the changes you do not have yet and the exact steps
  for your installation, with **Copy the commands**.
- The same notice appears in the bell and on Today. A dismissed notice returns only when an even newer version appears.

The running version (for example `v1.2.0 - 778801a`) is shown at the top right, above *Made by*. A small dot appears
when an update exists; click it to open this card.

### Update now

With **Features → Update now** switched on (off by default, needs *Update check*), Bublex can update itself from this
card with one click. It stays off by default because it changes your installation and restarts it; switch it on once
and the button is there from then on. Nothing happens until you click, and an assistant can never start it. This works
for a `git clone` install; a Homebrew install shows `bublex upgrade` instead.

1. **Checks** (nothing changes): you are on `main`, no uncommitted changes, the update applies cleanly, enough free
   disk space, the backup folder is writable.
2. **Backup first:** the database and the search index go to `<backup folder>/pre-update/<date>_<time>_<version>/`,
   encrypted when your backups are. The location is shown **before** anything starts. If the backup fails, nothing is
   updated.
3. The new version is downloaded (fast-forward only: never a merge, reset or force).
4. New dependencies are installed only when they changed.
5. Everything restarts: the backend first (database upgrades run at its start), then the frontend.
6. The result shows the new version, the upgrade state, the index health and the note and activity counts before and
   after. If something fails, it points to the backup and how to restore it.

#### While it runs

After you confirm, an **update window** shows each step with the animated bubbles and how long it has been running:
**Back up**, **Pull the new version**, **Install dependencies** (only when a dependency file changed; otherwise the
line disappears), **Restart the backend**, **Restart the frontend** and **Check the new version**. Long steps show
their last output line, so you can see they are alive.

- **Bublex restarts during the update.** For a while the backend does not answer. The window says so and keeps
  waiting; this is expected and not an error. The page may also reload by itself after the pull or the frontend
  restart: the window comes back on its own and continues where it was.
- **Hide** (the small icon at the top right) folds the window into a pill at the bottom left; click it to open it again.
- **When it is done** the window checks the result itself: the backend must run the new version and no database
  upgrade may have failed or still be pending. Then the page reloads once and the window shows **Bublex is updated**
  with the version and the note and activity counts before and after.
- **When a step fails** the window names the step (for example *Installing dependencies failed*), shows the reason,
  what to do next and the backup folder. **Copy details** copies all of it for a support message.
- **Nothing waits forever.** Each step has a time limit: installing dependencies 15 minutes, each restart 1 minute,
  the check 3 minutes. A step that runs over its limit is stopped and reported as failed. If Bublex does not answer at
  all for 30 minutes the window says what to check; **Keep waiting** goes on waiting.

It works the same in a browser and in the Mac app. The logs of the update are in `.run/` in the Bublex folder
(`update-job.log`, `update-setup.log`, `update-restart.log`, `update-helper.log`). See also
[Update Bublex](../getting-started/update.md) for the terminal way.

## Doctor

The **Doctor** card runs one read-only check of this installation and shows one line per check, green, amber or red:

- **Versions:** Bublex, Python, Node.js, whether Ollama answers and whether the chat and embedding models you chose are
  installed.
- **Disk space** in the data folder (amber below 1 GB, red below 200 MB).
- **Database integrity** (`PRAGMA integrity_check` on the live file).
- **Migrations** and the backup taken before the last migration run.
- **Search index:** notes in the database against notes in the index.
- **Backups:** age of the newest backup and where the folder is.

In a terminal: `./scripts/bublex.sh doctor` (`--json` for scripts). It asks the running backend; when Bublex is not
running it checks the data folder directly. The exit code is `1` when a check is red. Nothing is changed and no note
text is shown.

## Data storage

Before a migration, an update or a restore you want to be sure which database Bublex is using. The small **drive icon**
next to *Made by* (at the top right of every page) shows it. Its dot is green when everything is in place and writable,
amber when something needs a look, and red when the database cannot be used. The same list is the **Data storage**
card in **Settings → Admin**.

![Data storage: data folder, database, search index, backups and code folder with their state](../assets/screenshots/data-storage.png)

1. Click the drive icon next to *Made by*.
2. Each row shows a path and its state: **Readable and writable**, **Read only**, **Not created yet** (created on first
   use, not a problem) or **No access** (for example a cloud folder that macOS does not let Bublex open).
3. Click the copy icon to copy the full path, or the folder icon to show it in Finder.

| Row | What it tells you |
| --- | --- |
| **Data folder** | The folder that holds your data, and where that choice came from: the default `database` folder of the code, the folder chosen at the first start or by the move script (kept in the file `data-location`), or `BUBLEX_DATA_DIR`. |
| **Database (SQLite)** | The live `notes.db`: size, number of notes and accounts, and whether all database migrations are applied. |
| **Search index (Milvus Lite)** | The `milvus_lite.db` file and how many notes are indexed. |
| **Backups** | The backup folder from **Settings → Backup & Scheduler**, whether the daily backup is on and when the last one ran. |
| **Code folder** | The folder the backend runs from, with version and commit. |

**Good to know:** nothing here changes data. Show in Finder works on macOS and only opens these five places. If the
database is outside the data folder (because `DATABASE_URL` points elsewhere), the panel says so.

To change the data or backup folder, use **Move to another folder** below it: see [Move Bublex to another folder](move.md).

## Feature flags

Feature flags switch optional or newer functions on and off. Each has a built-in default, so an installation that
never opens this page behaves as described. A change takes effect at once: the app shows or hides the controls, and
the backend refuses the matching requests (`403`) while a feature is off.

![Settings, Admin, Features: one tab per area with "on of total", the AI main switch on top](../assets/screenshots/settings-admin-features.png)
*The tab Features: one tab per area, each with how many of its switches are on.*

**How to find a switch:**

1. Open **Settings → Admin & features → Features**.
2. Pick an area tab: **AI**, **Notes & work**, **Goals**, **Capture**, **Sources**, **Connections** or
   **Data & system**. Each tab says how many of its switches are on, for example *3 of 5*. In **AI** the main switch
   **AI** is on top: the other AI switches have no effect while it is off.
3. Or type in the search above the tabs. It looks through **all** tabs; every hit carries a small chip with its tab.
   Click the chip to open that tab.
4. Narrow the list with **All**, **On**, **Off** or **Changed from default** (the switches you changed; the number on
   the button says how many). When the open tab has none, the line below names the tabs that do.

Links from other pages (for example *Open Settings* on a switched-off page, or **Admin** next to a model setting) open
this tab, the area tab that holds the switch, and fill the search with its name. The open area is part of the address
too (`?area=goals`).

A feature that is off also offers **no MCP tools**: its tools disappear from the tool list of connected assistants
(Claude Code, Claude Desktop, Bob) and of the AI Bubbler, and a direct call answers that the feature is switched off.
Settings → MCP says how many tools are hidden and by which features. Reconnect or refresh an MCP client after a
change; a running client keeps its old tool list. Your data is kept while a feature is off.

The three AI switches (**AI**, **Search by meaning (vector store)** and **External models for AI features**) are also
at the top of **Settings → AI & prompts**, in the card **AI on or off** (see [AI on or off](ai-ollama.md#ai-on-or-off)).
They are the same switches: a change on one page shows on the other.

![Settings, Admin, Features: every switch shows its MCP tools and tokens, and the line above gives the total](../assets/screenshots/settings-admin-mcp-cost.png)
*Every switch that decides MCP tools shows how many, and about how many tokens they cost.*

**What a switch costs an assistant.** A switch that decides MCP tools shows a chip such as *22 MCP tools · about
3,100 tokens*: so many tool descriptions an assistant has to read while the switch is on. The line above the list
gives the total that assistants are offered right now and what the switches that are off keep out. A tool that needs
two switches is counted at both, so the chips do not add up to the total. Token counts are estimates (characters
divided by four).

| Feature | Default | What it controls |
| --- | --- | --- |
| **AI** (`ai`) | On | One switch for every AI function, also at the top of Settings → AI. Off: no request goes to Ollama or to an outside provider, the AI Bubbler is hidden, the other AI buttons and the model pills are greyed out and a click on one opens the switch in Settings → AI, search finds words only, new and changed notes wait for the search index, and the API and MCP answer AI calls with the error `ai_off`. Notes, activities, word search, export and backup work as before. Switched on again, the notes written meanwhile are indexed. See [AI in your notes](../features/ai-services.md#use-bublex-without-ai). |
| **Search by meaning (vector store)** (`vector_store`) | On | Keep the search index by meaning (Milvus Lite) and ask the embedding model for vectors. Off: Milvus is never opened and no embedding is requested, search finds words only and says so once, related notes come from shared tags and words, the duplicate check compares title and text, the AI chat, account brief, Manager report and wiki use the note text instead, notes are not queued for the index, backups leave the vector file out, and the Search index card and the Doctor say *Off* instead of an error. It is also off while **AI** is off, and when the vector store cannot be opened at start (the reason is in the log, the Search index card and the Doctor). Switched on again, the notes written meanwhile are indexed; the row then offers *Index missing notes too*. `GET /api/index/health` reports the state in `vector_store`. No database change. See [Search](../features/search.md#search-without-meaning). |
| **AI activity from note** (`ai_activity_from_note`) | On | The button that drafts a follow-up activity from a note. |
| **Recently deleted notes** (`recently_deleted`) | Off | Deleting a note moves it to Settings → Archive → Recently deleted, where you can restore it or delete it for good. Such a note still counts for the free note limit. Off: a note is deleted for good at once; notes already in Recently deleted stay there. |
| **Related-note stacks** (`related_note_stacks`) | On | Notes joined by a strong link (follows, blocks, duplicate) show as one stack in the notes list that opens into their thread; *related* and *references* links do not group. Also lets assistants stack and unstack notes over MCP (`bublex_stack_note`, `bublex_unstack_note`). Off: only notes you stacked by hand are grouped, and the MCP stack tools are hidden. |
| **Activities without an account** (`accountless_activities`) | On | Activities that belong to no customer (stored on *General Activities*). |
| **Prompt management** (`prompt_management`) | On | Custom prompts, language variants and the prompt selectors. See [Prompts](prompts.md). |
| **Duplicate warnings** (`duplicate_check`) | On | A warning before a new note, colleague, contact or opportunity link duplicates an existing one. |
| **Transcript attachments as AI context** (`transcript_context`) | On | Transcripts are read by the AI summary even when not vectorized. |
| **Promises tracker** (`promises_tracker`) | On | *Find promises* in a note and the "N promises found" prompt. See [Promises](../features/promises.md). |
| **Change history** (`entity_history`) | On | Writes the change log shown by the History buttons and `bublex_get_history`; entries older than 365 days are removed daily. See [Change history](../features/change-history.md). |
| **Remember open pages** (`page_tabs`) | On | Pages stay as you left them while you work elsewhere. |
| **Today digest** (`today_digest`) | On | The Today page and a bell that remembers dismiss and snooze. See [Today and the bell](../features/today-and-notifications.md). |
| **Email capture** (`email_capture`) | On | Notes from `.eml` files or pasted mails. See [E-mail capture](../features/email-capture.md). |
| **Email folder watcher** (`email_watcher`) | Off | Imports `.eml` files from a folder every five minutes. |
| **Calendar (ICS)** (`calendar_ics`) | On | Calendar downloads, the feed and importing invitations. See [Calendar](../features/calendar.md). |
| **Voice notes** (`voice_notes`) | Off | Local recording and transcription. See [Voice notes](../features/voice-notes.md). |
| **LinkedIn outreach** (`linkedin_outreach`) | On | LinkedIn contacts and message drafts. See [LinkedIn](../features/linkedin-outreach.md). |
| **Goals** (`goals`) | On | The Goals page: yearly goals with their achievements, archive, restore and export. See [Goals](../features/goals.md). |
| **Goals from notes** (`goal_matching`) | On | Checks each saved note and each completed activity against all active goals of its year with the AI, and offers the year check (**Check 2026**): matches wait in *To review*. Sensitive notes are never checked. |
| **Goals: add clear matches at once** (`goal_auto_add`) | Off | A match the AI calls clear is added as an achievement at once (with Undo) instead of waiting in *To review*. See [Goals](../features/goals.md). |
| **Goals: check every note when it is saved** (`goal_match_on_save`) | Off | Checks a note right after it is saved and an activity when it is completed. Off by default: the year review and the year check look through everything in one run instead. Needs *Goals from notes*. See [Goals](../features/goals.md). |
| **Goals: year review** (`goal_review`) | On | The guided year review on the Goals page: one analysis run, proposals that merge entries, questions with three answers each and a suggested status per goal. See [Goals](../features/goals.md#year-review). |
| **Outgoing webhooks** (`webhooks`) | Off | Calls a URL when a note is created, an activity is completed or an opportunity changes stage. See [Webhooks](../features/webhooks.md). |
| **Review deck (PowerPoint)** (`review_deck`) | On | The *Review deck* button on the account page: a PowerPoint file for a customer review, with a preview of every line. Made on this computer, without AI. See [Review deck](../features/review-deck.md). |
| **Contacts import** (`contacts_import`) | Off | *Settings → Connected tools → Contacts*: customer contacts from a vCard file or, with the Mac app, from the Contacts app. A preview first, nothing is written back. See [Contacts import](../features/contacts-import.md). |
| **Shortcuts and Siri** (`shortcuts`) | Off | Save a note or an activity and hear what is due today with an Apple shortcut or Siri, on the Mac or an iPhone (with a script token). The actions of the Mac app need a signed app. See [Shortcuts and Siri](../features/shortcuts.md). |
| **Task sync** (`task_sync`) | Off | *Settings → Connected tools → Tasks*: open activities as tasks in one list of Todoist, Microsoft To Do or Apple Reminders; ticking one off counts in both. Title, date and account name are sent. See [Tasks](../features/task-sync.md). |
| **Chats as notes** (`chat_capture`) | Off | *Home → Capture → Chat* and *Settings → Connected tools → Chats*: save a Slack or Teams chat as a note, from pasted text or the link of a message. A link is read with your own sign-in. See [Chats](../features/chat-capture.md). |
| **Company search** (`company_search`) | Off | *Search*: a button that looks for the same words in Confluence and SharePoint. Only the words are sent, only on a click or when an assistant you connected through MCP searches. See [Company search](../features/company-search.md). |
| **NotebookLM** (`notebook_export`) | Off | *Note menu* and *account page*: send a note or the notes of an account to a notebook in NotebookLM, or save the same text as a Markdown file. The exact text is shown first; sensitive notes are never sent. See [NotebookLM](../features/notebooklm.md). |
| **Agent chat** (`agent_chat`) | Off | My AI Bubbler on every page. See [My AI Bubbler](../features/agent-chat.md). |
| **External models for AI features** (`ai_external_features`) | Off | Lets each AI feature run on Claude, an OpenAI-compatible server or Bob Shell instead of the local Ollama. The text of that feature is then sent to the provider. |
| **Account export and import** (`account_export_import`) | Off | Hand one account over as a file. See [Account export and import](../features/account-export-import.md). Also needed for *Everything, 1:1* in [Share with a colleague](../features/share.md). |
| **Restore from the UI** (`backup_restore`) | On | The Restore and Undo buttons in Backup. The command-line restore always works. |
| **Encrypted backups** (`backup_encryption`) | Off | Passphrase-encrypted backup files. See [Backup](backup.md#encrypt-backups). |
| **Assistants: delete, import and maintenance tools** (`mcp_admin_tools`) | On | Offers assistants (MCP clients and the AI Bubbler) the tools that delete records, import or export whole files, rebuild the search index, run or change auto-archive, move the attachment storage and set up webhooks. Off: these tools are not listed and a call is refused; the read-only status tools stay. See [Fewer tools, fewer tokens](../features/mcp-service.md#fewer-tools-fewer-tokens). |
| **MCP token required** (`mcp_token_required`) | On | MCP clients must send the access token. Switch off only for a client that cannot send headers. See [MCP service](../features/mcp-service.md#the-access-token). |
| **Update check** (`update_check`) | On | Daily check for a newer version (git clone: the `main` branch; Homebrew: the newest release). It never changes anything. |
| **Update now** (`update_apply`) | Off | The Update now button and the terminal update, backup first. Never available through MCP. |
| **Personal sources** (`personal_sources`) | Off | My sources: wiki, documents, the activity ledger, Bob Shell tasks (read-only). See [My sources](../features/personal-sources.md). |
| **PreSales Loop** (`personal_sources_presales_loop`) | On | The activity ledger part of My sources, with its page. Needs Personal sources. |
| **Default plays** (`personal_sources_default_plays`) | On | Five generic plays when no plays file is set. Needs Personal sources. |
| **Built-in playbooks** (`personal_sources_builtin_playbooks`) | On | Five built-in sales methods as playbooks. Needs Personal sources. |
| **Check people in playbook answers** (`personal_sources_verify_people`) | On | Corrects wrong units or titles of people in playbook answers. Needs Personal sources. |
| **Play status on the account** (`personal_sources_play_status`) | On | Shows per play whether there is an opportunity, only talk, or nothing yet. Needs Personal sources. |
| **Knowledge pages for every account** (`personal_sources_knowledge_pages`) | On | Wiki pages of a folder without account pages (products, features, answers) are used for questions on every account, unless they name another customer. See [The wiki folder](../features/wiki-folder.md). Needs Personal sources. |
| **monday.com boards for accounts** (`personal_sources_monday`) | Off | Reads monday.com boards with your own token (read-only). |
| **News feeds for accounts** (`personal_sources_news`) | Off | Downloads public RSS/Atom feeds and matches them to accounts on your computer. Adds the **News** page to the dock. |

## Database migrations

When a new version needs a change to the database, it brings a numbered **migration**. Migrations run by themselves
when Bublex starts. This panel shows what happened:

| State | Meaning | What to do |
| --- | --- | --- |
| **Up to date** | Every migration is applied. | Nothing. |
| **Pending** | Some are not applied yet. | Restart Bublex or click **Run pending migrations**. |
| **Failed** | The last attempt failed; the error is shown. | See below. |
| **Script changed** | An applied migration differs from what ran. | The database may not match this version; ask for help. |
| **Database is newer** | The database knows migrations this version does not. | Start the newer version again; never go back to older code with a newer database. |

The tab **Migrations** shows the state, the backend and frontend version and whether they match. Below, migrations that
need a look (pending, failed, changed or unknown) are listed open; the applied ones wait behind **Show all N applied**.

**Your data is protected.** Before the first pending migration runs on an existing database, Bublex takes an online
backup (checked with `integrity_check`) into `migration-backups/` next to it, named
`notes.pre-migration-<first migration id>-<date>-<time>.db`. Nothing pending means no backup. If the backup cannot be
made (for example the disk is full), Bublex still starts and applies the migration, but it says so loudly: the
migrations card shows *Backup before the last migration run: FAILED*, and the Today page and the bell show a warning.
Take a backup by hand in that case. Migrations only add; they never rewrite your notes, accounts, people, activities
or files.

### How every release is checked

Before a release, every older database must upgrade safely. The repository keeps one small database per release,
with fictional example data only, and `scripts/release/check_upgrade.py` upgrades each of them with the new code. It
fails when a migration is missing (the upgraded database looks different from a new installation), when a migration
does not survive a second run, or when a table loses rows. It also checks the database with `integrity_check`. The
check runs for every change that adds a migration.

You can check a **copy** of your own database the same way, before you update (from the Bublex folder):

```bash
python3 scripts/release/check_upgrade.py \
  --no-snapshots --database ~/Desktop/notes-copy.db
```

Take the copy from a backup, or with `sqlite3 database/structured/notes.db ".backup '$HOME/Desktop/notes-copy.db'"`.
The check copies the file once more into a temporary folder and works only there; the file you name is opened read-only
and never changed. The result is one line per database, `ok` or `FAIL` with the reason.

### If a migration failed

1. Read the error under the failed migration (the same text is in the backend log).
2. Fix the cause (for example free disk space or a locked database) and click **Run pending migrations**. The run stops
   at the first failure, so later migrations never run on a half-upgraded database.
3. If the data looks wrong, stop Bublex, copy the database from `migration-backups/` back over the database file, and
   start the version that made it. Regular [backups](backup.md) work the same way.
4. Still stuck? Look at `SELECT * FROM schema_migrations;` in the [SQLite browser](debug-databases.md).

## For developers

- **Prepare a database without starting the server:** `backend/scripts/init_db.py` (`--db <file>`, `--status` to only
  report). Exit code `0` when everything is applied, `1` when a migration failed.
- **Add a migration:** prefer no database change. When one is needed, add `scripts/mNNNN_<name>.py` with
  `MIGRATION = Migration(id, description, up)` (idempotent, keeps existing data), append it to `registry.py`, never edit
  a released one, extend `test_legacy_upgrade.py`, and add a flag to `FEATURES` in `features.py` if it should be
  switchable. A changed built-in default stored in the database needs a migration that only replaces unedited values.
- **Database writers (SQLite).** SQLite has one writer at a time. Requests wait at most **5 seconds** for the write lock
  (`BUBLEX_DB_BUSY_TIMEOUT_MS`), then answer **HTTP 503 "Database busy, retry in a moment."** with `Retry-After`, instead
  of hanging for 30 seconds. Background writers wait up to **30 seconds** (`BUBLEX_DB_BACKGROUND_BUSY_TIMEOUT_MS`) on their
  own connection pool (`background_engine` / `BackgroundSessionLocal` in `app/database.py`) and take the write lock up
  front with `BEGIN IMMEDIATE` (`begin_immediate`). The background writers are: the embedding worker and sweep
  (`services/embedding_queue.py`), the attachment move (`services/attachment_store.py`) and the re-embed job
  (`services/reindex_job.py`). New background code must use `BackgroundSessionLocal`.
- **Notes list text filter.** The `search` filter of `GET /api/accounts/{id}/notes` uses the existing FTS5 trigram index
  `notes_fts` (migration 0013, title and content, case-insensitive substring) and falls back to `LIKE` when the index is
  missing, the text has fewer than 3 characters or contains `%` / `_`. Results are the same as before.
- Each migration attempt is recorded in `schema_migrations` with status, time, duration, version, git commit and
  branch, checksum and error. Set `APP_GIT_COMMIT` / `APP_GIT_BRANCH` when running without a `.git` folder.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/admin/features`, `PUT /api/admin/features/{key}` | Feature list (each with `area`: `ai`, `notes`, `goals`, `capture`, `sources`, `connections` or `system`, the tab that holds it); `{"enabled": true|false}` |
| `GET /api/admin/migrations`, `POST /api/admin/migrations/run` | Migration history (with `pre_migration_backup`: status, path, error); retry pending or failed |
| `GET /api/admin/doctor` | Doctor: `{overall, checks: [{id, label, status, detail}], generated_at}` |
| `GET /api/admin/version` | Version and git information |
| `GET /api/admin/storage`, `POST /api/admin/storage/reveal` | Data folder, database, search index, backups and code folder with their state; show one in Finder (`{"target": "database"}`) |
| `GET` / `POST /api/admin/update-check` | Cached check; check now (`403` while off) |
| `GET /api/admin/update/plan`, `POST /api/admin/update/apply`, `GET /api/admin/update/status` | Update plan, start (`{"confirm": true}`), progress |

MCP: `bublex_get_update_status`, `bublex_get_storage_info` and `bublex_get_doctor` (read-only). Updates, feature switches and migrations cannot be changed through MCP.
