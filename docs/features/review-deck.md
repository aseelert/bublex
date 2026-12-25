# Review deck (PowerPoint)

## What it is for

Before a customer review you collect what happened in the last months. Bublex makes the first version of the slides from the account: what you talked about, what got done, what is next, the topics you work on and who is involved.

![Review deck: choose the period and the lines for the customer](../assets/screenshots/review-deck.png)

## How to use it

1. Open the account page and click **Review deck**.
2. Choose the period (**From**, **To**). Bublex suggests the last 90 days.
3. Read the lines. Untick every line, or a whole section, that the customer should not see.
4. If you need them, tick **Internal notes**, **Achieved goals**, **Stages of opportunities** or **Amounts of opportunities** under **Also add**. They are left out unless you tick them.
5. Change the title if you like and click **Save PowerPoint**.

Open the file in PowerPoint, Keynote or Google Slides. Titles and lists are normal placeholders, so you can apply your company's template.

## Good to know

- **Titles only.** The slides hold titles, dates and names, never the text of a note or the description of an activity.
- **Sensitive notes are never in it**, and neither are activities linked to a sensitive note. Archived notes and archived opportunities are left out.
- *What we talked about* holds customer meetings, on-site visits and e-mails of the period. *What is next* holds all open activities.
- A section shows up to 60 lines and continues on the next slide when it is long.
- The file has exactly the lines you saw. A note that is written while the window is open is not added.
- The deck is made on your computer without AI and is not stored in Bublex.

To remove the button, switch off **Review deck (PowerPoint)** in **Settings → Admin → Features**.

## For developers and MCP

- REST: `GET /api/accounts/{id}/review-deck?since=&until=&include=` returns the lines, `POST /api/accounts/{id}/review-deck` with `keep` (line ids) returns the `.pptx`.
- MCP: `bublex_create_review_deck` shows the lines first (`dry_run`, on by default) and with `dry_run: false` writes the file into the `account-exports` folder next to your backups.
- Feature switch `review_deck`, on by default. No database change.
