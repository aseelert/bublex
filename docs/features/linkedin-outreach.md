# LinkedIn outreach

Keep track of the people you want to reach on LinkedIn for each account, and draft personal messages to them with
the AI. Bublex never logs in to LinkedIn and never sends anything: it stores what you paste and helps you write.
You copy the message and send it yourself.

![LinkedIn outreach start page: accounts as cards with contacts, sent and replied counts](../assets/screenshots/linkedin.png)
*The start page: one card per account with its LinkedIn contacts and messages.*

## How to use it

### Find the right accounts

1. Click **LinkedIn** in the dock (or **LinkedIn outreach** on an [account page](account-page.md)).
2. The start page shows your accounts as cards with contacts, messages sent, replies and the last outreach. Search
   and sort the cards at the top.
3. Pick a **team member** to see only the accounts where that person is on the team (pick yourself for *my
   accounts*).
4. Switch between **All**, **With contacts** (accounts with LinkedIn contacts or messages) and **Empty**.

Both choices are remembered in your browser.

### Add contacts

![LinkedIn outreach for one account: contacts rail, composer and message history](../assets/screenshots/account-linkedin.png)
*One account: the contacts on the left, the composer in the middle, the history as a timeline.*

1. Open an account and click **Add contact**.
2. The tab **From the account** lists the account's customer contacts who are not tracked yet, with their title.
   Tick one or several (or **Select all**) and add them in one go. They stay linked to the customer contact.
3. To add someone who is not a customer contact yet, use the tab **New person** and enter name, title and profile URL.
4. Track each contact's **status**: sent, accepted, responded or ghosted. Free-text notes are possible too.

### Add what you know about a person

Click **Add info** on a contact and paste what you know: profile text, an e-mail, notes from a meeting. The local
AI model condenses it into a short **TL;DR**, which is shown on the contact and used when a message is drafted. If
the AI is not running, nothing is saved. Saving empty info clears it.

### Write a message

1. Pick a contact.
2. Choose a **prompt** and, if you like, one or more **templates**.
3. Choose the language (German or English) and tick notes of the account that should give context.
4. Click **Generate** (or press ⌘↵ / Ctrl+↵). The draft appears in an editable box with a character count.
5. Edit it, **Copy** it, send it on LinkedIn yourself, then click **Save as sent**.

### Log a message you wrote yourself

You do not have to generate anything. Write or paste a message you sent and click **Save outreach** (or
**Save & track contact**). It shows up in the history like any other.

Every message is kept per account and contact, shown as a chat-like timeline.

## Settings

![Settings, LinkedIn: outreach prompts and message templates](../assets/screenshots/settings-linkedin.png)
*Settings → LinkedIn holds the prompts and message templates.*

**Settings → LinkedIn** holds the outreach prompts and message templates. Defaults are included; edit them, add your
own, or let the AI critique a prompt.

## Good to know

- Nothing is sent to LinkedIn. Bublex only stores what you type or paste.
- The AI runs on your local Ollama by default. If you route the *LinkedIn* feature to an external provider (see
  [AI features](ai-services.md#choose-the-model-per-feature)), the contact info and notes you select go to that provider.
- Switch the feature off with **LinkedIn outreach** at the top of Settings → Import / Export, or under
  Settings → Admin → Features. When it is off, the dock link, the account page button and the settings section
  disappear. If you open one of its pages anyway (a bookmark, the browser history), it says "LinkedIn outreach is
  switched off, your contacts and messages are kept" and links to the switch. Nothing is lost.

## For API and MCP users

- REST endpoints under `/api/linkedin/*`; they answer `403` while the feature is off.
- Feature flag `linkedin_outreach`, **on** by default.
- MCP: `bublex_list_linkedin_contacts`, `bublex_create_linkedin_contact`, `bublex_update_linkedin_contact`,
  `bublex_delete_linkedin_contact`, `bublex_update_linkedin_contact_info`, `bublex_list_linkedin_outreaches`,
  `bublex_create_linkedin_outreach` (logs a message without AI), `bublex_update_linkedin_outreach`,
  `bublex_delete_linkedin_outreach`, `bublex_get_linkedin_options` and `bublex_generate_linkedin_outreach` (a draft,
  not saved). See [MCP service](mcp-service.md).
- Database: migration `0027_linkedin_outreach` adds three columns to the AI settings; the tables
  `linkedin_contacts` and `linkedin_outreaches` hold contacts and messages.
