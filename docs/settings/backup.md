# Backup and attachment storage

Bublex keeps everything on your computer, so backups are your safety net. **Settings → Backup** makes a backup on
demand or every day, lists and checks your backups, restores one with a single click, can encrypt them, and decides
where attachments are stored.

![Settings, Backup: schedule, manual backup, available backups and restore](../assets/screenshots/settings-backup.png)
*Settings → Backup: the daily schedule, the list of backups with their integrity status, and Restore.*

## What a backup contains

- The **database** (`notes.db`) with every note, account, person, activity and setting. This alone is enough to
  restore everything.
- Best effort, the **search index** (`milvus_lite.db`). It is only a cache that can be rebuilt from your notes.
- When attachments are kept in a folder, a **zip of the files** (`files_YYYY-MM-DD.zip`).

Backups are **consistent and checked**: the database is copied while the app keeps running, the copy is verified, and
only then does it get its final name. A failed check is reported as *failed*; older backups are kept and *Last backup*
does not move.

## How to use it

### Set up daily backups

The first-start window already asks for this (see [First start](../getting-started/starter-databases.md#choose-where-your-data-lives)). To change it later:

1. Switch on **Automated backups**.
2. Choose the **backup folder** (**Browse**). Subfolders are created as needed. A folder that cannot be written is refused with the reason.
3. Set the **time** (24 hours, for example `02:00`) and the **retention** in days (1 to 365; a longer time saved earlier stays until you change it).
4. Click **Save settings**. A new time is used at once, without a restart.

!!! warning "Bublex must be running"
    The schedule runs inside Bublex. If your computer sleeps or Bublex is stopped at that time, that day's backup is
    skipped.

### Make a backup now

Click **Run backup now**. The result shows the new files, or what went wrong. A skipped search-index copy does not fail
the backup.

### Check your backups

The list shows the **latest five** backup files with name (by date), time, size, type (*SQLite* or *Milvus*) and status:
*Integrity OK*, *Damaged*, *Encrypted* or *Rebuildable* (the search index). **Show all N backups** lists every file,
grouped by month (the newest month open, 15 files per month with **Show more**); **Show only the latest 5** goes back.
The safety copies work the same way. **Verify** checks one backup again; **Refresh** reads the folder again.

### Restore a backup

1. Click **Restore** next to a database backup.
2. Type `RESTORE` to confirm (for an encrypted backup also its passphrase, or leave it empty to use the stored one).
3. Bublex checks the backup first. A damaged backup or a wrong passphrase changes nothing.
4. Your current database is saved as a **safety copy**, the backup is swapped in, and an older backup is brought up to
   the current version automatically.
5. A report shows the numbers of accounts, notes, activities and people before and after. Reload the page.

Your backup settings (folder, schedule, retention, encryption) stay as they are now. All notes are queued for
re-indexing (the same as *Reindex missing* in Settings, AI / Ollama), so search by meaning can miss some notes for a
while. If anything fails after the swap, the safety copy is put back automatically.

The restore report ends with a **check of the restored data**: the database passes `integrity_check`, and the number of
notes in the database is compared with the notes the search index knows. Right after a restore some notes are still
waiting for the index; run the check again later (`GET /api/backup-settings/restore/verify`, or the **Doctor** card in
Settings, Admin) and it turns green once the re-indexing has caught up.

!!! tip "Undo a restore"
    The **Safety copies** card lists every database saved before a restore. **Undo** puts that state back (and saves
    the current one first, so you can go back and forth). Safety copies are never deleted automatically.

## Encrypt backups

Turn on **Encrypted backups** in Settings → Admin → Features (off by default), then:

1. Enter a passphrase of at least 10 characters and click **Turn on encryption**.
2. From now on every backup is written encrypted (`.db.enc`, AES-256). A wrong passphrase or a damaged or changed file
   is detected, never opened as garbage.

**Where the passphrase lives.** The scheduled backup cannot ask you, so the passphrase is kept on this computer in a
key file only you can read (`~/.bublex/backup.key`), deliberately outside the backup folder. You can use the
environment variable `BUBLEX_BACKUP_PASSPHRASE` instead. It is never stored in the database, logged or returned.

- It protects backup files that leave the computer (cloud sync, a lost disk).
- It does **not** protect against someone using your account on this computer, and the live database is not encrypted.
- If you lose both the key file and the passphrase, nobody can open the encrypted backups. Keep the passphrase safe.
- If encryption is on but no passphrase is found, the backup **fails and says so**; it never writes a plain file.
- Encrypted backups can always be restored, even if the feature is switched off later.
- Switching the feature **Encrypted backups** off does not stop the encryption. While it is on, the card stays here with **Turn off**.

## Attachment storage: in the database or in a folder

Pictures, documents and recordings attached to notes can live in one of two places (**Attachment storage** card):

- **Inside the database** (default). Everything is in one file, which grows with every attachment.
- **In a folder** on this computer (suggested: `files` next to the database). The database only keeps the name and
  location, so it stays small and fast.

New attachments follow your choice at once. Existing ones stay where they are until you move them:

1. Click **Move existing attachments to the folder** (or **Move them back into the database**).
2. A backup of the database is taken first. Each file is copied, checked (size and checksum) and only then removed
   from the old place.
3. A progress bar shows the move. If it is interrupted, start it again: it continues where it stopped. A missing or
   damaged file is skipped and listed.

The folder cannot be changed while files are in it. The database file only gets smaller after **Compact database**
(see [Databases and maintenance](debug-databases.md)). A restore puts back missing files from the matching zip; it
never deletes or overwrites your files.

## Good to know

- **In a container** backups go to `/backups`, the backup folder you mounted, or a folder inside it. Another path is
  refused because it would be lost with the container. See [Run in a container](../getting-started/install-docker.md).
- **The list is empty but backups exist?** If the backup folder is in cloud storage, macOS may block access. The page
  then says *The backup folder cannot be read*. Start Bublex from the menu bar app or your own Terminal and allow
  access, or grant it in *System Settings → Privacy & Security → Files and Folders*.
- Files are named by date, for example `notes_2026-10-06.db`. A second backup on the same day replaces the first only
  after it passed the check.
- Old backups are removed by the retention period, but at least the 3 newest are always kept and nothing is deleted
  after a failed backup.
- The database runs in WAL mode: `notes.db-wal` and `notes.db-shm` next to it belong to it. Keep the database on a
  local disk, not on a network share or a synced folder.
- **Backup warnings.** The Today page and the bell warn you (*Needs attention*) when the newest backup is older than
  2 days or there is none yet, when the backup folder is on the same disk as the database, or when the backup before
  the last database update failed. Dismiss or snooze them like any other notification. Choose a folder on another disk
  or a cloud-synced folder to get rid of the same-disk warning.
- Restoring is not available through MCP on purpose: it stays a decision a person confirms.

### Restore from the command line

If Bublex does not start, stop the backend and run from the `backend` folder:

```bash
venv/bin/python scripts/restore_database.py \
  ../database/backups/notes_2026-10-06.db
# An encrypted backup
venv/bin/python scripts/restore_database.py \
  ../database/backups/notes_2026-10-06.db.enc
```

The script checks the backup first, keeps a safety copy and then swaps it in. `--check` only verifies. The passphrase
comes from `--passphrase-file`, `BUBLEX_BACKUP_PASSPHRASE`, the key file or a hidden prompt, never from the command
line. Afterwards rebuild the search index with `venv/bin/python scripts/reindex_embeddings.py` (`--missing-only`,
`--purge-orphans`).

## For API and MCP users

- REST: `/api/backup-settings` (including `POST …/restore`, `PUT …/encryption`, `GET …/folder-status`),
  `GET` / `PUT /api/attachment-storage`, `GET` / `POST /api/attachment-storage/move`,
  `GET /api/attachment-storage/orphans`.
- MCP: `bublex_list_backups` (read-only, `verify: true` checks plain backups), `bublex_get_attachment_storage`,
  `bublex_update_attachment_storage`, `bublex_get_doctor`. Restore and the passphrase are not available.
- `GET /api/backup-settings/restore/verify`: integrity_check plus database-versus-search-index note counts (read-only;
  the restore report contains the same result as `verification`).
- Feature flags: **Restore from the UI** (`backup_restore`, on), **Encrypted backups** (`backup_encryption`, off).
- The backed-up database is the one in `DATABASE_URL`; the key file location can be changed with `BACKUP_KEY_FILE`.
