# Install with Homebrew (beta)

!!! warning "Beta: not the recommended way"
    The tested way to install Bublex is `git clone`, as described in [Install on macOS](install-macos.md). Updates, the help pages and the Mac app assume a clone. Use the Homebrew package only if you want to try it and can live with rough edges. If anything goes wrong, a clone install always works, and it can use the same data folder.

    The Bublex repository is its own tap (`Formula/bublex.rb`, always pointing at the newest release). Before publishing, the formula was installed from source, started, checked and uninstalled on Apple Silicon with Homebrew 7 and a throwaway data folder. Not confirmed yet: `brew services`, `brew test`, Intel Macs.

## Install

```bash
brew tap aseelert/bublex https://github.com/aseelert/bublex.git
brew trust --formula aseelert/bublex/bublex   # Homebrew 6+ asks you to trust a tap that is not official
brew install bublex
bublex start
```

Then open <http://localhost:5173> (or run `bublex open`).

- The install builds a Python 3.11 environment with the exact package versions Bublex needs and builds the web interface. It takes a minute or two and about 1 GB in the Homebrew folder.
- Already running the Ollama app? Install with `brew install --without-ollama bublex`.
- AI models are not downloaded for you: run `ollama pull llama3.2` and `ollama pull mxbai-embed-large`.
- `bublex setup` is not needed after a Homebrew install; it only checks that everything is in place. If the check fails, run `brew reinstall bublex`.
- If your network only allows Homebrew mirrors, set `HOMEBREW_BOTTLE_DOMAIN` and `HOMEBREW_API_DOMAIN` first.

## Commands

| Command | What it does |
|---|---|
| `bublex start`, `stop`, `restart`, `status [--json]`, `logs`, `open` | The same as `./scripts/bublex.sh`; add `backend` or `frontend` to act on one part. |
| `bublex data-dir` | Shows where your data lives. |
| `bublex backup-before-upgrade` | Backs up the database and the search index and shows where. |
| `bublex upgrade` | Backup first, then `brew upgrade bublex`. |
| `brew services start bublex` | Starts Bublex at login (not tested yet). |

The ports are the usual ones (backend 8000, web interface 5173). Set `BACKEND_PORT` and `FRONTEND_PORT` to use others.

## Where your data lives

Your data is kept **outside** Homebrew, so `brew upgrade` and `brew uninstall` never remove it.

| What | Location |
|---|---|
| Data folder | `~/Library/Application Support/Bublex` (change with `BUBLEX_DATA_DIR`) |
| Notes database | `<data folder>/structured/notes.db` |
| Search index | `<data folder>/unstructured/milvus_data` |
| Backups | `<data folder>/backups` |
| Backups before an update | `<data folder>/backups/pre-update/<date_time>_<version>/` |
| Logs | `<data folder>/logs` |

Delete the data folder yourself only if you really want the data gone.

## Update

Bublex tells you when a new release is out: **Settings → Admin → Updates** and the bell show *Bublex X.Y.Z is available*. The check looks only at the release tags of the public repository, once a day, and sends nothing about your data. Updating itself always happens in the terminal:

New versions can change the database when they start, so always back up first. The search index can only be copied while Bublex is stopped, so the backup refuses to run while the backend runs.

```bash
bublex stop
bublex upgrade      # backup first, then brew upgrade
bublex start        # database updates run now
```

If the backup fails, nothing is upgraded. A plain `brew upgrade bublex` makes **no** backup; run `bublex backup-before-upgrade` first if you use it.

**To go back:** stop Bublex and copy `notes.db` and `milvus_data` from the backup folder into the data folder.

## The Mac app

Homebrew installs Bublex itself, not the Mac app. A cask for the app needs a signed build and is not available. Build the app from a clone as described in [Install on macOS](install-macos.md#the-bublex-mac-app). The app expects a clone folder; using it with a Homebrew install has not been tested.

## For maintainers: test the formula locally

The committed formula points at a release tag. To test it without a release, a script builds a local git repository with a tag and installs a **copy** of the formula that points at it:

```bash
ruby -c Formula/bublex.rb
brew tap-new --no-git local/bublex-test
cp Formula/bublex.rb "$(brew --repository)/Library/Taps/local/homebrew-bublex-test/Formula/"
brew style local/bublex-test/bublex
brew audit --strict --new local/bublex-test/bublex

# commit your changes first; use a new tag name on every run
packaging/homebrew/local-test.sh /tmp/bublex-brewtest v1.0.0

# --ignore-dependencies keeps Homebrew from upgrading your other formulae
brew install --verbose --ignore-dependencies --build-from-source --without-ollama local/bublex-test/bublex

export BUBLEX_DATA_DIR=/tmp/bublex-brewdata BACKEND_PORT=8121 FRONTEND_PORT=5181
bublex start
curl -s localhost:8121/api/admin/version
bublex stop && bublex backup-before-upgrade

# clean up
brew uninstall bublex
brew untap local/bublex-test
rm -rf /tmp/bublex-brewtest /tmp/bublex-brewdata
```

What was tested this way (Homebrew 7, Apple Silicon, a throwaway data folder): `brew style` and `brew audit --strict --new` without findings; install from source; `setup`, `start`, `status --json`, `stop`; all database updates applied; the example data loads; the backup is refused while the backend runs and works after `bublex stop`; an upgrade to a newer tag with a database change keeps notes and accounts; `brew uninstall` leaves the data folder unchanged. Not tested: `brew services`, `brew test`, Intel Macs, and the Mac app against a Homebrew install. The full procedure is in `packaging/homebrew/README.md`.
