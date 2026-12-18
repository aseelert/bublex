# Bublex backlog

State: 18.12.2026, `main` on GitHub at `bde7ce9`, last release v2.4.0. Bugs and enhancements have a GitHub issue; chores and decisions live only in this file. Issues labelled `factory` are picked up by the factory agents (see `docs/factory.md`).

- **Type** follows the issue labels: `bug`, `enhancement`, `documentation`, plus `chore` and `decision` for things that are not code.
- **Size**: S = up to half a day, M = 1 to 3 days, L = a week or more. Sizes are estimates.
- An item is done when the checklist in `CLAUDE.md` section 1 is answered and the change is live.

## Now: make it live

| Id | Item | Type | Size | State and next step |
|---|---|---|---|---|
| B-04 | Update the running app | chore | S | It runs `bb43411`; `main` now has the second factor, one AI switch, the optional vector store, the wiki and Mac app changes. Backup, `git pull`, `./scripts/bublex.sh setup` (new packages `pyotp`, `segno`), then `./scripts/bublex.sh restart`. |
| B-25 | Install the ready-made Mac app 2.2 | chore | S | `./macos-menu-app/quick-build.sh --prebuilt` (quits the running app). Then check one real notification (#105) and **Not signed in** with Require login on (#104). |
| B-26 | Obsidian knows the wiki vault | chore | S | In Obsidian use *Open folder as vault* once for the wiki folder; then **Open in Obsidian** works (#102). |
| B-05 | First wiki sync in your own app | chore | S | **Sync now** builds the index for search by meaning. It creates no notes. |
| B-27 | Release 2.5.0 | decision | S | `[Unreleased]` holds 15 closed issues since v2.4.0. Homebrew users get them only with a release: say "release" when wanted (CLAUDE.md section 8). |

## Next: worth building

| Id | Item | Type | Size | Why and what |
|---|---|---|---|---|
| B-28 [#113](https://github.com/aseelert/bublex/issues/113) | Claude, GPT or a remote server as the AI model | enhancement | L | For hosts without a local model (a NAS). Changes the local-first rule; opt-in, sensitive notes never sent. |
| B-29 [#109](https://github.com/aseelert/bublex/issues/109) | Mac app Sign In asks for the authenticator code | enhancement | S to M | The Mac app's sign-in to another machine cannot ask for the second factor yet. Swift change, then rebuild the ready-made app in its own PR. |
| B-16 [#103](https://github.com/aseelert/bublex/issues/103) | Container: Podman and network shares | documentation | M | The Synology DS918+ run is done and documented. Left: Podman (both Podman machines on the test Mac are broken; a new one is a 1 GB download) and data or backups on an SMB/NFS share. |
| B-30 | Factory issues #116 to #123 | bug / enhancement | S each | Settings and LinkedIn bugs found by the factory session; its agents work on them (labels `openfabriq:working`, `needs-human`, `needs-info`). |

## Later: decide first

| Id | Item | Type | Size | The decision |
|---|---|---|---|---|
| B-18 | One Mac app with everything inside | decision | L | Python and the web interface inside the app, signed and notarised. Needs an Apple Developer account; Ollama stays a separate install. 1 to 2 weeks. An Apple-signed app would also allow time-sensitive notifications. |
| B-19 | App for Windows and Linux | decision | L | A shell around the same web interface (Tauri or Electron). 3 to 5 weeks. |
| B-21 | Publish the container image | decision | S | Built locally only so far (also on the Synology). Publishing to a registry needs your yes. |
| B-22 | Sponsor prices and the rule for tier changes | decision | S | Write down: issued tokens stay valid; when a price rises, the old threshold stays for existing sponsors. Decide whether the lifetime plan is an early-supporter offer. |
| B-23 | Free tokens for friends and contributors | decision | S | You name the GitHub accounts; they are added on the token page. |
| B-31 | Old databases: three LinkedIn columns | decision | S | The upgrade check (#95) warns that `ai_settings.linkedin_outreach_*` are NOT NULL only on fresh installs. Left as a warning on 18.12.2026; a migration would align them. |

## Done on 18.12.2026

| Issues | What | Pull request |
|---|---|---|
| #93 | Reading the Today digest no longer takes the write lock (flaky "database is locked" tests) | #108 |
| #106, #97, #94, #98 | MilvusClient instead of the old API, read-after-write fixed, one switch for all AI, outside embeddings server (opt-in) | #124 |
| #96, #95, #110 | Second factor (TOTP), upgrade check per release, Podman fixes; Synology run documented | #115 |
| #99, #101, #100 | Bubbler reads the wiki page, pictures in the reader, products and tags open their wiki page | #111 |
| #105, #104, #102 | Mac app notification status, *Not signed in*, Obsidian hint; ready-made app 2.2 | #112, #128 |
| #114 | Run without the vector store (switched off, AI off, or Milvus missing) | #129 |
| (B-01, B-02, B-03, B-06) | Remote-access stack merged, PR #85 closed as already in `main`, branches and worktrees tidied | — |
| (B-20) | "Run without Milvus" became the optional vector store (#114) instead of removing it | #129 |

## Answered, nothing to build

- **Lost password:** three ways are documented in *Security and login* (recovery code, `reset-password`, the file `RESET_PASSWORD`); each also removes the second factor.
- **Lost sponsor token:** the token page gives it again as often as needed, with the same GitHub account.
- **AI on a NAS:** no Ollama on such hosts. Use an Ollama on another computer (`OLLAMA_BASE_URL`), switch AI off, or later an outside model (#113). See the *Synology* part of the container page.
