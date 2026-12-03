# Homebrew packaging for Bublex

Status: the formula was installed for real with `brew install --build-from-source` from a local test
tap (see "Testing locally"), including start, backup, upgrade with a new migration and uninstall. It is
**published**: the Bublex repository is its own tap. The formula lives at `Formula/bublex.rb` in the
repository root (Homebrew looks there), and users add it with
`brew tap aseelert/bublex https://github.com/aseelert/bublex.git`. On each release, push the tag `vX.Y.Z` of the
release commit: `.github/workflows/release.yml` checks the versions, writes the GitHub release from the changelog
and sets `tag:` and `revision:` in `Formula/bublex.rb` in a follow-up commit on `main` (helper:
`scripts/release/finish_release.py`). Not proven yet: see "Not verified".

Files:

- `../../Formula/bublex.rb`: the formula (`class Bublex < Formula`), at the repository root so the repository
  works as a tap. There is deliberately no second copy.
- `synaptik.rb`: the old formula, kept so `brew upgrade synaptik` still works. It is deprecated (`deprecate!`) and points to
  `bublex`; both formulas install the same wrapper and conflict with each other (`conflicts_with`).
  `bublex` also installs a `synaptik` alias command. Move over with `brew uninstall synaptik && brew install bublex`;
  the data folder (`~/Library/Application Support/Synaptik`) is found automatically (see `docs/getting-started/migrate-from-synaptik.md`).
- `bublex-wrapper.sh`: becomes `bin/bublex`. Sets `BUBLEX_INSTALL=homebrew`, maps the data
  folder to `DATABASE_URL`, `MILVUS_DATA_PATH`, `BACKUP_DIR`, `BUBLEX_RUN_DIR`, `BUBLEX_LOG_DIR`, and
  adds `backup-before-upgrade`, `upgrade`, `data-dir` and `foreground`. All other commands go to
  `scripts/bublex.sh`.
- `post-install.sh`: builds the Python virtualenv (pinned `backend/requirements.txt`) and the frontend
  (`npm ci`, `npm run build`) after the files are installed.
- `local-test.sh`: maintainer helper that makes the local test tap and a temporary copy of the formula
  (never used by users).

## How the install works

- Code goes into `libexec` of the Homebrew prefix (`/opt/homebrew/Cellar/bublex/<version>/libexec`).
  Data does not: `BUBLEX_DATA_DIR`, default `~/Library/Application Support/Bublex`, holds the
  SQLite database, the Milvus Lite index, backups, run files and logs. `brew upgrade` and
  `brew uninstall` never touch it. Nothing is written into the prefix while the app runs.
- The virtualenv and the frontend are built in `post_install_steps`, not in `install`. Reason found in
  the real install: right after `install`, Homebrew rewrites the install names of every library in the
  keg. That fails for the libraries that ship inside pip wheels (Pillow: "Updated load commands do not
  fit in the header") and `brew install` exits with an error although everything was built. The
  post-install steps run after that rewrite and are not touched by it.
- `bin/bublex` is generated with `write_env_script`: `BUBLEX_INSTALL=homebrew`,
  `BUBLEX_APP_DIR`, `APP_GIT_COMMIT` (short commit of the tag, also baked into the built frontend)
  and `APP_GIT_BRANCH=release`. `/api/admin/version` shows that commit, `/api/admin/update-check`
  reports `install_method: homebrew`.
- In a brew install `scripts/bublex.sh` never installs anything: `setup` only verifies the
  environment and says `brew reinstall bublex` when it is broken. The frontend is served from the built
  `frontend/dist` with `vite preview` (`BUBLEX_FRONTEND_MODE=preview`, the default for brew); the
  backend runs without auto-reload. A git checkout keeps the Vite dev server and `--reload`.
- Dependencies: `node`, `python@3.11`, `sqlite` (the backup uses the `sqlite3` command) and `ollama`
  (recommended; skip it with `brew install --without-ollama bublex` if you run the Ollama app). `git`
  is not declared: `brew audit` rejects it because Homebrew itself needs it. Ollama models are never
  pulled for you.
- A backup of SQLite and Milvus must happen before every upgrade. `bublex upgrade` does it and then
  runs `brew upgrade bublex`. The backup is refused while the backend runs (a live copy of the Milvus
  Lite file can be torn), and a refused backup leaves no folder behind. A plain `brew upgrade` cannot
  run a hook, so the caveats say so.
- `brew services start bublex` runs `bublex foreground` (starts both services, stays in the
  foreground, stops them on SIGTERM), because launchd needs a process that stays.

## Building the tap (maintainer)

The tap and the source live on GitHub (`github.com/aseelert`).

1. The Bublex repository is the tap: the formula is `Formula/bublex.rb` in its root (no separate `homebrew-bublex` repository).
2. Tag a release in the app repository (`github.com/aseelert/bublex`),
   e.g. `v1.0.0`, and note the full commit of the tag (`git rev-parse v1.0.0`).
3. In `Formula/bublex.rb` set `tag:` and `revision:` in the `url` (a git url, so no
   tarball and no `sha256`), and check `homepage` and `desc`. Keep the `.git` suffix of the url: Homebrew
   only chooses its git download for https urls that end in `.git`.
4. Users run:
   `brew tap aseelert/bublex https://github.com/aseelert/bublex.git && brew install bublex`
   Homebrew 6 and later also asks you to trust a tap that is not an official one
   ([Tap Trust](https://docs.brew.sh/Tap-Trust)): `brew trust --formula aseelert/bublex/bublex`. This was
   not tried against the published tap (see "Not verified").

## Releasing a new version

1. Tag the release and note the full commit.
2. Update `tag:` and `revision:` in the tap, commit and push.
3. Users run `bublex stop`, then `bublex upgrade`, then `bublex start`. If the release contains
   database migrations they run at that start.

## Testing locally

Everything below runs without a published release. The committed formula cannot be installed before its tag exists, so the helper installs a
temporary **copy** whose `url` points at a local git repository. The committed formula is not changed
and a test (`test_homebrew_packaging.py`) guards its github.com url.

```bash
# 1. static checks on the committed formula (needs the formula in a tap, here a throwaway one)
ruby -c Formula/bublex.rb
brew tap-new --no-git local/bublex-test
cp Formula/bublex.rb "$(brew --repository)/Library/Taps/local/homebrew-bublex-test/Formula/"
brew style local/bublex-test/bublex
brew audit --strict --new local/bublex-test/bublex

# 2. commit your changes, then make the local source repository, a tag and the test copy of the formula
#    (use a NEW tag name every time: Homebrew caches the tag of a git url and refuses a moved tag)
packaging/homebrew/local-test.sh /tmp/bublex-brewtest v1.0.0

# 3. install it for real. --ignore-dependencies keeps Homebrew from upgrading your other formulae
#    (an install upgrades outdated dependencies such as node and python@3.11); only use it when
#    node, python@3.11 and sqlite are already installed
brew install --verbose --ignore-dependencies --build-from-source --without-ollama local/bublex-test/bublex

# 4. use it with a throwaway data folder and other ports (never your real ones)
export BUBLEX_DATA_DIR=/tmp/bublex-brewdata BACKEND_PORT=8121 FRONTEND_PORT=5181
bublex setup && bublex start
curl -s localhost:8121/api/admin/version            # git_commit = the tag's commit, git_branch = release
curl -s localhost:8121/api/admin/update-check       # install_method = homebrew
curl -s localhost:8121/api/admin/migrations         # state = ok
bublex status --json
bublex backup-before-upgrade                      # refused while running ...
bublex stop && bublex backup-before-upgrade     # ... writes notes.db and milvus_data after the stop

# 5. upgrade: commit something (for example a new migration) in /tmp/bublex-brewtest/src, tag it
packaging/homebrew/local-test.sh /tmp/bublex-brewtest v1.0.1
brew upgrade --dry-run bublex                     # shows 1.0.0 -> 1.0.1
brew uninstall bublex && brew install --ignore-dependencies --build-from-source --without-ollama local/bublex-test/bublex
bublex start                                      # the new migration runs here, the data is still there

# 6. clean up
bublex stop
brew uninstall bublex
brew untap local/bublex-test
rm -rf /tmp/bublex-brewtest /tmp/bublex-brewdata
```

The `OLLAMA_BASE_URL` environment variable does not keep a test instance away from a running Ollama (the
app reads the address from its settings in the database). If the test instance must not call your
Ollama, change it with `PUT /api/ai-settings` (`{"ollama_base_url": "http://127.0.0.1:9"}`), and again
after loading a starter database (the starter replaces the settings). To test only the wrapper:

```bash
BUBLEX_DATA_DIR=/tmp/bublex-test packaging/homebrew/bublex-wrapper.sh backup-before-upgrade
```

## What the real install found (and what was fixed)

| Problem | Fix |
|---|---|
| `brew install` exited 1: "Failed changing dylib ID of PIL/.dylibs/libpng16.16.dylib" | pip and npm moved from `install` to `post_install_steps` (`post-install.sh`) |
| `Failed to execute: python3.11` / `npm` not found when dependencies are not on the build `PATH` | the paths are explicit (`/opt/homebrew/opt/python@3.11/bin/python3.11`, `.../opt/node/bin`) |
| A local `file://` url was downloaded as an empty file, not cloned | Homebrew only detects git for https urls ending in `.git`; the test copy adds `using: :git` (the committed `https://...git` url needs nothing) |
| `brew audit --strict`: "Don't use 'git' as a dependency" | `depends_on "git"` removed |
| `brew audit --strict`: dependency/component order, `license` before `head`, unused variable | fixed in the formula |
| Application logs were written into the prefix (`<code>/logs`) | new `BUBLEX_LOG_DIR` (default unchanged), set by the wrapper to `<data folder>/logs` |
| The runtime would install packages into the prefix and run the Vite dev server with a file watcher | in a brew install `bublex.sh` verifies only, serves `frontend/dist` with `vite preview` and runs the backend without `--reload` |
| A refused `backup-before-upgrade` left a half-filled folder with only the SQLite file | the running-backend check happens first, before anything is written; the probe bypasses proxies |
| The service block ran `bublex start backend` (no UI), which starts a background process and exits, while launchd expects a process that stays | `bublex foreground` starts both services, stays and stops them on SIGTERM |
| The update card of a brew install showed `git pull` steps for the Cellar folder | `update_check` shows `bublex upgrade` / `bublex restart` for a brew install |

## Expected audit result

`brew style` and `brew audit --strict --new` on the committed formula are clean. A private tap formula
with placeholder `tag`/`revision` and `license :cannot_represent` is not suitable for homebrew-core
(that is not the goal). `brew audit --online` was not run: it needs the real host.

## Not verified

- Anything against the published tap: `brew tap aseelert/bublex`, cloning the
  source with a real tag and revision, tap trust (`brew trust`) for the published tap.
- `brew services start|stop bublex` with launchd (the generated plist is valid, the `foreground` command
  was run by hand and stopped with SIGTERM, but launchd itself was not used).
- `brew test bublex`: Homebrew refuses to run it while dependencies of node and python are outdated
  (it asks for them to be installed first, and the test machine must not upgrade other formulae). The
  commands of the `test do` block were run by hand and pass.
- `brew upgrade bublex` itself: it would upgrade 17 outdated dependencies, so the upgrade was done as
  uninstall plus install of the next tag (the dry run showed `1.0.0 -> 1.0.1`). `bublex upgrade`
  (backup, then `brew upgrade`) was therefore only run up to the backup.
- The ollama dependency with its default (`:recommended`): the install used `--without-ollama`, so
  the `ollama` formula was not installed here.
- The optional menu bar cask (`brew install --cask bublex-menu`): out of scope. It needs a signed and
  notarized app build. The menu bar app itself was not run against a Homebrew install; the
  `bublex status --json` it reads works.
- Embeddings: the test instance was kept away from Ollama, so notes were loaded but not vectorised; the
  Milvus backup was a real but nearly empty index.
- Intel Macs and Linux (Homebrew on Linux).
- The wrapper copies the Milvus folder with `cp -R` and does not encrypt (the in-app update path does,
  when backup encryption is on).
