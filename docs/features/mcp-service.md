# MCP service

MCP (Model Context Protocol) is an open standard that lets AI assistants use tools. Bublex has an MCP server built
in, so an assistant such as Claude Code, Claude Desktop or Bob Shell can read your accounts, notes and activities,
answer questions about them, and create or update records for you. It is the fastest way to set up many accounts,
people and notes at once, or to ask "what is open on Harbor Insurance?" from the tool you already work in.

![Settings, MCP: status, server address, access token and ready-made client setups](../assets/screenshots/settings-mcp.png)
*Settings → MCP, tab Connect: the server address, your access token and copy-ready setups for the common clients.*

Settings → MCP has two tabs (kept in the address as `?tab=connect` or `?tab=tools`):

| Tab | What is on it |
| --- | --- |
| **Connect** (opens first) | **Server** (address, tool counts, what the list costs), **Access token**, **Connect a client** with the setups, **Try asking**. |
| **Tools** | **Available tools**: every tool that is offered, folded by topic, with search, the call counts and **Reset counts**. See [Which tools are used](#which-tools-are-used). |

The MCP server is **always on**. It is part of the Bublex backend, so when Bublex runs, MCP runs on the same port
(`http://localhost:8000/mcp`) and works on the same data. Nothing extra has to be started.

## How to use it

1. Open **Settings → MCP**, tab **Connect**. Check that the status is green.
2. Click **Copy** next to the setup for your client. The copied text already contains your access token.
3. Paste it as described below and restart the client.
4. Ask your assistant a question, for example *"Which activities are overdue for Bluefield Energy?"*.

### Claude Code

```bash
claude mcp add --transport http --scope user bublex http://localhost:8000/mcp \
  --header "Authorization: Bearer <token>"
claude mcp list   # bublex should show as connected
```

`--scope user` makes Bublex available in every project.

### Claude Desktop

Claude Desktop only starts local commands, so it uses the `mcp-remote` bridge (needs Node.js). Open
**Settings → Developer → Edit Config** and add:

```json
{
  "mcpServers": {
    "bublex": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:8000/mcp", "--header", "Authorization:${BUBLEX_AUTH}"],
      "env": { "BUBLEX_AUTH": "Bearer <token>" }
    }
  }
}
```

Restart Claude Desktop afterwards.

### Bob Shell

Bob Shell is an optional command-line agent. Open its MCP settings (**Edit Global MCP**) and add:

```json
{
  "mcpServers": {
    "bublex": {
      "type": "streamable-http",
      "url": "http://localhost:8000/mcp",
      "headers": { "Authorization": "Bearer <token>" },
      "alwaysAllow": [
        "bublex_find", "bublex_get_account_overview", "bublex_get_person_overview",
        "bublex_get_customer_overview", "bublex_list_notes", "bublex_get_note",
        "bublex_search_notes", "bublex_list_action_items", "bublex_get_notifications"
      ],
      "disabled": false
    }
  }
}
```

`alwaysAllow` lists the tools Bob may use without asking each time. The example above only pre-approves read
tools. Add the names of write tools (for example `bublex_create_note`, `bublex_update_action_item`) if you want Bob
to change data without asking; leave the `*_delete_*` tools out if you want a confirmation for those. For a single
project, put the same block in `.bob/mcp.json`.

!!! tip "Prefer the in-app assistant?"
    [My AI Bubbler](agent-chat.md) uses the same tools inside Bublex and always asks before it changes anything.

## The access token

Every MCP client must send an **access token**. Without it, Bublex answers `401 Unauthorized`. The token also keeps
web pages you visit in your browser from reaching your notes.

- **Where:** *Settings → MCP → Access token*. It is hidden until you click **Reveal**; **Copy** copies it.
- **It never changes by itself.** It is created the first time it is needed and stays the same across restarts and
  updates. Set up a client once and it keeps working.
- **The setup snippets already contain it.** The **Copy** buttons copy the version with your real token.
- **Regenerate token** (with a confirmation) creates a new one. The old token stops working at once, so update
  every client afterwards: run the Claude Code command again (`claude mcp remove bublex` first), paste the new
  Claude Desktop and Bob snippets, and restart those apps.
- **Keep it private.** Anyone with the token who can reach Bublex can read and change your data. The token is
  stored in the Bublex database, so restoring a backup brings back the token that was current at that time.
- An assistant cannot read or change the token: there is no MCP tool for it.

Other protections need no setup: requests from other web sites (with an `Origin` header) are refused with `403`,
only the host names `localhost`, `127.0.0.1` and `[::1]` are accepted (add more with `BUBLEX_ALLOWED_HOSTS`, comma
separated), and `POST /mcp` must be sent as `Content-Type: application/json` (otherwise `415`). An administrator can
switch the token requirement off with the feature **MCP token required** (Settings → Admin → Features); the other
protections stay on.

## Asking questions fast

The overview tools answer relationship questions in **one call**. Names can be partial (a first name is enough)
and are matched ignoring case and accents (`rivera` finds `Rivera`, `jose` finds `José`). An ambiguous name returns
every match with a hint to narrow it down by id.

| Question | Tool |
| --- | --- |
| "Latest notes and activities for Sam and Riley?" | `bublex_get_person_overview` with `names: ["sam", "riley"]` |
| "Which accounts is Jamie assigned to?" | `bublex_get_person_overview` (the `accounts` list) |
| "Who is on the Bluefield Energy team, who are the contacts, what is open?" | `bublex_get_account_overview` with `name: "bluefield"` |
| "What do we have on Priya Nair?" | `bublex_get_customer_overview` |
| "What led to this note and which deadlines hang on it?" | `bublex_get_note_lineage` with `note_id` |
| "Which other notes are similar to this one?" | `bublex_get_related_notes` with `note_id` (titles, scores and what they share: products, people, tags; `same_account_only` for one account) |
| "Who or what is 'northwind'?" | `bublex_find` (accounts, people, contacts and note titles at once) |
| "What is overdue?" | `bublex_list_action_items` with `overdue`, `sort`, `assigned_person_id` or `person_ids` |
| "Which accounts do Alex and Sam work on?" | `bublex_list_accounts` with `person_ids` |
| "Notes mentioning X for contact Y" | `bublex_list_notes` with `customer_id`, `person_id` / `person_ids`, `updated_since`, `query` |

Notes assigned to a person are the notes they are explicitly linked to. Set `include_account_notes: true` on
`bublex_get_person_overview` to also get the newest notes of all their accounts.

Notes and activities show a short preview in compact results, and the people and contacts on them as `{id, name}` (no e-mail or phone). Pass `detail: true` (or `compact: false` on notes and activities) to the list tools for full rows, or `fields: ["name", "title"]` to get only some fields per row. For ordinary notes, `bublex_get_note` returns the full text by default. To read a long note in sections, pass `content_limit` and use the returned `next_content_offset` as `content_offset` on the next call. Sensitive notes leave the content and preview fields empty.

## Names instead of ids

The create and update tools for notes, activities and opportunities accept the **account by name** (`account`, name or id) and
**people by name** (`assignees`, a list of names or ids on notes and activities). The list tools take `account` and
`person_names` as filters. A name must match exactly one record; otherwise the tool says so and lists the candidates
("`Quirin` matches 2 people: Quirin Beta (id 7), Quirin Gamma (id 8). Use a fuller name or pass the id."). A misspelled
name gets a "Did you mean ...?" answer. Ids keep working everywhere; a name and an id for the same record can be sent together.

`bublex_create_action_items` creates up to 50 activities in one call. Top-level `account`, `assignees`, `due_date` and `status`
are defaults for every item. Rows are independent: a failed row is reported with its reason and the others are created.

## One list format

Every list tool returns the same envelope: `items`, `total` (all matches), `skip`, `has_more`, `next_skip` (the `skip` for the
next page, `null` on the last page) and `entity` (what the rows are). Pass `skip` and `limit` (up to 100) to page. The
search tool returns the best hits only (`total` is what it returned; raise `limit` for more).

## Fewer tools, fewer tokens

Every tool an assistant is offered comes with a description, and the assistant reads all of them before it answers.
With every feature switched on that is about 178 tools, or about 32,000 tokens; with the default switches 152 tools
and about 28,000 tokens. Assistants choose better from a short list, and small local models need one. Four things
keep the list short:

1. **Switch off what you do not use.** A feature that is off in *Settings → Admin → Features* offers no tools. Every
   switch there shows the tools it decides and what they cost, for example *22 MCP tools · about 3,100 tokens* for
   Goals.
2. **Take the delete, import and maintenance tools away.** The switch **Assistants: delete, import and maintenance
   tools** (on by default) holds every delete tool, the CSV and account import and export, re-indexing, the
   auto-archive run and its settings, the attachment storage, the goal settings and the webhook setup. Off: 27 fewer
   tools (about 2,800 tokens) with the default switches, and no assistant can delete anything. Reading, searching,
   creating, editing and archiving stay, and so do the read-only status tools and `bublex_get_sponsorship`.
3. **Pick a preset or turn single tools off.** In *Settings → MCP → Tools* choose **Everything**, **Daily work** or
   **Read only**, or tick only the tools you want (see [Presets and your own choice](#presets-and-your-own-choice)).
   This is the one place that decides for every assistant.
4. **Give one connection a shorter list (advanced).** On the Connect tab one client can be set up with only the Daily
   work or Read only tools of your choice (see [A shorter list for one connection](#a-shorter-list-for-one-connection)).

The numbers below are for the default switches; Settings → MCP shows yours. A token count is an estimate (characters
divided by four), good for comparing, not exact for a particular model.

**Good to know**

- An assistant reads the tool list when it connects. After you change a switch, a preset, a tool or the tool list of
  a connection, reconnect the assistant or start a new chat.
- A switch is a lock: a tool that is switched off is not listed and a call is refused, also for the AI Bubbler.
  A tool you turn off by hand in Settings → MCP → Tools is locked the same way. A tool list is not: it only shortens
  what one connection is offered, and a tool that is on can still be called by name.
- Claude Code loads the descriptions of MCP tools only when it needs them, so there a long list costs little. The
  list length matters most for other clients and for local models.

### Presets and your own choice

![Settings, MCP, tab Tools: the presets Everything, Daily work, Read only and Custom, with Daily work chosen](../assets/screenshots/settings-mcp-presets.png)
*Settings → MCP → Tools: one click on a preset; each one shows how many tools it offers and about how many tokens.*

Which tools assistants get is decided in one place: the tab **Tools** in *Settings → MCP*. You can start from a
preset and change single tools from there.

| Preset | Tools | About | What it offers |
| --- | --- | --- | --- |
| **Everything** | 152 | 28,000 tokens | Every tool that is switched on (the default). |
| **Daily work** | 30 | 9,100 tokens | Find, read and search, plus creating and editing notes, activities, accounts, contacts and opportunities. |
| **Read only** | 17 | 4,400 tokens | Find, read and search. Nothing is changed. |
| **Custom** | yours | yours | Shown when your ticks match none of the three. |

1. Open *Settings → MCP* and the tab **Tools**.
2. Click **Everything**, **Daily work** or **Read only**. The tools are set to exactly that preset at once, and
   **Undo** puts your choice before it back for a few seconds (also a Custom one).
3. To change single tools, open a topic and tick or untick them. The checkbox in front of a topic turns all of its
   tools off or on at once; when only some are on it shows a dash. As soon as your ticks differ from the preset,
   **Custom** is marked. Tick back to the preset's tools and the preset is marked again. **Custom** itself opens
   every topic, so the ticks are in reach.
4. Each change is saved at once. The summary line shows the result straight away, for example *30 of 178 tools
   offered, about 9.1k tokens · 122 turned off here*. The counts on the Connect tab follow too.
5. Reconnect the assistant or start a new chat, so it reads the new list.

![Settings, MCP, tab Tools: the topic Notes open, two tools turned off, Custom marked, the summary counts what is still offered](../assets/screenshots/settings-mcp-tool-choice.png)
*Two Notes tools turned off by hand: Custom is marked, and the summary counts the tools and tokens that are left.*

**Good to know**

- A tool that is off is not offered to any MCP client, Bob Shell included, and not to the AI Bubbler. A call to it
  is refused with *"... is turned off in Settings → MCP → Tools"*. Nothing else changes: the data stays, and the app
  itself still has every button.
- **Everything** replaces the former *Reset to default* button: it turns every tool on again.
- The presets are the same lists a connection can ask for on the Connect tab, plus `bublex_get_sponsorship`, which is
  always on. That is why Read only has 17 tools here and 16 on the Connect tab.
- **Required tools** stay on: `bublex_find` turns a name into an id, which almost every other tool needs, and
  `bublex_get_sponsorship` explains the free note limit to an assistant. Their checkbox is greyed out.
- Feature switches still decide on top. Tools of a **switched-off feature** are listed greyed out with the link
  *Switched off: Goals* (or the name of their feature), which opens that switch, and a preset does not count them.
  A tool you turned off stays off when its feature is switched off and on again.
- Bublex stores only the tools that are off, not the name of the preset; which preset is marked is read off your
  ticks. A new tool that comes with an update is on until you turn it off, so after an update Daily work or Read
  only can show as Custom; click the preset again to drop the new tool.
- The choice is stored in the database, so it travels with a backup and a restore. No database change was needed.

### A shorter list for one connection

![Settings, MCP, Connect a client: the tool list Daily work, and the setup command with ?toolset=core](../assets/screenshots/settings-mcp-tool-list.png)
*For advanced use: this one client gets only the Daily work tools of your choice.*

Most people only need the Tools tab. The setup you copy on the **Connect** tab uses **Your choice** by default: the
client gets every tool you chose on the Tools tab and follows when you change it there.

For a special case, for example a small local model that should only read while Claude Code keeps everything, choose
**Daily work** or **Read only** under **Tool list for this connection** before you copy the setup. The setup then has
`?toolset=core` or `?toolset=read` in its address, and this one client gets only the tools of that list **that are
also on in your choice**. Turn off `bublex_list_notes` on the Tools tab and no connection gets it.

A connection's list only shortens what that client is offered; a tool that is on can still be called by name. To lock
a tool away from every assistant, turn it off on the Tools tab or switch its feature off. Clients set up earlier with
`?toolset=` keep working as before.

### Which tools are used

![Settings, MCP, tab Tools: the summary line and the tools folded by topic, one topic open](../assets/screenshots/settings-mcp-tools.png)
*Settings → MCP → Tools: a summary line, then one fold per topic with its tools, tokens and calls.*

*Settings → MCP → Tools* shows every tool, whether it is offered, what it costs and how often it was called.

1. The summary line says how many tools are offered, about how many tokens they cost, how many you turned off and how
   many calls were counted.
   **Show all** opens every topic, **Hide all** closes them again.
2. The tools are folded by **topic**: the core topics (*Find and overview*, *Notes*, *Accounts, people and contacts*,
   *Activities*, *Reports and views*, *Opportunities, products and tags*, *Status*), then one topic per feature
   switch with tools of its own (for example *Goals*, *LinkedIn outreach*, *Today digest*), and *Data and maintenance*
   last. A heading shows the number of tools (*5 of 16 on* when some are off), the tokens of those that are on and
   the calls; a topic of a feature switch has the link
   **Feature switch**, which opens that switch in Settings → Admin → Features. Topics you open stay open until the
   browser tab is closed.
3. **Search** finds tools by name (with or without underscores), description or topic and opens every topic with a
   match. **All / Read / Create / update / Delete** filters by kind.
4. Each tool is one line: checkbox, name, description, tokens and calls, kind. Click a line to read the whole
   description.
5. **Most used** and **Largest** show one ranked list instead of the topics (the first 15, then **Show all**).

That tells you which features you can switch off without missing anything. Only the
tool name, the number of calls, the number of failed calls and the day of the last use are kept, in the file
`mcp_usage.json` in the Bublex data folder. What was asked is never stored, nothing is sent anywhere, and no MCP tool
can read the counts. **Reset counts** starts again from zero.

## Toolsets

The tool list of a connection is a *toolset*. A client asks `tools/list` for one with `POST /mcp?toolset=read`, the
header `X-Bublex-Toolset: core`, or `params.toolset` in the request. Several sets can be combined with commas
(`read,admin`). Without a toolset you get every tool of your choice (Settings → MCP → Tools). A toolset only shortens the list; every
tool that is switched on stays callable. A tool turned off by hand in Settings → MCP → Tools is in no toolset and
cannot be called. An unknown toolset is an error.

| Toolset | What is in it |
| --- | --- |
| `read` | About 16 read-only tools that answer most questions: find, the overviews, the meeting brief, list and search notes, activities, accounts, people, opportunities, Today, duplicate and tag suggestions, note lineage. |
| `core` | `read` plus the day-to-day writes: notes, activities (also in batch), accounts, contacts, note links, opportunities, and the formatting guide. |
| `write` | Everything except the admin set. |
| `admin` | Settings, storage and index, backups, import and export (also CSV), goal settings, webhook setup, e-mail and voice, and all delete tools. |
| `all` | Every tool of your choice in Settings → MCP → Tools (default). |

## Errors

A tool that cannot do what you asked answers with a normal result that has `isError: true` and one sentence that says
what to change ("No account named 'Acmee'. Did you mean: Acme Retail (id 3)?"). Bublex writes that sentence itself; the
text of an unexpected server error is never sent to the client (it is in the Bublex log). JSON-RPC error `-32602` is
used only for a malformed request: an unknown tool name, no `name`, `arguments` that is not an object, or an unknown toolset.

## Good to know

- **Switched-off features have no tools.** A feature that is off in Settings → Admin → Features (for example Goals,
  Outgoing webhooks, LinkedIn outreach, My sources, Email capture, Voice notes) offers none of its tools: they are not
  in `tools/list`, not offered to the AI Bubbler, and a call answers that the feature is switched off. Settings → MCP
  (tab **Tools**) lists how many tools are hidden and what that saves. Reconnect the MCP client after switching a feature on or off.

- **AI switched off.** With **AI** off (Settings → Admin → Features) the tools that only call a model are hidden
  (`bublex_ask_account`, `bublex_run_playbook`, `bublex_summarize_meeting`, `bublex_generate_linkedin_outreach`,
  `bublex_check_note_goals`, `bublex_scan_goals`, `bublex_draft_goal_achievement`, `bublex_start_goal_review`,
  `bublex_reindex_notes`). `bublex_search_notes` finds words only and says so with `words_only: "ai_off"`. Any other
  tool that would need the model answers with an error whose `structuredContent.error` is `ai_off`, at once.

- **Search by meaning off.** With **Search by meaning (vector store)** off, or while the vector store could not be
  opened at start, `bublex_search_notes` finds words only and says why in `words_only` (`vector_store_off`,
  `vector_store_unavailable`; `ai_off` while AI is off) with a `hint`. `bublex_get_index_health` reports the state in
  `vector_store` (`enabled`, `reason`, `message`). `bublex_reindex_notes` is hidden while the switch is off and answers
  with the reason while the store is unavailable. `bublex_get_related_notes` returns `mode: "words"` (shared tags and
  words) and `bublex_check_duplicates` `semantic_off` with the reason.

- **No duplicates by accident.** The create tools for accounts, people, contacts, roles, clusters, product
  highlights, note templates, opportunities and note links return the existing record with `created: false` when
  the name (for contacts: the e-mail; for opportunities: the link) already exists. Pass `allow_duplicate: true` on
  accounts, people and contacts to create one anyway. `bublex_create_note` does not check, so call
  `bublex_check_duplicates` first.
- **Add instead of replace.** Relationship fields take a full list (`account_ids`, `person_ids`, `customer_ids`,
  `cluster_ids`) or the additive `add_*_ids` / `remove_*_ids`, so "add Sam to Acme Retail" does not need the whole
  team again. A person's role can be set by `role_id` or by `role` name; `null` clears it.
- **Edits can be rolled back.** Changing a note's title or text through MCP keeps the previous text as a version
  (at most one per 10 minutes).
- **Saving never waits for the AI.** Notes are saved even when Ollama or the vector store is offline. The result says
  `embedding_ready: false` and `embedding_queued`; progress is in Settings → AI and models → Search index.
- **Delete tools delete at once.** Deleting a note also cleans up its images, links, opportunity references and
  search vectors. Deleting a tag removes it from every note. If no assistant should delete, switch off
  **Assistants: delete, import and maintenance tools** in Settings → Admin → Features.
- **Stacking follows its switch.** With **Related-note stacks** off, `bublex_stack_note` is hidden and
  `bublex_create_note_link` refuses `link_type: "stacked"`; the other link types work as before.
- **Archived and personal data** stay out of lists unless you pass `include_archived` or `include_private`.

## Tool overview

**Overviews and helpers (read-only):** `bublex_find`, `bublex_get_person_overview`, `bublex_get_account_overview`,
`bublex_get_customer_overview`, `bublex_get_note_lineage`, `bublex_get_related_notes`, `bublex_check_duplicates`, `bublex_suggest_note_metadata`,
`bublex_get_formatting_guide`, `bublex_get_cleanup`, `bublex_get_account_changes`, `bublex_get_account_timeline`, `bublex_get_meeting_brief`,
`bublex_get_product_heatmap`, `bublex_get_statistics_insights` (trending tags, products and accounts, sensitive notes as counts, activity runtime, weekly flow; `window_days`, `weeks`, `sections`), `bublex_get_history` (change history of a record or an account, newest first, `since`, compact rows), `bublex_get_week_review`, `bublex_find_note_promises`, `bublex_get_manager_report_data`.

**Read:** `bublex_list_accounts`, `bublex_get_account`, `bublex_list_notes`, `bublex_get_note`, `bublex_search_notes`, `bublex_list_tags` (tags most used first, with note counts),
`bublex_list_action_items`, `bublex_list_people`, `bublex_list_customers`, `bublex_get_notifications`,
`bublex_get_update_status`, `bublex_get_ai_activity` (which feature runs on which provider and model, whether Ollama is reachable: `ai.reachable`, and the default chat model it lacks: `ai.missing_model`, and `tasks`: what can be stopped, each with the `id` for `bublex_stop_ai_task`; every running task in `ollama.active` carries `feature`, `feature_label`, `provider`, `model`, `started_at` and `title`, and `index.embedding_model` is the model of the last indexing request), `bublex_get_index_health`, `bublex_get_storage_info`, `bublex_get_doctor` (versions, Ollama and models, disk, integrity, migrations, index, backups), `bublex_list_backups`,
`bublex_get_auto_archive_status`.

`bublex_search_notes` runs the same search as the Search page (`search_type` hybrid by default, fulltext or semantic; `sort` relevance or newest) and says for each note why it matched (`match`, `score`, `matched_terms`) with a `snippet` around the hit. Sensitive notes are listed without any text. `query` is at most 200 characters. When no note contains the words and nothing is clearly similar by meaning, the answer is empty with `closest_available: true` and a `hint`; call again with `relaxed: true` to list the closest notes anyway (the answer carries `relaxed`).

| Area | Tools |
| --- | --- |
| Notes and activities | `bublex_create_note`, `bublex_update_note` (also `add_update`, `is_pinned`, move to another account), `bublex_merge_notes`, `bublex_bulk_update_notes` and `bublex_bulk_update_action_items` (one action on up to 200 rows, compact result, `dry_run`), `bublex_create_action_item`, `bublex_create_action_items` (batch), `bublex_update_action_item` (`due_time`, `due_end_time`, `include_in_calendar`, `is_archived`) |
| Accounts | `bublex_create_account` (also `icon_name`, `color`, `icon_color`: an icon name as `ShoppingCart`, `shopping-cart` or `zap`, colours as `#RRGGBB`; `bublex_update_account` takes the same), `bublex_update_account`, `bublex_set_account_health`, `bublex_get_account_impact`, `bublex_archive`, `bublex_restore`, `bublex_list_archive` (the archive page: one kind filtered and paged, counts per kind; `deleted` = notes in Recently deleted, which `bublex_restore` brings back with `kind: note`) |
| People and contacts | `bublex_create_person`, `bublex_update_person`, `bublex_create_customer`, `bublex_update_customer` |
| Roles and clusters | `bublex_list_roles`, `bublex_create_role`, `bublex_update_role`, `bublex_delete_role`, `bublex_list_clusters`, `bublex_create_cluster`, `bublex_update_cluster`, `bublex_delete_cluster` |
| Opportunities | `bublex_list_opportunities` (`stage`, `outcome`, `stale_days`), `bublex_get_opportunity_summary`, `bublex_create_opportunity`, `bublex_update_opportunity` (`add_note_ids`, `remove_note_ids`, `action_item_ids`), `bublex_delete_opportunity` |
| Note links and stacks | `bublex_list_note_links`, `bublex_create_note_link`, `bublex_delete_note_link`, `bublex_stack_note` (put a note under another in the notes list), `bublex_unstack_note` |
| Recurring activities | `bublex_list_recurring_action_items`, `bublex_create_recurring_action_item`, `bublex_update_recurring_action_item`, `bublex_delete_recurring_action_item` |
| Product highlights | `bublex_list_product_highlights`, `bublex_create_product_highlight`, `bublex_update_product_highlight`, `bublex_delete_product_highlight` |
| Note templates | `bublex_list_note_templates`, `bublex_create_note_template`, `bublex_update_note_template`, `bublex_delete_note_template` |
| Saved views | `bublex_list_saved_views`, `bublex_create_saved_view`, `bublex_update_saved_view`, `bublex_delete_saved_view` |
| Today and notifications | `bublex_get_notifications`, `bublex_dismiss_notification`, `bublex_snooze_notification` (`days` 1 to 3650; the app's *Until I undo* is 3650), `bublex_restore_notification` |
| Activity settings | `bublex_update_auto_archive_settings`, `bublex_run_auto_archive`, `bublex_restore_auto_archived` |
| Search index | `bublex_get_index_health`, `bublex_reindex_notes` |
| AI activity | `bublex_get_ai_activity`, `bublex_stop_ai_task` (stop one task by `id`, for example `call:12` or `job:goal_review`, or everything with `all: true`; the model call ends and nothing half-written is saved) |
| Calendar | `bublex_export_ics`, `bublex_import_ics` ([Calendar](calendar.md)) |
| E-mail | `bublex_import_email`, `bublex_get_email_capture_status`, `bublex_run_email_watcher` ([E-mail capture](email-capture.md)) |
| Voice | `bublex_get_voice_status`, `bublex_transcribe_audio`, `bublex_summarize_meeting` ([Voice notes](voice-notes.md)) |
| Attachment storage | `bublex_get_attachment_storage`, `bublex_update_attachment_storage` |
| Sponsorship | `bublex_get_sponsorship` (read-only: plan, end date, note count and limit; the token is entered by a person, see [Sponsorship](../settings/sponsorship.md)) |
| Merge, CSV, export | `bublex_find_merge_candidates`, `bublex_merge_records`, `bublex_export_data`, `bublex_preview_csv_import`, `bublex_import_csv` ([Merge, CSV import and data export](merge-import-export.md)) |
| Share with a colleague | `bublex_export_share`, `bublex_preview_share_import`, `bublex_import_share` ([Share with a colleague](share.md)) |
| Account handover | `bublex_export_account`, `bublex_preview_account_import`, `bublex_import_account` (feature *Account export and import*, off by default) |
| LinkedIn | `bublex_list/create/update/delete_linkedin_contact(s)`, `bublex_update_linkedin_contact_info`, `bublex_list/create/update/delete_linkedin_outreach(es)`, `bublex_get_linkedin_options`, `bublex_generate_linkedin_outreach`; `follow_up_due` lists whose turn it is ([LinkedIn](linkedin-outreach.md)) |
| Goals | `bublex_list_goals`, `bublex_get_goal`, `bublex_create_goal`, `bublex_update_goal` (also group, status, archive and restore; groups themselves are managed on the Goals page), `bublex_delete_goal`, `bublex_copy_goals` (copy the goals of a year into another), `bublex_list_goal_suggestions`, `bublex_create_goal_achievement`, `bublex_update_goal_achievement` (accept or dismiss a suggestion, archive, restore), `bublex_delete_goal_achievement`, `bublex_get_note_goals` and `bublex_check_note_goals` (a note or a completed activity), `bublex_scan_goals` (check the whole year), `bublex_draft_goal_achievement` (AI writes an achievement, not saved), `bublex_export_goals`, `bublex_update_goal_settings` (link to the company goal tool); the year review: `bublex_get_goal_review` (summary, proposals, questions with three answers, suggested status), `bublex_start_goal_review`, `bublex_delete_goal_review`, `bublex_goal_review_proposal` (apply, dismiss, revert), `bublex_goal_review_answer` (answer, skip, revert), `bublex_goal_review_status` ([Goals](goals.md)) |
| Webhooks | `bublex_list_webhooks`, `bublex_create_webhook`, `bublex_update_webhook`, `bublex_delete_webhook`, `bublex_test_webhook` (feature *Outgoing webhooks*, off by default; no tool shows a signing secret) ([Webhooks](webhooks.md)) |
| Connected tools | `bublex_create_review_deck` (feature *Review deck*; `dry_run` shows every line first) ([Review deck](review-deck.md)), `bublex_import_contacts` (features *Contacts import* and *Assistants: delete, import and maintenance tools*; `dry_run` first) ([Contacts import](contacts-import.md)), `bublex_sync_tasks` (feature *Task sync*; `dry_run` first) ([Tasks](task-sync.md)), `bublex_create_note_from_chat` (feature *Chats as notes*; `dry_run` first) ([Chats](chat-capture.md)), `bublex_search_company_pages` (feature *Company search*) ([Company search](company-search.md)), `bublex_create_notebook_sources` (feature *NotebookLM*; lists first, sends with the `confirm` code) ([NotebookLM](notebooklm.md)) |
| My sources | `bublex_get_personal_sources`, `bublex_import_personal_sources`, `bublex_get_account_matches`, `bublex_get_presales_loop`, `bublex_get_account_wiki`, `bublex_get_account_brief`, `bublex_ask_account`, `bublex_get_account_news` (without `account_id` the newest headlines of all feeds), `bublex_list_playbooks`, `bublex_run_playbook`, `bublex_search_wiki` (wiki pages by words and meaning, with a passage, a longer one for the best hit and `next_step` when the page holds more; `account_id` = only pages usable for that account), `bublex_get_wiki_page` (with `named_in`: the notes that name the page's product or tag), `bublex_get_wiki_topics` (products and tags that have a wiki page), `bublex_check_wiki` (what Bublex reads in the wiki folders), `bublex_import_activities` ([My sources](personal-sources.md), [The wiki folder](wiki-folder.md)) |
| Delete | `bublex_delete_note` (`permanent` true or false; left out, the feature **Recently deleted notes** decides whether it can be restored), `bublex_delete_action_item`, `bublex_delete_account`, `bublex_delete_person`, `bublex_delete_customer`, `bublex_delete_tag` |

Opportunities can carry a pipeline: `stage` (`engage`, `qualify`, `design`, `propose`, `negotiate`, `closing`,
`closed`), `outcome` (`won`/`lost`, only when closed), `amount`, `currency` and `last_checked` (`YYYY-MM-DD`). A new
Salesforce opportunity starts as `engage`, 5000 EUR unless you pass other values. Each opportunity has a stable
numeric `id` that never shifts when another one is deleted.

## Formatting guidelines for AI clients

Notes and activities written by an AI client should look like the ones you write yourself. The rules are short and
use only what the note editor can show. Read them with `bublex_get_formatting_guide` (`kind`: `note`, `activity`,
`writing` or `all`); the create and update tool descriptions carry a short version, and My AI Bubbler has them built in.

**The guide in short**

- Title: short and specific, up to 80 characters, no date (use the date field), no trailing period.
- Note text is markdown with `##` and `###` headings only (the title is shown separately). Meeting notes use *Goal*,
  *What we discussed*, *Decisions*, *Next steps* (and *Open points*).
- Lists use `- `, steps `1.`, tasks `- [ ]`. Tables are GFM tables with a header row and a blank line around them.
- Dates in the text as `DD.MM.YYYY`, times as `HH:MM` (24 hours). Date fields such as `due_date` stay `YYYY-MM-DD`.
  No HTML, no emoji headings.
- Activity: a short verb phrase as title, one or two lines of description, a `- [ ]` checklist for steps. Long
  material belongs in a note.

**What to use when** (`kind: writing`)

| Situation | What the AI writes |
| --- | --- |
| Three or more items with the same attributes | A table. Two items or free text: bullets. Never a one-column table. |
| A long transcript, chat or e-mail thread | `## Summary` first (two to four bullets), then the sections, condensed. |
| A longer note (briefing layout) | `## Summary` starts with a `>` quote holding the current status, then two to four bullets. Next steps follow, then the overview sections, then the updates, each update opening with a `>` quote with its key message. Tables stay narrow (two or three short columns); contact details of the main person go in one line below the table. `---` only separates the big parts. |
| Things somebody has to do | Under `## Next steps` as `- [ ] **Owner**: action (by DD.MM.YYYY)`. Steps with owner and date are offered as activities. |
| Adding to an existing note | The note is kept. A new event goes **on top** as `## Update DD.MM.YYYY`, newest first. `bublex_update_note` takes `add_update` (plus optional `update_source`, `update_date`) and inserts it itself. |
| Protecting a change from lost updates | `bublex_update_note` and `bublex_update_action_item` take an optional `expected_updated_at` (the `updated_at` you read). If the record changed since, nothing is written and the result is an error (`isError`, `error: edit_conflict`) with `current_updated_at`: read it again, merge and retry, or leave the argument out to overwrite. |
| A chat answer (not stored) | One sentence first, then bullets; notes named as `#136 Title`. |

**Fixed automatically** (the meaning never changes): a first heading that repeats the title is dropped, `#` becomes
`##`, bullets, numbering and task boxes are normalised, blank lines and trailing spaces are tidied, simple HTML becomes
markdown, and a title loses surrounding `**`, a leading `#` and a trailing period.

**Only reported:** titles over 80 characters or starting with a date, tables without a header row, ambiguous dates
such as `01/02/2026` (dates are never rewritten), am/pm times, HTML without a markdown equivalent, emoji in headings,
an unclosed code fence, overly long activity descriptions, long notes without sections.

Each create or update result that fixed or noticed something carries `formatting_notes` (`fixed: ...`, `check: ...`,
at most eight). The REST API and the editor are not affected.

## Renamed tools

Bublex used to be called Synaptik, and its tools were called `synaptik_*`. They are now `bublex_*`. Calls to the old
names still work as hidden aliases, and the endpoint `/mcp` did not change. Use the new names when you next edit a
client's allow list, then reconnect the client. See [Move to GitHub and older installs](../getting-started/move-to-github.md).

## What is not available through MCP

Some things stay in the app on purpose, because they need a person to look first or would expose more of your
computer than an assistant needs: the database browser, restoring backups and backup passphrases, file system
browsing, file uploads, prompt editing, debug logs, the update button, the access token itself and choosing which
AI provider runs a feature.

## For API and MCP users

**Protocol.** Streamable HTTP with JSON-RPC at `/mcp`: `initialize` (protocol versions `2025-06-18`, `2025-03-26`,
`2024-11-05`), `tools/list` (every tool carries `annotations`: `readOnlyHint` and `destructiveHint`, and tools that change data also `idempotentHint`; optional `toolset`) and
`tools/call` (a failing tool is a result with `isError: true`). Notifications get `202 Accepted`. A `GET` with
`Accept: text/event-stream` returns `405`; a plain `GET` returns server metadata with the names of the tools that
are offered (switched-off features are left out, as in `tools/list`). The server does not announce changes of the
tool list (`listChanged` is `false`): a client sees a changed switch when it connects again.

**What the list costs.** `GET /api/mcp/status` lists the offered tools with `tokens` (about, characters / 4),
`toolsets` (`read`, `core`), `calls`, `errors`, `last_used`, `topic` (the group Settings → MCP → Tools lists it
in) and `topic_feature` (the feature switch that topic stands for, or `null` for a core topic), the `hidden_tools` with `feature`, `feature_key`, `tokens` and
`topic`, and the totals `tokens_offered` and `tokens_hidden`. Every row also has `order` (its place in the server's
list) and the offered rows `required`; `deselected_tools` (same fields as `tools`) are the tools turned off by hand,
with `tokens_deselected`, and a hidden row says with `deselected` whether it is also turned off by hand.
`GET /api/mcp-settings/tools` returns the choice (`off`, `required`, `customized`), `preset` (`all`, `core`, `read` when
the choice equals that preset, else `custom`) and `presets` (key, label, description and the tool names of each, from
the same definitions as `?toolset=` plus the required tools); `PUT /api/mcp-settings/tools` with `{"off": [...]}`
replaces the choice, `{"off": []}` turns every tool on, `{"preset": "core"}` sets it to exactly that preset, and an
unknown or required tool or an unknown preset is refused with `422`.
No MCP tool reads or changes the choice: an assistant must not decide which tools it is offered.
`GET /api/admin/features` adds to every switch
`mcp_tools`, `mcp_tokens` and `mcp_tools_offered`. `POST /api/mcp/usage/reset` forgets the call counts.

```bash
TOKEN=<token from Settings → MCP>
curl -s http://localhost:8000/mcp -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "bublex_search_notes", "arguments": {"query": "renewal", "limit": 5}}
      }'
```

**Local access.** The backend listens on `127.0.0.1`. If you put it behind a proxy, add the host name to
`BUBLEX_ALLOWED_HOSTS`. Requests that do not come from this computer always need a login or token (see
[Security and login](../settings/security.md)); the MCP token keeps working for `/mcp`.

| What you see | What it means |
|---|---|
| `401 Unauthorized` | The token is missing, wrong or was regenerated. Copy it again from Settings → MCP. |
| `403` "Host not allowed" | The host name is not `localhost`, `127.0.0.1` or `[::1]`. Add it to `BUBLEX_ALLOWED_HOSTS`. |
| `403` "Cross-site request blocked" | A web page tried to call the endpoint. This is intended. |
| `415` | `POST /mcp` was not sent as `Content-Type: application/json`. |

Scripts can read the token with `curl -s http://localhost:8000/api/mcp-settings` (field `token`) or
`./scripts/bublex.sh status --json` (`mcp.token`). Neither is available through MCP.
