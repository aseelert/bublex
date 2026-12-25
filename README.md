# Bublex

**Where notes become answers.** Local-first notes for people who look after customer accounts.

Write down what happened in a meeting, tie the note to the account, the people and the open deals,
and keep track of what still has to be done. A language model that runs on your own computer
(through [Ollama](https://ollama.com)) summarises notes, drafts activities and answers questions
about what you wrote. Nothing is sent to an outside service unless you choose to.

![Bublex Home: today at a glance, quick capture and the account bubbles](docs/assets/screenshots/home.png)

*All screenshots use made-up companies and people.*

**Documentation:** <https://aseelert.github.io/bublex/> (the same pages are in [`docs/`](docs/)). Not sure it fits you? Read [Who Bublex is for](docs/positioning.md).

---

## Highlights

- **Notes that stay connected**: types, tags, people, customer contacts, files, links and a lineage of related notes.
- **One page per account**: team, contacts, activities, opportunities, files and a one-page brief before a meeting.
- **Activities and promises**: list and board, and the commitments in a note turned into activities with one click.
- **Today and the bell**: overdue work, quiet accounts and unchecked opportunities, with dismiss and snooze.
- **Pipeline review**: every opportunity on one board, and a weekly walk through the stale ones.
- **AI that stays local**: summaries, rewrites, titles, an assistant on every page, all on Ollama by default.
- **Integrations**: an MCP server for Claude and other AI clients, e-mail and calendar import, voice notes, LinkedIn drafts.

![Notes workspace: accounts, notes, the open note and its context](docs/assets/screenshots/home-notes.png)

## What it is for

| You want to… | Where in Bublex | Docs |
|---|---|---|
| See what needs you today and capture something quickly | **Home**: a dashboard you arrange yourself (16 card types, each as list, tiles, donut, gauge, funnel or chart), quick capture (note, voice, e-mail, invitation, Teams transcript), accounts as a bubble cloud with a hover summary | [Home and workspace](docs/features/workspace-layouts.md), also [on a phone](docs/features/workspace-layouts.md#on-a-phone) |
| Write down a meeting and find it again | **Notes**: pick an account, write a note with type, tags, people and files | [Writing notes](docs/features/notes-editor.md) |
| Keep follow-up notes together | **Related notes**: stacks, a lineage graph with deadlines, merge several notes into one | [Related notes](docs/features/note-lineage.md) |
| See everything about one account | **Account page**: team, contacts, activities, opportunities, links, files, brief | [Account page](docs/features/account-page.md) |
| Know what is open and who owns it | **Activities**: list or board, filters by owner and account, recurring items | [Activities](docs/features/activities.md) |
| Turn "we will send…" into tasks | **Promises**: find the commitments in a note, ours and the customer's | [Promises](docs/features/promises.md) |
| Work off what is late | **Today** and the **bell**: overdue, due soon, quiet accounts, stale opportunities | [Today and the bell](docs/features/today-and-notifications.md) |
| Tidy up loose ends | **Clean-up**: incomplete contacts, notes without people, links without a stage | [Clean-up](docs/features/cleanup.md) |
| Keep the pipeline current | **Opportunities** and the weekly **pipeline review** | [Opportunities](docs/features/opportunities.md) |
| Find something you wrote | **Search**: by keyword or by meaning, filtered by account and tag | [Search](docs/features/search.md) |
| Ask the assistant to look something up or prepare a note | **My AI Bubbler**: confirm every change before it is saved | [My AI Bubbler](docs/features/agent-chat.md) |
| Prepare a status for your manager | **Manager report** and **Week in review** | [Manager report](docs/features/manager-report.md) |
| Keep your yearly goals documented | **Goals**: notes and completed activities are matched to your yearly goals; you review each match, then export the year | [Goals](docs/features/goals.md) |
| See trends and which account needs care | **Statistics**, **Products heatmap**, **Account health** | [Account health](docs/features/account-health.md) |
| Keep something private on screen | **Sensitive notes**, personal accounts, mask account names | [Privacy on screen](docs/features/sensitive-notes.md) |
| Share with a colleague | Groups, accounts, people and customer contacts as **one file**, single or all, matched with what the colleague already has; optionally everything 1:1 | [Share with a colleague](docs/features/share.md) |
| Hand over an account | **Export and import** one account as a file, optionally encrypted | [Account export and import](docs/features/account-export-import.md) |
| Tidy and move data | **Merge** duplicates, import a folder of **Markdown notes**, **map CSV columns** on import, **export** notes and accounts | [Merge, CSV import and data export](docs/features/merge-import-export.md) |
| Use Bublex from Claude or another AI client | **MCP service** at `http://localhost:8000/mcp` | [MCP service](docs/features/mcp-service.md) |
| Keep an e-mail or invitation with the account | **E-mail capture** and **Calendar (ICS)** | [E-mail capture](docs/features/email-capture.md) · [Calendar](docs/features/calendar.md) |
| Dictate a note | **Voice notes**, transcribed on your computer | [Voice notes](docs/features/voice-notes.md) |
| Call the API from scripts, or get called when something changes | **REST API** and **Webhooks** | [REST API](docs/features/rest-api.md), [Webhooks](docs/features/webhooks.md) |
| Draft LinkedIn messages for account contacts | **LinkedIn outreach** | [LinkedIn outreach](docs/features/linkedin-outreach.md) |
| Prepare slides for a customer review | **Review deck**: a PowerPoint file made from the account, after you checked every line | [Review deck](docs/features/review-deck.md) |
| Bring in customer contacts | **Contacts import**: from a vCard file, or from the Contacts app of your Mac, with a preview | [Contacts import](docs/features/contacts-import.md) |
| Save a note or an activity by voice | **Shortcuts and Siri**: actions of the Mac app, also for your own Apple shortcuts | [Shortcuts and Siri](docs/features/shortcuts.md) |
| Tick off activities in the task app you already use | **Tasks**: open activities in Todoist, Microsoft To Do or Apple Reminders, done counts in both | [Tasks](docs/features/task-sync.md) |
| Keep what a customer wrote in Slack or Teams | **Chats**: paste a chat or a message link, check the preview, save it as a note | [Chats](docs/features/chat-capture.md) |
| Search company pages with the same words | **Company search**: Confluence and SharePoint from the Search page, on a click | [Company search](docs/features/company-search.md) |
| Ask questions about a customer in NotebookLM | **NotebookLM**: send a note or the notes of an account, or save them as a Markdown file | [NotebookLM](docs/features/notebooklm.md) |
| Bring in your own wiki (an Obsidian vault, MkDocs docs or plain markdown), documents and news feeds | **My sources** (optional, read-only) | [My sources](docs/features/personal-sources.md) · [The wiki folder](docs/features/wiki-folder.md) |

## Install on a Mac

Homebrew, from source, a container (Docker, Podman, NAS), Windows and the Mac app are compared, with pros and cons, in [Which way to install](docs/getting-started/choose-install.md).

**Recommended: Homebrew.** Two commands install Bublex, its Python environment and the web interface. Then check the setup and start:

```bash
brew tap aseelert/bublex https://github.com/aseelert/bublex.git
brew trust --formula aseelert/bublex/bublex   # Homebrew 6+ asks you to trust a tap that is not official
brew install bublex                            # also installs Ollama; add --without-ollama if you run the Ollama app
ollama pull llama3.2 && ollama pull mxbai-embed-large   # the two AI models, a few GB, one time
bublex doctor                                  # first-start check: ports, Ollama, models
bublex start
```

Open <http://localhost:5173> (or run `bublex open`). Update with `bublex upgrade` (backup first). Your data lives outside Homebrew, so upgrade and uninstall never remove it. See [Install with Homebrew](docs/getting-started/install-homebrew.md).

**Alternative: from source with git** (for developers and for the Mac app build). You need Python 3.11, Node.js 18 or newer, Git and Ollama. Details, Windows and the Mac app are in the
[install guides](docs/getting-started/install-macos.md).

```bash
# 1. Tools (with Homebrew)
brew install python@3.11 node git
brew install ollama            # then start the Ollama app once

# 2. Get the code into a folder you keep
mkdir -p ~/GitHub && cd ~/GitHub
git clone https://github.com/aseelert/bublex.git
cd bublex

# 3. Python environment and frontend packages
./scripts/bublex.sh setup

# 4. The two AI models (one-time download, a few GB)
ollama pull llama3.2
ollama pull mxbai-embed-large

# 5. Check and start
./scripts/bublex.sh doctor
./scripts/bublex.sh start
```

Open <http://localhost:5173>. Other commands: `./scripts/bublex.sh status | stop | restart | logs backend -f`.

- **First start:** Bublex asks where to keep your data and your backups, then offers a fictional example database, or you start empty. See [Example data](docs/getting-started/starter-databases.md).
- **Move later:** put the data, the backups or the whole program in another folder. See [Move Bublex to another folder](docs/settings/move.md).
- **Mac app (Apple Silicon):** `./macos-menu-app/quick-build.sh --prebuilt` installs the ready-made app (no Xcode; `--install` builds it yourself) that shows Bublex in its own window and starts and stops it from the menu bar. See [Install on macOS](docs/getting-started/install-macos.md#the-bublex-mac-app) and [the app with a Homebrew install](docs/getting-started/install-homebrew.md#the-mac-app).
- **Windows:** see the [Windows guide](docs/getting-started/install-windows.md).
- **Container (Docker, OrbStack, Podman, NAS):** the ready-made image is on Docker Hub, [`aseelert/bublex`](https://hub.docker.com/r/aseelert/bublex) (`amd64`, `arm64`). Get [`compose.yaml`](compose.yaml) and start it, then open <http://localhost:8000>:

  ```bash
  curl -fsSLO https://raw.githubusercontent.com/aseelert/bublex/main/compose.yaml && docker compose up -d
  ```

  Your data stays in two folders outside the container. Every setting is listed in [Docker variables](https://aseelert.github.io/bublex/getting-started/docker-variables/); building the image yourself is in [Run in a container](https://aseelert.github.io/bublex/getting-started/install-docker/#build-the-image-yourself).
- **Update:** `bublex upgrade` (Homebrew) or `./scripts/bublex.sh update` (git) backs up first. See [Update Bublex](docs/getting-started/update.md).

## Your data

Notes and settings are in a SQLite file (`database/structured/notes.db`), the search index in
`database/unstructured/milvus_data/`. Both stay on your computer and are not part of the repository.
Daily backups (optionally encrypted) and restore are under **Settings → Backup**. Before a new version
changes the database, Bublex keeps a copy in `migration-backups/`. See
[Backup and attachment storage](docs/settings/backup.md).

## Technology

| Part | Technology |
|---|---|
| Backend | FastAPI (Python 3.11), SQLAlchemy, port 8000 |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, port 5173 |
| Data | SQLite, Milvus Lite for vectors |
| AI | Ollama on `localhost:11434` by default; optional Claude, OpenAI-compatible services or Bob Shell per feature |

```
backend/          API, services, models, migrations
frontend/         web app
docs/             documentation site (MkDocs)
scripts/          bublex.sh (setup/start/stop/update), demo/ (example data and screenshots)
macos-menu-app/   Mac app
```

## Sponsorship

Bublex is a project I love, and I build it in my spare time. Sponsorship is not there to make me rich: the
project costs money. It is written with the help of AI, and the tokens for that are not free.

Bublex is free with every feature. Without a sponsorship a database holds up to **150 notes** (archived notes
count); reading, editing, search and export always work. A sponsor token lifts the limit:

| Plan | Price | Token |
|---|---|---|
| Monthly | 3 USD a month | renewed while the sponsorship runs |
| Yearly | 29 USD, one payment | valid 12 months |
| Lifetime | 99 USD, one payment | no end date |

Sponsor on [GitHub Sponsors](https://github.com/sponsors/aseelert), get your token on
[sponsor.bublex.workers.dev](https://sponsor.bublex.workers.dev) and paste it under **Settings → Sponsorship**. The token is checked on your computer. A database that already had more than 150
notes when the limit arrived keeps its count as its limit. Details: [Sponsorship](docs/settings/sponsorship.md).

## Licence

From the version that introduces sponsorship on, Bublex is published under the
[Elastic License 2.0](LICENSE): you may use, copy, change and share it, but you may not offer it to others as
a hosted service, and you may not remove or get around the sponsor token check. Releases up to and including
v2.3.0 were published under the Apache License 2.0 and stay available under it.

## Contributing

Bug reports and ideas are welcome as GitHub issues (*Bug report* or *Feature request*). Changes go
through a pull request against `main`. Step by step: [Contributing](docs/contributing.md).

More: [How Bublex works](docs/architecture.md) · [Changelog](docs/changelog.md) · [Troubleshooting](docs/troubleshooting.md)

Made by Alexander Seelert.
