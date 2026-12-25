# Chats (Slack, Teams)

## What it is for

A customer agrees to something in a chat, and a month later nobody finds it. Save the chat as a note of the account and it is searchable like everything else.

![A pasted chat, checked before it is saved as a note](../assets/screenshots/chat-capture.png)

## Switch it on

Open **Settings → Connected tools** and switch on **Chats (Slack, Teams)**. It is off by default.

## How to use it

1. Copy the messages in Slack or Teams, or choose **Copy link** in the menu of one message.
2. In Bublex open **Home → Capture → Chat**, or **Settings → Connected tools → Chats → Save a chat…**.
3. Paste the text or the link and click **Preview**. Nothing is saved yet.
4. Check the title, choose the **Account** and tick the people who took part.
5. Click **Save note**.

Pasted text needs no sign-in and never leaves your computer. For links you connect Slack or Microsoft once.

## Good to know

- **A Slack link** and **a link into a Teams channel** save the whole thread, up to 1,000 messages. **A link into a Teams chat** saves that one message, because chats have no threads. For more, copy the text.
- When a thread changes between the preview and **Save note**, Bublex shows the new text first and saves on the next click.
- The same chat is recognised when you save it again. You can then keep a second copy if you want one. A thread that has grown since is not updated.
- Pictures and files are not copied. The note names files.
- Bublex only reads. It never writes to Slack or Teams.
- Tick **Sensitive note** when the content must stay out of AI answers and exports.
- The free plan counts the new note like any other.
- Tokens and sign-ins are in the credential store of your computer. **Remove token** or **Sign out** deletes them.

## Connect Slack

You make a small Slack app of your own, so only you hold the token. In a company your workspace may ask an administrator to approve it.

1. Open [api.slack.com/apps](https://api.slack.com/apps) and choose **Create New App → From scratch**.
2. Under **OAuth & Permissions → User Token Scopes** add `channels:history`, `groups:history`, `im:history`, `mpim:history` and `users:read`.
3. Click **Install to Workspace** and copy the **User OAuth Token** (`xoxp-…`).
4. Paste it into **Settings → Connected tools → Chats** and click **Connect**.

The token reads what you can read yourself. Add the scope `users:read.email` too if Bublex should match customer contacts by e-mail address.

## Connect Microsoft Teams

1. Register an app as described in [Tasks](task-sync.md#register-an-app-at-microsoft). One registration is enough for all Microsoft connections.
2. Add the delegated permission **Chat.Read**. To read threads in channels add **ChannelMessage.Read.All**, which an administrator has to approve.
3. Enter the application ID in the card. Tick **Also read threads in channels** if you added the second permission.
4. Click **Sign in to Microsoft** and enter the code on the Microsoft page.

Teams links need a work or school account.

## For developers and MCP

- REST: `GET /api/chat-capture`, `POST /api/chat-capture/preview`, `POST /api/chat-capture/import`, `PUT` and `DELETE /api/chat-capture/slack-token`. Sign-in: `/api/microsoft/chat_capture`.
- MCP: `bublex_create_note_from_chat` shows the note first (`dry_run`, on by default). An assistant never handles a token.
- Feature switch `chat_capture`, off by default. No database change.
