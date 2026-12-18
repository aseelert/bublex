# Bublex backlog

State: 17.12.2026 (evening), `main` on GitHub at `f9db083`, last release v2.4.0. Bugs and enhancements have a GitHub issue (#93 to #105, created 17.12.2026); chores and decisions live only in this file.

- **Type** follows the issue labels: `bug`, `enhancement`, `documentation`, plus `chore` and `decision` for things that are not code.
- **Size**: S = up to half a day, M = 1 to 3 days, L = a week or more. Sizes are estimates.
- An item is done when the checklist in `CLAUDE.md` section 1 is answered and the change is live.

## Now: finish what is open

| Id | Item | Type | Size | State and next step |
|---|---|---|---|---|
| B-01 | Merge the remote-access stack | enhancement | M | #88 single-port and #89 login are merged (17.12.2026). Still open: #90 container, #91 HTTPS, #92 Mac app for another machine. Merge in this order; retarget each to `main` when the one below is merged. |
| B-02 | Close or finish PR #85 (stop any AI work) | chore | S | Its base branch is already merged (#84) and the stop feature is in `main`. Compare, then close it or retarget what is left. |
| B-03 [#93](https://github.com/aseelert/bublex/issues/93) | Fix the test failure "database is locked" | bug | S | Fixed on the local branch `fix/test-db-locked`, not pushed. Push, open a PR, merge. |
| B-04 | Restart the running app | chore | S | It runs v2.4.0 (`f08ac58`); `main` has the login and single-port mode since. Backup, `git pull`, then `./scripts/bublex.sh restart`. |
| B-05 | First wiki sync in your own app | chore | S | The wiki is connected and found by words. **Sync now** builds the index for search by meaning. It creates no notes. |
| B-06 | Tidy branches and worktrees | chore | S | Five local `backup/pre-rebase-*` branches, `release/v2.4.0`, `docs/round-1215` (PR #81 is closed) and 18 worktrees. Remove what is merged. |

## Next: worth building

| Id | Item | Type | Size | Why and what |
|---|---|---|---|---|
| B-07 [#94](https://github.com/aseelert/bublex/issues/94) | One switch for all AI | enhancement | M | Today there is no way to switch AI off; stopping Ollama only produces errors. A feature flag that hides the AI controls and pauses the index queue. Search by words keeps working. |
| B-08 [#95](https://github.com/aseelert/bublex/issues/95) | Upgrade check for releases | enhancement | M | The upgrade test uses one old snapshot (28.09.2026). Add a snapshot per release and a script that upgrades them and a copy of a real database, then compares schema, integrity and counts. Put it into the release steps. |
| B-09 [#96](https://github.com/aseelert/bublex/issues/96) | Second factor for the login (TOTP) | enhancement | M | Planned with the login, not built. After B-01. |
| B-10 [#97](https://github.com/aseelert/bublex/issues/97) | Find the cause of the Milvus test flake | bug | M | "No chunks found for note" right after an insert when the machine is busy. Cause not proven. |
| B-11 [#98](https://github.com/aseelert/bublex/issues/98) | Other embedding providers | enhancement | M to L | Embeddings run only through Ollama and the vector size is fixed at 1024. Step 1: an OpenAI-compatible embeddings address. Step 2: other vector sizes with a re-index. |
| B-12 [#99](https://github.com/aseelert/bublex/issues/99) | Bubbler reads the wiki page before it answers | enhancement | S | In the test the local model answered from the search passage alone and left out a detail. Tell it to open the page when the passage does not hold the answer. |
| B-13 [#100](https://github.com/aseelert/bublex/issues/100) | Wiki: link products and tags to wiki pages | enhancement | M | The "product bridge": a product pill or tag opens its wiki page. |
| B-14 [#101](https://github.com/aseelert/bublex/issues/101) | Wiki: show pictures in the reader | enhancement | S to M | Pictures are only named today. |
| B-15 [#102](https://github.com/aseelert/bublex/issues/102) | Try "Open in Obsidian" for real | chore | S | Only the link was checked, not a click that opens Obsidian. |
| B-16 [#103](https://github.com/aseelert/bublex/issues/103) | Container: try on Podman and a real NAS | chore | M | Not tried: Podman, Synology, QNAP, a network share. After B-01. |
| B-17 [#104](https://github.com/aseelert/bublex/issues/104) | Mac app with "Require login" on | bug | M | Notifications and quick capture do not work then. Check again after #92. |
| B-24 [#105](https://github.com/aseelert/bublex/issues/105) | Mac app shows no notifications | bug | S to M | No desktop notification appears in daily use, without a login. The backend answers; the cause on the Mac side is not found yet (permission of the ready-made app, items already announced, kinds let through). |

## Later: decide first

| Id | Item | Type | Size | The decision |
|---|---|---|---|---|
| B-18 | One Mac app with everything inside | decision | L | Python and the web interface inside the app, signed and notarised. Needs an Apple Developer account; Ollama stays a separate install. 1 to 2 weeks. |
| B-19 | App for Windows and Linux | decision | L | A shell around the same web interface (Tauri or Electron). 3 to 5 weeks. |
| B-20 | Run without Milvus | decision | L | Milvus is used by search, AI chat context, related notes, the duplicate check, the account brief, the manager report and the wiki index. Recommendation: keep it; decide together with B-07. |
| B-21 | Publish the container image | decision | S | Built locally only so far. Publishing to a registry needs your yes. |
| B-22 | Sponsor prices and the rule for tier changes | decision | S | Write down: issued tokens stay valid; when a price rises, the old threshold stays for existing sponsors. Decide whether the lifetime plan is an early-supporter offer. |
| B-23 | Free tokens for friends and contributors | decision | S | You name the GitHub accounts; they are added on the token page. |

## Answered, nothing to build

- **Lost password:** three ways are documented in *Security and login* (recovery code, `reset-password`, the file `RESET_PASSWORD`). The login is merged (#89); it is live after the next restart (B-04).
- **Lost sponsor token:** the token page gives it again as often as needed, with the same GitHub account.
