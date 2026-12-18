# Customer contacts

**Customer contacts** are the people outside your own company: decision makers, engineers, buyers, partners. Each one
can belong to several accounts and be linked to notes and activities, so you always know who was in the meeting and
who owes the next step.

![Settings, Customers: contacts grouped by account, compact rows with title, e-mail and phone](../assets/screenshots/settings-customers.png)
*Settings → Customers: contacts grouped by account, one compact row per contact.*

## How to use it

### Add a contact

1. Open **Settings → Customers** and click **New customer**.
2. Enter the **name** (required) and, if you know them, **title**, **e-mail**, **phone** and **address**.
3. Tick the **accounts** the contact belongs to. A partner who works with several accounts can belong to all of them.
4. Click **Create**.

You can also add a contact without leaving your work: the contact pickers on a note, an activity or the account page
have a **New** button. Contacts can come from an imported [e-mail](../features/email-capture.md) or
[invitation](../features/calendar.md) too, but only when you tick them.

### Find and edit

- Contacts are **grouped by account**, A–Z, with *No account* last. A contact of two accounts is listed under both;
  its row names the other account (*Also …*). The first three accounts are open; click a header to open or fold it,
  or use **Open all** / **Fold all**. Bublex remembers your choice on this device.
- The search box matches **name, title, e-mail, phone and account** and opens every account with a hit.
- Point at a row (or move to it with **Tab**) for its buttons: the **pencil** edits a contact (the form opens in place),
  the **archive** box and the **bin** remove it.
- Long lists stay fast: from 60 visible rows only the rows near the screen are drawn.
- Removing a contact **archives** it first; archived contacts leave the pickers but stay greyed on existing notes.
  **Delete permanently** is the second choice. See [Archive and restore](../features/archive.md).

## Good to know

- E-mail and phone are clickable (`mailto:` and `tel:`) wherever the contact is shown.
- Keep the account assignment accurate: it decides which contacts are offered first when you work in an account.
- [Clean-up](../features/cleanup.md) lists contacts without title or e-mail and possible duplicates (same e-mail or
  same name).
- Customer contacts with an e-mail become attendees in [calendar files](../features/calendar.md).

## For API and MCP users

- REST: `/api/customers` (`archived_at`, `include_archived`, `POST /api/customers/{id}/archive` and `/restore`).
- MCP: `bublex_list_customers`, `bublex_create_customer` (returns the existing contact with `created: false` when the
  e-mail exists; `allow_duplicate: true` to override), `bublex_update_customer`, `bublex_delete_customer`,
  `bublex_get_customer_overview`.
