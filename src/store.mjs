import { appendFile, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { workerAlive } from "./watchdog.mjs";
import { proofResults } from "./summary.mjs";

const execFileAsync = promisify(execFile);
const templatesRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "project");
// Discovery anchor appended to the project's CLAUDE.md/AGENTS.md/GEMINI.md; the "ambient folder" marker is what makes it idempotent.
const ANCHOR = `## Ambient folder

This project is an ambient folder: SoloFactory builds it.
**Read \`.aai/instructions.md\` and follow it before acting.** "Ambient folder"
means a folder with an \`.aai/\` behavior layer.
`;

async function answers(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
  }
}

// list() orders runs newest first by createdAt, and "newest" decides which run may relaunch its app
// (newerRunBlocks) and the queue order. Two runs created in the same millisecond tied, and the tie
// fell back to the random id's directory order, so the older run could sort as the newer one. Each
// create in this process takes a strictly later millisecond than the one before.
let lastCreatedAt = 0;
function nextCreatedAt() {
  lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1);
  return lastCreatedAt;
}

// A JobStore is rooted in one project: a git repo the factory builds into.
// The app lives at the repo root; run evidence lives in .solofactory/runs/<id>/ (gitignored).
const OLD_LEAD = "This is one project inside a SoloFactory workspace. The parent folder's\n`.aai/instructions.md` (two levels up) governs the factory as a whole; if it\nexists, load it first, then this file.\n";

export class JobStore {
  constructor(project) {
    this.project = path.resolve(project);
    this.appends = new Map();
  }

  async init() {
    await mkdir(this.jobsRoot(), { recursive: true });
    const isRepo = await stat(path.join(this.project, ".git")).then(() => true, () => false);
    if (!isRepo) await this.git("init", "-q");
    // ponytail: append-only ignore rules; a hand-edited .gitignore keeps its own lines
    const ignoreFile = path.join(this.project, ".gitignore");
    const current = await readFile(ignoreFile, "utf8").catch(() => "");
    const missing = [".solofactory/", ".factory/logs/", ".aai/memory/", "data/"].filter((rule) => !current.split("\n").includes(rule));
    if (missing.length) await writeFile(ignoreFile, `${current}${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
    await this.scaffoldContext();
  }

  // Project-owned context: written once from templates/project/, never overwritten, so the
  // owner and agents can edit it. Memory is gitignored; the anchors let Claude/Codex find .aai/.
  async scaffoldContext() {
    await mkdir(path.join(this.project, ".aai", "memory", "interviews"), { recursive: true });
    const name = path.basename(this.project);
    for (const file of ["identity.md", "context.md", "instructions.md", "review.md"]) {
      const target = path.join(this.project, ".aai", file);
      if (await stat(target).catch(() => null)) continue;
      const body = await readFile(path.join(templatesRoot, file), "utf8");
      await writeFile(target, body.replaceAll("{{NAME}}", name));
    }
    for (const file of ["CLAUDE.md", "AGENTS.md", "GEMINI.md"]) {
      const target = path.join(this.project, file);
      const current = await readFile(target, "utf8").catch(() => "");
      if (current.includes("ambient folder")) continue;
      await writeFile(target, `${current}${current && !current.endsWith("\n") ? "\n" : ""}${current ? "\n" : ""}${ANCHOR}`);
    }
    // Appended by heading rather than templated, so projects scaffolded before 0.9.5 get it too.
    const instructions = path.join(this.project, ".aai", "instructions.md");
    let rules = await readFile(instructions, "utf8");
    // Projects scaffolded before this fix sent workers to the parent folder's instructions, which they cannot
    // read (member run, 2026-11-03). Only the untouched template paragraph is replaced; an owner's edit stays.
    if (rules.includes(OLD_LEAD)) {
      rules = rules.replace(OLD_LEAD, (await readFile(path.join(templatesRoot, "instructions.md"), "utf8")).split("\n\n")[1] + "\n");
      await writeFile(instructions, rules);
    }
    for (const [heading, file] of [["## The app is live", "live-app.md"], ["## Capabilities", "capabilities.md"]]) {
      if (rules.includes(heading)) continue;
      rules = `${rules}${rules.endsWith("\n") ? "" : "\n"}${await readFile(path.join(templatesRoot, file), "utf8")}`;
      await writeFile(instructions, rules);
    }
  }

  jobsRoot() {
    return path.join(this.project, ".solofactory", "runs");
  }

  jobDir(id) {
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error("Invalid job id.");
    return path.join(this.jobsRoot(), id);
  }

  appDir() {
    return this.project;
  }

  async git(...args) {
    // Identity is pinned so commits work on machines without a global git config.
    const { stdout } = await execFileAsync("git", ["-c", "user.name=SoloFactory", "-c", "user.email=factory@solofactory.local", ...args], { cwd: this.project });
    return stdout.trim();
  }

  // Commits everything the factory produced so far; returns false when the tree is clean.
  async commit(message) {
    await this.git("add", "-A");
    if (!(await this.git("status", "--porcelain"))) return false;
    await this.git("commit", "-q", "-m", message);
    return true;
  }

  // Discards every commit and file after `hash`. Only ever pointed at a factory-made commit.
  async reset(hash) {
    await this.git("reset", "-q", "--hard", hash);
    await this.git("clean", "-qfd");
  }

  // New runs are planned feature runs (planVersion 2). "single" stays only for callers that recreate history.
  async create({ brief, transcript, provider, models = null, sdlc = "slices", notices = [], featureReview = "all" }) {
    const id = `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
    const now = new Date(nextCreatedAt()).toISOString();
    const job = {
      id,
      state: "queued",
      stage: "Queued",
      provider,
      ...(models && { models }),
      sdlc,
      featureReview,
      brief,
      notices,
      transcript,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      attempt: 0,
      deployment: null,
      error: null,
      failedState: null,
      recovery: null,
      agentSessions: {},
      activeCommand: null,
      stageHistory: [],
    };
    if (sdlc === "slices") {
      job.planVersion = 2;
      job.sliceIndex = 0;
      job.sliceDone = [];
      job.sliceStats = {};
      job.slicePlanIds = [];
    }
    await mkdir(this.jobDir(id), { recursive: true });
    await this.writeState(job);
    await this.appendEvent(id, { type: "job.created", state: "queued", message: "Run queued" });
    return job;
  }

  async read(id) {
    return JSON.parse(await readFile(path.join(this.jobDir(id), "state.json"), "utf8"));
  }

  async writeState(job) {
    const file = path.join(this.jobDir(job.id), "state.json");
    const temp = `${file}.${randomUUID()}.tmp`;
    await mkdir(path.dirname(file), { recursive: true });
    job.updatedAt = new Date().toISOString();
    await writeFile(temp, `${JSON.stringify(job, null, 2)}\n`);
    await rename(temp, file);
    return job;
  }

  // One append at a time per job: the controller and the supervision timer both log, and concurrent
  // appends land out of order (and a large one could interleave with another).
  appendEvent(id, event) {
    const enriched = { at: new Date().toISOString(), ...event };
    const file = path.join(this.jobDir(id), "events.jsonl");
    const write = (this.appends.get(file) ?? Promise.resolve()).then(() => appendFile(file, `${JSON.stringify(enriched)}\n`));
    const tail = write.catch(() => {});
    this.appends.set(file, tail);
    tail.then(() => { if (this.appends.get(file) === tail) this.appends.delete(file); });
    return write.then(() => enriched);
  }

  // Stretches of the run that were not running: after a pause/stop event until the next event, or any silence over
  // an hour (server down). The time-left estimate subtracts these so only running time counts.
  // ponytail: re-read when the file grows; incremental parsing if events.jsonl gets huge.
  async idleGaps(id) {
    const file = path.join(this.jobDir(id), "events.jsonl");
    try {
      const { size } = await stat(file);
      this.gapCache ??= new Map();
      const cached = this.gapCache.get(id);
      if (cached?.size === size) return cached.gaps;
      const gaps = idleGapsOf(await readFile(file, "utf8"));
      this.gapCache.set(id, { size, gaps });
      return gaps;
    } catch { return []; }
  }

  // The last result of each gate over the whole event file (not the 160-event tail), for the return summary.
  async proofResults(id) {
    const file = path.join(this.jobDir(id), "events.jsonl");
    try {
      const { size } = await stat(file);
      this.proofCache ??= new Map();
      const cached = this.proofCache.get(id);
      if (cached?.size === size) return cached.proofs;
      const events = (await readFile(file, "utf8")).split("\n").flatMap((line) => {
        try { return line ? [JSON.parse(line)] : []; } catch { return []; }
      });
      const proofs = proofResults(events);
      this.proofCache.set(id, { size, proofs });
      return proofs;
    } catch { return []; }
  }

  async events(id, limit = 160) {
    try {
      const lines = (await readFile(path.join(this.jobDir(id), "events.jsonl"), "utf8"))
        .split("\n")
        .filter(Boolean);
      return lines.slice(-limit).flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async list() {
    let entries = [];
    try {
      entries = await readdir(this.jobsRoot(), { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    const jobs = await Promise.all(
      entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
        try {
          return await this.read(entry.name);
        } catch {
          return null;
        }
      }),
    );
    return jobs.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async recoverInterrupted() {
    const jobs = await this.list();
    // Queued jobs never started, so a restart leaves them queued for the scheduler to pick up.
    const settled = new Set(["completed", "failed", "cancelled", "interrupted", "paused", "queued"]);
    for (const job of jobs) {
      if (!settled.has(job.state)) {
        job.failedState = job.state;
        job.state = "interrupted";
        job.stage = "Interrupted by restart";
        const worker = job.worker;
        // Restart reconciliation: a recorded worker that still exists may still write, so park on it
        // instead of offering Resume. Downtime is never read as inactivity.
        job.error = worker && workerAlive(worker.pid)
          ? { code: "worker_unconfirmed", message: `The factory restarted while ${worker.label} (pid ${worker.pid}) was running, and that process still exists. Stop it before continuing; its files are preserved.`, details: { pid: worker.pid, label: worker.label, kind: worker.kind } }
          : { code: "process_restarted", message: "The factory stopped during this run. Its files are preserved and can be resumed." };
        delete job.worker;
        await this.writeState(job);
        await this.appendEvent(job.id, { type: "job.interrupted", state: job.state, message: job.error.message });
      }
      // A built app dies with the server that launched it, so a "live" link left behind is stale.
      // Any HTTP answer means the app survived (orphaned) and its link is still good.
      if (job.deployment?.status === "live" && !(await answers(job.deployment.url))) {
        job.deployment.status = "stopped";
        job.deployment.stoppedAt = new Date().toISOString();
        job.deployment.stoppedBy = "server"; // it died with the server, so startup starts it again
        await this.writeState(job);
        await this.appendEvent(job.id, { type: "deployment.stopped", state: job.state, message: "App was not running after the restart." });
      }
    }
  }

  async artifact(id, name) {
    const map = {
      prd: ".factory/PRD.md",
      plan: ".factory/PLAN.md",
      acceptance: ".factory/ACCEPTANCE.md",
      requirements: ".factory/requirements.json",
      slices: ".factory/slices.json",
      manifest: "factory.json",
    };
    const relative = map[name];
    if (!relative) throw new Error("Unknown artifact.");
    this.jobDir(id); // validates the id even though artifacts are project-level now
    const file = path.join(this.appDir(), relative);
    await stat(file);
    return { file, content: await readFile(file, "utf8") };
  }
}

const STOPPED_EVENTS = new Set(["job.paused", "job.failed", "job.cancelled", "job.interrupted"]);
const LONG_SILENCE_MS = 60 * 60_000;
export function idleGapsOf(text) {
  const gaps = [];
  let previous = null;
  for (const line of text.split("\n")) {
    let event; try { event = JSON.parse(line); } catch { continue; }
    const at = Date.parse(event.at);
    if (!Number.isFinite(at)) continue;
    if (previous && at > previous.at && (STOPPED_EVENTS.has(previous.type) || at - previous.at > LONG_SILENCE_MS)) gaps.push([previous.at, at]);
    previous = { at, type: event.type };
  }
  return gaps;
}
