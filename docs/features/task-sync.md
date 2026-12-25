# Tasks (Todoist, Microsoft To Do, Apple Reminders)

## What it is for

You plan your day in a task app, and your customer activities are in Bublex. This connection puts the open activities into one list of that app. Tick one off in either place and it is done in both.

![Tasks: the preview of the next sync](../assets/screenshots/task-sync.png)

## Switch it on

Open **Settings → Connected tools** and switch on **Tasks**. It is off by default, and nothing is sent before you start the sync.

## How to use it

1. Choose the **Task app**.
2. Connect it:
    - **Todoist**: copy your API token in Todoist under **Settings → Integrations → Developer** and paste it.
    - **Microsoft To Do**: register an app once (see below), enter its ID and click **Sign in to Microsoft**. Bublex shows a code that you enter on the Microsoft page.
    - **Apple Reminders**: nothing to enter. You need the Bublex Mac app. macOS asks once whether Bublex may use your reminders.
3. Choose the **List**. An own list is best: **Make a new list called Bublex**.
4. Tick **Only activities with a due date** or **Also activities of personal accounts** if you want that.
5. Click **Preview** and read what would happen.
6. Click **Start the sync**.

From then on Bublex syncs every five minutes. **Sync now** does it at once, for Reminders it is **Capture → Sync Reminders Now** in the menu of the Mac app. **Stop** ends the sync and leaves all tasks as they are.

## What is synced

| You do this | This happens |
| --- | --- |
| Tick off a task, or complete the activity | Done in both |
| Open it again in either place | Open in both |
| Change title or date in Bublex | Changed in the task app |
| Change title or date in the task app | Stays there. Bublex keeps its own |
| Cancel or archive the activity | The task is ticked off |
| Delete the activity | The task stays as it is |
| Delete the task, or move it to another list | The activity stays open. The preview offers **Make them again** |

## Good to know

- **Sent are title, date and the name of the account**, plus a line such as *Bublex activity 12-1766660000* in the notes of the task. With it Bublex finds the task again. Leave it there. The description of an activity is never sent.
- Activities that are linked to a sensitive note are never sent, also after you delete that note.
- After a sign-in problem Bublex tries once an hour, and at once when you sign in again.
- **Nothing is deleted** on either side.
- A sync changes up to 200 tasks and goes on with the next one.
- When you choose another list or app, the tasks in the old one stay as they are.
- Todoist tells Bublex about completed tasks of the last 85 days.
- Bublex keeps the token or sign-in in the credential store of your computer. **Remove token** or **Sign out** deletes it.
- Use the sync from one Bublex only. Two computers with the same data would each make the tasks.

## Register an app at Microsoft

Bublex has no server and no Microsoft app of its own, so you register one in your own tenant. It is free. In a company your administrator may have to do it.

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com) and go to **App registrations → New registration**.
2. Give it a name, for example *Bublex*. Under **Supported account types** choose the accounts that will sign in. For a private Microsoft account choose the type that includes personal accounts.
3. Under **Authentication** set **Allow public client flows** to **Yes**. No redirect address and no secret are needed.
4. Under **API permissions** add **Microsoft Graph → Delegated permissions → Tasks.ReadWrite**.
5. Copy the **Application (client) ID** into Bublex. The tenant is `common`, or the ID of your tenant when only its accounts may sign in.

## For developers and MCP

- REST: `GET`, `PUT /api/task-sync`, `/lists`, `/preview`, `/run`, `/make-missing`, `/todoist-token`, and `/reminders/plan`, `/reminders/done` for the Mac app. Sign-in: `/api/microsoft/task_sync`.
- MCP: `bublex_sync_tasks` lists the changes (`dry_run`, on by default). A real sync works only after you started it in Settings, and Reminders only sync through the Mac app.
- Settings and links are in `connection-tasks.json` next to the database, tokens never are.
- Feature switch `task_sync`, off by default. No database change.
