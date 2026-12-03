# Checks before saying "done"

The owner reads only the final message. A change is done when it works, is checked, documented and (when asked) live.

1. **Parity checklist** from `CLAUDE.md` section 1: REST, frontend client and types, MCP tools, docs, changelog, migration, flag, tests, demo seed, other consumers. Answer every line in the final message.
2. **Tests**
   - Backend: `cd backend && ./venv/bin/python -m pytest -q` (full suite, about 5 minutes). Capture the result and check it says `passed` with no `failed`; never pipe it into `tail` before a push or merge.
   - Frontend: `cd frontend && npx tsc --noEmit -p . && npx vitest run`, and `npm run build` (then revert `frontend/dist`: `git checkout -- frontend/dist && git clean -fdq frontend/dist`).
   - Docs: `mkdocs build --strict` (venv: `python3 -m venv /tmp/docsvenv && /tmp/docsvenv/bin/pip install -r docs/requirements.txt`).
   - Public safety: `python3 scripts/release/check_public.py` must report no findings.
3. **Look at it.** Run the change in a browser (Playwright, see `screenshots.md`) on the example data, light and dark, 1280 and 1600 px. Check for overlap with bounding boxes, not only by eye:
   ```js
   // two elements overlap when their rectangles intersect
   const a = await el1.boundingBox(), b = await el2.boundingBox();
   const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
   ```
   **Mac app and browser must behave the same (owner's rule).** Both load the same frontend, but the Mac app (WKWebView) keeps its own localStorage, so a setting saved by an older version can hide a new feature in one of them (03.12.2026: stack-by-drag and the date groups worked in the app, not in the browser, because the browser still had the notes order *Custom*). For every UI change, check twice in Playwright: as a browser and as the Mac app (a user agent containing `BublexApp/`, which sets `data-native-app="mac"`), each with a fresh profile **and** with old saved values (`notesSortOrder` custom/updated, `app-layout` insights, `globalFilters`/`accountFilters`). A new feature must not depend on a saved per-window setting; if it does, migrate the saved value once (see `initialSort` in `utils/notes/noteStacks.ts`). Say in the final message that both were checked.
4. **Data safety.** Never run tests, scripts or migrations against the real database in `database/`; tests use temp databases. Never call write endpoints of the running app on :8000 to test something; use the demo instance (`scripts/demo/run_demo.sh fresh`, ports 8100/5273).
5. **Migrations** are additive and idempotent. The running backend auto-reloads and applies a new migration as soon as the file is saved, so take a database backup before a round with migrations.
6. **Final message** ends with: merged or not, active in the running app or not, and the exact next step; plus a short summary of what changed, in plain words. Decisions the owner must take are asked as choices, not buried in text.
