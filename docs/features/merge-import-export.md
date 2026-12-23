# Merge duplicates, CSV import and data export

Three tools under **Settings → Import / Export** keep your data tidy: merge records that exist twice, bring a spreadsheet in with a column mapping you choose, and take notes or accounts out as a plain file.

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

- REST: `GET /api/merge/candidates?kind=`, `POST /api/merge/{person|customer|account}` (`target_id`, `source_ids`, `originals` archive|delete|keep, `dry_run`), `POST /api/import/csv/preview`, `POST /api/import/csv/mapped` (`mapping` JSON, `dry_run`), `GET /api/export/{notes|accounts}?format=csv|json|md`.
- MCP: `bublex_find_merge_candidates`, `bublex_merge_records` (run with `dry_run` first), `bublex_export_data`, `bublex_preview_csv_import`, `bublex_import_csv`.
