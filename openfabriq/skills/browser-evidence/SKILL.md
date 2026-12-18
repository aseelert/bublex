---
name: browser-evidence
description: How to check a visible Bublex change in a real browser on the demo data, and how to show screenshots as proof in the pull request. Use when a change shows in the app (a page, a button, a layout) or when you review one.
compatibility: "Needs agent-browser and Playwright's headless Chrome; the engine's Docker image has both."
---

# Browser evidence

A change people can see is proven in a browser, on the fictional demo data, never on real data.

## Run a check

One call per check: it starts the demo instance, runs your steps, then stops it.

```sh
sh openfabriq/skills/browser-evidence/scripts/demo-check.sh "open http://127.0.0.1:5273/" "set viewport 1280 900" "snapshot -i" "screenshot evidence/<issue>/<name>.png"
```

Each step is one `agent-browser` command without its name: `open <url>`, `snapshot -i`, `set viewport 1600 900`, `click <ref>`, `fill <ref> <text>`, `eval <js>`, `screenshot <path>`. Run `agent-browser --help` once if unsure. `EMPTY=1` before `sh` starts an empty instance, for empty states.

- Check layouts at 1280 and 1600 px width, as `.claude/rules/design.md` asks; for overlap, compare bounding boxes with `eval` (`.claude/rules/checks.md` has the snippet), not only by eye.
- Dark mode: `eval document.documentElement.dataset.theme='dark'` before the screenshot, if the page uses it.
- If the demo or the browser does not start, stop the browser part there: say so in the pull request with the error, and never present a criterion as checked.

## Screenshots as proof
- Implementer: one screenshot per visible acceptance criterion, committed in `evidence/<issue>/`, shown in the description under the criterion, linked by commit: `![Settings page](https://github.com/aseelert/bublex/blob/<commit-sha>/evidence/<issue>/settings.png?raw=true)`. The owner deletes `evidence/` before merging if not wanted.
- Reviewer: commit nothing; run the same steps and say per criterion whether the browser agrees with the screenshots.
- Never docs screenshots here: `docs/assets/screenshots/` is made with `scripts/demo/run_demo.sh screenshots` (`.claude/rules/screenshots.md`); say in the description when one needs to be retaken.
