# Today and the bell

The **Today** page answers one question: *what needs me now?* It collects late and upcoming activities, accounts that have gone quiet, opportunities nobody has checked for a while, and notes that did not make it into the search index. Work these items off right on the page. (The separate bell was removed from the dock; it only appears when the *Today digest* flag is off.) Everything is calculated on your computer from your own data.

![The Today page with the example data](../assets/screenshots/today.png)
*Today: overdue, due this week, quiet accounts and stale opportunities.*

## How to use it

1. Open **Today** in the dock. The page greets you with the date and how many things are waiting.
2. One summary bubble per section shows its count. Click a bubble to jump to the section.
3. Each item is one line. Click the title to open the activity, account, opportunity or note.
4. Work the list off:
    - The **round check** on the left marks an activity as done (hover text: *Mark done*).
    - The **clock** opens a small menu: **1 day**, **1 week**, **1 month**, **Until I undo**, or a date of your choice (pick it and click **Until**). The line comes back by itself when the time is up and it is still true. *Until I undo* keeps it hidden until you restore it under **Dismissed & snoozed**; a stale account also comes back on its own as soon as it has new activity.
    - **X** dismisses the line.
    The buttons appear when you point at a line or move to it with the keyboard.
5. Each section shows six items first. **Show all** lists the rest, **Show fewer** folds it again.

**Dismiss all** (top right, and in the bell) dismisses everything shown and shows a toast *Dismissed N notifications* with **Undo** for ten seconds: one click brings all of them back. Every dismiss and snooze offers **Undo** as well, and **Dismissed & snoozed** lists them again with a **Restore** button.

### What is listed

| Section | What shows up | Default rule |
| --- | --- | --- |
| **Overdue** | Open or in-progress activities past their due date | Always |
| **Due this week** | Open activities due soon | Due within **7 days** |
| **Quiet accounts** (the hint reads *No activity for a while*) | Accounts where nothing happened for a while | No activity for more than **30 days** |
| **Stale opportunities** | Open opportunities nobody checked | Not checked for more than **14 days**, or never |
| **Needs attention** | Notes whose search indexing failed, or notes waiting while nothing is being indexed | Always |
| **For your information** | For example "N completed activities were archived automatically today" | Always |

Change the three limits in [Settings → Activities](../settings/activities.md).

### The bell (only without Today)

With the *Today digest* flag on, there is no bell: the **Today** icon carries the badge. The text below describes the bell used when the flag is off.

![The bell with what needs attention](../assets/screenshots/notifications.png)
*The bell lists only what needs action, with snooze and dismiss.*

The bell shows only errors and warnings: overdue, due today, stale and index problems. The red number counts those. Information lines stay on the Today page. **Open Today** takes you to the full page. The bell checks for news every 5 minutes, but not while the browser tab is hidden.

The number on the **Today** icon counts these errors and warnings, not your open activities (hover it for the wording). The Activities icon counts open activities; the two numbers are different on purpose.

The **Today** card on the Home board shows only the counts and an **Open** link.

![The clock menu: 1 day, 1 week, 1 month, Until I undo or a date](../assets/screenshots/today-snooze.png)
*The snooze menu on a line of Today.*

![Today in dark mode](../assets/screenshots/today-dark.png)
*Today in dark mode.*

## Good to know

- **Dismissed stays dismissed.** What you dismiss or snooze is stored in Bublex, not in the browser. It stays gone after a reload, in another browser and tomorrow. A line only comes back when something really new happens:

    | Item | It comes back when… |
    | --- | --- |
    | Overdue activity | its due date changes |
    | Activity due today or soon | it becomes overdue |
    | Quiet account | it gets new activity and later goes quiet again |
    | Stale opportunity | it is checked and later goes stale again |
    | Index problem | you restore it |

    Dismissals older than **90 days** are forgotten. If the item is still true, it shows up again. Nothing in your data is changed by this.

- An account counts as quiet only when **nothing** happened on it: no new or updated note, no activity created, changed or completed, no opportunity created, changed or checked. See [Account health](account-health.md).
- The built-in *General Activities* account, accounts without notes and archived notes are ignored for quiet accounts.
- A stale opportunity leaves the list when you set **Last checked** to today, for example in the [pipeline review](opportunities.md).
- Sensitive notes appear with their **title only**.
- Archived, completed and cancelled activities never appear.
- Activities of a [personal account](sensitive-notes.md) appear masked as *Private activity*; the eye shows one for this session.
- **Clean-up · N** in the header opens the [Clean-up](cleanup.md) page for incomplete data.

### Desktop notifications (Mac app)

The [Bublex Mac app](../getting-started/install-macos.md#the-bublex-mac-app) can show the same items as native macOS notifications.

1. Open Bublex once with the Mac app and allow notifications when macOS asks.
2. Click the Bublex icon in the menu bar. **Desktop Notifications** shows **Notifications: on** (the default) or **off**; click it to switch. **Test notification** sends one right away, also in quiet hours.
3. In the app's **Settings, General** set the quiet hours (default 22:00 to 07:00; the same start and end hour turns them off) and how many titles one notification may list (default 5, then "+ N more").
4. Click a notification: one item opens its account or opportunity, several open Today.
5. **Settings, General** also shows whether macOS allows Bublex notifications and when the app last checked, with the result. Nothing shows up? See [No notifications?](../getting-started/install-macos.md#no-notifications).

Good to know:

- While the app runs it checks every 15 minutes and posts **one grouped notification** for items it has not announced yet. An item is announced once; it comes back only when its key changes (see above).
- Overdue and due activities, quiet accounts, stale opportunities and (when your backup is old) the backup warning are announced. Index problems and update notices stay in the bell.
- An item counts as announced only when macOS took the notification. Without the permission the items wait and come with the first check after you allowed notifications.
- Dismissed and snoozed items are not announced. Only titles are shown; sensitive notes never show content, and an activity of a personal account shows as *Private activity*, as on the Today page.
- The app reads the digest on your own computer (`localhost`) only. Nothing is sent anywhere. Nothing is checked while the app is closed or the backend is stopped, and nothing is announced when the Today digest is switched off.

### Switching it off

**Settings → Admin → Features → Today digest** (on by default). When off, the Today link disappears and the bell goes back to a simple list of due dates that forgets dismissals on reload.

## For API and MCP users

`GET /api/notifications` and `bublex_get_notifications` add `counts.activities` (open, overdue, due today, due soon, archived, ...) from the same definition as `GET /api/action-items/counts`.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/notifications` | The feed. Filters: `status` (`active`, `snoozed`, `dismissed`, `all`), `kind`, `severity`, `account_id`, `include_new_notes`, `limit` |
| `POST /api/notifications/dismiss` | `{"keys": [...]}` or `{"all": true, "kinds": [...], "account_id": 5}` |
| `POST /api/notifications/snooze` | `{"keys": [...], "days": 1}` (1 to 3650; the UI sends 3650 for *Until I undo*) |
| `POST /api/notifications/restore` | `{"keys": [...]}` |

Kinds: `activity_overdue`, `activity_due_today`, `activity_due_soon`, `account_stale`, `opportunity_stale`, `index_failed`, `index_pending`, `backup_stale`, `update_available`, `auto_archived`, `new_notes`. `backup_stale` (warning, listed under *Needs attention*) covers an old or missing backup, a backup folder on the database's own disk and a failed backup before a database update; its keys are `backup:stale:<date of the newest backup>`, `backup:same_disk:v1` and `backup:premigration:<time>`, so a dismissed warning returns only when the situation changes. Each row has a stable `key` that contains the state that caused it (for example `activity:12:overdue:2026-10-01`), plus `kind`, `severity`, `title`, `entity_type`, `entity_id` and `account_id`. The thresholds are part of `GET`/`PUT /api/activity-settings`.

MCP: `bublex_get_notifications`, `bublex_dismiss_notification`, `bublex_snooze_notification`, `bublex_restore_notification`. Feature flag `today_digest`, default on; the endpoints answer `403` when it is off.
