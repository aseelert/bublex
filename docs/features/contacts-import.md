# Contacts import

## What it is for

The people you work with at a customer are often already in the Contacts app of your Mac or phone. Bublex takes them over as customer contacts, so you do not type names, phone numbers and e-mail addresses again.

![Contacts from a vCard file: check every contact before it is saved](../assets/screenshots/contacts-import.png)

## Switch it on

Open **Settings → Connected tools** and switch on **Contacts**. It is off by default.

## How to use it

**From the Contacts app (with the Bublex Mac app)**

1. Click the Bublex icon in the menu bar and choose **Capture → Import from Contacts…**.
2. Read what is sent and click **Continue**. The first time, macOS asks whether Bublex may read your contacts.
3. Bublex opens the preview.

**From a file**

1. Export the contacts as a vCard file (`.vcf`). In the Contacts app: select them, then **File → Export → Export vCard…**. Outlook, Google Contacts and phones can export the same format.
2. In **Settings → Connected tools → Contacts** click **Choose .vcf file…**.

**The preview**

1. Tick the contacts you want. Ticked at first are contacts that get an empty field filled, and new contacts whose company is one of your accounts.
2. For a new contact choose the account, or leave **No account**.
3. When a value differs from the one in Bublex, tick that line to change it. Otherwise Bublex keeps its own value.
4. Click **Import**.

## Good to know

- **Nothing is written before you click Import**, and nothing is ever written back to the Contacts app.
- Bublex recognises a contact by the e-mail address, then by the name. The same name with another e-mail address is marked, because it may be another person. Tick **Add as a new contact** when it is one.
- When a name fits more than one contact in Bublex, or the contact is archived, the row cannot be ticked.
- Running the import again creates nobody twice.
- Read are name, company, job title, e-mail, phone and address. Of several e-mail addresses or numbers the preferred one is taken, then the one for work. The Mac app does not read notes and pictures.
- The Mac app sends the list to your own Bublex, which keeps it in memory for 30 minutes at most.
- One import takes up to 5,000 contacts and 20 MB.

## For developers and MCP

- REST: `POST /api/contacts-import/preview` (multipart `file`), `POST /api/contacts-import/apply`, and `POST`, `GET`, `DELETE /api/contacts-import/inbox` for the Mac app.
- MCP: `bublex_import_contacts` takes vCard text. The dry run is the default; it fills empty fields and never changes a value that differs. The tool also needs the switch **Assistants: delete, import and maintenance tools**.
- Feature switch `contacts_import`, off by default. No database change.
