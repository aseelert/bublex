# Sponsorship

Bublex is free with every feature. Without a sponsorship a database holds up to **150 notes**; a sponsor token
lifts that limit. This page explains the limit, the plans and how to enter a token.

![Settings, Sponsorship: the plan, the note count and the sponsor token](../assets/screenshots/settings-sponsorship.png)
*Settings → Sponsorship on the free plan, with the example data loaded.*

## Why

Bublex is a project I love, and I build it in my spare time. Sponsorship is not there to make me rich. It is
there because the project costs money. Bublex is written with the help of AI, and the tokens for that are not
free; neither are the hours that go into planning, testing and answering questions.

If Bublex helps you in your daily work, a sponsorship helps me keep it going and growing. If you only want to
try it, or you write few notes, the free plan is yours: nothing is switched off, only the number of notes is
limited.

*Alexander Seelert*

## The plans

| Plan | Price | Token |
|---|---|---|
| Free | 0 | none; up to 150 notes per database |
| Monthly sponsor | 3 USD a month | valid about 40 days, renewed while the sponsorship runs |
| Yearly sponsor | 29 USD, one payment | valid 12 months; Bublex reminds you 30 days before the end |
| Lifetime sponsor | 99 USD, one payment | no end date |

Payment runs over [GitHub Sponsors](https://github.com/sponsors/aseelert). People who contribute to Bublex get
a token for free (see [Contributing](../contributing.md)).

## How the limit counts

- Every note of the database counts, **archived notes too**. Activities, people, opportunities and files do not count.
- Deleting notes frees room again. With **Recently deleted notes** switched on, a note counts until you delete it
  there for good (Settings → Archive → Recently deleted).
- A database that already had more than 150 notes when the limit was introduced keeps that number as its limit.
  A database with 400 notes stays at 400: you can edit everything, and add a note again after deleting one.
- The notes of the **Example** starter database are not counted: you get 150 of your own on top of them.
- At the limit only *adding a note* is refused, whichever way it comes in: the editor, e-mail capture, the
  calendar import, an account import or an assistant over MCP. Reading, editing, archiving, search, export and
  backup always work. No note is ever removed or hidden.

## Enter a token

1. Open **Settings → Sponsorship**.
2. Click **Become a sponsor** and choose a plan on GitHub Sponsors.
3. Click **Get your token**. The token page, [sponsor.bublex.workers.dev](https://sponsor.bublex.workers.dev), opens.
   Sign in there with the same GitHub account. Signing in tells the page your GitHub user name and nothing else.
   For sponsors the page keeps that name and what they sponsor, which GitHub Sponsors reports to it.
4. Copy the token, paste it into **Paste your token** and click **Save token**.
5. **Your plan** now shows the plan, who the token is licensed to and until when it is valid.

A token that is not valid or has ended is refused with the reason, and nothing changes. **Remove token** takes
the installation back to the free plan; your notes stay.

## Good to know

- **The token is checked on your computer.** It is a signed text; Bublex verifies the signature itself and needs
  no connection for that.
- **Where the token is kept.** In `~/.config/bublex/sponsor.json`, outside the database. A backup, an export or a
  database you hand to someone never contains it. On a new computer, paste the token again.
- **In a container (Docker).** The token is in the data folder, in `/data/config/sponsor.json`. It stays when you
  update the image or create the container again, as long as the data folder or volume is the same. With a new,
  empty data folder, paste the token again; the token page gives it to you as often as you need.
- **Fetch a fresh token automatically.** A monthly token ends after about 40 days. With the switch on, Bublex asks
  the token page for a fresh one every few weeks and sends **only the token**, never notes or other data. This
  is the only connection Bublex makes to the outside for sponsorship. Switch it off to paste new tokens yourself.
  The token page is `sponsor.bublex.workers.dev`. Bublex only asks it when a stored token is renewable and ends
  within three weeks; on the free plan and with a lifetime or yearly token it contacts nothing.
- **If the token page cannot be reached,** the old token keeps working for up to 14 days after its end. If the
  page answers that the sponsorship has ended, the free limit applies again at once.
- **When a token ends,** the free limit applies again. Nothing is removed; you can add notes again after
  entering a new token or when the database is below its limit.
- **Managed installations** can set the token with the environment variable `BUBLEX_SPONSOR_TOKEN` (in a
  container: one line in the `.env` file next to `compose.yaml`); it then cannot be changed in the app, and a
  monthly token set this way is not renewed automatically, so use it for yearly and lifetime tokens.
- **Sponsoring as an organisation.** The token page only knows personal GitHub accounts. Open an issue in the
  Bublex repository and name the GitHub accounts that should get a token.
- There is no feature switch for the limit under *Admin & features*.

## For developers / MCP

| What | Where |
|---|---|
| Status (never the token) | `GET /api/sponsor` |
| Store / remove the token | `PUT /api/sponsor/token` with `{"token": "..."}` (`400` with the reason when it is refused), `DELETE /api/sponsor/token` |
| Automatic refresh | `PUT /api/sponsor/settings` with `{"auto_refresh": true}`, `POST /api/sponsor/refresh` |
| A note beyond the limit | `402` with `{"error": "note_limit", "detail": "...", "count": 150, "limit": 150}`; nothing is written |
| MCP | `bublex_get_sponsorship` (read-only). `bublex_create_note` and the import tools answer with the error `note_limit`. No tool reads, sets or removes the token: the person who sponsors enters it. |

The licence of Bublex, the [Elastic License 2.0](https://github.com/aseelert/bublex/blob/main/LICENSE), does not
allow removing or getting around the token check.
