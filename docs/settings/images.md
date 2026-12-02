# Images and files

**Settings → Images** shows every picture and file you pasted or uploaded into a note, grouped by account. Use it to
see what takes up space, which note a file belongs to, and to clean up files you no longer need.

![Settings, Images: pictures and files grouped by account, with size and note](../assets/screenshots/settings-images.png)
*Settings → Images: everything attached to notes, grouped by account, with the unused files on top.*

## How to use it

1. Open **Settings → Images**. At the top you see how many files there are and how much space they take.
2. Files are grouped by the account of their note, alphabetically. Each group shows its count and size.
3. Each file shows a thumbnail (or a file icon), its name, size, type and the note it belongs to.
4. To remove a file, click the **bin**. A spinner shows while it is deleted.

!!! tip "Find wasted space"
    The group **Orphaned (no account)** collects files whose note has no account or that belong to no note at all.
    They are usually safe to delete.

## Good to know

- **Deleting is permanent.** If a note still shows the image, it shows a broken picture afterwards. Check the note
  label first.
- Files arrive here when you paste a screenshot into the editor, draw on the canvas, upload a file to a note, record a
  voice note with *keep* on, or import an e-mail with attachments.
- The same files appear per account on the [account page](../features/account-page.md) (*Images & files*, with grid
  and list view, type chips and download).
- Files can live inside the database or in a folder; see
  [Attachment storage](backup.md#attachment-storage-in-the-database-or-in-a-folder). Either way they are part of your
  backups.

## For API and MCP users

`GET /api/images` lists files with `original_filename`, `is_transcript`, `transcript_source` and `ai_context`. The image
library is not an MCP resource.
