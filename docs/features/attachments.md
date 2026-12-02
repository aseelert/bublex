# Attachments and transcripts

Notes are not only text. Attach slides, PDFs, spreadsheets, pictures and meeting transcripts to a note, preview them in the app, and decide which files the AI may read. A meeting transcript can feed the AI summary, and any document can be added to search.

![A note with files: spreadsheet, CSV and a Teams transcript](../assets/screenshots/note-sizing.png)
*A note with a spreadsheet, a CSV file and a Teams transcript.*

## How to use it

### Add a file

1. Open the note.
2. In the **Attachments** tile, click **Add file** (or drop the file on it).
3. The file appears in the list with its type, size and status.

You can also paste a picture straight into the editor, or record a [voice note](voice-notes.md), which is attached as a transcript.

| Kind | File types |
| --- | --- |
| Documents | `pdf`, `docx`, `pptx`, `xlsx` |
| Text and data | `txt`, `csv`, `md`, `json` |
| Transcripts | `vtt`, `srt` (for example Teams meeting transcripts) |
| Pictures | `png`, `jpg`/`jpeg`, `gif`, `webp` |
| Web pages | `html`, `htm` (stored and downloadable only) |

Other types are refused with a clear message. One file may be up to **100 MB**.

### Open a file

Click a file to open it in the in-app preview:

| Type | Preview |
| --- | --- |
| Pictures | Shown in a viewer; arrow keys go to the next one, Esc closes |
| `pdf` | PDF preview |
| `txt`, `md`, `docx`, `pptx`, `xlsx`, `csv`, `json`, `vtt`, `srt` | The extracted text; the original downloads with the download button |
| `html` and anything unknown | Always downloaded, never shown as a page; the preview shows the text |

![An attached image opened in the viewer](../assets/screenshots/note-attachment-image.png)
*A picture opened in the viewer.*

### Add a file to AI search (Vectorize)

Each document has a **Vectorize** switch. It is **off** by default, so a new upload does not change your search results.

1. Turn **Vectorize** on for a file.
2. Bublex reads the text from the file (PDF, Word, PowerPoint, Excel, transcripts, text, CSV).
3. The text is added to the note's search index, so [Search](search.md) and the AI can find it.

Turn the switch off and the text is taken out of the index again. Vectorize files with real content (a requirements PDF, meeting slides); leave purely visual files alone to keep search focused.

### Transcripts

A transcript is the record of a conversation: a Teams or Zoom `.vtt`/`.srt` file, or any text file with speaker lines.

- Bublex **detects** transcripts by file type, by "transcript" in the name, or by text that reads like `Name: text`. They get a violet **Transcript** badge.
- You can **mark** any text file as a transcript with its **Transcript** checkbox, or untick a detected one. Your choice wins.
- A transcript **always feeds the AI summary**, even without Vectorize. Only Vectorize puts it into search.

Which files the AI summary reads:

| File | In the AI summary? |
| --- | --- |
| Transcript with readable text | Yes, even without Vectorize |
| Other document with Vectorize on | Yes |
| Other document with Vectorize off | No |
| Spreadsheets and data files (`csv`, `xlsx`, `json`) | No (searchable when vectorized), unless marked as transcript |
| Pictures | No |

Each file shows small status chips: *Transcript*, *Text read*, *In AI search*, *In AI summary*. Point at a file for the reason. After a summary has run, a **From attachments** line under it says which files were used, partly read or skipped.

### All files of an account

The account page has an **Images & files** card with every picture and file of the account: real file names, a coloured badge per type (PDF, XLSX, PPTX …), size and date, type filters, a grid or list view and download. See [Account page](account-page.md).

## Good to know

- Pictures are checked by their content, not their name: a file called `logo.png` that is really something else is refused.
- A file can never run code inside Bublex; web pages are always downloaded, not opened.
- Text read from a file is capped (about 200,000 characters). The summary reads about 21,000 characters of a normal document and about 98,000 of a transcript; a longer file is marked *partly read*. Only the first 6 files are summarised.
- A file that cannot be read does not stop the summary; it is listed as unreadable.
- On a [sensitive note](sensitive-notes.md) the summary and its file list are blurred until you reveal the note.
- Where attachments are stored (inside the database or in a folder) is chosen in [Backup & Scheduler](../settings/backup.md).

## For API and MCP users

- The upload limit is set with the environment variable `UPLOAD_MAX_MB` (default 100).
- `GET /api/images` lists files with `original_filename`, `is_transcript`, `transcript_source` and `ai_context`.
- File uploads are not available through MCP; `bublex_get_attachment_storage` and `bublex_update_attachment_storage` manage the storage location.
- Feature flag **Transcript attachments as AI context** (on by default).
