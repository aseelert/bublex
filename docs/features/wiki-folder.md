# The wiki folder (Obsidian, MkDocs or plain markdown)

Bublex can read a folder of markdown files as your wiki. It does not matter what wrote the files: an **Obsidian** vault,
a **MkDocs** docs folder, a GitHub wiki, pages an AI assistant keeps for you, or plain notes from a text editor.
Bublex **only reads** the folder. It never changes, moves or creates a file in it.

The idea is a simple split: the wiki holds what is true in general (products, features, answers, methods), Bublex holds
what happened with whom (accounts, people, meetings, activities). The wiki then helps with the questions you ask about
an account.

![Settings, My sources: the folder check of a markdown wiki with pages, links, notes and details](../assets/screenshots/settings-wiki-folder-check.png)
*The folder check on the example wiki: what was read, what it means, and the details.*

!!! info "Switch it on first"
    The wiki is part of [My sources](personal-sources.md). Switch on **Personal sources** in Settings → Admin →
    Features. It is off by default.

## How to use it

1. Open **Settings → My sources → Markdown wiki**. With no folder chosen, **What a wiki folder looks like** is open
   and shows two example folders and the link forms that work.
2. Click **Choose folder…** and pick the folder with the pages. Choose the folder with the pages only, not one that also
   holds customer files (in an Obsidian vault with `raw/`, `wiki/` and `output/`, choose `wiki/`).
3. The **folder check** runs by itself and shows what Bublex found. **Check folder** reads the folder again, for example
   after you changed a page.
4. Read the notes under the numbers. They say in plain words what a sync would do and which pages are used where.
5. Click **Sync now** at the bottom of the page. This builds the search index for the wiki; for a wiki with account
   pages it also adds notes, contacts and activities (see [My sources](personal-sources.md#sync-and-schedule)).
6. Open **Wiki** in the dock to read the pages, with search, links and *Mentioned in*.
7. From now on the wiki is also found in **Search** and by **My AI Bubbler** (see below).

## What the folder check shows

| Part | Meaning |
|---|---|
| **Pages read** | Every `.md` file below the folder, except those in hidden folders. |
| **Links lead to a page** | How many links between pages Bublex can follow, for example *1,197 of 1,502 (79 %)*. |
| **Account pages** | Pages about one customer. They are matched to your accounts by name. |
| **Pages for every account** | Pages about no single account. |
| **Folder chips** | Each wiki folder is a *knowledge folder* or a *customer folder* (see below). |
| **Notes** | What the numbers mean for you. |
| **Details** | The page types, the links that lead nowhere with the page they are on, file names used more than once, and the properties your pages carry (those Bublex reads are marked). |

The check writes nothing, in Bublex or in the folder.

## What a wiki folder looks like

A ready example is in the repository: `scripts/demo/example_wiki/Knowledge`. Copy it into your home folder to try the
check. It opens in Obsidian as it is.

=== "A knowledge wiki"

    Products, features, answers. No account pages.

    ```text
    Knowledge/
      index.md
      products/
        Stream Hub.md        type: product
      features/
        Lineage.md           type: feature
      answers/
        A 1 Pricing model.md type: answer
      guide/
        index.md             a second index.md is fine
    ```

=== "A customer wiki"

    Account and people pages are matched to your accounts by name.

    ```text
    Notes/
      Customers/
        Acme Retail/
          Acme Retail.md          type: account
          2026-09-30 Workshop.md  belongs to Acme Retail (its folder)
      People/
        Priya Nair.md             type: person, account: Acme Retail
      Next actions.md             1. Send the recap to [[Priya Nair]].
    ```

### The rules, for every tool

| Thing | What Bublex does | Obsidian | MkDocs, GitHub, plain files |
|---|---|---|---|
| **Page** | One `.md` file. Hidden folders (`.obsidian`, `.git`, `.trash`) and other files (`.base`, `.canvas`, pictures) are left out. | A note | A page |
| **Title** | The first `# heading`, else the property `title:`, else the file name. | The file name | The heading |
| **Links** | `[[Page]]`, `[[folder/Page]]`, `[[Page#Part]]`, `[[Page|label]]` and `[label](folder/page.md)`. Upper and lower case do not matter. | Wikilinks | Markdown links |
| **Properties** | The lines between two `---` at the top. Bublex reads `type:`, `account:` and `title:`. Everything else is left alone. | Properties | Front matter |
| **Same file name twice** | Both pages are read. The one nearest to the top of the folder keeps the short name, the others are known by folder and name (`guide/index`). | Works | An `index.md` per folder works |

Also good to know about links:

- A markdown link is read from the folder of the page it is on, so `[home](../index.md)` works.
- A link with a folder must fit the folder: `[[features/Lineage]]` does not open a page `Lineage` in another folder.
- A link to a page that does not exist is shown as plain text. The check lists these links.
- A link inside code (`` `[[Page]]` `` or a code block) is an example, not a link.
- Pictures and other files in the folder cannot be shown in Bublex; you see their name instead. Pictures from the web show.

## Find wiki pages in Search

![Search: wiki pages above the notes, each with a passage and why it matched](../assets/screenshots/search-wiki-pages.png)
*Search on the example data: two wiki pages above the notes.*

1. Open **Search** and type a word or a question, as you do for notes.
2. **From your wiki** above the notes lists the pages that match, the best three first; **Show all** lists the rest.
   Click the heading to fold the list; Bublex remembers that.
3. Each page shows its type, its account (or *General* for a page about no single account), its file, a passage, and
   why it matched:

    | Badge | Meaning |
    |---|---|
    | **Title** | Your words are in the title of the page. |
    | **Words** | The page contains all your words. The start of a word is enough: *replic* finds *replication*. |
    | **Meaning** | The page is close in meaning, without your exact words. Needs a **Sync** (it builds the index) and the local AI. |
    | **Some words** | No page contains all your words; this one contains at least half of them. |

4. Click a page to read it in the Wiki.

The account filter of the search applies: with accounts chosen you see the pages of these accounts and the general
pages. Pages about a [personal account](sensitive-notes.md) are left out unless **Include private** is on. The note
filters (tags, note type, time) do not apply to wiki pages, and a search by filters alone shows no wiki pages.

## Ask My AI Bubbler

[My AI Bubbler](agent-chat.md) can use the wiki while Personal sources is on. Ask what something is or how it works,
for example *How is Stream Hub priced?* It searches the wiki, reads the best page and names the page it used, with a
link that opens it in the Wiki.

- The local model gets two more tools for this in its starting set: **Searching the wiki** and **Reading a wiki
  page**. If you chose your own tools under the gear → **Tools**, tick these two there.
- **On an account page** the Bubbler only finds and reads pages that may be used for that account: its own pages,
  topic pages and knowledge pages that name no other customer. A page about another customer is refused.
- The wiki is background knowledge. What happened with a customer stays in the notes and activities.

## Open in Obsidian

When the wiki folder is inside an Obsidian vault, a page in the Wiki has the button **Open in Obsidian**. It opens
the same note in Obsidian, where you edit it. Bublex itself still writes nothing. Folders that are not a vault do not
show the button.

**Obsidian must know the vault.** The button hands Obsidian a link with the full path of the file
(`obsidian://open?path=...`). Obsidian opens it only when the folder is one of its vaults, that is, a folder you
opened in Obsidian before. For any other folder Obsidian shows *Vault not found*, even when the folder has its own
`.obsidian` settings (for example a vault cloned from Git). Bublex reads Obsidian's list of vaults on this computer
and, when the vault is not in it, says so under the button. Fix it once: in Obsidian choose **Open folder as vault**
and pick the folder that holds `.obsidian` (not the `wiki/` folder inside it).

**How it was checked (18.12.2026, Obsidian in Applications, macOS):**

| Where | Page | Result |
|---|---|---|
| Mac app window | a page whose file name has spaces and a `ü` | The app hands the link to macOS, and Obsidian receives it with the full name (`%20` for a space, `%C3%BC` for `ü`). Obsidian answered *Vault not found* because that vault was not in its list. |
| Link opened by macOS (`open obsidian://...`) | a note in a folder with spaces, in a vault Obsidian knows | The note opens in Obsidian. |
| Link opened by macOS | a page whose file name has spaces and an `ä`, vault not in Obsidian's list | *Vault not found*. |
| Browser | | Not clicked: the browser could not be driven for this check. The button is a plain link without a new tab; a browser asks once whether it may open Obsidian, then hands the link to macOS in the same way. |

Spaces and umlauts in page names are no problem: the path is percent-encoded (UTF-8), and Obsidian decodes it.

## Knowledge folder or customer folder

Bublex decides per wiki folder, by what is in it:

- **Knowledge folder**: no account pages and no people pages. Its pages are about products and methods, so they are
  used for the questions and playbooks of **every account**.
- **Customer folder**: has account or people pages. A page belongs to **its account** (by its property `account:`, its
  folder, or the account and people it links to). Pages about no single account are used for another account only when
  they are topic pages (type `theme`, `topic`, `session`, `series`, `product`, `initiative`) or name that account.

You can have both: choose your customer wiki as the wiki folder and a knowledge wiki under **More wiki folders**, or
the other way round.

To keep customers apart, a knowledge page (or a passage of it) is left out of an answer when it **names another
customer**: another account in Bublex, or another account page of the wiki or its people. Index, log, home and source
pages are shown in the Wiki but are not used in answers.

The feature switch **Knowledge pages for every account** (on by default, Settings → Admin → Features) turns this off:
then only topic pages and pages that name the account are used, also from a knowledge folder.

## Good to know

- **Nothing is written to your folder.** Bublex reads it; your editor stays the place where you write.
- **A knowledge wiki adds no notes.** A sync of a folder without account pages only builds the search index. Notes,
  contacts and activities come from account pages, people pages and a *Next actions* page.
- **Changes show up after a minute.** The Wiki keeps what it read for up to a minute. **Check folder** reads at once.
- **Where the wiki is used:** in the **Wiki** reader, in **Search**, by **My AI Bubbler**, on the **account page**
  (Wiki card, *Ask about the account*, playbooks) and through MCP.
- **Search by meaning needs a sync.** New and changed pages are found by their words at once, and by meaning after
  the next **Sync now** (or the scheduled sync).
- **Folders must be inside your home folder** (another drive needs `BUBLEX_SOURCE_ROOTS`).
- **Opening a page that shares its name:** its address is `/wiki/guide%2Findex`; links inside Bublex do this for you.

## For developers / MCP

- REST: `GET /api/personal-sources/wiki/check` (the folder check), `GET /api/personal-sources/wiki/pages?q=`,
  `GET /api/personal-sources/wiki/pages/{slug}` (a slug is the file name, or `folder/name` when the name is used twice;
  the answer carries `path`, the file below the wiki folder, and `obsidian_url` inside a vault). All answer `403`
  while Personal sources is off.
- `GET /api/personal-sources/wiki/search?q=&account_ids=&account_id=&include_private=&limit=`: pages by words and by
  meaning, each with `match` (`title`, `words`, `meaning`, `some_words`), `snippet`, `score`, `account_id`, `account`,
  `every_account`, `path` and `url`. `account_ids` narrows to these accounts and the general pages; `account_id`
  returns only pages that may be used for that account (and `pages/{slug}?account_id=` answers `404` for any other
  page and leaves out the lines about other customers).
- `GET /api/personal-sources` has `status.wiki.pages`.
- MCP: `bublex_check_wiki`, `bublex_search_wiki` (`query`, `account_id`, `include_private`, `limit`),
  `bublex_get_wiki_page` (`slug`, `account_id`), `bublex_get_account_wiki`.
- Feature flag: `personal_sources_knowledge_pages` (on).
- No database change.
