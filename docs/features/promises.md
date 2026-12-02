# Promises

Meetings end with promises from both sides: "**Sam**: send the sizing by Friday", "the customer confirms the test data". **Promises** finds every commitment in a note and turns the ones you want into activities in one click, so nothing said in a meeting gets lost. It also shows what you owe the customer and what the customer owes you.

![Promises found in a note, ours and the customer's](../assets/screenshots/note-promises.png)
*Promises in a note: ours and the customer's, ready to become activities.*

## How to use it

1. Open a note and click **Find promises** (the handshake button in the note's **Action items** tile).
   After you save a note with open checkboxes (`- [ ]`) or a *Next steps* section, a small prompt **N promises found — Review** opens the same card for you.
2. The card lists every promise in the note. For each row you can:
    - tick or untick it,
    - edit the text,
    - choose **We owe** or **They owe**,
    - pick the owner: a team member or a customer contact (preselected when the name in the note matches),
    - set or change the due date. Dates like *by Friday*, *next week* or *15.12.* are read relative to the note's date (German and English work).
3. Click **Create n activities**. The activities are linked to the note. Ours are assigned to the team member, theirs to the customer contact.

Nothing is created before that click. Promises that are already an activity of the note are left out.

### See who owes what

On the [account page](account-page.md) and in the account panel next to a note, the account's activities show **You owe** and **They owe** counts. The **Waiting on customer** filter lists open activities that have a customer contact and no team member.

## Good to know

- Sensitive notes are never read.
- With the AI switched off for activities (*AI activity from note* off), only checkboxes and *Next steps* sections are read; the model is not asked.
- You can switch the feature off in **Settings → Admin → Features → Promises tracker** (on by default). The button and the prompt then disappear.

## For API and MCP users

- `POST /api/ai/notes/{note_id}/promises` (optional `use_model`). Returns `403` for sensitive notes or when the feature is off. Creates nothing.
- MCP: `bublex_find_note_promises` (read only); create the activities with `bublex_create_action_item`.
- Feature flag `promises_tracker`, default on. No database change.
