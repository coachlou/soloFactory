import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import http from "node:http";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BackupError, backupState, connectBackup, disconnectBackup, ghGitHub, pushBackup, setBackupEnabled } from "./github-backup.mjs";
import {
  INTERVIEW_RESPONSE_SCHEMA,
  briefMarkdown,
  runGuideTurn,
  makeOpeningTurn,
  validateInterviewResult,
  validateMessages,
} from "./interview.mjs";
import { checkModels, createProvider, discoverProviders } from "./providers.mjs";
import { createFixtureProvider } from "./fixture-provider.mjs";
import { createUpdateChecker } from "./update-check.mjs";
import { createUpdateRunner } from "./update-run.mjs";
import { nodeVersionStatus } from "./node-version.mjs";
import { checkAction, factoryBoard, locateFactory, projectDir, run as runFactory } from "./factory-cli.mjs";
import { issuesConfig, renderReport, scrub, validateFeedback } from "./feedback.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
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
  let active; // { id, dir } — the project the owner is viewing
  // The interview in progress, per project: until Start it lived only in the tab, so a reload,
  // the board or a project switch lost a ready brief (member report, 2026-11).
  const draftFile = (dir) => path.join(dir, ".factory", "draft-brief.json");
  const reader = (dir) => runsOf(dir); // read-only 0.14.0 run briefs, for Re-add (spec §4c)
  async function openProject(id) {
    active = { id, dir: path.join(root, id) };
    await mkdir(home, { recursive: true });
    await writeFile(activeFile, `${id}\n`);
  }
  {
    const projects = await discoverProjects(root);
    const remembered = (await readFile(activeFile, "utf8").catch(() => "")).trim();
    await openProject(projects.find((p) => p.id === remembered)?.id ?? projects[0]?.id ?? "projects/default");
  }
  const skill = await readFile(path.join(projectRoot, "skills", "factory-guide.md"), "utf8");
  const fixtureMode = options.fixtureMode ?? process.env.SOLOFACTORY_DEMO === "1";
  const providerFactory = options.providerFactory ?? ((id, models) => (id === "fixture" && fixtureMode ? createFixtureProvider() : createProvider(id, models)));

  const listProjects = () => discoverProjects(root);

  // Projects SoloFactory 0.14.0 built (spec §4c): not yet moved (no .factory/config), or moved with runs that never
  // finished. Those are listed for Re-add through intake; nothing is converted on its own, and nothing runs them here.
  async function olderProjects() {
    const older = [];
    for (const project of await discoverProjects(root)) {
      const dir = path.join(root, project.id);
      if (!(await stat(path.join(dir, ".solofactory")).catch(() => null))) continue;
      const migrated = await isFactoryProject(dir);
      const readded = await readReadded(dir);
      const unfinished = (await reader(dir))
        .filter((job) => UNFINISHED.has(job.state) && !job.dismissed && job.brief && !readded.includes(job.id))
        .map((job) => ({ jobId: job.id, title: job.brief.workingName ?? job.brief.promise ?? job.id, state: job.state }));
      if (migrated && !unfinished.length) continue;
      older.push({ path: dir, name: project.name, migrated, unfinished });
    }
    return older;
  }

  // Switching only changes what the owner is viewing; runs in other projects keep going.
  async function selectProject(response, id) {
    if (!(await discoverProjects(root)).some((p) => p.id === id)) return json(response, 404, { error: `Unknown project: ${id}.` });
    if (id !== active.id) await openProject(id);
    return json(response, 200, { active: active.id, projects: await listProjects() });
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
    // Spec §4 row /api/update/run: busy while any project has a live AFK run (`status --all`, a worktree with afk: true).
    busy: async () => {
      const board = await factoryBoard({ root, env: options.factoryEnv ?? process.env });
      const afk = (board.projects ?? []).some((p) => p.afk || (p.worktrees ?? []).some((w) => w.afk));
      return afk ? "An AFK run is going. Stop it on the board, then update." : null;
    },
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
        // workers stays (always empty) so a second start can tell a running SoloFactory from another app (isEntry).
        return json(response, 200, { ok: true, project: active.id, workers: [] });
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
      if (updater.running && request.method === "POST" && url.pathname.startsWith("/api/factory/")) {
        return json(response, 409, { error: "SoloFactory is updating. Try again after it restarts." });
      }
      // The BigFactory board (spec §4), read-only: `factory status --all` over the projects. One call in flight,
      // shared by every poller.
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
        let brief;
        if (body.jobId !== undefined) {
          if (typeof body.jobId !== "string" || !/^[a-z0-9-]+$/.test(body.jobId)) return json(response, 400, { error: "jobId must be a run id." });
          brief = (await reader(dir)).find((job) => job.id === body.jobId)?.brief;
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
        if (await isFactoryProject(dir)) return json(response, 409, { error: "This project is already on BigFactory." });
        if (body.yes !== true) return json(response, 200, { ok: false, code: "needs-yes", error: { code: "needs-yes", message: `Move ${path.basename(dir)} to BigFactory? factory init --level vibe adds, without committing:`, files: MIGRATE_FILES } });
        const env = options.factoryEnv ?? process.env;
        const result = await runFactory(dir, ["init", dir, "--target", "web", "--level", "vibe", "--name", path.basename(dir)], { bin: await locateFactory({ root, env }), env });
        if (result.ok) await ignoreLines(dir, [".solofactory/", ...UI_IGNORES]);
        return json(response, 200, result);
      }
      if (request.method === "GET" && url.pathname === "/api/projects") {
        return json(response, 200, { projects: await listProjects(), active: active.id });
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
        // No CLI, no project: there is no 0.14.0 layout to fall back to. Checked before anything is written.
        if (!bin) return json(response, 503, { error: NO_CLI, code: "no-cli" });
        // git init first: factory init installs into an enclosing repo, and root can sit inside one (the source checkout).
        await mkdir(dir, { recursive: true });
        const git = (...args) => execFileAsync("git", ["-c", "user.name=SoloFactory", "-c", "user.email=factory@solofactory.local", ...args], { cwd: dir });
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
        });
      }
      // GitHub backup of the open project (docs/github-backup-spec.md). GET reads only backup.json, so the hub can poll it.
      if (url.pathname.startsWith("/api/projects/backup")) {
        const github = options.github ?? ghGitHub();
        const dir = active.dir;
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
          const previous = draft.revises ? (await reader(dir)).find((job) => job.id === draft.revises)?.brief ?? null : null;
          review = { brief: draft.guide.brief, previous };
        }
        const runContext = { project: active.id, state: "no-runs" }; // runs live in BigFactory now; the board shows them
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
        // ponytail: no run diagnostics since the 0.14.0 engine went; the report carries what the owner typed.
        return json(response, 200, renderReport(feedback.mode, feedback.fields, null));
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
    updateSettled: () => updater.settled(), // settles once the latest Update now run has recorded its outcome
    async close() {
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
const execFileAsync = promisify(execFile);
const NO_CLI = "The factory CLI was not found, so no project was made. Install BigFactory (it needs Python 3.9 or newer; see docs/INSTALL.md) or set SOLOFACTORY_FACTORY_BIN, then try again.";
// A 0.14.0 project's runs, read only: .solofactory/runs/<id>/state.json, newest first. A bad file is skipped.
export async function runsOf(dir) {
  const base = path.join(dir, ".solofactory", "runs");
  const names = (await readdir(base, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && /^[a-z0-9-]+$/.test(e.name));
  const jobs = await Promise.all(names.map((e) => readFile(path.join(base, e.name, "state.json"), "utf8").then(JSON.parse).catch(() => null)));
  return jobs.filter((job) => job && typeof job === "object" && typeof job.id === "string")
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
}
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
      // Anything under projects/ counts;
      // directly under root only git repos do, so .aai/, .ailib/, node_modules/ never appear.
      if (!parent && !(await stat(path.join(root, id, ".git")).catch(() => null))) continue;
      projects.push({ id, name: entry.name, path: path.join(root, id), factory: await isFactoryProject(path.join(root, id)) });
    }
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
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
