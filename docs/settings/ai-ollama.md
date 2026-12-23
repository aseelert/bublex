# AI and models

Bublex uses a language model for summaries, rewrites, titles, answers, reports and drafts, and an embedding model for
search by meaning. By default both run in **Ollama on your own computer**, so nothing leaves it. This page explains
**Settings → AI & prompts**: the Ollama connection, the models, optional external providers, which model each feature
uses, and the search index.

![Settings, AI and prompts: Ollama connection, chat and embedding model, downloads](../assets/screenshots/settings-ai-connection.png)
*Settings → AI & prompts: connection to the local Ollama and the models Bublex uses.*

A status pill in the header shows the connection: green *Ollama connected*, red *Ollama disconnected*, or yellow
*AI switched off* (then Bublex does not ask Ollama at all).

## Where things are

The page has five tabs. The tab you look at is kept in the address (`?tab=`), so a reload or a copied link opens the
same tab, and **Find a setting** opens the tab of the card it finds.

| Tab | What is on it |
| --- | --- |
| **Models** (opens first) | [AI on or off](#ai-on-or-off), the [Ollama address](#connect-to-ollama), the [chat and embedding model](#choose-the-models), **Installed models** and [Download models](#download-models). The count is the number of installed models. |
| **Per feature** | [Models per feature](#models-per-feature): which provider and model each AI feature uses. |
| **Providers** | [External AI providers](#external-ai-providers-optional): Claude, OpenAI-compatible servers, Bob Shell. |
| **Search index** | The [Search index model](#search-index-model) and the [Search index](#search-index) health. |
| **Prompts** | Every prompt, grouped by feature, see [Prompts](prompts.md). The count turns into *N overwritten* when you changed system prompts. |

Links to a tab: `/settings?section=ai&tab=features` (also `providers`, `index`, `prompts`; without `tab` the Models
tab opens). The link *All AI models* under a model pill opens **Per feature**.

## AI on or off

The first card of the tab **Models** switches the AI itself. It holds the three AI switches of
**Settings → Admin → Features**: the same switches, so a change here shows there and the other way round.

![The card "AI on or off": AI, search by meaning and external models](../assets/screenshots/settings-ai-switches.png)
*Settings → AI & prompts → AI on or off.*

| Switch | What it does |
| --- | --- |
| **AI** | One switch for every AI function. Off: nothing is sent to Ollama or to an outside model. |
| **Search by meaning (vector store)** | Keeps the search index by meaning. Off: search finds words only. |
| **External models for AI features** | Lets features run on Claude, an OpenAI-compatible server or Bob Shell instead of Ollama (see [Models per feature](#models-per-feature)). |

1. Open **Settings → AI & prompts**. The card **AI on or off** is at the top of the tab **Models**.
2. Click a switch. The change takes effect at once, in every open page.
3. **All feature switches** opens Settings → Admin → Features with every other switch.

Good to know:

- **Search by meaning** and **External models** need AI. While **AI** is off they are greyed out with the line
  *No effect while AI is off*, and they keep their setting for when AI is on again.
- While AI is off, the AI buttons in the app are greyed out. A click on one opens this card and highlights it, so you can
  switch AI on again. See [Use Bublex without AI](../features/ai-services.md#use-bublex-without-ai).
- A link straight to the card: `/settings?section=ai&anchor=ai-switches` (it opens the tab **Models**). **Find a
  setting** finds it as *AI on or off*.
- **While AI is off, this page does not contact Ollama either**, not even to check whether it runs. The header pill
  reads *AI switched off*, the card **Models** says so instead of *Not reachable*, the chat and embedding model show the
  saved names and cannot be changed, and **Test**, **Pull**, **Download** and the bins wait until AI is on again.

## Connect to Ollama

1. Install and start [Ollama](https://ollama.com). It listens on `http://localhost:11434`.
2. On the tab **Models**, card **Models**, check the **Ollama address** (default `http://localhost:11434`) and click
   **Test**. The line below says whether it worked and how many models are installed; the card **Installed models**
   next to it lists them with a bin to remove one.
3. To use Ollama on another machine, enter its address, for example `http://192.168.1.50:11434`, and click **Test**.

If the test fails, Ollama is not running or the address is wrong. Start Ollama, check that `…/api/tags` answers, and
test again.

### When Ollama is not running

- A small round **AI** button with a coloured dot sits next to the data-storage button at the top
  right of the page. **Green** means Ollama answers, **red** means it does
  not, **grey** means Bublex has not checked yet. Hover over it or tab to it to read the status; a click opens this page.
  Bublex checks every few seconds while it is busy and every 30 seconds otherwise, and not at all while the tab is hidden.
- AI buttons (for example **AI Summarize**) look muted while Ollama is offline. A click still tries, and the card shows
  an inline message such as *Ollama is not reachable, so summarizing this note is not possible right now*, with **Retry**
  and **Open AI settings**. No pop-up window appears and no technical error text is shown.
- Asking the chat a question while the embedding model is unavailable falls back to a **keyword search** of your notes
  and says so at the top of the answer. If the chat model itself is down, you get the same inline message.

## Choose the models

| Model | Used for |
| --- | --- |
| **Chat model** | Everything that writes text: rewrite, summaries, titles, manager report, questions, prompt checks. Default `llama3.2`. |
| **Embedding model** | Turning notes into vectors for search by meaning. Use `mxbai-embed-large` (or another embedding model). |

Both lists show only the models installed in the connected Ollama.

!!! tip "Good choices"
    For mixed German and English notes on a Mac with 32 GB or more, `gemma4:26b` is the best fit: natural German,
    long notes and tool calling, and fast because only a small part of it works per word. With 16 GB take
    `gemma4:12b` or `qwen3.5:9b`; with 8 GB `qwen3.5:4b`. The default `llama3.2` is small and quick but lighter.
    The full list with sizes is under [Download models](#download-models).

## Download models

The card **Download models** is at the bottom of the tab **Models**.

- **Custom pull:** type any Ollama model name (for example `gemma4:26b`) and click **Pull**.
- **Recommended list:** grouped by the Mac memory a model needs, each with its download size, context window,
  a one-line description, five star ratings (German, English, summaries, long notes, speed) and a **Download**
  button. A **Tools** chip marks models that can call tools, which [My AI Bubbler](../features/ai-services.md)
  needs; every recommended chat model can. Installed models get a green *Installed* badge and a bin to remove them.
  Only the exact tag counts as installed (`gemma4:e4b` installed does not mark `gemma4:26b`); `gemma4` and
  `gemma4:latest` are the same download as `gemma4:e4b`.

The list was checked against the [Ollama library](https://ollama.com/library) on 18.12.2026. The stars are an
estimate from the makers' statements and the model size, not a measurement on your notes.

| Model | Download | Context | Mac memory | Why |
| --- | --- | --- | --- | --- |
| `gemma4:26b` 🥇 | 16 to 19 GB | 256K | 32 GB+ | Best fit: natural German and English, long notes, tools; fast (4B active parameters) |
| `qwen3.8:27b` 🥈 | 18 to 19 GB | 256K | 32 GB+ | Newest (December 2026), strongest at multi-step work with tools; slower, thinks first |
| `gemma4:31b` 🥉 | 19 to 20 GB | 256K | 32 GB+ | Gemma 4 at full size, top quality, slower than the 26B |
| `muse-glimmer:30b` | 18 GB | 128K | 32 GB+ | Meta's model for local agents, 100+ languages |
| `gpt-oss:20b` | 14 GB | 128K | 24 GB+ | Very fast, strongest in English, plainer German |
| `mistral-small3.2:24b` | 15 GB | 128K | 24 GB+ | European model with natural German, from 2025 |
| `gemma4:12b` | 7.7 to 8.0 GB | 256K | 16 GB+ | Best choice for a 16 GB Mac |
| `qwen3.5:9b` | 6.6 to 7.6 GB | 256K | 16 GB+ | Small and quick, 201 languages |
| `gemma4:e4b` | 6.6 to 9.5 GB | 128K | 16 GB+ | Light; the same download as `gemma4` |
| `qwen3.5:4b` | 3.3 to 4.0 GB | 256K | 8 GB+ | Short texts and simple lookups |
| `mxbai-embed-large` | 670 MB | 512 | any | Embedding model (**required** for search, the default) |
| `bge-m3` | 1.2 GB | 8K | any | Optional embedding model, better for German notes |

Sizes are ranges where Ollama ships more than one build of the tag. Larger models such as `qwen4:35b-a3b` (37 GB)
need a Mac with 48 GB or more and are not in the list; pull them by name if you have one.

!!! warning "Changing the embedding model"
    The search index stores 1024 numbers per note. `mxbai-embed-large` and `bge-m3` both give 1024, so either works,
    but switching re-indexes every note: until that is done, search and the chat use keywords only (see
    [Search index](#search-index)). Embedding models with another size (for example `embeddinggemma-2`, 768) do not
    fit the local index.

Big downloads over a slow line may time out; start the pull again and Ollama continues where it stopped.

## External AI providers (optional)

Besides the local Ollama, My AI Bubbler and the AI features can use (tab **Providers**):

- **Claude** through the Anthropic API (default `https://api.anthropic.com`) with your API key.
- **OpenAI-compatible** servers (default `https://api.openai.com/v1`, or any server that speaks the same protocol)
  with your API key.
- **Bob Shell**, an optional command-line agent, with its own checks, MCP install and key import.

Add one with a preset, enter the key, click **Discover models** and pick one; **Test**, **Edit** and the bin work on
each saved provider. The address must be `https` (plain `http` only for `localhost`). Keys are stored on this
computer in a file only you can read, never in the database or backups, and never shown again. This is the same panel
as in [My AI Bubbler](../features/agent-chat.md)'s settings.

!!! warning "Your text leaves the computer"
    A feature that runs on an external provider sends the text it works on to that provider. The local Ollama keeps
    everything on your computer.

## Models per feature

Every AI feature that writes text can use its own provider (local Ollama, Claude, an OpenAI-compatible service such
as ChatGPT, or Bob Shell) and model:

| Feature | What it does |
|---|---|
| Notes chat, Notes chat: understanding the question | Answers questions about your notes; finds which account, person and period a question is about |
| Note title, Note summary, Attachment summary, Rewrite | Writing in the note editor; attachments and transcripts for AI Summary |
| Activity summary, Activity from note | Activities |
| Manager report, Week in review | Reports |
| Account brief, Ask about the account, Playbooks | The account page |
| LinkedIn, Meeting minutes, Prompt critique | Outreach drafts, recorded meetings, the prompt editor |
| Goals | Checks notes and activities against your goals and writes the achievement title and summary |

Set them on the tab **Per feature** (card **Models per feature**), or click the model label next to an AI button where you use it. An external
provider needs the feature switch **External models for AI features** (off by default); the text of that feature is
then sent to the provider. Not in this list, on purpose: the **search index** (embeddings) has its own choice (see
[Search index model](#search-index-model) below), voice notes are transcribed on this computer, and the **AI Bubbler**
chooses its own provider in its panel. See
[AI features in notes](../features/ai-services.md#choose-the-model-per-feature).

## Search index model

The search index turns notes into vectors so search and the AI chat can find notes by meaning. By default the local
Ollama makes these vectors with the embedding model chosen above, and nothing leaves your computer. If you have no
Ollama, or a better embedding model on another server, you can use an **OpenAI-compatible embeddings server** instead
(OpenAI, a company gateway, LM Studio or a similar server that offers `/v1/embeddings`).

!!! warning "This sends the text of your notes to that server"
    With an outside server, Bublex sends it the text of **every note that is indexed**, every search that looks for
    meaning, the duplicate check before a new note, and the passages of your document folders and wiki. **Sensitive
    notes are never sent**: they are never indexed at all. Notes of personal accounts are indexed like other notes, so
    they are sent too; mark a note sensitive to keep it out. Only choose a server you trust with that text. A server
    that does not answer within 5 seconds is skipped, and the search falls back to words. The local Ollama stays the default; this is your
    choice and needs a ticked confirmation.

1. Open **Settings → AI & prompts**, tab **Search index**, card **Search index model**.
2. Choose **OpenAI-compatible server**.
3. Enter the **Address** (for example `https://api.openai.com/v1`; `http://` only for a server on this computer), the
   **Model** (for example `text-embedding-3-small`) and your **API key**.
4. Optional: **Vector size**. Leave it empty to use the model's own size. Models such as `text-embedding-3-small` can
   make shorter vectors on request (for example 1024).
5. Tick **I understand: this server receives the text of my notes** and click **Test and save**. Bublex sends one short
   test text, reads the vector size and saves the settings only when the test works.
6. The card now says how many notes were indexed with the old model. Click **Re-index all notes**. Until they are done,
   search and the AI chat find words only; Bublex never compares vectors of two different models.

To go back, choose **Local Ollama (default)** and click **Use the local Ollama**, then re-index again. **Delete the stored
key** removes the key.

Good to know:

- **The key is kept safe.** It goes to the system credential store (macOS Keychain, Windows Credential Manager, Linux
  Secret Service) or, where there is none, to a private file next to the AI settings. It is never shown again, never in
  the database and never in a backup. It is only sent to the server it was entered for: if you change the address to
  another server, enter that server's key; without one the old key is deleted, never sent to the new server. Address, model and vector size are stored in the private AI settings file
  (`~/.bublex/agent_providers.json`).
- **API keys of the AI providers** (Claude, OpenAI-compatible, Bob Shell) are kept the same way: in the system credential
  store, not in `agent_providers.json`. Keys saved by an older version are moved there at the first start; deleting a
  provider deletes its key.
- **Other vector sizes get their own index.** The default size (1024) keeps the existing index. A model with another size
  writes into an index of its own, so switching never deletes the old vectors; switching back and re-indexing brings
  you to where you were.
- **Documents and wiki pages** are indexed again with the new model at the next sync of My sources.
- **Relevance cut-offs stay per model.** `SEARCH_SCORES_BY_MODEL` takes the model name, for example
  `{"text-embedding-3-small": {"min": 0.3}}`.
- **With AI switched off** (Settings → Admin → Features → AI) nothing is sent to the server and it cannot be tested.

## Search index

Notes are added to the search index **in the background** after you save, so saving is instant and never fails because
the AI is down. The **Search index** card (tab **Search index**) shows how many notes are indexed, waiting, failed or never indexed, which
embedding model the stored vectors came from, and a warning when that differs from the model selected above.

- Failed notes are retried automatically and again at every start.
- **Reindex failed** retries only failed notes, **Index missing** also covers notes never indexed, **Reindex all**
  rebuilds everything. Run **Reindex all** after you change the embedding model.
- **While the embedding model has changed and the reindex is not finished**, search and the AI chat use words only
  (keyword search) instead of comparing old vectors with the new model. A banner on the Search page and the card say so;
  it disappears when the last note is re-indexed.
- **Reindex advised after upgrading to this version.** Notes are now split by section (headings and tables stay
  together) and carry a shorter, language neutral header, and the search index stores two more fields (archived,
  personal) so filters apply inside the vector search. Old vectors keep working; run **Reindex all** once to get the
  better chunks and the filters (it also recreates the vector collection with the new fields).
- In a note's details, *Vectorized* reads **Indexing…** while it waits and **Indexing failed** after a failed attempt.

## Knowing what the AI is doing

- **Activity indicator.** While the AI works or notes wait for indexing, the dock shows a round button with
  rising bubbles and two short lines that say what runs: the feature and its provider (*Goals · Claude*,
  *Note summary · Ollama*, *Bubbler · ChatGPT*), *Search index · 12 notes* when only embeddings run, or
  *2 AI tasks*. Violet bubbles: the AI writes; blue bubbles: the search index is built. Point at it for a card with
  each task, its provider and model (for example *Ollama · mxbai-embed-large* for the index), how long it runs and
  since when; click it to come here. It disappears when everything is idle.
- **Warnings.** About once a minute Bublex checks Ollama and the index. When something needs you, a small chip appears
  in the bottom-right corner: *Ollama is not reachable*, *N notes could not be indexed*, *Search indexing is stopped*
  or *Embedding model changed*. Click it for details; **x** hides it until the problem changes.
- **Connection lost.** If the browser is offline or Bublex does not answer, a pill says so and keeps retrying;
  **Retry now** checks at once.

## Good to know

- AI settings are stored in the database, so they survive restarts without environment variables.
- Embeddings stay on the local Ollama unless you choose an outside server in [Search index model](#search-index-model).
  The file digests inside a summary always stay on the local Ollama.
- A model that "thinks" (reasoning models) is asked to answer without hidden thinking, so answers are not empty.

## For API and MCP users

- The card **AI on or off** uses the feature flag API, like Admin → Features: `GET /api/admin/features` and
  `PUT /api/admin/features/{key}` with `{"enabled": true|false}` for `ai`, `vector_store` and `ai_external_features`.
  Feature switches cannot be changed through MCP (see [Admin](admin.md)).
- REST: `/api/ai-settings`, `GET` / `PUT /api/ai-settings/feature-models`, `/api/agent/providers`.
- REST: `GET /api/ai-settings/ollama-status` answers `{connected, available_models, error, reason}`. While AI is
  switched off it does not contact Ollama and answers `connected: false`, `reason: "ai_off"` and the switched-off
  message in `error`.
- REST: `GET` / `PUT /api/ai-settings/embeddings` reads and sets the search index model. `PUT` takes `provider`
  (`ollama` or `openai`), `base_url`, `model`, `api_key`, `dimensions`, `clear_key` and `confirm_outside` (must be
  `true` for `openai`); it tests the server first (`502` with the reason when that fails, `400` for a bad address or a
  missing confirmation). The answer has `provider`, `outside`, `dimensions`, `has_key` (never the key), `model_id`,
  `collection`, `stale_notes` and `reindex_needed`. `GET /api/index/health` adds `embedding_provider`,
  `embedding_outside` and `embedding_dimensions`. No MCP tool sets it (a key is involved); `bublex_get_index_health`
  shows which model makes the vectors.
- REST: `GET /api/index/activity` lists every model request in flight in `ollama.active` (also Claude,
  OpenAI-compatible and Bob) with `kind`, `feature`, `feature_label`, `provider`, `model`, `started_at`, `seconds`
  and `title` (for example "Goals · Claude"); `index.embedding_model` is the model of the last indexing request.
  Every entry also has `id`, `stoppable`, `stopping`, `job` and `stop_id`; `tasks` lists what can be stopped right now
  (`{id, title, kind}`: `call:<n>` for one model request, `job:goal_review`, `job:goal_check`, `job:reindex`,
  `job:index_queue`).
- REST: `POST /api/index/activity/stop` stops AI work: `{"id": "call:12"}` one task, `{"request_id": "..."}` the model
  calls of the request that was sent with the header `X-AI-Request-Id`, no body everything. The answer lists what was
  stopped (`stopped`). The request that waited for the model answers `499` with
  `{"error": "ai_stopped", "detail": "Stopped by you. Nothing was saved."}` (a streamed answer ends with the same as an
  `error` event), and nothing it had prepared is saved. A request whose connection is closed by the client stops its
  model call in the same way.
- REST: `GET /api/index/activity` also carries `ai: {reachable, reason, message, checked_at, missing_model}` (`missing_model` names the default chat model while Ollama does not have it); AI endpoints answer `503` with `{"error": "ai_unavailable", "detail": "Ollama is not reachable"}` when Ollama cannot be reached.
- MCP: `bublex_get_ai_activity` (the same fields: which feature runs on which provider and model, whether Ollama is reachable, and `tasks`), `bublex_stop_ai_task` (`id` from `tasks`, or `all: true`), `bublex_get_index_health`, `bublex_reindex_notes`. Provider settings and routing are
  not available through MCP.
- Environment defaults: `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_EMBEDDING_MODEL`, `OLLAMA_TIMEOUT`, `OLLAMA_NUM_CTX`.
