# Screenshots

- **Only fictional example data.** Never take a screenshot of the owner's own database, and never put real customer, colleague or employer names in images, docs, tests or code.
- Use the demo instance: `scripts/demo/run_demo.sh fresh` (own backend on 8100, frontend on 5273, data in a temp folder, `HOME` redirected; the default ports 8000/5173 are refused). It seeds `scripts/demo/seed_example.py` (28 accounts, 160+ notes, activities, opportunities, attachments), the same data as the *Example* starter database.
- Take the documentation screenshots with `scripts/demo/run_demo.sh screenshots` (all) or `--only <name part>`. They are written to `docs/assets/screenshots/` and listed in `manifest.json` (title, docs page, layout, mode). Add a new feature's screenshot to `scripts/demo/screenshots.mjs` and the manifest, not as a one-off file.
- Viewport 1440×900 at `deviceScaleFactor: 2` for images people will see; 1 for quick checks only you look at.
- Take light and, for main pages, dark mode. Wait until the bubbles are gone before the shot.
- Stop the demo afterwards: `scripts/demo/run_demo.sh stop`.
- If a new entity or field makes a screenshot look empty, extend the seed (`scripts/demo/_example_*.py`) and rebuild the Example starter (`scripts/demo/build_starter_dbs.sh example`).
