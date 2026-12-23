# The factory: issues worked on by agents

The factory lets AI agents work on Bublex issues on their own, one issue at a time, and hand back a reviewed pull request. You label an issue, an agent builds the change test first, a second agent reviews it before the pull request opens, and you merge. It runs in one Docker container on your Mac, with your Claude subscription. It uses [openfabriq](https://github.com/openfabriq/openfabriq), an open-source engine.

It is a tool for working on the Bublex code. The Bublex app itself does not use it and does not change.

## How to use it

1. Open an issue on GitHub as usual, with steps, what you expected and what happened.
2. Add one label:
    - **`ready-for-agent`**: the issue is clear. The implementer starts within a minute.
    - **`factory`**: you are not sure the issue is clear. The triage agent reads it first and either adds `ready-for-agent`, asks questions (`needs-info`), sends it to the investigator (`needs-investigation`) or hands it back to you (`needs-human`).
3. Watch the run in the studio, the factory's web page: `http://127.0.0.1:4310`.
4. A pull request opens, written by the factory. It lists the parity checklist of `CLAUDE.md`, the tests that failed before and pass after, and screenshots from the demo data when something visible changed. Labels say how closely to look: `ready-to-merge` with `risk:low`, `risk:medium` or `risk:high`, or `needs-human` when the reviewer wants your decision.
5. To ask for a change, comment `@openfabriq <what to change>` on the pull request, or request changes in a review.
6. Merge it yourself. The factory never merges and never deploys.

**Tester, on trial:** each new factory pull request gets the label `needs-test`. A tester agent tries it in a browser, comments a verdict ("would merge" or "would not merge") and sets `tested` or `test-failed`. It cannot merge or change anything. Compare its verdicts with your own for a week or two before giving it more rights. Run `openfabriq apply` after merging, so the new labels are created.

## Good to know

- **Checks before a pull request leaves the Mac:** the TypeScript check, the vitest suite and the full backend test suite. A change that fails them after two tries goes to you with `needs-human`, not to GitHub.
- **What it costs:** runs use your Claude plan, shared with your own sessions. The limits in `openfabriq/factory.yaml` stop a run at about 15 USD (list-price estimate) or 90 minutes, and the day at 150 USD.
- **What agents can and cannot do:** they work in a fresh copy of the repository inside the container. They have no GitHub login and cannot push; the engine writes only what each automation allows. They never see your real database, your `~/.bublex` folder or the Bublex instance on ports 8000 and 5173. Browser checks run against the demo instance with fictional data.
- **Four runs at a time.** More issues wait in the queue. A restart of the container waits for running runs to finish (up to 90 minutes).
- **Wiki:** a map of the code in `wiki/`, written by an agent and opened as a pull request. Ask for it or update it with **Generate the wiki** on the studio's Wiki page.
- **Learning:** every Monday at 08:00 the factory reads the runs that went wrong and proposes the missing rule for its agents and skills as a pull request. You decide by merging.
- **Only your account starts work:** labels and comments from other accounts are ignored.
- **The rules live in the repository:** `openfabriq/` holds the agents, automations, skills and checks. A change to it takes effect after it is merged and the container is restarted.
- **Stop it any time:** `docker compose -p ibmas-openfabriq -f docker/factory/compose.yml down`. Runs in progress get two minutes to finish.

## Set it up once

You need Docker (OrbStack or Docker Desktop) and the GitHub CLI.

1. Create the secrets file from the template: `mkdir -p ~/.config/ibmas-openfabriq && cp docker/factory/engine.env.example ~/.config/ibmas-openfabriq/engine.env && chmod 600 ~/.config/ibmas-openfabriq/engine.env`.
2. Run `claude setup-token` and put the token after `CLAUDE_CODE_OAUTH_TOKEN=`.
3. GitHub: either a GitHub App installed on this repository only (pull requests then come from `<app name>[bot]`), with `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`; or a classic token with the `repo` scope as `GH_TOKEN`, with `GIT_USER_NAME` and `GIT_USER_EMAIL`.
4. Build and start:

    ```bash
    docker compose -p ibmas-openfabriq -f docker/factory/compose.yml build
    docker compose -p ibmas-openfabriq -f docker/factory/compose.yml up -d
    docker compose -p ibmas-openfabriq -f docker/factory/compose.yml logs -f
    ```

5. Open the studio with the address and `?token=` that the log prints.

The container does not start again by itself after a restart of the Mac: run the `up -d` command when you want the factory to work.

## For developers

- Engine image: built from upstream's `docker/Dockerfile` at a pinned commit (`docker/factory/compose.yml`), plus `python3-venv` for the backend.
- Factory folder: `openfabriq/factory.yaml` (setup, commands, checks, limits), `agents/` (triage, implementer, reviewer, investigator), `automations/`, `skills/` (test-first, bublex-rules, browser-evidence), `scripts/` (setup and checks).
- See what a change to `openfabriq/` would do: `docker exec ibmas-openfabriq openfabriq plan` in a checkout, or `openfabriq plan` with openfabriq installed on the Mac.
