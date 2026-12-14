# Statistics

**Statistics** turns your notes and activities into simple charts: how much you write, what kind of meetings you have, which accounts get the most attention, and how that changes over time. Use it to check your own rhythm, or to answer a question like "how many on-site meetings did I have with this customer this quarter?".

![Statistics with pastel tiles and charts](../assets/screenshots/statistics.png)
*Statistics: notes, activities and usage.*

## How to use it

1. Open **Statistics** in the dock (or the top bar). Growth from nothing shows as **new**, not as a percentage; counts are shown in neutral grey, because fewer notes are not a warning.
2. Choose the **period**: this week, last week, this month, this year, all, or your own range. Weeks run Monday to Sunday.
3. Optionally limit it to one or more **accounts**.
4. Read the dashboard:

    | Part | What it shows |
    | --- | --- |
    | **Overview** | Total notes, activities and accounts, and the average notes per week (last 4 weeks). |
    | **Notes by meeting type** | Internal, customer (online), on-site, partner and generic notes. |
    | **Activity over time** | Notes per week and per month, to spot busy and quiet stretches. |
    | **Notes by account** | Your top accounts by number of notes. |
    | **Distribution** | The share of each meeting type in percent. |
    | **Search index** | How many notes are indexed for meaning search and AI answers, and how many are still waiting. |

5. Use the tabs for the deeper views (below).
6. Open the [Products heatmap](products-heatmap.md) from Statistics to see which account talks about which product.

## The tabs

Eight tabs cover different questions; the address remembers the open tab (for example `/statistics?tab=products`). **Refresh** reloads all of them and keeps the page as it is while it loads. The *Include private* switch applies everywhere; the account and period filters apply to Executive Summary, Activity Trends, Account Performance and Advanced Analytics.

### Weekly Analysis: how your weeks go

![Weekly curves, calendar and rhythm](../assets/screenshots/statistics-weekly.png)
*Weekly Analysis on the example data.*

- **Flow per week** is a slim curve chart of notes, activities created and activities completed. Choose **12w**, **26w** or **52w**. Click a week to see its days.
- **Activity calendar** colours every day by how many notes you wrote (five soft purple steps, the same scale as the Products heatmap).
- **Rhythm** shows which weekday and hour you usually write.

### Trending: what is moving

![Trending tags, products and accounts](../assets/screenshots/statistics-trending.png)
*Trending with a 30-day window.*

Compares the last **7, 30 or 90 days** with the same length before. Three lists (tags, products, accounts) show both counts, the change and a small curve of the last eight weeks. A chip tells the story: **new**, **rising** (at least 25% and one more), **steady**, **cooling** or **quiet**. Account names follow the screen-share mask.

**Sensitive notes** appear as numbers only: how many, the share of all notes, how they are spread over accounts and months. Their titles, text and tags are never shown here, and their tags and products are not part of the trends.

### Runtime: from open to done

![Runtime of activities](../assets/screenshots/statistics-runtime.png)
*Runtime with the timeline.*

- **Tiles**: typical time to done (median), the slowest 10%, how many were done by their due date, and how much is open now.
- **From open to done** groups completed activities by how long they took; **How old is the open work** does the same for what is still open.
- **Timeline** is a gantt list: every bar runs from creation to completion (or to today while open). A diamond marks the due date and a red tail is time past it.
- **Where work takes longest** ranks accounts by median days (at least two completed activities).

### Account Performance: who gets your time

![Account Performance: one row per account with a bar and the numbers](../assets/screenshots/statistics-accounts.png)
*Activity per account: notes by meeting type and activities.*

One row per account with a slim bar: its notes by meeting type (on-site, customer call, partner, internal, other) and its activities. The longest bar is the busiest account; the numbers on the right are notes, activities and the total. Sort by **Total**, **Notes** or **Activities**; the top 15 show first, **Show all** lists every account. Click a row to open the account.

### Products: who talks about what

The [products heatmap](products-heatmap.md) as a tab: accounts against your products, with the notes behind every cell.

### Advanced Analytics

![Advanced analytics](../assets/screenshots/statistics-advanced.png)
*Notes by weekday, quarters, account heat, months, engagement and growth.*

**Account heat** replaces the old red and blue treemap with soft purple tiles (darker means busier); click an account to open it.

## Good to know

- If the search index coverage is low, notes are missing from meaning search and AI answers. Re-index them in [Settings → AI](../settings/ai-ollama.md).
- The built-in *General Activities* account is left out of the account rankings.
- Archived accounts are left out. [Personal accounts](sensitive-notes.md) are left out unless you switch on **Include private**.
- **Activities** are counted with the same rules as the Activities page: the tile shows *open of N not archived* (open means open or in progress). Archived activities are never part of *open* or of that total; their number is shown separately as *archived*, with the overdue number next to it.
- Everything is counted on your computer.

## For API and MCP users

- `GET /api/statistics/insights` (trends, sensitive counts, runtime, weekly flow, calendar, rhythm; parameters `account_ids`, `include_private`, `window_days` 7 to 90, `weeks` 8 to 52, `sections`). MCP: `bublex_get_statistics_insights` (same sections, sensitive notes as counts only).
- `GET /api/statistics/*` (overview, notes, activities, accounts, performance, weekly-breakdown). The overview adds `action_items_open_total`, `action_items_cancelled`, `action_items_overdue` and `action_items_archived`; `total_action_items` is now the non-archived total.
- No feature flag, no database change (everything is computed from existing notes and activities). Activities completed before the completion date was recorded are left out of the runtime numbers.
