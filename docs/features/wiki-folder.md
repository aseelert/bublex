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
- **Where the wiki is used:** in the **Wiki** reader, on the **account page** (Wiki card, *Ask about the account*,
  playbooks) and through MCP. The general search and My AI Bubbler do not use it yet.
- **Folders must be inside your home folder** (another drive needs `BUBLEX_SOURCE_ROOTS`).
- **Opening a page that shares its name:** its address is `/wiki/guide%2Findex`; links inside Bublex do this for you.

## For developers / MCP

- REST: `GET /api/personal-sources/wiki/check` (the folder check), `GET /api/personal-sources/wiki/pages?q=`,
  `GET /api/personal-sources/wiki/pages/{slug}` (a slug is the file name, or `folder/name` when the name is used twice;
  the answer carries `path`, the file below the wiki folder). All answer `403` while Personal sources is off.
- `GET /api/personal-sources` has `status.wiki.pages`.
- MCP: `bublex_check_wiki`, `bublex_search_wiki`, `bublex_get_wiki_page`, `bublex_get_account_wiki`.
- Feature flag: `personal_sources_knowledge_pages` (on).
- No database change.
