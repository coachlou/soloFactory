## 1.0.0: BigFactory edition (2026-12-06)

Major release. SoloFactory is now a UI over BigFactory's `factory` CLI: the Guide writes the brief, the CLI builds it, and the Board shows the run. The 0.14.0 build engine is deleted (PR 4). For Lou only; members stay on 0.14.0 through the frozen library install.
- Requirements: Python 3.9+ and the `factory` CLI. With no CLI, creating a project fails with a plain message and creates nothing; there is no 0.14.0 fallback.
- Older projects: Move, then Re-add on the Board. Resume, Retry and Restart on an old run route there.
- Backup to GitHub no longer pushes by itself after a release.
- Docs: README (intro, requirements, Start, model settings scoped to the Guide, operational boundaries; engine sections removed), INSTALL (*It needs BigFactory's factory CLI*, Python and factory CLI required, *If they were below 1.0.0* note), manual header 1.0.

## 0.14.0: start check, run evidence, Guide discovery style (2026-11-24)

Minor release from the vibe pilot adoption spec v2 (items 1-4, 6; item 5, the quick-fix lane, stays deferred). A crash on launch is caught by a start check before deploy and repaired like any gate, a stopped run says in plain words why, a finished run shows *What this run did* and *How do you know it works?*, a risk line flags changed dependencies and deleted files (information only), the hub can notify the owner from a background tab, the Guide interviews in a new discovery style, the Guide chat box wraps, grows and can be resized, and later fixes can ship as patch releases (0.14.1 and on) through a new patch lane. Upgrades from 0.13.0 use the same safe update (Update now, the copy prompt or the update skill); projects and run states are untouched, and nothing migrates. Older runs show less in the new panel because they did not record it.
- Docs: README (start check, run panel, notifications), SPEC §3 Discovery style and §9 (`summary`, `evidence`, logs route), manual header 0.14, INSTALL *If they were below 0.14.0* note, DEVELOPING *Patch release lane*.
- Smoke: real-provider set passed on the Claude profile defaults (2026-11-24): Habit Ledger 3 of 3, Household Inventory 12 of 12 (5 repairs), Voice Notes 6 of 6 (2 repairs, $7.21, 34 min). Rows in `smoke/results.jsonl`.

### Start check, plain stop titles, notifications (spec items 1-3)

Items 1 to 3 of the vibe-pilot adoption spec (v2, audited by Codex, Grok and Fable). A crash on launch now fails early as a repairable gate, a parked run says in plain words why it stopped, and the hub can notify the owner from a background tab.
- Start gate: at final integration, after the gates pass and before review, `startGate` runs the start command with `PORT` and `NODE_ENV=production`, waits for the health path, and stops the app (`startAndCheck`, split out of `deployLocal`; it never promotes). A failure is `quality_gate_failed` with gate `start` and the start log. Skipped with a custom deployer and on a data follow-on, before the backup hold. A pass records `job.startChecked`.
- Deploy repairs: `health_check_failed` is a repairable deploy code, and all deploy codes count toward `repairsExhausted`. A deploy health failure on the exact tree that just passed the start check is retried once on a fresh port with no repair. The health error names the last HTTP status, and the repair prompt carries the port.
- Stop titles: `STOP_TITLES` gives a plain title and summary to stops that had none (health, exited, metrics, page, restart, unexpected error, gate timeout, runner crash, failed gate by name). Specific titles still win. Other codes keep the generic title and now show their code. The Recovery box shows the watchdog's *What I saw* line when it adds something.
- Notifications: the hub asks for permission when the owner first sends a run, never on load. From a background tab it shows one notice per run that completes or stops needing the owner; an owner pause and the first poll send none.
- Tests: `test/start-gate.test.mjs` (6), `test/stop-notices.test.mjs` (4).
- Docs: SPEC §2, §6 final review, §7 failure behavior; manual sections 5 (start check, notifications) and 8 (plain stop titles, What I saw).

### Patch release lane (for 0.14.1 onward)

Lou asked for a quick release lane after PR 17 (a hub CSS fix) could not ship without the full smoke set, because it merged behind unreleased engine and Guide changes.
- Lane gate: `scripts/release-lane.mjs`. A patch version (`X.Y.Z+1` over the newest release tag) passes only when every change since the tag is an added or edited file in `public/`, `docs/` (not `docs/INSTALL.md`), a top-level `*.md`, `test/` or `smoke/results.jsonl`, and `package.json` changes only its version. Deletions, renames, untracked files outside the list and a patch on an older line fail. Minor and major versions are not checked. Run by `build-distro.sh --check` (so `npm test`); quiet without tags, as in CI. `node scripts/release-lane.mjs` prints the lane.
- Flow: a patch branches from the newest tag and cherry-picks the fix, so unreleased work on main does not ride along; then merges back into main. Same update flow; nothing migrates.
- Not the vibe-pilot quick-fix lane for generated apps (item 5, still deferred).
- Spec: `docs/patch-release-lane-spec.md`. Docs: DEVELOPING (*Patch release lane*), `.aai/instructions.md` Releases.
- Tests: `test/release-lane.test.mjs` (7). Checked by hand: PR 17 cherry-picked onto v0.13.0 as 0.13.1 classifies as patch; the same tree plus a `src/factory.mjs` edit fails.

### Guide chat box wraps and grows

Lou reported that the Guide box kept long text on one line, cut off at the right edge, and could not be resized.
- Hub: the Guide box on the main page (`#guide-a`) and in the document viewer (`#guide-doc`) are now `<textarea class="chat-input">`. Text wraps, the box grows with the text up to 40% of the window height and then scrolls, and the user can drag its corner to make it taller (that height stays as the box's minimum until the page reloads). Attach and Send stay at the bottom edge.
- Keys: <kbd>Enter</kbd> sends and <kbd>Shift</kbd>+<kbd>Enter</kbd> adds a line, as manual §3 already said. <kbd>Enter</kbd> that confirms an IME composition does not send.
- Render: `morph()` keeps the inline `style` of `.chat-input` boxes, so a repaint during a drag does not undo it; `paint()` calls `growChat` after each repaint. Neutral palette only; no control or engine behavior changed.

### Return summary, risk report, Guide discovery style (spec items 7, 4, 6)

Spec v2 items 7, 4 and 6 (`vibe-pilot-adoption-spec-v2.md`, release B). Item 5 (quick-fix lane) stays deferred to a design pass.
- Docs: manual §3 (Guide discovery style) and §5 (*What this run did*, *How do you know it works?*).

#### Return summary and "How do you know it works?" (item 7)

Before, a finished run showed steps and an event list, and the owner had to piece together what shipped and what proved it.
- Engine: `src/summary.mjs` (pure). `proofResults` keeps the last result of each gate per feature from the full events file; `runSummary` writes the sentences; `runEvidence` returns proofs, logs, deploy checks and risks, with `null` for anything the run did not record. No agent turn.
- Store: `proofResults(id)` reads the whole `events.jsonl`, cached by file size, so the 160-event window the hub gets is unchanged.
- API: `GET /api/jobs/:id` adds `summary` and `evidence`. New read-only `GET /api/jobs/:id/logs/:name`: only a `.log` name the listing returned, only for the project's newest run (later runs overwrite `.factory/logs/`), regular files only (no symlinks), last 64 KB, `text/plain`, `no-store`; anything else is 404.
- Hub: a *What this run did* box on the run panel with the summary, the risk line and a native `<details>` *How do you know it works?*. Existing tokens only (R2); no control removed (R1).
- Never claims live for a parked or rolled-back run.
- Tests: `test/summary.test.mjs` (5, incl. traversal, encoded slash, non-.log, missing, symlink, bad encoding, and an older run's logs).

#### Risk report (item 4)

Informational only: it never holds or asks. A blocking ask waits until 10 real runs show the findings are worth acting on.
- Engine: `src/risk.mjs` `releaseRisks(nameStatus, {before, after})` reports `dependency` (added, removed or changed in `dependencies` / `devDependencies`, by parsing both `package.json` versions) and `deletion` (a `D` line, not `.factory/` or a test path; renames are not deletions). `riskLine` gives one line, or `null` for a run from before the scan.
- Factory: a first build records `job.startCommit` (HEAD at run start, or the empty tree). After `tagRelease`, `deployAndComplete` diffs `baseCommit || startCommit` to HEAD into `job.risks`. A git error leaves `job.risks` unset and never fails the run.
- Deviation from the spec: the scan runs after `tagRelease`, not at the start of `deployAndComplete`, so it covers the release commit too.
- Tests: `test/risk.test.mjs` (4); `test/release-tags.test.mjs` asserts `startCommit` and `risks` on a first build and a follow-on.

#### Guide discovery style (item 6)

`skills/factory-guide.md` gains a *Discovery style* section: who uses the app and when first, options with a recommendation at a real fork, one simpler-app challenge, the empty first screen, and a sketch for layout. Coverage keys, schema and the Ready rule are unchanged (R3). Ships unmeasured; Lou judges it from the first real interviews. The smoke set must run before release because the skill changed.

## 0.13.0: Node 24/26 LTS, release tags, GitHub backup (2026-11-18)

Minor release: Node 26 LTS (recommended) and 24 LTS supported, each good release of a generated app tagged `solofactory/release/<n>`, an optional per-project GitHub backup that is off until the owner turns it on and uses their own `gh` sign-in, and three flaky tests fixed. Upgrades from 0.12.0 use the same safe update (Update now, the copy prompt or the update skill); projects and run states are untouched, and nothing migrates.
- Docs: README, SPEC §4, manual (Live app, Settings, start section; header 0.13), DEVELOPING, INSTALL *If they were below 0.13.0* note.
- Smoke: three-brief set on the Claude profile defaults on b56b944, all passed first try: Habit Ledger 3 of 3 (run e97906e2), Household Inventory 14 of 14 (run 81ff4ba5), Voice Notes 6 of 6 (run 44b41ea4); $23.95, 82 min. Over budget only by small margins (review, planning, implement), no failures.

### GitHub backup for generated apps

Per project, after each good release, SoloFactory can push the app's code and release tags to a private GitHub repo. Lou's decisions (2026-11-18): a plain backup only (no CI, PRs or deploys on GitHub); off until the owner turns it on; account and repo chosen per project; the owner's own `gh` sign-in, with no credential of Lou's in the distro; Actions turned off on the repo; repo named after the project folder; `data/` backup left for a later brief. Spec: `docs/github-backup-spec.md`.
- Engine: `src/github-backup.mjs`. Settings in `<project>/.solofactory/backup.json` (gitignored, no secret). The token comes from `gh auth token --user <account>` at push time and reaches git only through a one-shot credential helper and the child's environment. Push: `HEAD` to `main` with `--force-with-lease` (a rollback moves `main` back; older commits stay reachable by their tags), then every `solofactory/*` tag, never forced. Before each push: the repo must still be private, and the new commits must hold no key-shaped value. A remote `solofactory-backup`; `origin` is never touched.
- Factory: `backupRelease` runs after a tagged release completes, in the background. Events `backup.pushed` / `backup.failed`; a failure never fails the run.
- Hub: Settings gains *Backup to GitHub* (Connect, Use an existing repo, the on/off switch, Back up now, Open on GitHub, Disconnect; repo, account and last backup as plain text; amber only for a failure). The Live app panel shows one gray backup line, or the amber reason with Retry.
- API: `GET|PUT|DELETE /api/projects/backup`, `GET /api/projects/backup/accounts`, `POST /api/projects/backup/connect`, `POST /api/projects/backup/push`.
- Upgrade: no migration. With no `backup.json` nothing changes and nothing calls GitHub.
- Tests: `test/github-backup.test.mjs` (10, a local bare repo stands in for GitHub).
- Docs: spec, SPEC §4, README, manual Live app section.

### Release tags for generated apps

Each release of a generated app that passes its deploy checks (health, metrics contract, home page) is tagged `solofactory/release/<n>` in the app's own git repo. Before, only a rollback made a tag (`solofactory/rolled-back/<id>`), so a good version had no name to go back to by hand.
- Engine: `tagRelease` in `src/factory.mjs` runs after the deploy passes and before the run completes. It commits anything uncommitted (`factory: release <n>`), adds an annotated tag, records `release: {number, tag, commit, at}` on the run and emits `release.tagged`. Best effort: a git error emits `release.tag_failed` and the run still completes.
- Numbering: one past both the highest release tag and the count of the project's other shipped runs (rolled-back ones included). Numbers never repeat. A project shipped before this change carries on its count, so its next release is not "release 1". Relaunch, restart on start and Dismiss, then Relaunch never tag.
- Rollback: the rolled-back release keeps its tag; the `rollback` record adds `release` and `previousRelease`, and the message names the release it went back to (*Rolled back to Pocket Pulse (release 1)*). The rollback offer names it too.
- Hub: the Live app header's *release N* now comes from the tag (it showed the project's count of all runs, failed ones included); a muted line under the address shows the git tag. Runs from before tags show their place among shipped runs.
- Upgrade: no migration. Existing runs and projects are untouched; the first release after the update is tagged with the carried-on number.
- Tests: `test/release-tags.test.mjs` (4: tag order and commit, legacy count, failed tag never fails the deploy, rollback keeps tags and never reuses a number). Full suite 523/523 on Node 22.23.5.
- Docs: SPEC §4 Release tags, README, manual Live app section.

### Node 24 and 26 LTS

Node 26 became the Active LTS in late October 2026 and Node 24 moved to Maintenance LTS (security fixes to 2028-04-30). SoloFactory supports both. The old "newer than supported" warning on 25+ dated from before 26 was LTS; better-sqlite3 has shipped Node 26 prebuilds since 12.10, and 13.2.0 installs on 26.13.1 with no compile.
- Settings: `package.json` engines `^24 || ^26` (was `>=22`); `.nvmrc` and `.node-version` say `26`; CI runs the suite on Node 24 and 26 (it ran Node 22 only).
- One rule, `src/node-version.mjs`: 24 and 26 are supported; other majors from 22 up run with a warning; below 22 will not start. `post.sh` (install and Update now) warns on any unsupported major (it warned only above 24, so it warned on 26); `run.sh` refuses below 22 instead of only when Node is missing; the server prints a `warn` line at startup and `/api/config` reports `node`; the page shows *Switch to a supported Node* once per Node version. Nothing blocks a runnable major, so projects keep working.
- Update now: the unattended agent is told never to install or switch Node itself, only to report the warn line with the runbook fix.
- Tests: `test/node-version.test.mjs` (the rule, and every setting naming the same majors); update prompt and `/api/config` assertions. Full suite 518/518 on Node 24.22.3 and on Node 26.13.1.
- Docs: README, INSTALL (A2 table and version note, A4 and B3 now install 26 with an nvm/fnm option, U2 warn note, U4, new-install checklist, Fixing a bad install), distro instructions and template, manual start section, DEVELOPING Node version section. Release note for members: the next release's INSTALL "If they were below" note.

### Flaky tests fixed (2026-11-18)

Two tests turned 3 of the last 18 CI runs red, and a third failed under load (runs 43975374301, 43976454700, 44220157155). Each fix removes the cause; nothing retries.
- `test/update-run.test.mjs`: the tests slept 20 ms and then expected the background update to have finished. Under CPU load it had not (12 of 24 parallel runs failed; CI run 44220157155). Run 43976454700's half-written `update.json` was already fixed by the atomic save. The update runner now exposes `settled()` (and the server `updateSettled()`), and the tests await it. After: 0 of 40 parallel runs failed under the same load.
- `test/restart.test.mjs` had two causes. (1) `freePort()` took a port from the kernel's ephemeral range and released it, so another test file's server could take it, answer, and keep the "dead" app live. It now picks a free port in 20000-31999, below every OS's ephemeral range. (2) Two runs created in the same millisecond tied on `createdAt`, and `list()` then ordered them by random id, so the older run could pass for the newer one and relaunch (the CI failure at the "older completed run" test; a forced tie fails it 3 times in 10). `JobStore.create` now gives each run a strictly later `createdAt`, and a new test creates 40 runs back to back and checks the order.
- `test/project-last-run.test.mjs` failed once in a full suite under CPU load (likely the pre-push failure during the 0.12.0 release that passed alone). Its "parked" run had no `startedAt`, so the scheduler saw no blocker and started the queued run; the test passed only while that start lost the race with its fetch. The parked run now has `startedAt`, as every real parked run does, and the queued run stays queued.
- Docs: DEVELOPING *Verify the factory* has the three rules for tests that hold under load.

## 0.12.0: live apps restart, rollback, four-tier gates (2026-11-17)

Minor release: live apps come back when SoloFactory starts, a data backup step before a data-changing update deploys, rollback of a shipped update, and release-from-green-CI gates. Upgrades from 0.11.0 use the same safe update (Update now, the copy prompt or the update skill); projects and run states are untouched.
- Docs: README, SPEC §4/§9, manual (Live app, Work list; header 0.12), DEVELOPING gate tiers, INSTALL *If they were below 0.12.0* note.
- Smoke: three-brief set on the Claude profile defaults on f455025: Habit Ledger passed (run dac80169), Household Inventory 11 of 11 and Voice Notes 6 of 6 passed on rerun ($14.87, 42 min). The first Household Inventory try ran out of final-review repairs on three bad-input bugs in a row (not a regression; class-wide hardening repair is planned for the next release).

### Four-tier gates

Built from `docs/four-tier-gates-spec.md`, which takes four picks from the four-tier validation article. The 0.11.0 smoke runs showed that gates are 2-4% of run time, so test-result reuse and test time budgets were skipped.
- Release only from green: `scripts/ci-green.mjs` checks that the Linux CI `test` workflow passed on the exact commit, and the versioned `pre-push` runs it on a push to main that changes the version.
- Versioned hooks: `scripts/hooks/pre-commit` (staged `.mjs` files must parse) and `scripts/hooks/pre-push` (the old local full-suite hook plus the release check); `npm run hooks` turns them on.
- Stage budgets: smoke rows record `stageMin` (planning, implement, review, repair, gates). `smoke.mjs` flags stages over `STAGE_BUDGETS` (override with `SMOKE_BUDGETS`), and the table gains Plan, Review, Repair, Gates and Over budget columns.
- Early crash: an app that exits on its own within 2 min of starting records `deployment.earlyExit`; the Live app panel shows an amber line naming Relaunch and the rollback target. Nothing rolls back automatically.
- Tests: `test/ci-green.test.mjs` (verdict, and both hooks run in a throwaway repo), `test/early-crash.test.mjs`, and new `test/measure.test.mjs` budget cases.
- Agents: `.aai/instructions.md` (now tracked) holds the common rules: run `npm run hooks`, never use `--no-verify`, release from green CI. `CLAUDE.md` and `AGENTS.md` hold only Claude- and Codex-specific notes and route there.
- Docs: DEVELOPING gate-tier table, hooks and release-from-green flow, smoke budgets; SPEC §4 early exit; manual Live app section.

### Live apps restart, data backup, rollback

Built from `docs/live-app-restart-rollback-spec.md`.
- Restart on start: apps the server stopped (or that died with it: a crash, a forced quit, a power cut) start again when SoloFactory starts, on their old port when free; an app the owner stopped stays stopped. `SOLOFACTORY_RESTART_APPS=0` turns it off.
- Data backup: an update to an app with data, whose features change how it stores data, asks the owner to back up `data/` (Needs you row and run-card checkbox). Only the deploy waits; confirming deploys with no model call.
- Rollback: the newest shipped update offers *Roll back to the previous release*: hand edits committed and tagged `solofactory/rolled-back/<id>`, tree reset to the run's base, previous release relaunched, `data/` untouched; the owner is told to restore the backup when the data's shape changed.
- Tests: `test/rollback.test.mjs` (8, including rollback refused while a run is running or queued) and the restart tests (including an app left live by a crash).
- Docs: README follow-on paragraph; SPEC §4 Owner controls and §9 HTTP surface; manual Live app and Work list sections.

## 0.11.0: the project hub (2026-11-16)

Stable release of the 0.11 line: both alpha builds below plus a rebuilt hub page, design A (`docs/project-hub-ui-spec.md` is the source of truth; mockups in `notes/project-hub-ui-mockups/`). The engine is unchanged by the UI work: every control from 0.10 is still reachable, moved to the new layout. Revert point for the layout: tag `hub-ui-pre-impl`.
- Layout: a left rail with the Work list (Needs you, Running, Queued, Done for every project, fed by `/api/board`) and Menu; a header with the project switcher, the amber needs-you line, the theme menu and the Run, Documents and Live app tabs; the Guide thread in the middle; resizable panes. The Factory board page, the top-bar selects and the stage rail are gone.
- Draft spec: the Guide's brief shows in Documents as *Draft spec* with Read and Edit, and the Guide writes Markdown the hub renders safely. A sizing card offers Read the draft spec and Send to the factory; nothing queues until Send. The final review runs once per Send or Resubmit; a brief the review rewrote queues on the next press without a second review.
- Revise the spec: on the run card, the run panel and the spec viewer, for stopped and shipped runs (*Revise and resubmit* on a cancelled run). Resubmit queues a new run, rolls back the stopped run and hides it so one spec shows once; a shipped run stays in Done.
- Run view: `Step N of 7 · <stage> · Feature x of y: name` from the engine's real stage, the steps and features with Done, Now or To do, the run Q&A (Moving?, Healthy?, How far?, Needs you?, Safe to resume?), Activity with filters, and the Recovery box with spend and every recovery action (waive, approve, prepare or retry a repair plan, plan help packet and upload, revise inputs).
- Controls: Pause after this step, Cancel run, Resume, Restart from here, queue order up and down, Remove from queue, and a ··· menu with Copy recovery packet, Start over from scratch, Dismiss and Report this run. Live app: Open, Stop, Relaunch and the traffic metrics.
- Profiles: Claude (Guide Opus medium with the advisor, planning and review Opus low, coding Sonnet medium) and Codex (`gpt-6.1-sol` medium and low, coding `gpt-6.1-terra` low) are built in; custom profiles are saved to `profiles.json` (`PUT /api/profiles`) and picked per project from the Guide box. `SOLOFACTORY_CODEX_MODEL` and `SOLOFACTORY_CODEX_REASONING_EFFORT` still win. Fixed: the Settings picker snapping back to Claude.
- Attach: documents go inline, images upload to `.factory/uploads/`, each shown as a removable chip.
- Feedback: Menu → Feedback and Report this run open a Problem or Improvement form with Preview, Copy report and Copy & open email; the Menu shows Update available or Check for updates; a background-run strip and `(N) needs you` in the tab title replace the extra banner.
- Not in this release: the metro run map and stage rail, the earlier-messages pager, the pick card's sizing alternatives and suggestion chips, adopting an existing folder (draft spec in `docs/adopt-existing-app-spec.md`), editing project settings, run artifact links.
- Upgrade: a 0.10.17 install seeded with runs in every state (shipped, cancelled, failed, paused, mid-build, queued) and stopped uncleanly keeps every project and run on 0.11.0; the mid-build run comes back interrupted with Resume. Fixed on the way: a project whose interrupted run had a queued run behind it reported the queued run, so the needs-you line missed it (`test/project-last-run.test.mjs`); the Work list showed only the active project's runs and now lists every project's from `/api/board`, each row naming its project and switching to it on click.
- Update now: the update panel's **Update now** button runs the INSTALL update step (U2) with the open project's AI (Claude Code or Codex, headless), then restarts the server as a child on the same terminal so Ctrl+C still stops it, and the page reloads and says what changed. It refuses outside an installed copy and while anything is building or queued, blocks new runs while it works, and takes only a JSON POST from this machine. A failed update leaves the version as it was and points to `update.log`. Checked by hand: a scratch install updated and restarted on the new version from the button, and SIGINT to the process group stopped both processes.
- Docs: update notice and manual describe Update now; README; INSTALL 0.11.0 note mentions it. Earlier: manual rewritten for the hub (§1–§11, six new screenshots, Profiles and models in §10); README for design A; INSTALL update note for 0.11, the alpha note retired, and U4 checks that runs kept their states; anatomy diagrams linked from the README.
- Fix (tester report): a review that cited evidence under data/ failed with no unfinished checks, so "Prepare repair plan" was offered but always refused. Bad evidence now fails its check as unverified with a reason naming the file, so repair planning works; git-tracked fixtures under data/ count as evidence, owner data still does not.
- Tests: 492/492 (with the settings, project-last-run, review-evidence and update-run tests); full suite rerun at the tag.
- Smoke: three-brief set on the Claude profile defaults (the release tree on 0d098ef, before the review-evidence fix, which touches only review validation): Habit Ledger 3 of 3, Household Inventory 12 of 12, Voice Notes 5 of 5, all passed; $19.97 total, 61 min.

## 0.11.0-alpha.2: repair-plan, token and Queue fixes for testers (2026-11-12)

Second alpha zip, same terms as alpha.1 (testers only, not on `main` or AIMM).
- A scoped repair plan whose new feature writes a file an independent kept feature also writes is no longer rejected by the disjoint-writes check, whose remedy (add a dependsOn or split the file) only the unchangeable kept feature could apply. `validateRecoveryPlan` now adds the kept feature's `dependsOn` on the new feature itself; kept writes are untouched and merging stays idempotent. Found probing the same kept-copy path, not in a run. New test in `test/feature-recovery.test.mjs`.
- Docs: SPEC *Feature recovery within a preserved run*, kept-feature dependsOn paragraph.
- Queue no longer loops on a revised brief. Lou, revising cancelled run 2026-11-11-c5a00e9b in reading-list, saw the Guide say "press Queue" after every review, and Queue only ran the review again or failed with a blank error. Two causes: the review adds `manualChecks: []` to a brief from before 0.11, and the client compared whole briefs, so every review read as "adjusted" (now compared per section, an empty default counts as unchanged); and a draft opened before alpha had no `replaces`, so POST /api/jobs refused it as `revise_blocker_changed` and told the owner to reopen Revise brief, which reused the same stale draft. The refusal now saves the current holder to the draft, returns it as `replaces`, and the Queue button shows it; the next press queues. Browser error reports now carry the message as well as the stack (Safari stacks have none). Tests: `test/e2e.test.mjs` revise tests.
- Docs: manual §4 (the Queue button changes when another run holds the project).
- Docs: INSTALL alpha-tester note names any alpha zip and the two new stops; manual Settings table gains `SOLOFACTORY_SYMPTOM_THRESHOLD` and `SOLOFACTORY_AGENT_MAX_TURNS`.
- Docs: `docs/alpha-testing.md` refreshed for alpha.2: *New in alpha.2* (shared-file edits, flaky final-test rerun, symlink start, repair-plan dependsOn, step limit, repeated-failure stop, Queue loop fix, the two settings with defaults 150 and 4), a Revise brief → Queue item to try, the waived smoke as a known limit, `[alpha.2]` titles and *Updating from alpha.1*. The alpha.2 zip built at the tag still holds the alpha.1 guide.
- Smoke: waived, the provider change only adds `--max-turns` (default 150, above the p99 of 77 real turns) and the controller change only adds an opt-out repair stop; covered by watchdog and telemetry tests. Lou may run the three-brief set before sending.
- Token and loop guards (branch feat/token-loop-guards off b395f1d, 2026-11-07):

From a member's Windows (WSL2) Claude build that used a week of subscription usage. The run ceilings (workers, cost, tokens) and the `/dev/null` fix (0.10.2) already cover most of it; three gaps remained, now closed:
- `claude -p` gets `--max-turns` (`SOLOFACTORY_AGENT_MAX_TURNS`, default 150, 0 off). 320 real turns in local logs: p50 18, p90 42, p99 77, max 141. An `error_max_turns` result (exit 0 or 1) fails as `agent_turn_cap`, never a hard-timeout continuation.
- Symptom loop: attempts record a `symptom` digest (output with `:line:col` and `line N` removed too). `repeatedSymptom` stops repair when the last `SOLOFACTORY_SYMPTOM_THRESHOLD` (default 4, 0–20, 0 off) attempts in a scope share it whatever the candidate; `details.loop.kind` is `symptom` or `unchanged`. Default 4 never fires before the default budget (3 failures); it guards raised or re-granted budgets. Recovery card, incident and `nextAction` wording follow the kind.
- drive.md: poll every 5 minutes, stop after 2 hours without change, one Resume/retry/recovery-plan per owner yes.
- Tests: watchdog (symptom unit, controller stop at attempt 3 with budget 6, default budget unaffected), telemetry (argv, cap at exit 0 and 1, 0 off, invalid value). Not exercised: a real Claude CLI reaching `--max-turns`.

## 0.11.0-alpha.1: Brief page alpha for testers (2026-11-12)

Alpha release candidate, sent to testers as a zip only. Not merged to `main`, not published to AIMM, so the update pill never offers it to other members. It holds the new Brief page and everything below that was unreleased after 0.10.17.

- Alpha packaging: `docs/alpha-testing.md` (what to try, known limits, how to report, how to go back). `distro/run.sh` sets `SOLOFACTORY_ISSUES_URL` to `https://github.com/coachlou/soloFactory/issues` unless the owner set one, so **Search existing issues** and **Open GitHub** show next to the email route. Testers prefix titles with `[alpha]`.
- Update notice: an alpha install now compares its release part, so it sees *Update available* once 0.11.0 or later is on main; an older stable release such as 0.10.18 is not offered. A prerelease on main still never counts as newer. Test: `test/update-check.test.mjs`.
- Docs: new `docs/alpha-testing.md`; INSTALL *Installing an alpha zip* note in U3; manual §3, §4 and the Revise brief row (from the branch); README feedback section names the default issues URL.
- Docs: manual screenshots retaken in demo mode for the alpha UI. The completed run (§5) and paused run (§7) now show **Revise brief**, and the paused run shows the *Spent so far* line. Two new shots: the Brief page at phone width with the Guide as a rail (§3), and the final review holding a direct edit with **Queue anyway** (§4). The phone shot is shown at 320 px (`figure.phone`).

- The Brief page from the *Brief workspace mockups* canvas, option "B, cleaner". The interview and review pages become one page: the brief as a cream document, the Guide in a sticky sidebar, a bar with the status line, a View/Edit switch and a queue button that names what queuing does. Edit mode rewrites a section in place; the edit is saved at once (`PATCH /api/interview/draft` gains `edits`) and held against later Guide turns that drop it. The Guide box saves unsent text on its own, so the mockup's Save for later button is gone. Queue now runs a final Guide review of the exact brief (`POST /api/interview/turn` with `review: true`; new "Final review before queuing" section in `skills/factory-guide.md`, sized to the change for a revision) and queues only on ready with the brief unchanged; otherwise it shows the question, the adjusted sections, or **Queue anyway** when an owner edit kept being dropped. Phone width folds the Guide into a rail. Built on the uncommitted Revise brief work from main. Checked: e2e 31/31, `test/brief-edits.test.mjs` 2/2, `test/interview.test.mjs`; browser runs in demo mode at 1280 and 390 px. Docs: manual §3 Shape the brief, §4 Queue a run and the Revise brief row (new screenshots), README. Notes: `notes/new-ui-test-branch.md`.

- SoloFactory now starts when its folder is reached through a symlink. The install test of the 0.11.0-alpha.1 zip, unpacked under `/tmp` on a Mac (a symlink to `/private/tmp`), saw `start.sh` print its banner and exit 0 with no server: the entry check compared `process.argv[1]` (the `/tmp` path) with `import.meta.url` (the real `/private/tmp` path), so the server never started. Every earlier release has the same check. It now compares the real paths of both, and a missing `argv[1]` counts as no match. The generated Pocket Pulse fixture app had the same check and is fixed too. New test: `test/port.test.mjs` starts the server through a symlinked folder. Not a smoke path, so no new smoke is needed.
- Docs: INSTALL troubleshooting row (*start.sh prints its banner, then nothing*).

- A flaky test no longer fails a run at final integration. Run 2026-11-12-b1da8f4b (Voice Notes): `npm test` passed, the last repair fixed a QA bug in unrelated code, then `[TR-RETRY]` failed once on timing and the run stopped with the repair budget spent. Now, at final integration only, a failing `test` or `proof-*` gate reruns once before any repair, at no repair cost; a cased gate redoes its case results. A pass on the rerun is recorded (`gate.flaky` event, `job.flakyGates`) and sent to the final review as `flakyGates`, judged as a likely race. A second failure goes to repair with the rerun's output, as before. Timeouts, install, lint and build never rerun, and a failing gate during a feature build still goes straight to repair. Every repair prompt now says a test that passes on rerun is a bug to fix, never "intermittent". Cost: every real final-gate failure (QA bug proofs included) runs twice before its repair, usually seconds. Plan: `notes/factory-gap-fixes-plan.md`.
- Docs: SPEC §12 final review and deployment; manual *Follow a run* gates paragraph.

- A feature may now edit an existing source file that an unbuilt feature owns. Run 2026-11-12-d07bfd16 (Voice Notes) failed after 2 of 6 features: QUEUE needed one line in `src/server.js` and an `update()` method in `src/store.js`, both owned by features not built yet, so the writes gate refused them, while the builder and repair prompts promised the controller would add such files. Repairs 2 and 3 trusted the prompt and changed nothing. Now the gate widens into such a file, records it as `sliceStats[id].shared`, names the owner in `slice.writes_widened`, and the owner's build and scoped review prompts carry one line about the change. New files, deletions and other features' tests still fail, a file a set-aside feature owns is still refused, and a feature with shared edits is never set aside (the run parks). The prompts now say to keep such an edit minimal, and plan review says an entry point or shared store a feature must change belongs in its writes. Plan: `notes/factory-gap-fixes-plan.md`.
- Docs: SPEC §12 declared writes, broken-proof and set-aside bullets.

- The smoke script refuses a real-provider run before it starts when a brief names a newer Node than the one running the controller (the briefs say Node 24). On 2026-11-10 a full set on a container whose default was Node 22 spent about $8 and parked all three briefs as `plan_blocked`: the plan reviewer correctly rejected a plan for a runtime the controller lacked. Every brief is checked before the first run, so a mismatch spends nothing; fixture runs are free and unchecked. Docs: DEVELOPING.md smoke section.
- Owner actions no longer get a false "worker is still running" 409 just after a run parks. A run writes its parked state (for example `paused` with a `ready` repair plan) before the scheduler frees the project's writer slot: the slot is freed only after the settlement reads the final state and logs any failure. A click on **Approve and continue repairs** in that window was refused. Found as an intermittent failure of the e2e test *HTTP feature recovery requires matching approval and respects the project writer* under full-suite load (1 of 2 runs, 409 at `recovery-start`; 8 of 8 passes alone). Reproduced every time with a 300 ms delay before the slot is freed. Now `recovery-plan`, `recovery-start`, `recovery-review`, `resume`, `restart`, `retry`, `dismiss`, `inputs` and `waive-proof` first wait up to 10 s for this job's own run to settle when the saved job is already parked. A run that is still working is refused as before. Checked: the test passes with the 300 ms delay; `npm test` 5 of 5 runs, 430/430. The test is unchanged.
- Security in review and at the gates. The final and feature reviewers now also check input validation at trust boundaries, path handling under `data/`, committed secrets and unsafe auth or session defaults. A controller `secrets` gate fails verification when a file the run added or changed matches an API key or bearer-token pattern (the shapes feedback reports already scrub, now in `src/credentials.mjs`); it reports only `file:line` and shares the repair budget, and a follow-on's shipped tree is not rescanned. Every project gets an owner-edited `.aai/review.md`, scaffolded once; the review request names it as `reviewPolicy`, outside the verified `sources`, so existing runs are not flagged `inputs_changed`. Updating scaffolds `review.md` into existing projects; it is committed at the next factory commit, so a parked run's recorded candidate may differ once and re-verify. Docs: SPEC §6, §8 and the completion review gate, README, manual Projects and Release QA. Spec: docs/sdlc-hardening-spec.md item 6.
- A run now also parks as `run_budget_reached` (*Run token ceiling reached*) once its agents reported `SOLOFACTORY_MAX_RUN_TOKENS` tokens (default 40,000,000, cached input included; `0` turns it off). The cost ceiling only counts cost Claude reports, so it never held a Codex run; both CLIs report tokens. The default was first 25M, about $30 at the 0.10.12 smoke's rate (0.75M tokens per dollar), but the 2026-11-10 real smoke ran 0.84M (Habit Ledger, 3.33M tokens, $3.98) and 1.14M per dollar (Voice Notes, 8.28M, $7.25), where 25M is only about $22 and would have parked long Claude runs before the cost ceiling. At 40M the cost ceiling still fires first on Claude across that range. Any owner continuation grants another allotment, as for the other two ceilings; a run parked before this release takes its allotment from its recorded spend. A run already over 40M tokens when the owner updates parks at its next worker. Docs: manual Settings row and *Spending ceilings*, README, INSTALL troubleshooting row, drive.md, SPEC §7. Spec: docs/sdlc-hardening-spec.md item 2a.
- Deploy now checks the home page. After `/health` and the metrics contract pass, the controller fetches `/`: a 5xx, no answer, or an empty body on a 2xx fails the deploy as `page_check_failed`, with the same bounded repair as a broken metrics route (the repair gets the status, the response body and the deployment log). A 4xx with a body passes, so an API-only app still deploys. The new app is stopped and the previous release stays live, as with any failed deploy. Review prompts are unchanged, so the review A/B is not confounded. Docs: SPEC §4 deploy row and §5 output contract, manual Lifecycle. Spec: docs/sdlc-hardening-spec.md item 8a.
- Release smoke gate: `build-distro.sh --check` (so `npm test`) now fails on an untagged version whose changes since the last tag touch `src/prompts.mjs`, `src/providers.mjs`, `skills/factory-guide.md` or `src/factory.mjs`, until `smoke/results.jsonl` has a passing real-provider row for every brief at or after the last commit that touched one of them, or the version's own PROGRESS heading has `- Smoke: waived, <reason>`. Smoke rows now record their `provider`, so fixture dry runs never satisfy it; older rows without one count as real. CI's tagless checkout skips the gate. Docs: DEVELOPING.md release smoke rule. Spec: docs/sdlc-hardening-spec.md item 3a.
- A follow-on release now starts beside the live one and replaces it only after its own health and metrics checks pass. Before, `deployLocal` stopped the previous app first, so a follow-on that failed deploy left the owner with nothing running. Now the previous release stays live, and a parked follow-on's card says where it runs (`GET /api/jobs/:id` returns `previousRelease`); if it is not running, the card offers **Dismiss, then Relaunch**. A relaunch whose app fails its checks no longer leaves that app running. Known limit: the dashboard stops polling a parked run, so a fallback that dies while its card is open shows the button on the next reopen or reload. Checked: 412/412 tests; fixture smoke set; a demo-server follow-on run (fallback live while parked, then killed, Dismiss then Relaunch restores it) and the same flow clicked in Chromium. Docs: SPEC §4 and §9, README, manual Lifecycle, drive.md dismiss row. Spec: docs/sdlc-hardening-spec.md item 1.
- Risk-gated per-feature review for smoke A/B (dev-only `SOLOFACTORY_FEATURE_REVIEW=all|risky`, default `all`, saved on the job and kept on retry). Under `risky`, a feature skips its scoped review unless one of these holds:
  - an obligation has no cases;
  - a case is on the browser surface;
  - it closes a check no case cites;
  - it edited an earlier feature's proof.

  Recovery always reviews. The final review audits every unreviewed feature (skipped, or built in a batched repair plan) from scratch. That also closes an existing gap: batched-recovery features got no obligation-level review. Every final-review bug is emitted as `review.finding` against the feature whose files it touches. The ledger gains Reviews, Skipped, Skipped findings and Unattributed findings. Rejected: a plain on/off skip, and an adaptive "skip after 2 clean reviews" rule. The defects the scoped review catches pass every gate, so nothing could ever turn reviews back on. Analysis: `notes/per-feature-review-flag.md`.
- Docs: SPEC describes the `risky` skip and the unreviewed-feature final audit. DEVELOPING covers the review A/B and the new ledger columns. The member manual is unchanged, because the setting is dev-only (`scripts/internal-env.txt`).
- Stopping a built app now stops its whole process group. `npm start` runs `sh -c node …`; where `/bin/sh` does not exec its command (dash on Ubuntu/WSL), a SIGTERM to npm alone left the app running on its port. Found when the first CI run hung: all 49 e2e tests passed, then the file never exited because orphaned fixture apps held its pipes. CI job now capped at 5 min (suite takes about 1). The second CI hang was the real root cause: `close()` listed live runs before an in-flight queue drain launched its run, so that run was never cancelled and deployed an app after shutdown (reproduced locally by delaying the drain 300 ms: hang; with the fix: 37s). `close()` now waits for the drain first, and a deploy no longer spawns once its run was stopped or the server shut down.
- The Guide interview moves from Sonnet to Opus at medium effort, with an Opus advisor (`SOLOFACTORY_CLAUDE_GUIDE_MODEL`, `_EFFORT`, `_ADVISOR`; empty advisor turns it off). Builders and repairs stay on Sonnet. Claude Code sets an advisor model only, not its effort.
- CI: a GitHub Actions job runs `npm test` (which runs the distro check first) on Linux on every push and pull request. Members run WSL; the suite had only ever run on macOS.
- Smoke set: `node scripts/smoke.mjs` runs the fixed briefs in `smoke/briefs/` (Habit Ledger, Voice Notes) one after another, each in a fresh home under `.solofactory/smoke-runs/` on an ephemeral port with a $15 default cap, and appends one row per run (result, features, first-pass, repairs, plan blocks, cost, $/feature, wall) to `smoke/results.jsonl`; `table` prints the ledger, `summarize <run dir>` scores past runs at no spend. Run by hand before releases that change prompts, models or the controller. Checked against arm B: dc4129e4 scores passed, 4 of 4, 1 repair, $11.90, 34 min.
- Docs: manual Settings table gains the three Guide rows; README and SPEC model notes updated. SPEC describes broken-proof updates and the edited-proofs review; Tests, CI and the smoke set move from README (which ships) to a repo-only `DEVELOPING.md`; README keeps the free demo. First smoke rows (84f5da7, Opus low): Habit Ledger passed 3 of 3, $4.41, 13 min; Voice Notes passed 6 of 6, 1 repair, $5.59, 22 min.
- A later feature may update an earlier feature's proof test that its own change broke. Run 2026-11-09-bb64b19c (Habit Ledger, arm B): ADD-HABITS' `test/habits-html.test.js` pinned the `<li data-habit-id=…>Read</li>` row, MARK-DONE had to change it, and the rerun proof failed three times: the repair prompt forbade editing another feature's tests and the writes gate would have refused it, so each repair gave up in about 20s. Now, when an impacted earlier proof fails inside a feature's checks, its test files go on the feature cursor (`brokenProofs`); the writes gate widens into those files only (non-recovery features) (modified, not new; still never a file an unbuilt feature owns) and the repair prompt names them, allowing an expectation update to the new contract that keeps every check. Any other test edit still fails the writes gate.
  - Rejected: checking proof ownership on first plans. With `ownership: true`, all six saved smoke plans fail, because nearly every feature shares `src/app.js` with FOUNDATION; the check would block plans, not this defect.
  - All broken earlier proofs reach one repair. The live retest of bb64b19c (restart from ADD-HABITS) showed the fix work for `habits-html` and `habits-api`, then fail on `habits-validation` with the repair budget spent: checks stopped at the first failing gate, so each broken earlier test cost its own repair. Now a failing earlier-feature proof does not stop the pass: the remaining earlier proofs run, and one failure carries every failing command (`details.commands`) and all their output, so a single repair updates every broken test.
  - Accepted risk: a repair can now weaken an earlier proof. Backstops: the feature review and the final-integration rerun of every proof. Those backstops were weaker than stated: the cursor (and `brokenProofs`) is cleared once the feature is verified, the feature reviewer was told not to reread earlier features' tests, and the final reviewer not to re-audit obligations, so a weakened proof that still passed reached no reviewer. Now the edited test files stay on the feature's `sliceStats` (`editedProofs`), both the feature and the final review requests carry `editedProofs` (feature → files), and both reviewers must open those files and block an edit that weakened what the test proved instead of updating it to the new behavior.
  - Recovery-plan ownership check removed (`assertProofOwnership`, wbs.mjs; its `ownership` option in feature-recovery.mjs). It rejected fresh repair plans whenever a later feature edited an earlier feature's file without listing that feature's test, which is nearly every plan on an app with a shared entry file. It guarded nothing: recovery features never run earlier features' proofs in their own checks (`reachedProofs` is skipped under a recovery cursor), so a broken earlier proof surfaces at final integration, where the repair has no writes gate.
    - Confirmed by a member report on 0.10.17: scoped repair plans were blocked by `assertProofOwnership` because `validateRecoveryPlan` appends the kept copies (`request.keep`) with their original writes, which the planner cannot change. Reproduced against the v0.10.17 source; passes on main.
- A feature's own failing proof is no longer reported as a broken earlier proof. A feature's own acceptance items reach the checks with bare ids (`UI-1`), and the earlier-proof test looked only for the `SLICE-ID.` prefix, so any own-proof failure since 0cb4bd5 told the repair "this feature's change broke an earlier feature's proof (its own test)" and invited it to rewrite that test's expectations. Found in review, not in a run.
- Feature builders are told to give every form control an accessible name that says which item it acts on when it repeats per row. Run 2026-11-09-dc4129e4 (arm B fresh): an unnamed per-habit checkbox cost a final-review round and a repair.
- No change for the chained-cases plan blocks seen across the Opus-medium smoke runs: the planner already shares `PLAN_CHECKLIST` with the plan reviewer, which forbids cases that depend on test order or on a step their action never performs.

## 0.10.17: docs gate in pre-release QA (2026-11-08)

- `npm test` (via `build-distro.sh --check`) fails when `src/` reads a `SOLOFACTORY_*` setting missing from the manual's Settings table (test-only ones in `scripts/internal-env.txt`), or when this version's PROGRESS entry has no `- Docs:` bullet. The ambient-library release runbook gains a docs-review step before tagging.
- Docs: manual Settings table gains the six Claude/Codex model and effort rows. No INSTALL note: nothing for owners to do.

## 0.10.16: update notice documented (2026-11-08)

- `docs/update-notice.md` (with screenshots) explains the update pill for owners. The manual gains an *Updates* section under *Start the factory* and a `SOLOFACTORY_UPDATE_CHECK` settings row. The INSTALL runbook gets a *below 0.10.15* note so the updating agent tells owners about the pill.
- Docs: INSTALL *below 0.10.15* note, manual *Updates* section and settings row, new `docs/update-notice.md`.

## 0.10.15: internal doc out of the distro (2026-11-08)

- `docs/wip-vs-scrappy-successor.md` (internal analysis) is untracked and gitignored so it no longer ships; it stays on disk locally. 0.10.14 was never published.

## 0.10.14: update notice (2026-11-08)

- Update notice: at start, on page load and from a *Check for updates* button, the factory reads `version` from the public `coachlou/soloFactory` main `package.json` and, when it is newer, turns the header button into an *Update available* pill whose popover shows both versions and the paste-in update prompt; nothing covers the work, so the owner updates when it suits them (the INSTALL runbook via `gh api`). No polling, 3s timeout, a 10-minute in-process cache, silent on failure except a manual check ("couldn't check"). Off with `SOLOFACTORY_UPDATE_CHECK=0`, always off under `node --test`. `GET /api/update`. Test: `test/update-check.test.mjs`.
- Planned runs (planVersion 2) skip the slice contract, so the specification prompt never carried the test-command rule and Node 26 failed on `node --test test/`. The rule now sits in the shared spec text (85c02af). Closes the 0.10.12 known leftover.

## 0.10.13: Sonnet builders (2026-11-08)

- Claude builders and repairs default to Sonnet (`SOLOFACTORY_CLAUDE_MODEL`, was Opus); the Guide interview follows. Planning, plan review, correction and reviews stay on Opus at low effort. Reason: one member's run filled a 5h subscription window on Opus builders. Smokes: Habit Ledger 0 repairs, $4.08 for 6 features; a recorder-like Voice Notes brief (WAV upload, background transcription queue, retry, resume after restart) 6 features, 1 repair, 0 review blocks, $5.23, 19 min.
- The specification stage's PLAN.md gets the same `node --test` test-script rule as the feature planner.
- Install runbook: a *below 0.10.13* update step.

## 0.10.12: safe-to-resume answer, test-command fixes (2026-11-08)

From the builder-model smokes for one member's 5h-window report (notes: `builder-model-ab-smoke.md` in the side-session folder).

- Stopped runs: when Resume is the offered step, the card says whether the run stopped on a limit or an error and counts progress since the last Resume (5a2367a).
- Test command: the planner and the first feature's build prompt require `commands.test` `["npm", "test"]` with a plain `node --test` script (`TEST_SCRIPT_RULE`). Every earlier smoke arm wrote `node --test test/`, which Node 26 loads as a module, and paid a repair at integration.
- The first feature runs the whole-suite test gate even when it has proofs, so a broken test command fails on FOUNDATION instead of at integration.
- Planner: a test reads and asserts only on files its own feature writes (`OWN_FILES_RULE`). A FOUNDATION case that banned spawning in every `test/` file broke on a later feature's e2e test.
- Smoke on merged main 3c5ad7a (Sonnet builders, Habit Ledger): 6 features, 18 workers, 0 repairs, 3.05M tokens, $4.08, 14 min. The shipped `npm test` passes 39/39. Before the fixes, the same brief cost 1–3 repairs per run.
- Known leftover: the specification stage's PLAN.md can still name `node --test test/`; the feature planner overrides it.
- Install runbook: a *below 0.10.12* update step; the Windows note no longer suggests `wsl -e bash -lc '<command>'`, which broke on the runbook's single-quoted commands.
- Tests: 400/400.

## 0.10.11: cost ceiling, saved drafts, long-duration checks (2026-11-07)

From one member's report: a brief was lost when the browser tab closed, and a 20-check run spent about $64 of reported cost over three usage windows before anyone was asked.

- The Guide's draft brief is saved to `.factory/draft-brief.json` as the interview goes; reopening the page restores it, *Start over* clears it, and starting a run deletes it.
- A run parks as *Run cost ceiling reached* (`run_budget_reached`) once the cost Claude reports for it reaches `SOLOFACTORY_MAX_RUN_COST_USD` (default 30, `0` off). Turns with no figure (killed, Codex) are skipped, so the sum is a lower bound; Resume grants another allotment of both ceilings.
- The brief scan flags checks that need hours or days of real time or media ("recordings up to 6 hours", "delete after 30 days") and the Guide rewrites them to a short sample or a test clock, with the long limit as a setting.
- The run dashboard lists `job.notices` under the subtitle.
- Also shipped (from 8d9ad6f): killed workers' usage counts toward the run's totals, `Bash(node:*)` is allowed, and old projects' lead instructions are refreshed.
- rc2, from the real Claude smoke (habit tracker, 6 slices, ceiling $3: parked at $3.09 and $6.10, resumed both times, finished live at $6.69): the brief scan no longer flags seeded history ("30 days of seeded history"), and a second park names the raised limit instead of the per-grant ceiling.
- Tests: a gate failure stamped with another build reruns on Resume with no repair turn, and a repeat failure parks on this build without renewing the budget, then offers the repair plan; a `gate_infrastructure` park on a spent budget still offers Resume. The crash-on-rerun classification itself is covered by the cased-gate test in `consolidation.test.mjs` (the feature harness's gates are not cased).
- Not changed: the repeated-failure detector (`repeatedFailure`, three identical attempts). With two repairs per feature the budget runs out at the same attempt a changed-code loop rule would fire, so a looser rule would only act after an owner Resume, which the owner chose.
- Install runbook: the 0.10.11 notes are their own *below 0.10.11* step, so a member updating from 0.10.8–0.10.10 gets them; drive.md names the cost ceiling under `run_budget_reached`; the manual covers saved drafts and long-duration checks.

## 0.10.10: notices for chat-posted briefs (2026-11-06)

A brief posted straight to `POST /api/jobs` (the chat path, no Guide turn) skipped the brief scan, so unprovable checks (live Gmail, scheduled tasks, fixed drive paths) and the over-12-checks warning never showed. The handler now runs the same brief notices as the Guide's review screen, returns them in the `202 {job, notices}` response and stores them as `job.notices`; it never blocks. `/retry` carries the notices onto the new job, and drive.md documents both.

## 0.10.9: docs for 0.10.8 and Windows (2026-11-06)

Docs only. The install runbook's update notes match 0.10.8: a gate that failed on an older build offers Resume (a free rerun) instead of a repair plan, and a new note covers the spend line, the run worker ceiling and the Guide's check rewriting. Windows (WSL2) is stated plainly: python3 in the Ubuntu essentials, Windows `/mnt/c` copies of node or claude, CRLF, `gh` on Ubuntu 20.04, an agent with a Windows shell hands commands to the Ubuntu window, and Track B is marked untested on a real Windows machine. The manual, drive.md and README catch up (0.10 badge, `bash start.sh`, `projects/`, `manualChecks`, `SOLOFACTORY_MAX_RUN_WORKERS`).

## 0.10.8: stale gate failures rerun first (2026-11-06)

From the same member's run: a 0.10.1 gate failure (Node's fsync crash, fixed in 0.10.2) was still planned around on 0.10.3 from its stored output. Every gate failure now records the SoloFactory build that saw it. When the factory has changed since, Resume reruns that gate on the new build first, at no model cost, and only a failure there leads to a repair plan; the run card says why. A set-aside feature keeps the build that recorded its failure, and waive-proof stays offered.

## 0.10.7: provable briefs (2026-11-06)

From the same member's run: its PRD froze checks no offline proof could pass (live Gmail, a Windows scheduled task at 09:00, `D:\` paths), so every review re-blocked them. The Guide now knows what the factory can prove and rewrites such checks (sample files, logged OS commands, a test clock, `<DocsRoot>`), moving the live part to `manualChecks`, which the spec writes into a "Checked by hand after install" PRD section that planning, audit and review never cover. A keyword scan sends a ready brief back to the Guide once when it still finds such a check; leftovers and a brief above 12 checks show as notes on the review screen. Runaway guards: any owner step after the worker ceiling (retry plan, approve, Resume) now grants the next allotment, where before a ceiling hit during repair planning had no way forward; the recovery approval screen says how many approvals in a row verified no feature.

## 0.10.6: bounded recovery (2026-11-05)

From a member's WSL run that spent $38 rebuilding 25 features after one gate failure. A first gate failure in the ordinary build now gets a repair plan for the failed feature only; the rest of the approved plan is kept. Before any recovery approval the run screen shows what the run has spent (workers, tokens, cost when known, elapsed time, repair turns the approval grants). A run-wide ceiling, `SOLOFACTORY_MAX_RUN_WORKERS` (default 150, 0 disables), parks a run with `run_budget_reached`; Resume grants another allotment. Build workers no longer get pointed at instructions outside the project.

## 0.10.5: docs audit (2026-11-05)

Docs only. The install runbook now checks `gh` and names the bash syntax error a signed-in but uninvited member sees; the Node range reads 22 to 24 everywhere; drive.md covers waive-proof and HOST; the manual's home path is corrected.

## 0.10.4: audit hardening (2026-11-05)

Ten fixes from the process audit. The server refuses to start on a non-loopback HOST. Cancel and the
watchdog stop an agent's whole process group, and a worker counts as alive while any member of its
group lives. events.jsonl appends are serialized per job. Plan approval fails when its commit fails,
so a restart cannot erase the plan. An app that exits right after launch is recorded as stopped, not
live. Sign-in, network and permission outages are read only from provider transport lines. Deep globs
that reach into a literal write directory are caught. Agent changes to data/ are reported after each
turn. Two unbounded test wait loops now fail after 30s instead of hanging.

## 0.10.3: optional lint gate (2026-11-03)

An app's factory.json may now declare commands.lint (an argument array starting with npm, node or
npx). When it does, lint runs as a gate before the tests at every check, including features whose
suite is skipped, and a lint failure goes to repair like any other gate. Apps without it keep the
three required gates, so existing projects behave exactly as before. Build prompts offer the lint
command when the stack has a standard linter or type checker. A disallowed lint executable is an
invalid manifest. Cherry-picked from feat/lint-gate (b6d6f1b) onto the 0.10.2 release.

## 0.10.2: Linux/WSL test-reporter crash (2026-11-03)

A member on WSL2 (Node 22) reported a feature parked as *Repair budget exhausted* with 4/4 tests passing.
Cause: cased proof gates sent the case reporter's stream to /dev/null; Node 22 fsyncs a reporter
destination on close and Linux refuses fsync on /dev/null, so node --test exited 1 after a clean run.
macOS accepts it, so it never showed here. Fixed: the reporter writes to a throwaway log in the run's
folder; NODE_OPTIONS paths are escaped (Node drops unescaped backslashes, which broke Windows paths);
a non-zero exit after a clean node:test summary with a Node-internal stack parks as
gate_infrastructure without a repair turn. The existing real-reporter tests in consolidation.test.mjs
failed on Linux with the member's exact EINVAL before the fix and pass after it.

# SoloFactory progress

## 0.10.1: real-provider smoke fixes (2026-10-17)

Real-provider smoke (SMOKE-0.10.0-REPORT.md): Claude 3/3, Codex 2/3 after fixes. Fixed: owner waiver
for a faulty reviewer BUG test (required reason, repairer note, visible on completed runs);
reviewer tests sanity-check their harness; newer Node accepted; planner no longer lets an earlier
feature's test pin behavior a later feature changes. Verified on real runs: Codex Habit Ledger and a
new Reading List brief (Node 24 spec) both completed. Waiver verified through the real server and API
with a hand-planted BUG proof; no real reviewer produced a wrong test in the final runs.

## Requested next: feature and slice recovery (2026-10-07)

First implementation added after the second broad recovery cycle failed. Owner
requested staged recovery within a preserved run after the
photo-library review exposed a broad unfinished backlog. See
[feature-slice-recovery-spec.md](docs/feature-slice-recovery-spec.md) for the
flow, preservation rules, implementation entry points, and acceptance tests.
The current photo-library run is parked, so installation can occur without
interrupting its worker. Verification and installation status follow below.

## Outcome

A local-first web application whose subscription-backed Factory Guide interviews one
owner, produces a durable PRD,
implementation plan, and acceptance contract, uses an authenticated subscription-backed
coding-agent CLI to build the app, runs deterministic install/test/build gates, repairs
bounded failures, launches a health-checked deployment, and shows live build and app
telemetry without a third-party analytics service.

## Non-goals

- Multi-user accounts, teams, permissions, billing, or enterprise deployment.
- Distributed queues, parallel workers, agent marketplaces, or arbitrary workflows.
- Storing API keys or metering per-token API usage.
- Claiming OS-level isolation for code executed on the owner's machine.

## Proof required

- Unit tests for intake and lifecycle invariants.
- End-to-end run using a deterministic fixture agent and a real generated Node app.
- Browser walkthrough of intake, review, running, evidence, and completion states.
- Factory server and generated app both answer health checks.

## Status

- [x] Product boundary selected.
- [x] Subscription-backed Codex CLI confirmed installed and signed in with ChatGPT.
- [x] Specification complete.
- [x] Factory implementation complete.
- [x] Factory Guide interview skill and coverage ledger complete.
- [x] Build and generated-app telemetry dashboard complete.
- [x] Automated verification green: 12/12 tests, including real HTTP deployment.
- [x] Real Codex subscription interview turn passed the strict response contract.
- [x] Browser verification green at desktop and 390px mobile width; no console errors.
- [x] Factory launched at `http://127.0.0.1:4173` with Codex detected as signed in via ChatGPT.
- [x] Replaced the fixed wall-clock timeout with output-aware idle timing plus a separate
      total safety cap.
- [x] Added one bounded same-session Codex continuation for clean idle timeouts, with no
      model call during backoff and no retry on known blockers.
- [x] Added structured recovery, same-run stage-aware resume, and a copyable HITL recovery
      packet; **Start over** is now a secondary action.
- [x] Full regression suite and live browser recovery walkthrough after server restart.
- [x] Pinned subscription-backed Codex factory work to `gpt-5.6-sol` for new and
      resumed sessions; interactive model changes can no longer switch a run to Astra.
- [x] Defaulted factory Codex work to low reasoning effort to conserve subscription
      capacity; both model and effort remain explicit environment configuration.
- [x] Added a specific incompatible-model recovery diagnosis instead of generic
      `provider_failed`, preserving the same-run recovery path.
- [x] Made the deployment telemetry gate accept both privacy-safe route lists and
      aggregate route-count maps; generated apps may use either documented aggregate form.
- [x] Cleared stale recovery cursors when resuming/completing, so a later deployment-only
      failure resumes at deployment and cannot replay build or review agent turns.

## Final regression and recovery pass (2026-09-03)

The complete suite runs green on the shipped tree: 19/19 tests pass (`node --test
test/*.test.mjs`), including the deterministic fixture HTTP journey, the legacy-blocker
HTTP recovery test, same-run resume, the output-aware idle/hard-cap timer tests, and the
classifier test proving a "permission denied" phrase inside a successful agent message is
not treated as a live blocker.

The factory server was restarted from the current tree (`node src/server.mjs`) and now
serves the owner-facing recovery surface for the preserved Snap & Go Nutrition run
(`2026-09-03-22af0b00`) at `http://127.0.0.1:4173`:

- `GET /api/jobs/2026-09-03-22af0b00` reports `state: failed` with
  `recovery.canResume: true`, `filesPreserved: true`, and a clean two-blocker diagnosis:
  package/registry network access (`network_unavailable`) and Xcode not selected for
  command-line builds (`xcode_not_selected`). The earlier "permission denied" misfire no
  longer appears — that phrase exists only inside the acceptance specification text in the
  build log and is correctly ignored.
- `GET /api/jobs/2026-09-03-22af0b00/recovery-packet` returns the copyable HITL handoff
  naming the failed stage, preserved workspace, the exact build log path, and both
  recommended actions, ending with "Do not start over or redo completed work…".
- All preserved artifacts serve 200: PRD, PLAN, ACCEPTANCE, requirements, and the
  validated `factory.json` manifest.
- Restarting the server was idempotent: the run stayed `failed` (no `interrupted` flip), no
  spurious events were appended, and the persisted version-2 recovery was not re-derived.
- The UI contract renders the recovery card (`aria-live`) with **Resume current run** as the
  primary action and **Copy recovery packet** / **Start over** as secondary ghost actions,
  populated from the API recovery block.

No model call was spent during this pass; the pending local action remains the owner's
`sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer` before a real
resume turn.

## Current native toolchain finding

`/Applications/Xcode.app` and TestFlight are installed. The active command-line developer
directory is still `/Library/Developer/CommandLineTools`, so `xcodebuild` cannot use the full
Xcode toolchain until the owner switches it to `/Applications/Xcode.app/Contents/Developer`.
This is now reported as a concrete recoverable blocker rather than a generic timeout.

## Browser-discovered repair

The first live walkthrough found that the factory server's `PORT` could leak into generated
app test commands. The generated fixture then tried to bind the factory's own port and the
controller correctly failed the run after its repair budget. The controller now removes
inherited `PORT` and `HOST` values from build gates unless explicitly supplied for deployment,
and generated servers start only when executed directly. The regression suite was rerun with
`PORT=4173` and passed 12/12.

## Vertical-slice SDLC strategy lands (2026-09-03)

A run can now choose between two build strategies at creation (`job.sdlc`):

- **single** (default, v0 behavior untouched) — one implementation turn for the whole app.
- **slices** — the specification worker also writes `.factory/slices.json` (2-6 vertical
  slices); the controller validates it (`src/wbs.mjs`: unique ids, concrete acceptance
  criteria, dependencies only on earlier slices, no dependencies on the walking skeleton),
  then executes one bounded agent turn per slice with controller-run gates after each:
  `install` once on slice 1, `test`+`build` per slice. Repairs stay scoped to the failing
  slice; the whole-project gate, review, and health-checked deploy still run after the last
  slice. `Resume current run` continues at the interrupted `sliceIndex`; finished slices are
  never replayed.

Comparison data: `job.sdlc`, per-slice `job.sliceStats` (duration, repairs, verify runs),
and a telemetry `summary` block (strategy, slices planned/completed, agent turns, repairs,
gate runs) are available per run via `/api/jobs/<id>/telemetry` and the slice plan is a
served artifact.

Observed (commands actually run, results actually observed):

- `node --test test/wbs.test.mjs` → 6/6 pass (plan validation, ordering, next-executable,
  mutation safety, dependency rules).
- `node --test test/factory.test.mjs` → 8/8 pass, including three new slice tests:
  full two-slice lifecycle with exactly one install, in-slice gate repair with per-slice
  stats, and a slice-mode resume that preserves partial workspace and completes all slices.
- `node --test test/e2e.test.mjs` → 3/3 pass, including a real HTTP slice-mode journey:
  reaches `completed`, serves the final slice's UI (`/Record your daily score/`), and
  exposes the slices artifact.
- `node --test test/*.test.mjs` → **30/30 pass** (was 20 before this work). Single-mode
  behavior and prompts are unchanged for existing runs.

Files: `src/wbs.mjs` (new engine), `src/factory.mjs` (`buildSlices`, slice-aware resume,
telemetry summary), `src/prompts.mjs` (slice spec/build/repair/continuation prompts),
`src/fixture-provider.mjs` (deterministic two-slice plan + per-slice writes),
`src/store.mjs` / `src/server.mjs` (sdlc persistence + validation), `public/` (build-strategy
selector + strategy stat), `SPEC.md` §12.

## Slice-plan quality gates land (2026-09-03)

Follow-up to the vertical-slice pass: tightened the spec worker's decomposition contract and
made the plan validator enforce quality instead of only structure.

What changed:

- `src/prompts.mjs` — the slice-mode specification brief is now a decomposition methodology:
  decompose against the frozen scenarios/workflow, never the file structure; each slice is
  the smallest increment that delivers whole scenarios end-to-end, keeps the app runnable
  with its whole suite green, adds no speculative or duplicated criteria, and depends only
  on earlier slices whose outputs it uses; cross-cutting constraints (health/metrics
  contract, mobile, keyboard, build) belong to the walking skeleton; a numbered self-check
  runs before the file is final.
- `src/wbs.mjs` — new enforced gates: scenario-coverage (every frozen acceptance scenario
  SC-1..SC-n must be tagged `[SC-n]` on at least one slice criterion; a missing tag parks
  the run naming the uncovered scenarios), duplicate-criterion rejection across slices
  (re-implementation is the top slice waste), and `demo` normalization (rejected when too
  thin) so every slice has an observable completion.
- `src/factory.mjs` — the plan validator now receives the frozen brief's acceptance-scenario
  count, so coverage is checked against the actual contract.
- `src/fixture-provider.mjs` — fixture plan conforms (SC-1 tag, demos).

Observed (commands run, results observed):

- `node --test test/wbs.test.mjs` → 10/10 (added coverage-required, missing-scenario
  reporting, thin-demo rejection, duplicate-criterion rejection).
- `node --test test/*.test.mjs` → **34/34 pass** (30 before this pass); single-mode runs
  and prompts unchanged.

## Front-loaded quality: interview scenarios and plan second opinion (2026-09-03)

Two of the three proposed front-loading improvements landed; the third (per-slice demo audit
during final review) is deliberately deferred until real slice-mode runs show gated slices
are not being delivered end-to-end.

What changed:

- `skills/factory-guide.md` + `src/interview.mjs` — acceptance scenarios are sharpened at the
  source: the Guide must write each scenario as one observable behavior an automated test
  could prove (split bundled behaviors, name observable outcomes, prefer 2-6 scenarios, add
  failure cases, never repeat a behavior), and the ready validator rejects duplicate
  scenarios and oversized (>400 chars) ones.
- `src/prompts.mjs` — `planReviewPrompt`: a fresh-context second-opinion decomposition
  review (scenario coverage SC-1..SC-n, walking skeleton contract, verticality/demoability,
  dedupe, dependency order) that may rewrite `.factory/slices.json` in place and nothing
  else.
- `src/factory.mjs` — slice-mode runs take the plan review after specification and before
  any build turn (`reviewSlicePlan`), validating the plan before AND after the turn; a
  reviewer leaving the plan invalid parks the run fail-closed as `invalid_slice_plan`.
  `job.planReviewed` records completion so resume never double-runs it. Resume from a
  failed plan review re-enters the specification stage where the plan can be corrected.

Observed (commands actually run, results actually observed):

- `node --test test/interview.test.mjs` → 7/7 (new: duplicate-scenario rejection,
  oversized-scenario rejection).
- `node --test test/factory.test.mjs` → 10/10 (new: plan review runs once before the first
  build turn; a plan review leaving the plan invalid parks `invalid_slice_plan` naming the
  missing scenario, and resume recovers to completed).
- `node --test test/*.test.mjs` → **38/38 pass** (34 before this pass). Single-mode runs,
  prompts, and gates unchanged.

Files: `src/interview.mjs`, `skills/factory-guide.md`, `src/prompts.mjs`, `src/factory.mjs`,
tests above, `SPEC.md` §12.

## Preserved Snap & Go recovery completed (2026-09-05)

Run `2026-09-03-22af0b00` resumed from its preserved workspace and completed. The
factory is explicitly pinned to `gpt-5.6-sol` with low reasoning effort, the missing
lockfile was repaired, test/build gates passed, contract review completed, and the local
health/telemetry deployment is live. Final factory regression: **40/40 pass**. Live checks
returned `status: ok`, finite aggregate telemetry, and zero server errors.

## Feedback reporting shipped (2026-09-06)

Spec: `docs/feedback-reporting-spec.md`. WP1 added `src/feedback.mjs` and
`POST /api/feedback/preview` (allowlisted diagnostics, fingerprint, scrubber, 400/413
validation, store-only reads so previewing never mutates run evidence). WP2 added the
`<dialog>` in `public/`, `.github/ISSUE_TEMPLATE/{problem,improvement}.yml`, and the
`SOLOFACTORY_ISSUES_URL` README section.

Observed:

- `node --test test/*.test.mjs` → **54/54 pass** (40 before). New: 11 unit tests including
  the leaky-fixture privacy test, 3 HTTP cases including byte-identical `state.json` /
  `events.jsonl` before and after preview.
- Browser walkthrough (embedded Chromium, 800px and 390px): Feedback and Report this run
  open the dialog with focus on Title; Problem mode preselected with diagnostics ticked for a
  failed fixture run; preview showed `quality_gate_failed`, `verifying`, the fingerprint and
  lifecycle table with zero forbidden strings; `<script>` and `#` in user text rendered inert;
  Copy report set the clipboard; Escape closed the dialog and focus returned to the trigger;
  with `SOLOFACTORY_ISSUES_URL` set, search and new-issue URLs carried title and template
  only.

## Projects as git repos (2026-09-07, in progress)

Definition (owner): a project is a workspace the factory builds into — a git repo living
at `<root>/<project>/` or `<root>/projects/<project>/`. Decisions: the factory commits at
stage boundaries (spec, each passed gate set, completion); run evidence lives inside the
project at `.solofactory/runs/<id>/` (gitignored).

- [x] Step 1 — `src/store.mjs` project-rooted (`appDir` = repo root, runs under
      `.solofactory/runs/`, `init()` = `git init` + `.gitignore`), `src/factory.mjs` commits
      at boundaries, spec-created-code check compares against a pre-turn snapshot.
      Interim: server points at `<home>/projects/default` until step 2.
- [x] Step 2 — server project registry: `GET/POST /api/projects`, `POST /api/projects/select`
      (409 while busy unless `cancel:true`), `SOLOFACTORY_ROOT` replaces `SOLOFACTORY_JOBS_ROOT`.
- [x] Step 3 — UI selector lists projects (name · last run · run count) + "+ New project";
      switching while busy → confirm → cancel → switch; active project's run history.
- [x] Docs/distro: `distro/run.sh`, `distro/instructions.md`, README, SPEC.

Observed: `npm test` → **56/56** (new: project-repo lifecycle with exact commit sequence;
HTTP registry with 409-while-busy, cancel-and-switch, per-project run lists, traversal id →
404). Demo browser walkthrough: header shows project + run selectors; "+ New project…"
created `projects/second-app` and switched; a build started there; switching back to
`default` mid-build raised the confirm, cancelled the run (`second-app` last run =
cancelled), and showed `default`'s completed run. On disk each project has the app at the
root, three `factory:` commits, a clean tree, and gitignored `.solofactory/runs/`.

## Project workspaces (2026-09-12)

Spec: `docs/project-workspaces-spec.md`. Selecting `projects/<name>` makes it the current
workspace: any directory under `projects/` is a project (`git init` on first open), it gets a
project-owned `.aai/` scaffolded once from `templates/project/` plus `CLAUDE.md`/`AGENTS.md`
anchors, the Factory Guide runs inside it with its transcript in
`.aai/memory/interviews/guide.log` (ignored), and context is committed at stage boundaries.
Installed folders on 0.1.0 predate the selector; the 0.3.0 sync delivers both.

Observed: `npm test` → **61/61** (new: scaffold-once/never-overwrite store test; e2e asserts
the guide's cwd/logPath are the active project and a hand-seeded `projects/seeded/` is
listed and initialised on select).

## Distro verification + install/update runbook (2026-09-13, 0.4.0)

`scripts/build-distro.sh` (was `build-distro-docs.sh`) now verifies the package, not just
copies INSTALL.md: required distro files exist, every `APP_FILES` path exists, and every
directory `src/` reads from the app root is shipped (dot-paths are runtime state and skipped).
`npm test` runs it as `pretest`; `npm run distro` rebuilds. `docs/INSTALL.md` gained a Step 0
fork (new install vs update, with a detection one-liner reading `.ailib/manifest.yaml`) and a
self-contained update path U1–U4 with its own done-list.

## Metrics schema self-heal at deploy (2026-09-14, 0.8.2)

The generated app's build/test/build gates never see the metrics endpoint's field names —
only the deploy step's `validateMetrics` did, and it wasn't in the repair loop. A generated
app naming a field `uptime` instead of `uptimeSeconds` passed every gate, then failed at
deploy with an error too vague to act on, parking the run for the owner to fix by hand.

`METRICS_SCHEMA` (a single constant in `src/prompts.mjs`) now spells out the exact field
names in the specification, walking-skeleton, and single-mode build prompts. `validateMetrics`
names which fields are missing or non-numeric and returns the received top-level keys in
`error.details`. A metrics schema mismatch at deploy now runs one repair turn against that
detail, reruns install/test/build, and redeploys — sharing the same bounded repair budget as
every other gate; unrelated deploy failures (crash, timeout) still park immediately.

Observed: `npm test` → **70/70** (new: prompts assert the field names are present; a deployer
stub that fails once with `invalid_metrics` then succeeds reaches `completed` after exactly
one `repair-1` turn, with the failure file recording the received keys).

## Feedback by email (2026-09-14, 0.8.3)

Member installs never set `SOLOFACTORY_ISSUES_URL`, so the feedback dialog's GitHub buttons
were hidden and a copied report had nowhere obvious to go. The dialog now names
support@coachlou.com with the subject "SoloFactory Feedback", and a **Copy & open email**
button copies the server-rendered report and opens a `mailto:` with address and subject only
(the body stays on the clipboard — mailto length limits). GitHub buttons still appear when the
variable is set.

Observed: `npm test` → **70/70**. In the browser, preview enables the button; clicking it
copied the report and relabelled to "Copied — paste into the email" with no console errors
(an initial `event.currentTarget`-after-`await` null bug was caught here and fixed).

## Attach specs and mockups to the interview (2026-09-18, 0.8.4)

Members with an existing spec had to retype it in 12,000-character pieces. The per-message cap
is gone; the transcript as a whole is capped at 400,000 characters so one interview still fits
the provider context. **Attach files** in the composer reads text documents in the browser and
inlines them into the user turn under the filename (no server storage). Images upload to the
active project's `.factory/uploads/` and the turn references the path; the Factory Guide skill
now reads attached images before answering. Long pasted turns collapse in the chat with a
"Show full message" toggle. Also: creating a project now uses a native dialog because embedded
browsers (the Claude desktop preview pane) block `window.prompt`.

Observed: `npm test` → **70/70**. In the preview pane, attaching a PNG and a markdown file
produced both chips, the PNG landed on disk as a valid image, and a `.sh` upload was refused
with 400. Not yet observed: a live Guide turn actually opening an attached image.

## Manual catches up with attachments (2026-09-18, 0.8.5)

- `docs/manual/index.html`: fresh interview screenshot from the demo instance showing the **Attach files** button; new paragraph in "Shape the brief" on attaching specs and mockups, the removed per-message limit, and folded long pastes; "Projects" now mentions the name dialog.
- No code changes. Released as 0.8.5 so the shipped manual matches 0.8.4's interview.

## Queue hint and a tolerant Claude parser (2026-09-18, 0.8.6)

- `src/providers.mjs`: the Claude CLI can print a plain-text line before its JSON envelope
  ("Background tasks still running after 600s; terminating."); the envelope is now the last
  `{` line, so a stray warning no longer fails a run at the parse step. Seen on the Assay IEW
  recovery run.
- `public/app.js`, `public/index.html`: the interview shows a hint under **Queue for the
  factory** when the selected project already has a run active, queued, or parked, saying
  same-project runs serialize and independent fixes are cheaper as one brief.
- Manual: one sentence in "Queue a run" for the hint.

Observed: `npm test` → **70/70**; hint verified live against a building follow-on run.

## Relaunch app and honest live status (2026-09-18, 0.9.0)

- A built app is a child of the SoloFactory server, so a restart killed it while the run kept
  saying live and showed a dead URL. `src/store.mjs` `recoverInterrupted()` now marks a live
  deployment stopped at startup when nothing answers at its URL; `telemetry()` does the same the
  first time the activity card finds it dead.
- The Live app activity card shows the app's URL, with "· not running" when stopped.
- `POST /api/jobs/:id/relaunch` + **Relaunch app** button (`src/factory.mjs` `relaunch()`): reuses
  `deployLocal` on a fresh port; newest run in the project only, since one app runs per project.
- Manual and SPEC §9 updated.

Observed: `npm test` → **72/72**. Not observed: clicking Relaunch in the browser.

## Token telemetry and the runs log (2026-09-26, branch token-telemetry)

- `src/providers.mjs`: both providers return `usage` ({inputTokens incl. cached, cachedInputTokens,
  cacheWriteTokens, outputTokens, costUsd, models}). Claude reads the `-p` JSON envelope
  (`total_cost_usd` is list-price-equivalent, reported even on a subscription); Codex sums
  `turn.completed` usage across attempts and reports no cost (`null`, never 0).
- `src/factory.mjs`: `agent.completed` events carry `stage` and `usage`; `telemetry().summary.tokens`
  holds the run total, a per-stage breakdown (slices and repairs folded), and `turnsWithoutUsage`.
- `<project>/.solofactory/runs.jsonl`: one line per run segment (start/resume → completed, failed,
  paused, cancelled) with harness version + commit, `SOLOFACTORY_VARIANT` (default `baseline`),
  provider/model, wall and per-stage time, turns, repairs, gates, and tokens. Totals are cumulative,
  so the last line per `jobId` is the whole run. Compare variants with e.g.
  `jq -s 'group_by(.jobId)|map(last)|group_by(.variant)[]|{variant:.[0].variant,runs:length,cost:(map(.tokens.total.costUsd//0)|add/length)}' */.solofactory/runs.jsonl`.
- Build telemetry card: "· 398K tokens in · 14K out" after elapsed time. No dollar figure
  (0.9.7): members are on subscriptions and read the list-price cost as an API bill; cost stays
  in `runs.jsonl`.
- Known gaps: a turn that throws records no tokens (it is counted in `turnsWithoutUsage`);
  interview turns are not counted. Any turn with unknown cost (Codex) makes the run's cost unknown.
- `test/telemetry.test.mjs` drives the real Claude/Codex adapters through fake CLIs on PATH, plus
  resume segments and mixed-provider cost. Suite: **78/78**.

Observed on two real Claude builds (e2e-yoga, 2026-09-27): per-stage tokens and cost landed in
`runs.jsonl` (rerun: 43.4 min, $7.89, of which $3.14 was two repairs). Codex usage and the UI line
are still not observed end to end.

### Repair fixes found from the telemetry (2026-09-27)

- **npm allowlist for headless Claude** (`src/providers.mjs`): `-p --permission-mode acceptEdits`
  silently denies unlisted shell commands, so repair agents shipped fixes they could not run
  (18 denials in one repair). Write-mode runs now allow `npm install`, `npm test`, `npm run build`.
  Replay of that repair from its pre-repair tree: all three gates passed in one turn ($2.19),
  against two turns ($3.14) in the original run.
- **Crash on launch gets one repair turn** (`src/factory.mjs`): `deployment_exited` is handled like
  `invalid_metrics`, with the tail of `deployment.log` and a note that only `PORT` and
  `NODE_ENV=production` are set. Unit-tested only; the real `SESSION_SECRET` crash did not recur.
- **Jev tried and removed.** TypeSafe's Jev was wired into interview steering, a spec gate and
  repair triage. Cheap and accurate, but in two builds and a repair replay it changed no outcome;
  the replay's environment hint gave no benefit over the plain prompt. Re-add a judge only for a
  concrete failure it would have prevented, and measure outcome change, not accuracy.

## Drive the factory from the chat (2026-09-26, 0.9.1)

- `distro/drive.md`: an agent runbook for using SoloFactory from Claude Code or Codex instead of
  the browser. The agent runs the interview itself (per `skills/factory-guide.md`), posts the
  brief to `POST /api/jobs` after the owner's explicit go, watches the run, and uses the recovery
  endpoints. No server changes; it is the same JSON API the UI calls.
- `distro/instructions.md` links to it, and the folder template no longer forbids driving the
  interview (new installs only; existing `.aai/instructions.md` is never overwritten).
- plugin.json 1.6.0, since the operating contract gained a mode.

Observed: the drive.md flow end-to-end in demo mode (create project, queue brief, `completed`
with a live URL, prd/plan/acceptance 200). A 2-character `primaryUser` was rejected as thin, as
documented. Not observed: a real-provider run driven from chat.

## Manual: work from Claude Code or Codex (2026-09-26, 0.9.2)

- `docs/manual/index.html` §11 tells owners the chat mode from 0.9.1 exists: what to ask, that
  the agent interviews them and waits for their go, and that the run shows on the board. It also
  covers the phrase to use in folders installed before 0.9.1, whose instructions still say browser.

## Chat orchestrator: where you are, what you can do (2026-09-26, 0.9.3)

Owners who prefer the chat get a guided loop instead of commands. `distro/drive.md` §0: the
agent reads board/projects/config, says where the owner is in plain words, and ends every
reply with 2–4 numbered options from a state table (no apps · app live · building · parked ·
blocked · several apps). Each option maps to an existing endpoint; anything else gets "the
factory can't do that yet". Adds the follow-on flow (add/change features, several at once,
checked one at a time) and chat-side problem reports via `/api/feedback/preview`.
`instructions.md` and the folder template route "hey solofactory" etc. there; manual §11
rewritten around a sample conversation. Demo-verified every row except live pause (demo runs
finish too fast). Known demo limit: the fixture's slice plan covers only SC-1, so a
multi-scenario `slices` follow-on parks with `invalid_slice_plan` in demo mode only.

## Error log and always-on chat reports (2026-09-26, 0.9.4)

Operational errors now land in one scrubbed, append-only `<SOLOFACTORY_HOME>/errors.jsonl`
(`at`, `version`, `source`, plus `code`/`message`/`jobId`/`project`/`status`/`request`/`action`
when known). Sources: `server` (every request that hits the catch-all), `run` (a run that
throws or settles as `failed`), `scheduler`, `browser` (every `showError` notice plus uncaught
errors and rejections, via `POST /api/errors`), and `chat` (drive.md tells the agent to log
each failed call). `GET /api/errors?limit=N` returns the latest entries. Strings are capped at
2000 chars and run through `feedback.scrub()`. No rotation yet. Chat "Report a problem with
the factory" is now offered last in every state, and routes to support@coachlou.com (subject
"SoloFactory Feedback") unless `config.issues` is set. Verified: new e2e test, a forced run
failure, and demo-mode browser errors.

## Live app safety (2026-09-26, 0.9.5)

The project folder is at once the live app's cwd, the builders' cwd, and a git repo the
factory commits with `add -A` and rewinds with `reset --hard` + `clean -fd`, so an app's saved
records could be committed, rewound, or clobbered by a build. Owner data now lives in a
gitignored `data/` (added to every project's `.gitignore` on init), and every worker prompt
says to keep it there and out of tests. A Claude/Codex session opened inside a project reads
"## The app is live" in its `.aai/instructions.md` (appended to existing projects too) and
steers changes to a follow-on build. drive.md has the chat confirm the app once per
conversation, re-check the active project before queueing, and never edit `projects/`.
A follow-on records the shipped release as `baseCommit` before building; Set it aside and
Start over reset to it (once, guarded by `dismissed`), resume keeps the half-built work, and
Relaunch works again on the restored release. Known gaps: an app that already stores data
outside `data/` is still tracked; owner hand-edits made after a failure are dropped by the
rollback. Verified: unit and e2e tests (76/76).

## Run telemetry and repair fixes (2026-09-27, 0.9.6)

Ships the token telemetry and the two repair fixes it exposed (see "Token telemetry and the
runs log" and "Repair fixes found from the telemetry" above): cost per run on the build card
and in `runs.jsonl`, headless Claude may run the npm gate commands, and a crash on launch gets
one repair turn. Verified: 83/83.

## Tokens, not dollars, on the build card (2026-09-27, 0.9.7)

The build card shows tokens in and out instead of a dollar figure. Members run on
subscriptions, and the CLI's list-price cost read as an API bill. Cost stays in `runs.jsonl`.
Verified: 83/83; the line checked by calling `usageLine` directly, not on a live card.

## Vendored coding rules for folders without ~/.aai (2026-10-07, 0.9.8)

`distro/DEPENDS` now lists `dev-rules`, so an install vendors the global coding rules at
`.ailib/dev-rules/`, and the stamped `.aai/instructions.md` Inputs table tells the harness to
read `~/.aai/rules/coding.md` and fall back to the vendored copy. On a machine or cloud
container without the owner's `~/.aai`, the factory's workers previously built against no
design rules at all. Verified: 83/83.

## Backlog

### SDLC hardening (proposal, rewritten and audited 2026-11-09)

Not implemented. Full design and a ranked effort/return table in
[docs/sdlc-hardening-spec.md](docs/sdlc-hardening-spec.md). Harness-neutral by rule: guarantees are
controller checks, budgets use what every provider reports. Top of the ranking: health-check a
follow-on release before stopping the live one (today a failed deploy leaves nothing running until
Dismiss → Relaunch); a token run ceiling (the cost ceiling never binds on Codex); a case-reporter
backstop for edited earlier proofs; a security review line, credential-file gate and
`.aai/review.md`; a page check at deploy. Later: adapter parity table and Codex per-stage models,
the smoke set as a release gate, a cross-run lessons script, Codex config isolation, incident
replay cases, browser evidence. Dropped: live-app incident briefs.

### Ask pane: run-aware questions while the factory turns (idea, 2026-09-18)

Not implemented. A chat pane beside a run that answers questions about it, read-only:
"why did review send everything to the queue", "what did the last repair change". Context
is the frozen brief, the evidence stream, the gate logs, and the diff, sent through the
existing provider (`claude -p`), so no new state or provider surface.

- Read-only by design. It never steers a running job: the brief is frozen at queue time and
  the acceptance scenarios are the contract review checks against, so mid-run steering would
  either mutate the contract or duplicate the interview.
- Hand-fixing a parked workspace stays with the recovery packet and Claude Code / Codex,
  which already have editing, shell, and permissions.
- One action: **Turn into follow-on brief**, which opens a new interview pre-filled from the
  conversation. That is where the value compounds; the chat about a misbehaving run becomes
  the next brief without retyping.
- Cost guard: summarize the evidence stream once per run and cache it rather than resending
  raw logs each turn. Slice runs produce long streams.

Prompted by the 2026-09-18 Assay IEW recovery, where diagnosing the run took a separate
Claude Code session reading `.factory/` files by hand.

### Gates do not hold a Claude slot (idea, 2026-09-18)

Not implemented. `SOLOFACTORY_MAX_ACTIVE_RUNS` caps runs, but a run holds its slot through
the deterministic gates (install, build, tests, health and metrics checks), which use CPU and
no Claude session. Release the slot while gates run and reacquire it before the next agent
turn, so another project's run can take its Claude turn in the meantime.

- Per-project serialization stays: runs in one project share a tree.
- Rejected alternative: one worker per pipeline stage with its own queue. Every stage here
  uses the same resources (a Claude session plus the working tree), so stage queues cap
  concurrency at the stage count and add head-of-line blocking behind a slow build. A
  per-run cap is the more flexible schedule for the same resources; gates are the only
  genuinely different "machine".
- Watch for: slot reacquisition ordering (a run mid-gates should not starve behind newly
  queued starts) and the evidence stream showing the wait.

### Patch lane: quick fixes without the release ceremony (idea, 2026-09-18)

Not implemented. Every brief today pays for specification, plan review, the review audit,
and a deploy. Right for a release, wrong for a bug fix: the 2026-09-18 Assay follow-on ran
17+ minutes and two one-file fixes in chat took ten each. Real practice is two lanes: patches
accumulate with unit coverage on what they touch, then one release pass runs end-to-end.

- Entry: "+ Quick fix" in the run dropdown. The coach asks only what you did, what happened,
  what should have happened; the card is a one-paragraph reproduction. Button: "Queue fix".
- Stages: build, gates, commit. No spec, no plan review, no review audit, no deploy. Three
  board columns (queued, building, completed); parked still applies.
- Reproduce first: the agent writes a test that fails for the stated reason before touching
  code. Cannot reproduce → park with "could not reproduce" and what was tried. The test is
  the review; that rule is what makes skipping the audit safe.
- Fix until the new test and the whole suite pass, same two bounded repairs. Commit with the
  reproduction card as the message. Live app untouched.
- Project shows "N fixes unreleased". Any full brief picks them up (builds on the tree);
  "Release pending fixes" runs a full release with an auto-brief listing the fix cards as
  must-haves and their tests as scenarios.
- Coach may escalate: "this is a release" hands the conversation to the full interview
  prefilled. Fix cards can carry gate env vars (e.g. a judge API key).
- Cost: one spec-free session plus a gate pass, roughly a third of a run. Still never beats
  a human-triaged chat fix for a one-liner; it is for walking away.

### Triage session: one engine under ask, triage, and patch (idea, 2026-09-18)

Not implemented. The ask pane, human-in-the-loop triage, and the patch lane are one
mechanism at three trust levels: the existing provider (`claude -p` with session
resumption, already how every stage runs) with the prompt coming from the owner instead of
a stage template, streamed into a pane.

1. Ask: run evidence plus tree as context, read-only tools. (The ask pane above.)
2. Triage with the owner: writes allowed, owner drives ("check why review queued everything",
   "make faithful a substring check", "commit"). Today's Claude Code session, inside the app.
3. Fix without the owner: same session, headless, reproduce-first prompt, suite as gate.
   (The patch lane above.) HITL only changes who writes the next prompt.

Must enforce, both partly exist:
- One writer per tree: a triage session takes the project's run lock; queued runs wait and
  the queue hint says so.
- Provenance: every session commit files an evidence record (transcript, diff, gate result)
  like a run. A commit without a story turns the project into an ordinary repo.

Not embedding a Claude Code terminal: the value is shared context, the lock, and evidence,
not the terminal. Build order: ask, then triage, then headless fix; each is the previous
plus one permission.

### Harness ideas from a coding-agent harness paper (idea, 2026-09-26)

Not implemented. Source: "Jev Engineering for Coding Agents" (independent synthesis of
TypeSafe design notes, Sept 2026; cost figures illustrative). Its thesis: the leverage is
in what the harness puts in front of the model each turn. Our stages already start fresh
from `.factory/*` files, so most of its cache-driven objections do not apply to us; these
are the parts that do, in build order.

1. **Token and cost telemetry per agent turn.** Done (see "Token telemetry and the runs log"). Today `factory.mjs` counts turns, gate runs,
   and repairs only. Parse usage from `claude -p --output-format json` (`total_cost_usd`,
   input/output tokens) and Codex's token report into the evidence stream. Prerequisite
   for 2; software-dev-factory's `claude.ts` usage capture is the model.
2. **Provider/model per stage.** The paper's routing trap (frontier → cheap → frontier costs
   ~1.5× pure frontier) comes from the cheap model reloading a transcript. Our stages load
   purpose-built files, so per-stage routing is cheap. Try: plan review and review on the
   other provider (free cross-model review); build on a cheaper model/effort. Judge on 1's
   numbers plus repair counts, not per-token price.
3. **Filtered gate output into repair.** Reading and command output dominate tokens (~2/3 in
   the paper's estimate; writing code <10%). Hand the repair turn the failing tests, first
   stack trace, and file:line hits, not the whole log; full log stays in evidence.
4. **Per-directory `GOTCHAS.md`, loaded by path.** Conditional instructions, not skills:
   when a slice touches `dir/`, the build prompt names `dir/GOTCHAS.md` (and ancestors).
   Reloaded every slice, so nothing summarizes it away. Repairs that fix a trap append to it.
5. **One shared evidence bundle per run.** Relevant files, diff, gate logs, found once and
   cached; the ask pane, triage, review, and any background eval/progress task read it.
   This is the ask pane's "summarize once and cache" guard, generalized. Read-only
   consumers never take the project lock.
6. **Dedup briefs against in-flight and recent work** at queue time (patch lane especially):
   warn when a fix card matches a queued/building brief or an unreleased fix.

Deferred: routing by file sensitivity (secrets/infra → first-party frontier only) matters
only once a cheap third-party provider exists.

## 2026-10-07 — completion gate defect

Observed household-photo-library runs completed although REVIEW.md listed missing core features and acceptance evidence. Added controller-enforced structured verdict covering intake must-haves and scenarios, fresh run token + contract digest, file evidence validation, bounded repair, resume validation and re-review after post-review/deployment repairs. Contract narrowing during repair is rejected. Added regression tests for single/slices, rejected/missing/stale/partial verdicts, missing evidence, repair budget, resume and scope narrowing. Existing unrelated untracked archives/.aai preserved. Local installation update follows passing checks; no public release/push.

## 2026-10-07 — actionable review recovery

Review recovery diagnostics include every unfinished MH/SC with its full requirement, all reviewer blockers, artifact paths and repair-budget guidance. Dashboard Guide receives the selected project’s latest run snapshot and matching recovery evidence; it must not treat an existing PRD as proof of delivery or claim chat resumes execution. Matching older terse failures are enriched read-only without rewriting run history.

Added regressions for complete repair diagnostics and Guide/recovery API context, including preservation of stored history. Full npm test: 103 pass, 0 fail. No generated application changes or subscription build started.

## 2026-10-07 — owner-authorized review recovery

An explicit resume of a review-rejected run now grants another bounded repair cycle without resetting attempt numbers, deleting previous failure files, or changing the frozen contract. Automatic retries never renew their budget. Added regressions proving a resumed exhausted run can repair and pass, and a still-incomplete run parks again within the new bound.

Validation: 105 tests pass. Installed local snapshot 3ca34d262676 in photo-library-prototype; owner-authorized same-run recovery is active.

## 2026-10-07 — feature recovery implementation

Added separate same-run recovery planning/approval/execution, full gap coverage and stale-approval checks, source/review preservation, scoped original-requirement evidence gates, durable per-feature checkpoints and repair bounds, scheduler controls and dashboard progress. Full npm test: 122 pass, 0 fail; diff check clean. Paused/failed runs supported; active runs must first use existing Pause. Per-feature live deployment remains deferred.

Recovery refinements: ready-plan feedback and revision history, prerequisite-only slices, full original owned-check reviews, correct per-feature/final integration budget bounds, and queued follow-on releases allowed behind recovery. Full suite 124/124; an existing 100ms process-start timing test failed once under load, then passed alone and in the full recheck. Browser confirmed plan list, acceptance disclosure, feedback and approval controls. Latest source needs installation after the current planner parks.

Final local installation: d7806ee5f25c; 124 tests pass. Approved corrected 15-feature photo-library recovery is running on the same run, first compatibility step active. Full app completion remains pending.

## 2026-10-09 — pre-build feature decomposition (spec/PRD-prebuild-feature-decomposition.md)

Every new run now plans before it builds: specification → feature plan (`slices.json` v2,
validated by `validateFeaturePlan`) → fresh plan review bound to plan digest, contract digest
and token → per-feature implement/check (gates + obligation proofs)/scoped candidate-bound
review/checkpoint commit through a persisted cursor → unchanged final review and deploy.
Budgets: 2 plan corrections, 2 repairs per feature, 2 for final integration, never refilled on
resume. `POST /api/jobs` defaults to planned features and refuses any other `sdlc` (400); the
UI strategy selector is gone. Historical single, v1 slice and feature-recovery runs still
resume (legacy tests now mark themselves `sdlc: "single"` or drop `planVersion`).

New `test/features.test.mjs` covers matrix rows 5–12 and 15 (planner app mutation, wrong verdict digest, reviewer
plan edit, stale plan on resume, scoped review, missing behavior with budget not refilled,
separate final budget, reviewer candidate edits and review cap, pause-at-review, failed
checkpoint, proof gates). A mutation that refills the feature budget on resume fails it.
The e2e HTTP journey now runs the default planned path and the 400 on `sdlc: "single"`.

Validation: `node --test test/wbs.test.mjs test/review.test.mjs` 39/39; `npm test` (distro
precheck ok) 145/145; `git diff --check` clean. Not installed; no active run was touched.
Claude now routes `feature-plan` to the reasoning profile; `plan-correction-N` stays on opus (plan with
the stronger model, build with the coding model). Codex still has one profile for every stage.

## 2026-10-09 — repair-plan recovery path (exhausted review budget)

Exhausted review → **Prepare repair plan** is the primary action; Resume is refused (409 /
`repair_plan_required`) and no longer renews the budget or reruns the same review (old
owner-resume renewal removed). The repair plan is a v2 feature plan validated by
`validateFeaturePlan` with `sources`: every obligation cites a `.factory/` contract or upload
path plus locator, with an executable proof. It goes through a plan review and up to two
corrections, then fails before any build. Approval binds plan digest, reviewed plan, baseline,
source review token, input snapshot (sha256 of contract + uploads) and contract. Replanning is
allowed from a parked running phase (mid-phase exhaustion). The dashboard lists the gaps,
proposed features, verification checks, blockers and allowance. Prior phases, plans and
evidence are preserved, and the full final review still gates completion. Tests cover all
features passing then the final review failing, exhausted Resume, omitted detailed
requirements (uncorrected/corrected), stale approval (specs, reviewed plan), interrupted and
successful recovery.
PRD §11: `originalChecks` is still MH/SC-only. Detailed obligations now reach recovery via cited
sources + reviewer comparison; new-run feature planning does not yet receive sources.
Validation: `npm test` (distro precheck ok) 154/154; `git diff --check` clean. Docs (README/SPEC)
updated identically. Not committed, not installed; no active run touched.

## 2026-10-09 — Codex review fixes: recovery shares feature safeguards

1. New-run feature exhaustion → Prepare repair plan works (reads `featureCursor.reviewRequest`;
   button shown); verified features stay done, gaps = approved plan's unclosed checks.
2–3, 6. Recovery runs through `proveFeature` with its own cursor: candidate-bound reviews,
   void-on-reviewer-edit, strict `checkpoint_failed`, substage resume (no re-implementation).
4. Input fingerprint (contract + uploads) enforced in plan currency, recovery execution, every
   final-review loop (`inputs_changed`), `validateReview` (so deploy too).
5. New-run planning gets `sources`; obligations cite path + locator; plan audit blocks omissions.
Regressions: one per finding in features/feature-recovery/review tests.
Superseded by round 2: the upload edge and the §11 gap are fixed below.
Validation: `npm test` 164/164; `git diff --check` clean. README/SPEC identical. Not committed.

## 2026-10-09 — Codex review round 2

1. Run input manifest = uploads the run's own transcript attached (`runInputs`); other briefs'
   uploads never enter it. Regression: features (mid-build + mid-review), review unit, e2e HTTP.
2. Changed inputs: `inputs_changed` everywhere, Resume refused, Prepare repair plan replans
   without a review (`replanForInputs`): names changed files, keeps verified features, reopens
   features that cited a changed file.
3. Legacy recovery phase without a cursor resumes at `checking`, budget untouched, no rebuild.
4. PRD §11: `proof.pending: "integration"` — skipped at feature time, the checks it proves read
   "pending integration proof", run as `proof-<id>` before the final review, final review covers it.
   Every feature still needs one proof runnable at build time.
Validation: `npm test` 172/172; `git diff --check` clean. README/SPEC identical. Not committed.
Mutation-checked: legacy migration, pending append, pending feature filter each fail their test when removed.
Left as-is: legacy v1 recovery obligations with `proof: null` stay scoped-review-only (unchanged behavior).

## 2026-10-09 — Codex review round 3: outstanding-proof ledger

Durable `job.outstandingProofs` written when a feature is verified (`recordPendingProofs`, wbs.mjs);
gates, final review, recovery planning and the dashboard read `pendingProofs(job)` instead of
re-deriving from whichever plan is current.
1. Pending proofs survive later repair plans: entries stay `pending` until the gate passes;
   `replanForInputs` marks a reopened feature's entries `superseded`.
2. Key `<plan digest 8>:<feature>/<obligation>` is the review check id and gate name — no
   collisions between an original and a repair plan sharing `POP-1`.
3. Failed proof gate with budget spent: `pendingProofFailure` → `repairsExhausted`, Resume refused,
   `replanForProof` builds the request from the obligation, command, expect and output tail
   (`review: null`); checks = the obligation's refs.
4. `pendingChecks(slice, { plan, outstanding })`: a check stays pending if any obligation in the
   plan or the ledger supports it, not only the closing feature's own.
Validation: `npm test` 176/176; `git diff --check` clean. README/SPEC identical paragraph. Not committed.
Mutation-checked: removing the ledger write fails 5 of the 6 round-3 tests (the plan-prerequisite case is covered by the plan path, as designed).
Left as-is: no `supersedes` schema field — only inputs-driven reopening supersedes; a repair plan that re-implements
a feature does not retire its earlier proof, which still has to pass. No shipped run has pending proofs
(feature uncommitted), so legacy jobs without the ledger need no migration.
Also: reviewer prompt now says to copy every requested check id exactly (ledger keys are not MH-n/SC-n);
dashboard lists outstanding integration proofs. Post-deploy repair (factory.mjs ~698) reruns the
outstanding proofs before its re-review — intended, the app changed. Untested edges: pause/resume
mid-final-verification with ledger entries (state-persisted, gates rerun like any other); a reopened
feature whose supporting pending obligation lives in a non-reopened feature (entry stays pending — correct).

## 2026-10-09 — Codex round-4 fixes completed
Owner authorized fixes on wip/feature-slice-recovery. Outcome: recover deduplicated and
standalone integration-proof failures; preserve unambiguous proof identity; resolve pending
status against the verified source and rerun after repairs. Files: proof ledger, factory gates,
repair planning, dashboard, regression tests and shared docs. Proof: reproduce both dead ends,
identity collision and success/source-change transitions, then full suite and HTTP checks.
No installation, live-run changes, commit or push in this task.

Implemented all four findings. Gates retain all ledger keys when commands are deduplicated,
including commands shared among manifest gates. Failure mappings are authoritative for new
runs, with command lookup for older error records; feature failures do not masquerade as
integration failures. Repair planning includes every failed obligation, using its full ledger
key as a standalone check when it has no MH/SC refs. Full digest and dot-separated gate
components prevent prefix/boundary collisions. Passed proof evidence records candidate and
verification time after integration gates plus final review, invalidates at stage/failure
boundaries if source changed, and reruns on all integrated verification passes. Ordinary
installation can create a lockfile before test evidence is bound. Dashboard and shared
README/SPEC wording updated; input-driven reopening also supersedes passed entries.
Regression evidence: five tests failed before implementation; eight new tests cover these
paths, source-change/deployment repair, plan-bound pending status, legacy failure mapping,
shared manifest commands and installation lockfile creation. Final npm test: 184/184,
including 14 HTTP tests; distro precheck and git diff --check pass; browser script syntax
check passes. Tests use isolated fixture projects, fake workers and deployments; no real
provider run or live installation exercised. Preserved Claude's prior changes. All changes
remain uncommitted; nothing installed, resumed or pushed. Next: Claude can review this
round's source/tests alongside the earlier PRD work before committing the combined branch.

## Real-provider recovery smoke test (2026-10-10, branch wip/feature-slice-recovery) — PASS (fix uncommitted)

Gate for merge/release of 404d4b9. Both runs on Claude.

- Knob: `SOLOFACTORY_MAX_REPAIRS` in src/server.mjs (uncommitted, default 2). 184/184 tests pass.
- Servers (gitignored .claude/launch.json): `smoke-natural` :4201, `smoke-recovery` :4202,
  `smoke-recovery-zero` (:4202 with MAX_REPAIRS=0). Homes under `.solofactory/smoke-*`. Never touch :4173.
- Brief: `.solofactory/smoke/job-ordered.json` (fixed order so feature 1 owns a proof that needs feature 3).

Natural run 21b70200 — PASS (completed 14:14Z, app live):
- Ledger entry SKELETON-STORE-ADD/E2E-SEEDED-SUMMARY-DEFERRED pending after feature 1.
- "Feature 3/3 verified; MH-2, SC-3 pending integration proof".
- Proof gate ran and passed at integration; key in final review-request.json; entry → passed with candidate.

Recovery run 42852426 — PASS after one fix:
- Ledger entry SKELETON-STORAGE/SKEL-SEEDED-SCRIPT pending after feature 1 (full-digest key and gate).
- Fault: seed in scripts/populated-summary.mjs 20 → 21 days. Planted before resume, feature 3's own proof
  caught it and repaired it; replanted the instant "Feature 3/3 verified" was emitted (budget 0) → final
  integration failed on proof-<digest>.SKELETON-STORAGE.SKEL-SEEDED-SCRIPT, quality_gate_failed, budget 1/1.
- Restarted :4202 at default, POST recovery-plan: request.failedProof targets the right key (PASS).
- BUG: plan rejected 3 times — "Feature SEEDED-SUMMARY-REPAIR depends on unknown slice MONTHLY-SUMMARY"
  (also SKELETON-STORAGE, MARK-DONE). Claude lists completed features in dependsOn; validateRecoveryPlan
  (src/feature-recovery.mjs) only accepts ids in the repair plan. Run now failed/unexpected_error.
  FIX (Lou approved, uncommitted): validateRecoveryPlan drops dependsOn entries in request.completed;
  test "v2 repair plans may depend on already completed features but not on unknown ones". 185/185.
- Re-requested plan on fixed code: reviewer approved first try (digest bf1c3c7a…), one feature
  SEEDED-SUMMARY-REPAIR closing SC-3/MH-2, proof `node scripts/populated-summary.mjs`. Approved via recovery-start.
- Repair restored the 20-day seed; proof gate passed at 14:32:46Z; entry → passed with candidate; run completed.

Uncommitted: src/server.mjs (knob), src/feature-recovery.mjs + test/feature-recovery.test.mjs (fix).
Merge/release remains Lou's separate decision.

## Provider diagnostics and planning continuation (2026-10-10, branch wip/feature-slice-recovery) — implemented, uncommitted

PRD: `spec/PRD-provider-diagnostics-and-planning-continuation.md`.
- A. `runProcess` returns `lines`, a ring of complete output lines capped at 200K. Codex and Claude diagnostics read those lines, not the
  character tail, so a JSON record cut at the cap is never plain-text "auth" evidence. `server.mjs ensureRecovery` already
  reads whole log files.
- B. `continuationAction(job, {maxRepairs, busy})` in `factory.mjs` is the one policy:
  - plan_failed after plan review still blocks with corrections spent → revise-inputs (`recovery-plan` refuses until inputs change)
  - planning/plan_failed otherwise (interruption) → retry-plan (`recovery-plan`)
  - ready → approve-plan (`recovery-start`)
  - exhausted or changed inputs → prepare-plan
  - running or otherwise → resume
  - busy, dismissed or cancelled → none

  It feeds `buildRecovery` (canResume and wording), the `runResume` refusals (codes unchanged), the `/resume` 409 (`nextAction`), and
  `withContinuation` in `annotateJobs`, which derives stale saved banners without writing them. The dashboard uses `nextAction`.
  A planning retry keeps the spent plan corrections (Lou, 2026-10-10: resetting would let retries bypass the limit); the budget is bound to the input fingerprint: revised inputs start fresh, and retries, feedback revisions or a return to earlier inputs share that fingerprint's spent corrections until a plan executes. Switching back to inputs whose fingerprint exhausted its corrections is refused before any turn (`plan_inputs_unchanged`); approval alone never resets the budget.
- A trailing record cut off by a kill is dropped from diagnostic lines; a trailing plain-text line still counts.
- Tests: 194/194 and the distro precheck pass. New tests cover acceptance 1–6 on both Codex and Claude, including the dashboard source check. No real-provider smoke test was run,
  and the photo-library run was not touched.

## Run watchdog and bounded recovery (2026-10-10, branch feature/run-watchdog off 77159ff) — implemented, committed, not installed

PRD: `spec/PRD-run-watchdog-and-bounded-recovery.md` (its header names wip/feature-slice-recovery; work is on feature/run-watchdog).
- `src/watchdog.mjs`: `RunMonitor` (one unref'd timer per active run, monotonic clock, observe-only), `supervisionStatus`,
  `failureSignature`/`repeatedFailure`, `incidentRecord`, `workerAlive`, `watchConfig` (`SOLOFACTORY_PROGRESS_MINUTES` 20, 0–240;
  `SOLOFACTORY_LOOP_THRESHOLD` 3, 2–10).
- Controller: `trackWorker`/`releaseWorker` persist `job.worker` (pid); `allowContinuation` persists the one continuation per stage
  in `job.watch.continuations` before Codex dispatches it; `repair` records `job.watch.attempts` and stops on an unchanged loop
  (original code + `details.loop`); `fail` saves `watch.observed` + `watch.incident`; `activate` clears those two (never attempts or continuations).
- Restart: `recoverInterrupted` parks a live recorded pid as `worker_unconfirmed` → `stop-worker` until it exits.
- API: health `workers[]`, job `supervision`. Dashboard: supervision line, incident list.
- Tests: 203/203 pass with the distro precheck; mutations of loop, accounting, observation and incident clearing each fail a test.
- Gaps: no controller-level Claude-silence test; continuation test drives `invoke`, not `start`; no concurrent-click test: the existing
  `factory_busy` guard has no test at all; legacy runs have no recorded pid; grandchildren are not tracked.
- With the default maxRepairs=2 and threshold 3 the loop stops at the same point the budget does; it saves turns only with a larger
  budget (recovery phases, `SOLOFACTORY_MAX_REPAIRS`).
- Blocked: real-provider smoke test (no paid calls; live photo-library run untouched). Do not install or merge until it passes.

## Real-provider smoke test of 77159ff (2026-10-10, isolated fixture) — PASS, two bugs found

Clean detached worktree at 77159ff (main checkout had foreign uncommitted watchdog edits), :4204, home
`.solofactory/smoke-v3`, project habit-v3, run 2026-10-10-3cd9dae7, Claude, brief `.solofactory/smoke/job-ordered.json`.
- Features 3/3 verified. A seed fault tripped the app's own unit tests first (test gate, 2/2 → Resume; only proof and review
  exhaustion count as exhausted). An e2e-only fault (`/health` check) then failed the integration proof on Resume without
  renewing the budget → nextAction prepare-plan. PASS.
- MAX_REPAIRS=0, recovery-plan: the real reviewer blocked (4 proof-coverage blockers) → plan_blocked, phase.blocked,
  nextAction revise-inputs. PASS.
- Second recovery-plan on unchanged inputs: 409 "These inputs have exhausted their plan corrections…", nextAction
  revise-inputs, 4 blockers, agent.started 15→15, state.json byte-identical. PASS.
- Not exercised here: revised inputs → fresh budget → approve → repair (fixture-tested; approve path passed in run 42852426).
- BUG 1: stopping the server mid-planning recorded `job.cancelled` "The owner cancelled this run."
- BUG 2: for that cancelled run continuationAction offered retry-plan (phase check precedes the cancelled check), but
  planFeatureRecovery rejects `cancelled` → "Repair planning requires an unresolved parked run." and flipped the run to
  failed/unexpected_error (after which retry worked). Policy and executor disagree. Fixed in 7579594: shutdowns park as interrupted, and cancellation is final (continuationAction checks cancelled first).

## Exhausted plan corrections: supervised plan amendment (2026-10-10, branch fix/exhausted-plan-amendment off 1d5d37b) — implemented, committed, not installed

PRD: `spec/PRD-exhausted-plan-amendment-recovery.md`.
- Policy: `continuationAction` returns `amend-plan` (endpoint `recovery-review`, alternative `revise-inputs`) for `plan_blocked`, and `retry-plan`
  labelled "Resume plan review" for an interrupted amendment. Controller, API and dashboard all read it.
- Controller: `amendRecovery` validates (`assertPlanAmendable`) before and again under writer ownership (`activate`'s new `admit` hook runs before
  the incident-clear write, so a refusal leaves state.json byte-identical and starts no turn). It reuses `draftRepairPlan`'s review, token, digest
  and approval path: a new phase (same request) with the submitted plan, no planner call, `amendment: true` plus prior blockers in the review
  request, `blocked` after one review. Corrections are neither spent nor renewed. Duplicates are caught by `planKey` (canonical JSON minus
  `requestId`) against `phase.reviewedPlans` across the same input fingerprint (legacy phases: the on-disk plan).
- API: `POST recovery-review` (4MB plan limit, 413 when exceeded, 400/409 from the shared preflight), `GET recovery-plan-packet` (attachment,
  only while `amend-plan`). `readBytes` now drains an oversized body so the client receives the 413.
- Dashboard: explanation, blockers, help-packet link, advanced file input (selection kept in `state.amendment`), alternative revise-inputs button.
- Tests: `test/plan-amendment.test.mjs` (controller and HTTP; PRD acceptance 1-9), existing recovery and e2e tests updated for the new action; 10 is
  covered by the existing fresh-budget assertions kept in `feature-recovery.test.mjs`.
- Gaps: no real-provider smoke test; no browser-driven test of the file input (source checks only); duplicate detection for legacy phases is
  best-effort (only the last on-disk plan); Node 24 was not available, tests ran on Node v26.5.0.

## Smoke 11 vs smoke 9: pipeline optimizations (2026-10-12, wip/feature-slice-recovery)

Smoke 11: project smoke-cases-11, run 2026-10-12-20e1e4ce, home `.solofactory/smoke-watchdog`, smoke 9 brief, HEAD 3fa33da, Claude
with Opus reasoning. Completed and deployed. Baseline: smoke 9 (07631040, Fable reasoning).

| | Smoke 9 | Smoke 11 |
|---|---|---|
| Wall / agent / gate time | 3289 / 3258.5 / 29.2 s | 2110.3 / 2098.4 / 10.6 s |
| Planning turns (incl. spec) / time | 6 / 1461 s | 5 / 435 s |
| Plan correction | 533 s | 138 s |
| Final review | 297.7 s | 64.3 s |
| Full-suite `test` runs / installs | 5 / 3 | 2 / 1 |
| Tokens in / out | 21.7M / 221K | 14.2M / 134K |

- Planning turns missed the ≤4 target by one: the builder-side check-plan ran (not denied after 3fa33da) but one correction remained.
- T5 ran correctly: the scoped final reviewer fixed a real crash (`new URL(req.url)` outside the try in src/server.js) and added a test.
- Last feature wrote the README. F1 needed one 354 s repair because its script proof printed its own ok lines and recorded no
  cases; c28b480 tells builders cased proofs must run under node:test.
- Caveat: Opus vs Fable confounds the planning and review timings. Smoke 10 (Fable) hit the subscription limit after 9 m / $6.48;
  c4a7c0e makes Opus the reasoning default.
- Next cost centre: feature builds, ~1120 s of 2100 s (F1 516 s + repair).

## Pipeline efficiency audit (2026-10-13, wip/feature-slice-recovery)

Smokes 13 and 14 (all Opus, reasoning effort low): ~15 min and ~$6.70 list per run. Shares in smoke 14: planning
5 turns 34%, feature builds 42%, feature reviews 18%, final review 7%. About 56% of spend is cache writes (files and
tool output entering a turn), 14% cache reads, so inlining files into prompts would not help.

- **≤4 planning turns: retired (Lou, 2026-10-13).** Smokes 11-14 all ran spec → plan → review-1 blocks on one real
  semantic defect (date injection, persistence path, route key, unmark semantics) → patch → review-2 approves. The
  checklist was already given to the planner, so these are fresh-reader catches; review-2 (~$0.29, 4 tool calls) is
  the cheapest turn and the one that validates the fix. Five planning turns is the expected shape.
- **Repair planning got main planning's two fixes:** `repairCorrectionPrompt` now patches only what blockers name
  (was: re-read every source, rewrite the whole plan), and automatic repair-plan re-reviews get `REREVIEW` scoping with
  the phase's `blockerHistory` as `priorBlockers` (was: full re-audit each round). Smoke 8's recovery spent ~$14 on a
  plan and two reviews without approval. Owner amendments keep their existing prompt. Not yet exercised on a real run.
- Not changed: feature reviews (0 blocks in the last 9, but run 8's caught a real defect; a Sonnet trial needs a
  per-stage model override first), final review scope, compact planner inputs (still waits on its trigger).
