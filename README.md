# SoloFactory

SoloFactory is a local-first software factory for one developer or a very small team. Its
Factory Guide interviews the owner and writes the brief; **BigFactory's `factory` CLI** then
builds it: it plans, implements, runs the gates and reviews, and SoloFactory shows that work on
its Board (`/board`). Coding runs on an existing Codex or Claude Code subscription session.

It does not request or store an OpenAI or Anthropic API key.

Version 1.0.0 is the BigFactory edition. The built-in build engine of 0.14.0 and earlier is
gone: every new build goes through the `factory` CLI, and there is no fallback when it is missing.

## Requirements

- Node.js 26 LTS (recommended) or 24 LTS: `package.json` engines and CI cover both, and `.nvmrc` / `.node-version` name 26. Other majors from 22 up still run, but the installer, the server at startup and the page all warn, because they are untested. Below 22 it will not start.
- macOS or Linux. On Windows it runs inside WSL2 (Ubuntu); there is no native-Windows path. See `docs/INSTALL.md` Track B, which has not yet been walked end to end on a real Windows machine.
- Codex CLI signed in with ChatGPT (`codex login status` should say `Logged in using ChatGPT`),
  or Claude Code signed in with a subscription account.
- npm, available on `PATH`.
- Python 3.9 or newer (`python3 --version`) and BigFactory's `factory` CLI. SoloFactory finds
  the CLI from `SOLOFACTORY_FACTORY_BIN`, then `factory` on `PATH`, then a project's
  `.ailib/factory/factory`. Without it the page still opens, but creating a project fails with
  a plain *factory CLI not found* message and nothing is created.

## Start

```bash
npm start
```

Open <http://127.0.0.1:4173>. If that port is taken, the server says whether it is another SoloFactory (open that one) or another app (start with `PORT=5000 npm start`). **Menu** → **Manual** at the foot of the left rail opens the illustrated user
manual (`docs/manual/index.html`, also served at `/manual`).

Answer the Factory Guide one turn at a time, read or edit the brief in the **Documents** panel
(*Draft spec*), and choose **Send to the factory**. The brief goes to the `factory` CLI as an
intake for the current project, and the run appears on the **Board**, where it plans, builds,
checks and ships. Attach drops an existing spec or a mockup into the conversation.

A **project** is the workspace the factory builds into. Projects are discovered under
`SOLOFACTORY_ROOT` (default: the home, `.solofactory/`): any directory in `<root>/projects/`,
or a `<root>/<name>/` that contains `.git/`. A project made by 0.14.0 or earlier shows as
*older*: **Move** it to the factory first (this vendors the CLI into `.ailib/factory/` and
writes `.factory/config`), then use **Re-add** on the Board to continue one of its old runs.
Resume, Retry and Restart on an old run all lead there; the old engine cannot run them.

Per-project **Backup to GitHub** (Settings) still pushes the app's code and release tags to a
private repo under your own GitHub account with your `gh` sign-in. In 1.0.0 it no longer runs
by itself after a release; push it from Settings.

## Codex model settings

In 1.0.0 these settings apply to the Factory Guide only. Builds use whatever models BigFactory's `factory` CLI is set up with.

Codex uses `gpt-6.1-sol` with `medium` reasoning effort by default. These settings
apply to the Guide, planning, coding, repair, and AI review. Deterministic tests run
as commands and do not use a model. Codex stage-specific model or effort settings are
not currently supported.

Override the defaults when starting the factory:

```bash
SOLOFACTORY_CODEX_MODEL=gpt-6.1-sol SOLOFACTORY_CODEX_REASONING_EFFORT=medium npm start
```

## Claude model settings

In 1.0.0 these settings apply to the Factory Guide only. Builds use whatever models BigFactory's `factory` CLI is set up with.

Claude uses `sonnet` with `medium` effort for coding and repairs. The Guide interview uses `opus`
with `medium` effort and an `opus` advisor (`SOLOFACTORY_CLAUDE_GUIDE_MODEL`, `SOLOFACTORY_CLAUDE_GUIDE_EFFORT`,
`SOLOFACTORY_CLAUDE_GUIDE_ADVISOR`; set the advisor to an empty value to turn it off).
Specification, feature planning, plan review, plan correction, recovery planning, feature review,
and final AI review also use `opus`, with `low` effort. Model aliases
resolve through the installed Claude Code CLI. Deterministic tests run as commands and do not use a model.

Override either profile when starting the factory:

```bash
SOLOFACTORY_CLAUDE_MODEL=sonnet SOLOFACTORY_CLAUDE_EFFORT=medium \
SOLOFACTORY_CLAUDE_REASONING_MODEL=opus SOLOFACTORY_CLAUDE_REASONING_EFFORT=low npm start
```

## Try it without spending

For a deterministic browser demo that does not consume subscription quota:

```bash
SOLOFACTORY_DEMO=1 SOLOFACTORY_HOME=./solofactory-demo npm start
```

Tests, CI and the release smoke set live in the source repository only; see `DEVELOPING.md` there.

## Report a problem or an idea

**Menu** → **Feedback**, or **Report this run** on a failed, interrupted, or cancelled
run, opens a short form and previews a markdown report. Copy it and paste it into an issue.
The report contains what you typed plus, only when you tick the box, an allowlisted run
summary: version, platform, error code, failed stage, gate, counts, and recent lifecycle
event types. Your brief, transcript, agent output, and file paths are never included, and
nothing is sent anywhere until you send it yourself. **Copy & open email** copies the report and
opens a message to support@coachlou.com with the subject "SoloFactory Feedback"; paste the
report into the body.

Started with `run.sh` (the member install), SoloFactory points these buttons at
`https://github.com/coachlou/soloFactory/issues`; set `SOLOFACTORY_ISSUES_URL=` (empty) to hide them.
From a checkout, point SoloFactory at your issue tracker to enable the **Search existing issues** and
**Open GitHub** buttons:

```bash
SOLOFACTORY_ISSUES_URL=https://github.com/coachlou/soloFactory/issues npm start
```

The value must be exactly that shape, with no query string or fragment; anything else is
treated as unset and the buttons stay hidden. GitHub links carry only the issue template and
title. The report body always travels through your clipboard.

From Claude Code or Codex, *Report a problem with the factory* is always the last numbered
option: the agent drafts the same report and gives you the email route (or the issue link when
`SOLOFACTORY_ISSUES_URL` is set). It never sends anything itself.

### Update notice

On start, and whenever you load the page or press **Check for updates**, SoloFactory compares
its version with the latest release (`package.json` on the public `coachlou/soloFactory` main
branch; one small unauthenticated request, 3-second timeout, no background polling). If a newer
one exists, the button turns into a green **Update available** pill that stays put without
covering your work; click it for both versions, an **Update now** button and the prompt to paste into Claude Code
or Codex. Update now (installed copies only) refuses while anything is building or queued, runs
the INSTALL update step with the profile's AI, then restarts the server in the same terminal and
reloads the page. It never updates by itself. Offline or failed checks stay
silent except when you press the button. Turn it off with:

```bash
SOLOFACTORY_UPDATE_CHECK=0 npm start
```

### Error log

Every operational error is appended to `errors.jsonl` in the factory home
(`SOLOFACTORY_HOME`; `.aai/memory/solofactory/` in an installed folder), one JSON line each
with `at`, `version`, and `source`: `server` (a failed request), `run` (a run that failed),
`scheduler`, `browser` (every error notice the UI shows, plus uncaught errors), or `chat` (a
failed call the chat agent made). Messages are capped and scrubbed of paths and secrets. The
file never leaves your machine; `GET /api/errors?limit=50` returns the latest entries.

## Operational boundaries

- SoloFactory binds to `127.0.0.1` by default (`HOST` may name another loopback address; anything else is refused, since the API has no auth).
- Generated code runs with your local OS permissions. BigFactory's gates are not a hostile-code sandbox.
- Never place credentials or production customer records in the interview.
- How a build is planned, gated, repaired and reviewed is BigFactory's contract, not
  SoloFactory's. The 0.14.0 engine sections of [SPEC.md](./SPEC.md) describe the old engine and
  are kept for history.
