# Calendar (ICS)

Put your due activities and meetings into Outlook, Exchange or Apple Calendar, and turn a calendar invitation into a
meeting note. Bublex only writes and reads standard `.ics` calendar files, so nothing is sent anywhere and nobody
gets an invitation.

![Settings, Calendar: the feed link with filters and the import of an event](../assets/screenshots/settings-calendar.png)
*Settings → Calendar: subscribe to a feed of your open activities, or import an invitation.*

## How to use it

### Add one activity or note to your calendar

- On an **activity card**, point at it and click the calendar-plus button (the activity needs a due date).
- In the **note view**, click the calendar-plus button next to *Edit* (the note needs a date).
- In the activity editor, **Add to calendar** under the due date does the same.

Open the downloaded `.ics` file. Outlook and Apple Calendar both offer to add it.

### Subscribe to a feed of open activities

1. Open **Settings → Calendar**.
2. Narrow the feed if you like: an **account**, one or more **people** (activities of any of them) or **overdue only**.
   The link changes with your choice.
3. Subscribe:
    - **Apple Calendar:** *File → New Calendar Subscription…* and paste the `http://` link (or click
      **Subscribe (Apple Calendar)**).
    - **Outlook:** *Add calendar → Subscribe from web* and paste the link.

The feed lists all **open and in-progress** activities that have a due date, are not archived and have **Show in my
calendar** on (at most 500, soonest first). Calendar apps are asked to refresh it every hour.

### Import an invitation as a meeting note

1. In **Settings → Calendar → Import an event**, drop an `.ics` file (for example an invitation you saved from
   your mail program) or paste its text.
2. Check the preview: title, date and time (in your time zone), place, attendees, and whether the event was already
   imported. If the file has several events, choose one.
3. Tick the **attendees to assign**. Customer contacts are found by e-mail address, people by name. **Nobody is
   created for you.**
4. Choose the account (default: *General Activities*) and click **Create meeting note**.

The note gets the event's title and start date, the place as its address and a text block with when, where,
organizer, attendees and description. A real place makes it an *on-site* note; no place or a web meeting link makes
it a *customer* meeting. A recurring event imports its first date only. Importing the same event again shows a
warning with a link to the existing note.

### Create a meeting note from your Mac calendar

The Bublex Mac app can read your calendar (Apple Calendar, and every account that is set up there, such as Outlook or Google). Click the menu bar icon, **Capture**, **Create Meeting Note from Next Event**. The first time, macOS asks whether Bublex may read your calendars; choose **Allow** (you can change this under *System Settings, Privacy & Security, Calendars*). Bublex then takes the next event of today or tomorrow that has not ended and creates the note with title, start date, place, organizer and attendees, exactly as for an imported invitation. The same event is never imported twice.

The events stay on your Mac: the app reads them with Apple's calendar service, sends only the chosen event to Bublex on `localhost` and stores nothing itself.

## What a calendar entry looks like

| Field | Content |
| --- | --- |
| Title | The activity title (or note title) |
| Time | The due date as a **busy block from 08:00 to 20:00**. An activity with a time uses that time or time range. |
| Description | The activity description, the owners, the text of the linked notes (a sensitive note gives its **title only**) and a link back to Bublex, shortened to 4000 characters |
| Location | The linked note's address, else an assigned customer contact's address, else the account's address |
| Attendees | Customer contacts with an e-mail address. Colleagues have no e-mail in Bublex, so they are named in the description. |
| Status | Confirmed (a cancelled activity is exported as cancelled) |

Why a busy block and not an all-day event? Exchange shows all-day events as *free*. In the activity editor you can
choose **Date only** (the busy block), **Date with time** (30 minutes from the time you pick) or **Time range**.

## Good to know

- **No invitations are sent.** The file is a plain *publish* without an organizer, so importing it never sends
  e-mails or asks for replies.
- **No duplicates.** Every entry has a fixed ID and a change counter, so downloading the same activity again or
  refreshing a subscription replaces the entry.
- **Keep an activity out of your calendar:** untick **Show in my calendar** in the activity editor. Its card then
  shows a crossed-out calendar icon; the due date still works in Bublex.
- **The feed link points to this computer (`localhost`).** Cloud calendars (Outlook on the web, Google Calendar,
  iCloud) cannot read it; Settings → Calendar warns about this. Use a calendar app on this computer, or download
  single entries. To subscribe from another computer, open Bublex through its network name and add that name to
  `BUBLEX_ALLOWED_HOSTS`.
- **With a login** the feed link carries its own token, because a calendar app cannot log in. Renew it in
  Settings → Security; see [Security and login](../settings/security.md#calendar-subscription).
- **Apple Calendar says "There was an error subscribing":** do not use the `webcal://` link for `localhost`; macOS
  then tries `https`, which Bublex does not speak. Paste the `http://` link via *File → New Calendar Subscription…*.
- **Time zone and hours.** Bublex uses the `tz` part of the link (for example `?tz=Europe/Berlin`), else
  `CALENDAR_TIMEZONE`, else the computer's time zone, else UTC. `CALENDAR_DAY_START` and `CALENDAR_DAY_END` (`HH:MM`)
  change the busy hours; `BUBLEX_PUBLIC_URL` (default `http://localhost:5173`) sets the link back to Bublex.
- **What was tested.** The files follow the calendar standard (RFC 5545) and are read back in automated tests with
  an independent library. Importing into a real Outlook, Exchange or Apple Calendar was not tested automatically;
  please report anything that looks wrong.

## For API and MCP users

| Endpoint | Purpose |
| --- | --- |
| `GET /api/calendar/activities/{id}.ics`, `GET /api/calendar/notes/{id}.ics` | One entry (`tz` optional) |
| `GET /api/calendar/feed.ics` | Feed of open activities (`account_id`, `person_id`, `person_ids`, `customer_id`, `overdue`, `tz`); also answers `HEAD` |
| `GET /api/calendar/info` | Feed link, time zone and hours |
| `POST /api/calendar/import/preview`, `POST /api/calendar/import` | Preview and create (`uid` or `index`, `account_id`, `person_ids`, `customer_ids`, `is_sensitive`, `allow_duplicate`) |

MCP: `bublex_export_ics` (an activity, a note or the feed as `.ics` text) and `bublex_import_ics` (`ics_text` or
`ics_base64`, `preview_only`). Feature flag **Calendar (ICS)** (`calendar_ics`), on by default; when off,
`/api/calendar/*` answers `403`.
