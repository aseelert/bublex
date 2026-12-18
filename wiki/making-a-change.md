# Making a change

**Run.** [bublex.sh](../scripts/bublex.sh): `./scripts/bublex.sh setup` once, then `start|stop|restart|status|logs`. Backend on :8000, frontend dev server on :5173. A demo instance with example data runs on other ports: `scripts/demo/run_demo.sh fresh` (see [run_demo.sh](../scripts/demo/run_demo.sh)).

**Test.**
```bash
cd backend && ./venv/bin/python -m pytest -q
cd frontend && npx tsc --noEmit -p . && npx vitest run && npm run build
```
Revert `frontend/dist` after a build. Tests use temporary databases, never `database/`. [CI](../.github/workflows/ci.yml) runs the same.

**Checklist.** [CLAUDE.md](../CLAUDE.md) section 1: every change checks REST, frontend client, MCP tools, docs, changelog (`docs/changelog.md`, `[Unreleased]`), migration, flag, tests, demo seed. Prefer no schema change; if needed add a numbered migration and extend `test_legacy_upgrade.py`. Docs build: `mkdocs build --strict`.

**Ship.** Feature branch from `main`, explicit `git add` paths, one PR per change. Releases are cut only on the owner's word (Homebrew follows tags). See [contributing.md](../docs/contributing.md).

## Sources
- scripts/bublex.sh
- scripts/demo/run_demo.sh
- .github/workflows/ci.yml
- CLAUDE.md
- docs/contributing.md
- docs/changelog.md
