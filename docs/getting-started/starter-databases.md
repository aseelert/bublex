# First start and example data

On the first start Bublex asks where to keep your data and your backups. A new Bublex is empty, so it then offers a ready-made **Example** database, so you can explore every feature right away, try things out safely or give a demo. You can also start empty.

![Home with the example data](../assets/screenshots/home.png)
*Home with the example data loaded.*

Everything in the example data is made up: the companies, the people and the e-mail addresses (all `example.com`). All screenshots in this documentation use it.

## Choose where your data lives

![The first-start window: data folder and daily backup](../assets/screenshots/first-start-setup.png)
*The first-start window. Both answers have a suggestion, so one click on Continue is enough.*

1. **Where to keep your data**: keep the suggested folder, or click **Browse**. If the folder you pick already holds other files, Bublex makes a folder `Bublex` in it. The line below shows the exact database file and the free space.
2. **Daily backup**: on or off, and the folder for the backup files.
3. Click **Continue**. Bublex uses the new folder at once, without a restart.

**Good to know**

- **You already have a Bublex database in that folder?** The window shows how many notes and accounts it has, and the button changes to **Use this database**. Nothing in it is overwritten.
- **Only an empty Bublex asks.** Existing installations keep their folder. To change it later, see [Move Bublex to another folder](../settings/move.md).
- **Cloud folders** (iCloud Drive, Dropbox, OneDrive, Google Drive, and *Documents* or *Desktop* when macOS keeps them in iCloud) are good for backups, but not for the live database: syncing an open database can damage it. The window warns you.
- **A drive that is not connected:** when the chosen folder is missing, Bublex does not start with an empty database. It says which folder is missing. Connect the drive and click **Try again**, or choose the new place of the folder.
- **In a container** the folders are set by the container (`/data` and `/backups`), so you only choose if the daily backup runs. The same is true when `BUBLEX_DATA_DIR` or `DATABASE_URL` is set.
- The backup choice can be changed at any time in [Settings → Backup](../settings/backup.md).

Where is it remembered? In a small text file `data-location` in the default folder, with the chosen folder in one line.

## What is in it

| | |
|---|---|
| **Accounts** | Fictional companies such as *Acme Retail*, *Bluefield Energy*, *Harbor Insurance* and *Northwind Logistics*, grouped in clusters |
| **Your team** | Colleagues with roles, for example *Alex Morgan* (Client Executive), *Sam Rivera* (Solution Architect) and *Jamie Chen* (Technical Specialist) |
| **Customer contacts** | People on the customer side, for example *Priya Nair* and *Marcus Lee* |
| **Notes** | Customer meetings, on-site visits, internal notes and e-mails with tags, follow-ups, references, blockers, files and one sensitive note |
| **Activities** | Overdue, due today, in progress, with a time, completed, archived, and a recurring one |
| **Opportunities and links** | A pipeline with stages and amounts (for example *Acme customer data platform*), plus Box, Mural, Teams and SharePoint links |
| **Products** | Product highlights such as *Atlas Warehouse* and *Beacon Observability* |
| **Saved views** | Two ready-made filter sets |

The dates are moved to today when you load it, so *overdue*, *due today* and *upcoming* look right.

## How to use it

1. Start Bublex with an empty database and answer [where your data lives](#choose-where-your-data-lives). A second window **Welcome to Bublex** then shows the choice.
2. Click **Example**. After a few seconds the app reloads with the data.
3. Or click **Start empty**. The window does not come back by itself. To see it again while the installation is still empty, open `http://localhost:5173/?starter=1`.

The notes are then added to the search index in the background. This needs the search model in Ollama, so for the first minutes some notes show as *waiting*.

## Restore an existing database

Moving to a new computer or reinstalling? The same first-start window has a third choice, **Restore an existing database**.

1. Click **Restore an existing database**.
2. Pick a backup from the list. It shows the backups found in your backup folder, newest first, with date, size and a lock for encrypted ones. If macOS blocks the folder, a hint explains how to allow access.
3. Or click **Choose a backup file** and select a Bublex backup (`notes_YYYY-MM-DD.db` or `.db.enc`) from anywhere on disk.
4. For an encrypted backup, type its passphrase.
5. Click **Restore this database**. Animated bubbles show while it works; the app reloads with your data.

The backup is checked first, a safety copy of the empty database is kept and the search index is rebuilt in the background. If the file is damaged or the passphrase is wrong, nothing is changed and the window shows why. An uploaded file is limited to 4096 MB (`RESTORE_UPLOAD_MAX_MB`).

## Good to know

- Example data and restoring are possible **only into an empty installation** (no accounts, notes, activities, opportunities, contacts, people, goals or anything else of your own). As soon as you have data, the choice is not shown and loading is refused. It never mixes with or overwrites your data.
- Loading works like a restore: the file is checked first and a safety copy of your (empty) database is kept.
- Loading and restoring need **Restore from the UI** to be switched on (Settings → Admin → Features, on by default).
- To go from example data to real work, either archive or delete the example accounts, or start a fresh installation.

## For API users

```bash
# Is it empty? Which templates?
curl http://localhost:8000/api/starter
curl -X POST http://localhost:8000/api/starter/example/load \
     -H 'content-type: application/json' -d '{"confirm": true}'
```

```bash
curl -X POST http://localhost:8000/api/starter/restore-backup \
     -H 'content-type: application/json' \
     -d '{"filename": "notes_2026-12-01.db", "confirm": true}'
curl -X POST http://localhost:8000/api/starter/restore-upload \
     -F confirm=true \
     -F file=@notes_2026-12-01.db.enc \
     --form-string passphrase=...
```

`409` means the installation already has data, `403` that restore is switched off. There is no MCP tool for this or for restoring: an assistant cannot replace a database.

The first-start setup has its own addresses, also without an MCP tool:

```bash
# Where is the data, and does Bublex still ask?
curl http://localhost:8000/api/setup
# Check folders without changing anything
curl -X POST http://localhost:8000/api/setup/check \
     -H 'content-type: application/json' \
     -d '{"data_folder": "~/Bublex", "backup_folder": "~/Backups"}'
curl -X POST http://localhost:8000/api/setup \
     -H 'content-type: application/json' \
     -d '{"data_folder": "~/Bublex", "backup_enabled": true, "backup_folder": "~/Backups", "confirm": true}'
```

`POST /api/setup/retry` looks again for a missing data folder. While it is missing, the other addresses answer `503` with `data_folder_missing`.

**For maintainers:** `scripts/demo/run_demo.sh fresh --empty` starts the demo instance without any data, to check the empty states of every page.

**For maintainers:** the file is `backend/app/starter/example.db` with `meta.json`. Rebuild it with `scripts/demo/build_starter_dbs.sh`; it runs on a separate temporary backend (port 8101, its own database), so your real data is never touched. Older starter files keep working after a database change, because loading runs the normal database updates.
