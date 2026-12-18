# Privacy on screen

Sometimes the screen shows more than it should: pricing in a note during a screen share, a private to-do list, a customer name in a demo. Bublex has four simple tools for this: **sensitive notes**, **personal accounts**, **Mask account names** and **Hide personal accounts**. They change what is shown and what the AI sees; your data always stays on your computer.

![A sensitive note: only the title shows in lists and search](../assets/screenshots/note-sensitive.png)
*A sensitive note: the text is blurred until you reveal it.*

## How to use it

### Sensitive notes

Mark a note as sensitive when it holds pricing, legal terms, personnel matters or anything confidential.

1. Open the note.
2. Choose **… → Mark sensitive**.
3. A gold shield appears before the title, and the text is blurred.

To read it, click the **eye** (Reveal). It stays readable until you switch notes or reload; then it is blurred again. **… → Remove sensitive** turns the note back into a normal one.

What a sensitive note means elsewhere:

- Lists, search results and Today show the **title only**.
- The AI summary and its file list are blurred until you reveal the note.
- AI features across notes, reports and MCP clients never get its text. A sensitive note is not even indexed for the meaning search: its vectors are removed when you mark it, and it is indexed again when you remove the mark. In the AI chat a sensitive note is skipped, also when you select it yourself.
- Search still finds it by title and words (see [Search](search.md)); only the search by meaning does not.
- A PDF export contains the title and details only.
- An account file exports it only when you choose to, and then always encrypted. See [Account export and import](account-export-import.md).

### Personal accounts (private space)

Want to keep private notes and to-dos in Bublex without them showing up in your work views? Make an account **personal**.

1. Open the account page → **Details**, or Settings → Accounts.
2. Switch on **Personal account (private space)**. You can have several.

Inside a personal account everything works as usual: notes, activities, files, AI on its notes. But views that look **across** accounts leave it out: search, the manager report, week in review, statistics, products, Home and health, Clean-up, Opportunities, Activities, the calendar feed, AI questions across accounts and My AI Bubbler. On those pages the **Include private** switch (a lock, the label and a toggle, the same on every page) brings personal accounts in until you leave the page. Opening a personal account, or picking it explicitly, always works.

- Personal accounts have a lock and their own **Personal** group at the bottom of the accounts list.
- They have no health colour, no quiet-account warnings and no Clean-up findings.
- Their activities show on Today, in the bell and (with **Include private**) on Home as **Private activity** with a lock; their opportunities on Home as **Private opportunity**. The eye shows one for this session. On the Activities page they sit in their own **Private** box.
- Empty sections (team, contacts, opportunities, links, LinkedIn) are hidden.
- **Move to account…** asks first when a note moves between a personal and a business account.

### Mask account names

Before a screen share, open **Filters** and switch on **Mask account names** (the same switch is the eye on Search and Activities). It is one switch for the whole app.

- Account names are blurred everywhere: lists, note titles and text, Home, Today, Activities, Search, reports, statistics, account and opportunity pages, notifications, dialogs and AI answers.
- Where blurring does not work, names become initials, the way *Acme Retail* becomes *AR*: small bubbles, tooltips, drop-down lists and graphs.
- Text fields holding an account name are blurred, and suggestion lists stop offering names.
- The built-in *General Activities* account is not a customer and stays readable.

### Hide personal accounts

**Filters → Hide personal accounts** (next to *Mask account names*) removes personal accounts completely from lists, Home and Today, for example while you share your screen.

## Good to know

- Sensitive is a screen and AI safeguard, not encryption. The note text is stored in your local database like any other note.
- The reveal state is never saved: a sensitive note always opens blurred.
- While a note is blurred, even the raw Markdown view is hidden.
- Masking only changes the screen. Exports, backups, copied text and the data used by AI features and MCP keep the real names.
- [Saved views](saved-views.md) never include *Mask account names*, so applying a view cannot reveal names during a screen share.
- Backups always include personal accounts.
- **An outside search index model.** If you choose an OpenAI-compatible server for the search index (Settings → AI → [Search index model](../settings/ai-ollama.md#search-index-model)), that server receives the text of the notes that are indexed. Sensitive notes are never indexed, so their text is never sent. Notes of personal accounts are indexed and sent like other notes: mark such a note sensitive if its text must stay on this computer.

## For API and MCP users

- Sensitive notes: `is_sensitive` on notes. MCP tools never return the text of a sensitive note in lists, overviews or formatting notes; `bublex_get_note` follows the same rules.
- Personal accounts: `is_personal` on accounts; cross-account endpoints take `include_private`, the accounts list takes `exclude_personal`; the user preference is `hide_personal_accounts`. MCP list, find, report and overview tools take `include_private`.
- For developers: the rule "a sensitive note shows its title only" lives in `backend/app/services/note_redaction.py` (`redact_note_fields`, `visible_text`, `is_sensitive`). New code that returns note text, previews or snippets must use it. `backend/app/tests/test_sensitive_leaks.py` calls every read endpoint and MCP tool with a marker in a sensitive note and fails when the marker appears; an endpoint that must show the text (the owner's own note editor) is listed there with a reason.
