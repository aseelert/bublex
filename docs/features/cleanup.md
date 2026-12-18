# Clean-up

Over time, data gets untidy: a note without people, a contact without an e-mail address, an activity that is weeks overdue. The **Clean-up** page lists what is incomplete, most important first, and lets you fix it right where it is listed: one row at a time, or many rows at once.

![Clean-up page: the groups on the left, the open group with search, account filter and the first 20 findings](../assets/screenshots/cleanup.png)
*Clean-up: one group at a time, with search, account filter and Show more.*

## How to use it

1. Open it with **Clean-up · N** in the header of the [Today](today-and-notifications.md) page, or from Settings.
2. The list on the left shows the groups, most important first, each with the number of findings:
    - overdue activities,
    - notes without people,
    - customer contacts without a title or e-mail address,
    - possible duplicate contacts (same e-mail or same name),
    - opportunities that no note refers to,
    - Salesforce links without a stage,
    - files whose text could not be read,
    - colleagues without a job title (low priority).
3. Click a group to open it. Only groups with findings are listed.
4. Narrow a long group down:
    - **Search** finds words in the title, the account name and the detail line.
    - **All accounts** picks one account; the number next to each account says how many findings it has.
    - **Group by account** sorts the rows by account and puts a heading with the count above each account.
5. The page shows 20 rows. **Show 20 more** adds the next ones; the line at the bottom says how many are shown (*Showing 40 of 315*).
6. Fix a row in place: add a person, fill in a title or e-mail, link a note or archive the opportunity, pick a stage, or mark an activity **Done** / move it **+1 week**. **Open in Salesforce** is offered next to Salesforce links without a stage and opportunities without a note. A fixed row slides away and the counts follow.

## Fix many rows at once

![Overdue activities grouped by account, three rows selected and the bar with Done, +1 week, Archive and Ignore](../assets/screenshots/cleanup-bulk.png)
*Select rows, then choose what to do with all of them in the bar at the bottom.*

1. Tick the box in front of a row. Hold **Shift** and tick another one to select every row in between. The box above the list (or **Select shown** in the bar) selects every row shown; a box next to an account heading selects that account's rows.
2. **Select all 315** in the bar loads the rest of the group (with your search and account filter) and selects every finding.
3. Choose the action in the bar:
    - **Overdue activities:** **Done**, **+1 week** (due one week from today) or **Archive**.
    - **Notes without people:** **Add person** adds one colleague to every selected note.
    - **Every group:** **Ignore**.
4. When more than 20 rows are selected, Bublex asks first. Afterwards a message offers **Undo**: it puts every row back as it was (status, due date, archive, person).

Press **Esc** or the **X** in the bar to clear the selection.

## Ignore a finding

**Ignore** (the crossed-out eye on a row, or in the bar) hides findings you do not want to fix; the counts leave them out. **Ignored (N)** in the toolbar of the group lists them again, with **Stop ignoring** per row or for the selected rows.

## Good to know

- The list is calculated live each time you open the page or click **Refresh**; nothing is stored.
- *Ignore* is remembered in this browser only. The Mac app and another browser have their own list.
- Personal and archived accounts are left out, unless you switch on **Include private**.
- Sensitive notes show their title only, never their text.
- The open group is part of the address (`/cleanup?group=overdue_activities`), so a link opens that group.

## For API and MCP users

- `GET /api/cleanup` with `group`, `limit`, `offset`, `q`, `account_id`, `sort` (`default` or `account`) and `include_private`. Read only. Each group has `total`, `count` (matching the filters), `truncated` and, for one `group`, `accounts`.
- `POST /api/cleanup` takes the same in a JSON body, plus `ignored` (keys `<group>:<type>:<id>`) and `ignored_only`. Also read only.
- The bulk changes use `POST /api/action-items/bulk` and `POST /api/notes/bulk`.
- MCP: `bublex_get_cleanup` (with `offset`, `search`, `account_id`, `sort`); fix the findings with the normal update tools.
- No feature flag, no database change.
