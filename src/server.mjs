import { spawn } from "node:child_process";
import http from "node:http";
import { createHash } from "node:crypto";
import { appendFile, lstat, mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JobStore } from "./store.mjs";
import { withReviewDiagnostics } from "./review.mjs";
import { amendmentPacket, assertBatch, validateRecoveryApproval } from "./feature-recovery.mjs";
import { MAX_AMENDED_PLAN_BYTES, assertPlanAmendable, admitsPlanning, assertPlanInputsRevised, assertPlanReviewable, buildRecovery, buildRecoveryPacket, continuationAction, newerRunBlocks, previousRelease, SoloFactory, withContinuation } from "./factory.mjs";
import { watchConfig } from "./watchdog.mjs";
import { runEvidence, runSummary } from "./summary.mjs";
import { BackupError, backupState, connectBackup, disconnectBackup, ghGitHub, pushBackup, setBackupEnabled } from "./github-backup.mjs";
import { backupStatus, dataShape, readConfirmation, shapeChanges, writeConfirmation } from "./data-backup.mjs";
import {
  COVERAGE_KEYS,
  INTERVIEW_RESPONSE_SCHEMA,
  briefMarkdown,
  briefNotices,
  runGuideTurn,
  makeOpeningTurn,
  validateInterviewResult,
  validateMessages,
} from "./interview.mjs";
import { checkModels, claudeMaxTurns, createProvider, detectProviderDiagnostics, discoverProviders } from "./providers.mjs";
import { createFixtureProvider } from "./fixture-provider.mjs";
import { createUpdateChecker } from "./update-check.mjs";
import { createUpdateRunner } from "./update-run.mjs";
import { nodeVersionStatus } from "./node-version.mjs";
import { checkAction, factoryBoard, locateFactory, projectDir, run as runFactory } from "./factory-cli.mjs";
import { REPORTABLE_STATES, buildDiagnostics, issuesConfig, renderReport, scrub, validateFeedback } from "./feedback.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PARKED = new Set(["failed", "interrupted", "cancelled", "paused"]);
const projectRoot = path.dirname(here);
const publicRoot = path.join(projectRoot, "public");
const manualFile = path.join(projectRoot, "docs", "manual", "index.html");

export async function createSoloFactoryServer(options = {}) {
  const home = options.home ?? process.env.SOLOFACTORY_HOME ?? path.join(projectRoot, ".solofactory");
  // Projects are dirs under root/projects/ or git repos directly under root/. The source checkout keeps them in
  // .solofactory/; the distro points SOLOFACTORY_ROOT at the ambient folder.
  const root = path.resolve(options.root ?? process.env.SOLOFACTORY_ROOT ?? home);
  const activeFile = path.join(home, "active-project");
  // Custom profiles (named model and effort choices per stage). The two built-ins are computed, never stored.
  const profilesFile = path.join(home, "profiles.json");
  const { version } = JSON.parse(await readFile(path.join(projectRoot, "package.json"), "utf8"));
  // One JSONL line per operational error, from the server, the browser, and chat agents, for later analysis.
  // ponytail: append-only, no rotation; add a size cap if a real install ever grows it past a few MB.
  const errorLog = path.join(home, "errors.jsonl");
  async function logError(entry) {
    const line = { at: new Date().toISOString(), version };
    for (const [key, value] of Object.entries(entry)) {
      if (value !== undefined && value !== null) line[key] = typeof value === "string" ? scrub(value.slice(0, 2000)).text : value;
    }
    await mkdir(home, { recursive: true }).then(() => appendFile(errorLog, `${JSON.stringify(line)}\n`)).catch(() => {});
  }
  let active; // { id, dir } — the project the owner is viewing; job endpoints default to its store
  // The interview in progress, per project: until Start it lived only in the tab, so a reload,
  // the board or a project switch lost a ready brief (member report, 2026-11).
  const draftFile = (dir) => path.join(dir, ".factory", "draft-brief.json");
  let store;
  const stores = new Map();
  const storeFor = (id) => stores.get(id) ?? stores.set(id, new JobStore(path.join(root, id))).get(id);
  async function openProject(id) {
    const next = storeFor(id);
    // A BigFactory project (.factory/config) gets none of the 0.14.0 scaffolding: no .solofactory/, no templates.
    if (!(await isFactoryProject(next.project))) await next.init();
    // No recoverInterrupted here: another project's run may be live. Restart recovery runs once, at startup.
    for (const job of await next.list()) await ensureRecovery(job, next);
    active = { id, dir: next.project };
    store = next;
    await mkdir(home, { recursive: true });
    await writeFile(activeFile, `${id}\n`);
  }
  // Scheduler (docs/run-queue-spec.md): one active run per project, at most maxActiveRuns overall, FIFO otherwise.
  const maxActiveRuns = Math.max(1, Number(options.maxActiveRuns ?? process.env.SOLOFACTORY_MAX_ACTIVE_RUNS) || 1);
  const runs = new Map(); // projectId -> { jobId, factory, promise }
  const queue = []; // { projectId, jobId, mode: "start" | "resume" | "restart", fromSlice? }
  const jobProject = new Map(); // jobId -> projectId, for jobs the scheduler has touched
  const queuedJobs = [];
  {
    const projects = await discoverProjects(root);
    for (const project of projects) {
      const projectStore = storeFor(project.id);
      await projectStore.recoverInterrupted();
      for (const job of await projectStore.list()) {
        // Seed jobProject from every job on disk, not just queued ones, so a restart doesn't
        // make storeOfJob() fall back to the active project for a job that belongs elsewhere.
        jobProject.set(job.id, project.id);
        if (job.state === "queued") queuedJobs.push({ projectId: project.id, job });
      }
    }
    const remembered = (await readFile(activeFile, "utf8").catch(() => "")).trim();
    await openProject(projects.find((p) => p.id === remembered)?.id ?? projects[0]?.id ?? "projects/default");
  }
  const skill = await readFile(path.join(projectRoot, "skills", "factory-guide.md"), "utf8");
  const fixtureMode = options.fixtureMode ?? process.env.SOLOFACTORY_DEMO === "1";
  // Repair turns per gate budget. Only a smoke test lowers it, to reach an exhausted budget on a real provider.
  const maxRepairs = /^\d+$/.test(process.env.SOLOFACTORY_MAX_REPAIRS ?? "") ? Number(process.env.SOLOFACTORY_MAX_REPAIRS) : 2;
  // Which features get a scoped review: "all" (default) or "risky" (uncased or browser checks, edited earlier proofs).
  // Saved on each new run, so a resume keeps the value its run started with. Smoke A/B only.
  const featureReview = process.env.SOLOFACTORY_FEATURE_REVIEW || "all";
  if (!["all", "risky"].includes(featureReview)) throw new Error(`SOLOFACTORY_FEATURE_REVIEW must be "all" or "risky", not "${featureReview}".`);
  // Tests that exercise the owner's manual Approve path turn the automatic repair start off.
  const autoStartRepairs = options.autoStartRepairs ?? true;
  watchConfig(); // fails fast on an invalid progress window or loop threshold
  claudeMaxTurns(); // and on an invalid per-turn step limit
  const providerFactory = options.providerFactory ?? ((id, models) => {
    if (id === "fixture" && fixtureMode) return createFixtureProvider();
    // Runs made with SOLOFACTORY_DEMO=1 persist in the project; outside demo mode they can't run.
    if (id === "fixture") throw new Error("This run was made in demo mode. Start SoloFactory with SOLOFACTORY_DEMO=1 to resume it, or Dismiss it.");
    return createProvider(id, models);
  });
  const factories = new Map();
  let closing = false;

  // A project's queue waits while its most recently started run is parked and unresolved:
  // the tree may be mid-repair, and the next release must not build on it. A queued resume of that run
  // does not release it: the start would run first, or beside the repair.
  async function blockerFor(projectId) {
    const started = (await storeFor(projectId).list()).filter((job) => job.startedAt);
    const last = started.sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    return last && PARKED.has(last.state) && !last.dismissed ? last.id : null;
  }

  async function drainOnce() {
    for (let i = 0; i < queue.length && runs.size < maxActiveRuns && !closing; ) {
      const entry = queue[i];
      const blocked = runs.has(entry.projectId) || (entry.mode === "start" && (await blockerFor(entry.projectId)));
      // enqueue may unshift during that await: find this entry again rather than trust the old index.
      i = queue.indexOf(entry);
      if (blocked) { i += 1; continue; }
      queue.splice(i, 1);
      const projectStore = storeFor(entry.projectId);
      await projectStore.init();
      const job = await projectStore.read(entry.jobId);
      const factory = new SoloFactory({ store: projectStore, provider: providerFactory(job.provider, job.models), maxRepairs, autoStartRepairs });
      factories.set(job.id, factory);
      const run = { jobId: job.id, factory };
      runs.set(entry.projectId, run);
      const launch = entry.mode === "recovery-plan" ? factory.planRecovery(job.id, entry.guidance, { features: entry.features })
        : entry.mode === "recovery-review" ? factory.amendRecovery(job.id, entry.submission)
        : entry.mode === "recovery-start" ? factory.startRecovery(job.id, entry.planDigest, { features: entry.features })
        : entry.mode === "resume" ? factory.resume(job.id, { features: entry.features }) : entry.mode === "restart" ? factory.restartFromSlice(job.id, entry.fromSlice) : factory.start(job.id);
      run.promise = launch
        .catch((error) => {
          console.error(`run ${job.id}: ${error.message}`);
          return logError({ source: "run", project: entry.projectId, jobId: job.id, code: error.code, message: error.message });
        })
        // A run that fails is settled by the factory, not thrown, so read its final state.
        .then(() => projectStore.read(job.id))
        .then((after) => after.state === "failed" && logError({ source: "run", project: entry.projectId, jobId: job.id, code: after.error?.code, message: after.error?.message, stage: after.failedState }))
        .catch(() => {})
        .finally(() => {
          runs.delete(entry.projectId);
          drain();
        });
    }
  }
  // Serialised so concurrent enqueues and settlements never double-start a project.
  let draining = Promise.resolve();
  const drain = () => (draining = draining.then(drainOnce).catch((error) => {
    console.error(`scheduler: ${error.message}`);
    return logError({ source: "scheduler", code: error.code, message: error.message });
  }));

  // Runs fn on the drainer's chain, so no queued entry launches between fn's checks and its writes.
  const exclusive = (fn) => { const result = draining.then(fn); draining = result.catch(() => {}); return result; };

  function enqueue(projectId, jobId, mode = "start", { front = false, ...extra } = {}) {
    jobProject.set(jobId, projectId);
    queue[front ? "unshift" : "push"]({ projectId, jobId, mode, ...extra });
    return drain();
  }
  for (const { projectId, job } of queuedJobs.sort((a, b) => a.job.createdAt.localeCompare(b.job.createdAt))) enqueue(projectId, job.id);

  // Apps the server stopped (shutdown, or found dead at startup) start again, in the background, on
  // their old port when free. Only each project's newest completed run may; the owner's stops stay stopped.
  const restarts = [];
  if (process.env.SOLOFACTORY_RESTART_APPS !== "0") {
    for (const project of await discoverProjects(root)) {
      const projectStore = storeFor(project.id);
      const jobs = await projectStore.list();
      const job = jobs.find((run) => run.state === "completed" && !run.rolledBack); // after a rollback, the previous release
      if (job?.deployment?.status !== "stopped" || job.deployment.stoppedBy !== "server" || newerRunBlocks(jobs, job.id)) continue;
      // relaunch never calls the model, so the run's provider is not needed (a demo run restarts outside demo mode too).
      const factory = new SoloFactory({ store: projectStore, provider: { id: job.provider ?? "none" }, maxRepairs, autoStartRepairs });
      factories.set(job.id, factory); // reachable for stop-app and shutdown
      restarts.push(factory.relaunch(job.id, { port: job.deployment.port, restart: true }).catch(() => {})); // restart_failed is on the run
    }
  }

  const storeOfJob = (id) => storeFor(jobProject.get(id) ?? active.id);
  // Setting aside or starting over a parked follow-on puts the shipped app back. Runs once per job:
  // the dismissed flag guards it, so a later build is never rewound. Resume keeps the half-built work.
  const rollBack = async (job, jobStore) => {
    if (!PARKED.has(job.state) || job.dismissed || !job.baseCommit) return;
    await jobStore.reset(job.baseCommit);
    await jobStore.appendEvent(job.id, { type: "job.rolled_back", state: job.state, message: `App restored to the release before this run (${job.baseCommit.slice(0, 7)})` });
  };
  // Start over and a revised brief both replace a parked run: its files go back and it stops holding the queue.
  const supersede = async (original, jobStore) => {
    if (!PARKED.has(original.state)) return;
    await rollBack(original, jobStore);
    original.dismissed = true;
    await jobStore.writeState(original);
  };
  // A past run's brief can be reopened once the run has stopped or finished and nothing is running it again.
  const revisable = (job) => (PARKED.has(job.state) || job.state === "completed") && !queue.some((entry) => entry.jobId === job.id) && ![...runs.values()].some((run) => run.jobId === job.id && !PARKED.has(job.state));
  const busyJobId = () => runs.get(active.id)?.jobId ?? null;
  // Rollback is a hard reset, so any run of the project, running or queued in any mode, blocks it.
  const projectBusy = (projectId) => runs.has(projectId) || queue.some((entry) => entry.projectId === projectId);
  // The release a shipped follow-on rolls back to: only the project's newest completed run, with nothing newer in the folder.
  const rollbackTarget = (job, list) => {
    if (job.state !== "completed" || !job.followOn || !job.baseCommit || job.rolledBack || newerRunBlocks(list, job.id)) return null;
    const at = list.findIndex((run) => run.id === job.id);
    if (list.findIndex((run) => run.state === "completed" && !run.rolledBack) !== at) return null;
    return list.slice(at + 1).find((run) => run.state === "completed" && !run.rolledBack) ?? null;
  };
  // A run persists its parked state before the scheduler releases its writer slot (the settlement reads the
  // final state and logs a failure first). An owner acting on the parked card in that window must not get a
  // "worker is still running" refusal, so wait, bounded, for this job's own run to settle.
  async function settleParked(projectId, id, timeoutMs = 10_000) {
    const run = runs.get(projectId);
    if (run?.jobId !== id || !run.promise) return;
    const job = await storeFor(projectId).read(id).catch(() => null);
    if (!job || !PARKED.has(job.state)) return;
    let timer;
    await Promise.race([run.promise, new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
    clearTimeout(timer);
  }
  const schedulerStatus = () => ({ busyJobId: busyJobId(), maxActiveRuns, activeRuns: [...runs].map(([projectId, run]) => ({ projectId, jobId: run.jobId })) });

  // The data-backup question and the rollback offer for a run. list: JobStore.list(), newest first; given only
  // the run itself, no earlier release is in it, so there is no rollback offer.
  async function releaseExtras(projectId, job, list, busy) {
    const asked = backupStatus(job, null).needed;
    const dataBackup = asked ? backupStatus(job, await readConfirmation(storeFor(projectId).jobDir(job.id))) : backupStatus(job, null);
    const prior = job.followOn && !busy ? rollbackTarget(job, list) : null;
    return { dataBackup, rollbackTo: prior && { jobId: prior.id, name: prior.brief?.workingName || prior.id, date: prior.completedAt ?? prior.createdAt, release: prior.release?.number ?? null } };
  }

  async function annotateJobs(projectId, jobs) {
    const blockedBy = runs.has(projectId) ? null : await blockerFor(projectId);
    const busy = projectBusy(projectId);
    return Promise.all(jobs.map(async (stored) => {
      const position = queue.findIndex((entry) => entry.jobId === stored.id);
      const run = runs.get(projectId);
      const live = run?.jobId === stored.id ? run.factory.supervision(stored.id) : null;
      // Supervision is a label beside the lifecycle, never a replacement: live while this server owns the run,
      // the last observation once it parks.
      const supervision = live ?? (PARKED.has(stored.state) && stored.error && stored.watch?.observed ? { ...stored.watch.observed, status: "Action needed", monitoring: false } : null);
      const job = { ...withContinuation(stored, { maxRepairs, busy: position >= 0 || run?.jobId === stored.id }), supervision, pendingPause: Boolean(run?.factory.pausePending(stored.id)), ...(await releaseExtras(projectId, stored, jobs, busy)) };
      if (position < 0) return job;
      return { ...job, queuePosition: position + 1, queuedFor: queue[position].mode, blockedBy: queue[position].mode === "start" ? blockedBy : null };
    }));
  }

  async function listProjects() {
    return (await discoverProjects(root)).map((project) => ({
      ...project,
      activeJobId: runs.get(project.id)?.jobId ?? null,
      queued: queue.filter((entry) => entry.projectId === project.id).length,
    }));
  }

  // Projects SoloFactory 0.14.0 built (spec §4c): not yet moved (no .factory/config), or moved with runs that never
  // finished. Those are listed for Re-add through intake; nothing is converted on its own.
  async function olderProjects() {
    const older = [];
    for (const project of await discoverProjects(root)) {
      const dir = path.join(root, project.id);
      if (!(await stat(path.join(dir, ".solofactory")).catch(() => null))) continue;
      const migrated = await isFactoryProject(dir);
      const readded = await readReadded(dir);
      const unfinished = (await storeFor(project.id).list())
        .filter((job) => UNFINISHED.has(job.state) && !job.dismissed && job.brief && !readded.includes(job.id))
        .map((job) => ({ jobId: job.id, title: job.brief.workingName ?? job.brief.promise ?? job.id, state: job.state }));
      if (migrated && !unfinished.length) continue;
      older.push({ path: dir, name: project.name, migrated, running: runs.has(project.id) || queue.some((e) => e.projectId === project.id), unfinished });
    }
    return older;
  }

  // Board (docs/run-board-and-controls-spec.md): every project's jobs bucketed by state.
  // ponytail: re-lists each project's jobs per poll on top of discoverProjects; cache if it shows.
  const BOARD_COLUMN = { repairing: "building", failed: "parked", interrupted: "parked", cancelled: "parked", paused: "parked" };
  async function board() {
    const columns = { queued: [], specifying: [], building: [], reviewing: [], deploying: [], parked: [], completed: [] };
    for (const project of await discoverProjects(root)) {
      const jobs = await annotateJobs(project.id, await storeFor(project.id).list());
      let completed = 0;
      for (const job of jobs) {
        const column = BOARD_COLUMN[job.state] ?? job.state;
        if (!columns[column] || (column === "completed" && completed++ >= 5)) continue;
        const card = {
          jobId: job.id,
          project: project.name,
          projectId: project.id,
          promise: job.brief?.promise ?? null,
          workingName: job.brief?.workingName ?? null,
          dismissed: !!job.dismissed,
          state: job.state,
          stage: job.stage ?? null,
          startedAt: job.startedAt ?? null,
          elapsedMs: job.startedAt ? new Date(job.stageHistory?.at(-1)?.endedAt ?? job.completedAt ?? Date.now()) - new Date(job.startedAt) : null,
        };
        if (job.sdlc === "slices") {
          const total = (job.slicePlanIds ?? []).length;
          const done = (job.sliceDone ?? []).length;
          card.slices = {
            done,
            total,
            current: job.slicePlanIds?.[job.sliceIndex] ?? null,
            substage: job.featureCursor?.substage ?? null,
            repairs: Object.values(job.sliceStats ?? {}).reduce((sum, s) => sum + (s.repairs ?? 0), 0),
          };
        }
        if (job.recoveryPhase?.plan) card.slices = { done: job.recoveryPhase.done.length, total: job.recoveryPhase.plan.slices.length, current: job.recoveryPhase.current ?? null, repairs: 0, remainingRepairs: Math.max(0, (job.repairBudgetLimit ?? 0) - (job.attempt ?? 0)) };
        if (job.blockedBy) card.blockedBy = job.blockedBy;
        columns[column].push(card);
      }
    }
    return { columns, maxActiveRuns, active: runs.size };
  }

  // Switching only changes what the owner is viewing; runs in other projects keep going.
  async function selectProject(response, id) {
    if (!(await discoverProjects(root)).some((p) => p.id === id)) return json(response, 404, { error: `Unknown project: ${id}.` });
    if (id !== active.id) await openProject(id);
    return json(response, 200, { active: active.id, projects: await listProjects(), ...schedulerStatus() });
  }
  // Update notice: checked at start and when the page loads or asks; never on a timer. Off with
  // SOLOFACTORY_UPDATE_CHECK=0, and always off under node --test so tests never reach the network.
  const updateCheckOn = options.updateCheck ?? (process.env.SOLOFACTORY_UPDATE_CHECK !== "0" && !process.env.NODE_TEST_CONTEXT);
  const checkForUpdate = updateCheckOn ? createUpdateChecker({ current: version, fetch: options.fetch }) : null;
  checkForUpdate?.().then((result) => {
    if (result.newer) console.log(`SoloFactory ${result.latest} is available (you have ${version}). Open the app for how to update.`);
  });
  // Update now (src/update-run.mjs): only in an installed folder, never while anything builds or waits.
  const updater = createUpdateRunner({
    root, home, appRoot: projectRoot, current: version, agent: options.updateAgent, onUpdated: () => options.onUpdated?.(),
    busy: () => (runs.size || queue.length ? "Something is building or waiting to build. Let it finish, or pause it, then update." : null),
    newer: async () => { const r = await checkForUpdate?.(); return r?.newer ? r.latest : null; },
  });
  const issuesUrl = options.issuesUrl ?? process.env.SOLOFACTORY_ISSUES_URL;
  const issues = issuesConfig(issuesUrl);
  if (issuesUrl && !issues) console.warn("SOLOFACTORY_ISSUES_URL must look like https://github.com/<owner>/<repo>/issues with no query or fragment; GitHub links are disabled.");

  let factoryCall = null;
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/api/health") {
        // Server alive is this response; worker progress is each active run's supervision status.
        return json(response, 200, { ok: true, project: active.id, ...schedulerStatus(), workers: [...runs].map(([projectId, run]) => ({ projectId, jobId: run.jobId, supervision: run.factory.supervision(run.jobId) })) });
      }
      if (request.method === "GET" && url.pathname === "/api/update") {
        if (!checkForUpdate) return json(response, 200, { current: version, disabled: true });
        return json(response, 200, await checkForUpdate({ force: url.searchParams.get("force") === "1" }));
      }
      if (url.pathname === "/api/update/run") {
        if (request.method === "GET") return json(response, 200, await updater.status());
        // It ends in a shell install, so only this page may start it: a JSON body forces a CORS preflight.
        if (request.method !== "POST" || !fromThisPage(request)) return json(response, 403, { error: "Not allowed." });
        const { status, ...body } = await updater.start((await readJson(request)).provider);
        return json(response, status, body);
      }
      if (updater.running && request.method === "POST" && (url.pathname.startsWith("/api/jobs") || url.pathname.startsWith("/api/factory/"))) {
        return json(response, 409, { error: "SoloFactory is updating. Runs can start again after it restarts." });
      }
      // The BigFactory board (spec §4), read-only: `factory status --all` over the projects. One call in flight,
      // shared by every poller. The old /api/board stays for the 0.14.0 runs view until the engine goes (PR 4).
      if (request.method === "GET" && url.pathname === "/api/factory/board") {
        factoryCall ??= Promise.all([factoryBoard({ root, env: options.factoryEnv ?? process.env }), olderProjects()])
          .then(([board, older]) => ({ ...board, older })).finally(() => { factoryCall = null; });
        return json(response, 200, await factoryCall);
      }
      // One factory verb in one listed project (spec §4 actions). Gated verbs go without --yes first; the CLI's
      // needs-yes answer comes back as is, and only the user's Yes click sends yes: true. Errors pass through.
      if (url.pathname === "/api/factory/run") {
        if (request.method !== "POST" || !fromThisPage(request)) return json(response, 403, { error: "Not allowed." });
        const body = await readJson(request);
        let dir, argv;
        try { dir = await projectDir(root, body.path); argv = checkAction(body.argv); } catch (error) { return json(response, 400, { error: error.message }); }
        const env = options.factoryEnv ?? process.env;
        return json(response, 200, await runFactory(dir, argv, { yes: body.yes === true, bin: await locateFactory({ root, env }), env }));
      }
      // The interview's handoff (spec §3 G3): the server writes the ready brief (or a 0.14.0 run's brief, for Re-add)
      // to a file outside the repo and runs `factory intake <file>`, a headless session that proposes items. Yes
      // runs it again with --yes on the same untouched file, so what lands is the list the user saw.
      if (url.pathname === "/api/factory/intake") {
        if (request.method !== "POST" || !fromThisPage(request)) return json(response, 403, { error: "Not allowed." });
        const body = await readJson(request);
        let dir;
        try { dir = await projectDir(root, body.path); } catch (error) { return json(response, 400, { error: error.message }); }
        if (!(await isFactoryProject(dir))) return json(response, 409, { error: "This project is not on BigFactory yet. Move it first." });
        const file = path.join(home, "briefs", `${path.basename(dir)}-${createHash("sha1").update(dir).digest("hex").slice(0, 8)}.md`);
        const env = options.factoryEnv ?? process.env;
        const bin = await locateFactory({ root, env });
        const id = path.relative(root, dir);
        let brief;
        if (body.jobId !== undefined) {
          if (typeof body.jobId !== "string" || !/^[a-z0-9-]+$/.test(body.jobId)) return json(response, 400, { error: "jobId must be a run id." });
          brief = (await storeFor(id).list()).find((job) => job.id === body.jobId)?.brief;
          if (!brief) return json(response, 404, { error: `No brief for run ${body.jobId}.` });
        } else {
          try { brief = validateInterviewResult({ message: "Ready", status: "ready", coverage: body.coverage, brief: body.brief }).brief; }
          catch (error) { return json(response, 400, { error: error.message }); }
        }
        if (body.yes === true) {
          // One brief file per project: a later proposal (another tab, a Re-add) replaces it, so Yes adds only if
          // the file still holds the brief this Yes was shown for.
          if ((await readFile(file, "utf8").catch(() => null)) !== briefMarkdown(brief)) return json(response, 409, { error: "Another brief was proposed for this project since. Send this one again to see its items." });
          const result = await runFactory(dir, ["intake", file], { yes: true, bin, env });
          if (result.ok) {
            if (body.jobId) await markReadded(dir, body.jobId);
            else {
              // A revised 0.14.0 run's brief now lives in the backlog, so the run leaves the "From 0.14.0" list.
              const revises = (await readFile(draftFile(dir), "utf8").then(JSON.parse).catch(() => null))?.revises;
              if (revises) await markReadded(dir, revises);
              await rm(draftFile(dir), { force: true });
            }
          }
          return json(response, 200, result);
        }
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, briefMarkdown(brief));
        // ponytail: one long request; the intake session usually takes a few minutes (timeout.advise caps it).
        return json(response, 200, await runFactory(dir, ["intake", file], { bin, env, timeoutMs: 30 * 60_000 }));
      }
      // The 0.14.0 migration (spec §4c). init has no gate of its own, so the server asks first, in the same
      // needs-yes shape the board's dialog shows, and runs `factory init --level vibe` only on yes: true.
      if (url.pathname === "/api/factory/migrate") {
        if (request.method !== "POST" || !fromThisPage(request)) return json(response, 403, { error: "Not allowed." });
        const body = await readJson(request);
        let dir;
        try { dir = await projectDir(root, body.path); } catch (error) { return json(response, 400, { error: error.message }); }
        const id = path.relative(root, dir);
        if (await isFactoryProject(dir)) return json(response, 409, { error: "This project is already on BigFactory." });
        if (runs.has(id) || queue.some((entry) => entry.projectId === id)) {
          return json(response, 409, { error: "A SoloFactory 0.14.0 run is still running or queued here. Let it finish or stop it on the main page, then move the project." });
        }
        if (body.yes !== true) return json(response, 200, { ok: false, code: "needs-yes", error: { code: "needs-yes", message: `Move ${path.basename(dir)} to BigFactory? factory init --level vibe adds, without committing:`, files: MIGRATE_FILES } });
        const env = options.factoryEnv ?? process.env;
        const result = await runFactory(dir, ["init", dir, "--target", "web", "--level", "vibe", "--name", path.basename(dir)], { bin: await locateFactory({ root, env }), env });
        if (result.ok) await ignoreLines(dir, [".solofactory/", ...UI_IGNORES]);
        return json(response, 200, result);
      }
      if (request.method === "GET" && url.pathname === "/api/board") {
        return json(response, 200, await board());
      }
      if (request.method === "GET" && url.pathname === "/api/projects") {
        return json(response, 200, { projects: await listProjects(), active: active.id, ...schedulerStatus() });
      }
      if (request.method === "POST" && url.pathname === "/api/projects") {
        const body = await readJson(request);
        const slug = String(body.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        if (!slug) return json(response, 400, { error: "Project name must contain letters or digits." });
        const id = `projects/${slug}`;
        if (await stat(path.join(root, id)).catch(() => null)) return json(response, 409, { error: `Project ${slug} already exists.` });
        const dir = path.join(root, id);
        const env = options.factoryEnv ?? process.env;
        const bin = await locateFactory({ root, env });
        // ponytail: no factory CLI means the 0.14.0 scaffold, as before, until the engine goes (PR 4).
        if (!bin) { await new JobStore(dir).init(); return selectProject(response, id); }
        // git init first: factory init installs into an enclosing repo, and root can sit inside one (the source checkout).
        await mkdir(dir, { recursive: true });
        const git = (...args) => new JobStore(dir).git(...args);
        await git("init", "-q", "-b", "main");
        const result = await runFactory(dir, ["init", dir, "--target", "web", "--level", "vibe", "--name", slug], { bin, env });
        if (!result.ok) {
          await rm(dir, { recursive: true, force: true });
          return json(response, 502, { error: `factory init failed: ${result.error.message}`, code: result.error.code });
        }
        await ignoreLines(dir, UI_IGNORES);
        await git("add", "-A");
        await git("commit", "-q", "--no-verify", "-m", "factory: init");
        return selectProject(response, id);
      }
      if (request.method === "POST" && url.pathname === "/api/projects/select") {
        const body = await readJson(request);
        return selectProject(response, String(body.id ?? ""));
      }
      if (request.method === "GET" && url.pathname === "/api/config") {
        const providers = fixtureMode
          ? [{ id: "fixture", label: "Fixture subscription", installed: true, authenticated: true, detail: "Deterministic demo provider" }]
          : discoverProviders();
        return json(response, 200, {
          providers,
          // Node 24 and 26 LTS (src/node-version.mjs): the page shows problem once per Node version.
          node: options.nodeStatus ?? nodeVersionStatus(),
          opening: makeOpeningTurn(),
          fixtureMode,
          version,
          issues: issues ? { base: issues.base, available: true } : null,
          profiles: { builtins: builtinProfiles(), custom: await readProfiles(profilesFile) },
          sdlcOptions: [
            { id: "slices", label: "Planned features", detail: "A reviewed feature plan first, then each feature is built, proved and reviewed before the next starts." },
          ],
        });
      }
      // GitHub backup of the open project (docs/github-backup-spec.md). GET reads only backup.json, so the hub can poll it.
      if (url.pathname.startsWith("/api/projects/backup")) {
        const github = options.github ?? ghGitHub();
        const dir = store.project;
        try {
          if (request.method === "GET" && url.pathname === "/api/projects/backup") return json(response, 200, await backupState(dir));
          if (request.method === "GET" && url.pathname === "/api/projects/backup/accounts") return json(response, 200, { accounts: await github.accounts() });
          if (request.method === "POST" && url.pathname === "/api/projects/backup/connect") {
            const body = await readJson(request);
            return json(response, 200, await connectBackup(dir, { account: body.account, repo: body.repo || null }, github));
          }
          if (request.method === "PUT" && url.pathname === "/api/projects/backup") return json(response, 200, await setBackupEnabled(dir, (await readJson(request)).enabled === true, github));
          if (request.method === "POST" && url.pathname === "/api/projects/backup/push") {
            await pushBackup(dir, { github });
            return json(response, 200, await backupState(dir));
          }
          if (request.method === "DELETE" && url.pathname === "/api/projects/backup") return json(response, 200, await disconnectBackup(dir));
        } catch (error) {
          if (error instanceof BackupError) return json(response, 400, { error: error.message, code: error.code });
          throw error;
        }
      }
      if (request.method === "PUT" && url.pathname === "/api/profiles") {
        const body = await readJson(request);
        const custom = validateProfiles(body.custom);
        await mkdir(home, { recursive: true });
        await writeFile(profilesFile, JSON.stringify({ custom }, null, 2));
        return json(response, 200, { custom });
      }
      if (request.method === "POST" && url.pathname === "/api/interview/upload") {
        // Images cannot ride inline in the transcript, so they land in the active
        // project where the Guide's own Read tool can open them by path.
        const name = String(url.searchParams.get("name") ?? "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[-.]+/, "");
        if (!IMAGE_EXTENSIONS.test(name)) return json(response, 400, { error: "Only png, jpg, gif, and webp images can be uploaded." });
        const bytes = await readBytes(request, MAX_UPLOAD_BYTES);
        if (!bytes.length) return json(response, 400, { error: "Upload is empty." });
        const relative = path.posix.join(".factory", "uploads", `${Date.now().toString(36)}-${name}`);
        await mkdir(path.join(active.dir, ".factory", "uploads"), { recursive: true });
        await writeFile(path.join(active.dir, relative), bytes);
        return json(response, 200, { path: relative, bytes: bytes.length });
      }
      if (request.method === "POST" && url.pathname === "/api/interview/turn") {
        const body = await readJson(request);
        const provider = requireProvider(body.provider, fixtureMode);
        const messages = validateMessages(body.messages);
        const dir = active.dir; // the project this turn belongs to, even if the owner switches mid-turn
        // Queue asks for a final review of the saved draft's brief (owner edits included) before anything freezes.
        let review = null;
        if (body.review) {
          const draft = await readFile(draftFile(dir), "utf8").then(JSON.parse).catch(() => null);
          if (!draft?.guide?.brief) return json(response, 409, { error: "There is no brief in progress to review.", code: "draft_missing" });
          const previous = draft.revises ? (await store.read(draft.revises).catch(() => null))?.brief ?? null : null;
          review = { brief: draft.guide.brief, previous };
        }
        const latest = (await store.list())[0];
        const current = latest ? await withReviewDiagnostics(latest, active.dir) : null;
        const runContext = current ? {
          project: active.id, jobId: current.id, state: current.state, strategy: current.sdlc ?? "single",
          repairAttempts: current.attempt ?? 0,
          featureRecovery: current.recoveryPhase ? { status: current.recoveryPhase.status, done: current.recoveryPhase.done, current: current.recoveryPhase.current,
            // The plan stays on disk (up to MAX_AMENDED_PLAN_BYTES); the guide reads it from the project when it needs it.
            planFile: current.recoveryPhase.planFile ?? null, features: current.recoveryPhase.plan?.slices.length ?? 0, gaps: current.recoveryPhase.request?.checks ?? [], planBlockers: current.recoveryPhase.planBlockers ?? [], remainingRepairs: Math.max(0, (current.repairBudgetLimit ?? 0) - current.attempt) } : null,
          recoveryPacket: PARKED.has(current.state) ? buildRecoveryPacket(withContinuation({ ...current, recovery: current.recovery ?? buildRecovery(current, active.dir, undefined, { maxRepairs }) }, { maxRepairs })) : null,
        } : { project: active.id, state: "no-runs" };
        const guide = providerFactory(provider, inputModels(body.models));
        const result = await runGuideTurn((prompt) => guide.run({
          // The guide runs inside the active project so its transcript is that project's memory
          // and the CLI picks up the project's own CLAUDE.md/.aai.
          cwd: active.dir,
          prompt,
          schema: INTERVIEW_RESPONSE_SCHEMA,
          mode: "read",
          logPath: path.join(active.dir, ".aai", "memory", "interviews", "guide.log"),
          context: { stage: "interview" },
        }), { skill, messages, runContext, review });
        await mkdir(path.dirname(draftFile(dir)), { recursive: true });
        // A revision keeps naming the run it revises (and the stopped run it sets aside) until it is queued or discarded.
        const { revises, replaces = null, ownerEdits = {} } = await readFile(draftFile(dir), "utf8").then(JSON.parse).catch(() => ({}));
        // Sections the owner rewrote in Edit mode stay as written while the Guide's brief still carries the text
        // they replaced (it rebuilds the brief from the conversation and can lose them). Once the Guide writes
        // something new for a section, that is a deliberate change and the owner's edit stops being held.
        const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
        const held = {};
        let overridden = false;
        result.brief = { ...result.brief }; // never write into the provider's own object
        // The turn right after an edit is the Guide's check of it: the edit stands (a conflict is the Guide's message
        // to make), and whatever stale text the Guide wrote there counts as what the edit replaced.
        for (const [key, edit] of Object.entries(ownerEdits)) {
          const before = edit.fresh && !same(result.brief?.[key], edit.value) ? result.brief?.[key] ?? null : edit.before;
          if (edit.fresh || same(result.brief?.[key], before)) {
            if (!same(result.brief?.[key], edit.value)) overridden = true;
            result.brief[key] = edit.value;
          }
          if (same(result.brief?.[key], edit.value)) held[key] = { value: edit.value, before };
        }
        // Reviewed: a final review returned ready for this exact brief. Any later turn or edit replaces the
        // guide and so clears it. If an owner edit had to be put back over the Guide's text, the Guide did
        // not review the brief as it stands, so it is not marked reviewed.
        if (review && result.status === "ready" && !overridden) result.reviewed = true;
        await writeFile(draftFile(dir), JSON.stringify({ provider, messages: [...messages, { role: "assistant", content: result.message }], guide: result, ...(revises && { revises, replaces }), ...(Object.keys(held).length && { ownerEdits: held }), savedAt: new Date().toISOString() }, null, 2));
        return json(response, 200, result);
      }
      // Change notes typed on the brief page but not yet sent to the Guide, saved so a revision can wait.
      // Save on the brief page without a Guide turn: change notes typed but not sent, and sections the owner
      // rewrote in Edit mode (the owner's wording is the brief; the Guide only checks it afterwards).
      if (url.pathname === "/api/interview/draft" && request.method === "PATCH") {
        const body = await readJson(request);
        const { notes, edits } = body;
        if (notes !== undefined && (typeof notes !== "string" || notes.length > 20_000)) return json(response, 400, { error: "notes must be text under 20,000 characters.", code: "draft_notes_invalid" });
        const fields = INTERVIEW_RESPONSE_SCHEMA.properties.brief.properties;
        const editsValid = edits === undefined || (edits && typeof edits === "object" && !Array.isArray(edits) && Object.entries(edits).every(([key, value]) =>
          fields[key] && (fields[key].type === "array" ? Array.isArray(value) && value.every((item) => typeof item === "string") : typeof value === "string")));
        if (!editsValid || JSON.stringify(edits ?? {}).length > 200_000) return json(response, 400, { error: "edits must map brief sections to text, or to lists of text for list sections.", code: "draft_edits_invalid" });
        if (notes === undefined && edits === undefined) return json(response, 400, { error: "Send notes, edits, or both.", code: "draft_patch_empty" });
        // Notes or an edit before the first answer start the draft from the opening turn.
        const opening = makeOpeningTurn();
        const draft = await readFile(draftFile(active.dir), "utf8").then(JSON.parse).catch(() => null)
          ?? { provider: body.provider ?? null, messages: [{ role: "assistant", content: opening.message }], guide: opening };
        if (!draft) return json(response, 409, { error: "There is no brief in progress to save on.", code: "draft_missing" });
        const brief = draft.guide?.brief ?? {};
        const ownerEdits = { ...draft.ownerEdits };
        // Remember what each edit replaced, so a later Guide turn that still carries the old text keeps the edit.
        for (const [key, value] of Object.entries(edits ?? {})) ownerEdits[key] = { value, before: ownerEdits[key]?.before ?? brief[key] ?? null, fresh: true };
        const saved = { ...draft, ...(notes !== undefined && { notes }), ...(edits && { guide: { ...draft.guide, brief: { ...brief, ...edits }, reviewed: false }, ownerEdits }), savedAt: new Date().toISOString() };
        await mkdir(path.dirname(draftFile(active.dir)), { recursive: true });
        await writeFile(draftFile(active.dir), JSON.stringify(saved, null, 2));
        return json(response, 200, { draft: saved });
      }
      if (url.pathname === "/api/interview/draft" && ["GET", "DELETE"].includes(request.method)) {
        if (request.method === "DELETE") { await rm(draftFile(active.dir), { force: true }); return json(response, 200, { draft: null }); }
        const draft = await readFile(draftFile(active.dir), "utf8").then(JSON.parse).catch(() => null);
        return json(response, 200, { draft });
      }
      if (request.method === "POST" && url.pathname === "/api/errors") {
        const body = await readJson(request);
        const source = ["browser", "chat"].includes(body.source) ? body.source : null;
        if (!source || typeof body.message !== "string" || !body.message.trim()) return json(response, 400, { error: "An error report needs source (browser or chat) and a message.", code: "error_report_invalid" });
        const extra = Object.fromEntries(["action", "code", "jobId", "project"].filter((key) => typeof body[key] === "string").map((key) => [key, body[key].slice(0, 200)]));
        await logError({ source, ...extra, message: body.message });
        return json(response, 202, { logged: true });
      }
      if (request.method === "GET" && url.pathname === "/api/errors") {
        const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 500);
        const text = await readFile(errorLog, "utf8").catch(() => "");
        const errors = text.split("\n").filter(Boolean).slice(-limit).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
        return json(response, 200, { errors, file: errorLog });
      }
      if (request.method === "POST" && url.pathname === "/api/feedback/preview") {
        let feedback;
        try {
          feedback = validateFeedback(await readJson(request));
        } catch (error) {
          if (!error.code?.startsWith("feedback_")) throw error;
          return json(response, error.code === "feedback_too_large" ? 413 : 400, { error: error.message, code: error.code });
        }
        let diagnostics = null;
        if (feedback.includeDiagnostics && feedback.jobId) {
          // store.read, not ensureRecovery: previewing a report must never mutate run evidence.
          const jobStore = storeOfJob(feedback.jobId);
          const job = await jobStore.read(feedback.jobId);
          if (!REPORTABLE_STATES.includes(job.state)) return json(response, 409, { error: "Diagnostics are only available for failed, interrupted, or cancelled runs.", code: "feedback_not_reportable" });
          const factory = factories.get(job.id) ?? new SoloFactory({ store: jobStore, provider: providerFactory(job.provider, job.models), maxRepairs, autoStartRepairs });
          const { summary } = await factory.telemetry(job.id);
          diagnostics = buildDiagnostics({ job, events: await jobStore.events(job.id, 500), summary, version });
        }
        return json(response, 200, renderReport(feedback.mode, feedback.fields, diagnostics));
      }

      if (request.method === "GET" && url.pathname === "/api/jobs") {
        return json(response, 200, { jobs: await annotateJobs(active.id, await store.list()), project: active.id, ...schedulerStatus() });
      }
      if (request.method === "POST" && url.pathname === "/api/jobs") {
        const body = await readJson(request);
        if (await isFactoryProject(active.dir)) return json(response, 409, { error: "This project is on BigFactory: briefs go through factory intake, not a 0.14.0 run.", code: "factory_project" });
        const provider = requireProvider(body.provider, fixtureMode);
        // Every new run is planned; single builds exist only as history and cannot be requested.
        const sdlc = body.sdlc ?? "slices";
        if (sdlc !== "slices") return json(response, 400, { error: `New runs always plan features first; "${sdlc}" is not available.` });
        validateMessages(body.transcript);
        const validated = validateInterviewResult({
          message: "Ready",
          status: "ready",
          coverage: body.coverage,
          brief: body.brief,
        });
        // Same scan the Guide's review screen shows. A brief posted straight here (e.g. from chat) has
        // no Guide turn to send it back to, so like the Guide's second pass it queues with notices, never a block.
        const notices = briefNotices(validated.brief);
        // A brief reopened from a past run sets aside the stopped run holding the project's queue, like Start over.
        // The draft names that run (replaces) when it was opened; if another run holds the queue now, the owner
        // must see that before its files are rolled back. A completed run is never dismissed here; it is rolled back only by POST /rollback.
        let blocker = null;
        if (body.revises !== undefined) {
          if (typeof body.revises !== "string" || !/^[a-z0-9-]+$/.test(body.revises)) return json(response, 400, { error: "revises must be a run id.", code: "revise_invalid" });
          const current = runs.get(active.id)?.jobId;
          if (current) await settleParked(active.id, current);
          const revised = await store.read(body.revises);
          if (!revisable(revised)) return json(response, 409, { error: "The run this brief revises is running or queued again, so this brief cannot replace it. Start over in the interview to queue this brief on its own.", code: "revise_not_parked" });
          const holder = await blockerFor(active.id);
          if (holder !== (body.replaces ?? null)) {
            // Save the current holder to the draft so the owner sees it on the Queue button; the next press queues.
            const draft = await readFile(draftFile(active.dir), "utf8").then(JSON.parse).catch(() => null);
            if (draft?.revises === body.revises) await writeFile(draftFile(active.dir), JSON.stringify({ ...draft, replaces: holder }, null, 2));
            const now = holder === body.revises ? `queuing now replaces run ${holder}` : holder ? `queuing now sets aside run ${holder}` : "queuing now adds a new run and sets nothing aside";
            return json(response, 409, { error: `The stopped run holding this project changed since this brief was opened: ${now}. Check the Queue button, then press it again.`, code: "revise_blocker_changed", replaces: holder });
          }
          blocker = holder && (await store.read(holder));
        }
        const models = inputModels(body.models);
        const job = await store.create({ brief: validated.brief, transcript: body.transcript, provider, models, sdlc, notices, featureReview });
        if (blocker) await supersede(blocker, store);
        await enqueue(active.id, job.id, "start", { front: Boolean(blocker) });
        await rm(draftFile(active.dir), { force: true });
        const [annotated] = await annotateJobs(active.id, [await store.read(job.id)]);
        return json(response, 202, { job: annotated, notices });
      }

      const jobMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)$/);
      if (request.method === "GET" && jobMatch) {
        const jobStore = storeOfJob(jobMatch[1]);
        const job = await ensureRecovery(await jobStore.read(jobMatch[1]), jobStore);
        // Superseded plans grow without bound (36MB on a long run) and the 1.5s poll crashed the tab; the UI never reads them.
        const [{ recoveryPhaseHistory, ...annotated }] = await annotateJobs(jobProject.get(job.id) ?? active.id, [job]);
        // Only a parked follow-on has a fallback release, and finding it reads every run's state file.
        const projectId = jobProject.get(job.id) ?? active.id;
        const list = job.followOn ? await jobStore.list() : [job];
        const previous = job.followOn && PARKED.has(job.state) && !job.dismissed ? previousRelease(job, list) : null;
        const proofs = await jobStore.proofResults(job.id);
        const logs = (await isLatestRun(jobStore, job)) ? await runLogs(jobStore) : null;
        return json(response, 200, { job: { ...annotated, ...(await releaseExtras(projectId, job, list, projectBusy(projectId))), idleGaps: await jobStore.idleGaps(job.id), previousRelease: previous, summary: runSummary(job, proofs), evidence: runEvidence(job, proofs, logs) }, events: await jobStore.events(job.id) });
      }
      // Read-only, and only a .log the folder listing names: no path segments ever reach the filesystem.
      const logMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/logs\/([^/]+)$/);
      if (request.method === "GET" && logMatch) {
        const jobStore = storeOfJob(logMatch[1]);
        const job = await jobStore.read(logMatch[1]);
        let name;
        try { name = decodeURIComponent(logMatch[2]); } catch { name = ""; }
        const names = (await isLatestRun(jobStore, job)) ? await runLogs(jobStore) : [];
        if (!names.includes(name)) return json(response, 404, { error: "No such log for this run" });
        const text = await logTail(path.join(jobStore.appDir(job.id), ".factory", "logs", name));
        if (text === null) return json(response, 404, { error: "No such log for this run" });
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        return response.end(text);
      }
      const telemetryMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/telemetry$/);
      if (request.method === "GET" && telemetryMatch) {
        const jobStore = storeOfJob(telemetryMatch[1]);
        const job = await jobStore.read(telemetryMatch[1]);
        const factory = factories.get(job.id) ?? new SoloFactory({ store: jobStore, provider: providerFactory(job.provider, job.models), maxRepairs, autoStartRepairs });
        return json(response, 200, await factory.telemetry(job.id));
      }
      const artifactMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/artifacts\/([a-z]+)$/);
      if (request.method === "GET" && artifactMatch) {
        const artifact = await storeOfJob(artifactMatch[1]).artifact(artifactMatch[1], artifactMatch[2]);
        response.writeHead(200, { "content-type": artifact.file.endsWith(".json") ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8" });
        return response.end(artifact.content);
      }
      const cancelMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/cancel$/);
      if (request.method === "POST" && cancelMatch) {
        const id = cancelMatch[1];
        const position = queue.findIndex((entry) => entry.jobId === id);
        if (position >= 0) {
          // Dequeue. A queued start never ran, so it is simply cancelled; a queued resume stays parked.
          const [entry] = queue.splice(position, 1);
          const jobStore = storeFor(entry.projectId);
          const job = await jobStore.read(id);
          if (job.state === "queued") {
            Object.assign(job, { state: "cancelled", stage: "Removed from queue", completedAt: new Date().toISOString() });
            await jobStore.writeState(job);
            await jobStore.appendEvent(id, { type: "job.dequeued", state: job.state, message: "Removed from queue" });
          }
          drain();
          return json(response, 202, { ok: true, dequeued: true });
        }
        const run = [...runs.values()].find((item) => item.jobId === id);
        if (!run) return json(response, 409, { error: "That run is not active." });
        await run.factory.cancel(id);
        return json(response, 202, { ok: true });
      }
      // Reopen a past run's brief and conversation as the project's interview draft. Nothing changes on any
      // run until the revised brief is queued; discarding the draft leaves everything as it was.
      const reviseMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/revise$/);
      if (request.method === "POST" && reviseMatch) {
        const id = reviseMatch[1];
        if ((jobProject.get(id) ?? active.id) !== active.id) return json(response, 409, { error: "Open that run's project first; a revised brief belongs to its project's interview.", code: "revise_other_project" });
        const current = runs.get(active.id)?.jobId;
        if (current) await settleParked(active.id, current);
        const job = await store.read(id);
        if (!revisable(job)) return json(response, 409, { error: "Only a stopped or finished run's brief can be revised.", code: "revise_not_parked" });
        const ready = [...(job.transcript ?? [])].reverse().find((message) => message.role === "assistant")?.content || "Here is the brief this run was queued with. Tell me what to change.";
        const draft = {
          provider: job.provider,
          messages: job.transcript?.length ? job.transcript : [{ role: "assistant", content: ready }],
          revises: id,
          savedAt: new Date().toISOString(),
          // The stopped run that queuing this brief sets aside, so the review page can name it first.
          replaces: await blockerFor(active.id),
          // A queued brief passed the ready check, which requires every coverage area complete.
          guide: { message: ready, status: "ready", coverage: Object.fromEntries(COVERAGE_KEYS.map((key) => [key, "complete"])), brief: job.brief, notices: job.notices ?? [] },
        };
        await mkdir(path.dirname(draftFile(active.dir)), { recursive: true });
        await writeFile(draftFile(active.dir), JSON.stringify(draft, null, 2));
        return json(response, 200, { draft });
      }
      const pauseMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/pause$/);
      if (request.method === "POST" && pauseMatch) {
        const run = [...runs.values()].find((item) => item.jobId === pauseMatch[1]);
        if (!run) return json(response, 409, { error: "That run is not active." });
        await run.factory.pause(pauseMatch[1]);
        return json(response, 202, { ok: true, pausing: true });
      }
      const dismissMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/dismiss$/);
      if (request.method === "POST" && dismissMatch) {
        // Owner accepts a parked run as-is, which releases its project's queue. The rollback is a hard reset,
        // so it never runs beside a writer: a live run, or a queued resume or recovery of this project.
        const id = dismissMatch[1];
        const projectId = jobProject.get(id) ?? active.id;
        const jobStore = storeOfJob(id);
        await settleParked(projectId, id);
        const outcome = await exclusive(async () => {
          const job = await jobStore.read(id);
          if (!PARKED.has(job.state)) return { status: 409, body: { error: "Only a parked run can be dismissed." } };
          if (runs.has(projectId) || queue.some((entry) => entry.projectId === projectId && entry.mode !== "start")) return { status: 409, body: { error: "This project has a running or queued writer; dismiss it after that writer parks." } };
          await rollBack(job, jobStore);
          job.dismissed = true;
          await jobStore.writeState(job);
          await jobStore.appendEvent(job.id, { type: "job.dismissed", state: job.state, message: "Dismissed by owner; queued runs may proceed" });
          return { status: 202, body: { job } };
        });
        if (outcome.status === 202) await drain();
        return json(response, outcome.status, outcome.body);
      }
      const backupMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/backup-confirmed$/);
      if (request.method === "POST" && backupMatch) {
        // The owner backed up data/. A running build reads the file at deploy; a run parked waiting for it resumes
        // straight into the deploy (no review, repair or model call).
        const id = backupMatch[1];
        const projectId = jobProject.get(id) ?? active.id;
        const jobStore = storeOfJob(id);
        await settleParked(projectId, id);
        const outcome = await exclusive(async () => {
          const job = await jobStore.read(id);
          if (!backupStatus(job, null).needed) return { status: 409, body: { error: "This run does not change how the app stores its data, so it needs no backup." } };
          const confirmation = await writeConfirmation(jobStore.jobDir(id), job);
          const waiting = PARKED.has(job.state) && job.error?.code === "backup_unconfirmed" && !job.dismissed;
          if (waiting) {
            Object.assign(job, { dataBackupConfirmed: confirmation, dataBackupConfirmedAt: confirmation.at });
            await jobStore.writeState(job);
          }
          await jobStore.appendEvent(id, { type: "data.backup_confirmed", state: job.state, message: "Owner confirmed data/ is backed up." });
          return { status: 202, body: { dataBackup: backupStatus(job, confirmation), resumed: waiting }, waiting };
        });
        if (outcome.waiting) await enqueue(projectId, id, "resume", { front: true });
        return json(response, outcome.status, outcome.body);
      }
      const rollbackMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/rollback$/);
      if (request.method === "POST" && rollbackMatch) {
        const id = rollbackMatch[1];
        const projectId = jobProject.get(id) ?? active.id;
        const jobStore = storeOfJob(id);
        const outcome = await exclusive(async () => {
          const job = await jobStore.read(id);
          if (projectBusy(projectId)) return { status: 409, body: { error: "This project has a running or queued run; roll back after it parks or finishes." } };
          const list = await jobStore.list();
          const prior = rollbackTarget(job, list);
          if (!prior) return { status: 409, body: { error: "Only the newest shipped update of a project, with an earlier release to go back to, can be rolled back." } };
          const tag = `solofactory/rolled-back/${job.id}`;
          await jobStore.commit(`Before rolling back ${job.id}`); // hand edits since the release go under the tag too, not lost to the reset
          await jobStore.git("tag", tag); // the rolled-back code stays recoverable by hand
          // relaunch never calls the model, so no provider is needed.
          const appFactory = (run) => factories.get(run.id) ?? new SoloFactory({ store: jobStore, provider: { id: run.provider ?? "none" }, maxRepairs, autoStartRepairs });
          if (job.deployment?.status === "live") await appFactory(job).stopDeployment(job.id);
          const after = await dataShape(jobStore.appDir(job.id));
          // ponytail: a run deployed before shapes were recorded has none to compare; any data/ then gets the restore statement.
          const changes = job.dataShape ? shapeChanges(job.dataShape, after) : [];
          const restore = job.dataShape ? changes.length > 0 : after.length > 0;
          await jobStore.reset(job.baseCommit);
          const name = prior.brief?.workingName || prior.id;
          const label = prior.release?.number ? `${name} (release ${prior.release.number})` : name;
          const message = restore
            ? `Rolled back to ${label}. Press Stop, restore the copy of data/ you backed up before this update, then press Relaunch so the app reads it.`
            : `Rolled back to ${label}. Your app's data kept the same shape, so the older version can read it.`;
          const rolled = await jobStore.read(id);
          rolled.rolledBack = true;
          rolled.rollback = { at: new Date().toISOString(), tag, previousJobId: prior.id, previousName: name, release: job.release?.number ?? null, previousRelease: prior.release?.number ?? null, changes: changes.slice(0, 5), restore, message };
          await jobStore.writeState(rolled);
          await jobStore.appendEvent(id, { type: "job.rolled_back", state: rolled.state, tag, message: changes.length ? `${message} Changed: ${changes.slice(0, 5).join("; ")}.` : message });
          const factory = appFactory(prior);
          factories.set(prior.id, factory); // keeps the relaunched child reachable for stop-app and shutdown
          try { await factory.relaunch(prior.id); }
          catch (error) {
            rolled.rollback.relaunchError = error.message;
            await jobStore.writeState(rolled);
          }
          return { status: 200, body: { job: rolled, previous: await jobStore.read(prior.id) } };
        });
        return json(response, outcome.status, outcome.body);
      }
      const featureRecoveryMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/recovery-(plan|start)$/);
      if (request.method === "POST" && featureRecoveryMatch) {
        const [ , id, action] = featureRecoveryMatch;
        const projectId = jobProject.get(id) ?? active.id;
        const jobStore = storeOfJob(id);
        await settleParked(projectId, id);
        const job = await jobStore.read(id);
        const next = continuationAction(job, { maxRepairs, busy: runs.has(projectId) || queue.some(entry => entry.jobId === id) });
        if (!PARKED.has(job.state) || job.dismissed || runs.has(projectId) || queue.some(entry => entry.projectId === projectId && entry.mode !== "start")) return json(response, 409, { error: "Feature recovery requires an idle, unresolved parked run. Pause an active run first.", nextAction: next });
        if (next.action === "none") return json(response, 409, { error: next.reason, nextAction: next });
        if (action === "plan" && !admitsPlanning(next)) return json(response, 409, { error: `Prepare repair plan is not the next step: ${next.reason}`, nextAction: next });
        const body = await readJson(request);
        if (action === "start") {
          try { await validateRecoveryApproval({ store: jobStore }, job, body.planDigest); }
          catch (error) { return json(response, 409, { error: error.message }); }
        } else if (job.recoveryPhase && !["planning", "plan_failed", "ready", "running", "built"].includes(job.recoveryPhase.status)) return json(response, 409, { error: "This run already has an active recovery plan." });
        else {
          try { await assertPlanInputsRevised(jobStore, job); }
          catch (error) { return json(response, 409, { error: error.message, nextAction: error.details.nextAction, blockers: error.details.blockers }); }
        }
        if (body.guidance !== undefined && (typeof body.guidance !== "string" || body.guidance.length > 6000)) return json(response, 400, { error: "Recovery plan feedback must be text of at most 6000 characters." });
        try { assertBatch(body.features); } catch (error) { return json(response, 400, { error: error.message }); }
        if (runs.has(projectId) || queue.some(entry => entry.projectId === projectId && entry.mode !== "start")) return json(response, 409, { error: "The project acquired another writer; retry after it parks." });
        await enqueue(projectId, id, `recovery-${action}`, { front: true, planDigest: body.planDigest, guidance: body.guidance ?? "", features: body.features });
        return json(response, 202, { accepted: true, jobId: id });
      }
      const amendMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/recovery-review$/);
      if (request.method === "POST" && amendMatch) {
        const [ , id] = amendMatch;
        const projectId = jobProject.get(id) ?? active.id;
        const jobStore = storeOfJob(id);
        await settleParked(projectId, id);
        const job = await jobStore.read(id);
        const busy = runs.has(projectId) || queue.some(entry => entry.projectId === projectId && entry.mode !== "start");
        // Bounded, never truncated: the plan plus a small envelope; the controller repeats every check under ownership.
        let body;
        try { body = await readJson(request, MAX_AMENDED_PLAN_BYTES + 100_000); }
        catch (error) { return json(response, error.code === "body_too_large" ? 413 : 400, { error: error.code === "body_too_large" ? `The corrected plan exceeds ${MAX_AMENDED_PLAN_BYTES} bytes.` : error.message, code: error.code === "body_too_large" ? "amendment_too_large" : "amendment_invalid" }); }
        try { await assertPlanAmendable(jobStore, job, { phaseId: body.phaseId, plan: body.plan }, { maxRepairs, busy: busy || queue.some(entry => entry.jobId === id) }); }
        catch (error) { return json(response, error.details?.status ?? 500, { error: error.message, code: error.code, nextAction: continuationAction(job, { maxRepairs, busy }) }); }
        await enqueue(projectId, id, "recovery-review", { front: true, submission: { phaseId: body.phaseId, plan: body.plan } });
        return json(response, 202, { accepted: true, jobId: id });
      }
      // A spec the owner adds after intake joins the run the way intake attachments do: a file in .factory/uploads
      // named in the transcript. Every input digest, plan request and review then includes it.
      const inputMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/inputs$/);
      if (request.method === "POST" && inputMatch) {
        const [ , id] = inputMatch;
        const projectId = jobProject.get(id) ?? active.id;
        const jobStore = storeOfJob(id);
        await settleParked(projectId, id);
        const busy = () => runs.has(projectId) || queue.some(entry => entry.projectId === projectId && entry.mode !== "start");
        const parked = (job) => !busy() && continuationAction(job, { maxRepairs }).action !== "none";
        if (!parked(await jobStore.read(id))) return json(response, 409, { error: "Inputs can be added only to an idle, unresolved parked run. Pause an active run first." });
        const name = String(url.searchParams.get("name") ?? "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[-.]+/, "");
        if (!INPUT_EXTENSIONS.test(name)) return json(response, 400, { error: "Specs and prototypes can be md, txt, json, html, yaml, csv, pdf or image files." });
        let bytes;
        try { bytes = await readBytes(request, MAX_UPLOAD_BYTES); }
        catch (error) { return json(response, 413, { error: `The file exceeds ${MAX_UPLOAD_BYTES} bytes.` }); }
        if (!bytes.length) return json(response, 400, { error: "The file is empty." });
        // Re-read after the body: a run may have started while it streamed.
        const job = await jobStore.read(id);
        if (!parked(job)) return json(response, 409, { error: "The run acquired a writer; retry after it parks." });
        const relative = path.posix.join(".factory", "uploads", `${Date.now().toString(36)}-${name}`);
        await mkdir(path.join(jobStore.appDir(id), ".factory", "uploads"), { recursive: true });
        await writeFile(path.join(jobStore.appDir(id), relative), bytes);
        job.transcript = [...(job.transcript ?? []), { role: "user", content: `Attached file: ${relative}` }];
        await jobStore.writeState(job);
        await jobStore.appendEvent(id, { type: "inputs.added", state: job.state, message: `Owner added ${relative}` });
        return json(response, 200, { path: relative, bytes: bytes.length });
      }
      // Owner waiver of one stuck reviewer test; the run then waits for Resume.
      const waiveMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/waive-proof$/);
      if (request.method === "POST" && waiveMatch) {
        const projectId = jobProject.get(waiveMatch[1]) ?? active.id;
        await settleParked(projectId, waiveMatch[1]);
        if (runs.has(projectId) || queue.some(entry => entry.projectId === projectId && entry.mode !== "start")) return json(response, 409, { error: "Pause the active run before waiving a test." });
        const jobStore = storeFor(projectId);
        const job = await jobStore.read(waiveMatch[1]);
        const { proof, reason } = await readJson(request);
        const factory = new SoloFactory({ store: jobStore, provider: providerFactory(job.provider, job.models), maxRepairs, autoStartRepairs });
        try { return json(response, 200, { job: await factory.waiveProof(job.id, String(proof ?? ""), String(reason ?? "")) }); }
        catch (error) { return json(response, 409, { error: error.message, code: error.code }); }
      }
      const packetMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/recovery-plan-packet$/);
      if (request.method === "GET" && packetMatch) {
        const jobStore = storeOfJob(packetMatch[1]);
        const job = await jobStore.read(packetMatch[1]);
        const next = continuationAction(job, { maxRepairs });
        // Blocked plans need a correction; a ready plan offers a replacement as its alternative.
        if (next.action !== "amend-plan" && !next.alternatives?.some((item) => item.action === "amend-plan")) return json(response, 409, { error: next.reason, nextAction: next });
        response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-disposition": `attachment; filename="plan-help-${job.id}.json"` });
        return response.end(JSON.stringify(await amendmentPacket(jobStore, job), null, 2));
      }
      const resumeMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/resume$/);
      if (request.method === "POST" && resumeMatch) {
        const projectId = jobProject.get(resumeMatch[1]) ?? active.id;
        await settleParked(projectId, resumeMatch[1]);
        const jobStore = storeFor(projectId);
        const job = await ensureRecovery(await jobStore.read(resumeMatch[1]), jobStore);
        const next = continuationAction(job, { maxRepairs, busy: queue.some((entry) => entry.jobId === job.id) || runs.get(projectId)?.jobId === job.id });
        if (next.action !== "resume") return json(response, 409, { error: next.endpoint ? `${next.reason} Next: ${next.label} (POST ${next.endpoint}).` : next.reason, nextAction: next });
        try { await assertPlanReviewable(jobStore, job, maxRepairs); } catch (error) { return json(response, 409, { error: error.message, code: error.code, nextAction: next }); }
        const { features } = await readJson(request);
        try { assertBatch(features); } catch (error) { return json(response, 400, { error: error.message }); }
        if (features && job.recoveryPhase?.status !== "running") return json(response, 400, { error: "A batch size applies only to an approved repair plan that is running." });
        // Front of the queue: resolving a parked run is what unblocks everything behind it.
        await enqueue(projectId, job.id, "resume", { front: true, features });
        return json(response, 202, { job, resumed: true, queued: queue.some((entry) => entry.jobId === job.id) });
      }
      const relaunchMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/relaunch$/);
      if (request.method === "POST" && relaunchMatch) {
        const jobStore = storeOfJob(relaunchMatch[1]);
        const job = await jobStore.read(relaunchMatch[1]);
        const factory = factories.get(job.id) ?? new SoloFactory({ store: jobStore, provider: providerFactory(job.provider, job.models), maxRepairs, autoStartRepairs });
        factories.set(job.id, factory); // keeps the relaunched child reachable for shutdown
        try {
          return json(response, 200, { job: await factory.relaunch(job.id) });
        } catch (error) {
          if (error.code === "not_relaunchable") return json(response, 409, { error: error.message });
          throw error;
        }
      }
      const stopAppMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/stop-app$/);
      if (request.method === "POST" && stopAppMatch) {
        const jobStore = storeOfJob(stopAppMatch[1]);
        const job = await jobStore.read(stopAppMatch[1]);
        const factory = factories.get(job.id) ?? new SoloFactory({ store: jobStore, provider: providerFactory(job.provider, job.models), maxRepairs, autoStartRepairs });
        try {
          return json(response, 200, { job: await factory.stopDeployment(job.id) });
        } catch (error) {
          if (error.code === "not_live") return json(response, 409, { error: error.message });
          throw error;
        }
      }
      // Move a queued new run one place up or down among its own project's queued new runs. Resumes and
      // repairs keep their place at the front: they unblock the project, so they never wait behind a new brief.
      const moveMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/queue-move$/);
      if (request.method === "POST" && moveMatch) {
        const body = await readJson(request);
        if (!["up", "down"].includes(body.direction)) return json(response, 400, { error: "direction must be up or down." });
        const at = queue.findIndex((entry) => entry.jobId === moveMatch[1]);
        if (at < 0 || queue[at].mode !== "start") return json(response, 409, { error: "Only a queued new run can be moved." });
        const peers = queue.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.projectId === queue[at].projectId && entry.mode === "start");
        const mine = peers.findIndex(({ index }) => index === at);
        const other = peers[body.direction === "up" ? mine - 1 : mine + 1];
        if (!other) return json(response, 409, { error: `That run is already ${body.direction === "up" ? "first" : "last"} in its project's queue.` });
        [queue[at], queue[other.index]] = [queue[other.index], queue[at]];
        return json(response, 200, { ok: true, queue: queue.filter((entry) => entry.projectId === queue[at].projectId).map((entry) => entry.jobId) });
      }
      const restartMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/restart$/);
      if (request.method === "POST" && restartMatch) {
        const projectId = jobProject.get(restartMatch[1]) ?? active.id;
        await settleParked(projectId, restartMatch[1]);
        const job = await storeFor(projectId).read(restartMatch[1]);
        const { fromSlice } = await readJson(request);
        if (!PARKED.has(job.state) || queue.some((entry) => entry.jobId === job.id)) return json(response, 409, { error: "Only a parked run can be restarted from a slice." });
        const index = (job.sliceDone ?? []).indexOf(fromSlice);
        if (index < 1) return json(response, 400, { error: index === 0 ? "Restarting from the first slice is a fresh run; use start over." : `Slice ${fromSlice} has not completed in this run.` });
        await enqueue(projectId, job.id, "restart", { front: true, fromSlice });
        return json(response, 202, { job, restartedFrom: fromSlice });
      }
      const recoveryMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/recovery-packet$/);
      if (request.method === "GET" && recoveryMatch) {
        const jobStore = storeOfJob(recoveryMatch[1]);
        const preserved = await ensureRecovery(await jobStore.read(recoveryMatch[1]), jobStore);
        const enriched = await withReviewDiagnostics(preserved, jobStore.appDir());
        const job = withContinuation({ ...enriched, recovery: enriched.recovery ?? buildRecovery(enriched, jobStore.appDir(), undefined, { maxRepairs }) }, { maxRepairs });
        if (!job.recovery || !["failed", "interrupted", "cancelled", "paused"].includes(job.state)) {
          return json(response, 409, { error: "That run does not need recovery." });
        }
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        return response.end(buildRecoveryPacket(job));
      }
      const retryMatch = url.pathname.match(/^\/api\/jobs\/([a-z0-9-]+)\/retry$/);
      if (request.method === "POST" && retryMatch) {
        const projectId = jobProject.get(retryMatch[1]) ?? active.id;
        await settleParked(projectId, retryMatch[1]);
        const jobStore = storeFor(projectId);
        const original = await jobStore.read(retryMatch[1]);
        if (runs.get(projectId)?.jobId === original.id) return json(response, 409, { error: "That run is still active." });
        const job = await jobStore.create({ brief: original.brief, transcript: original.transcript, provider: original.provider, models: original.models ?? null, notices: briefNotices(original.brief), featureReview: original.featureReview ?? featureReview });
        // Starting over replaces the original, so it no longer holds the queue, and the new run goes first.
        await supersede(original, jobStore);
        await enqueue(projectId, job.id, "start", { front: true });
        return json(response, 202, { job, retriedFrom: original.id });
      }

      if (request.method === "GET") return serveStatic(response, url.pathname);
      return json(response, 404, { error: "Not found" });
    } catch (error) {
      const status = error.status ?? (error.code === "ENOENT" ? 404 : null) ?? (/invalid|must|unknown|coverage|transcript|message/i.test(error.message) ? 400 : 500);
      await logError({ source: "server", status, request: `${request.method} ${request.url.split("?")[0]}`, code: error.code, message: error.message });
      return json(response, status, { error: error.message, code: error.code ?? "request_failed" });
    }
  });

  return {
    server,
    appsRestarted: Promise.all(restarts), // settles when every startup restart has gone live or failed
    updateSettled: () => updater.settled(), // settles once the latest Update now run has recorded its outcome
    get store() {
      return store;
    },
    async close() {
      closing = true;
      queue.length = 0;
      // A drain already past its `closing` check launches its run after a few awaits; snapshot only
      // once it settles, or that run is never cancelled and deploys an app after shutdown.
      await draining;
      const live = [...runs.values()];
      await Promise.all(live.map((run) => run.factory.cancel(run.jobId, { shutdown: true }).catch(() => {})));
      await Promise.all(live.map((run) => run.promise));
      await draining;
      await Promise.all([...factories.values()].map((factory) => factory.shutdown()));
      await Promise.all(restarts); // a restart mid-check sees its app killed above and settles
      // server.close() waits for every open request to finish, so one stalled request (a
      // browser tab mid-fetch) kept the process alive after SIGTERM. Give in-flight requests a
      // short grace period, then drop whatever connections remain.
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeIdleConnections();
      let timer;
      await Promise.race([closed, new Promise((resolve) => (timer = setTimeout(resolve, 1000)))]);
      clearTimeout(timer);
      server.closeAllConnections();
      await closed;
    },
  };
}

// A project is any non-hidden child of root/ or root/projects/ that is a git repo.
// ponytail: readdir on every call; cache by mtime if a root ever holds hundreds of repos.
const isFactoryProject = (dir) => stat(path.join(dir, ".factory", "config")).then(() => true, () => false);
// Files SoloFactory itself writes into a project; kept out of git so the factory's gates see a clean tree.
const UI_IGNORES = ["/.factory/draft-brief.json", "/.factory/uploads/"];
const UNFINISHED = new Set(["queued", "failed", "interrupted", "cancelled", "paused"]);
// What factory init adds to a project that has a repo (bigfactory cmd_init), for the migration's yes card.
const MIGRATE_FILES = [".ailib/factory/ (the factory CLI, vendored)", ".factory/config (level: vibe, target: web)",
  "README.md (if missing)", ".gitignore lines (.aai/HANDOFF.md, /.factory/afk.md, /.factory/inbox/)", ".gitattributes (if missing)",
  ".claude/launch.json (if missing)", "a factory block in AGENTS.md and CLAUDE.md", ".claude/settings.json lease hooks",
  "SoloFactory then adds .solofactory/ to .gitignore. .solofactory/ and the solofactory/release/N tags stay as they are."];
async function ignoreLines(dir, lines) {
  const file = path.join(dir, ".gitignore");
  const current = await readFile(file, "utf8").catch(() => "");
  const missing = lines.filter((line) => !current.split("\n").includes(line));
  if (missing.length) await writeFile(file, `${current}${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
}
// Runs re-added through intake. The 0.14.0 dismiss would roll the run's files back, so a list of ids is kept instead.
const readdedFile = (dir) => path.join(dir, ".solofactory", "readded.json");
const readReadded = (dir) => readFile(readdedFile(dir), "utf8").then(JSON.parse).catch(() => []);
async function markReadded(dir, jobId) {
  await mkdir(path.dirname(readdedFile(dir)), { recursive: true });
  await writeFile(readdedFile(dir), JSON.stringify([...new Set([...(await readReadded(dir)), jobId])]));
}

async function discoverProjects(root) {
  const projects = [];
  for (const parent of ["", "projects"]) {
    const entries = await readdir(path.join(root, parent), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || (parent === "" && entry.name === "projects")) continue;
      const id = parent ? `${parent}/${entry.name}` : entry.name;
      // Anything under projects/ counts (a hand-seeded folder is initialised on first open);
      // directly under root only git repos do, so .aai/, .ailib/, node_modules/ never appear.
      if (!parent && !(await stat(path.join(root, id, ".git")).catch(() => null))) continue;
      const runs = await new JobStore(path.join(root, id)).list();
      // Queued runs wait behind the run that holds the project, so that run (often a parked one) is the one shown.
      const last = runs.find((r) => r.state !== "queued" && !r.dismissed) ?? runs.find((r) => !r.dismissed) ?? null;
      projects.push({ id, name: entry.name, path: path.join(root, id), factory: await isFactoryProject(path.join(root, id)), runCount: runs.length, lastRun: last ? { id: last.id, state: last.state, createdAt: last.createdAt, workingName: last.brief?.workingName ?? null } : null });
    }
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

// .factory/logs is shared by a project's runs and each run rewrites it, so only the most recently started run owns it.
async function isLatestRun(store, job) {
  if (!job.startedAt) return false;
  const started = (await store.list()).filter((run) => run.startedAt);
  return started.sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.id === job.id;
}

async function runLogs(store) {
  const names = await readdir(path.join(store.project, ".factory", "logs")).catch(() => []);
  return names.filter((name) => name.endsWith(".log") && !name.includes("/") && !name.includes("\\")).sort();
}

const LOG_TAIL_BYTES = 64 * 1024;
// Regular files only (a symlink could point anywhere), last 64 KB.
async function logTail(file) {
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile()) return null;
  const handle = await open(file, "r");
  try {
    const length = Math.min(info.size, LOG_TAIL_BYTES);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, info.size - length);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

async function ensureRecovery(job, store) {
  if (!job.error || job.recovery?.version === 2 || !["failed", "interrupted", "cancelled"].includes(job.state)) return job;
  const logDir = path.join(store.appDir(job.id), ".factory", "logs");
  let names = [];
  try {
    names = (await readdir(logDir)).filter((name) => name.endsWith(".log"));
  } catch {
    // A restart can happen before the first log is created.
  }
  const messageLogPath = job.error.message?.match(/See (\/.*?\.log)\.?$/)?.[1] ?? null;
  // Only the failing turn's log: earlier turns' output (specs, source) would match blocker words.
  // It is the log the error names, else the newest one.
  const named = messageLogPath && path.dirname(messageLogPath) === logDir && names.includes(path.basename(messageLogPath)) ? path.basename(messageLogPath) : null;
  const dated = await Promise.all(names.map(async (name) => ({ name, at: (await stat(path.join(logDir, name)).catch(() => null))?.mtimeMs ?? 0 })));
  const failing = named ?? dated.sort((a, b) => b.at - a.at)[0]?.name;
  const diagnostics = detectProviderDiagnostics(failing ? await readFile(path.join(logDir, failing), "utf8").catch(() => "") : "");
  job.error.details ||= {};
  job.error.details.logPath ||= messageLogPath;
  job.recovery = buildRecovery(job, store.appDir(job.id), diagnostics, { legacy: true });
  await store.writeState(job);
  await store.appendEvent(job.id, {
    type: "recovery.prepared",
    state: job.state,
    message: diagnostics.length
      ? `Recovery prepared with ${diagnostics.length} concrete blocker${diagnostics.length === 1 ? "" : "s"}`
      : "Recovery prepared from preserved run evidence",
  });
  return job;
}

// The built-in profiles. Claude sends no models, so its runs use the env and built-in stage choices exactly as
// before profiles existed; its shown values are those choices. Codex names a model per stage.
export function builtinProfiles(env = process.env) {
  const codexModel = (fallback) => env.SOLOFACTORY_CODEX_MODEL || fallback;
  // Matched to the Claude tiers on the effort chart: Sol medium ~ Opus medium, Sol low ~ Opus low, Terra low ~ Sonnet medium.
  const codexEffort = (fallback) => env.SOLOFACTORY_CODEX_REASONING_EFFORT || fallback;
  return [
    { name: "Claude", provider: "claude", builtin: true, models: null, shown: {
      guide: { model: env.SOLOFACTORY_CLAUDE_GUIDE_MODEL || "opus", effort: env.SOLOFACTORY_CLAUDE_GUIDE_EFFORT || "medium" },
      plan: { model: env.SOLOFACTORY_CLAUDE_REASONING_MODEL || "opus", effort: env.SOLOFACTORY_CLAUDE_REASONING_EFFORT || "low" },
      code: { model: env.SOLOFACTORY_CLAUDE_MODEL || "sonnet", effort: env.SOLOFACTORY_CLAUDE_EFFORT || "medium" },
      advisor: (env.SOLOFACTORY_CLAUDE_GUIDE_ADVISOR ?? "opus") !== "",
    } },
    { name: "Codex", provider: "codex", builtin: true, models: {
      guide: { model: codexModel("gpt-6.1-sol"), effort: codexEffort("medium") },
      plan: { model: codexModel("gpt-6.1-sol"), effort: codexEffort("low") },
      code: { model: codexModel("gpt-6.1-terra"), effort: codexEffort("low") },
    } },
  ];
}

function inputModels(models) {
  try { return checkModels(models); } catch (error) { throw Object.assign(error, { status: 400 }); }
}

async function readProfiles(file) {
  const saved = await readFile(file, "utf8").then(JSON.parse).catch(() => null);
  try { return validateProfiles(saved?.custom ?? []); } catch { return []; }
}

// Custom profiles from the hub: a name, a provider and a model and effort per stage. Built-in names are refused.
export function validateProfiles(list) {
  if (!Array.isArray(list) || list.length > 50) throw Object.assign(new Error("custom must be a list of at most 50 profiles."), { status: 400 });
  const builtins = new Set(["claude", "codex"]);
  const seen = new Set();
  return list.map((item) => {
    const name = String(item?.name ?? "").trim();
    if (!name || name.length > 40) throw Object.assign(new Error("A profile needs a name of at most 40 characters."), { status: 400 });
    if (builtins.has(name.toLowerCase())) throw Object.assign(new Error(`${name} is a built-in profile and cannot be saved over or deleted.`), { status: 400 });
    if (seen.has(name.toLowerCase())) throw Object.assign(new Error(`Two profiles are named ${name}.`), { status: 400 });
    seen.add(name.toLowerCase());
    if (!["claude", "codex"].includes(item.provider)) throw Object.assign(new Error("A profile's provider must be claude or codex."), { status: 400 });
    let models;
    try { models = checkModels(item.models); } catch (error) { throw Object.assign(error, { status: 400 }); }
    if (!models) throw Object.assign(new Error("A custom profile must name its models."), { status: 400 });
    return { name, provider: item.provider, models };
  });
}

function requireProvider(id, fixtureMode) {
  if (fixtureMode && id === "fixture") return id;
  const provider = discoverProviders().find((item) => item.id === id);
  if (!provider?.authenticated) throw new Error(provider?.detail ?? "Select an authenticated subscription provider.");
  return id;
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp)$/i;
const MAX_UPLOAD_BYTES = 20_000_000;
const INPUT_EXTENSIONS = /\.(md|markdown|txt|json|html?|ya?ml|csv|pdf|png|jpe?g|gif|webp)$/i;

async function readBytes(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    // Keep reading (not storing) past the limit so the client gets its answer instead of a reset connection.
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw Object.assign(new Error("Request body is too large."), { code: "body_too_large" });
  return Buffer.concat(chunks);
}

async function readJson(request, limit = 1_000_000) {
  const data = (await readBytes(request, limit)).toString("utf8");
  try {
    return JSON.parse(data || "{}");
  } catch {
    throw new Error("Request body must be valid JSON.");
  }
}

// Only this page may POST a command: a JSON body forces a CORS preflight, and a foreign Origin is refused.
function fromThisPage(request) {
  const origin = request.headers.origin;
  return /^application\/json/.test(request.headers["content-type"] ?? "") && !(origin && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin));
}

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function serveStatic(response, pathname) {
  const map = { "/": "index.html", "/app.js": "app.js", "/styles.css": "styles.css", "/board": "board.html", "/board.js": "board.js" };
  const file = pathname === "/manual" ? manualFile : map[pathname] && path.join(publicRoot, map[pathname]);
  if (!file) return json(response, 404, { error: "Not found" });
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
  response.writeHead(200, { "content-type": types[path.extname(file)], "cache-control": "no-store" });
  response.end(await readFile(file));
}

// The API has no auth: it runs agents and writes files, so it must never listen beyond this machine.
export function loopbackHost(value) {
  const host = value || "127.0.0.1";
  if (host === "localhost" || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host)) return host;
  throw new Error(`HOST=${host} would expose SoloFactory's unauthenticated API to the network. Use 127.0.0.1 (the default).`);
}

// Compare real paths: started through a symlinked folder (macOS /tmp), argv[1] and import.meta.url differ.
function isEntry(url) {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url)); } catch { return false; }
}

if (isEntry(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  let host;
  try { host = loopbackHost(process.env.HOST); } catch (error) { console.error(error.message); process.exit(1); }
  // Update now: close this server, then run the updated code as a child on the same terminal, so
  // Ctrl+C reaches it as before. This process stays as its parent and exits with it.
  let app;
  const restart = async () => {
    console.log("SoloFactory updated. Restarting...");
    process.removeAllListeners("SIGINT"); process.removeAllListeners("SIGTERM");
    process.on("SIGINT", () => {});
    await app.close();
    const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: process.env });
    process.on("SIGTERM", () => child.kill("SIGTERM"));
    child.on("exit", (code) => process.exit(code ?? 1));
  };
  app = await createSoloFactoryServer({ onUpdated: restart });
  app.server.on("error", async (error) => {
    if (error.code !== "EADDRINUSE") throw error;
    // A running factory answers /api/health with a workers list; anything else is another app.
    const health = await fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
    console.error(Array.isArray(health?.workers)
      ? `SoloFactory is already running at http://${host}:${port} — open that in your browser instead of starting another.`
      : `Port ${port} is in use by another app. Start SoloFactory on a different port:\n  PORT=5000 bash start.sh\nthen open http://${host}:5000`);
    process.exit(1);
  });
  app.server.listen(port, host, () => {
    console.log(`SoloFactory is ready at http://${host}:${port}`);
    const node = nodeVersionStatus();
    if (node.problem) console.warn(`warn  ${node.problem}`);
  });
  const stop = async () => {
    // Backstop: close() still waits, unbounded, on runs that ignore cancellation. Never outlive a signal by more than 10s.
    setTimeout(() => {
      console.error("Shutdown took over 10s; exiting anyway.");
      process.exit(1);
    }, 10_000).unref();
    await app.close();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
