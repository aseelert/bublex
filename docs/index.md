# Bublex

**Where notes become answers.**

Bublex is a notes app for people who look after customer accounts. Write down what happened in a meeting, tie it to the account, the people and the open deals, keep track of what still has to be done, and let an AI model that runs **on your own computer** summarise, draft and answer questions about everything you wrote.

[Install Bublex](getting-started/install-macos.md){ .md-button .md-button--primary }
[Which way to install?](getting-started/choose-install.md){ .md-button }
[Take the 10-minute tour](getting-started/quickstart.md){ .md-button }
[Is Bublex for me?](positioning.md){ .md-button }

![Bublex Home: today at a glance, quick capture and your accounts as bubbles](assets/screenshots/home.png)
*Home with the fictional example data: what needs you today, quick capture, your accounts as bubbles and the open pipeline.*

---

## Key features

<div class="grid cards" markdown>

- :material-view-dashboard: **A Home you build yourself**

    Drag and resize cards on a free grid, pick from 16 card types (Today, Capture, Ask, accounts as bubbles, pipeline, goals, charts) and show each one as a list, tiles, donut, gauge, funnel or chart.

    [:octicons-arrow-right-24: Home and workspace](features/workspace-layouts.md)

- :material-trophy-outline: **Goals and achievements**

    Write down your yearly goals. Notes and completed activities are matched to them, you review every match, and the year ends with one export.

    [:octicons-arrow-right-24: Goals](features/goals.md)

- :material-note-edit: **Notes that stay connected**

    Meeting notes with types, tags, people, customer contacts, files and links. Related notes form a lineage you can follow.

    [:octicons-arrow-right-24: Writing notes](features/notes-editor.md)

- :material-domain: **One page per account**

    Team, contacts, activities, opportunities, files and a one-page brief before you meet the customer.

    [:octicons-arrow-right-24: Account page](features/account-page.md)

- :material-checkbox-marked-circle-outline: **Activities and promises**

    A list and a board of what is open. Bublex finds the promises in a note, yours and the customer's, and turns them into activities.

    [:octicons-arrow-right-24: Activities](features/activities.md) · [Promises](features/promises.md)

- :material-weather-sunny: **Today**

    Overdue work, quiet accounts and unchecked opportunities in one place. Dismiss and snooze are remembered.

    [:octicons-arrow-right-24: Today](features/today-and-notifications.md)

- :material-chart-timeline-variant: **Pipeline review**

    All opportunities as a board or list, and a weekly review that walks you through the stale ones card by card.

    [:octicons-arrow-right-24: Opportunities](features/opportunities.md)

- :material-magnify: **Search by word or by meaning**

    Find a note by the exact word or by what it was about, across one or all accounts.

    [:octicons-arrow-right-24: Search](features/search.md)

- :material-robot-happy: **My AI Bubbler**

    An assistant on every page that looks things up and prepares notes and activities. Nothing is saved until you confirm.

    [:octicons-arrow-right-24: My AI Bubbler](features/agent-chat.md)

- :material-file-chart: **Reports and insights**

    Manager report, week in review, statistics, a products heatmap and a health score for every account.

    [:octicons-arrow-right-24: Manager report](features/manager-report.md) · [Account health](features/account-health.md)

- :material-connection: **Works with your tools**

    Connect Claude and other AI clients through MCP, import e-mails and calendar invitations, dictate notes, draft LinkedIn messages.

    [:octicons-arrow-right-24: MCP service](features/mcp-service.md) · [Calendar](features/calendar.md)

- :material-shield-lock-outline: **Your machine, your rules**

    Run it on your Mac, with Homebrew or in a container on a server or NAS. A login with an authenticator code, one switch for all AI, and an archive and clean-up that stay fast with thousands of entries.

    [:octicons-arrow-right-24: Which way to install](getting-started/choose-install.md) · [Security](settings/security.md) · [Admin](settings/admin.md)

</div>

---

## Why local-first

!!! tip "Your notes never leave your computer"
    Bublex runs completely on your own machine. Notes are stored in a local database, the search index is a local file, and the AI runs in [Ollama](https://ollama.com) on your computer. There is no cloud account, no telemetry and no API key needed.

    That is the default. Only if you choose an outside AI provider yourself (for a feature, the AI Bubbler or the [search index model](settings/ai-ollama.md#search-index-model)) does the text it needs go to that provider.

| | |
|---|---|
| :material-laptop: **Runs on your machine** | The app runs in your browser at `localhost`, or in its own window with the Mac app. |
| :material-brain: **Private AI by default** | Summaries, rewrites, drafts and answers come from a local model. You can add Claude or an OpenAI-compatible service for single features, but only if you choose to. |
| :material-database-lock: **Your data, your files** | Everything lives in one folder you control. Daily backups, optionally encrypted, are built in. |
| :material-eye-off: **Safe on a shared screen** | Sensitive notes stay blurred, account names can be masked, and personal accounts stay out of shared views. |

---

## Quick install (macOS)

You need Python 3.11, Node.js 18 or newer, Git and Ollama. The [install guide](getting-started/install-macos.md) explains every step; Windows users follow the [Windows guide](getting-started/install-windows.md). Homebrew, Docker and the Mac app are compared in [Which way to install](getting-started/choose-install.md). On Linux, a NAS or a server, use the ready-made image from Docker Hub ([`aseelert/bublex`](https://hub.docker.com/r/aseelert/bublex)): see [Run in a container](getting-started/install-docker.md).

```bash
mkdir -p ~/GitHub && cd ~/GitHub
git clone https://github.com/aseelert/bublex.git
cd bublex
./scripts/bublex.sh setup
ollama pull llama3.2 && ollama pull mxbai-embed-large
./scripts/bublex.sh start
```

Open <http://localhost:5173>. On the first start you can load the fictional [example data](getting-started/starter-databases.md) to look around.

---

## Where to go next

- :material-rocket-launch: [Quick start](getting-started/quickstart.md): a short tour of the daily loop
- :material-view-dashboard: [Home and workspace](features/workspace-layouts.md): the dock, layouts and dark mode
- :material-cog: [Settings](settings/index.md): every settings page explained
- :material-sitemap: [How Bublex works](architecture.md): the parts and where your data lives
- :material-lifebuoy: [Troubleshooting](troubleshooting.md) · :material-history: [Changelog](changelog.md)

<small>Bublex is made by Alexander Seelert. All screenshots use made-up companies and people.</small>
