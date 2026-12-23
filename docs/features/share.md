# Share with a colleague

Give a colleague your groups, accounts, people and customer contacts as one file, so nobody has to type them again. Notes and activities stay with you, unless you choose to send everything.

![Share with a colleague](../assets/screenshots/settings-share-export.png)
*Settings → Import / Export → Share with a colleague.*

## Make the file

1. Open **Settings → Import / Export → Share with a colleague**.
2. Tick what you want to share under **Groups**, **Accounts**, **People** and **Customer contacts**. One record, a few, or **Select everything**.
3. Leave **Also what belongs to them** on to take the related records along. Switch it off to send only what you ticked.
4. The line next to the button says what will be in the file. Click **Download the file** and send it to your colleague.

| You tick | *Also what belongs to them* adds |
| --- | --- |
| A group | Its accounts, their team and customer contacts |
| An account | Its team, its customer contacts and its groups |
| A person or a customer contact | Their accounts and the groups of those, but not everybody else there |

- **Include personal accounts** is off. Without it, personal accounts and people who belong only to them are left out.
- **Encrypt the file with a passphrase** (at least 8 characters) protects names, e-mail addresses and phone numbers on the way. Tell your colleague the passphrase separately.

The file is named `bublex-share_<date>.bublex-share`, or `.bublex-share.enc` when encrypted.

## Bring the file in

![Import from a colleague](../assets/screenshots/settings-share-import.png)
*Every record with what happens to it and the accounts it belongs to.*

1. Open **Settings → Import / Export → Import from a colleague** and choose the file.
2. Go through **Groups**, **Accounts**, **People** and **Customer contacts**. Bublex already made a proposal for every record. Nothing is written yet.
3. Change **What happens** where you want something else:
    - **Use …**: this is somebody or something you already have. No second record is created.
    - **Create as new**: add it.
    - **Do not import**: leave it out.
4. In the last column, choose **which accounts a person or contact belongs to**, and which groups an account is in. Remove a link with the ✕, add one with **Add account…**. You can pick accounts from the file and accounts you already have. **Add all to account…** does it for every record shown; use the search to narrow the list first.
5. Click **Import**.

## When you already have some of it

- **People and customer contacts** are recognised by their e-mail address, then by their name. Two people with the same name and different e-mail addresses stay two people.
- **Accounts and groups** are recognised by their name. An account with only a similar name (*Acme Retail* and *Acme Retail GmbH*) is offered, not chosen for you.
- **Your data wins.** An import fills empty fields of your records (switch it off with **Fill empty fields of my records**) and adds links. It never changes a filled field, and never archives or deletes.
- **New records get their own number** in your Bublex. If you create an account or group although the name is taken, it becomes *Name (2)*.
- **Importing twice is safe** when you kept the proposal: the second time everything is *already here*. Your own changes are not remembered. Something you left out is offered again, and an account you created as *Name (2)* is matched with the account *Name* again, so check the list before a second import.

## Everything, 1:1

Tick **Everything, 1:1** to send the chosen accounts with all that depends on them: notes with tags, attachments, versions and links, activities with their due dates and people, recurring activities, opportunities, account health and LinkedIn contacts and messages. Links between two accounts of the file are kept. With **Select everything** this is all your accounts in one file.

- It needs **Account export and import** in **Settings → Admin → Features**, on both sides. Without it, the receiver can still import the groups, accounts, people and contacts of such a file.
- Archived accounts, people and contacts are included.
- **Sensitive notes** come as placeholders without title and text. Their content is only added when you tick it, and only to an encrypted file.
- Files up to 25 MB each are included. The receiving Bublex accepts a share file up to its import limit (`ACCOUNT_IMPORT_MAX_MB`); the card warns you when yours will be larger.
- On import, the notes count towards the [free note limit](../settings/sponsorship.md). When there is no room, untick the notes: the rest can always be imported.
- Each account that receives something gets one note that records the import.
- An attachment whose file is missing on your disk is left out, with a warning.

!!! tip "Which one do I need?"
    **One account handed over**, with a choice of sections: [Account export and import](account-export-import.md). **The same installation on another computer**, with settings, prompts and goals: a [backup](../settings/backup.md) and restore. **Added to what a colleague already has**: this page.

## Good to know

- Not in the file: settings, prompts, templates, saved views, goals, and the history of calendar and e-mail imports.
- There is no Undo for a whole import. For a large file, use **Back up now** in **Settings → Backup** first.
- The file holds personal data of your colleagues and customers. Send it only to people who may have it.

## For API and MCP users

- REST: `POST /api/share/export/preview`, `/api/share/export`, `/api/share/import/preview` and `/api/share/import`. `full` answers `403` while the feature `account_export_import` is off; blockers answer `422`.
- MCP: `bublex_export_share` (writes the file into the `account-exports` folder inside the backup folder), `bublex_preview_share_import` (dry run) and `bublex_import_share`. `decisions` and `links` change the proposal, for example `{"links": {"p1": ["a1", 7]}}` puts person `p1` on account `a1` of the file and on your account 7. The tools belong to the switch **Assistants: delete, import and maintenance tools** (`mcp_admin_tools`).
