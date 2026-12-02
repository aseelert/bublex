# Week in review

**Week in review** shows where your week went: how many notes and customer meetings, which activities you finished and created, which opportunities you checked, and which accounts took your time. It sits at the top of the [Manager report](manager-report.md), and it can write a short summary of your week for you.

![The Manager report page with Week in review](../assets/screenshots/manager-report.png)
*The Manager report page; Week in review is the card at the top.*

## How to use it

1. Open **Manager report** in the dock. The **Week in review** card is on top.
2. Pick the week with the week picker (this week by default).
3. Read the numbers. Each one shows the change to the week before:
    - notes written and customer meetings,
    - activities done and created, and how many are overdue,
    - opportunities checked.
4. Below the numbers you see:
    - **Time by account**: the top six accounts plus *other*,
    - **Meetings by type**: customer, on-site, partner, internal,
    - **Highlights** and **Top topics** of the week.
5. Click **Write my week**. The AI writes four sentences about the selected week. The model pill next to the button picks the model.
6. **Copy** puts the text on the clipboard. **Use as start for the report** places it at the start of the Manager report.

## Good to know

- *Write my week* always writes about the week you selected. If you switch weeks while it writes, the old result is dropped.
- The model for *Write my week* is set per feature in Settings → AI → Models per feature (*Week in review*).
- [Personal accounts](sensitive-notes.md) are left out unless you switch on **Include private**.
- Archived accounts are left out.

## For API and MCP users

- `GET /api/review/week?start=YYYY-MM-DD&weeks=1..4&summary=1`.
- MCP: `bublex_get_week_review` (`start`, `weeks` 1-4, `summary`).
- No feature flag, no database change.
