# Contributing

Bublex lives on GitHub at **[aseelert/bublex](https://github.com/aseelert/bublex)**. Ideas, bug reports and pull requests are welcome. `main` is the stable line; every change reaches it through a pull request.

## Report a problem or suggest something

1. Open the repository's **Issues** tab and click **New issue**.
2. Pick **Bug report** or **Feature request** and fill in the template.
3. For a bug, say what you did, what you expected and what happened, and add the version shown in **Settings → Admin**. If you paste log lines, remove any customer or personal names first.

From a terminal:

```bash
gh issue create --title "Short summary" --label bug
gh issue list
```

## Change something

```bash
# 1. Start from an up-to-date main
git checkout main && git pull

# 2. One branch per change
git checkout -b fix/short-description      # or feat/..., docs/..., chore/...

# 3. Work, then run the checks
cd backend  && ./venv/bin/python -m pytest && cd ..
cd frontend && npx tsc --noEmit -p . && npx vitest run && cd ..

# 4. Commit only the files you changed and publish the branch
git add <the files you changed>             # avoid "git add -A": stray files slip in
git commit -m "What changed, in one line"
git push -u origin fix/short-description

# 5. Open the pull request against main
gh pr create --base main --fill
```

Working from a fork works the same way: push the branch to your fork and open the pull request against `aseelert/bublex`.

A pull request is ready to merge when:

- the checklist in the pull request template is ticked;
- the docs and `docs/changelog.md` describe what users will notice;
- a change to the database layout, or to a built-in default that is stored in the database, comes with a numbered migration that keeps existing data and user edits (see [Admin](settings/admin.md#database-migrations)), and `python3 scripts/release/check_upgrade.py` upgrades the database of every release without a problem (the *Upgrade check* job runs it on such pull requests);
- nothing in code, tests, docs or screenshots comes from real customers or real people.

!!! note "The built web interface is committed"
    `frontend/dist` is tracked and only rebuilt in dedicated pull requests. Do not include `dist` changes in a feature pull request. If you hit a conflict there, rebuild (`cd frontend && npm run build`) instead of editing the files.

## Server data with React Query (frontend)

New and migrated read paths load their data with **TanStack Query** (`@tanstack/react-query`) instead of `useState` plus `useEffect`. The migration is gradual: old code keeps working next to it. Migrated so far: the account list (`useAccountsQuery`, used by Search and the manager report filters) and the search index health (`useIndexHealthQuery`, used by the Settings card and the reindex banner). The notification feed and the AI activity poller are still their own shared stores.

How to migrate another read path:

1. Add a key to `frontend/src/lib/query/queryKeys.ts`. Keys are typed tuples, general part first (`['accounts', 'list', params]`).
2. Write a small hook in `frontend/src/hooks/queries/` that calls the existing function from `services/api/*.api.ts` in `queryFn`. Do not call axios from the hook.
3. Replace the `useState`/`useEffect` loading code in the component with the hook. Use `data`, `isLoading`, `isError`.
4. Polling: use `refetchInterval` with `pollInterval(...)` from `lib/query/pollInterval.ts`. It follows `utils/health/pollPolicy.ts`: nothing while the tab is hidden, slower after failures.
5. Mutations: after the API call succeeds, call `queryClient.invalidateQueries({ queryKey: queryKeys.<group>.all })` (the shared client lives in `lib/query/queryClient.ts`). Existing mutation functions in `services/api` do this. For an instant UI change, update the cache with `queryClient.setQueryData` first and roll back (or invalidate) on error.
6. Add a vitest test (see `lib/query/query.test.tsx`).

The shared defaults (`queryClient.ts`): no retry (the API client already retries GETs, see `utils/api/requestPolicy.ts`), no refetch on window focus, `staleTime` 30 s. Override per query only with a reason.

## Saved view settings in the browser

The web interface keeps per-device view settings (notes order, layout, collapsed panels, filters) in the browser. Every window (browser, Mac app) has its own copy, so an old saved value could hide a new feature in one of them. All access therefore goes through `frontend/src/utils/storage.ts`: each key is registered with a `version` and an optional `migrate` step that runs once on the first load of a newer version, reads never throw (broken JSON, blocked storage, full disk fall back to the default or to memory), and `resetStaleView()` clears the view settings. Do not call `localStorage` directly (a test fails if you do); to change what a key holds, raise its version and add a migration with a test.

## Screenshots and demo data

The screenshots in these docs come from a throw-away demo with made-up accounts and people, never from real data:

```bash
./scripts/demo/run_demo.sh fresh        # separate backend (:8100) and web interface (:5174), seeded
./scripts/demo/run_demo.sh screenshots  # writes docs/assets/screenshots/
./scripts/demo/run_demo.sh stop
```

The demo uses its own database in a temporary folder and refuses the default ports, so your own data is never touched. The fictional data is in `scripts/demo/seed_example.py` and its `_example_*.py` helpers; the [example data](getting-started/starter-databases.md) is built from the same seed.

Before publishing, `python3 scripts/release/check_public.py` scans the files for names, keys and e-mail addresses that must not be published.

## Preview the docs

```bash
python3 -m venv /tmp/docsvenv && /tmp/docsvenv/bin/pip install -r docs/requirements.txt
/tmp/docsvenv/bin/mkdocs serve            # http://127.0.0.1:8000, reloads on save
/tmp/docsvenv/bin/mkdocs build --strict   # the same check the publish step runs
```

The site is published to GitHub Pages after a merge to `main` (see `.github/workflows/docs.yml`).

## Licence of contributions and sponsorship

Bublex is published under the [Elastic License 2.0](https://github.com/aseelert/bublex/blob/main/LICENSE). By opening a pull request you agree that your contribution may be distributed under that licence and under other licence terms the maintainer chooses for Bublex later.

Bublex is free with every feature; a database holds up to 150 notes without a sponsorship (see [Sponsorship](settings/sponsorship.md)). People who contribute get a sponsor token for free: ask the maintainer in your pull request. A change that removes or gets around the note limit or the token check is not accepted.
