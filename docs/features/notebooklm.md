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

You need a personal Google account. Google Workspace accounts are not supported by this interface, and Google calls it an early preview, so it can change. Bublex says when the interface is not switched on in your project; after you enable it, Google can take a few minutes.

1. Open NotebookLM once with your account.
2. In the [Google Cloud console](https://console.cloud.google.com) make a project and switch on the **Gemini Notebook API** under **APIs & Services → Library**.
3. Open **Google Auth Platform** and set it up with the audience **External**. Under **Audience → Test users** add your own address.
4. Under **Clients → Create client** choose the type **Desktop app**. Leave *Use this client for an AI-based agent* off: you confirm every upload yourself.
5. Download the client file. In the card in Bublex click **Choose the file from Google…** and pick it, or enter client ID and client secret and click **Sign in to Google**.
6. Open the link in a browser on the computer Bublex runs on, and allow the access.

While the consent screen is in the state *Testing*, Google ends the sign-in after seven days. Then sign in again, or publish the app in the console.

Client secret and sign-in are in the credential store of your computer. **Sign out** deletes them.

## For developers and MCP

- REST under `/api/notebook`: `/sign-in`, `/notebooks`, `/preview`, `/send`, `/file`. `/send` needs the `confirm` code of the preview and answers 409 when the text has changed.
- MCP: `bublex_create_notebook_sources` lists the notes and a `confirm` code. It sends only when it is called again with that code.
- `connection-notebook.json` next to the database keeps a hash per sent note, never the text.
- Feature switch `notebook_export`, off by default. No database change.
