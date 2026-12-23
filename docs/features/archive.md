# Archive and restore

Accounts end, colleagues move on, contacts change jobs. Instead of deleting, **archive** them: they disappear from your daily views but nothing is lost, and **Restore** brings them back exactly as they were. Permanent delete is still there, as a deliberate second choice.

![Archive: archived notes by month, with tabs, filters and Restore](../assets/screenshots/settings-archive.png)
*Settings → Archive: one tab per kind with its count, a filter bar, and the rows grouped by month.*

## How to use it

### Archive something

1. Open the account, cluster, person or customer contact (or its row in Settings).
2. Click **Archive**. It is the first choice; **Delete permanently** is the second, red one.
3. A message with **Undo** appears for a few seconds.

Notes and activities are archived from their own **…** menu, the editor, or several at once with **Select → Archive n** in the notes list.

### What happens when you archive an account

The account dialog (account page → **Details → Archive or delete…**, or Settings → Accounts) offers three choices and shows the real numbers for each:

| | Archive | Archive and remove its content | Delete permanently |
| --- | --- | --- | --- |
| The account | Hidden from lists, Home, Today, search, AI, statistics and reports | Kept, archived | Gone |
| Its notes, activities, opportunities, files | Kept unchanged, hidden with the account | **Deleted** | **Deleted** |
| Its team and customer contacts | Kept | Kept | Links removed (the people and contacts themselves stay) |
| Restore | Exact: everything comes back | The account with team and contacts comes back, the content does not | Not possible |

*Archive and remove its content* only works on an archived account. It and *Delete permanently* ask you to type the account's exact name. Before content is removed, Bublex writes a copy of the whole database into your backup folder (or next to the database), and the dialog says where.

### Find something in the archive

The archive can hold thousands of notes and activities, so it shows one kind at a time.

1. Open **Settings → Archive**.
2. Pick a tab: **Notes**, **Activities**, **Accounts**, **People**, **Customer contacts** or **Groups**. Each tab shows how many rows it holds.
3. Narrow the list with the filter bar:
    - **Search** looks in titles and account names (never in the text of a note).
    - **All accounts** limits notes and activities to one account; the menu shows how many rows each account has.
    - **Any time** picks a year or a month.
    - On **Activities**: **By you** or **Automatically** (archived by the auto-archive job).
    - On **Notes**: leave out sensitive notes, or show only them.
    - **Newest first**, **Oldest first** or **A–Z**.
    - **Include private** adds personal accounts, which are left out like everywhere else.
4. The rows come in pages of 50. The month headers stay at the top while you scroll and show how many rows the month has; click a month to fold it. **Show 50 more** at the end loads the next page.

**Clear filters** puts everything back.

### Restore

1. Find the row and point at it: **Restore** and the bin appear.
2. Click **Restore**. A message with **Undo** appears for a few seconds.
3. For an account, **Remove…** opens the account dialog (remove its content or delete it permanently).

### Restore or delete many at once

![Archive: archived activities by month, three selected to restore or delete](../assets/screenshots/settings-archive-select.png)
*Tick notes or activities; the bar at the bottom restores or deletes them in one go.*

1. On **Notes** or **Activities**, tick the rows. The box next to a month ticks the rows of that month you have loaded; **Select all** in the bar ticks every loaded row.
2. Click **Restore** in the bar. A message with **Undo** archives them again.
3. Or click **Delete permanently**. Bublex asks first; this cannot be undone.

Accounts, people, customer contacts and groups are restored one at a time.

### Recently deleted

Deleting a note is final, unless you switch on **Recently deleted notes** (Settings → Admin → Features). Then a deleted note goes to a list of its own first, complete with its text, versions, files, links, people, tags and pin.

![Archive: the Recently deleted tab with deleted notes](../assets/screenshots/settings-recently-deleted.png)
*Settings → Archive → Recently deleted: bring notes back or delete them for good.*

1. Open a note and choose **… → Delete**. The note disappears, and a message with **Undo** appears for a few seconds.
2. Later, open **Settings → Archive → Recently deleted**. Notes are grouped by the month you deleted them; the search and the filters work as on the other tabs.
3. Click **Restore** to put a note back where it was, or the bin to delete it for good. Tick several notes to do it in one go.
4. **Delete all…** empties the list. With a filter set, it deletes only the notes that match. Bublex asks first and says how many.

A deleted note is hidden everywhere else: lists, search, AI answers, statistics, reports, exports and assistants.

## Good to know

- An archived account is hidden everywhere: lists, Home, health, Today and the bell, Clean-up, statistics, products, week in review, the manager report, search and AI answers, the Activities page, the calendar feed and the pipeline. Its notes, activities and opportunities are not changed, which is why Restore is exact.
- Archived **people and customer contacts** leave the pickers and filters, but stay on existing notes and activities, greyed with an *archived* label.
- An archived **cluster** stops grouping its accounts until you restore it.
- Activities can also be archived automatically when they are completed; see [Activities settings](../settings/activities.md).
- No setup is needed: archive works out of the box.
- **Which date a row shows.** Accounts, people, contacts, groups and activities show when they were archived. Bublex does not record when a *note* was archived, so a note shows its **last change** and is grouped by it; the row says *Last changed*. Activities archived before the archive date was recorded show their last change the same way.
- Deleting many notes or activities at once cleans up exactly like deleting one: their files, versions, note links and links to opportunities go with them. The import record of an account import is never deleted; it is reported and skipped.
- Sensitive notes show their title only, here and in the MCP tool.
- **Nothing leaves Recently deleted by itself.** Until you delete a note for good, it still counts for the [free note limit](../settings/sponsorship.md#how-the-limit-counts), and backups contain it.
- Notes only: activities, people and groups are still deleted at once. So are the originals of a merge when you choose to delete them, and notes you delete from the archive.
- Deleting an account, or its content, also removes its notes in Recently deleted. Merging two accounts moves them along.
- When you switch the feature off, notes already in Recently deleted stay there until you restore or delete them.

## For API and MCP users

- `archived_at` on accounts, people, customer contacts and clusters.
- `POST /api/{accounts|persons|customers|clusters}/{id}/archive` and `/restore`; lists take `include_archived` and `archived_only`; activities and opportunities take `include_archived_accounts`.
- `GET /api/accounts/{id}/impact` (the numbers for the dialog), `POST /api/accounts/{id}/purge-content`.
- `GET /api/archive?kind=notes|activities|accounts|people|contacts|clusters` with `q`, `account_id`, `from`, `to` (`YYYY-MM-DD`, inclusive), `tz_offset` (minutes east of UTC), `source=auto|manual` (activities), `sensitive=only|hide` (notes), `include_private`, `sort=recent|oldest|name`, `offset`, `limit` (at most 200). The answer has `items`, `total`, `has_more`, `counts` per kind and `facets` (months, accounts, sources). Each row has `date` and `date_kind` (`archived` or `changed`).
- `GET /api/archive/counts`; `GET /api/archive` without `kind` still returns everything in one answer (no longer capped at 500 notes and 500 activities).
- `POST /api/archive/delete` with `{"kind": "notes" | "activities", "ids": [...]}` (at most 200, archived rows only) deletes permanently and answers one result per id. Bulk restore uses `POST /api/notes/bulk` and `POST /api/action-items/bulk` with `"action": "unarchive"`.
- Recently deleted (feature flag `recently_deleted`, off by default): `DELETE /api/notes/{id}` follows the flag; `?permanent=false` always keeps the note restorable, `?permanent=true` deletes it for good, also from Recently deleted. `POST /api/notes/restore` with `{"ids": [...]}` (at most 200) brings notes back. `GET /api/archive?kind=deleted` lists them (`date_kind` is `deleted`), `counts.deleted` is their number and not part of `counts.total`, and `POST /api/archive/delete` takes `"kind": "deleted"`. In MCP, `bublex_delete_note` takes `permanent` and answers `recently_deleted`, `bublex_restore` takes `kind: note`, and `bublex_list_archive` takes `kind: deleted`.
- MCP: `bublex_list_archive` (the same filters: `kind`, `query`, `account_id`, `from`, `to`, `archived_by`, `include_private`, paged with `skip` and `limit`; without `kind` only the counts), `bublex_archive`, `bublex_restore`, `bublex_get_account_impact`, and `include_archived` on list and find tools. Removing an account's content and deleting in bulk from the archive are only possible in the app.
