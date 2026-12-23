# Quick start

Bublex is installed and <http://localhost:5173> is open. This 10-minute tour shows the everyday loop: an account, a note, an AI summary, an activity, the Today page, search and the manager report.

!!! note "Is everything running?"
    The backend (port 8000) and the web interface (port 5173) must run, and **Ollama** for the AI steps. `./scripts/bublex.sh status` tells you. If not, see [Install on macOS](install-macos.md) or [Install on Windows](install-windows.md).

## 1. Start with example data, or with your own account

On the very first start a window **Welcome to Bublex** asks two things, both with a suggestion you can keep:

1. **Where to keep your data.** The window shows the folder and the exact database file. Click **Browse** or type a path to use another folder, for example a folder `Bublex` in your home folder.
2. **Daily backup.** Leave it on and choose the backup folder, or switch it off. A folder on another drive or in a synced folder also helps when the disk breaks.

![The first-start window: data folder and daily backup](../assets/screenshots/first-start-setup.png)
*Where your data and backups go, before you write the first note.*

Click **Continue**. See [Choose where your data lives](starter-databases.md#choose-where-your-data-lives) for the details. Then Bublex asks how you want to begin:

- **Example** loads a made-up company world with accounts such as *Acme Retail*, *Bluefield Energy* and *Harbor Insurance*, people, notes, activities and opportunities. This is the fastest way to see every feature. See [Example data](starter-databases.md).
- **Restore an existing database** brings back a Bublex backup from the backup folder or from a file on disk (asks for the passphrase when it is encrypted). See [Example data](starter-databases.md#restore-an-existing-database).
- **Start empty** gives you a clean installation.

![Home with the example data](../assets/screenshots/home.png)
*Home: today at a glance, quick capture and your accounts as bubbles.*

Starting empty? Home shows a **Getting started** card with five steps: add your first account, write your first note, connect the AI (it checks that Ollama answers and has models), load the Example data, and connect an MCP client (tick that one yourself). The steps tick themselves as you go, and the small **x** on the card hides it for good.

![Home with the Getting started card at the top](../assets/screenshots/home.png)
*The Getting started card on an empty installation.*

Create your first account:

1. Open **Settings** (the gear at the bottom of the dock on the left) and choose **Accounts**.
2. Click **New account**, type a name, pick an icon and a colour if you like, and click **Create**.

![Settings, Accounts](../assets/screenshots/settings-accounts.png)
*Accounts in Settings.*

!!! tip "People and contacts"
    Add your colleagues under **Settings → People** and the customer's people under **Settings → Customer contacts**. You can also create them on the fly while writing a note. See [People & roles](../settings/people-roles.md) and [Customer contacts](../settings/customers.md).

## 2. Write a note

1. Click **Notes** in the dock and pick the account in the list on the left.
2. Click **New**. The editor opens.
3. Give the note a title, pick the type (for example *Customer* or *On-site*), and write what happened. Headings, lists, checkboxes and tables all work.
4. Add the people who were there and a tag or two.
5. Click **Save & close**.

![The notes workspace](../assets/screenshots/home-notes.png)
*Accounts on the left, the notes of the account, and the open note with its context.*

More in [Writing notes](../features/notes-editor.md).

## 3. Let the AI summarise it

Open the note and click **AI Summary**. Bublex sends the note to the model on your computer and shows a short summary next to the note. Nothing leaves your machine.

If it fails, check that Ollama runs and the models are downloaded (**Settings → AI & prompts** shows the connection). See [AI in your notes](../features/ai-services.md).

## 4. Turn a next step into an activity

Notes often end with something to do. Click **Activity** on the AI summary: the AI drafts a follow-up activity with a title, a due date and the people of the note. Check it and save. Or use **Find promises** to collect every commitment in the note at once (see [Promises](../features/promises.md)).

All activities are on the **Activities** page, as a list or a board. See [Activities](../features/activities.md).

## 5. Check Today

Click **Today** in the dock. It lists what needs you now: overdue activities, things due this week, accounts that have gone quiet and opportunities nobody checked for a while. Tick an activity done, snooze a row or dismiss it. See [Today and the bell](../features/today-and-notifications.md).

## 6. Search

Click **Search** and type a few words. Bublex finds notes by the exact words and by meaning, so *renewal risk* also finds a note that says *the contract might not be extended*.

![Search](../assets/screenshots/search.png)
*Search across all notes.*

See [Search](../features/search.md).

## 7. Write a status for your manager

Open **Manager report**, pick the accounts and a period (for example *This week*) and click **Generate**. Then ask the AI for highlights, risks or an executive summary, and export the result.

![Manager report](../assets/screenshots/manager-report.png)
*The manager report turns your notes into a status.*

See [Manager report](../features/manager-report.md) and [Week in review](../features/week-in-review.md).

## Where to go next

- [Home and the workspace](../features/workspace-layouts.md): the dock, layouts and dark mode
- [Account page](../features/account-page.md): everything about one account in one place
- [Opportunities](../features/opportunities.md): your pipeline and the weekly review
- [My AI Bubbler](../features/agent-chat.md): a chat that looks things up and drafts notes for you
- [MCP service](../features/mcp-service.md): use Bublex from Claude or other AI tools
- [Backup](../settings/backup.md): change the daily backup, or restore one
- [Update Bublex](update.md)
