# Move Bublex to another folder

Move your data, your backups or all of Bublex to another folder or drive on the same computer. You stay in the app, and the old files are kept until you delete them.

![Settings, Admin: Move to another folder](../assets/screenshots/move-data.png)
*Settings → Admin → Status, at the end of the page.*

## Move the data or the backups

1. Open **Settings → Admin** and scroll to **Move to another folder**.
2. Choose what to move:

    | Choice | What it takes along |
    |---|---|
    | **Everything** | Database, search index, attachments and backups |
    | **Only the data** | Database, search index and attachments. Backups stay, and new ones still go to the same place |
    | **Only the backups** | The backup files. New backups go to the new folder too |

3. Type the new folder or click **Browse**. If it already holds other files, the data goes into a folder `Bublex` inside it. The line below shows the size and the free space. Nothing has changed yet.
4. Click **Move…** and confirm.

Bublex copies while it runs, pauses for a moment for the database, checks every file and then uses the new folder. No restart is needed. The last window names the old folder and what you can delete there.

**Good to know**

- **Nothing is deleted.** Delete only the names the last window shows. The small file `data-location` in the default folder must stay: it tells Bublex where your data is.
- **If something goes wrong** (disk full, drive pulled out), Bublex keeps using the old folder and says why.
- **Is there already a Bublex database in the new folder?** You are asked first. It is then set aside in a folder `previous-data-…`, not overwritten. You see this when you move back to an earlier place.
- **An attachment folder** you chose outside the data folder stays where it is.
- **Cloud folders** are fine for backups, but not for the live database. The card warns you.
- **In a container**, or when `BUBLEX_DATA_DIR`, `DATABASE_URL` or `MILVUS_DATA_PATH` is set, the data folder is set outside the app. Stop Bublex, copy the folder, change the volume or the variable, and start again.

## Move the program folder

For an install from GitHub, one command moves the whole folder, with the data when it is inside:

```bash
./scripts/bublex.sh move ~/Apps/Bublex
```

It stops Bublex, moves the folder, corrects the places that name the old folder, starts Bublex there and compares the number of notes. On another drive it copies instead and leaves the old folder as it is. A folder that exists already gets the program as a folder inside it.

Afterwards:

- **Mac app:** choose the new folder in its **Preferences → Project**.
- **Homebrew:** the program stays where Homebrew puts it. Move only the data, as above.

## Move to a new computer

Install Bublex there and choose [Restore an existing database](../getting-started/starter-databases.md#restore-an-existing-database) at the first start.

## For developers

| Endpoint | What it does |
|---|---|
| `POST /api/setup/move/check` | `{"what": "everything", "folder": "/Volumes/Work/Bublex"}` (`everything`, `data` or `backups`): folder that would be used, size, free space, what stays, `existing`, `error`. Changes nothing |
| `POST /api/setup/move` | The same plus `"confirm": true`, and `"set_aside_existing": true` when a database is there. Runs in the background |
| `GET /api/setup/move` | `state` (`idle`, `running`, `done`, `failed`), step, files done, old and new folder, `old_copy` |

Not available through MCP: where your data lives is your decision. `bublex_get_storage_info` shows the folders in use.
