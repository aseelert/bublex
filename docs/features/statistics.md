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

5. Open the [Products heatmap](products-heatmap.md) from Statistics to see which account talks about which product.

## Good to know

- If the search index coverage is low, notes are missing from meaning search and AI answers. Re-index them in [Settings → AI](../settings/ai-ollama.md).
- The built-in *General Activities* account is left out of the account rankings.
- Archived accounts are left out. [Personal accounts](sensitive-notes.md) are left out unless you switch on **Include private**.
- **Activities** are counted with the same rules as the Activities page: the tile shows *open of N not archived* (open means open or in progress). Archived activities are never part of *open* or of that total; their number is shown separately as *archived*, with the overdue number next to it.
- Everything is counted on your computer.

## For API and MCP users

- `GET /api/statistics/*` (overview, notes, activities, accounts, performance, weekly-breakdown). The overview adds `action_items_open_total`, `action_items_cancelled`, `action_items_overdue` and `action_items_archived`; `total_action_items` is now the non-archived total.
- No feature flag.
