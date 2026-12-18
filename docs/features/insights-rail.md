# Note context panel

Next to the open note, Bublex shows everything that belongs to it: its AI summary, action items, related notes, people, links, tags and files. They are coloured **tiles** on the right. Most of it can be changed right there, so you rarely need to open the editor just to add a contact or a tag.

![Notes workspace: accounts, notes, the open note and its context](../assets/screenshots/home-notes.png)
*The context tiles next to a note.*

## How to use it

Each tile has **+ Add** and a remove button (shown when you point at an entry). Changes are saved at once.

| Tile | What it holds | What you can do |
| --- | --- | --- |
| **AI Summary** | A summary of the note written by the AI, shown as a speech bubble. | Generate it, stop it while it runs, enlarge it. Also **Activity** to draft a follow-up activity. See [AI features in notes](ai-services.md). Don't need it? [Hide it](#hide-a-tile). |
| **Action items** | The activities linked to this note, with a progress bar. | Create a new one, link an existing one, or unlink one (the activity itself stays). **Find promises** collects every commitment in the note; see [Promises](promises.md). |
| **Related notes** | Notes linked to this one (follows, blocks, references, related, duplicate). | Link another note, open a linked one, remove a link. See [Related notes, lineage and merge](note-lineage.md). |
| **People** | Your team on this note and the customer contacts. | Add from the account's list, create someone new in place, click a name for details. |
| **Links** | Opportunities and other links of the note. | Link an existing account link or add a new one. Removing only unlinks it from the note. |
| **Tags** | Free tags. | Add with Enter, remove with ×. |
| **Keywords** | Product names from your [Product highlights](../settings/product-highlights.md) found in the note. | **+** turns a keyword into a tag. The bin removes the word from the dictionary for every note (you are asked first). |
| **Attachments** | Pictures and files of the note. | Upload, preview, download, mark as transcript, add to AI search. See [Attachments and transcripts](attachments.md). |
| **Details** | Created and updated time, search index status, place for on-site notes. | Read only. |

### Fold and unfold

- Every tile has an arrow in its header that folds it to the header.
- The arrow in the breadcrumb row (top right) folds the whole column to a thin strip with one icon and count per tile. Click again to open it.
- Your choices are remembered.

### Hide a tile

Don't need a tile, for example the **AI summary**? Hide it, and it is gone on every note. The tiles below move up, so no gap is left.

![The AI summary tile with Hide this tile and the fold arrow](../assets/screenshots/note-tile-hide.png)
*Point at a tile: the crossed-out eye hides it, the arrow folds it.*

1. Point at the tile. A crossed-out eye appears next to the fold arrow in its header.
2. Click the eye. The tile disappears on every note, and a message offers **Undo** for a few seconds.
3. To show it again, open **Settings → Appearance → Tiles next to a note** and switch it on (for the summary: **Show AI summary next to notes**).

![Settings, Appearance: Tiles next to a note](../assets/screenshots/settings-note-tiles.png)
*One switch per tile. Hiding a tile with the eye turns its switch off.*

Good to know:

- Only the tile is hidden. Summaries can still be made with the summary button in the note toolbar, through the API and through MCP. Action items, links, people, tags and files stay on the note.
- While AI is switched off, the AI summary tile stays greyed out as before (a click on it opens the switch), but its eye and fold arrow keep working.
- The choice is saved on this computer, per browser and per Mac app window, like folded tiles. **Reset view** shows every tile again.
- If you hide every tile, the column shows one line with a link to the switches.

### Open more of the account

The **People**, **Links** and **Action items** tiles have a *show all* button. It opens that part of the account in the same column, without leaving the note. See [The account panel next to a note](account-page.md#the-account-panel-next-to-a-note).

### Create people in place

Click **New** in the People tile (or *Create "name"* in the search) to add a person or customer contact without going to Settings:

- **Team member:** name (required), optional role, and the accounts they join. The note's account is selected already.
- **Customer contact:** name (required), title, e-mail, phone, address and the accounts they belong to (useful for partners who work across several accounts).

The new person is created, added to the account and assigned to the note in one step.

## Good to know

- The tiles always show the whole content; long lists make the panel scroll, not the note.
- A note-type badge at the top shows the meeting type.
- Customer contacts show clickable e-mail and phone links.
- Link titles are shortened to one line; point at one to see the full title and address.

## For API and MCP users

The tiles use the normal note, activity, link and attachment endpoints. MCP clients change the same things with `bublex_update_note` (people, contacts, tags, links), `bublex_create_action_item`, `bublex_create_note_link` and `bublex_delete_tag`.
