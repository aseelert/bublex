# People and roles

**People** are your colleagues: account executives, architects, specialists and everyone else who works on your
accounts. **Roles** give them a consistent label and colour, so you can see at a glance who does what and filter by
it everywhere in Bublex.

## People

![Settings, People: colleagues grouped by role, compact rows with their accounts](../assets/screenshots/settings-people.png)
*Settings → People: colleagues grouped by role, each with the quick-filter button and accounts.*

### Add a person

1. Open **Settings → People** and click **New person**.
2. Fill in the form:

    | Field | Required | What it does |
    | --- | --- | --- |
    | **Name** | Yes | The display name, for example *Sam Rivera*. |
    | **Role** | No | One of your roles, or *No role*. |
    | **Title, e-mail, phone, address** | No | Contact details, the same as for a customer contact. |
    | **Accounts** | No | Tick the accounts this person works on. |

3. Click **Create** (disabled until a name is entered).

You do not have to come here to add someone: the team pickers on a note, an activity or the account page have a
**New** button that creates the person and adds them in one step. Clicking a name in a note's **People** tile shows
the contact details, and **Edit** changes them there.

### Find and edit people

- People are **grouped by role** (with the role colour), *No role* last. The first three roles are open; click a header
  to open or fold it, or use **Open all** / **Fold all**. Bublex remembers your choice on this device.
- **All roles** next to the search narrows the list to one role (each option shows how many people have it).
- **Search** matches name, role or account and opens every role with a hit.
- Point at a row (or move to it with **Tab**) for its buttons. The **pencil** edits a person. Removing a person **archives** them first: they leave pickers and filters but stay
  (greyed) on existing notes and activities. **Delete permanently** is the second choice. See
  [Archive and restore](../features/archive.md).

### Show in the quick filter

The funnel button on each row (**In filter** / **Add to filter**) decides whether the person appears as a quick filter
in the accounts list. It is saved immediately.

## Roles

![Settings, Roles: each role with colour, description and its people](../assets/screenshots/settings-roles.png)
*Settings → Roles: every role with its colour and the people who have it.*

### Add a role

1. Open **Settings → Roles** and click **New role**.
2. Enter a **name** (for example *Solution Architect*), an optional **description** and a **colour** (swatch or hex
   value; default grey `#6b7280`).
3. Click **Create**.

Each row shows the colour dot, name, description and the people who have the role, with a count (*No people
assigned* when nobody has it). The pencil edits a role, the bin deletes it.

## Good to know

- A person has **at most one role**. Set it in the person's form; the Roles page shows the result.
- The role colour appears as a dot next to the person everywhere: lists, chips, pickers and owners.
- Changing a person's role changes it on **every** account. For a different role on one account, use another person.
- Accounts and people are linked from both sides: assigning an account to a person is the same as adding the person
  to the account's team.
- Create roles before people, so they can be picked right away.

## For API and MCP users

- REST: `/api/persons` (`archived_at`, `include_archived`, `POST /api/persons/{id}/archive` and `/restore`) and
  `/api/roles`.
- MCP: `bublex_list_people`, `bublex_create_person`, `bublex_update_person` (role by `role_id` or `role` name, title,
  e-mail, phone, address, main-filter flag, `account_ids` or `add_account_ids` / `remove_account_ids`),
  `bublex_delete_person`, `bublex_list_roles`, `bublex_create_role`, `bublex_update_role`, `bublex_delete_role`,
  `bublex_get_person_overview`. Creating an existing name returns it with `created: false`.
