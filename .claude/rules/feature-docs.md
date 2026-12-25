# Documenting a feature

Every new or changed feature is documented in the same change. The docs read like the manual of a small software company: plain words, short sentences, the user's point of view.

## Where
- The feature's page in `docs/features/` or `docs/settings/`; a new page is added to `mkdocs.yml` nav.
- `README.md` feature table and `docs/index.md` when it is a headline feature.
- `docs/features/mcp-service.md` when MCP tools change.
- `docs/settings/admin.md` when a feature flag is added.
- `docs/changelog.md` under `[Unreleased]` (New features / Small enhancements / Fixes): user-visible behaviour, API, MCP, migration number or `No database change`, flag and its default.

## How a page is built
1. **What it is for**: one or two sentences.
2. **Screenshot** from the example data (`../assets/screenshots/<name>.png`, with alt text).
3. **How to use it**: numbered steps with the exact button and menu names.
4. **Good to know**: limits, what happens to data, how to undo.
5. **For developers / MCP** (short, at the end): endpoints and tool names.

Bigger features get more: a short "why", a walk-through with two or three screenshots, and tips.

## Wording
- No employer names, internal URLs or real people. AI providers are generic: Ollama (local, default), Claude (API URL + key), OpenAI-compatible (URL + key), Bob Shell (optional command-line agent).
- Dates in examples as `DD.MM.YYYY`.
- Run `mkdocs build --strict` before finishing; it fails on broken links and pages missing from the nav.
