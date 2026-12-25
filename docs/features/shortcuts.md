# Shortcuts and Siri

## What it is for

Save a note or an activity without opening Bublex, and hear what is due today. The Bublex Mac app offers three actions to the Shortcuts app, Spotlight and Siri:

- **New Note**: a text, and if you like an account and a title.
- **New Activity**: what needs to be done, and if you like an account and a due date.
- **What Is Due Today**: reads the activities that are due today and says how many are overdue.

!!! warning "The ready-made Mac app cannot run the actions yet"
    Shortcuts only talks to apps that are signed with an Apple developer team. The ready-made Mac app, and one you build without a team, is not. The actions are listed, but macOS answers **"Shortcuts couldn't communicate with the app"**. Use [the address of your Bublex](#without-the-mac-app-actions) instead. It works without the Mac app.

## Switch it on

Open **Settings → Connected tools** and switch on **Shortcuts and Siri**. It is off by default.

## How to use it

### With the actions of the Mac app

You need a Bublex Mac app that is signed with an Apple developer team, see the note above.

1. Open the **Shortcuts** app on your Mac and search for **Bublex**.
2. Add one of the actions to a shortcut, or run it directly.
3. Choose the account, or let the action ask for it each time.

With Siri, say for example **“New note in Bublex”**, **“New activity in Bublex”** or **“What is due today in Bublex”**. Siri asks for the text.

### Without the Mac app actions

On the Mac that runs Bublex:

1. In the **Shortcuts** app create a shortcut and add **Ask for Input** (or **Dictate Text**).
2. Add **Get Contents of URL** with the address `http://127.0.0.1:8000/api/shortcuts/note`. Open its details, set the method to **POST** and the request body to **JSON**.
3. Add the text field `text` with the input from step 1, and if you like `account` with a customer name.
4. Give the shortcut a name, for example *Bublex note*. Siri runs it when you say this name.

For an activity use the address `http://127.0.0.1:8000/api/shortcuts/activity` with the field `title`. For what is due use `http://127.0.0.1:8000/api/shortcuts/today` with the method **GET**. If your Bublex asks for a sign-in, add a script token as described for the iPhone.

### From an iPhone

This works when your iPhone reaches your Bublex, for example [on a server](../getting-started/choose-install.md) in your network.

1. Create a script token in **Settings → Security → Script tokens** and copy it.
2. In the Shortcuts app on the iPhone create a shortcut with **Dictate Text** and **Get Contents of URL**.
3. Set the address to `https://your-server:8000/api/shortcuts/note`, the method to **POST** and the request body to **JSON**.
4. Add the header `Authorization` with `Bearer` and your token.
5. Add the field `text` with the dictated text, and if you like `account` with a customer name.

The answer has the field `spoken`, a sentence for **Speak Text**.

## Good to know

- **An unclear name creates nothing.** When a name fits several accounts, the Mac app asks which one you mean. The iPhone address answers with the names that fit.
- Without an account the note or activity goes to your default account.
- *What Is Due Today* is read aloud, so it leaves out personal accounts.
- Notes made this way are internal notes with today's date. The free note limit applies.
- While the switch is off, macOS still lists the actions, but they only answer that they are switched off.

## For developers and MCP

- REST: `GET /api/shortcuts/accounts?q=`, `POST /api/shortcuts/note`, `POST /api/shortcuts/activity`, `GET /api/shortcuts/today`. A name that fits several accounts answers `409` with `candidates`, an unknown one `404`.
- MCP: no extra tool. `bublex_create_note`, `bublex_create_action_item` and `bublex_list_action_items` do the same.
- Feature switch `shortcuts`, off by default. No database change.
