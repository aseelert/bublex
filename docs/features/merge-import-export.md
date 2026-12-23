# Merge duplicates, import and data export

Four tools under **Settings → Import / Export** keep your data tidy: merge records that exist twice, bring in a folder of Markdown notes, bring a spreadsheet in with a column mapping you choose, and take notes or accounts out as a plain file.

## Merge duplicates

Two people called "Alex Morgan" and "Morgan, Alex"? Merge them into one.

1. Open **Settings → Import / Export → Merge duplicates**.
2. Pick **People**, **Customer contacts** or **Accounts**. Records with the same name (word order, accents and punctuation are ignored) or the same e-mail are listed in groups.
3. Choose the one to **keep** and click **Merge into the selected one…**.
4. A dialog shows what will move (for example "3 notes, 2 activities, 1 team member"). Confirm with **Merge**.

What moves: for people their team and note and activity assignments; for customer contacts their accounts, notes, activities and LinkedIn contacts; for accounts the notes, activities, recurring activities, opportunities (with their links), team, customer contacts, clusters and LinkedIn data. Links the kept record already has are not doubled. Empty fields of the kept record (e-mail, region, ...) are filled from the others. Notes of a merged account are indexed again so search finds them under the new account.

Good to know:

- The merged records are **archived**, not deleted. Restore them in **Settings → Archive**. Links that already moved stay on the kept record.
- A personal (private) account is never merged with a normal one, and the default activity account cannot be merged away.
- Merging notes into one note is separate: see [Related notes, lineage and merge](note-lineage.md).

## Import notes from Markdown files

Coming from Obsidian, Notion or another notes app? Bring a whole folder of Markdown files into an account at once.

![Import notes from Markdown files: preview of a folder with new notes](../assets/screenshots/settings-import-markdown.png)
*The preview shows every note before anything is written.*

1. Open **Settings → Import / Export → Import notes from Markdown files** and choose the **account** the notes belong to.
2. Click **Choose folder…**, or **Files or .zip…** for single files or an export file. Subfolders are included.
3. Read the preview: how many notes are new, how many are already there, how many pictures come along and, without a [sponsorship](../settings/sponsorship.md), how much room the free plan has left.
4. Click **Import**.

What a note gets:

| In Bublex | Taken from |
| --- | --- |
| Title | `title` at the top of the file (frontmatter), else the file name |
| Created date | `created` or `date` in the frontmatter, else the date of the file |
| Tags | `tags` in the frontmatter |
| First lines of the text | Every other property of the frontmatter, for example `status: open`, so nothing is lost. A comment line keeps its text, a property without a value is left out |
| Pictures | PNG, JPEG, GIF and WebP files in the folder that the text shows (`![](plan.png)` or `![[plan.png]]`) |

Good to know:

- **All or nothing.** If the notes do not fit under the free note limit, nothing is written.
- **Run it again any time.** A note counts as *already there* when the account has one with the same title and the same text or the same created date. So notes you edited in Bublex are not imported twice, and they are not changed. A file you edited in the other app gets a new date and comes in as a new note, unless its frontmatter has a date.
- Links between notes (`[[Other note]]`) stay as text. Tags inside the text (`#tag`) stay in the text.
- A picture that is not found, or whose name exists more than once in the folder, is listed in the preview; the note keeps the reference. Bublex never guesses: for `images/plan.png` only that folder counts, not a picture of the same name elsewhere.
- Each .zip is read by itself. If an export comes in several .zip files that belong together, unpack them into one folder and choose that folder. Pictures missing in the first import are not added to notes that are already there.
- Hidden folders such as `.obsidian` and other file types are ignored. Limits: 5,000 files and 200 MB per import, 2 MB per note, 20 MB per picture.
- Imported notes are not checked against your goals by themselves and send no webhooks.

## Import accounts and people from CSV (mapping wizard)

1. Open **Settings → Import / Export → Import accounts and people from CSV** and choose a `.csv` file. Comma, semicolon, tab and pipe separated files work, also Excel files in Windows encoding.
2. You see the first rows and a suggested mapping. Choose which column is the **account name** (required), **region**, **city** and **address**. For each column that holds people, type the role (for example *Architect*); leave it empty for other columns.
3. Click **Check (no changes)** to see how many accounts and people would be created, then **Import**.

Accounts are matched by name and people by name and role, so running the same file again updates instead of duplicating. Cells with `N.N.` or nothing are skipped, and a row named `Total` is ignored.

## Export notes or accounts

**Settings → Import / Export → Export notes or accounts**: choose Notes or Accounts, the format (CSV for Excel, JSON, Markdown) and whether archived items are included, then **Download**.

- **Sensitive notes are placeholders only**: the row stays (so counts match) but title, text, tags and people are left out. This cannot be switched off.
- Personal accounts are left out. Archived items only when you tick **Include archived**.
- In CSV files, text that starts with `=`, `+`, `-` or `@` gets a leading `'` so a spreadsheet never runs it as a formula.
- To hand one account to a colleague with all its history, use [Account export and import](account-export-import.md) instead. To give away groups, accounts and people, use [Share with a colleague](share.md).

## For developers / MCP

- `POST /api/import/markdown` (multipart: `files`, `account_id`, `dry_run`, default `true`, and `info` with path and date per file) previews or imports Markdown files; `402 note_limit` when they do not fit. There is no MCP tool: a folder of files cannot be handed over in a tool call, and assistants write notes with `bublex_create_note`.
- REST: `GET /api/merge/candidates?kind=`, `POST /api/merge/{person|customer|account}` (`target_id`, `source_ids`, `originals` archive|delete|keep, `dry_run`), `POST /api/import/csv/preview`, `POST /api/import/csv/mapped` (`mapping` JSON, `dry_run`), `GET /api/export/{notes|accounts}?format=csv|json|md`.
- MCP: `bublex_find_merge_candidates`, `bublex_merge_records` (run with `dry_run` first), `bublex_export_data`, `bublex_preview_csv_import`, `bublex_import_csv`.
