# Account export and import

When an account changes hands, the new owner should not start from nothing. **Export** packs the history of one account into a single file; **Import** reads such a file into your Bublex, from your own installation or a colleague's. The file can be encrypted with a passphrase.

![Import and export](../assets/screenshots/settings-import-export.png)
*Settings → Import / Export.*

This is different from a [backup](../settings/backup.md): a backup copies the whole database and replaces your data when restored. An account file holds one account and is **added** to what you already have. To share groups, several accounts, people or customer contacts at once, see [Share with a colleague](share.md).

!!! note "Switch it on first"
    The feature is optional. Turn on **Account export and import** in **Settings → Admin → Features**. While it is off, the **Export & import** card on the account page is hidden, and Settings → Import / Export only shows where to switch it on.

## How to use it

### Where to find it

- **Account page → Export & import** card, with the tabs **Export** and **Import**. Use it to hand over a specific account.
- **Settings → Import / Export**: import into any account, and a shortcut to the export.

### Export step by step

1. Open the account page and find the **Export & import** card.
2. Pick a quick choice or tick the sections you want. The numbers show what the account has.
3. Decide about attachments (and their size limit), sensitive notes and encryption.
4. Click **Export account**. The browser saves a file such as `<account>_<date>.bublex-account`, or `.bublex-account.enc` when encrypted.

**What can go into the file** (the account's name, region, location and colour are always included):

| Choice | What it contains |
| --- | --- |
| **Notes** | Title, text, date, type and tags |
| **Images and files** | Attachments of those notes; single files above the limit (25 MB by default) are left out. Needs *Notes*. |
| **Note history** | Earlier versions of each note. Needs *Notes*. |
| **Note links** | Related notes, references and blockers. Needs *Notes*. |
| **Activities** | Open and finished activities |
| **Recurring activities** | Templates that create activities on a schedule |
| **Opportunities and links** | Salesforce, Box, Mural and other links with stage and amount |
| **Team** | Names and roles of the people on the account, no contact data |
| **Customer contacts** | Name, title, e-mail, phone and address |
| **Tags** | Tags on notes and activities |
| **Groups (clusters)** | Which clusters the account belongs to |

**Quick choices:**

| Button | Selects |
| --- | --- |
| **Everything** | All sections, for a complete handover |
| **Notes only** | Notes with images, history, links and tags, plus the people named on them |
| **Notes without people** | The same, but nobody is named |
| **Customer data only** | Customer contacts and opportunities |

### Sensitive notes and encryption

By default **sensitive notes are left out**. The recipient sees a placeholder without text, and the preview says, for example, *2 sensitive notes not included*.

If you switch **Include sensitive notes** on, **encryption is required**:

- Enter a passphrase of at least 8 characters, twice.
- The file is encrypted (AES-256-GCM) and ends in `.bublex-account.enc`.
- The passphrase is not saved anywhere.

!!! warning "There is no recovery"
    Without the passphrase nobody can open the file, you included. Send the passphrase through a **different channel** than the file, for example by phone.

You can also encrypt a file without sensitive notes, for example when it goes by e-mail.

### Import step by step

1. Open **Export & import → Import** on the account page, or **Settings → Import / Export**.
2. **Choose the file.** For an encrypted file, enter the passphrase.
3. Read the **preview**. Nothing has been written yet. It shows:
    - where the file comes from and when it was exported;
    - per section how many items are **new**, **already there**, or (sensitive notes) **not included**;
    - for every person and customer contact whether it is *matched*, *will be created* or *skipped*;
    - warnings, and problems that stop the import (in red).
4. Choose the **import mode** (below), tick or untick sections, and decide:
    - People: *Create them* or *Only match existing people*.
    - Customer contacts: *Create them*, *Only match existing contacts* or *Skip customer contacts*.
5. Click the import button. The result lists what was **added** and what was **already there**, with links to the account.

Every change in step 4 refreshes the preview, so the numbers always match what will happen.

### The three import modes

| Mode | What it does |
| --- | --- |
| **Merge** (default) | Adds what is missing to an existing account. Nothing is changed or removed. |
| **New account** | Creates a fresh copy as a new account, named like *Acme Retail (imported 2026-10-14)*. |
| **Replace** | **Archives** the account's current notes, activities and opportunities, then imports the file. |

!!! warning "Replace changes how the account looks"
    Replace deletes nothing: the old items go to the archive and can be restored. Until then the account shows only what the file contained. You have to tick a confirmation first.

### Handing over an account

**Sender**

1. Account page → **Export & import → Export**.
2. Choose **Everything** (or something smaller, such as *Notes without people*).
3. Only if the recipient needs sensitive notes: switch them on and choose a passphrase.
4. Export and send the file. Tell the passphrase separately.

**Recipient**

1. Make sure the feature is on (**Settings → Admin → Features**).
2. **Settings → Import / Export**, choose the file, enter the passphrase if asked.
3. Check the preview. Choose **New account** for a clean copy, or **Merge** into an account you have.
4. Import, then open the account from the result.

## Good to know

- **How items are recognised.** Two installations number things differently, so Bublex matches by content: people by name, customer contacts by e-mail then name, opportunities and links by their address, notes by title, date and text together.
- **Importing twice is safe.** A second **Merge** finds everything *already there*. The preview says when a file was imported before; tick **Import it again anyway** to repeat it on purpose.
- **Search data is not in the file.** The receiving Bublex indexes imported notes in the background, so they become searchable a little later.
- Not included: anything of other accounts, settings, AI prompts, templates and saved views.
- The file does not depend on the computer. Files from older versions can still be read, including the older `.synaptik-account` extension.
- A note on the account records that the import happened.

## For API and MCP users

- REST: `/api/accounts/{id}/export` and `/api/accounts/import` (`403` while the feature is off).
- MCP: `bublex_export_account` (writes the file into the `account-exports` folder inside the backup folder; `include_sensitive` requires a `passphrase`), `bublex_preview_account_import` (dry run) and `bublex_import_account` (`mode` `merge`, `replace` or `new`). Run the preview first.
- Feature flag **Account export and import** (`account_export_import`), off by default.
