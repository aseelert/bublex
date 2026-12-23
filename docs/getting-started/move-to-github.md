# Moving to GitHub and from older versions

This page is for people who already ran Bublex before its public release: either from an older repository, or under its earlier name **Synaptik**. New users can skip it.

Your data is safe in both cases. Notes, accounts, the search index, settings and backups are not part of git: they live in the ignored `database/` folder, in `~/.bublex` (earlier `~/.synaptik`) and in your backup folder. Only the code changes.

![Settings, MCP](../assets/screenshots/settings-mcp.png)
*After the move, Settings → MCP shows the server as `bublex` and the ready-to-copy client setup.*

## Move an existing checkout to github.com/aseelert/bublex

The public repository has a fresh history, so a plain `git pull` cannot switch you over. The script `scripts/migrate-to-github.sh` does it and leaves your data alone.

**You need** a checkout without uncommitted changes to tracked files (commit them on a branch or run `git stash` first).

There are two ways. Both leave your data alone until you say where it should go.

**Way 1: a fresh clone next to the old checkout** (recommended when you want to keep the old folder as it was). Clone the new repository and tell the script where your old checkout is:

```bash
git clone https://github.com/aseelert/bublex.git ~/GitHub/bublex
cd ~/GitHub/bublex
./scripts/migrate-to-github.sh --from ~/GitHub/<your old checkout>
```

**Way 2: switch the old checkout in place.** Clone the new repository anywhere and point the script at your existing checkout:

```bash
git clone https://github.com/aseelert/bublex.git /tmp/bublex-new
BUBLEX_CHECKOUT=~/GitHub/<your old checkout> \
  /tmp/bublex-new/scripts/migrate-to-github.sh
```

Options: `--dry-run` only shows the checks, `--yes` skips the questions, `--force` continues with uncommitted changes (those code changes are not covered by the data backup), `--data <choice>` answers the data question below.

### Where your data goes

Your data is everything in the `database/` folder: the notes database, the search index (`unstructured/`), attachments kept in a folder, backups and saved settings files. The script asks where it should live:

| Choice | `--data` | What happens |
|---|---|---|
| Copy into the new checkout | `copy` | Way 1 only, and its default. The data is copied and every file is checked. The old folder stays exactly as it was, so you can go back to it. |
| Move into the new checkout | `move` | Way 1 only. Copied and checked like *copy*; then the old data is put aside into the backup folder (`moved-data`), never deleted. |
| Keep it where it is | `keep` | Way 1 only. Nothing is copied; the new checkout uses the old folder. Start Bublex only from the new checkout from then on. |
| Keep it in this checkout | `here` | Way 2 only, and its default. |
| Copy to another folder | `copy-to:~/Bublex-data` | Copied and checked into that folder (it must be empty or new). The checkout uses it from there. |
| Move to another folder | `move-to:~/Bublex-data` | Like *copy-to*; then the old data is put aside into the backup folder. |

Good to know:

- **Attachments in a folder** (Settings → Backup & Scheduler → *Attachment storage*): if that folder is inside `database/`, it moves with your data and the setting is updated to the new place. If it is somewhere else, for example in your Documents, it stays there and keeps working.
- When the data lives outside the checkout, the checkout remembers it in `database/data-location` (one line with the folder). `./scripts/bublex.sh status` shows the folder in use. To change it later, stop Bublex, move the folder, and edit that line (the [first-start window](starter-databases.md#choose-where-your-data-lives) writes the same file). If the folder is missing, Bublex says so and asks, instead of starting with an empty database. Set `BUBLEX_DATA_DIR` instead if you start the backend yourself.
- The script refuses to copy over a database that already exists in the new checkout.
- A backup is always written first, whatever you choose.

**What it does:**

1. Stops Bublex (the old checkout too, with way 1) and writes a backup to `~/Bublex-backups/pre-github-move-<date>/`: a checked copy of `notes.db`, an archive of the whole `database/` folder, and a note with your old remote and commit.
2. With way 2: renames your current `origin` to `old-origin` and adds the new repository as `origin`. If it cannot reach the new repository, it puts the remotes back and starts Bublex again.
3. With way 2: checks that the new code does not track any path where you keep local data, then switches your checkout to the new `main`. Your old commits stay on a local branch `pre-github-move-<date>`. Nothing is deleted and `git clean` is never used.
4. Puts your data where you chose (see above), runs `./scripts/bublex.sh setup` and `start`, and shows the new commit, the database updates and the note and account counts before and after. If they differ, it prints how to restore the backup.

You can run it again at any time; on a moved checkout it only updates. Afterwards `git pull` or `./scripts/bublex.sh update` work as usual.

### After the move

What is worth doing, and what you can skip:

- **Start Bublex only from the new folder.** With *copy* the old folder still holds a full copy of your data. If you start the old checkout again, the two copies drift apart. When you are happy, rename the old folder (for example to `…-old`) or delete it; the backup folder keeps a checked copy either way.
- **The Mac app** finds `~/GitHub/bublex` by itself. If you set a folder in its settings before, change it under **Settings… → Server → Folder**.
- **AI clients keep working.** The address and the token did not change. Renaming the client entry from `synaptik` to `bublex` is optional (see step 6 below).
- **Update notices work again.** **Update check** is on by default now (it was off for the old company repository); if you switched it off yourself, switch it on under **Settings → Admin → Features**. For one-click updates also switch on **Update now** there. The public repository needs no login.
- **Your own folder names** stay as they are, for example a backup folder in the cloud named after Synaptik. Bublex does not rename folders you chose; change them in **Settings → Backup & Scheduler** if you like.
- **Not needed after the script:** the manual backup, `setup` and `restart` steps of [Coming from Synaptik](#coming-from-synaptik). The script did them, and the data folders were already renamed on an earlier start.

**Homebrew (beta) users:** the data lives outside the formula, so reinstalling keeps it:

```bash
# The formula from the old tap (or: brew uninstall synaptik)
brew uninstall bublex
brew untap <old tap>           # see `brew tap`
brew tap aseelert/bublex https://github.com/aseelert/bublex.git
brew trust --formula aseelert/bublex/bublex
brew install bublex
bublex start
```

**The Mac app** is not part of Homebrew. If you use it, build it from a clone (see [The Bublex Mac app](install-macos.md#the-bublex-mac-app)).

**If something goes wrong,** the script prints the exact commands to go back. In short: `git checkout -f pre-github-move-<date>`, restore the remote with `git remote remove origin && git remote rename old-origin origin`, and copy `notes.db` back from the backup folder only if the database itself is damaged.

## Coming from Synaptik

Synaptik is now called **Bublex**. Your data, settings and AI clients keep working, and most of the move happens by itself.

### Step by step

Run these in Terminal, one block after the other. Change the first line to your folder.

**1. Back up the database** (the app may keep running):

```bash
cd ~/GitHub/<your checkout>
mkdir -p ~/bublex-migration-backup
sqlite3 database/structured/notes.db \
  ".backup '$HOME/bublex-migration-backup/notes.db'"
```

**2. Get the new version and install what changed:**

```bash
git pull
./scripts/bublex.sh setup
```

**3. Restart.** This also moves `~/.synaptik` to `~/.bublex` (a rename, nothing is copied or deleted) and leaves a link at the old name:

```bash
./scripts/bublex.sh restart
```

To keep using `~/.synaptik`, start with `BUBLEX_MIGRATE_DIRS=0 ./scripts/bublex.sh restart` instead.

**4. Check:**

```bash
curl -s localhost:8000/api/admin/version
curl -s localhost:8000/api/index/health
```

Open the app and reload once (⌘⇧R). Your accounts, notes and settings are there; browser settings such as the layout and filters are carried over by themselves.

**5. Mac app** (only if you use it, needs Xcode). This installs `Bublex.app`, quits the old app and removes `/Applications/Synaptik.app`. No data is deleted.

```bash
./macos-menu-app/quick-build.sh --install
```

On the first start it takes over your preferences and the login item; if macOS asks, allow it under System Settings → General → Login Items. `~/Library/Application Support/Synaptik` is renamed to `Bublex`, with a link at the old path.

**6. AI clients** (optional, the old names keep working). For Claude Code, add the server again under the new name:

```bash
claude mcp remove synaptik --scope user
claude mcp add --transport http --scope user \
  bublex http://localhost:8000/mcp \
  --header "Authorization: Bearer <your token>"
```

Copy the exact command with your token from **Settings → MCP**. For Claude Desktop and Bob Shell, copy the new configuration from the same page (the server key is now `bublex`) and restart the client.

**7. Your own scripts and aliases** (optional): replace `./scripts/synaptik.sh` with `./scripts/bublex.sh` and `SYNAPTIK_` with `BUBLEX_`. To find them:

```bash
grep -rn "synaptik.sh\|SYNAPTIK_" ~/.zshrc ~/.bashrc ~/.config 2>/dev/null
```

**If something goes wrong:** stop Bublex, put the database copy back, start again.

```bash
./scripts/bublex.sh stop
cp ~/bublex-migration-backup/notes.db database/structured/notes.db
./scripts/bublex.sh start
```

### What happens automatically

| What | Before | Now | How it is handled |
|---|---|---|---|
| Data folder | `~/.synaptik` | `~/.bublex` | On the first start the folder is **renamed** (never copied) and a link stays at the old path. If renaming is not possible, the old folder stays in use and the log says why. |
| Config folder | `~/.config/synaptik` | `~/.config/bublex` | Same rule. |
| Environment variables | `SYNAPTIK_*` | `BUBLEX_*` | Both are read; `BUBLEX_*` wins when both are set. |
| Start script | `scripts/synaptik.sh` | `scripts/bublex.sh` | The old script stays as a small wrapper that prints a notice and runs the new one. |
| MCP server name | `synaptik` | `bublex` | The address `/mcp` did not change, so client setups keep working. |
| MCP tool names | `synaptik_*` | `bublex_*` | Old names still work as hidden aliases. The assistant's saved tool selection is mapped to the new names. |
| Account export files | `.synaptik-account` | `.bublex-account` | Import accepts both. |
| Calendar files | `synaptik-activity-<id>.ics` | `bublex-activity-<id>.ics` | Only the file name changes; event ids stay, so your calendar shows no duplicates. |
| Markers in notes and playbooks | `synaptik:audit`, `synaptik-change`, `synaptik-form` | `bublex:audit`, `bublex-change`, `bublex-form` | Both are read; new ones use the new name. |
| Saved secrets | keychain entry `synaptik` | unchanged | Kept on purpose, so saved tokens keep working. |

### Homebrew

The formula is now `bublex`; it installs the `bublex` command and keeps `synaptik` as an alias. The old formula is deprecated:

```bash
brew uninstall synaptik
brew tap aseelert/bublex https://github.com/aseelert/bublex.git
brew trust --formula aseelert/bublex/bublex
brew install bublex
```

The data folder `~/Library/Application Support/Synaptik` is found by the new formula and moved on the first start.

### When convenient

- **AI clients** (Claude Code, Claude Desktop, Bob Shell, others): the old tool names keep working. When you next edit a client setup, use the new names, for example `bublex_find` and `bublex_get_note` in an allow list, then reconnect the client so it loads the new tool list.
- **Shell aliases and scripts:** switch to `./scripts/bublex.sh` and `BUBLEX_*` when you touch them.

When everything works, **Settings → MCP** shows the server as `bublex` and tools starting with `bublex_`. More about the tools is in [MCP service](../features/mcp-service.md).
