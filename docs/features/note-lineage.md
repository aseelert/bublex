# Related notes, lineage and merge

Customer work rarely fits in one note. A workshop leads to a follow-up, a security review blocks a contract, two colleagues write about the same call. Bublex lets you **link notes** to each other, see the whole chain at a glance with the deadlines that hang on it, and **merge** notes that really belong together.

![Notes list with related notes stacked under their parent](../assets/screenshots/notes-stack.png)
*Related notes shown as one stack in the notes list, opened into their thread.*

## How to use it

### Link two notes

1. Open a note and go to the **Related notes** tile.
2. Click **+**, search for the other note and pick it.
3. Choose the link type:

| Type | Meaning | Colour |
| --- | --- | --- |
| **follows** | This note continues the other one | green |
| **blocks** | This note holds up the other one | red |
| **references** | This note refers to the other one | grey / violet |
| **related** | They are about the same topic | blue |
| **duplicate** | They describe the same thing | amber, dashed |

Arrows show the direction. Click a linked note to open it; × removes the link. A note created with **Duplicate** remembers the note it came from as its parent.

### Suggested related notes

Next to an open note, the **Related Notes** tile also shows **Suggested**: up to five notes that are close in meaning to the open note and are not linked to it yet. Bublex finds them with the search index it already has; nothing leaves your computer. While it looks, the animated bubbles show.

![The Related Notes tile: linked notes as chips with All, Follows and Related, then suggestion cards with what they share](../assets/screenshots/note-related-suggestions.png)
*Linked notes as chips on top, suggestions as cards that say what they share with the open note.*

**Linked notes** sit at the top of the tile as small chips: the link type, then the title. Click a chip to open the note; point at it for × to remove the link. The switch **All · Follows · Related** shows all links, only the thread links (*follows*, *blocks*, *duplicate*, the parent), or only *related* and *references*.

Each suggestion shows:

- **The title.** Click it to open that note.
- **Why** it is suggested: *Very close match*, *Close match* or *Similar match*, then the date the note was written. Only notes of the **same account** are suggested; another customer's notes never show up here.
- **The score** in percent: how close the meaning is.
- **What it shares** with the open note, as small chips: products from Settings → Products that both notes mention (blue), people assigned to both (lilac) and common tags (grey). These are names only, never text from the notes.

What you can do:

1. **Link**: Bublex creates a normal link of type *related*. The note moves up into the linked notes; × there removes the link again.
2. **Hide**: the suggestion disappears for this note, and the next one moves up. A message offers **Undo**. Hidden suggestions are remembered in this browser or app window only. **n hidden** next to *Suggested* shows them all again.

When there is nothing to suggest, the tile says why: no similar notes, the search index is not ready yet, AI is switched off (Settings → Admin → Features → AI), or this note is not indexed yet (it is, a moment after you save it).

Good to know:

- Only titles, accounts, dates and scores are shown, never the text of another note.
- Archived and sensitive notes are never suggested, and a sensitive note gets no suggestions at all (*No suggestions for a sensitive note*).
- Notes of personal or archived accounts are only suggested inside the same account.

### Related notes in the notes list

Under each card a quiet line names the closest linked note before it, how many come next and how many are linked. Click it to open the direct neighbours (comes from, leads to, also linked) and step along the chain.

**Related notes as one stack.** With the feature switch **Related-note stacks** on (the default, Settings → Admin → Features), a note and the notes linked to it **directly** by a strong link (**follows**, **blocks**, **duplicate**), one step up or down, sit together in the list as a small group in a dashed frame. A long chain is never one big stack: the note with the most direct links is the centre of a group, and a note two steps away forms its own group or stays a card. The group sits where its highest note is. Stacks you made by hand stay exactly as they are, in their own frame, and never join a related group. Notes that are only *related* or *referenced* do not form a stack: they stay cards of their own, with the line under the card and the suggestions next to the note.

![Linked notes grouped in the notes list, folded, with the kinds of links](../assets/screenshots/notes-related-group.png)
*Folded: the first note, how many related notes are under it and which kinds of links join them.*

1. Folded, the line under the first card says how many related notes are in the stack, with a small chip for each kind of link (for example *follows 9*, *blocks*).
2. Click the line to open the **thread**: every note hangs under the note it is linked to and says how, for example *follows Workshop Acme Retail* or *under Quarterly review*. Click it again to fold. Bublex remembers what you opened.
    In the open thread, a card leaves out its own line when that line would only repeat the thread. **Linked** on the card's row (for the first note: next to *Fold related notes*) opens its neighbours instead.
3. A stack that holds the note you open unfolds by itself.
4. **Take out** appears only for notes that are stacked under another one by hand. To take a note out of a related stack, remove its link in the **Related Notes** tile.

Switch **Related-note stacks** off to see every linked note as a card of its own again; stacks you made by hand stay.

### Stack notes by hand

Some notes belong together in the list without being one note: the three calls of one topic, a briefing and its readout. Put one under the other, like papers on a pile.

![A note card dropped onto another: stack it under that note or merge the two](../assets/screenshots/note-stack-drop.png)
*Drop a card onto another one, then choose Stack or Merge.*

1. In the notes list, grab a note card and drag it onto another card of the same account. The card you drop on gets a dashed frame: *Drop to stack or merge*.
2. Let go. Bublex asks what you want:
    - **Stack it under this note**: both notes stay as they are. The note you dragged now sits **under** the note you dropped it on.
    - **Merge into one note**: opens the merge preview with both notes (see [Merge notes](#merge-notes)).
3. After stacking, a message offers **Undo**.

![A stack of notes: notes put under a note, in a frame, opened](../assets/screenshots/note-stack-frame.png)
*An opened stack: the top note, then each note under it with "under …" and Take out.*

- A stack has a soft frame around the top note. Folded, the notes under it show as paper edges and a line *2 more in this stack*. Click the line to open or fold the stack; Bublex remembers it.
- Opened, every note under the top note says which note it is **under**. Hover it to see **Take out**, which puts it back into the list on its own (with Undo).
- A stack stays in the place of its top note, so the list order does not jump.
- **Without a mouse:** press **Select**, tick the top note first and then the note to put under it, and click **Stack**.

Good to know about stacks:

- Stacking only groups cards. The text, the version history and the **lineage** of the notes do not change, and stacks do not appear in the Lineage graph.
- A note sits under one note only. Stacking it again moves it. A note can never end up under itself.
- Only notes of the same account can be stacked.
- Dragging a card onto another works in every order. In the *Custom* order, the grip (⠿) on the left of a card still moves it up or down; dragging the card itself stacks or merges.

### The Lineage graph

Open **… → Lineage graph** for a full-size picture of how a note is connected.

![Lineage of a note: what it follows and what follows it](../assets/screenshots/note-lineage.png)
*The lineage graph with the deadline strip underneath.*

- **The graph** shows every connected note as a card, from left (where it started) to right (what followed and what is blocked).
- **Click a note** to select it. Everything before and after it lights up; the rest fades. A red card is blocked by another note, and a banner names the blocker.
- **The deadline strip** below has one row per linked activity with a due date, on a calendar with a red *today* line. An overdue activity gets a red bar from its due date to today.
- **Click an activity** to see its full path back to the source notes. **Open activity** opens it.
- **Zoom and move:** buttons at the top right, `Ctrl/⌘ + scroll`, or drag the canvas. The frame button goes back to 100 %.
- **The side panel** shows what the selected note comes from, what follows and its activities. **Re-center here** rebuilds the graph around the selected note; **Depth** sets how many link levels are followed. The legend entries filter by link type.

### The Dependencies window

**… → Dependencies** is a compact view with two tabs:

- **Lineage** shows the connected notes left to right, and under each note a timeline for every linked activity with a due date. The line runs from the note to the due date; the dot is *today*.

    | What you see | Meaning |
    | --- | --- |
    | Blue dot, "3 days left" | Plenty of time |
    | Orange dot, "1 day left" or "Due today" | Due within two days |
    | Red dot, "2 days overdue" | The due date has passed |
    | Green dot, "Done 2 days early" | Completed |
    | Grey dot, "Cancelled" | Cancelled |

- **Connections** is a circle graph of how the note links to other notes, activities, opportunities, people, contacts and files.

### Merge notes

Several notes about the same thing can become one.

1. In the notes list press **Select** and tick two or more notes of the same account. Or use **Merge with…** in a note's **…** menu.
2. Click **Merge n notes**.
3. Pick the **main note** (default: the newest) and the title.
4. Check the preview: the merged text and what moves over.
5. Choose what happens to the other notes: **Archive** (default, you can restore them), **Keep**, or **Delete permanently** (type *delete* to confirm).
6. Click **Merge**.

![Merge several notes into one](../assets/screenshots/note-merge.png)
*The merge sheet: main note, title, preview and what happens to the originals.*

The main note keeps its text on top. Every other note follows as its own section `## Title (DD.MM.YYYY)`, newest first. Tags, people, customer contacts, files, activities, opportunities and note links move to the main note.

![A merged note: the originals are archived, the text stays as a version](../assets/screenshots/note-merged.png)
*The result: one note, the originals archived.*

## Good to know

- The main note's text from before the merge is kept in its version history ("Before merge").
- If one of the merged notes was sensitive, the result is sensitive.
- The same **Select** bar also offers **Archive n** to archive several notes at once.
- The lineage views use only titles and dates, never the text, so a sensitive note shows just a *Sensitive* label.
- Very large graphs stop at 150 notes and say so. With reduced motion switched on in your system, the moving dots are turned off.
- Dates count as whole days, so a due date never shifts with your time zone.

## For API and MCP users

- Stacks: `POST /api/notes/{id}/stack` (`under_note_id`) and `DELETE /api/notes/{id}/stack`; MCP `bublex_stack_note`, `bublex_unstack_note`. A stack is a note link of type `stacked` (top note → note under it).
- Suggestions: `GET /api/notes/{id}/related?limit=` (titles, account, type and score, never content; `reason` says why a list is empty); MCP `bublex_get_related_notes`. Accepting is the normal `POST /api/notes/{id}/links`.
- Note links: MCP `bublex_list_note_links`, `bublex_create_note_link`, `bublex_delete_note_link`; `bublex_get_note_lineage` returns the connected notes, links and dated activities (`depth` 0–6, titles and dates only).
- Merge: `POST /api/notes/merge` (`note_ids`, `target_id`, `title`, `originals`, `dry_run`); MCP `bublex_merge_notes`.
- Feature flag **Related-note stacks** (`related_note_stacks`, on by default): groups linked notes in the notes list and gates the MCP tools `bublex_stack_note` / `bublex_unstack_note`.
- Hidden suggestions are a browser setting (`bublex.relatedDismissed.<note id>`), not stored on the server.
