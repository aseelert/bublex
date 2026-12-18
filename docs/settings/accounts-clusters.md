# Accounts and clusters

**Accounts** are the backbone of Bublex: every note, activity, opportunity and contact belongs to one. **Clusters**
(also called groups) bundle related accounts, for example by region, industry or sales segment, so you can filter and
report on them together.

## Accounts

![Settings, Accounts: compact rows with icon, region, notes, clusters and team](../assets/screenshots/settings-accounts.png)
*Settings → Accounts: one compact row per account with its icon, clusters, team and number of notes.*

### Create an account

1. Open **Settings → Accounts** and click **New account**.
2. Fill in the form:

    | Field | Required | What it does |
    | --- | --- | --- |
    | **Name** | Yes | The account's display name, for example *Acme Retail*. |
    | **Icon and colour** | No | An icon, a background colour and an icon colour. They are used everywhere the account appears. Without them a neutral building icon is used. The icon picker opens a large palette with industry icons first and a search over all icons. A white icon colour is drawn in the company colour so it stays visible. The AI and MCP clients can set them too (`bublex_update_account` with `icon_name`, `color`, `icon_color`; names like `shopping-cart` are accepted). |
    | **Clusters** | No | Tick the clusters the account belongs to (shown when clusters exist). |
    | **People on this account** | No | The colleagues who work on it, see [People on an account](#people-on-an-account) below. |
    | **Personal account** | No | Makes it a private space (see below). |

3. Click **Create**. The button stays disabled until a name is entered.

### Edit an account

- Point at a row (or move to it with **Tab**) and click the **pencil** to change name, icon, colour, clusters or team,
  then **Save**.
- Most of this can also be changed in place on the [account page](../features/account-page.md).
- The search box filters by **name or region**.
- **List** shows all accounts in compact rows; **By cluster** folds them by cluster (an account of two clusters is
  under both, *No cluster* last). From 60 visible rows only the rows near the screen are drawn, so long lists stay
  fast.

Assigning people here is the same as assigning accounts to a person under [People](people-roles.md). Edit from
whichever side is handier.

### People on an account

![People on this account: chosen people as chips on top, a search, and everybody grouped by role](../assets/screenshots/settings-account-people.png)
*The new and the edit form: the people of the account on top, everybody else below, grouped by role.*

The people you pick appear in the **Team** card of the [account page](../features/account-page.md), and when you
filter by one of them, this account is listed. Nothing is saved until you click **Save** (or **Create**).

1. The chosen people sit on top as chips with their role. The count next to the title says how many are assigned.
   Click the **×** on a chip to take a person off, or **Clear** to take everybody off.
2. Type in the search box to find people by **name or role**. The list below shows everybody, grouped by role, with
   the role colour and the number of people (for example *2 / 5* when two of five are on the account).
3. Click a person to add or remove them. People already on the account are ticked.
4. **Add all** next to a role adds every person of that role (only the ones the search shows, when you searched).
   When all of them are on the account, the button says **Remove all**.
5. Click **Save** (edit form) or **Create** (new account).

Keyboard: the search box has the focus; **↓ / ↑** move through the list, **Enter** adds or removes the highlighted
person, **Esc** clears the search. A new search highlights its first hit, so typing a name and pressing **Enter** adds
that person.

Good to know:

- Somebody missing? Add colleagues in **Settings → People** (the link is under the list); with no people at all, the
  form shows only that link.
- Archived people are not listed, but an account keeps them: they stay on old notes and come back with **Restore**.
- The roles and their colours come from **Settings → Roles**.

### Archive instead of delete

Removing an account first **archives** it: it disappears from lists, Home, Today, search, reports and AI answers, but
its notes, activities and opportunities stay untouched, so **Restore** brings everything back exactly. **Delete
permanently** is the second, red choice. The dialog shows the real numbers for each choice before you decide. See
[Archive and restore](../features/archive.md).

### Personal accounts and hiding names

- **Personal account (private space):** a switch in the account's details. Everything works inside it, but views
  that look across accounts leave it out unless you click **Include private** on that page.
- **Mask account names** (in the Filters menu) blurs every account name for screen sharing.
- **Hide personal accounts** (in the Filters menu) removes personal accounts from every list.

All three are explained in [Privacy on screen](../features/sensitive-notes.md).

## Clusters

![Settings, Clusters: groups of accounts with description and member accounts](../assets/screenshots/settings-clusters.png)
*Settings → Clusters: each cluster with its description and member accounts.*

### Create a cluster

1. Open **Settings → Clusters** and click **New cluster**.
2. Enter a **name** (required, for example *Retail & Logistics*), an optional **description** and tick the
   **accounts** that belong to it.
3. Click **Create**.

### Edit a cluster

- The **pencil** changes name, description or members.
- Archiving or deleting a cluster never touches its accounts; only the grouping goes. An archived cluster stops
  grouping until you restore it.

Cluster membership can be set from both sides: in the cluster, or in the account's form. They stay in sync.

## Good to know

- Recommended order: **clusters → accounts → roles → people → customer contacts**.
- The accounts list in the notes workspace can be shown by cluster or as one flat list, see
  [Home and workspace](../features/workspace-layouts.md).
- *General Activities* is a built-in account for activities that belong to no customer. It is left out of
  per-account statistics.

## For API and MCP users

- REST: `/api/accounts` and `/api/clusters` (`archived_at`, `is_personal`, `include_archived`, `archived_only`,
  `POST …/{id}/archive` and `…/restore`).
- MCP: `bublex_list_accounts`, `bublex_get_account`, `bublex_create_account`, `bublex_update_account`,
  `bublex_list_clusters`, `bublex_create_cluster`, `bublex_update_cluster`, `bublex_delete_cluster`, `bublex_archive`,
  `bublex_restore`. See [MCP service](../features/mcp-service.md).
