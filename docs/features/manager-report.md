# Manager report

The **Manager report** gathers your notes, opportunities and activities for a period and a set of accounts, and helps you turn them into a status update. You pick the scope, generate the report, then ask the AI for highlights, risks or an executive summary. It is the fastest way to prepare a one-to-one with your manager.

![Manager report with accounts, activities and highlights](../assets/screenshots/manager-report.png)
*Manager report: accounts, activities and highlights for a period.*

## How to use it

1. Open **Manager report** in the dock. At the top you find the [Week in review](week-in-review.md) card.
2. Choose the **period**: the chips *This week*, *Last week*, *This month*, *This year*, *All*, or a custom range. Weeks run Monday to Sunday.
3. Choose the **accounts**. **Select all** picks every account that has a note or an opportunity.
4. Choose what goes in:

    | Option | What it does |
    | --- | --- |
    | **Opportunities**, **Action items** | Include them or leave them out. |
    | **Action item status** | Open, In progress and/or Completed. |
    | **Include archived notes** | Off by default. |
    | **Full note text** | Uses the full text from the search index for richer, but slower, answers. Off = titles and details only, which is fast. |
    | **Include private** | Also include [personal accounts](sensitive-notes.md). |

5. Click **Generate report**. A summary shows the period, the number of accounts and notes, and open versus completed activities. The report appears as a document in the middle; a longer answer from the chat takes its place.
6. **Chat** with the AI on the right. Start with a quick prompt, for example *What are the key highlights?*, *Which accounts need attention?* or *Create a concise executive summary*. Type your own question and press **Enter** (**Shift+Enter** for a new line). Each answer has a **Copy** button.
7. **Export report** downloads the report and the chat as a Markdown file, for example `manager-report-2026-06-01-to-2026-06-24.md`.

### Add your pipeline review

After a [pipeline review](opportunities.md#the-weekly-pipeline-review), the report offers **Include pipeline review from DD.MM.**, which adds the five-line review summary.

## Good to know

- The quick prompts can be changed in [Settings → AI](../settings/ai-ollama.md), one per line. More one-click prompts (*Group by product*, *Urgent items*, *Key wins*, *Executive summary*) appear once a report exists.
- The prompt and the model of the report chat can be chosen too, see [Prompts](../settings/prompts.md) and [AI in your notes](ai-services.md#choose-the-model-per-feature).
- If you arrive with accounts already selected, the report is generated right away.
- When you switch to another page and back, your scope and the generated report are still there (see *Remember open pages* in [Home and workspace](workspace-layouts.md)).

## For API and MCP users

- MCP: `bublex_get_manager_report_data` returns the data behind a report (filters as in the app, `include_private` for personal accounts).
- The report chat runs on the AI feature *Manager report* (Settings → AI → Models per feature).
