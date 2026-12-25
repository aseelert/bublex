# Connected tools

![Settings, Connected tools: one card with a switch per connection](../assets/screenshots/connected-tools.png)

## What they are for

Bublex keeps your notes on your computer. The connected tools hand something to a program you already use, or bring something in from it: a PowerPoint file for the next customer review, a chat, a contact, a task.

Every connection has its own switch in **Settings → Admin → Features**. While a switch is off, its buttons are hidden, its API answers *switched off*, assistants are not offered its tools, nothing runs in the background and nothing is sent.

## Which ones there are

| Connection | What it does | Switch | Leaves this computer |
| --- | --- | --- | --- |
| [Review deck](review-deck.md) | Makes a PowerPoint file for a customer review | On | No, it is a file you save |
| [Contacts import](contacts-import.md) | Creates and completes customer contacts from the Contacts app or a vCard file | Off | No |
| [Shortcuts and Siri](shortcuts.md) | New note, new activity and what is due today in Apple Shortcuts, Spotlight and Siri | Off | No |
| [Tasks](task-sync.md) | Keeps open activities in one list of Todoist, Microsoft To Do or Apple Reminders | Off | Title, date and account name, to the app you choose |
| [Chats](chat-capture.md) | Saves a Slack or Teams chat as a note | Off | Nothing for pasted text. For a link, the request for that thread to Slack or Microsoft |
| [Company search](company-search.md) | Finds pages in Confluence and SharePoint from the Search page | Off | The words of the search, when you click |
| [NotebookLM](notebooklm.md) | Sends a note or the notes of an account to a notebook | Off | The text you see in the preview, to Google |

## Good to know

- **You start it.** No connection sends anything before you switched it on and confirmed what is sent.
- **Sensitive notes stay here.** The text of a sensitive note never goes to a connected tool. Titles of its activities do not go either, also after the note is deleted.
- **Tokens and sign-ins** are kept in the credential store of your computer (or a private file), never in the database, a backup or a log. Assistants cannot read or change them.
- **Nothing is deleted** in another program by Bublex.
- **Settings are not in the backup.** They are in small files named `connection-….json` in the `database` folder. After you move to another computer, connect again. Bublex finds its open tasks by the marker in them, but it no longer knows which notes a notebook already has.
