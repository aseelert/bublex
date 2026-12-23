# Opportunities and pipeline review

An opportunity is a deal you are working on with an account, usually a Salesforce opportunity link. The **Opportunities** page shows every opportunity across all accounts as a board or a list, with the open pipeline on top. The weekly **pipeline review** walks you through the opportunities that need a look, one card at a time, so your pipeline stays current in a few minutes.

![Opportunities as a board by stage](../assets/screenshots/opportunities.png)
*The pipeline as a board: one column per stage.*

## How to use it

### The Opportunities page

The chip above the list says what it counts: **59 shown · 34 open + 20 untracked + 5 closed**. *Open* is an opportunity with a stage that is not closed; *untracked* is a link without a stage.

1. Click **Opportunities** in the dock. The amber badge on the button counts open opportunities **not checked for 14+ days** (the threshold from [Settings → Activities](../settings/activities.md)).
2. The tiles on top show the **open pipeline**, the number **not checked for N+ days**, **won** and **untracked** (links without a stage). Click the *not checked* tile to see only those.
3. Switch between **Board** (one column per stage) and **List**. Each column shows how many opportunities it holds and their amount per currency. Links without a stage are in the **No stage** column at the end. When the board is wider than the window, a soft shadow and round arrows at the edge show that more columns are out of view; click an arrow or scroll sideways.
   A column shows its first 10 cards; **Show 10 more** below them shows the next ones (the button says how many are still hidden), and **Show fewer** folds the column again. So a stage with 100 opportunities stays short.
4. Narrow the view with search, the **stage** filter and the **type** filter.
5. Use **bulk** mode to archive, unarchive or delete several entries at once, and **Export** to download the filtered list as CSV.

![Opportunities as a list](../assets/screenshots/opportunities-list.png)
*The list view, with stage, amount and last check.*

### The opportunity page

Click an opportunity to open its page. The breadcrumb reads *Opportunities › account › title*; the **Opportunities** button takes you back. Every field is optional.

| Field | What it means |
| --- | --- |
| **Stage** | Engage → Qualify → Design → Propose → Negotiate → Closing → Closed, or *Not tracked*. |
| **Outcome** | Only for *Closed*: **Won** or **Lost**. |
| **Amount / Currency** | 0 or more, and a 3-letter currency code (default EUR). |
| **Last checked** | The day you last looked at it in Salesforce. **Today** fills in the date. |

**Open in Salesforce** opens the deal in your browser. **Notes that mention it** lists the notes linked to the opportunity; a click opens the note in the workspace. New Salesforce opportunities start with stage *Engage*, amount 5000 and currency EUR, which you can change.

### The weekly pipeline review

1. On the Opportunities page click **Review N**. N is the number of opportunities that need a look:
    - open opportunities not checked within the stale threshold (oldest first), and
    - open opportunities without an open activity.
2. The review shows one card at a time. For each card you can:
    - move the **stage** with the stepper (for *Closed*, choose **Won** or **Lost**),
    - mark it **Checked** (sets *Last checked* to today),
    - **Add next step**: creates an activity linked to the opportunity,
    - **Open in Salesforce**,
    - **Skip** it.
3. Keyboard: **C** checked, **S** skip, **←** / **→** previous and next card, **Esc** ends the review. Every check offers **Undo**. Holding **C** down does not check the following cards.
4. At the end you get a five-line summary. **Copy** it, or offer it to the [Manager report](manager-report.md), which then shows "Include pipeline review from DD.MM.".

If you stop halfway, the review continues where you left off on the same day.

![Pipeline review, one opportunity at a time](../assets/screenshots/pipeline-review.png)
*Pipeline review: go through stale opportunities one by one.*

## Good to know

- The pipeline summary leaves out archived opportunities. Several currencies are totalled separately (for example *€400,000 + $50,000*); nothing is converted.
- Bublex does not read Salesforce. You type the details in; *Open in Salesforce* uses your own browser login.
- The account panel next to a note, the accounts list and the notes header show the same stale count as small amber badges.
- After a review the board reloads, so a card you checked no longer shows *Stale*.
- Personal accounts are left out unless you switch on **Include private**.
- To add links, change their provider or manage them in bulk per account, see [Settings → Opportunities & links](../settings/opportunities-links.md).

![Opportunities in dark mode](../assets/screenshots/opportunities-dark.png)
*Opportunities in dark mode.*

## For API and MCP users

- `GET /api/opportunities` (`stale_days`, stage and type filters), `GET /api/opportunities/summary`, `PUT /api/opportunities/{id}` (stage, outcome, amount, currency, last_checked, `add_note_ids` and `remove_note_ids` for single notes, and `action_item_ids` to replace the linked activities).
- MCP: `bublex_list_opportunities` (filters `stage`, `outcome`, `stale_days`), `bublex_get_opportunity_summary`, `bublex_create_opportunity`, `bublex_update_opportunity` (also `add_note_ids`, `remove_note_ids`, `action_item_ids`), `bublex_delete_opportunity`.
- No feature flag.
