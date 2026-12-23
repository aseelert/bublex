# Settings

**Settings** is where you set Bublex up the way you work: the accounts and the people around them, what activities
and notifications should do, the AI models and prompts, backups and the more technical tools. This page shows how
Settings is organised and where each section is explained.

![Settings overview with the navigation on the left](../assets/screenshots/settings-overview.png)
*Settings opens with an overview; the navigation on the left groups the sections.*

## How Settings is organised

Open **Settings** from the dock. The navigation on the left groups the
sections by what you do with them:

- **Workspace** – appearance, statistics, products.
- **Your accounts** – clusters, accounts, roles, people and customer contacts, in the order you set them up.
- **Sales** – opportunities and pipeline, product highlights.
- **Work** – activities, calendar.
- **Capture** – e-mail, voice notes, images, my sources.
- **AI & connections** – AI and prompts, LinkedIn, MCP, [webhooks](../features/webhooks.md).
- **Data** – [backup](backup.md), import and export, [archive](../features/archive.md), and a link to [Clean-up](../features/cleanup.md).
- **Admin** – [security and login](security.md), [admin and features](admin.md), [sponsorship](sponsorship.md), about.
- **Developer** – debug views and the database browsers.

The search box at the top of the navigation (**Find a setting**) finds sections and also the settings inside them: type `monday`, `news feeds`, `whisper` or `passphrase` and the result reads, for example, *My sources › monday.com*. Press **Enter** (or click the result) to open the section, scroll to that card and see it flash briefly; a *New …* result opens the form. When the card belongs to a feature that is off, Bublex opens **Admin → Features** at the switch. The overview page shows one card per group with
the key number or status of each section; no card has more than five rows, so the cards of one row are about the same
height. Hover a row to read a description that is cut off.

Every section has the same header: a title (with a count where it lists records), one line of description and its
main action on the right.

!!! tip "Saving"
    Changes to relationships (for example adding a person to an account) are saved the moment you make them. Forms
    that create or edit a record have their own **Create** or **Save** button.

## Recommended setup order

When you start with an empty Bublex, follow this order so each step can use the one before:

**Clusters → Accounts → Roles → People → Customers**

Roles come before people because every person gets a role. Accounts and people can be linked from either side; the
link is the same. Want to skip the typing? Load the [example data](../getting-started/starter-databases.md), or let an
assistant create everything through [MCP](../features/mcp-service.md).

## All sections

| Group | Section | What you do there | Page |
| --- | --- | --- | --- |
| Workspace | Appearance | Light, dark or system; which tiles show next to a note | [Home and workspace](../features/workspace-layouts.md), [Hide a tile](../features/insights-rail.md#hide-a-tile) |
| Workspace | Statistics | Notes, activities and usage at a glance | [Statistics](../features/statistics.md) |
| Your accounts | Clusters | Group accounts by region, industry or segment | [Accounts and clusters](accounts-clusters.md) |
| Your accounts | Accounts | Create accounts, icon and colour, team, personal accounts | [Accounts and clusters](accounts-clusters.md) |
| Your accounts | Roles | Names and colours used to classify colleagues | [People and roles](people-roles.md) |
| Your accounts | People | Your colleagues: role, contact details, accounts | [People and roles](people-roles.md) |
| Your accounts | Customers | People on the customer and partner side | [Customer contacts](customers.md) |
| Sales | Opportunities & pipeline | Pipeline board, Salesforce opportunities and other links | [Opportunities and links](opportunities-links.md) |
| Sales | Product highlights | Product and competitor names picked out in notes | [Product highlights](product-highlights.md) |
| Work | Activities | Auto-archive of finished activities, Today and bell limits | [Activities settings](activities.md) |
| Work | Calendar | Feed of open activities, import invitations | [Calendar (ICS)](../features/calendar.md) |
| Capture | E-mail | Turn e-mails into notes, optional folder watcher | [E-mail capture](../features/email-capture.md) |
| Capture | Voice notes | Switch on local speech-to-text and check the setup | [Voice notes](../features/voice-notes.md) |
| Capture | Images | Every picture and file attached to notes | [Images and files](images.md) |
| Capture | My sources | Wiki, documents, news feeds, monday.com (optional) | [My sources](../features/personal-sources.md) |
| AI & connections | AI & prompts | Ollama, models, external providers, models per feature, search index, prompts | [AI and models](ai-ollama.md), [Prompts](prompts.md) |
| AI & connections | LinkedIn | Outreach prompts and message templates | [LinkedIn outreach](../features/linkedin-outreach.md) |
| AI & connections | MCP | Server status, access token, client setup | [MCP service](../features/mcp-service.md) |
| AI & connections | Webhooks | Call a URL when a note, activity or opportunity changes | [Webhooks](../features/webhooks.md) |
| Data | Backup | Daily backups, restore, encryption, attachment storage | [Backup and attachment storage](backup.md) |
| Data | Import / Export | Share groups, accounts and people, or hand an account over as a file | [Share with a colleague](../features/share.md), [Account export and import](../features/account-export-import.md) |
| Data | Archive | Restore archived accounts, notes, activities and more | [Archive and restore](../features/archive.md) |
| Data | Clean-up (link) | What is incomplete, fixed in one click | [Clean-up](../features/cleanup.md) |
| Admin | Security | Password, login, recovery codes, sessions, script tokens | [Security and login](security.md) |
| Admin | Admin & features | Updates, feature flags, database migrations | [Admin and feature flags](admin.md) |
| Admin | Sponsorship | Your plan, the note limit and the sponsor token | [Sponsorship](sponsorship.md) |
| Admin | About | Version and build of this Bublex | – |
| Developer | Debug | Backend log, browser console, API docs | [Databases and maintenance](debug-databases.md) |
| Developer | Databases | Storage overview, compact, SQLite and vector browsers | [Databases and maintenance](debug-databases.md) |

!!! note "Some sections appear only when their feature is on"
    LinkedIn, My sources, Voice notes and Import / Export depend on switches in
    [Admin → Features](admin.md#feature-flags).
