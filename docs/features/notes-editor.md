# Writing notes

Notes are the heart of Bublex. Each note belongs to an account and records what happened: a customer meeting, an on-site visit, a call, an internal discussion or an e-mail. You can link people, customer contacts, tags, files and opportunities to it, so you find everything again later.

![Notes workspace: accounts, notes, the open note and its context](../assets/screenshots/home-notes.png)
*The notes workspace with the example data: accounts on the left, the notes of Acme Retail, and the open note with its context tiles.*

## How to use it

### The workspace

Click **Notes** in the dock. The workspace has three parts:

| Part | What it shows |
| --- | --- |
| **Accounts** (left) | Every account, grouped by cluster or as one flat list. Search and filter it from the **Filters** menu. |
| **Notes** (middle) | The notes of the selected account, with **New** to add one. |
| **Note** (right) | The open note and its [context panel](insights-rail.md). |

When you open the app without choosing anything, Bublex opens your most recently changed note. Selecting an account opens its newest note. The address in the browser always points to the open note, so you can bookmark it.

### The accounts list

- **Clusters or Flat.** *Clusters* groups accounts by cluster; *Flat* shows one list.
- **Order.** Sort by newest or oldest activity, newest or oldest created, or A–Z. The date used is shown under each account. Sorting by oldest activity is a quick way to find accounts that have gone quiet.
- **Badges.** A red circle counts the account's open activities. An amber circle counts opportunities not checked for a while. When an account has both, they overlap as a small stack.
- **Many notes.** An account shows its first 50 notes. **Load more** adds the next 50. Opening a note that is not loaded yet (from search or a link) keeps loading until it appears.
- **The account header.** Above the notes: the account's name with its region and number of notes, then one strip of tabs, **People · Opps · Activities · Pictures · Links**, each with its count (a tab opens that part next to the note, click again to close). Below: the sort button with its current order, **Select**, **Chat** and **+ New**. In a very narrow column, Select and Chat move into a **…** menu.
- **Note order.** Notes are sorted by the date they were **created**, newest first, so editing an old note does not move it to the top. The sort button also offers *Updated* and *Custom* (drag to reorder). The choice is remembered per browser and per Mac app window, so a browser can show another order than the Mac app; only the date orders are grouped by Today, Yesterday and so on.
- **Stacks.** Drag a note card onto another to stack it under that note or to merge the two. See [Stack notes by hand](note-lineage.md#stack-notes-by-hand).
- **Related notes as one stack.** Notes linked to each other sit together as one stack that opens into their thread (feature switch *Related-note stacks*, on by default). See [Related notes in the notes list](note-lineage.md#related-notes-in-the-notes-list).
- **Suggested related notes.** Next to an open note, the Related Notes tile suggests notes close in meaning that are not linked yet: Link or Hide. See [Suggested related notes](note-lineage.md#suggested-related-notes).
- **Date groups.** When notes are sorted by date, they are grouped like an inbox: Today, Yesterday, This week, Last week, This month and so on. Click a group header to fold it.

### Write a new note

1. Select the account and click **New**.
2. Optionally pick a **template** (see below).
3. Type a **title**, or click **Generate** next to it to let the AI write one from the text.
4. Choose the **date** and the **meeting type**.
5. Write the note. Headings, lists, checkboxes, tables and links all work.
6. Add **people**, **customer contacts**, **tags** and **links** in the side fields.
7. Click **Save** (keeps the editor open) or **Save & Close**. `Cmd/Ctrl+Enter` saves too.

### Tags

Click into **Tags** to see the tags your notes use, the most used first, with how many notes carry each one. The eight most used are always shown; **More tags** opens the rest. Type to search all of them, tags that start with your text come first.

![Tag picker: the most used tags first, the rest under More tags](../assets/screenshots/note-tag-picker.png)
*The tag picker of a new note in the example data.*

- **A new tag** is added with **Enter** or **Add “…” as a new tag**. Once the note is saved, the tag is offered in every editor from then on.
- Typing an existing tag in other letters (`analytics` for `Analytics`) uses the existing spelling, so you do not get two versions of one tag.
- A tag that is no longer on any note disappears from the list. The built-in examples (Data platform, Analytics, Security and so on) are offered at the end while nobody uses them.
- Tags of personal accounts are not counted or offered in business notes.

### Start from a template

Templates give a note a ready structure, for example a meeting with *Goal*, *What we discussed*, *Decisions* and *Next steps*. Pick one when you create a note; the editor fills in the text and you complete it.

![Starting a note from a template](../assets/screenshots/note-new-from-template.png)
*Choosing a template for a new note.*

Bublex ships a few built-in templates. You can add your own; built-in ones stay read-only.

### Note types

Every note has one of these types, each with its own colour and icon:

| Type | When to use |
| --- | --- |
| **Customer** | A remote or online customer meeting. |
| **On-site Customer** | A meeting at the customer's location. Also stores a **city** and **address**. |
| **Partner** | A meeting with a business partner. |
| **Internal** | An internal team note. |
| **Email** | A note created from an e-mail ([E-mail capture](email-capture.md)). |
| **Generic** | Anything else. |

### On-site notes

An on-site note records where the meeting took place. Pictures you take on location can be added as attachments and show up with the note.

![On-site note with location and photos](../assets/screenshots/note-onsite.png)
*An on-site customer note with its place and photos.*

### The editor

The editor opens full-window, with one top bar for everything.

- **Rich text** is the default view: you type and formatting appears as you go.
- **Preview** shows the finished note; **Raw** shows the underlying Markdown. Notes are stored as Markdown, so they stay portable.
- Tables written in Markdown are shown as real tables.
- **Paste an image** from the clipboard and it is uploaded and placed in the text. **Draw** opens a canvas; the drawing is saved as a picture in the note.
- **AI rewrite** tidies the text without losing information, in German, English or the note's own language. You see the changes before you apply them, and you can undo afterwards. **Generate** writes a title. More in [AI features in notes](ai-services.md).
- **Record** dictates text into the note. See [Voice notes](voice-notes.md).
- **Suggest tags and links** looks through the text and offers products from your [Product highlights](../settings/product-highlights.md), tags you already use, and team members and customer contacts named in the text. Nothing changes until you click **+** on a suggestion. This is a plain text comparison, no AI involved.

### Keyboard shortcuts

| Key | What it does |
| --- | --- |
| `Tab` / `Shift+Tab` | Indent or outdent (nests list items) |
| `Esc`, then `Tab` | Leave the text field with the keyboard; a second `Esc` closes the editor |
| `Enter` | Continue a list; `Enter` on an empty item ends it |
| `Cmd/Ctrl+B` / `I` | Bold / italic |
| `Cmd/Ctrl+K` | Raw view: insert a link |
| `Cmd/Ctrl+Shift+X` | Raw view: toggle a `- [ ]` checkbox |
| `Cmd/Ctrl+Enter` | Save |
| Paste a URL over selected text | Turns the text into a link |

The activity editor and the prompt editors use the same keys. App-wide shortcuts (command palette, `?`, `/`, `j` / `k`) are described in [Home and workspace](workspace-layouts.md#command-palette-and-keyboard-shortcuts); in the notes list, `j` / `k` move, `Enter` opens and `e` edits the highlighted note.

### People and customer contacts on a note

A note can be assigned to any number of **people** (your own team, partners) and **customer contacts**. The account says *where* a note lives; the assignees say *who* it concerns.

- The pickers list the account's team and contacts first.
- Someone new? Click **New**, type the name, and the person is created, added to the account and selected in one step.
- Click a name in the **People** tile of a note to see title, e-mail, phone and address, and to edit them. Changes apply everywhere that person appears.
- Assignees show as initials on the note card (hover for names).

### Links

Add Salesforce, Box, SharePoint, Mural, monday.com and other links to a note. The right icon is detected from the address. **Add → Assign existing…** picks links the account already has, grouped by type.

### Auto-save and drafts

- **Auto-save** is off by default. Switch it on in the editor's status line and changes are saved about 5 seconds after you stop typing (and every 60 seconds). The first auto-save of a new note creates it, so pictures and links have something to attach to.
- **Drafts are always kept.** While you edit, Bublex keeps a copy of your unsaved changes in this browser. If the browser crashes or you close the tab, you see *Unsaved changes were found for this note* the next time you open it: **Restore draft** or **Discard draft**. Drafts older than 30 days are removed.
- **Closing with unsaved changes** asks **Save and close**, **Discard changes** or **Keep editing**. Nothing is thrown away silently. The same rule applies to every window in Bublex.
- If the note was saved somewhere else after your draft started (another computer, an AI client), the banner tells you, and you choose which version to keep.

### Two windows, one note

If the note was saved somewhere else after you opened it (a second window or tab, another computer, or an AI client through MCP), saving does not silently overwrite it. Bublex shows **This was changed elsewhere** with three choices:

- **Reload** puts the newer saved version into the editor and drops your edits.
- **Keep my version** saves your text over the newer one. The newer text always goes into the version history, so you can bring it back.
- **Cancel** leaves the editor as it is so you can copy what you need first.

!!! warning "Drafts on a shared computer"
    Drafts are stored as plain text in the browser, including the text of sensitive notes. On a shared computer, use your own browser profile.

### Duplicate warnings

Before a new note is saved for the first time, and when you create a new person, customer contact or opportunity link from the editor (or a person or contact in Settings), Bublex checks whether it already exists. If it does, you can **open or use the existing one**, **save anyway**, or **cancel**. Nothing is ever merged or blocked.

| Kind | Counts as the same when |
| --- | --- |
| Note | Same title or text on the account, or very similar text (needs the local AI model) |
| Person | Same name, ignoring case, accents and word order (*Morgan, Alex* = *Alex Morgan*) |
| Customer contact | Same name, or the same e-mail address |
| Opportunity link | Same link, same Salesforce opportunity, or the same title on the account |

### Version history

Every time you change a note's title or text, the previous state is kept. Open **… → Version History** to see all versions, view or compare them, and **Restore** an older one.

![Version history of a note](../assets/screenshots/note-versions.png)
*Comparing two versions of a note.*

### Tick a checkbox while reading

Lines written as `- [ ] text` show a checkbox. Click it in the open note to mark it as done, click again to open it. The tick is saved at once, without the editor.

A tick is an edit: the note's *updated* date changes and the version history keeps the earlier text. If the note was changed somewhere else in the meantime, Bublex shows the current text and asks you to tick again. A sensitive note must be revealed first.

### Pin a note

Keep the notes you need every day at the top of an account.

1. Point at a note in the notes list and click the **pin**. In an open note, choose **… → Pin to top**.
2. The note moves to the **Pinned** group above all others, in every sort order.
3. Click the pin again, or choose **… → Unpin**, to put it back.

Pinning does not change the date of the note. In *Custom* order a pinned note keeps its own place for when you unpin it. A stack is shown under *Pinned* when one of its notes is pinned.

### Export as PDF

**… → Export as PDF** saves the open note as an A4 PDF. It contains the title, the details (account, type, dates, people, contacts, tags), the text, a table of the note's activities and the list of linked notes. The file is made in your browser; nothing is sent anywhere. Chrome, Edge and the Bublex Mac app ask where to save it; Safari and Firefox download it.

### The note's … menu

Besides PDF and versions, the **…** menu of a note has **Pin to top**, **Duplicate**, **Move to account…**, **Merge with…**, **Lineage graph**, **Dependencies**, **Regenerate embedding**, **Archive**, **Mark sensitive** and **Delete**. Deleting is final, unless you switch on [Recently deleted](archive.md#recently-deleted).

### Select several notes

Click **Select** in the notes toolbar (the checkbox icon). A round box appears on every note.

1. Click the box, or the note, to tick it. **Shift-click** ticks everything between the last note you ticked and this one. Press **x** (or Space) on a focused note to tick it.
2. The bar at the bottom shows how many are selected. **Select all** ticks everything listed. Then use **Archive**, **Tag**, **Assign** (or unassign) a person, **Move** to another account, **Merge** or **Stack**.
3. Archive and Move show a message with **Undo**. If some notes cannot be changed, the message says how many failed and those stay selected so you can try again.
4. **Esc** or the x clears the selection and leaves select mode.

One action takes at most 200 notes. Sensitive notes work like any other note here, and their text is never shown or sent back.

## Good to know

- **Titles are limited to 200 characters.** A counter next to the title (*37 / 200*) turns amber at 180 and red at 200; longer text is cut when you type or paste it. Older notes with longer titles stay as they are until you edit the title. Lists show a long title shortened, with the full title as hover text.
- On a narrow window the note header folds its secondary buttons into the **...** menu, the notes toolbar folds *Select* and *Chat* into one **...** button.
- Version history keeps the 50 newest versions plus the first one. To avoid one version per keystroke, a new version is recorded at most about every 90 seconds. Two changes are always recorded: **Keep my version**, and taking a picture out of the text.
- A picture you pasted and take out of the text again is deleted only when no version of the note and no other note shows it. Restoring an older version brings its pictures back. A picture added with **Attach file** stays until you delete it.
- Web addresses are kept exactly as you type them, also with `_` or `*` in them. Lists indented by 2 or 3 spaces or by a tab keep their levels; the editor writes them with 4 spaces per level.
- A note edited after it was created shows "updated DD.MM.YYYY HH:MM" next to its date.
- A **sensitive** note exports only its title and details to PDF, unless you reveal it first. See [Privacy on screen](sensitive-notes.md).
- Pictures in the PDF show as "[image]"; emoji may be left out.
- Linking notes to each other, stacks and merging are explained in [Related notes, lineage and merge](note-lineage.md).
- Old notes saved with the type *online* are shown as **Customer**.
- An admin can turn off duplicate warnings in **Settings → Admin → Features**.

## For API and MCP users

- Notes: `GET/POST /api/notes`, `PUT /api/notes/{id}`; `GET /api/accounts/{id}/notes` filters by `assigned_person_id` or `person_ids`. `pinned=true` lists only pinned notes, `pinned_first=true` puts them before the others. Assignees are `assigned_person_ids` and `customer_ids`; unknown ids answer `404`.
- Pins: `PUT /api/notes/{id}/pin` and `/unpin`; notes carry `is_pinned`. MCP: `is_pinned` in `bublex_update_note`, `pinned` in `bublex_list_notes`.
- Bulk: `POST /api/notes/bulk` with `{"ids": [...], "action": "archive" | "unarchive" | "add_tag" | "remove_tag" | "assign_person" | "unassign_person" | "move", "tag", "person_id", "account_id", "dry_run"}`: up to 200 notes, one transaction, one `ok` / `failed` result per id, optional `Idempotency-Key` header. MCP: `bublex_bulk_update_notes` (same arguments, `note_ids`, `dry_run` to preview).
- Duplicates: `POST /api/duplicates/check`.
- MCP: `bublex_list_notes`, `bublex_get_note`, `bublex_create_note`, `bublex_update_note` (with `add_update` to add news on top of a note), `bublex_delete_note`, `bublex_check_duplicates`, `bublex_suggest_note_metadata`, and `bublex_list/create/update/delete_note_template` for templates. Notes written by AI clients follow the [formatting guide](mcp-service.md).
- Feature flag **Duplicate warnings** (on by default).
- Conflicts: send the `updated_at` you loaded as `expected_updated_at` in the body of `PUT /api/notes/{id}`. If the stored value differs, the answer is `409` with `detail = {code: "edit_conflict", message, current_updated_at, current}` (`current` is the note as stored) and nothing is changed. Leave the field out and the last write wins, as before. Times are compared as UTC moments, so `Z`, an offset or JavaScript's millisecond precision all work. `bublex_update_note` takes the same optional `expected_updated_at`; on a conflict the tool result is an error (`isError`) with `current_updated_at`.
