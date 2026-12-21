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

### A code from an authenticator app (second step)

For a Bublex you open from other computers you can ask for a second proof after the password: a 6-digit code from an app on your phone. Any authenticator app that reads a QR code works (the app of your password manager, or a separate authenticator app).

1. Open **Settings → Security**. In **Code from an authenticator app** click **Set up** and confirm with your password.
2. Bublex shows a QR code and the same key as text. Add an account in the authenticator app and scan the code (or type the key, **Copy key** copies it).
3. Enter the 6-digit code the app shows and click **Switch on**.

Until you click **Switch on** with a right code, nothing changes: **Cancel** leaves the login as it was. The QR code is valid for 15 minutes.

From then on the login page asks for the password and then for the code. Other browsers that were logged in are logged out and log in again with the code; this browser, script tokens and the MCP token stay. Each code works once. Wrong codes are slowed down like wrong passwords, and a right password alone does not lift the slow-down. If the code step takes longer than 5 minutes, or five codes in a row are wrong, Bublex asks for the password again.

**Switch off** (with your password) brings back the login with the password only. To move to a new phone, switch the code off and set it up again with a new QR code.

Not affected by the code: script tokens, the [MCP token](../features/mcp-service.md#the-access-token), the calendar feed address and the helper token of `./scripts/bublex.sh`. They keep working as before. The Mac app's **Sign In** to a Bublex on another machine asks for the code after the password, like the login page (Mac app 2.3 or newer); the token it gets is not affected by the code afterwards. See [Use the Mac app with a container](../getting-started/install-docker.md#use-the-mac-app-with-a-container).

### Sessions

**Sessions** lists every browser and app that is logged in, with its address and when it was last used. **End** logs one out; **End all other sessions** keeps only the one you are using. Changing the password ends all other sessions too.

### Script tokens

A script or tool that calls the [REST API](../features/rest-api.md) cannot type a password. Give it a token:

1. **Settings → Security → Script tokens → New token**, give it a name and confirm with your password.
2. Copy the token. It is shown only once.
3. Send it with every request:

```bash
curl -H "Authorization: Bearer bbx_your_token" \
  http://localhost:8000/api/accounts
```

Delete a token to switch that script off. AI assistants keep using the [MCP token](../features/mcp-service.md#the-access-token), which is separate.

### Calendar subscription

A calendar app cannot log in either. While a password is set, the subscription address in **Settings → Calendar** carries its own token. **New feed address token** replaces it; calendars subscribed with the old address stop updating until you subscribe again.

## If you forget the password or lose your phone

Bublex is an offline tool and sends no e-mail, so there is no "reset link". There are three ways back in. Each of them also removes the code from the authenticator app, so a lost phone does not lock you out:

1. **A recovery code.** On the login page choose **Forgot your password?** (on the code step: **Lost your phone? Use a recovery code**), enter one code and a new password. Each code works once. The code from the authenticator app is switched off; switch it on again in **Settings → Security** with your new phone.
2. **The reset command**, on the computer where Bublex runs:

    ```bash
    ./scripts/bublex.sh reset-password
    ```

    In a container: `docker exec -it bublex python -m app.auth_cli reset-password`. It removes the password and the code from the authenticator app, ends every session, deletes script tokens and recovery codes, and prints a new setup code. Open Bublex and set a new password with it.
3. **The reset file**, for a NAS without a command line: put an empty file named `RESET_PASSWORD` into the Bublex data folder (next to `structured/`), then open Bublex. It does the same reset and writes the new setup code to its log and to `setup-code.txt`. The file is removed.

Your notes are never touched by a reset.

**Lost the phone but still logged in somewhere?** In a browser that is still logged in, open **Settings → Security** and click **Switch off** in **Code from an authenticator app** (you need the password). Then set it up again on the new phone.

**Lost the phone and the recovery codes, and the computer is out of reach?** There is no other way in. That is on purpose: a way that works without the computer, a code or the phone would work for a stranger too.

To see what is on, run `./venv/bin/python -m app.auth_cli status` in the `backend` folder (in a container: `docker exec -it bublex python -m app.auth_cli status`). It prints whether a password is set, the switch, the recovery codes left and `Second factor : on` or `off`.

## Good to know

- **What the login protects.** It protects the way over the network. It does not encrypt your data: whoever can read the files on the computer can read `notes.db`. Protect the disk itself with the encryption of your computer or NAS, and keep [backups encrypted](backup.md).
- **Why the reset is safe.** The reset command and the reset file need access to the computer. Someone with that access could already read your notes.
- **Use HTTPS from other computers.** Over plain `http://` the password travels unprotected on your network. The container can do HTTPS in three ways: see [HTTPS](../getting-started/install-docker.md#https). Otherwise put Bublex behind a proxy with a certificate, or use a private network such as a VPN.
- **Behind a proxy on the same computer** Bublex cannot always see that a request comes from outside. Switch **Require login** on, or start Bublex with `BUBLEX_LOGIN=required`.
- **Behind a proxy, wrong passwords and the session list** would show the proxy's address for everybody. Start Bublex with `BUBLEX_TRUSTED_PROXIES=<address of the proxy>`; it then uses the browser's address the proxy reports.
- **Where it is stored.** In its own small file, `~/.bublex/auth.db`, not in your notes database. Restoring a backup does not change your password or the code from the authenticator app, and neither travels in a notes backup. Only a scrambled form of the password is kept (scrypt); tokens and codes are kept as fingerprints (SHA-256). The key of the authenticator app is kept as it is, because Bublex needs it to check the codes; the file is readable only by you.
- **The Mac app** logs in inside its window like a browser. With **Require login** on, its notifications and quick capture keep working on this Mac: they use the same token file as the scripts (`~/.bublex/local-api.token`, which Bublex writes when a password is set). If Bublex does not take that token, for example right after the password was set and before a restart, the menu shows **Not signed in: notifications and capture are paused**; click it for what to do (usually restart Bublex once). The token is never shown or written to a log. For a Bublex on another machine you sign in once in the app's settings; see [Use the Mac app with a container](../getting-started/install-docker.md#use-the-mac-app-with-a-container).
- **Scripts on this computer.** `./scripts/bublex.sh status`, `doctor` and `update` keep working with the login on: they use a token from a file only you can read (`~/.bublex/local-api.token`).
- **In a container** the login is always on and cannot be switched off in Settings. See [Run in a container](../getting-started/install-docker.md).
- **You had your own access control in front of Bublex.** Requests through a proxy now get the Bublex login as well. Start Bublex with `BUBLEX_LOGIN=off` if you want none; it then never asks, also from other computers.

## For developers

- Rules and storage: `backend/app/services/auth_service.py`. Enforcement: `backend/app/middleware/request_guard.py`. API: `backend/app/api/auth.py` (`/api/auth/...`).
- An unauthenticated request gets `401` with `{"detail": "Login required.", "code": "login_required"}`. Still reachable: `/health`, `GET /api/auth/status`, `POST /api/auth/login`, `/login/code`, `/setup`, `/recover`, `/logout`, and the files of the web interface.
- **Second factor (TOTP, RFC 6238, 6 digits, 30 seconds, checked with `pyotp`; QR code made with `segno`):** `POST /api/auth/totp/start` `{password}` returns `{secret, otpauth_uri, qr_svg}`; `POST /api/auth/totp/confirm` `{code}` switches it on and ends every other browser session (script tokens and the MCP token stay); `POST /api/auth/totp/disable` `{password}` switches it off. `GET /api/auth/status` has `totp_enabled` and `totp_enabled_at` (only for a caller that is logged in or needs no login). With it on, `POST /api/auth/login` `{password}` answers `401` with `{"code": "second_factor_required", "login_ticket": "...", "ticket_seconds": 300}`; then `POST /api/auth/login/code` `{login_ticket, code}` starts the session. Scripts can also send `{password, code}` to `/api/auth/login` in one call. The ticket lives in memory only, is tied to the browser's address and ends after 5 minutes, one use or five wrong codes. An ended ticket answers `401` with `{"code": "login_ticket_expired"}`; start again with the password.
- The session is the cookie `bublex_session` (HttpOnly, SameSite=Lax, Secure over HTTPS).
- `GET /api/auth/status` has `setup_code_path`, `setup_code_command` and `setup_code_in_container` while no password is set and the request needs the setup code: where the code is and the command that prints it, never the code. `POST /api/auth/logout` with `Authorization: Bearer bbx_...` ends that script token (the Mac app uses this for **Sign Out**).
- Settings: `BUBLEX_LOGIN=required|off` (default: automatic), `BUBLEX_AUTH_DB` for another place of the login file, `BUBLEX_STATE_DIR` for another folder than `~/.bublex` (login file, tokens, backup key). `BUBLEX_ALLOWED_HOSTS=*` accepts every host name, only together with `BUBLEX_LOGIN=required`.
- **MCP:** there are no MCP tools for the login, on purpose. An assistant must not read or change who can log in.
