## What and why

## How it was checked

- [ ] Backend tests pass (`cd backend && ./venv/bin/python -m pytest`)
- [ ] Frontend type check and tests pass (`cd frontend && npx tsc --noEmit -p . && npx vitest run`)
- [ ] Docs and `docs/changelog.md` updated for anything users will notice
- [ ] REST API, frontend client/types and **MCP tools** kept in step (new entity, field or filter reachable from MCP), or "not applicable" explained below
- [ ] Database change? A numbered migration in `backend/app/migrations/scripts/`, existing data kept, `test_legacy_upgrade.py` extended
- [ ] Feature flag decision stated (added in `backend/app/features.py`, or why not)
- [ ] Active after merge: what has to be pulled/restarted is stated below (backend restart, MCP client reconnect, dist rebuild)
- [ ] No customer data in code, tests, docs or screenshots

## Schema / flag / migration / MCP / activation

<!-- one line each: schema change? flag? migration number? MCP tools touched? what must be restarted? -->
