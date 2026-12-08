# E-mail capture

Keep an important e-mail with its account: turn it into a note of the type **Email**, with its attachments. Drop an
`.eml` file or paste the text of a mail, check the preview, pick the account and create the note. Everything happens
on your computer; the mail is not sent anywhere and nothing is loaded from the internet.

![Settings, E-mail capture: drop zone, preview and the optional folder watcher](../assets/screenshots/settings-email-capture.png)
*Settings → E-mail capture: drop or paste a mail, check the preview, create the note.*

## How to use it

1. Open **Settings → E-mail capture**, or simply drop the mail on the **Home** board (see
   [Home and workspace](workspace-layouts.md)).
2. **Drop an `.eml` file** on the box (or click to choose one). Most mail programs let you save or drag a message as
   `.eml`. Or **paste the mail text** and click **Preview**. Full source, the header block from Outlook
   (*From / Sent / To / Subject*) or just the text all work.
3. Check the **preview**: subject, sender, date, the start of the text, the attachments, and whether this mail was
   imported before.
4. Choose the **account**. When a matched customer contact belongs to exactly one account, that account is suggested.
   Without a choice the note goes to *General Activities*.
5. Tick the suggested people and contacts you want on the note, and mark the note **sensitive** if needed.
6. Click **Create note**.

What ends up in the note:

| Part of the mail | In the note |
| --- | --- |
| Subject | Title |
| Date | Note date |
| From, To, Cc | A short header block at the top |
| Text | The body. Plain text is preferred; an HTML-only mail is converted to text (links keep their address). |
| Attachments | Note attachments (pictures appear in the text, other files in the attachment list) |

## Send a mail from your Mac (no browser)

You can push a mail into Bublex without opening Settings.

**From the command line.** `scripts/send_to_bublex.sh` reads a `.eml` file, text from a pipe or the clipboard and creates the note. It prints the link to the note.

```bash
./scripts/send_to_bublex.sh message.eml
pbpaste | ./scripts/send_to_bublex.sh
./scripts/send_to_bublex.sh --clipboard --account "Acme Retail"
```

Without `--account` the note goes to the default account of this page. A calendar invitation (text with `BEGIN:VCALENDAR`) is detected and becomes a meeting note. Use `--sensitive`, `--allow-duplicate` or `--quiet` (link only); `--help` lists everything. The script only talks to Bublex on your own Mac and refuses any other address.

**From Apple Mail or Outlook.** Open `scripts/send_to_bublex_mail.applescript` in Script Editor, set the path to the script (and, if you like, an account name) at the top and run it with a mail selected. It saves the selected mails as `.eml`, calls the script above and opens the first new note. To put it on a button, use it in a **Shortcuts** action *Run AppleScript* (then add the shortcut to the Mail menu or the menu bar), or save it as an Automator Quick Action.

**From the Bublex Mac app.** Menu bar icon, **Capture**, **Capture Clipboard as Note**, or press **Control-Option-Command-B** anywhere. The clipboard may hold a mail (copied text or source) or an invitation. The note is created and opened.

## Watch a folder (optional)

If your mail program can save messages into a folder, Bublex can import them by itself.

1. Under **Folder watcher**, switch on **Check the folder automatically** (off by default; the same switch is in
   Settings → Admin → Features).
2. Enter the **full path** of the folder and the **account** for the notes (default *General Activities*), then
   **Save**.
3. Every five minutes, the `.eml` files directly in that folder are imported. Imported files and duplicates move to a
   **`processed`** subfolder; files that could not be imported move to **`failed`** with the reason. Nothing is
   deleted.
4. **Run now** processes the folder at once, even while the automatic check is off. The line below shows what the last
   run did, file by file.

The watcher never assigns people or contacts by itself; its summary says how many matches it found so you can add
them in the note. One run handles at most 50 files; the rest follows on the next run.

## Good to know

- **People and contacts are never created from a mail.** Customer contacts are matched by e-mail address; colleagues
  (who have no e-mail in Bublex) are matched by the name in the mail header (`Priya Nair` or `Nair, Priya`). Only the
  ones you leave ticked are assigned.
- **No duplicates.** Every mail has a *Message-ID*. Importing the same mail again shows a warning with a link to the
  existing note; only **Import again** creates a second one. A mail without a Message-ID is recognised by its content.
  After you delete the note, the mail can be imported again.
- **Safe by design.** The body is stored as text only. HTML tags are shown as written and images are never loaded from
  the internet, so tracking pixels do nothing.
- **Attachments** follow the same rules as a normal [file upload](attachments.md): only allowed file types, at most
  **10 MB** per file, **25 MB** in total and 25 files per mail. Files that are not stored (for example an `.exe`) are
  listed after the import. Untick **Store attachments** to skip them all. Change the limits with
  `EMAIL_MAX_MESSAGE_MB`, `EMAIL_MAX_ATTACHMENT_MB` and `EMAIL_MAX_TOTAL_ATTACHMENTS_MB`.

## For API and MCP users

| Endpoint | Purpose |
| --- | --- |
| `POST /api/email-capture/preview` | Read a mail (multipart `file` or `raw_text`); writes nothing |
| `POST /api/email-capture/import` | Create the note (`account_id`, `person_ids`, `customer_ids`, `is_sensitive`, `include_attachments`, `allow_duplicate`) |
| `GET` / `PUT /api/email-capture/settings` | Folder, account, switches and the last watcher summary |
| `POST /api/email-capture/watcher/run` | Process the folder now |
| `GET /api/email-capture/captures` | Recently processed mails |

MCP: `bublex_import_email` (`raw_text` or `eml_base64`; `preview_only`, `account_id`, `person_ids`, `customer_ids`,
`is_sensitive`, `allow_duplicate`), `bublex_get_email_capture_status` and `bublex_run_email_watcher`.

Feature flags: **Email capture** (`email_capture`, on; when off the endpoints answer `403`) and **Email folder
watcher** (`email_watcher`, off).
