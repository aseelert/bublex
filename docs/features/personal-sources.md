# My sources (wiki, documents, news)

A lot of account knowledge lives outside Bublex: documents in a synced folder, a markdown wiki, monday.com boards,
public news feeds, an activity ledger, tasks in Bob Shell. **My sources** lets Bublex read them and bring what is in
them to the account page: an overview, plays, answers to questions and ready-made playbooks. Every source is
optional, and Bublex **only reads** them. It never changes your files and never creates accounts.

![Settings, My sources: the tabs and the Overview with one tile per source](../assets/screenshots/settings-my-sources-overview.png)
*Settings → My sources opens on **Overview**: one tile per source says what is found, the tabs hold the setup.*

!!! info "Switch it on first"
    My sources is off by default. Switch on **Personal sources** in Settings → Admin → Features (or in the
    **Features** card at the top of Settings → My sources). While it is off, the pages, menu items and the Wiki card
    are hidden.

## The tabs of Settings → My sources

The section is split into tabs, so each source has its own page. A tab shows a small count when its source is set up
(for example the number of wiki pages) and **check** in yellow when something needs a look (a folder not found, a
switch that is off).

| Tab | What is on it |
|---|---|
| **Overview** | *Sources at a glance*: one tile per source (Wiki, Documents, PreSales Loop, Bob Shell, monday.com, News feeds, Playbooks) with what was found. Click a tile to open its tab. Below: the **Features** switches of My sources. |
| **Wiki** | The wiki folder, more wiki folders, *Advanced: plays and org chart*, and the folder check. |
| **Documents** | The document folders. |
| **Loop & tasks** | The PreSales Loop folder, Bob Shell tasks and monday.com (token, your name, boards). |
| **Playbooks** | Skill folders, your team and role, and which skills are shown as playbooks. |
| **News** | The news feeds and Google News for accounts. |
| **Accounts** | Which Bublex account each account name in your sources belongs to. |
| **Sync** | Who gets new activities, **Save**, **Preview**, **Sync now** with the report, and the **Schedule**. |

The open tab is part of the address (`/settings?section=my-sources&tab=news`), so a reload or a link keeps it. Links
from other pages open the right tab: *Manage feeds in My sources* opens **News**, the Wiki page opens **Wiki**, the
PreSales Loop page opens **Loop & tasks**. *Find a setting* (for example "monday") opens the tab that holds the card.

**Unsaved changes.** Folders and news feeds are saved the moment you change them. The other fields (plays file, org
chart, Bob Shell, team and role, playbooks, monday.com, schedule, owner) wait for **Save**. While such a change waits,
the bar under the tabs turns yellow with a **Save** button and the **Sync** tab shows *unsaved*, on every tab, so a
change is not lost behind another tab.

## Quick start

A folder of markdown notes about your customers is enough to start.

1. **Create your accounts in Bublex first.** Sources are matched to existing accounts by name.
2. **Switch on Personal sources.**
3. **Lay out a wiki** in any editor. For example:

    ```text
    Notes/
      Customers/
        Acme Retail/
          Acme Retail.md            frontmatter type: account
          2026-09-30 Workshop.md    belongs to Acme Retail (its folder is named like the account page)
        Harbor Insurance/
          Harbor Insurance.md       frontmatter type: account
      People/
        Priya Nair.md               frontmatter type: person and account: Acme Retail
      Next actions.md               1. Send the recap to [[Priya Nair]].
    ```

4. In **Settings → My sources**, tab **Wiki**, choose the folder (for example `~/Notes`). The status line says how
   many pages, account pages and people pages were found, and the **folder check** below shows what Bublex reads:
   pages, links that work, and what a sync would do. See [The wiki folder](wiki-folder.md).
5. On the tab **Sync**, click **Preview** and read the report: *matched* shows which source account went to which Bublex account,
   *skipped* the ones that matched nothing.
6. **Match the accounts** that did not match by name on the tab **Accounts** (see below), then click **Sync now** on **Sync**.
7. Open an account: the overview and the Wiki card show what was found, and *Ask about the account* answers from it.

## The sources

| Source | What you enter | What Bublex reads |
|---|---|---|
| **Document folders** | One or more folders with PDF, Word, PowerPoint, Excel or text files, each optionally tied to an account | The text of every file, indexed per account |
| **Markdown wiki** | The wiki folder (an Obsidian vault, a MkDocs docs folder or plain markdown), plus optional extra folders; under *Advanced* a plays file and an org chart | Every page; account pages, people pages, the *Next actions* list and the plays get a place on their account |
| **News feeds** | Public RSS or Atom addresses and the accounts they belong to | Headlines, matched to accounts on your computer |
| **monday.com** | Your personal API token and the boards (own switch, off by default) | Items as notes on their account, your own open items with a date as activities |
| **Activity ledger (PreSales Loop)** | The ledger folder (own switch) | Entries, to-dos and planned items, goals and review pages |
| **Bob Shell** | Bob's task database (default `~/.bob/db/bob.db`), only when you tick *Sync open Bob tasks* | Open tasks as activities |

**Choosing folders.** Folders are shown as chips. Click **Choose folder…** to browse, or type a path and press Enter.
The **x** removes a chip; *not found* marks a folder that does not exist. Folders and news feeds are saved as soon as
you change them; the other fields are saved with **Save** (in the bar under the tabs while a change waits, and on the
tab **Sync**), **Preview** or **Sync now**.

**Document folders** need no structure. Without an account, each subfolder is an account
(`…/Customers/Bluefield Energy/…` belongs to *Bluefield Energy*); with an account, everything in the folder belongs to
it. Their text goes into Bublex's local search index, so questions find passages **by meaning** ("data streaming"
also finds "event pipeline"). Files that exist only in the cloud (online-only) are skipped; make the folder available
offline to include them.

**Which wiki works?** Any folder of `.md` files, written by hand, by Obsidian, for MkDocs or generated. Links are
read in every common form and two files may share a name; the rules and two example folders are on
[The wiki folder](wiki-folder.md). In short:

- **Account pages** have `type: account` (or `customer`, `client`, `company`) in their frontmatter, or sit directly
  in a folder called `Accounts`, `Customers`, `Clients` or `Companies`. The page title (first `# ` heading, else the
  file name) is matched to your Bublex accounts; small differences are fine.
- **Person pages** have `type: person` (or `contact`) or sit in `People` or `Contacts`. A person belongs to the account
  in `account:` or to the first account page they link to.
- **Pages inside an account's folder** belong to that account.
- A page called **Next actions** with a numbered list gives activities.
- Everything else is about no single account. In a folder without account and people pages (a knowledge wiki) all of
  it is used for every account; in a customer wiki only topic pages and pages that name the account are.
- Hidden folders such as `.obsidian` or `.git` are skipped.

**monday.com.** Paste your personal API token and click **Save**, then **Test**. The token goes into your operating
system's credential store (or a private file where there is none) and is never shown again. Enter your name as it
appears in owner columns and the boards (`board id | account name`, or `board id | column:Account`). Only read
queries are sent; nothing changes in monday.com.

## Match the accounts

**Settings → My sources**, tab **Accounts**, lists every account name the sources mention, with the Bublex account it goes
to: *Automatic* (by name), an account you pick, or *Don't sync*. **Show only unmatched** lists what still needs a
choice; **Save matches** keeps it. Under *Advanced: name aliases*, one line per short name lets it match the long one,
for example `ar = acme retail`. Bublex never creates accounts: create a missing one first.

## Sync and schedule

**Preview** counts what a sync would add or change and writes nothing. **Sync now** writes:

- **Wiki:** one note per account page (*Wiki · name*), one note per play (*Play · name*, with its groups and people),
  the account's people as customer contacts, and the next actions as activities.
- **Activity ledger:** every entry as a note on its account, to-dos and planned items as activities.
- **monday.com and Bob Shell:** notes and activities whose status follows the source.

A sync is safe to repeat. Every synced note ends with a *Source:* line, so the next sync updates it instead of adding
a copy. **Your changes win:** a synced note you edited is left alone, and something you deleted is not created again.
An item that cannot be read is listed under *errors* and the rest goes on.

**Schedule:** sync automatically every day or on one weekday at a set time. A run missed while the computer slept is
caught up. **Run now** starts it at once.

## News feeds

### Read the news

![News: the headlines of all feeds by day, with the accounts each one is about](../assets/screenshots/news.png)
*The News page on made-up feeds.*

With *News feeds for accounts* on, **News** appears in the dock. It shows the headlines of all your feeds by day, with
the accounts each one is about.

1. Search the headlines, choose **About my accounts**, or pick one account.
2. Click a headline to read it on its website, or an account to open it.
3. Click the **LinkedIn** sign next to an account to write a message that opens with this headline.
4. **Refresh** downloads the feeds again. Feeds that could not be read are listed at the bottom; the headlines they
   delivered before stay.

News about personal accounts is only shown with **Include private**.

### Add feeds

Each feed is a row with a name, an `https` address and the accounts it applies to (`*` for all).

1. Enter the address of the feed, or just of the website, and click **Check and add**. On a website Bublex looks for
   the feed the page names and adds that. Bublex tries it once and tells you whether it is readable as RSS or
   Atom, how many items it has and what the newest one is.
2. A feed that fails the check is still added with the reason, so you can fix it and click **Check** again.
3. **Google News for accounts** lists the accounts without a feed of their own. Tick some (or *Select all*) and click
   **Add Google News**: one Google News search per account is added and tried.

Feeds are downloaded at most every 6 hours (or with the refresh button) and **matched on your computer**. Nothing
about your accounts or notes is sent out. The feature has its own switch, **News feeds for accounts** (off by default).
While it is off, feeds are saved but nothing is downloaded. The **News** tab here and the one on the account page then
show **Switch on news feeds**.

## On the account page

With My sources on, the account page gets an **Overview** and a **Wiki** card.

- **What's going on:** the latest customer-facing ledger entries, open activities and what is due next.
- **Missing pieces:** a line names what is not set up for this account (no wiki page, no contacts, no job titles),
  with a link to Settings → My sources.
- **Top topics and products** mentioned in the notes and the wiki. Click a topic to ask who works with it.
- **Plays:** sales approaches with a trigger, keywords, the roles to talk to, discovery questions and a next step.
  Without a plays file, Bublex uses **five generic plays** it ships. For each play you see the notes that mention it,
  the contacts whose job title fits each role (or *nobody known*), and a status: *Opportunity at <stage>*, *Talked
  about, no opportunity yet* (the one to act on) or *Not raised yet*. A button opens the matching playbook.
- **News:** headlines from the feeds that match the account. The [News page](#read-the-news) shows all of them.
  Without headlines, the tab says what is missing: the switch *News feeds for accounts*, a feed for this account, or a
  matching headline.
- **Ask about the account:** questions like *Who can I invite to the next webinar?* The local model answers only from
  the people, notes, wiki, documents and news it was given, and says what it used. When a question has no topic word,
  it still gets the account's contacts, its four most recent notes and its open activities. It is a conversation:
  ask a follow-up, start a **New conversation**, or **Save as note**. Sensitive notes are never used. Check names
  before you act.
- **Playbooks:** buttons for methods such as *Doing discovery*, *Great demo*, *Case for change*, *Buyer enablement* and
  *Value business case* (five are built in; your own skill folders with a `SKILL.md` add more). Fill in a short form
  and click **Run** for a one-page result; **Save as note** or **Continue in chat**. After each answer, Bublex checks
  every person it names against the org chart and contacts and corrects a wrong unit or title.
- **Wiki card:** the account's wiki page, the people it names and **Open in wiki** for a full-page reader with search,
  links and *Linked from*.

## The activity ledger page (PreSales Loop)

If you keep a yearly activity ledger in the PreSales Loop format (a `data/ledger.json` with dated entries, to-dos and
planned items), Bublex shows it on its own page: entries per month, by type, outcome and account, what is planned and
your goals. **Add activities** takes entries through a form or as pasted JSON, for example the answer of another
assistant; **Preview** shows how each entry matches an account, **Import** saves each one as a note (and a next step
as an activity). It has its own switch, **PreSales Loop** (on, needs Personal sources). Switch it off if you do not use
a ledger: everything else keeps working.

## Good to know: security rules

- Nothing in the web interface makes Bublex run a program. Optional commands that run before a sync can only be set in
  the settings file (`database/personal_sources.json`).
- Folders chosen in the web interface must be inside your home folder. Another drive needs `BUBLEX_SOURCE_ROOTS`.
- Secrets (the monday.com token) live in the system credential store, never in settings or the database.
- News feeds must be `https`, from public addresses, at most 5 MB, without DOCTYPE.
- For mostly non-English content, a multilingual embedding model (for example `bge-m3`) finds passages better;
  changing it means re-embedding notes and sources.

## For API and MCP users

- REST under `/api/personal-sources/*` (answers `403` while the feature is off), including
  `POST /api/personal-sources/news/check` (`feed_url` is the feed found on a web page) and
  `GET /api/personal-sources/news?q=&include_private=&limit=&refresh=`, the headlines of all feeds with the `accounts`
  each is about.
- MCP: `bublex_get_personal_sources`, `bublex_import_personal_sources` (`dry_run` default true),
  `bublex_get_account_matches`, `bublex_get_presales_loop`, `bublex_get_account_wiki`, `bublex_get_account_brief`,
  `bublex_ask_account` (with `history`), `bublex_get_account_news` (without
  `account_id`: the newest of all feeds; `query`, `include_private`, `limit`; it reads what was downloaded and never
  downloads), `bublex_list_playbooks`, `bublex_run_playbook`,
  `bublex_search_wiki` (by words and meaning; `account_id` = only pages usable for that account),
  `bublex_get_wiki_page`, `bublex_check_wiki`, `bublex_import_activities`.
- Feature flags (Settings → Admin → Features): `personal_sources` (off), `personal_sources_presales_loop` (on),
  `personal_sources_default_plays` (on), `personal_sources_builtin_playbooks` (on),
  `personal_sources_verify_people` (on), `personal_sources_play_status` (on),
  `personal_sources_knowledge_pages` (on), `personal_sources_monday` (off),
  `personal_sources_news` (off).
- `backend/scripts/compare_answers.py` lets you score answers with and without the wiki, to see whether it helps.
