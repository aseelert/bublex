# Saved views

A saved view is a named set of filters for the accounts list. Instead of choosing the same people and search every morning, set them once, give the combination a name, and bring it back with one click.

![Notes workspace: accounts, notes, the open note and its context](../assets/screenshots/home-notes.png)
*The accounts list on the left follows the filters and saved views from the Filters menu in the dock.*

## How to use it

Open **Filters** in the dock (or the top bar in Insights). **Saved views** is below the switches.

| You want to… | Do this |
| --- | --- |
| Save the current filters | Set the filters (people, *Only with notes*, the search text), type a name under *Saved views* and click **Save view**. |
| Apply a view | Click its name. The accounts list changes at once; the matching view is highlighted. |
| Rename a view | Click the pencil, type the new name, press Enter. |
| Delete a view | Click the bin. Only the view is removed, never notes or accounts. |

**Choosing people.** The People filter opens a picker: search by name or role, click as many people as you like, use the role chips with **Select all shown** to pick a whole team, and **Clear** to start over. Accounts of *any* of the chosen people are shown.

## Good to know

- A view remembers the **people**, the **search text** and **Only with notes**.
- *Mask account names* is deliberately not part of a view, so applying a view never reveals names during a screen share.
- If a person in a view was deleted, the view simply ignores that person.
- Names are unique (ignoring case) and up to 80 characters long.
- Views are stored in Bublex, not in the browser, so they work in every browser and are part of your backup.
- Filter presets from older versions that were kept in the browser are copied to Bublex once, automatically, without creating duplicates.

## For API and MCP users

- REST: `GET/POST /api/saved-views`, `GET/PUT/DELETE /api/saved-views/{id}`, `POST /api/saved-views/import`. Scopes are `accounts` (the Filters menu), `notes` and `activities`. The filters of an `accounts` view are `person_ids`, `search` and `only_with_notes` (older views with a single `person_id` still work). The filters of an `activities` view are `person_ids` (`-1` = Unassigned), `account_ids`, `statuses`, `due` (`overdue` or `week`), `search`, `show_archived`, `order_by` and `group_by`; the Activities page saves them with **Save view**.
- MCP: `bublex_list_saved_views`, `bublex_create_saved_view` (returns the existing view with `created: false` when the name is taken), `bublex_update_saved_view`, `bublex_delete_saved_view`.
