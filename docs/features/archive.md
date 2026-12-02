# Archive and restore

Accounts end, colleagues move on, contacts change jobs. Instead of deleting, **archive** them: they disappear from your daily views but nothing is lost, and **Restore** brings them back exactly as they were. Permanent delete is still there, as a deliberate second choice.

![Archive: restore archived accounts, notes and more](../assets/screenshots/settings-archive.png)
*Settings → Archive lists everything you archived, with Restore and permanent delete.*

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

### Restore

1. Open **Settings → Archive**.
2. Find the item: accounts, clusters, people, customer contacts, notes and activities are listed.
3. Click **Restore**, or **Delete permanently** if you really want it gone.

## Good to know

- An archived account is hidden everywhere: lists, Home, health, Today and the bell, Clean-up, statistics, products, week in review, the manager report, search and AI answers, the Activities page, the calendar feed and the pipeline. Its notes, activities and opportunities are not changed, which is why Restore is exact.
- Archived **people and customer contacts** leave the pickers and filters, but stay on existing notes and activities, greyed with an *archived* label.
- An archived **cluster** stops grouping its accounts until you restore it.
- Activities can also be archived automatically when they are completed; see [Activities settings](../settings/activities.md).
- No setup is needed: archive works out of the box.

## For API and MCP users

- `archived_at` on accounts, people, customer contacts and clusters.
- `POST /api/{accounts|persons|customers|clusters}/{id}/archive` and `/restore`; lists take `include_archived` and `archived_only`; activities and opportunities take `include_archived_accounts`.
- `GET /api/accounts/{id}/impact` (the numbers for the dialog), `POST /api/accounts/{id}/purge-content`, `GET /api/archive` (everything archived, including notes and activities).
- MCP: `bublex_archive`, `bublex_restore`, `bublex_get_account_impact`, and `include_archived` on list and find tools. Removing an account's content is only possible in the app.
