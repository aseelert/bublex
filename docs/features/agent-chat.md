# My AI Bubbler (assistant)

**My AI Bubbler** is a chat assistant on every page. Ask it questions about your accounts, notes and activities, or ask it to write a note or an activity for you. It uses the same tools as the [MCP service](mcp-service.md), but runs inside Bublex, so you need no other program. Nothing is saved until you confirm it.

![Settings for the AI models that My AI Bubbler can use](../assets/screenshots/settings-ai-connection.png)
*Settings → AI: the local model and the external providers that My AI Bubbler can use.*

## How to use it

### Switch it on

1. Open **Settings → Admin → Features** and switch on **Agent chat** (off by default).
2. A round **My AI Bubbler** button appears on the right edge of every page. A green *MCP connected* bubble in the panel means the tools are ready.

### Ask and confirm

1. Click the button. The chat panel opens.
2. Type a question, for example *What is open for Harbor Insurance?* or *Create an activity for Sam Rivera to send the Atlas Warehouse sizing by Friday*.
3. Each tool appears as soon as it starts, with its name (for example `bublex_find`) and status. Click a line to see its arguments and result. Use **Stop response** while it is working to stop further processing. A change already committed stays saved.
4. **Sources** under the answer link to the notes, activities, accounts and opportunities it read.
5. When the assistant wants to create or change something, a **review card** shows exactly what will be written. Nothing is saved until you click **Confirm**. Long texts (a note, a description) are shown formatted, not as raw markdown. **Cancel** drops it.

More controls in the panel:

- The **size** button switches between narrow, wide and full width. You can also drag the edge of the panel, see [Make the panel bigger or smaller](#make-the-panel-bigger-or-smaller).
- The **model** menu under the input picks the model: *On this computer* (Ollama) or *External*.
- The **clock** lists earlier chats (kept in this browser, up to 30). The **pencil** starts a new chat; the bin deletes one chat.
- The **eraser** clears the model's context in the current chat while keeping earlier messages visible. In long chats the assistant also reduces older tool results automatically. It reads long notes in sections as needed.
- The **gear** opens the settings: tools, providers and the system prompt.

### Talk about the open note

When a note is open and you start a new chat, the assistant asks **Bubble with this note?** Click **Yes** and you can simply write *summarise this* or *add Sam Rivera as colleague*. Only the note's number, title and account go along with your first question, never its text; a chip above the input shows the note, and its × removes it again. **No** asks again when you open another note.

### Speak instead of typing

With [Voice notes](voice-notes.md) switched on and ready, a microphone appears in the message box. Click it, speak, then click the square. The recording is transcribed on your computer and added to the input, so you can edit it before sending. Nothing is stored. Click the globe next to the microphone to choose **Auto-detect**, **German** or **English**. Recording stops after five minutes.

### Move the button

You can drag the button up and down the right edge. The place is remembered in this browser, and the panel opens above or below it. With the keyboard, focus the button and press **Alt+↑ / Alt+↓**; a double-click puts it back.

### Make the panel bigger or smaller

Drag the left edge of the panel to change its width, and the top edge (the bottom edge when the panel opens below the button) to change its height. A thin line shows where to grab when you point at the panel. The size is remembered on this device; the browser and the Mac app each keep their own. It stays between 320 px and 70 % of the window, and shrinks with the window when the window gets smaller. With the keyboard, press **Tab** until an edge is selected, then use the arrow keys (**Shift** for bigger steps), **Home** for the smallest and **End** for the largest size. Double-click an edge, or click the **size** button, to go back to the standard sizes. The Account Bubbler remembers its own size; while both Bubblers are open and stacked, only their width can be dragged.

## Choose the model

The local Ollama model is the default and keeps everything on your computer. Tool calling needs a model that supports it: a small local model works for lookups and simple creates; for longer, multi-step requests a larger tool-capable model is more reliable. Supported GPT and Claude models start at medium reasoning effort.

### Add Claude or an OpenAI-compatible server

1. Open the gear in the panel, or **Settings → AI & prompts → External AI providers** (the same list).
2. Click **Add a provider** and pick a preset:

    | Provider | Type | URL |
    | --- | --- | --- |
    | Claude | Claude (Anthropic) | `https://api.anthropic.com` (default) |
    | OpenAI and compatible servers | OpenAI-compatible | `https://api.openai.com/v1` (default) or the URL of a server of your own |

3. Enter your **API key**.
4. Click **Discover models** and pick one. If discovery is not allowed for your key, type the model name.
5. **Test** checks URL, key and model.

The URL must be `https`; plain `http` is accepted only for `localhost`. The key is stored on this computer in a file only you can read. It is not in the database or in backups, and it is never shown again.

### Bob Shell (optional)

Bob Shell is an optional command-line agent (the `bob` command). The assistant can run it in the background. In the settings the **Bob Shell** card checks what is needed:

1. **Bob Shell installed**: the `bob` command is found.
2. **API key stored**: **Import key file…** with the key file from your Bob Shell account, or paste the key. The expiry date is shown.
3. **Bublex MCP installed in Bob**: **Install / refresh MCP** creates a separate Bob workspace for Bublex. Your own Bob configuration is not changed. Bob may only read with the tools you selected.
4. **Your other Bob MCP servers** are listed. They stay available to Bob, and their tools run without the review card.
5. **Check connection** runs one short Bob task to test the key and the connection.

Bob cannot write to Bublex. When it wants to change something it proposes it, and you see the same review card.

### Tools

Under the gear, **Tools** has one tab for the local model and one for the external models (Claude, OpenAI-compatible, Bob Shell). Each tab has its own choice:

| Preset | What the assistant gets |
|---|---|
| **Small model** | A day-to-day set of 25 tools: finding and reading accounts, people, notes and activities, creating and updating notes, activities, contacts and opportunities, and linking notes. No delete tools. The default for the local model. |
| **Everything** | Every tool that is switched on. The default for the external models. |
| **Daily work** | The *Daily work* set of [MCP service](mcp-service.md): find, read and search, plus creating and editing notes, activities, accounts, contacts and opportunities. |
| **Read only** | Find, read and search; nothing is changed. |
| **Custom** | Tick or untick any tool in the list, then click **Save tools**. |

1. Click the gear in the panel header and scroll to **Tools**.
2. Pick the tab: **Local model (Ollama)** or **Claude, ChatGPT, Bob**.
3. Click a preset. It is saved at once, and each card shows how many tools it gives and about how many tokens their descriptions take. To make your own choice, tick or untick tools in the list and click **Save tools**; the choice is then shown as **Custom**.
4. **Restore default** goes back to *Small model* (local) or *Everything* (external).

Small local models choose worse the more tools they see, so *Small model* is the default for Ollama. If you run a larger model (for example qwen3 32B, llama3.1 70B or mistral-small), pick *Daily work* or *Everything*: there is no limit.

What costs is not the number of tools but the length of their descriptions, which go to the model with every message. The header of the list shows this size. *Small model* and *Daily work* take about 8,000 to 9,000 tokens; *Everything* about 28,000. Above 12,000 tokens the local tab shows a warning (only a warning, you can still save). Bublex gives the local model a context window large enough for the tools and the chat, so nothing is cut off, but a larger window needs more memory and makes answers slower.

A preset follows new tools: when Bublex gets a new tool that belongs to it, the assistant gets it too. Tools that are switched off in Settings → MCP → Tools, or by a feature switch, are never offered, whatever the preset. While [My sources](personal-sources.md) is on, the two wiki tools (search the wiki, read a wiki page) are part of *Small model*, so the assistant can answer from [your wiki](wiki-folder.md#ask-my-ai-bubbler). It opens the page when the search passage does not hold the full answer, and is reminded once when it skips that. Tools that move whole files are never offered.

## Good to know

- **Every change waits for Confirm**, whichever model proposes it.
- **Privacy.** With the local model nothing leaves your computer. With an external provider or Bob Shell, your question and the note text the assistant reads are sent to that provider; the panel shows a warning while such a model is selected. Sensitive notes never give their content to the assistant.
- **Customers from e-mail addresses.** When text you ask it to save contains e-mail addresses of other companies (for example a pasted e-mail), the review card lists those people with a tick box: *New customer contact* or *Already a customer contact: will be linked*. Only ticked people are created and linked. Your colleagues are never offered. To mark your own company's domains as internal, set `BUBLEX_INTERNAL_DOMAINS`.
- **System prompt.** The gear holds the instructions the model gets. Edit them or restore the default. The writing rules (tables, summaries, next steps, adding to an existing note) are always added, see [MCP service](mcp-service.md#formatting-guidelines-for-ai-clients).
- [Personal accounts](sensitive-notes.md) are left out of questions across accounts unless you include them.
- Open lists and details refresh as the assistant's approved changes are saved.
- Ask the Bubbler to keep prepared Markdown in full to preserve its wording and tables. When you approve replacing a long note with a shorter version, the previous text is saved in its version history.

## For API and MCP users

- REST: `GET /api/agent/status`, `POST /api/agent/chat`, `GET/POST/DELETE /api/agent/providers`, `POST /api/agent/providers/test`, `POST /api/agent/providers/models`, `GET/PUT /api/agent/tools` (`scope` `local` or `external`), `PUT /api/agent/system-prompt`, `GET /api/agent/bob/status`, `POST /api/agent/bob/install`, `POST /api/agent/bob/check`.
- Live chat uses `POST /api/agent/chat/stream` and sends one JSON event per line. Stop an active run with `POST /api/agent/chat/stream/{run_id}/stop`, using the ID from the stream's first event.
- The chat calls the MCP tool handlers inside the backend; there is no extra MCP tool for it.
- Feature flag `agent_chat`, default off.

## Account Bubbler (the chat of one account)

When **My AI Bubbler** is switched on (Settings → Admin → Features, *Agent chat*), the **Chat** button of an account opens the **Account Bubbler**. It is the same assistant as My AI Bubbler (tools, steps, confirmation cards, model menu, chat history, copy buttons), but it only knows **this one account**: every question is about it, and every tool call is limited to its notes, activities, people and opportunities. It cannot read or change other accounts, even if the model tries.

- **Time period chips** above the input: All time, Last week, Last month, Last 3 months or Custom… (calendar). The period is sent with every question, so "what happened" means that period.
- **Starter questions are about the account**, written for "this account" (no name in the input, so the screen-sharing mask never blurs your question): *What is open this week?*, *Opportunity status*, *Catch me up*, *Prepare my next meeting*, *Who is who?*, *Risks and blockers*, *Write a follow-up*, *Create an activity*.
- Next to the chips a counter shows **how many notes fall in the chosen period** (for example *10 of 37 notes*).
- While both Bubblers are open, each has a **reduce** button (arrow up) in its top bar: it folds that Bubbler to its top bar and the other one uses the freed height. Click again to expand.
- The starter questions are dark like the top bar and sit at the top. In both Bubblers, **Clear chat** (it empties the window and the model forgets the chat; the conversation stays in the history list) is now next to the language and microphone buttons at the end of the input, and the keyboard hint is gone.
- The top bar is dark indigo with white icons and is titled "<account name> Bubbler", so you can tell it from My AI Bubbler.
- When both are open, they are stacked at the right edge: the Account Bubbler on top, My AI Bubbler below it, and neither covers the other or the round button. Opening the Account Bubbler shrinks My AI Bubbler to its compact size; it returns to its size when you close the Account Bubbler.
- Its chat history is kept per account, in this browser.
- With the feature off, the Chat button opens the older note-search chat.
- Not offered in an account chat: searches across accounts, people and customer contact lists, reports, merging, and creating or deleting accounts.

*For developers / MCP:* `POST /api/agent/chat` and `/api/agent/chat/stream` take an optional `account_id` (404 when unknown). The server pins `account_id` on every tool call, hides cross-account tools and refuses notes, activities and opportunities of another account. No new MCP tool.
