# NotebookLM

## What it is for

NotebookLM answers questions about the sources you give it and turns them into audio overviews. With this connection a note, or all notes of an account, become sources of a notebook without copying by hand.

![Send to NotebookLM: the exact text is shown first](../assets/screenshots/notebooklm.png)

## Switch it on

Open **Settings → Connected tools** and switch on **NotebookLM**. It is off by default.

## How to use it

1. Open the menu of a note and choose **Send to NotebookLM**, or click **NotebookLM** on the page of an account.
2. Choose a **Notebook**, or **New notebook…**.
3. For an account, untick the notes you do not want to send.
4. Read the text. It is exactly what will be sent.
5. Click **Send**, then open [NotebookLM](https://notebooklm.google.com).

### Without a Google project

Click **Save as Markdown file** and add the file to a notebook by hand. Nothing is sent then, and no sign-in is needed.

## Good to know

- **The text leaves your computer and goes to Google.** Bublex sends only on your click, never by itself.
- Sensitive and archived notes are never sent. For an account the dialog says how many were left out.
- Sent are title, account name, date, kind and text of a note. Pictures and files are only named.
- A note that is unchanged since the last time is not sent to the same notebook again. Tick **Send unchanged notes again** if you removed it there.
- A changed note arrives as a new source. Bublex cannot delete the older one, so remove it in NotebookLM.
- The notes of an account are put together into as few sources as possible, each under 900 kB. NotebookLM limits the number of sources in a notebook.
- When you edit a note while the preview is open, Bublex stops and shows the new text first.

## Connect Google

You do this once. Bublex has no server of its own, so you make a small Google project that belongs only to you. You need a **personal Google account**: Google Workspace accounts are not supported by this interface. Google calls it an early preview, so names and pages can change.

The names of the buttons are given in English, with the German ones in brackets where they differ.

### Step 1: Prepare Google

1. Open [NotebookLM](https://notebooklm.google.com) once with your account.
2. Open the [Google Cloud console](https://console.cloud.google.com) with the same account and make a project, for example *bublex*. Check in every following step that this project is chosen at the top.
3. Open the [Gemini Notebook API](https://console.cloud.google.com/apis/library/notebook.googleapis.com) and click **Enable** (*Aktivieren*).

### Step 2: Say who may sign in

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and start the setup. Enter a name, for example *bublex*, and your e-mail address.
2. As **Audience** (*Zielgruppe*) choose **External** (*Extern*), then finish with **Create** (*Erstellen*).
3. Open [Audience](https://console.cloud.google.com/auth/audience) and add your own Google address under **Test users** (*Testnutzer*). Without this Google blocks the sign-in.

### Step 3: Make the client file

1. Open [Clients](https://console.cloud.google.com/auth/clients) and click **Create client** (*Client erstellen*).
2. Choose the type **Desktop app** (*Desktopanwendung*) and enter a name.
3. Leave **Use this client for an AI-based agent** (*Diesen Client für einen KI-basierten Agenten verwenden*) off. Bublex is a normal desktop app here, and you confirm every upload yourself.
4. Click **Create** and download the JSON file. Its name starts with `client_secret_`. Keep it private, like a password, and do not send it to anyone.

### Step 4: Sign in from Bublex

![The NotebookLM card: choose the client file from Google](../assets/screenshots/notebooklm-setup.png)

1. Open **Settings → Connected tools → NotebookLM** and click **Choose the file from Google…**. Pick the JSON file. You can also enter client ID and client secret by hand and click **Sign in to Google**.
2. Click **Open the Google sign-in**. Use a browser on the computer Bublex runs on. You have five minutes.
3. Choose the address you added as a test user.
4. Google says that it **has not verified this app**. That is expected, because the app is your own. Click **Continue** (*Weiter*).
5. Allow the access to your notebooks. If there is a box to tick, tick it.
6. The card now says **Signed in to Google**.

Client secret and sign-in are in the credential store of your computer, never in the database. **Sign out** deletes them.

## When something does not work

| You see | What to do |
| --- | --- |
| **Access blocked**: Google has not completed the verification of the app (*Zugriff blockiert: Die Überprüfung … wurde nicht abgeschlossen*) | Your address is not a test user yet. Add it under [Audience → Test users](https://console.cloud.google.com/auth/audience), then start the sign-in in Bublex again |
| **Google has not verified this app** (*Google hat diese App nicht überprüft*) | Expected for your own app. Click **Continue** |
| **The client secret is missing** | Choose the JSON file again, or enter the secret next to the client ID |
| **Google does not accept the client ID or secret** | The client is of another type, or was deleted. Make a new one of the type **Desktop app**. A new client can take from five minutes to a few hours to work |
| **This client is a web application** | Make a client of the type **Desktop app** and choose its file |
| **The Gemini Notebook API is not switched on in your Google project** | Enable the [Gemini Notebook API](https://console.cloud.google.com/apis/library/notebook.googleapis.com) in the project of the client file, not in another one. Then wait a few minutes |
| **Google does not allow this** | You are probably signed in with a Workspace account. Use a personal one |
| **The permission for NotebookLM was not ticked** | Sign in again and tick the box on the Google page |
| **The sign-in took longer than five minutes** | Start it again |
| **The Google sign-in has expired** | While the app is in the state *Testing*, Google ends the sign-in after seven days. Sign in again, or publish the app under **Audience** |

## For developers and MCP

- REST under `/api/notebook`: `/sign-in`, `/notebooks`, `/preview`, `/send`, `/file`. `/send` needs the `confirm` code of the preview and answers 409 when the text has changed.
- MCP: `bublex_create_notebook_sources` lists the notes and a `confirm` code. It sends only when it is called again with that code.
- `connection-notebook.json` next to the database keeps a hash per sent note, never the text.
- Feature switch `notebook_export`, off by default. No database change.
