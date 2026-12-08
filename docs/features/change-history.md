# Change history

Bublex keeps a log of what changed and when: who renamed an account, who moved an opportunity to another stage, which activity was archived, and whether it was you in the app, an assistant over MCP, the in-app assistant, an import or a background job.

## What it is for

When something looks different from yesterday you can see what happened, with the old and the new value. Nothing in it can be edited. It does not replace the version history of a note: note text has its own versions.

## How to use it

1. Open an **account**, an **opportunity** or an **activity**.
2. Click **History** (in the top row of the account page, next to the opportunity title, and in the activity window next to *Edit*).
3. A small window lists the changes, newest first: what was done, the source (*App*, *MCP*, *Assistant*, *Import*, *System*), the time and one line per changed field, for example `Stage: qualify → propose`.
4. On an account the list also shows changes to its activities, opportunities and notes.
5. Press **Esc** or click outside to close it.

## Good to know

- **What is recorded**: create, change, archive, restore and delete of accounts, activities, opportunities, people and customer contacts. For notes only create, archive, restore and delete are recorded, never the text.
- **Sensitive notes** appear as *(sensitive note)* without title or text. [Sensitive notes](sensitive-notes.md) never leak through the history.
- Long values are cut at 200 characters.
- The history starts when you upgrade; earlier changes are not reconstructed.
- **Retention**: entries are kept for 365 days. Once a day older entries are removed; the number removed is written to the log and as one *Removed N events* entry (`history` type). Set `BUBLEX_HISTORY_DAYS` to keep them longer or shorter.
- **Switch off**: Settings → Admin & features → **Change history** stops writing new entries; existing ones stay readable.
- Personal accounts are left out of lists that span accounts unless **Include private** is on (MCP: `include_private`).

## For API and MCP users

- `GET /api/history?entity_type=&entity_id=&account_id=&since=&action=&source=&include_private=&limit=` returns `{total, count, events}`; each event has `entity_type`, `entity_id`, `account_id`, `label`, `action`, `changed_fields` (`{field: [old, new]}`), `source`, `created_at`.
- MCP: `bublex_get_history` with the same filters. Rows are compact (field list and a short change text); `compact=false` returns the old and new values per field.
