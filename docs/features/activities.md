# Activities

Activities are the things you or the customer still have to do: send a proposal, book a workshop, check a sizing. The **Activities** page brings every activity of every account together, so you can see what is open, what is late and who owns it. You can also create and link activities from a note, but this page is where you sort and track them.

![Activities board with open, in progress and done columns](../assets/screenshots/activities.png)
*The Activities page with the example data: summary bubbles on top, activities grouped by due date.*

## How to use it

### Find what needs you

1. Open **Activities** in the dock.
2. The row of summary bubbles at the top shows **Overdue**, **Due this week**, **Open**, **In progress** and **Completed**. Click one to filter to it; click it again to clear the filter. The numbers follow your other filters.
3. Click an activity to open it. It opens in **read mode** first (also right after you create or save one). The linked notes are listed there; click one to open it. Press **Edit** to change the title, text, contacts or linked notes.

### Change status, owner or due date without editing

The activity window has a box at the top for the things you change most:

![The activity window: status, owner and due date change right there](../assets/screenshots/activity-quick.png)
*Status, owner and due date are saved as soon as you change them.*

- **Status**: click **Open**, **In progress**, **Completed** or **Cancelled**.
- **Owner**: click the field and pick one or more people.
- **Due date**: pick a date, or **×** to remove it.

Each change is saved at once; the bubbles next to the label show while it saves. If saving fails, the old value comes back and a message says so. On Home you can also drag an activity card to another column, see [Home](workspace-layouts.md#home).

### List or board

Switch between the two views in the header.

=== "List"
    One row per activity: a status circle (click to move it to the next status), the title, a short description, the due date in plain words (*Today*, *Tomorrow*, *5 days overdue*), the account and the linked notes. The owners are always shown on the right, or an amber **Unassigned** marker.

    **Group** the list by *Due date* (Overdue, Today, This week, Later, No due date, Done), *Status*, *Owner* or *Account*. With *Account* every account is its own stack, the one with the most open work first, open and in-progress activities on top and completed ones at the end of the stack. Each group can be folded; *Done* starts folded so open work is on top. Every date group sits in its own coloured panel, and the AI, calendar, archive and delete buttons of a card appear when you point at it.

    With **Group = None** and **Sort = My order** you can drag rows into your own order. The order is saved.

=== "Board"
    One column per status: **Open**, **In progress**, **Completed** and **Cancelled**. Drag a card to another column to change its status. Cards show the due date and the owners.

### Filter and search

The toolbar filters are remembered between sessions.

| Control | What it does |
| --- | --- |
| **Search** | Finds activities by title, description and owner names. All words must match. |
| **Owner** | Opens the person picker (below). Pick one or more people, or **Unassigned**. |
| **Account** | Pick one or more accounts. |
| **Group** | None, Due date (Overdue, Today, This week, Later, No due date, Done), Status, Owner or Account (list view). |
| **Sort** | *Manual order* (the order you dragged the cards into, only with Group: None), *Due date* (soonest first) or *Newest*. |
| **Archive done (N)** | Moves every completed and cancelled activity in the current list to the archive in one click. An *Undo* message lets you bring them back. |
| **Show archived** | Also lists archived activities. Off by default. |
| **Include private** | Also lists activities of [personal accounts](sensitive-notes.md). They sit in their own **Private** box at the end of every group (and of every board column), so you always see what is private. Off by default. |

![Activities with Include private: personal accounts in their own Private box](../assets/screenshots/activities-private.png)

Every active filter also shows as a removable chip under the toolbar (owner, account, status, due, search, archived). Click the **x** on a chip to remove that filter, or **Clear all**. **Save view** next to the chips stores the current filters, grouping and sort under a name; pick it again later from the same menu (the views are shared with the assistant, see below). The eye button masks account names for screen sharing (see [Privacy](sensitive-notes.md)).

### Calendar

Choose **Calendar** next to List and Board to see the activities by due date. **Week** shows a day per column with a row for whole-day activities and the timed ones in order of start time; **Month** shows the whole month. Use the arrows and **Today** to move. Click an activity to open it. Drag it to another day to change its due date (the time stays); a message offers **Undo**. The calendar uses the same filters as the list. Activities without a due date are not shown; a note under the grid says how many there are.

![Activities calendar: week view with whole-day and timed activities](../assets/screenshots/activities-calendar.png)

### Choosing people (the person picker)

The same picker is used everywhere you filter by person: the **Owner** filter here, the **People** filter in the **Filters** menu, and the calendar feed in Settings → Calendar.

- Type to search by **name or role** (for example "architect" or "sam").
- Click as many people as you like; the page updates at once.
- The role chips narrow the list to one role. **Select all shown** picks everyone in the list, so *role chip + Select all shown* picks a whole team. **Clear** empties the choice.
- When an account is chosen, **Only people on <account>** shows just its team.
- An item matches if it belongs to **any** of the chosen people.
- Keyboard: arrows to move, **Enter** to pick, **Esc** closes only the picker.

### Create or edit an activity

Click **New activity** (or **Add** in a note's Action items tile). The same editor is used to edit.

1. **Account** (required). Choose **No account · general activity** for work that belongs to no customer (see below).
2. **Title** (required). **Generate** writes a title from the description.
3. **Description**, with the same editor and keyboard shortcuts as notes, **AI rewrite** with a before/after view and **Undo rewrite**, and a **Record** button to dictate (see [Voice notes](voice-notes.md)).
4. **Status**: Open, In progress, Completed or Cancelled.
5. **Due date**: defaults to two days from now. Pick a date (or **Today**, **Tomorrow**, **Next week**, **Clear**). Leave **All day** ticked, or untick it to pick a **start** and an **end** time in 15-minute steps. A line under the pickers sums it up, for example *Wed 21 Oct, 10:00 to 11:30 (1 h 30 min)*.
6. **Show in my calendar** (on by default) decides whether the activity goes into the calendar feed and the `.ics` download. **Add to calendar** downloads it right away. See [Calendar](calendar.md).
7. **Assign to notes**: link the activity to notes of the account. Click a note to preview it; **Previous / Next** (or the arrow keys) step through the account's notes, **Assign** / **Unassign** changes the link.
8. **Owners** (people on your side) and **Customer contacts**. The account's team is listed for one-click assignment.
9. **Save** keeps the editor open; **Save & close** closes it.

Closing with unsaved changes asks **Keep editing**, **Discard changes** or **Save and close**. When you opened the activity from a note, closing takes you back to that note.

### Change the state in the list

Click the state next to an activity (for example **Open**) to get a small menu with Open, In progress, Completed and Cancelled. The round button on the left still moves to the next state with one click.

### Long lists

Every group shows its first 15 activities. **Show next 15** adds the next page, **Show all** lists the rest. When completed work piles up, use **Archive done** (like archiving a finished Trello column) and turn on **Show archived** when you need it again. Auto-archive of old completed activities in the admin settings does the same by itself.

### Select several activities

In the list view, click **Select** in the toolbar. A round box appears on every card.

1. Click the box to tick an activity. **Shift-click** ticks a range, **Cmd/Ctrl-click** a single card, **x** on a focused card toggles it.
2. The bar at the bottom shows the count and **Select all** (everything listed). Choose **Archive**, **Assign** or unassign a person, **Status**, **Due date** (or clear it) or **Move** to another account.
3. Archive shows **Undo**. Activities that cannot be changed are reported and stay selected.
4. **Esc** clears the selection.

One action takes at most 200 activities. The board view has no selection; use the list.

### Archive an activity

Archiving moves an activity out of the way without deleting it. It does not change the status.

- **Archive / Unarchive** is on the card, on the board card, in the editor and on the account page.
- Archived activities are hidden from lists, the board, the counters, the bell, the note tiles and statistics of open work. They never count as overdue.
- Turn on **Show archived** to see them again. In the list they sit in a folded **Archived** group at the end.

Old completed activities can also be archived for you. That is set in [Settings → Activities](../settings/activities.md).

### Let the AI draft a follow-up

On a note, the **Activity** button on the AI summary asks the model for a follow-up activity and opens it as a **draft**. Nothing is saved until you press **Save**. The draft has:

- a title and description in the language of the note,
- a due date the note names or implies (otherwise the note date if it is in the future, otherwise the usual default),
- the note's account, people and customer contacts, and a link to the note,
- if the note is linked to other notes (for example *blocked by* another note), the reason from that note, and a due date that is not before the activity it depends on.

If the model is not available, a plain draft *Follow up: <note title>* opens instead, so this always works.

To find every promise in a note at once, use [Promises](promises.md).

## Activities that repeat

For a weekly call or a monthly report, let Bublex create the activity for you.

![The Recurring activities window with templates and their next dates](../assets/screenshots/activities-recurring.png)
*What repeats, how often, and when the next activity comes.*

1. Open **Activities** and click **Recurring**.
2. Click **New recurring activity**, type a title and choose the account.
3. Choose under **Repeat** how often: every day, week, two weeks, month or three months. **First on** is the first date; the weekday or the day of the month comes from it.
4. Click **Save**.

On each date Bublex adds a normal activity that is due that day. The buttons in the list **pause** (and resume), **edit** and **delete** a recurring activity. Activities it already created always stay.

- Activities are created at 06:00, or when Bublex starts later that day. If Bublex was off for some time, you get one activity, not one for every missed date, and the rhythm stays the same.
- The 29th, 30th or 31st falls on the last day of a shorter month.
- A pause skips its dates. Archived accounts get no new activities.
- The account of a recurring activity cannot be changed: delete it and add it to the other account.

## Good to know

- **Activities without an account** are stored on a built-in account called **General Activities**. It is created on first use and is left out of per-account statistics, so general work does not distort customer numbers.
- **Every number has its word.** The Activities badge and the line under the page title say what they count: for example **50 open across 20 accounts · 15 overdue · 30 archived**. *Open* means open or in progress and not archived; *overdue* is open and due before today; *archived* is counted separately and never inside *open*. The chip next to the title (**80 shown**) only counts the rows listed below, so it changes with your filters and with *Show archived*. The numbers on the dock badge, the page, the statistics and the MCP tools come from one definition on the server, so they always agree. The *Today* badge is a different thing: it counts what needs attention (overdue or due today, quiet accounts, search index), so it is not the number of open activities.
- The red badge on an account in the accounts list counts its open and in-progress activities that are not archived.
- Archiving does not change *Updated*, so an archived old activity does not look new in the [Manager report](manager-report.md).
- The account page and the account panel show **You owe / They owe** and a *Waiting on customer* filter, see [Promises](promises.md).

## Keyboard

Click an activity or `Tab` into the list, then `j` / `k` move the highlight, `Enter` opens the activity and `e` edits it. `Cmd/Ctrl+K` offers **New activity**. All shortcuts: press `?`, or see [Home and workspace](workspace-layouts.md#command-palette-and-keyboard-shortcuts).

## For API and MCP users

- `GET /api/action-items/counts` returns the shared numbers (`open`, `in_progress`, `completed`, `cancelled`, `active`, `archived`, `total`, `overdue`, `due_today`, `due_soon`, `open_accounts`); optional `account_id`, `include_private`. `bublex_list_action_items` returns the same `counts` for its scope next to the rows.
- `GET /api/action-items` with `assigned_person_id=3` or `person_ids=3,4` (any of them), `include_archived=true` or `archived=true`. `PUT /api/action-items/{id}/archive` and `/unarchive`, or `is_archived` on update.
- Bulk: `POST /api/action-items/bulk` with `{"ids": [...], "action": "archive" | "unarchive" | "set_status" | "set_due_date" | "assign_person" | "unassign_person" | "move", "status", "due_date", "person_id", "account_id", "dry_run"}`: up to 200, one transaction, a result per id, optional `Idempotency-Key`. `POST /api/accounts/bulk` archives or restores accounts (`archive` / `restore`). MCP: `bublex_bulk_update_action_items`.
- Activities without an account: leave out `account_id` (or send `null`) on `POST /api/action-items`. `GET /api/action-items/default-account` returns that account; its `id` is `null` until the first such activity creates it. Rename it with `DEFAULT_ACTIVITY_ACCOUNT_NAME`.
- `POST /api/ai/suggest-activity` with `{"note_id": …}` returns a draft and saves nothing (feature *AI activity from note*, on).
- Conflicts: send the `updated_at` you loaded as `expected_updated_at` in the body of `PUT /api/action-items/{id}`. If the activity changed since, the answer is `409` with `detail = {code: "edit_conflict", message, current_updated_at, current}` and nothing is changed; without the field the last write wins. The activity editor does this for you and shows **This was changed elsewhere** with **Reload** (take the newer version), **Keep my version** (overwrite) and **Cancel**. `bublex_update_action_item` takes the same optional `expected_updated_at` and answers a conflict as an error result (`isError`) with `current_updated_at`.
- Recurring templates: `/api/recurring-action-items` (`is_active: false` pauses, `is_archived` via `PATCH`). Weekly rhythms use the weekday of `next_generation_date`, monthly and quarterly ones `recurrence_day` (1 to 31; left out: the day of the first date, or of the date you change it to).
- Saved views: scope `activities` with `person_ids`, `account_ids`, `statuses`, `due`, `search`, `show_archived`, `order_by`, `group_by` via `/api/saved-views` or `bublex_create_saved_view`. Moving an activity in the calendar uses `PUT /api/action-items/{id}` with `due_date`.
- MCP: `bublex_list_action_items`, `bublex_create_action_item`, `bublex_update_action_item` (`due_time`, `due_end_time`, `include_in_calendar`, `is_archived`), `bublex_delete_action_item`, and the `bublex_*_recurring_action_item(s)` tools. See [MCP service](mcp-service.md).
