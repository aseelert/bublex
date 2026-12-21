# Update Bublex

New versions of Bublex come as updates to the code you cloned. You can update from the app, from the terminal, or with Homebrew if you use the beta package. Every way makes a backup of your data first.

![Settings, Admin](../assets/screenshots/settings-admin.png)
*Settings → Admin shows the running version and, when switched on, the Updates card.*

## Which version do I run?

The version is shown at the top right of the app, for example `v1.2.0 - 778801a` (version and commit). The same is in **Settings → Admin**.

## How to update

=== "Terminal (recommended)"

    In the Bublex folder:

    ```bash
    ./scripts/bublex.sh update --check     # show what would happen, change nothing
    ./scripts/bublex.sh update             # show the plan and the backup folder, then ask
    ./scripts/bublex.sh update --yes       # no question
    ./scripts/bublex.sh update --no-restart  # do not restart afterwards
    ```

    Exit codes: `0` done (or nothing to do), `1` failed after the update started, `2` blocked, nothing was changed.

=== "In the app"

    1. Switch on **Update now** once in **Settings → Admin → Features** (off by default). **Update check** is on by default.
    2. **Settings → Admin → Updates** then shows whether a newer version exists, what is new and the steps.
    3. Click **Update now**. A confirmation names the new version and the backup folder.
    4. An update window shows each step with its progress and time: Back up, Pull the new version, Install dependencies (only when needed), Restart the backend, Restart the frontend, Check the new version. Bublex not answering for a while is part of the restart; the window keeps waiting and comes back after a page reload.
    5. When the check passes, the page reloads once and the window says **Bublex is updated**. If a step fails, it names the step, what to do and where the backup is. Every step has a time limit, so nothing hangs forever (see [Admin](../settings/admin.md#while-it-runs)).

=== "By hand"

    ```bash
    cd ~/GitHub/bublex
    git pull
    ./scripts/bublex.sh setup      # only needed when packages changed, harmless otherwise
    ./scripts/bublex.sh restart
    ```

    Take a backup first (Settings → Backup & Scheduler → **Run backup now**).

=== "Container (Docker)"

    In the folder with `compose.yaml`, after a backup (Settings → Backup → Run backup now):

    ```bash
    docker compose pull
    ```

    ```bash
    docker compose up -d
    ```

    Your data stays in the two mounted folders. "Update now" in the app is not available in a container. You built the image yourself? Then `git pull` and `docker compose -f compose.yaml -f docker/compose.build.yaml up -d --build`. See [Run in a container](install-docker.md#update).

=== "Homebrew (beta)"

    ```bash
    bublex stop
    bublex upgrade
    bublex start
    ```

    **Settings → Admin → Updates** and the bell tell you when a new release is out (for example *Bublex 2.1.0 is available*). The update itself always runs in the terminal; `bublex upgrade` backs up your data first.

    See [Install with Homebrew](install-homebrew.md).

## What an update does

1. **Checks first and changes nothing.** You are on the `main` branch, there are no unsaved changes in the folder, the new version can be pulled without conflicts, and there is enough free disk space.
2. **Backs up your data.** The notes database and the search index are copied before anything else. If the backup fails, the update does not run.
3. **Gets the new version.** Only a clean fast-forward: never a merge, reset or force. If GitHub does not answer, the update stops with *Nothing was changed*.
4. **Installs new packages**, only if the package lists changed.
5. **Restarts Bublex**: the backend, then the frontend, each with a time limit. Database updates run automatically at the start.
6. **Checks the result.** It compares the version, the database updates, the search index and the number of notes and activities before and after.

## Where the backup goes

Into the backup folder you chose in **Settings → Backup & Scheduler**:

```
<backup folder>/pre-update/<date>_<time>_<old version>/
```

For example `pre-update/2026-11-10_101500_778801a/`. It holds the database and the search index, encrypted if backup encryption is on. The location is shown before the update starts and again at the end.

## If it fails

Your data is safe in the backup. The result tells you which step failed.

- **Blocked (exit code 2):** nothing was changed. Fix what it names, for example commit or discard local changes, and try again.
- **Failed after the backup:** restore the backup in **Settings → Backup & Scheduler → Restore**, or on the command line with `backend/venv/bin/python backend/scripts/restore_database.py` (pick the pre-update backup). Then run `./scripts/bublex.sh restart`.

## Good to know

- After an update that changed `backend/requirements.txt` or `frontend/package-lock.json`, run `./scripts/bublex.sh setup` if you updated by hand.
- If you use the Mac app, install the new app after updates that mention it: `./macos-menu-app/quick-build.sh --prebuilt` (ready-made, no Xcode) or `./macos-menu-app/quick-build.sh --install` (builds it).
- What changed in each version is in the [Changelog](../changelog.md).
