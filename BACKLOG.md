# Bublex backlog

State: 18.12.2026 (evening), `main` on GitHub at `bfc2615`, last release v2.4.0. Bugs and enhancements have a GitHub issue; chores and decisions live only in this file. Issues labelled `factory` are picked up by the factory agents (see `docs/factory.md`); browser checks the factory cannot do are done by hand before merging.

- **Type** follows the issue labels: `bug`, `enhancement`, `documentation`, plus `chore` and `decision` for things that are not code.
- **Size**: S = up to half a day, M = 1 to 3 days, L = a week or more. Sizes are estimates.
- An item is done when the checklist in `CLAUDE.md` section 1 is answered and the change is live.

## Now: your steps

| Id | Item | Type | Size | State and next step |
|---|---|---|---|---|
| B-26 | Obsidian knows the wiki vault | chore | S | In Obsidian use *Open folder as vault* once for the wiki folder; then **Open in Obsidian** works (#102). |
| B-05 | Wiki: search by meaning (optional) | chore | S | Only needed for search by meaning: **Sync now** builds that index. The reader and word search work without it. A test sync found 232 pages and no account pages, so it creates no notes. |
| B-27 | Release 2.5.0 | decision | S | `[Unreleased]` holds everything closed since v2.4.0 (30 issues: #93 to #123, #132, #133). Homebrew users get them only with a release: say "release" when wanted (CLAUDE.md section 8). |

## Next: worth building

| Id | Item | Type | Size | Why and what |
|---|---|---|---|---|
| B-32 [#144](https://github.com/aseelert/bublex/issues/144) | Provider API keys into the Keychain / secret store | enhancement | M | Split from #113: keys of the AI providers still live in `~/.bublex/agent_providers.json` (mode 0600). Move them to the secret store with a migration of existing keys. |

## Later: decide first

| Id | Item | Type | Size | The decision |
|---|---|---|---|---|
| B-18 | One Mac app with everything inside | decision | L | Python and the web interface inside the app, signed and notarised. Needs an Apple Developer account; Ollama stays a separate install. 1 to 2 weeks. An Apple-signed app would also allow time-sensitive notifications. |
| B-19 | App for Windows | decision | L | A shell around the same web interface (Tauri or Electron). Linux needs none: Docker and the browser (owner, 18.12.2026). |
| B-21 | Publish the container image | decision | S | Built locally only so far (also on the Synology). Publishing to a registry needs your yes. |
| B-22 | Sponsor prices and the rule for tier changes | decision | S | Write down: issued tokens stay valid; when a price rises, the old threshold stays for existing sponsors. Decide whether the lifetime plan is an early-supporter offer. |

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
| #109 | Mac app Sign In asks for the authenticator code; ready-made app 2.3 | #136, #138 |
| #103, #132, #133 | Container confirmed on Docker, Podman and a Synology; network share and other NAS not needed | #115, #130 |
| — | SQLite 3.40 word index repair, query-count test flake, page "Which way to install" | #134, #139, #137 |
| (B-04, B-25, B-23, B-31) | Live on `main` with Mac app 2.3; free token for `guardiasannio` (Cloudflare); LinkedIn columns stay a warning | — |
| #113 | Claude, GPT or a remote server as the AI model: one default provider, streaming and Stop | #142, #143 |
| #116 to #123 | Factory issues: Databases link, Features links, open-opportunity count, Find a setting inside sections, Goals follows its switch, LinkedIn when off, LinkedIn at 1280 px, service chip room | #146 to #153 |
| — | MCP tool-list cost and switch for admin tools; bell removed from the dock; factory test gate fixed (sandbox HOME for Milvus Lite, three flakes) | #135, #140, #145 |
| (B-20) | "Run without Milvus" became the optional vector store (#114) instead of removing it | #129 |

## Answered, nothing to build

- **Lost password:** three ways are documented in *Security and login* (recovery code, `reset-password`, the file `RESET_PASSWORD`); each also removes the second factor.
- **Lost sponsor token:** the token page gives it again as often as needed, with the same GitHub account.
- **AI on a NAS:** no Ollama on such hosts. Use an Ollama on another computer (`OLLAMA_BASE_URL`), switch AI off, or later an outside model (#113). See the *Synology* part of the container page.
