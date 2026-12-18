---
name: bublex-rules
description: Which rules of CLAUDE.md and .claude/rules/ apply when an agent of the factory works on Bublex, and which are for the owner's interactive sessions only. Read before the first change.
---

# Bublex rules in the factory

CLAUDE.md and `.claude/rules/` are written for interactive sessions on the owner's Mac. In the factory you work in a fresh checkout in a Linux container, and the engine, not you, talks to GitHub.

## Apply as written
- Section 1, the parity checklist: answer every line in the pull request description.
- Section 2, database changes: avoid them; if one is needed, the numbered migration, `registry.py`, the ORM model, `test_legacy_upgrade.py` and the changelog line, all of it. Take the next free number on main.
- Section 3: state schema change, flag, migration, even when "no".
- Section 7 product rules and section 9 (the free note limit and licence check): never weaken them. A task that seems to need it goes to `needs-human`.
- `.claude/rules/design.md`: the UI rules (AiBubbles, AiModelPill, no overlap, `ACCOUNT_NAME_CLASS`, German dates, ModalDialog and Undo).
- `.claude/rules/feature-docs.md`: how a feature is documented.
- Only fictional names in code, tests, docs and screenshots (Acme Retail, Bluefield Energy, Harbor Insurance, Alex Morgan, Priya Nair).

## Not in the factory
- Section 4 (deploy, restart, `git pull` in the main checkout), section 5 (worktrees, symlinks; your checkout is already isolated), pushing and opening the pull request yourself: the engine does that.
- `./scripts/bublex.sh start|restart|setup`: the checkout is prepared by the factory's setup; the real instance on ports 8000/5173 is not reachable and must never be used.
- `mkdocs build --strict`: no docs virtualenv in the factory. Check new links and the `mkdocs.yml` nav by reading them, and say in "Not verified" that the strict build did not run.
- Mac app checks (`macos-menu-app/`, WKWebView): say "not verified" when relevant.
- Ollama: not available. AI features are checked with tests that mock the model, as the existing tests do.
- Rebuilding `frontend/dist`: never in a feature pull request.
