# Activities settings

**Settings → Activities** controls two things that run in the background: the **auto-archive** that tidies away
finished activities, and the **limits** behind the [Today page and the bell](../features/today-and-notifications.md)
(when an account counts as quiet, when an opportunity is stale, how far ahead "due soon" looks).

![Settings, Activities: auto-archive and the Today thresholds](../assets/screenshots/settings-activities.png)
*Settings → Activities: auto-archive rules, the last run, and the Today limits.*

## Auto-archive of completed activities

Finished activities pile up. Bublex archives old **completed** ones for you. This is **on by default**, after **90
days**, counted from the day the activity was completed.

### How it works

- Every activity records **Completed on** when its status becomes *Completed* (in the editor, on a card, by dragging on
  the board or through MCP). The date is cleared when it leaves *Completed*, and editing a finished activity does not
  move it. The date shows on the card and in the editor.
- Once a day (after the nightly backup, default 03:30) and once when Bublex starts, every activity completed more than
  the set number of days ago is archived.
- **Never touched:** open and in-progress activities, activities you archived yourself, activities you restored, and
  recurring templates. Archiving never changes the status or the *Updated* date.

### The settings

| Setting | What it does |
| --- | --- |
| **Auto-archive** | Switch the daily run on or off. |
| **Days after completion** | How long a completed activity stays visible (minimum 7). |
| **Also archive cancelled activities** | Off by default. Cancelled activities have no completion date, so their last change is used. |
| **Eligible now** | A live line: *N completed activities are currently eligible*. |
| **Run now** | Runs it at once, even when the daily run is off. |
| **Last run** | When it last ran and how many activities it archived. |
| **Restore all auto-archived** | Unarchives every auto-archived activity and keeps them from being archived again. Activities you archived yourself stay archived. |

### Bring one back

Auto-archived activities show **Auto-archived** with the date when you turn on *Show archived* on the Activities page.
**Unarchive** works like for any archived activity, and marks it so the next run leaves it alone. Reopening and
completing it again starts a fresh clock.

!!! warning "First run on an existing database"
    Because auto-archive is on by default, the first run after an upgrade can archive many old completed activities
    at once. Older activities have no recorded completion date, so their last edit date is used instead. Check
    **Last run**: if it archived more than you want, click **Restore all auto-archived** (they will not be archived
    again) or switch auto-archive off.

## Today and notification limits

| Setting | Default | Meaning |
| --- | --- | --- |
| **Stale account after** | 30 days | An account with no activity of any kind for this long is listed as quiet on Today and colours its health. |
| **Stale opportunity after** | 14 days | An open opportunity not checked for this long is *stale*: Today, the bell, the dock badge and the pipeline review use it. |
| **Due soon window** | 7 days | Open activities due within this window appear under *Due this week*. |

An account can have its own rhythm (*Quiet is normal*) on top of this, see
[Account health](../features/account-health.md).

## For API and MCP users

- REST: `GET` / `PUT /api/activity-settings` (rules and the thresholds `stale_account_days`,
  `stale_opportunity_days`, `due_soon_days`), `POST /api/activity-settings/auto-archive/run`,
  `POST /api/activity-settings/auto-archive/restore`.
- MCP: `bublex_get_auto_archive_status` (rules, eligible count, last run, thresholds),
  `bublex_update_auto_archive_settings`, `bublex_run_auto_archive`, `bublex_restore_auto_archived`.
- The daily time is `AUTO_ARCHIVE_TIME` (default `03:30`).
