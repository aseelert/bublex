# Opportunities and links

Every account collects links: Salesforce opportunities, Box and SharePoint folders, Mural boards, monday.com boards,
internal pages and more. This settings section is the place to manage all of them across accounts: add, edit,
archive, filter and export. Each link gets its icon automatically, and can be linked to notes and activities.

![Settings, Opportunities and pipeline: all links grouped by account](../assets/screenshots/settings-opportunities.png)
*Settings → Opportunities & pipeline: every opportunity and link, grouped by account.*

!!! tip "Working the pipeline?"
    Stage, amount, the stale badge and the weekly review live on the **Opportunities** page in the dock. See
    [Opportunities and pipeline review](../features/opportunities.md). The button *Open the Opportunities page* in
    this section takes you there.

## How to use it

### Add a link

1. Click **New link**.
2. Fill in **Title** (for example *Acme customer data platform*), **Link/URL** and **Account** (all required).
3. Optionally tick notes of that account under **Assign to notes**.
4. Click **Create**.

### Edit, archive, delete

- Click a row to edit title, URL, account or linked notes. **Archive** / **Unarchive** is in the edit form.
- **Bulk** mode selects several links to **Archive**, **Unarchive** or **Delete** them at once. Bulk delete asks for
  confirmation and cannot be undone.

### Filter, sort and export

- **Search** by title or link, filter by **account** and by type, show **archived** links.
- **Sort** by title, account, type or number of notes.
- **Export** downloads the filtered list as CSV (title, link, account, type, notes, archived).

## Automatic icons

Bublex looks at the address and picks the type and icon itself:

| Type | Recognised from (examples) |
| --- | --- |
| **Salesforce** | `salesforce.com`, `my.salesforce.com`, `lightning.force.com` |
| **Box** | `box.com` (also `acme.ent.box.com`) |
| **SharePoint** | `sharepoint.com` (also `acme-my.sharepoint.com`) |
| **Mural** | `mural.co`, `app.mural.co` |
| **monday.com** | `monday.com` and its subdomains |
| **Internal** | hosts such as `intranet.…`, `wiki.…`, `….internal`, `….corp` |
| **Link** | anything else |

Salesforce links are grouped as opportunities; all others appear under *Other links* with their type label.

## Good to know

- The number of notes on a row shows which opportunities are backed by meeting notes.
- A new Salesforce opportunity starts with stage *Engage*, amount 5000 and currency EUR; change them on its page.
  Other links get no pipeline details.
- Bublex does not read Salesforce. Your Salesforce sign-in works only in your browser, so **Open in Salesforce**
  opens it there. The Salesforce ID in the link is shown so a future import could match it.
- **Stable ids.** Every link has a fixed number that never changes when another one is deleted (the page
  `/opportunities/<id>` and the MCP tools use it).
- When you add a link that already exists on the account (same address, same Salesforce ID or same title), Bublex
  warns you first.

## For API and MCP users

- REST: `/api/opportunities` (`stale_days`, `include_archived_accounts`), `GET /api/opportunities/summary`.
- MCP: `bublex_list_opportunities`, `bublex_get_opportunity_summary`, `bublex_create_opportunity`,
  `bublex_update_opportunity`, `bublex_delete_opportunity`. See [MCP service](../features/mcp-service.md).
