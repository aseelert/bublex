# AI in your notes

Bublex puts AI helpers right next to your notes: a summary of a note, a cleaner rewrite, a title, a drafted follow-up activity, and answers to questions about your notes. By default all of this runs on your own computer with [Ollama](https://ollama.com), and the search index stays local too. If you want, single features can use Claude or another provider instead.

![AI prompts in Settings](../assets/screenshots/settings-ai-prompts.png)
*Every AI function has a prompt you can read and change in Settings → AI.*

## How to use it

### Summarize a note

1. Open a note and click **AI summary** (the speech bubble at the top of the note's tiles).
2. The summary appears in the language of the note, word by word while the model writes it. Before the first word arrives the bubbles show that the model is working. While it is written, the button reads **Stop**: click it to cancel. Leaving the note also stops it.
3. The enlarge button grows the summary in steps, up to a floating panel. **Esc** shrinks it.

The summary also uses:

- **Related notes.** If the note follows, blocks or references other notes, the summary explains how they relate, including reasons and due dates that result from them. Up to five related notes are read. A sensitive related note adds only its title.
- **Attachments.** Documents you set to **Vectorize** and every **transcript** are summarised and added. Images, spreadsheets and data files are not read. A line **From attachments** says what was used, partly read or skipped. See [Attachments](attachments.md#transcripts).

### Rewrite and title

In the note editor:

- **AI rewrite** tidies the text and keeps every piece of information. Choose **Auto**, **German** or **English** for the output. The preview shows the changes (removed lines red, added lines green). **Side by side** lets you edit the rewrite before you apply it. **Apply** puts it into the editor (not saved yet); **Undo rewrite** brings the old text back.
- **Generate** next to the title writes a short title from the text.

### Ask questions about your notes

1. Open the chat from the notes list of an account (the chat button), or tick *Search all accounts*.
2. Ask in your own words, for example *What did Bluefield Energy say about the smart meter rollout?*
3. The answer is written word by word as the model produces it; a small line under it tells how long the first words took. When it is finished, **Sources** appear. Closing the chat or clearing it stops the model. The answer is based on the notes that fit the question best; **Sources** under the answer list them, click one to open the note.
4. Ask in German or English (or any language). The chat finds the account, person and period you mean from the question itself, and the answer comes in the language you asked in.
5. Use **Time period** to search only notes created in a period: *All time*, *Last week*, *Last month*, *Last 3 months* or *Custom…*. The row shows how many notes that is.

What the chat does when it cannot answer well:

- **Nothing found.** If no note fits the question, it says so (in the language of the question) and does not ask the model, so it cannot make something up.
- **Wrong note numbers are removed.** If the answer points to a note as `[Note 12]` that was not among the notes it read, that marker is dropped.
- **Force a language.** Normally the answer follows the question. To always answer in German or English, set the environment variable `BUBLEX_ANSWER_LANGUAGE` to `de` or `en`, or send `answer_language` with the request.
- **Model offline.** Finding the account in your question then works by matching the names of your accounts and people; the answer itself still needs Ollama.

### Draft a follow-up activity

The **Activity** button on the AI summary drafts a follow-up activity from the note and opens it in the editor. See [Activities](activities.md#let-the-ai-draft-a-follow-up). To turn every commitment in a note into activities, use [Promises](promises.md).

### More AI on the account

The account page has an **account brief** and **Ask about the account**; the Manager report and LinkedIn drafts use the model too. See [Account page](account-page.md), [Manager report](manager-report.md) and [LinkedIn outreach](linkedin-outreach.md).

## Choose the model per feature

By default every feature writes with the local Ollama model from [Settings → AI](../settings/ai-ollama.md). To use another provider for some features:

1. Add the provider under **Settings → AI & prompts → External AI providers** (Claude, an OpenAI-compatible server, or Bob Shell). See [My AI Bubbler](agent-chat.md#choose-the-model).
2. Switch on **Settings → Admin → Features → External models for AI features** (off by default).
3. Pick the **Default for all features** once (top of **Settings → AI → Models per feature**): every feature set to *Default* then uses that provider and model. This is the quick way on a host without a strong CPU or graphics card, such as a NAS.
4. Optionally pick the model per feature, either in **Settings → AI → Models per feature**, or right where you use it: the lilac model button next to an AI function (a sparkle, the provider and model, a small arrow) opens the model menu.

The AI controls look the same everywhere, in the lilac of *Overachieved* in Goals: the **model button**, the round **Send** button with an arrow, and **Stop** with a square. A dot in the model button means the text is sent to an external provider.

A feature set to **Local Ollama** stays local even when the default is a provider; a feature set to **Default** follows it. Deleting the provider that is the default puts the default back to the local Ollama. With an outside provider the text of the notes that go into a request leaves this machine; sensitive notes are never part of it.

| Feature | What it writes |
| --- | --- |
| Notes chat | Answers to questions about notes |
| Note title, Note summary, Rewrite | Titles, summaries and rewrites |
| Activity summary, Activity from note | Summary of an activity, a drafted follow-up |
| Manager report, Week in review | The report chat, *Write my week* |
| Account brief, Ask about the account | The account brief and account questions |
| LinkedIn | Outreach drafts and contact TL;DRs |
| Playbooks | Account playbooks |
| Prompt critique | The review of a prompt |

## Use Bublex without AI

One switch turns every AI function off: **AI** in the card **AI on or off** at the top of **Settings → AI & prompts**
(the same switch is in **Settings → Admin → Features**, group *AI & prompts*).

1. Open **Settings → AI & prompts**. The card **AI on or off** is at the top of the tab **Models** (see [AI on or off](../settings/ai-ollama.md#ai-on-or-off)).
2. Switch **AI** off. The change takes effect at once.

While it is off:

- **Nothing is sent to a model.** Bublex does not contact Ollama, Claude, an OpenAI-compatible server or Bob Shell, not even to check whether Ollama runs: also **Settings → AI & prompts** does not ask Ollama for its models and says *AI switched off* instead of *Ollama disconnected*. The AI dot in the top bar is grey and reads *AI off*. No *Ollama is not reachable* warning appears, and the step *Connect the AI* of the Home checklist leads to the switch.
- **The AI Bubbler is hidden**, with its button at the edge of the page, *Open Bubbler* on Home and the *Chat* button of the notes list. Home says *AI is switched off* with a link to the switch.
- **The other AI controls stay in their place, greyed out:** AI summary, AI rewrite, the title button, *Activity from this note*, the model pills, the Send buttons of AI chat fields, the AI summary tile, the chat of the Manager report, *Ask*, *Suggest next actions*, the brief and the playbooks on the account page, *Write my week*, the AI parts of Goals and *Write with AI* for LinkedIn. They show no hover effect, and the tooltip reads *AI is switched off — click to turn it on*.
- **A click on a greyed control does not run it.** It opens **Settings → AI & prompts** at the card **AI on or off** and highlights it, so you can switch AI on again. Enter and Space on a greyed control, and Enter in an AI chat field, do the same.
- **Search finds words only.** The Search page says so. Nothing is ranked by meaning, and the vector store is not opened (see [Search without meaning](search.md#search-without-meaning)).
- **New and changed notes wait for the search index.** They are marked *Pending*; nothing is lost.
- **Everything else works as before:** notes, activities, word search, *Find promises* (checkboxes and next steps), the week in review without its paragraph, export and backup.

Switch it on again and Bublex indexes the notes that were written or changed meanwhile, in the background.

## Good to know

- **Your text leaves the computer** for the features you route to an external provider. Switch the feature flag off to go back to Ollama everywhere; your choices are kept.
- **No silent fallback.** If the chosen provider fails (wrong key, server down), you see a readable error. Nothing is sent to another provider.
- **Provider down.** If the provider's server is not available for a moment (for example error 502, 503 or 525), Bublex tries up to two more times within about three seconds. If that does not help, the message names the server and the error number. Try again in a few minutes, or pick another model with the lilac model button. Models that use the same server fail together.
- **The search index stays local by default.** Embeddings are made by Ollama unless you choose an OpenAI-compatible server in [Settings → AI → Search index model](../settings/ai-ollama.md#search-index-model); that server then receives the text of the indexed notes (never sensitive notes). The attachment digests inside a summary are always made by Ollama.
- **Every prompt is editable.** See [Prompts](../settings/prompts.md). The connection and models (tab **Models**), the models per feature (tab **Per feature**) and the search index (tab **Search index**) are in [Settings → AI](../settings/ai-ollama.md#where-things-are).
- Sensitive notes only give their title to related summaries, and their sources show a lock.
- **Streaming and Stop.** The chat and the note summary show the text while it is written, with the local Ollama, with Claude and with an OpenAI-compatible server. **Stop** (or leaving the note) closes the connection, so the provider stops writing and you keep no half answer. Only Bob Shell answers in one piece, so its text appears at once. If the model cannot be reached, the error shows in place of the answer.

## For API and MCP users

- AI endpoints live under `/api/ai/…`. When the chosen provider fails they answer `502`; `llm_model_used` names the model that wrote the text.
- Streaming: `POST /api/ai/chat/stream` and `POST /api/ai/summarize-note/stream` take the same body as `POST /api/ai/chat` and `POST /api/ai/summarize-note` and answer with server-sent events: `token` (`{"t": "..."}`), then `done` (the same JSON the plain endpoint returns) or `error` (`{"detail", "status"}`). Closing the connection stops the model. The plain endpoints stay as they were.
- `GET/PUT /api/ai-settings/feature-models` reads and sets the model per feature.
- Feature flag `ai_external_features` (*External models for AI features*), default off. Provider choices are stored in a private file on this computer, not in the database.
- Provider routing has no MCP tool on purpose.
- Feature flag `ai` (*AI*), default on: while it is off every AI endpoint answers `503` with `{"error": "ai_off", "detail": "AI is switched off ..."}` (streamed answers send the same as an `error` event), `GET /api/search` answers by words only with the headers `X-Search-Mode: words` and `X-Search-Reason: ai_off`, `GET /api/index/activity` reports `ai.reason: "ai_off"`, and `GET /api/agent/status` has `enabled: false` and `ai_enabled: false`. MCP: the tools that only call a model (`bublex_ask_account`, `bublex_run_playbook`, `bublex_summarize_meeting`, `bublex_generate_linkedin_outreach`, the goal checks and drafts, `bublex_start_goal_review`, `bublex_reindex_notes`) are not listed; `bublex_search_notes` returns `words_only: "ai_off"`; any other tool that would need the model returns an error with `structuredContent.error == "ai_off"`.
- `POST /api/ai/chat` accepts `answer_language` (`de` / `en`, optional); `debug_info.dropped_citations` lists removed note numbers.

### Measuring retrieval (developers)

`backend/scripts/eval_retrieval.py` runs 46 golden questions (German and English, `backend/scripts/eval_retrieval_golden.json`) against the Example data and prints recall@5 and MRR per language, plus the misses. Run it after changing chunking, embeddings, thresholds or routing, on the demo instance only (it needs Ollama and the embedded Example notes):

```
scripts/demo/run_demo.sh fresh
cd backend
DATABASE_URL=sqlite:///$TMPDIR/bublex-demo/notes.db MILVUS_DATA_PATH=$TMPDIR/bublex-demo/milvus \
  HOME=$TMPDIR/bublex-demo/home ./venv/bin/python -m scripts.eval_retrieval [--no-llm] [--json result.json]
```

It is not part of the normal test run; `test_ai_routing.py` only checks the harness itself with a fake embedder.
