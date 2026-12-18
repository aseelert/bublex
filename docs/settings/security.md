# Security and login

Bublex is your own tool on your own computer, so normally it asks for no login. **Settings → Security** is where you set a password for the moments when that is not enough: when someone else uses your computer, or when you open Bublex from another computer, a phone or over the network.

## When Bublex asks for a login

| Situation | Login |
|---|---|
| You use Bublex on the computer it runs on | No, unless you switch **Require login** on |
| You open Bublex from another computer or through a proxy | Always |
| The installation says so (`BUBLEX_LOGIN=required`, for example a container) | Always |

The second line needs no setting. A Bublex that becomes reachable from the network is closed until a password exists.

## How to use it

### Set a password

1. Open **Settings → Security**.
2. Enter a password of at least 12 characters, twice, and click **Set password**.
3. Bublex shows eight **recovery codes**. Copy or download them and keep them somewhere safe. They are shown only once.

A password alone changes nothing on this computer. It is what a login from somewhere else will ask for.

### Ask for the login on this computer too

Switch on **Require login** and confirm with your password. From then on every window, the Mac app and scripts need the login. Switch it off the same way.

### First start from another computer

When Bublex is opened from another computer and has no password yet, it shows **Set up Bublex** and asks for a **setup code**. The code proves that you own the installation. You find it:

- in the Bublex log (in a container: `docker logs bublex`), in the line `Setup code: ...`
- in the file `setup-code.txt` next to the login file (`~/.bublex/`)

On the page, **Click here to see where the setup code is** shows the exact path of the file and the command that prints the code, each with **Copy** (in a container: `/data/config/setup-code.txt` and `docker compose exec bublex cat /data/config/setup-code.txt`). Run the command on the machine where Bublex runs. The page never shows the code itself: whoever can open the page must not be able to take over Bublex.

Enter the code and your new password. The code is gone after that.

### Log in and log out

The login page asks for the password only; there is one owner, so there is no user name. A login lasts 30 days after its last use and at most 180 days. **Settings → Security → Log out** ends it.

Five wrong passwords in a row slow the next try down (30 seconds, then longer each time, at most 15 minutes). Nothing is locked for good.

### Sessions

**Sessions** lists every browser and app that is logged in, with its address and when it was last used. **End** logs one out; **End all other sessions** keeps only the one you are using. Changing the password ends all other sessions too.

### Script tokens

A script or tool that calls the [REST API](../features/rest-api.md) cannot type a password. Give it a token:

1. **Settings → Security → Script tokens → New token**, give it a name and confirm with your password.
2. Copy the token. It is shown only once.
3. Send it with every request:

```bash
curl -H "Authorization: Bearer bbx_your_token" http://localhost:8000/api/accounts
```

Delete a token to switch that script off. AI assistants keep using the [MCP token](../features/mcp-service.md#the-access-token), which is separate.

### Calendar subscription

A calendar app cannot log in either. While a password is set, the subscription address in **Settings → Calendar** carries its own token. **New feed address token** replaces it; calendars subscribed with the old address stop updating until you subscribe again.

## If you forget the password

Bublex is an offline tool and sends no e-mail, so there is no "reset link". There are three ways back in:

1. **A recovery code.** On the login page choose **Forgot your password?**, enter one code and a new password. Each code works once.
2. **The reset command**, on the computer where Bublex runs:

    ```bash
    ./scripts/bublex.sh reset-password
    ```

    In a container: `docker exec -it bublex python -m app.auth_cli reset-password`. It removes the password, ends every session, deletes script tokens and recovery codes, and prints a new setup code. Open Bublex and set a new password with it.
3. **The reset file**, for a NAS without a command line: put an empty file named `RESET_PASSWORD` into the Bublex data folder (next to `structured/`), then open Bublex. It does the same reset and writes the new setup code to its log and to `setup-code.txt`. The file is removed.

Your notes are never touched by a reset.

## Good to know

- **What the login protects.** It protects the way over the network. It does not encrypt your data: whoever can read the files on the computer can read `notes.db`. Protect the disk itself with the encryption of your computer or NAS, and keep [backups encrypted](backup.md).
- **Why the reset is safe.** The reset command and the reset file need access to the computer. Someone with that access could already read your notes.
- **Use HTTPS from other computers.** Over plain `http://` the password travels unprotected on your network. The container can do HTTPS in three ways: see [HTTPS](../getting-started/install-docker.md#https). Otherwise put Bublex behind a proxy with a certificate, or use a private network such as a VPN.
- **Behind a proxy on the same computer** Bublex cannot always see that a request comes from outside. Switch **Require login** on, or start Bublex with `BUBLEX_LOGIN=required`.
- **Behind a proxy, wrong passwords and the session list** would show the proxy's address for everybody. Start Bublex with `BUBLEX_TRUSTED_PROXIES=<address of the proxy>`; it then uses the browser's address the proxy reports.
- **Where it is stored.** In its own small file, `~/.bublex/auth.db`, not in your notes database. Restoring a backup does not change your password, and the password never travels in a notes backup. Only a scrambled form of the password is kept (scrypt); tokens and codes are kept as fingerprints (SHA-256).
- **The Mac app** logs in inside its window like a browser. With **Require login** on, its notifications and quick capture keep working on this Mac: they use the same token file as the scripts (`~/.bublex/local-api.token`, which Bublex writes when a password is set). If Bublex does not take that token, for example right after the password was set and before a restart, the menu shows **Not signed in: notifications and capture are paused**; click it for what to do (usually restart Bublex once). The token is never shown or written to a log. For a Bublex on another machine you sign in once in the app's settings; see [Use the Mac app with a container](../getting-started/install-docker.md#use-the-mac-app-with-a-container).
- **Scripts on this computer.** `./scripts/bublex.sh status`, `doctor` and `update` keep working with the login on: they use a token from a file only you can read (`~/.bublex/local-api.token`).
- **In a container** the login is always on and cannot be switched off in Settings. See [Run in a container](../getting-started/install-docker.md).
- **You had your own access control in front of Bublex.** Requests through a proxy now get the Bublex login as well. Start Bublex with `BUBLEX_LOGIN=off` if you want none; it then never asks, also from other computers.

## For developers

- Rules and storage: `backend/app/services/auth_service.py`. Enforcement: `backend/app/middleware/request_guard.py`. API: `backend/app/api/auth.py` (`/api/auth/...`).
- An unauthenticated request gets `401` with `{"detail": "Login required.", "code": "login_required"}`. Still reachable: `/health`, `GET /api/auth/status`, `POST /api/auth/login`, `/setup`, `/recover`, `/logout`, and the files of the web interface.
- The session is the cookie `bublex_session` (HttpOnly, SameSite=Lax, Secure over HTTPS).
- `GET /api/auth/status` has `setup_code_path`, `setup_code_command` and `setup_code_in_container` while no password is set and the request needs the setup code: where the code is and the command that prints it, never the code. `POST /api/auth/logout` with `Authorization: Bearer bbx_...` ends that script token (the Mac app uses this for **Sign Out**).
- Settings: `BUBLEX_LOGIN=required|off` (default: automatic), `BUBLEX_AUTH_DB` for another place of the login file, `BUBLEX_STATE_DIR` for another folder than `~/.bublex` (login file, tokens, backup key). `BUBLEX_ALLOWED_HOSTS=*` accepts every host name, only together with `BUBLEX_LOGIN=required`.
- **MCP:** there are no MCP tools for the login, on purpose. An assistant must not read or change who can log in.
