# Clean-up

Over time, data gets untidy: a note without people, a contact without an e-mail address, an opportunity nobody wrote about. The **Clean-up** page lists what is incomplete, most important first, and lets you fix each item right where it is listed.

![Clean-up page with findings and one-click fixes](../assets/screenshots/cleanup.png)
*Clean-up: overdue activities and links without a note, fixed in one click.*

## How to use it

1. Open it with **Clean-up · N** in the header of the [Today](today-and-notifications.md) page, or from Settings.
2. Findings are grouped as cards by importance:
    - overdue activities,
    - notes without people,
    - customer contacts without a title or e-mail address,
    - possible duplicate contacts (same e-mail or same name),
    - opportunities that no note refers to,
    - Salesforce links without a stage,
    - files whose text could not be read,
    - colleagues without a job title (low priority).
3. Fix a row in place: add a person, fill in a title or e-mail, link a note or archive the opportunity, pick a stage, or mark an activity **Done** / move it **+1 week**. **Open in Salesforce** is offered next to Salesforce links without a stage and opportunities without a note.
4. A fixed row slides away.
5. **Ignore** hides a finding you do not want to fix. **Show ignored** brings ignored findings back.

## Good to know

- The list is calculated live each time you open the page; nothing is stored.
- *Ignore* is remembered in this browser only.
- Personal and archived accounts are left out, unless you switch on **Include private**.

## For API and MCP users

- `GET /api/cleanup` (`group`, `limit`). Read only.
- MCP: `bublex_get_cleanup`; fix the findings with the normal update tools.
- No feature flag, no database change.
