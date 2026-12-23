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

1. Open **Settings → My sources**, tab **Wiki** (card *Markdown wiki*). With no folder chosen, **What a wiki folder looks like** is open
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
- Pictures inside the wiki folders are shown in the Wiki, as wide as the text at most (see [Pictures](#pictures)).
  Other files (PDF, slides, spreadsheets) show their name. Pictures from the web show.

## Pictures

A page in the **Wiki** shows the pictures it embeds, when the picture file is inside one of your wiki folders.

![Wiki: the Stream Hub page of the example wiki with its diagram, as wide as the text](../assets/screenshots/wiki-page-picture.png)
*A page of the example wiki with a picture from its `attachments/` folder.*

| Written in the page | Where Bublex looks for the file |
|---|---|
| `![[diagram.png]]` (Obsidian) | Next to the page, then anywhere in the same wiki folder by its file name, the way Obsidian finds it. |
| `![[diagram.png\|300]]` | The same; the size after the bar is ignored, the picture fits the text column. |
| `![The flow](img/flow.png)` (MkDocs, GitHub, plain markdown) | From the folder of the page, then from the top of the wiki folder. |

- Bublex shows PNG, JPEG, GIF, WebP, SVG, BMP and AVIF files up to 20 MB. A picture is never wider than the text;
  a small one keeps its size.
- **Only files inside the wiki folders are shown.** A picture in a hidden folder (`.obsidian`, `.git`), outside the
  folder you chose, or reached through a link that points outside, is not shown: you see its file name. In an
  Obsidian vault with `raw/`, `wiki/` and `output/`, keep the pictures of the wiki pages inside `wiki/` (Obsidian:
  *Settings → Files and links → Default location for new attachments*).
- Pictures are read when you open the page; nothing is copied into Bublex and nothing is written to the folder.
- Search, My AI Bubbler and the account answers read the text of a page; for them a picture is its name.

## Products and tags open their wiki page

Notes name products (the pills of Settings → Product highlights) and carry tags. When your wiki has a page for that
product or topic, Bublex links the two.

![Wiki: the Nimbus Data Platform page lists the notes that name the product](../assets/screenshots/wiki-notes-that-name-it.png)
*The page of a product in the example wiki, with the notes of the example data that name it.*

1. Open a note. A product pill in the text with a wiki page has a dotted underline: click it to open the page.
2. In the note's **Tags** and **Keywords** tiles, a tag or product with a wiki page shows a small book. Click the
   name to open the page; the remove and *Add as tag* buttons work as before.
3. On the wiki page, **Notes that name it** lists the notes that name the product or carry the tag, newest first,
   with their account and date. The first eight show; **Show all** shows up to 50. Click a note to open it.
4. **Include private** next to the heading also lists the notes of [personal accounts](sensitive-notes.md).

How Bublex finds the page:

- **By the page title**, with the same rules as account names: upper and lower case, accents and small differences do
  not matter, and the words of one may contain the words of the other (the tag `nimbus-data-platform` finds the page
  *Nimbus Data Platform*; the tag `pricing` finds *A 1 Pricing model*). The same words beat a longer title, and a
  title with every word of the name beats a more general one: the product *Kafka Connect* opens *Kafka Connect setup*
  rather than *Kafka*, and *Kafka* only when there is no such page. Short forms set under `account_aliases` in the
  settings file count too. A tag made only of numbers or single letters, such as `2026`, never opens a page.
- **Product, feature and topic pages come first** when two pages fit equally well.
- **Only pages about no single account.** An account page, a person page, a page in a customer's folder and a page of
  a personal account are never the page of a product or tag. Index, log and home pages are left out too.
- It works for any markdown folder: the title is the first heading, else `title:`, else the file name.

Which notes are listed:

- Notes whose title or text names the product (as a whole word, like the pills), notes with the tag, and notes with a
  tag equal to the product name.
- Archived notes and notes of archived accounts are left out; notes of personal accounts only with **Include private**.
- A **sensitive note** is found only by its title and tags, never by its text, and only its title is shown (with a lock).

Bublex still writes nothing into the wiki folder. The links are worked out when you open a note or a page (the list of
products and tags with a page is kept for a minute).

## Find a page in the Wiki

Type a word or a question in the search field of the **Wiki** page. It searches like
[Search](#find-wiki-pages-in-search): the best match comes first, with a passage and why it matched, and by meaning
once the wiki is synced. Unlike Search it covers every page of your wiki, also pages about
[personal accounts](sensitive-notes.md), because the list beside it shows them too.

Without a search, **A to Z** and **Recently changed** sort the list, and Bublex remembers your choice. The date is the
day the file was last changed; an open page shows it as *Changed DD.MM.YYYY*.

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

- **It reads the whole page, not only the passage.** A search result shows a passage of each page. When the answer is
  spread over a page (steps, conditions, limits, prices further down), the passage is not enough, so the Bubbler opens
  the page before it answers. The best hit comes with a longer passage; when that passage is the whole page, there is
  nothing more to read and the Bubbler answers at once.
- **A second look when a model skips the page.** Small local models sometimes answer from the passage alone. When the
  Bubbler answers after a wiki search without opening a page, and the passage was only part of that page, Bublex asks
  the model once to open the page and answer again. You see both steps (*Searching the wiki*, *Reading a wiki page*)
  under the answer. This happens at most once per question.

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
`.obsidian` settings (for example a vault cloned from Git). Bublex reads Obsidian's list of vaults on this computer.
When the vault is not in it, the button is called **Add vault to Obsidian** instead. Do this once:

1. Click **Add vault to Obsidian**. Obsidian shows its list of vaults.
2. Next to **Open folder as vault**, click **Open**.
3. Choose the folder shown under the button (**Copy** copies its path; on a Mac, press ⌘⇧G in the folder window and
   paste it). It is the folder that holds `.obsidian`, not the `wiki/` folder inside it.
4. Go back to Bublex. The button is now **Open in Obsidian** and opens the page.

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
  the answer carries `path`, the file below the wiki folder, and, inside a vault,
  `obsidian_url`, `obsidian_vault` (its folder) and `obsidian_vault_known`). All answer `403`
  while Personal sources is off.
- `GET /api/personal-sources/wiki/search?q=&account_ids=&account_id=&include_private=&limit=`: pages by words and by
  meaning, each with `match` (`title`, `words`, `meaning`, `some_words`), `snippet`, `score`, `account_id`, `account`,
  `every_account`, `path` and `url`. The best hit also has `passage` (up to 1,500 characters) and `whole_page` (true
  when the passage is the whole page); `bublex_search_wiki` adds `next_step` when it is not. `account_ids` narrows to these accounts and the general pages; `account_id`
  returns only pages that may be used for that account (and `pages/{slug}?account_id=` answers `404` for any other
  page and leaves out the lines about other customers).
- `GET /api/personal-sources/wiki/topics`: the products and tags in use whose name matches a general wiki page,
  each with `name`, `slug`, `title`, `url` (products also `is_competitor`). `GET .../wiki/pages/{slug}?include_private=`
  has `named_in`: `products`, `tags`, `notes` (`id`, `title`, `date`, `account_id`, `account_name`, `is_sensitive`,
  `via`, newest first, at most 50) and `total`; with `account_id` only that account's notes.
  MCP: `bublex_get_wiki_topics`, and `named_in` on `bublex_get_wiki_page` (at most 20 notes; `include_private`;
  My AI Bubbler uses the **Include private** switch of the chat, never the model's choice).
- `GET /api/personal-sources/wiki/files/{folder}/{path}`: a picture inside wiki folder number `folder` (0 = the wiki
  folder, 1 and up = the folders under **More wiki folders**), read-only. A path that leaves the folder, a hidden file,
  a file that is no picture or a picture over 20 MB answers `404`. The page's `markdown` points its pictures here;
  `bublex_get_wiki_page` returns the same markdown, so an MCP client sees each picture's address. Pictures are not an
  MCP tool of their own (binary files).
- Pages in the list and a single page have `modified`, the time the file was last changed.
- `GET /api/personal-sources` has `status.wiki.pages`.
- MCP: `bublex_check_wiki`, `bublex_search_wiki` (`query`, `account_id`, `include_private`, `limit`),
  `bublex_get_wiki_page` (`slug`, `account_id`, `include_private`), `bublex_get_wiki_topics`, `bublex_get_account_wiki`.
- Feature flag: `personal_sources_knowledge_pages` (on).
- No database change.
