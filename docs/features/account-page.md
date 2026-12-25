# Account page

The account page is the one place to look after a customer: who is on the team, who the contacts are, what is open, which opportunities and links exist, and which files you have. Everything on it can be changed in place. Before a meeting, the **Brief** gives you a one-page summary.

![Account page: team, contacts, activities, opportunities, links](../assets/screenshots/account-page.png)
*The account page of Acme Retail in the example data.*

## How to use it

### Open it

- Click the **account name** at the top of the notes list. In the workspace the page opens where the note normally is; the accounts and notes stay visible.
- Or open `/accounts/<id>` directly, which is handy as a bookmark.
- **Back to notes** (or selecting a note) returns to the note view.

### What is on the page

The page has three zones:

1. **Summary strip**: notes and the last note, open and overdue activities, open pipeline, stale opportunities, team and contacts, links and files. Click a tile to jump to its card.
2. **Intelligence**: read and ask about the account. *What's going on*, **Ask** (a question answered from the account's own data), plays, topics, people, news and playbooks (the last ones need [My sources](personal-sources.md)), and the **Brief** button.
3. **Customer profile**: cards of one style in two columns. Each shows the first five entries with **Show all**.

| Card | What you can do |
| --- | --- |
| **Team** | Add a person, change a role, rename, take someone off this account (×). |
| **Customer contacts** | Add or create a contact; edit name, title, e-mail, phone, address. |
| **Activities** | Filter Open / Done / All, search, move a status on with one click, create a new activity for this account. Shows **You owe / They owe** and a *Waiting on customer* filter (see [Promises](promises.md)). |
| **Opportunities** | The account's opportunities with stage and amount, and a pipeline summary. Click one to open it. See [Opportunities](opportunities.md). |
| **Links** | Box, SharePoint, Mural, monday.com, sizing tools, internal pages and more, with filter chips per type. |
| **Images & files** | Every picture and file of the account, with real names, a coloured type badge, size and date, type chips, grid or list view, preview, download and delete. |
| **Details** | Clusters, a new cluster, icon and colour, personal account, archive or delete. |
| **Notes** | The latest notes, with search and *Include archived*. |
| **Export & import** | Hand the account over as a file (optional). See [Account export and import](account-export-import.md). |

![Account page: opportunities and links](../assets/screenshots/account-page-links.png)
*Opportunities and links with type filters.*

### The account brief

Click **Brief** in the Intelligence band before you meet the customer. You get one page with:

- a three-sentence situation,
- the last three notes,
- what you owe and what the customer owes,
- open and stale pipeline,
- the people (team with roles, contacts with titles),
- three questions to ask and three watch-outs.

**Regenerate**, **Copy as text** and **Print** (A4) are on the sheet. The model pill in the header lets you pick another AI model and writes the brief again with it.

### Since your last visit

Open an account you have not opened for three days or more, and a small card on top of its notes lists what changed meanwhile: new or updated notes, activities created, completed or now overdue, opportunity changes and new files. Click a line to open it; **Got it** closes the card. A visit counts after 30 seconds on the account.

### The account panel next to a note

Above the notes list, under the account name, one strip of labelled tabs shows the parts of the account with their counts: **People**, **Opps**, **Activities**, **Pictures** and **Links**. A tab opens that part in the right-hand column, without leaving the note. The line under the name shows the region and the number of notes. The row below holds the sort order, **Select**, **Chat** and **+ New** as labelled buttons; in a very narrow column the less used ones move into the **…** menu.

| Tab | Shows |
| --- | --- |
| **People** | Team and customer contacts with roles |
| **Opps** | Salesforce opportunities with stage, amount and *Mark checked today* |
| **Activities** | The account's activities, open first, with the activity editor |
| **Pictures** | The account's pictures and files, with preview, download and upload |
| **Links** | Every other link (Box, SharePoint, Mural …) |

You can add, edit and remove right there. **Esc** or × goes back to the note's tiles; *Open the account page* opens the full page. A picture you upload here is attached to the open note.

### Timeline

The **Timeline** block lists what happened on the account, newest first and grouped by month: notes and e-mails (when they were created), activities (created, due, completed), opportunities (created, changed, checked), files added to notes and LinkedIn messages. It is built from the data you already have; nothing extra is stored.

1. Open the account page and scroll to **Timeline**.
2. Click the chips (**Notes**, **E-mails**, **Activities**, **Opportunities**, **Files**, **LinkedIn**) to show only those kinds. **Clear** shows everything again.
3. Click a month to fold or unfold it. **Show more** loads the next page.
4. Click a note, e-mail or file to open the note; an activity or opportunity takes you to its block on the page.

Good to know: sensitive notes show their title only, archived records are left out, and the same list exists for one customer contact or one person (API and MCP below).

### Health

The account's health (good, watch, at risk) shows as a pill on the page and as a colour on Home. You can set the expected contact rhythm, snooze it or set a level by hand.

![Account health: score, reasons and the manual settings](../assets/screenshots/account-health.png)
*The health of an account with its reasons.*

Everything about it is on [Account health](account-health.md).

## Good to know

- **Remove or delete?** The × on a person or contact only takes them off **this** account. **Delete** (inside the edit view) removes them everywhere; a dialog says how many accounts are affected. Remove buttons ask for a second click.
- **A role belongs to the person.** Changing a role here changes it on every account.
- **Large accounts stay fast.** Lists load in pages, a search box appears for longer lists, and note search runs on the server, so it finds notes you have not loaded yet. The numbers in the summary strip are always the real totals.
- The brief never uses sensitive or archived notes, and is kept for 30 minutes. Its model is set in Settings → AI → Models per feature (*Account brief*).
- Rename the account with the pencil next to its name.
- Archive or delete an account under **Details**; see [Archive and restore](archive.md).

![Account page in dark mode](../assets/screenshots/account-page-dark.png)
*The account page in dark mode.*

## Hand the account to another program

The buttons at the top right depend on what is switched on in **Settings → Admin → Features**: [Review deck](review-deck.md) makes a PowerPoint file for a customer review. All connections are listed under [Connected tools](connected-tools.md).

## For API and MCP users

- Brief: `POST /api/accounts/{id}/brief` (`?refresh=1`); MCP `bublex_get_meeting_brief`.
- Since your last visit: `GET /api/accounts/{id}/changes?since=&limit=`; MCP `bublex_get_account_changes`.
- Timeline: `GET /api/accounts/{id}/timeline?types=&since=&limit=&cursor=` (also `/customers/{id}/timeline` and `/persons/{id}/timeline`); answer `{items, total, has_more, next_cursor}`; MCP `bublex_get_account_timeline` (one of `account_id`, `customer_id`, `person_id`).
- Account data: `bublex_get_account`, `bublex_get_account_overview`, `bublex_update_account` (team, contacts, clusters).
