# Home and workspace

Bublex opens on **Home**, a board that shows what needs you today and lets you capture something new in one click. From there the **dock** on the left takes you to every page. You can choose between two layouts, **Bubble** (the default) and **Insights**, and give each its own light or dark look.

![Home: today at a glance, capture tiles and the account bubbles](../assets/screenshots/home.png)
*Home with the example data: Today's counts, quick capture, your accounts as bubbles and the open pipeline.*

## How to use it

### Home

Home (`/home`) is a set of cards. Click any card to open its full page; buttons inside a card do their own job.

| Card | What it shows |
| --- | --- |
| **Today** | How many activities are overdue, due this week and how many accounts have gone quiet. **Open** takes you to [Today](today-and-notifications.md). |
| **Capture** | Tiles to start something new: **Note**, **Voice**, **E-mail**, **Invitation** and **Transcript** (a Teams transcript). |
| **Ask** | A question box and three suggested questions for [My AI Bubbler](agent-chat.md); **Open Bubbler** opens the full chat. |
| **Accounts** | Your accounts as bubbles. A bigger bubble means more notes. The colour shows the [account health](account-health.md); a red ring means overdue activities (thicker with more), a small amber dot means opportunities nobody checked for a while. |
| **Recently active** | The accounts you worked on last. |
| **Activities** | Your activities in three columns: **Open**, **In progress** and **Done**. Drag a card into another column to change its status, or use the small status button on the card (also with the keyboard). A message offers **Undo**. With **Include private** on, activities of personal accounts show as **Private activity** with a lock; the eye shows one for this session. |
| **Pipeline** | The open opportunities by stage and the three hottest ones (furthest stage, then largest amount). Click it to open [Opportunities](opportunities.md). An opportunity of a personal account shows as **Private opportunity**. |
| **Goals** (off at first) | This year's goals with their number of achievements and how many wait for review. Click it to open [Goals](goals.md). |

**Make Home your own (Edit dashboard):**

Home is a free grid: you decide which cards there are, where they sit and how big they are.

![Home in Edit dashboard mode: cards with a grip, edges to pull and a gear](../assets/screenshots/home-edit.png)
*Edit dashboard: drag a card by its grip, pull any edge or corner to resize it.*

1. Click **Edit dashboard** next to the search box. The cards get a dashed frame and a grip (⋮⋮) in the top left corner; their content stops reacting to clicks.
2. **Move** a card: drag it by the grip anywhere on the grid. The other cards make room.
3. **Resize** a card: pull its top, bottom, left or right edge, or a corner. Each card has a smallest size so its content stays readable.
4. **Add card** opens the gallery: Today, Capture, Ask, Accounts, Recently active, Activities board, Overdue activities, Due soon, Recent notes, Pipeline, Opportunities, Products, Notes and activities per week, Trending, Key numbers and Goals. You can add a type more than once, for example one *Overdue activities* card per account. A new card goes into the first free gap.
5. Click **Done**. **Reset** brings back the standard cards.

**Settings and filters of a card:** point at a card and click its **gear** (also in normal mode). Every card has a **Title** and a **Design** (*Card*, *Tinted*, *Plain*); the rest depends on the card:

| Card | Settings |
| --- | --- |
| Today | Big numbers or a list; dark or light |
| Capture | Which tiles show (for example only *Note* and *E-mail*), tiles, list or small buttons, the drop area on or off |
| Ask | Suggested questions on or off |
| Accounts | Bubbles, list or grid; health filter |
| Recently active, Recent notes, Overdue, Due soon, Opportunities | Account filter, how many items, meeting type (notes), days ahead (due soon), sort (opportunities) |
| Activities board | Account filter; board or list |
| Products, Trending, Notes and activities per week | Period or weeks, how many, bars or list, competitors, which lines |
| Key numbers | Which numbers: notes this week, open, overdue, due this week, open pipeline, accounts |

A card with a filter shows it in a small label at its bottom right, so a filtered list is never mistaken for everything. **Duplicate** copies a card with its settings, **Remove** takes it off the board. The dashboard is saved in this window (browser or Mac app) and kept across restarts; the layout you had before this version is taken over.

**Capture something in one click:**

1. Click **Note**, pick the account, and the editor opens with a new note.
2. Click **Voice**, pick the account: a new note opens and recording starts at once. Press **Stop** when you are done; the text lands in the note. See [Voice notes](voice-notes.md).
3. Drop an `.eml` e-mail or an `.ics` invitation on Home (or use the **E-mail** / **Invitation** tiles). You see a preview first; nothing is imported until you press **Import**. See [E-mail capture](email-capture.md) and [Calendar](calendar.md).
4. Click **Transcript** (or drop a `.vtt` file on the board). Bublex shows the speakers and opens a new note with the participants and the transcript. Nothing is saved until you save the note.

### The dock

In the Bubble layout a slim column of round buttons on the left replaces the top bar. From top to bottom: Home, Notes, Today, Activities, Opportunities, Search, Manager report and the optional pages (Wiki, PreSales Loop, LinkedIn), then **Filters**, the **bell**, the layout switcher with light and dark, **Settings** and the version. Hover a button to see its name; popups open next to the dock.

- Badges show counts: overdue activities, opportunities not checked for a while, notifications.
- While notes are being indexed, a re-embed runs or the local model is busy, a round button with rising bubbles appears above Filters, with a short line such as *Indexing · 12 notes*. Point at it for details, click it for Settings → AI.
- In the Bublex Mac app the dock also has a **Refresh** button.
- **Home, Today, Activities and Notifications** are four different things: **Home** is your dashboard (the cards you choose, with the greeting); **Today** is the page of what needs you now (overdue, due this week, quiet accounts); **Activities** are all your to-dos as a list, board or calendar; the **bell** (Notifications) is the inbox of the same reminders, where you tick off, snooze or dismiss them. Point at a dock button to read this.
- **Customize the dock**: the button with the list icon (above the labels toggle) opens **Your dock**. Move items up or down with the arrows, hide what you do not use with the eye, or **Reset to the standard dock**. Home always stays. The choice is saved in this window.

### The notes workspace

**Notes** in the dock opens the workspace: your accounts, the notes of the selected account, and the open note with its context. How to write notes is explained in [Writing notes](notes-editor.md); the coloured tiles next to a note in [Note context panel](insights-rail.md); the round buttons next to the account name in [Account page](account-page.md#the-account-panel-next-to-a-note).

![Notes workspace in dark mode](../assets/screenshots/home-notes-dark.png)
*The notes workspace in the Bubble layout, dark mode.*

### Choose a layout

Switch the layout with the layout button in the dock (or the top bar), or in **Settings → Appearance**. Your choice is remembered. A layout never changes your data or which functions you have; it only changes how the pages look.

| Layout | Best for |
| --- | --- |
| **Bubble** (default) | A soft, visual workspace: rounded panels, the dock on the left, the note's context as coloured tiles, and the Home board. While you wait for the AI or a page to load, small bubbles flow instead of a spinner. |
| **Insights** | The classic workspace: three columns, a top bar and the collapsible context rail on the right. It has the same AI features, including the assistant and the model choice per feature. |

![Insights layout: the classic workspace with a top bar](../assets/screenshots/layout-insights.png)
*The Insights layout with its top bar and context rail.*

![Insights layout: account page](../assets/screenshots/layout-insights-account.png)
*An account page in the Insights layout.*

### Command palette and keyboard shortcuts

Press `Cmd+K` (Mac) or `Ctrl+K` (Windows, Linux) on any page to open the **command palette**. It is one search box for everything:

1. Type a few letters. The list shows matching accounts, activities, notes (found by words) and pages, and actions such as **New note**, **New activity**, **Switch to dark mode** and **Switch to the Insights / Bubble layout**. Letters only have to appear in order, so `blf` finds *Bluefield Energy*.
2. Move with `Up` / `Down`, press `Enter` to open or run the entry, `Esc` to close. With an empty box the palette starts with your **Recent** items.
3. **New note** and **New activity** ask for the account first (`Backspace` in the empty box goes back).

Other keys, on every page:

| Key | What it does |
| --- | --- |
| `Cmd/Ctrl+K` | Open the command palette |
| `?` | Show all shortcuts that work on the current page |
| `/` | Jump to the search field of the page (on pages without one: open Search) |
| `Cmd/Ctrl+Shift+L` | Switch light / dark mode |
| `Cmd/Ctrl+/` | Open or close the account chat (Notes) |
| `j` / `k` | In the notes list and the Activities list: next / previous card |
| `Enter` / `e` | Open / edit the highlighted note or activity |

The list keys only work while the list has the focus (click a card or `Tab` into it). All single-key shortcuts pause while you type in a field or while a dialog is open. The palette and the shortcut sheet are dialogs: `Tab` stays inside, and the focus goes back to where you were when they close.

### Light, dark or system

Each layout remembers its own look, so you can run Bubble light and Insights dark.

| Setting | Meaning |
| --- | --- |
| **Light** | The classic light look. |
| **Dark** | A dark palette across the whole app. |
| **System** | The default on first start: follows your operating system and switches when it does. Once you flip the button or pick Light or Dark, that choice is remembered. |

Change it with the sun/moon button next to the layout switcher (flips the current layout), in the layout menu, or in **Settings → Appearance**, which has one card per layout with a preview. In light mode, Insights also lets you choose a **dark** or **white** side rail and top bar.

![Appearance: layout, light or dark mode, privacy options](../assets/screenshots/settings-appearance.png)
*Settings → Appearance.*

![Home in dark mode](../assets/screenshots/home-dark.png)
*Home in the Bubble layout, dark mode.*

![Insights layout in dark mode](../assets/screenshots/layout-insights-dark.png)
*The Insights layout in dark mode.*

### Remember open pages

Pages you opened stay as you left them while you work elsewhere. Click a dock icon and the page comes back with its filters, search results, a generated report, the open settings section and the scroll position. **Notes** brings back the account and note you had open.

- A small dot under a dock icon marks a remembered page.
- Up to 8 pages are kept; opening more drops the one you used least recently.
- Reloading the app starts the pages fresh.

## Good to know

- Keyboard: the first Tab stop is **Skip to main content**. The dock is a single Tab stop; move inside it with the arrow keys (Home and End jump to the first and last button). Notes, accounts, activities and opportunities in the lists open with Enter or Space. Controls that normally show on hover (remove, fold, drag) also show when they have focus, and always on touch screens. Dialogs keep Tab inside and return focus to the button that opened them.
- Every dropdown in the Bubble layout opens the app's own rounded menu, with a search field when the list is long and full keyboard support (arrow keys, Enter, Esc).
- Switching layouts keeps your selection, filters and edits: both layouts use the same data.
- Attachments open in an in-app preview (image, PDF or extracted text) in both layouts.
- The app shows the credit "Made by Alexander Seelert" with the version. In Bubble it is a small pill at the top right; in the notes workspace it is the round avatar at the bottom of the dock. Click the version to open Settings → Admin.
- Turn off *Remember open pages* in **Settings → Admin → Features** if you want every page to start fresh.

## For API and MCP users

The command palette uses the existing search, account and activity endpoints; shortcuts are a browser feature with no API or MCP tool. Layouts and appearance are browser settings; there is no API or MCP tool for them. The feature flag **Remember open pages** (`page_tabs`) is on by default.


## Names next to the dock icons

In the Bubble layout the dock on the left can show the name of every page next to its icon. Click the panel button at the bottom of the dock (**Show labels** / **Hide labels**). Your choice is remembered. Until you choose, the names show by themselves when the window is at least 1600 pixels wide.

A small dot under a dock icon means the page is kept open and returns as you left it (see *Remember open pages* in Settings, Admin). The red dot on your initials means a new version is available. Hover the dot to read this.
