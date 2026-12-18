# Prompts

Every AI feature in Bublex follows a written instruction, a **prompt**. You can read and change all of them, keep
your own variants, and choose which prompt each feature uses. Open **Settings → AI & prompts → Prompts**.

![Settings, Prompts: system prompts grouped by purpose, with search and the overwritten filter](../assets/screenshots/settings-ai-prompts.png)
*The Prompts tab: one fold per feature, closed at first, with search and the overwritten filter.*

## System prompts and your own prompts

| | System prompt | Custom prompt |
| --- | --- | --- |
| What it is | The prompt that ships with Bublex | A prompt you create |
| Editable | Yes, and clearly marked as *Overwritten* | Yes |
| Can be deleted | No, only **restored** to the default | Yes |

Prompts are grouped by feature: **Rewrite**, **Summary** (with the document summary), **Manager Report**, **Title**,
**RAG Chat** (questions), **Action-item Summary** and **Classification**. Each group is a fold that is closed at first;
its heading says how many prompts it holds, how many of them you overwrote and how many custom prompts it has. Open
groups stay open while you move between tabs and pages (until the browser tab is closed). A custom prompt belongs to
one group and is only offered to the features of that group.

## How to use it

### Change a system prompt

1. Open the group of the feature, then the card of the prompt. **Search** opens every group with a match and the
   matching prompts; **Expand all** opens everything, **Collapse all** closes it again.
2. Edit the text and click **Save**. The card now shows an amber **Overwritten** badge; the group heading and the tab
   count it.
3. **Compare with default** shows the shipped text; **Restore default** puts it back. **Reset all** restores every
   system prompt at once.

**Overwritten only** lists just the prompts you changed. Unsaved edits show an *Unsaved* marker.

### Create your own prompt

1. Open the group of the feature. In its **Custom prompts** box, click **Add prompt**.
2. Give it a **name**, optionally a **language** (*Any*, German, English), a **model hint** and a description.
   **Start from system prompt** copies the current text as a starting point.
3. Write the prompt. The form lists the **placeholders** the feature needs (for example `{context}`,
   `{account_name}`); click one to insert it. They turn green when present.
4. Click **Save**. Problems are shown right there: a missing or unknown placeholder, broken braces, or a duplicate
   name.

**+DE / +EN** copies a prompt as a variant in the other language; **Duplicate** makes an independent copy.

### Choose which prompt a feature uses

- In Settings: each group's box has **Prompt used by …**. Pick the system prompt or one of your prompts. The choice is
  saved at once and applies to the app and the API.
- Where you work: AI buttons carry a small **prompt selector** (speech-bubble icon) next to them, for example next to
  *AI Summary*, *AI Rewrite*, the title's *Generate*, the Manager report chat and the AI chat. Picking a prompt there is
  the same setting.

## Good to know

- **No choice means the system prompt** (overwritten or not).
- **Languages are picked automatically.** If your prompt has German and English variants, the run uses the one that
  matches (rewrite and title by the chosen language, summary by the note's language), then the *Any* variant.
- **Safe fallback.** If the chosen prompt is deleted, the built-in default is used.
- **Placeholders** are filled in when the feature runs, so a prompt must keep all placeholders of its group and may
  not add others. Write a literal brace as `{{` or `}}`. AI Rewrite only fills `{content}`, so braces are free there.
- **Deep check / Improve** lets your chat model critique a prompt. It only advises; you change and save yourself.
- My AI Bubbler has its own system prompt, edited in its settings.

## For API and MCP users

- REST: `GET /api/prompts/applications`, `GET`/`POST /api/prompts`, `GET /api/prompts/assignments`,
  `PUT /api/prompts/assignments/{application}` (`{"prompt_id": 12}` or `null`), `PUT`/`DELETE /api/prompts/{id}`,
  `POST /api/prompts/{id}/duplicate`.
- Feature flag **Prompt management** (`prompt_management`, on). When off, system prompts stay editable but custom
  prompts, assignments and the selectors are hidden, every feature uses its built-in default and writes answer `403`.
  Assignments are kept for when you switch it on again.
- Prompt editing is not available through MCP.
