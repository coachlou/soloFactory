import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { JobStore } from "../src/store.mjs";
import { buildRecoveryPacket, FactoryError, previousRelease, SoloFactory, validateMetrics } from "../src/factory.mjs";
import { createFixtureProvider } from "../src/fixture-provider.mjs";
import { ALL_BLOCKERS, CONTROLLER_FACTS, PLAN_CHECKLIST, buildPrompt, continuationPrompt, featurePlanPrompt, featureReviewPrompt, planAuditPrompt, planCorrectionPrompt, repairPrompt, reviewPrompt, sliceBuildPrompt, sliceContinuationPrompt, specificationPrompt } from "../src/prompts.mjs";

const brief = {
  workingName: "Pocket Pulse",
  acceptanceScenarios: ["A user records a score."],
};
const transcript = [
  { role: "assistant", content: "What should we build?" },
  { role: "user", content: "A daily tracker with clear acceptance behavior." },
];
// A v1 slice run from before planned features (planVersion 2); these must still run and resume.
async function legacySliceJob(store) {
  const job = await store.create({ brief, transcript, provider: "fixture", sdlc: "slices" });
  delete job.planVersion;
  await store.writeState(job);
  return job;
}

test("metrics validation accepts route lists and aggregate route maps", () => {
  const base = { uptimeSeconds: 1, requests: { total: 2, errors: 0 }, latencyMs: { average: 3 } };
  assert.equal(validateMetrics({ ...base, routes: [] }).routes.length, 0);
  assert.deepEqual(validateMetrics({ ...base, routes: { "/health": 1 } }).routes, { "/health": 1 });
  assert.throws(() => validateMetrics({ ...base, routes: "private-path" }), /invalid schema.*routes/);
  assert.throws(() => validateMetrics({ uptime: 1, requests: { count: 2 } }), /uptimeSeconds, requests.total, requests.errors, latencyMs.average, routes/);
});

test("build prompts spell out the metrics field names the deployer validates", () => {
  for (const prompt of [buildPrompt(), specificationPrompt(), sliceBuildPrompt({ id: "S1", title: "Skeleton", dependsOn: [], acceptance: ["/health answers"] }, {})]) {
    for (const field of ["uptimeSeconds", "requests.total", "requests.errors", "latencyMs.average", "routes"]) assert.match(prompt, new RegExp(field.replace(".", "\\.")));
  }
  // Every prompt that creates factory.json offers the optional lint gate, or no app would ever declare one.
  for (const prompt of [buildPrompt(), sliceBuildPrompt({ id: "S1", title: "Skeleton", dependsOn: [], acceptance: ["/health answers"] }, {})]) assert.match(prompt, /commands\.lint/);
});

test("every worker prompt keeps owner data in data/ and tests out of it", () => {
  const slice = { id: "S1", title: "Skeleton", dependsOn: [], acceptance: ["/health answers"] };
  for (const prompt of [buildPrompt(), sliceBuildPrompt(slice, {}), sliceContinuationPrompt(slice, {}), continuationPrompt("build"), repairPrompt(".factory/logs/x.log"), reviewPrompt()]) {
    assert.match(prompt, /data\//);
  }
});

test("a repair prompt reads an oversized slice from its file instead of inlining it", () => {
  const big = { id: "S1", title: "Big", dependsOn: [], acceptance: ["x".repeat(70_000)] };
  const prompt = repairPrompt(".factory/logs/x.log", big);
  assert.ok(prompt.length < 10_000);
  assert.match(prompt, /read \.factory\/logs\/feature\.json/);
  assert.match(repairPrompt(".factory/logs/x.log", { ...big, acceptance: ["small"] }), /small/);
});

test("the final review is scoped to integration and deploy readiness only after feature reviews", () => {
  const scoped = reviewPrompt({ featureReviewed: true });
  assert.match(scoped, /cross-feature/);
  assert.match(scoped, /health endpoint/);
  assert.doesNotMatch(reviewPrompt(), /cross-feature/);
  // Scoping never drops the per-check verdict contract the controller validates.
  for (const prompt of [scoped, reviewPrompt()]) {
    assert.match(prompt, /exactly one \{id,status,evidence\} per check/);
    // The reviewer must not spend its cap on whole-suite runs the controller repeats anyway.
    assert.match(prompt, /never run whole suites/);
  }
  // A repair-plan review runs before the controller's rerun, so the prompt must not claim one already happened.
  assert.doesNotMatch(scoped, /reran every feature/);
});

test("every worker prompt forbids installing system software", () => {
  const slice = { id: "S1", title: "One", goal: "g", acceptance: [] };
  const prompts = [buildPrompt(), repairPrompt(".factory/last-failure-1.txt"), reviewPrompt(), reviewPrompt({ featureReviewed: true }),
    continuationPrompt("build"), sliceBuildPrompt(slice, { slices: [slice] }), sliceContinuationPrompt(slice, { slices: [slice] })];
  // 2026-10-15: an agent brew-installed Docker and colima to satisfy a container test.
  for (const prompt of prompts) assert.match(prompt, /Never install system software/);
});

test("full lifecycle reaches completed only after real health and metrics checks", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-test-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  t.after(() => factory.shutdown());

  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.match(result.deployment.url, /^http:\/\/127\.0\.0\.1:/);

  const health = await fetch(`${result.deployment.url}/health`);
  assert.equal(health.ok, true);
  await fetch(result.deployment.url);
  const telemetry = await factory.telemetry(job.id);
  assert.ok(telemetry.app.requests.total >= 2);
  assert.equal(typeof telemetry.app.latencyMs.average, "number");
  assert.ok(telemetry.events.filter((event) => event.type === "gate.passed").length >= 5);
});

test("deployment-only recovery does not replay agent work", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-deploy-resume-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  const fixture = createFixtureProvider();
  let agentTurns = 0;
  let failDeployment = true;
  const provider = { id: "fixture", run(options) { agentTurns += 1; return fixture.run(options); } };
  const factory = new SoloFactory({
    store,
    provider,
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => {
      if (failDeployment) {
        // An environment stop, not a code defect: a repairable deploy code would spend the repair budget and then
        // need a repair plan (repairsExhausted), so the deploy-only Resume path is exercised with one that is not.
        throw new FactoryError("port_unavailable", "No free loopback port.");
      }
      return { mode: "fixture", status: "live", url: "http://127.0.0.1:9976" };
    },
  });
  const failed = await factory.start(job.id);
  assert.equal(failed.failedState, "deploying");
  const turnsBeforeResume = agentTurns;
  failDeployment = false;
  const resumed = await factory.resume(job.id);
  assert.equal(resumed.state, "completed");
  assert.equal(resumed.failedState, null);
  assert.equal(agentTurns, turnsBeforeResume);
});

test("a metrics contract failure at deploy self-heals through one repair turn", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-deploy-heal-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  const fixture = createFixtureProvider();
  const labels = [];
  const provider = { id: "fixture", run(options) { labels.push(options.context.stage); return fixture.run(options); } };
  let deploys = 0;
  const factory = new SoloFactory({
    store,
    provider,
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => {
      deploys += 1;
      if (deploys === 1) throw new FactoryError("invalid_metrics", "The app metrics endpoint returned an invalid schema.", { missing: ["uptimeSeconds"], received: ["uptime"] });
      return { mode: "fixture", status: "live", url: "http://127.0.0.1:9970" };
    },
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(result.attempt, 1);
  assert.equal(deploys, 2);
  assert.deepEqual(labels.filter((label) => label.startsWith("repair")), ["repair-1"]);
  const failure = await readFile(path.join(root, ".factory", "last-failure-1.txt"), "utf8");
  assert.match(failure, /Received top-level keys: uptime/);
});

test("a crash on launch gets one repair turn with the deployment log", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-deploy-crash-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  let deploys = 0;
  const factory = new SoloFactory({
    store,
    provider: createFixtureProvider(),
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async ({ appDir }) => {
      deploys += 1;
      if (deploys === 1) {
        await writeFile(path.join(appDir, ".factory", "logs", "deployment.log"), "Error: SESSION_SECRET must be set in production.\n");
        throw new FactoryError("deployment_exited", "App exited with code 1.");
      }
      return { mode: "fixture", status: "live", url: "http://127.0.0.1:9971" };
    },
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(deploys, 2);
  const failure = await readFile(path.join(root, ".factory", "last-failure-1.txt"), "utf8");
  assert.match(failure, /SESSION_SECRET must be set in production/);
});

test("a failing home page gets one deploy repair turn", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-page-repair-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  let deploys = 0;
  const factory = new SoloFactory({
    store,
    provider: createFixtureProvider(),
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => {
      deploys += 1;
      if (deploys === 1) throw new FactoryError("page_check_failed", "GET / answered HTTP 500.", { status: 500, body: "TypeError: x is undefined" });
      return { mode: "fixture", status: "live", url: "http://127.0.0.1:9972" };
    },
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(deploys, 2);
  const failure = await readFile(path.join(root, ".factory", "last-failure-1.txt"), "utf8");
  assert.match(failure, /GET \/ failed the controller's page check/);
  assert.match(failure, /TypeError: x is undefined/);
});

test("a failed gate triggers bounded repair and a complete gate rerun", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-repair-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  let calls = 0;
  const commandRunner = async ({ executable }) => {
    calls += 1;
    if (calls === 2) return { code: 1, output: "intentional test failure" };
    return { code: 0, output: `${executable} passed` };
  };
  const factory = new SoloFactory({
    store,
    provider: createFixtureProvider(),
    commandRunner,
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9999" }),
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(result.attempt, 1);
  const events = await store.events(job.id, 500);
  assert.equal(events.filter((event) => event.type === "gate.failed").length, 1);
  assert.ok(events.filter((event) => event.type === "gate.passed").length >= 6);
});

test("a declared lint command is a gate that fails into repair; a disallowed one is an invalid manifest", async () => {
  const run = async (lint, failLint) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-lint-"));
    const store = new JobStore(root);
    await store.init();
    const job = await store.create({ brief, transcript, provider: "fixture" });
    const fixture = createFixtureProvider();
    // The fixture app declares no lint; add one to its manifest after each agent turn that wrote it.
    const provider = { id: "fixture", async run(options) {
      const result = await fixture.run(options);
      const file = path.join(root, "factory.json");
      const manifest = JSON.parse(await readFile(file, "utf8").catch(() => "null"));
      if (manifest) await writeFile(file, JSON.stringify({ ...manifest, commands: { ...manifest.commands, lint } }));
      return result;
    } };
    const gates = [];
    const commandRunner = async ({ gate }) => {
      gates.push(gate);
      return gate === "lint" && failLint-- > 0 ? { code: 1, output: "no-unused-vars" } : { code: 0, output: "passed" };
    };
    const factory = new SoloFactory({ store, provider, commandRunner, deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9972" }) });
    return { result: await factory.start(job.id), gates, events: await store.events(job.id, 500) };
  };
  const { result, gates, events } = await run(["npx", "eslint", "."], 1);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(result.attempt, 1);
  assert.equal(gates.indexOf("lint") < gates.indexOf("test"), true, "lint runs before the suite");
  assert.equal(events.find((event) => event.type === "gate.failed")?.gate, "lint");
  const bad = await run(["bash", "-c", "eslint"], 0);
  assert.equal(bad.result.error?.code, "invalid_manifest");
  assert.match(bad.result.error?.message, /^lint:/);
});

test("startup recovery makes in-flight state explicitly interrupted", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-recover-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  job.state = "building";
  await store.writeState(job);
  const waiting = await store.create({ brief, transcript, provider: "fixture" });
  await store.recoverInterrupted();
  const recovered = await store.read(job.id);
  assert.equal(recovered.state, "interrupted");
  assert.equal(recovered.error.code, "process_restarted");
  assert.equal((await store.read(waiting.id)).state, "queued", "a queued job never started, so a restart leaves it queued");
});

test("startup recovery marks a live app stopped only when nothing answers at its URL", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-stale-"));
  const store = new JobStore(root);
  await store.init();
  const server = http.createServer((_, res) => res.end("up"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const alive = await store.create({ brief, transcript, provider: "fixture" });
  alive.state = "completed";
  alive.deployment = { status: "live", url: `http://127.0.0.1:${port}` };
  await store.writeState(alive);
  const dead = await store.create({ brief, transcript, provider: "fixture" });
  dead.state = "completed";
  dead.deployment = { status: "live", url: "http://127.0.0.1:1" };
  await store.writeState(dead);
  await store.recoverInterrupted();
  server.close();
  assert.equal((await store.read(alive.id)).deployment.status, "live");
  const stopped = await store.read(dead.id);
  assert.equal(stopped.deployment.status, "stopped");
  assert.ok(stopped.deployment.stoppedAt);
});

test("artifact access is an explicit allowlist", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-artifact-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  await assert.rejects(() => store.artifact(job.id, "../../state"), /Unknown artifact/);
});

test("a failed build preserves its workspace and resumes the same run", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-resume-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture", sdlc: "single" });
  const fixture = createFixtureProvider();
  const failingProvider = {
    id: "fixture",
    async run(options) {
      if (options.context.stage === "build") {
        await writeFile(path.join(options.cwd, "partial-work.txt"), "preserve me\n");
        const error = new Error("Package registry could not be reached.");
        error.code = "network_unavailable";
        error.details = {
          diagnostics: [{ code: "network_unavailable", title: "Package network failed", action: "Restore network access, then resume." }],
          autoResumes: 0,
          logPath: path.join(options.cwd, ".factory", "logs", "build.log"),
        };
        throw error;
      }
      return fixture.run(options);
    },
  };
  const firstFactory = new SoloFactory({ store, provider: failingProvider });
  const failed = await firstFactory.start(job.id);
  assert.equal(failed.state, "failed");
  assert.equal(failed.failedState, "building");
  assert.equal(failed.recovery.canResume, true);
  assert.match(failed.recovery.automaticRetry, /blocker was detected/);
  assert.match(buildRecoveryPacket(failed), /Do not start over/);

  const resumedFactory = new SoloFactory({
    store,
    provider: fixture,
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9998" }),
  });
  const resumed = await resumedFactory.resume(job.id);
  assert.equal(resumed.id, job.id);
  assert.equal(resumed.state, "completed", resumed.error?.message);
  assert.equal(await readFile(path.join(store.appDir(job.id), "partial-work.txt"), "utf8"), "preserve me\n");
  const events = await store.events(job.id, 500);
  assert.equal(events.filter((event) => event.type === "job.resumed").length, 1);
});

test("slice strategy runs every vertical slice with per-slice gates and records evidence", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-slices-"));
  const store = new JobStore(root);
  await store.init();
  const job = await legacySliceJob(store);
  const calls = [];
  const commandRunner = async ({ executable, args }) => {
    calls.push([executable, ...args].join(" "));
    return { code: 0, output: "passed" };
  };
  const factory = new SoloFactory({
    store,
    provider: createFixtureProvider(),
    commandRunner,
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9971" }),
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(result.attempt, 0);
  assert.deepEqual(result.slicePlanIds, ["SLICE-SKELETON", "SLICE-UI"]);
  assert.deepEqual(result.sliceDone, ["SLICE-SKELETON", "SLICE-UI"]);
  assert.equal(result.sliceIndex, 2);
  const events = await store.events(job.id, 500);
  assert.equal(events.filter((event) => event.type === "slice.started").length, 2);
  assert.equal(events.filter((event) => event.type === "slice.completed").length, 2);
  assert.equal(events.filter((event) => event.type === "agent.started" && event.message.includes("build-slice-")).length, 2);
  const installs = calls.filter((line) => line.includes("npm install"));
  assert.equal(installs.length, 1, "install runs once on the walking skeleton, not per slice");
  const telemetry = await factory.telemetry(job.id);
  assert.equal(telemetry.summary.strategy, "slices");
  assert.equal(telemetry.summary.slicesPlanned, 2);
  assert.equal(telemetry.summary.slicesCompleted, 2);
  assert.ok(telemetry.sliceStats["SLICE-SKELETON"].verifyRuns >= 1);
  const ui = await readFile(path.join(store.appDir(job.id), "index.html"), "utf8");
  assert.match(ui, /Record your daily score/);
});

test("a failing gate inside a slice is repaired within that slice and the run completes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-slice-repair-"));
  const store = new JobStore(root);
  await store.init();
  const job = await legacySliceJob(store);
  let call = 0;
  const commandRunner = async () => {
    call += 1;
    if (call === 4) return { code: 1, output: "intentional slice gate failure" };
    return { code: 0, output: "passed" };
  };
  const factory = new SoloFactory({
    store,
    provider: createFixtureProvider(),
    commandRunner,
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9972" }),
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(result.attempt, 1);
  assert.deepEqual(result.sliceDone, ["SLICE-SKELETON", "SLICE-UI"]);
  assert.equal(result.sliceStats["SLICE-UI"].repairs, 1);
  assert.equal(result.sliceStats["SLICE-UI"].verifyRuns, 2);
  const events = await store.events(job.id, 500);
  assert.equal(events.filter((event) => event.type === "gate.failed").length, 1);
  assert.equal(events.filter((event) => event.type === "slice.completed").length, 2);
});

test("a slice-mode run failing inside a slice build preserves its workspace and resumes the same run", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-slice-resume-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture", sdlc: "slices" });
  const fixture = createFixtureProvider();
  const failingProvider = {
    id: "fixture",
    async run(options) {
      if (options.context.stage.startsWith("build-slice-")) {
        await writeFile(path.join(options.cwd, "partial-slice.txt"), "preserve me\n");
        const error = new Error("Package registry could not be reached.");
        error.code = "network_unavailable";
        error.details = {
          diagnostics: [{ code: "network_unavailable", title: "Package network failed", action: "Restore network access, then resume." }],
          autoResumes: 0,
          logPath: path.join(options.cwd, ".factory", "logs", "build-slice.log"),
        };
        throw error;
      }
      return fixture.run(options);
    },
  };
  const firstFactory = new SoloFactory({ store, provider: failingProvider });
  const failed = await firstFactory.start(job.id);
  assert.equal(failed.state, "failed");
  assert.equal(failed.failedState, "building");
  assert.equal(failed.recovery.canResume, true);
  const parked = await store.read(job.id);
  assert.equal(parked.sliceIndex, 0);

  const resumedFactory = new SoloFactory({
    store,
    provider: fixture,
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9973" }),
  });
  const resumed = await resumedFactory.resume(job.id);
  assert.equal(resumed.id, job.id);
  assert.equal(resumed.state, "completed", resumed.error?.message);
  assert.deepEqual(resumed.sliceDone, ["SLICE-SKELETON", "SLICE-UI"]);
  assert.equal(resumed.sliceIndex, 2);
  assert.equal(await readFile(path.join(store.appDir(job.id), "partial-slice.txt"), "utf8"), "preserve me\n");
  const events = await store.events(job.id, 500);
  assert.equal(events.filter((event) => event.type === "job.resumed").length, 1);
});

test("a slice run gets a second-opinion plan review before any build turn", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-planreview-"));
  const store = new JobStore(root);
  await store.init();
  const job = await legacySliceJob(store);
  const factory = new SoloFactory({
    store,
    provider: createFixtureProvider(),
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9974" }),
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(result.planReviewed, true);
  const events = await store.events(job.id, 500);
  const started = events.filter((event) => event.type === "agent.started").map((event) => event.message);
  assert.equal(started.filter((message) => message.includes("plan-review")).length, 1);
  const reviewIndex = started.findIndex((message) => message.includes("plan-review"));
  const firstBuild = started.findIndex((message) => message.includes("build-slice-"));
  assert.ok(reviewIndex >= 0 && firstBuild > reviewIndex, "plan review must run before the first build turn");
});

test("a plan review that leaves the plan invalid parks the run and resume recovers", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-planreview-fail-"));
  const store = new JobStore(root);
  await store.init();
  const job = await legacySliceJob(store);
  const fixture = createFixtureProvider();
  const corruptingProvider = {
    id: "fixture",
    async run(options) {
      if (options.context.stage === "plan-review") {
        await writeFile(
          path.join(options.cwd, ".factory", "slices.json"),
          `${JSON.stringify({ slices: [{ id: "SLICE-A", title: "Broken", objective: "A plan that omits the frozen scenario.", acceptance: ["Something that delivers nothing tagged"], demo: "Observe the broken plan parking the run." }] }, null, 2)}\n`,
        );
      }
      return fixture.run(options);
    },
  };
  const firstFactory = new SoloFactory({ store, provider: corruptingProvider });
  const failed = await firstFactory.start(job.id);
  assert.equal(failed.state, "failed");
  assert.equal(failed.error.code, "invalid_slice_plan");
  assert.match(failed.error.message, /SC-1/);
  assert.equal(failed.failedState, "specifying");
  assert.equal(failed.recovery.canResume, true);

  const resumedFactory = new SoloFactory({
    store,
    provider: fixture,
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9975" }),
  });
  const resumed = await resumedFactory.resume(job.id);
  assert.equal(resumed.state, "completed", resumed.error?.message);
  assert.deepEqual(resumed.sliceDone, ["SLICE-SKELETON", "SLICE-UI"]);
  const events = await store.events(job.id, 500);
  assert.equal(events.filter((event) => event.type === "job.resumed").length, 1);
});

test("a project is a git repo: app at the root, evidence gitignored, commits at stage boundaries", async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), "solo-factory-project-"));
  const store = new JobStore(project);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture", sdlc: "single" });
  const factory = new SoloFactory({
    store,
    provider: createFixtureProvider(),
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9998" }),
  });
  t.after(() => factory.shutdown());
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);

  assert.equal(store.appDir(job.id), project);
  assert.equal(store.jobDir(job.id), path.join(project, ".solofactory", "runs", job.id));
  await readFile(path.join(project, "factory.json"), "utf8");
  const log = await store.git("log", "--format=%s");
  assert.deepEqual(log.split("\n"), ["factory: reviewing passed gates", "factory: building passed gates", "factory: specification"]);
  assert.equal(await store.git("status", "--porcelain"), "", "evidence and logs must be ignored");
  assert.equal(await store.git("ls-files", ".solofactory"), "");
});

test("both reviewers check security and the owner's review policy", () => {
  for (const prompt of [reviewPrompt(), reviewPrompt({ featureReviewed: true }), featureReviewPrompt({ id: "F1", acceptance: [] })]) {
    assert.match(prompt, /input validation at trust boundaries/);
    assert.match(prompt, /path handling under data\//);
    assert.match(prompt, /reviewPolicy/);
    assert.match(prompt, /never list it in a check's evidence/);
  }
  assert.match(reviewPrompt(), /privacy, security or operator-documentation/);
  assert.match(featureReviewPrompt({ id: "F1", acceptance: [] }), /Judge it only in this feature's own code/);
});

test("init scaffolds project context once and never overwrites it", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solofactory-context-"));
  const store = new JobStore(root);
  await store.init();
  const identity = path.join(root, ".aai", "identity.md");
  assert.match(await readFile(identity, "utf8"), new RegExp(`\\*\\*Name:\\*\\* ${path.basename(root)}`));
  assert.match(await readFile(path.join(root, "CLAUDE.md"), "utf8"), /Read `\.aai\/instructions\.md`/);
  assert.match(await readFile(path.join(root, "GEMINI.md"), "utf8"), /Read `\.aai\/instructions\.md`/);
  assert.match(await readFile(path.join(root, ".gitignore"), "utf8"), /^\.aai\/memory\/$/m);
  const review = path.join(root, ".aai", "review.md");
  assert.match(await readFile(review, "utf8"), new RegExp(`# Review rules — ${path.basename(root)}`));
  await writeFile(identity, "# mine\n");
  await writeFile(review, "# mine\n");
  await writeFile(path.join(root, "AGENTS.md"), "# theirs\n");
  await store.init();
  assert.equal(await readFile(identity, "utf8"), "# mine\n");
  assert.equal(await readFile(review, "utf8"), "# mine\n", "the owner's review rules are never overwritten");
  const agents = await readFile(path.join(root, "AGENTS.md"), "utf8");
  assert.ok(agents.startsWith("# theirs\n") && agents.includes("ambient folder"));
  assert.equal(agents.split("ambient folder").length, 2, "anchor appended exactly once");
});

test("init adds the live-app rules once, including to projects scaffolded before them", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solofactory-live-"));
  const instructions = path.join(root, ".aai", "instructions.md");
  await mkdir(path.dirname(instructions), { recursive: true });
  await writeFile(instructions, "# old project — Behavior\n\n- owner's own rule\n");
  const store = new JobStore(root);
  await store.init();
  await store.init();
  const text = await readFile(instructions, "utf8");
  assert.ok(text.startsWith("# old project — Behavior\n\n- owner's own rule\n"), "existing rules kept");
  assert.equal(text.split("## The app is live").length, 2, "section appended exactly once");
  assert.equal(text.split("## Capabilities").length, 2, "lookup section appended exactly once");
  assert.match(text, /\.aai\/skills.*\n?.*\.ailib.*~\/\.ailib/s);
  assert.match(text, /data\//);
  assert.match(text, /hey solofactory/);
});

test("init replaces the old lead that sent workers to the parent folder, and only that", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solofactory-lead-"));
  const instructions = path.join(root, ".aai", "instructions.md");
  await mkdir(path.dirname(instructions), { recursive: true });
  const oldLead = "This is one project inside a SoloFactory workspace. The parent folder's\n`.aai/instructions.md` (two levels up) governs the factory as a whole; if it\nexists, load it first, then this file.\n";
  await writeFile(instructions, `# old project\n\n${oldLead}\n- owner's own rule\n`);
  const store = new JobStore(root);
  await store.init();
  const text = await readFile(instructions, "utf8");
  assert.ok(!text.includes("two levels up"), "old lead gone");
  assert.match(text, /Read nothing outside this folder\.\n\n- owner's own rule\n/, "template lead in its place, owner's rule kept");
  await writeFile(instructions, "# edited\n\nThe parent folder's rules apply here too.\n");
  await store.init();
  assert.match(await readFile(instructions, "utf8"), /^# edited\n\nThe parent folder's rules apply here too\.\n/, "an owner's own wording is left alone");
});

test("a project with a shipped manifest specs and slices the brief as a follow-on release", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-followon-"));
  const store = new JobStore(root);
  await store.init();
  // An earlier release left its manifest at the project root.
  await writeFile(path.join(root, "factory.json"), `${JSON.stringify({ version: 1 })}\n`);
  const job = await store.create({ brief, transcript, provider: "fixture", sdlc: "slices" });
  const fixture = createFixtureProvider();
  const prompts = {};
  const factory = new SoloFactory({
    store,
    provider: {
      id: "fixture",
      async run(options) {
        prompts[options.context.stage] ??= options.prompt;
        return fixture.run(options);
      },
    },
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9975" }),
  });
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);
  assert.equal(result.followOn, true);
  assert.match(result.baseCommit, /^[0-9a-f]{40}$/, "a follow-on records the shipped app's commit to rewind to");
  assert.equal(await store.git("show", `${result.baseCommit}:factory.json`), '{"version":1}');
  assert.match(prompts.specification, /NEXT release only/);
  assert.match(prompts.specification, /cumulative/);
  assert.match(prompts["feature-plan"], /Follow-on release/);
  assert.match(prompts["feature-plan"], /no walking skeleton/);
  assert.doesNotMatch(prompts["feature-plan"], /first feature carries factory\.json/);
  assert.match(prompts["plan-review-1"], /existing app and tests/);
  const firstSlice = Object.keys(prompts).find((stage) => stage.startsWith("build-slice-"));
  assert.ok(firstSlice, JSON.stringify(Object.keys(prompts)));
  assert.doesNotMatch(prompts[firstSlice], /If factory\.json does not exist yet/);
  assert.match(prompts[firstSlice], /Earlier releases built this app/);

  const greenfield = await mkdtemp(path.join(os.tmpdir(), "solo-factory-greenfield-"));
  const freshStore = new JobStore(greenfield);
  await freshStore.init();
  const fresh = await freshStore.create({ brief, transcript, provider: "fixture", sdlc: "slices" });
  const freshPrompts = {};
  const freshResult = await new SoloFactory({
    store: freshStore,
    provider: { id: "fixture", async run(options) { freshPrompts[options.context.stage] ??= options.prompt; return fixture.run(options); } },
    commandRunner: async () => ({ code: 0, output: "passed" }),
    deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9976" }),
  }).start(fresh.id);
  assert.equal(freshResult.followOn, false);
  assert.equal(freshResult.baseCommit, undefined, "a first build has no good version to rewind to");
  assert.match(freshPrompts["feature-plan"], /first feature carries factory\.json/);
  assert.doesNotMatch(freshPrompts["feature-plan"], /Follow-on release/);
});

test("a project's next release replaces its previous live deployment", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-replace-"));
  const store = new JobStore(root);
  await store.init();
  const factories = [];
  t.after(() => Promise.all(factories.map((factory) => factory.shutdown())));
  const release = async () => {
    const job = await store.create({ brief, transcript, provider: "fixture" });
    const factory = new SoloFactory({ store, provider: createFixtureProvider() });
    factories.push(factory);
    const result = await factory.start(job.id);
    assert.equal(result.state, "completed", result.error?.message);
    return result;
  };
  const first = await release();
  // At the moment the first release is marked replaced, the second must already answer and the first still serve.
  const writeState = store.writeState.bind(store);
  let atSwap = null;
  store.writeState = async (state) => {
    if (!atSwap && state.id === first.id && state.deployment?.status === "replaced") {
      const events = await store.events((await store.list())[0].id, 500);
      const newUrl = events.map((event) => /Waiting for (http:\/\/127\.0\.0\.1:\d+)/.exec(event.message ?? "")?.[1]).filter(Boolean).at(-1);
      atSwap = {
        newer: await fetch(`${newUrl}/health`).then((r) => r.ok, () => false),
        older: await fetch(`${first.deployment.url}/health`).then((r) => r.ok, () => false),
      };
    }
    return writeState(state);
  };
  const second = await release();
  assert.deepEqual(atSwap, { newer: true, older: true }, "the new release passed health before the old one was retired");
  const old = await store.read(first.id);
  assert.equal(old.deployment.status, "replaced");
  assert.equal(old.deployment.replacedBy, second.id);
  await assert.rejects(fetch(`${first.deployment.url}/health`), "the replaced app must be stopped");
  assert.equal((await fetch(`${second.deployment.url}/health`)).ok, true);
  const live = factories.flatMap((factory) => [...factory.deployments.values()]);
  assert.equal(live.length, 1, "exactly one live child per project");
});

test("a follow-on whose app exits on launch leaves the previous release live and answering", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-keep-live-"));
  const store = new JobStore(root);
  await store.init();
  const factories = [];
  t.after(() => Promise.all(factories.map((factory) => factory.shutdown())));
  const firstJob = await store.create({ brief, transcript, provider: "fixture" });
  const firstFactory = new SoloFactory({ store, provider: createFixtureProvider() });
  factories.push(firstFactory);
  const first = await firstFactory.start(firstJob.id);
  assert.equal(first.state, "completed", first.error?.message);

  const fixture = createFixtureProvider();
  const broken = { id: "fixture", async run(options) {
    const result = await fixture.run(options);
    if (/^build-slice-/.test(options.context.stage)) {
      const file = path.join(options.cwd, "package.json");
      const pkg = JSON.parse(await readFile(file, "utf8"));
      pkg.scripts.start = 'node -e "process.exit(3)"';
      await writeFile(file, JSON.stringify(pkg, null, 2));
    }
    return result;
  } };
  const secondJob = await store.create({ brief, transcript, provider: "fixture" });
  const secondFactory = new SoloFactory({ store, provider: broken, maxRepairs: 0 });
  factories.push(secondFactory);
  const second = await secondFactory.start(secondJob.id);
  assert.equal(second.state, "failed");
  // The start gate catches the crash at integration, before the deploy step ever stops the previous release.
  assert.equal(second.error.code, "quality_gate_failed", second.error.message);
  assert.equal(second.error.details.gate, "start");
  assert.equal((await fetch(`${first.deployment.url}/health`)).ok, true, "the previous release still answers");
  const kept = await store.read(first.id);
  assert.equal(kept.deployment.status, "live");
  assert.equal(kept.deployment.replacedBy, undefined);
  assert.deepEqual(previousRelease(await store.read(second.id), await store.list()), {
    jobId: first.id, name: "Pocket Pulse", url: first.deployment.url, live: true, relaunchable: false,
  });
});

test("a parked follow-on names its fallback and whether Dismiss then Relaunch restores it", () => {
  const shipped = { id: "a", state: "completed", brief: { workingName: "Habit" }, deployment: { status: "stopped", url: "http://127.0.0.1:1" } };
  const parked = { id: "b", state: "failed", followOn: true, baseCommit: "c".repeat(40) };
  assert.deepEqual(previousRelease(parked, [parked, shipped]), { jobId: "a", name: "Habit", url: "http://127.0.0.1:1", live: false, relaunchable: true });
  assert.equal(previousRelease({ ...parked, baseCommit: undefined }, [parked, shipped]).relaunchable, false, "no rollback point");
  assert.equal(previousRelease(parked, [{ id: "c", state: "failed" }, parked, shipped]).relaunchable, false, "another newer run still blocks");
  const live = { ...shipped, deployment: { ...shipped.deployment, status: "live" } };
  assert.deepEqual(previousRelease(parked, [parked, live]), { jobId: "a", name: "Habit", url: "http://127.0.0.1:1", live: true, relaunchable: false });
  assert.equal(previousRelease({ ...parked, followOn: false }, [parked, shipped]), null);
  assert.equal(previousRelease({ ...parked, dismissed: true }, [parked, shipped]), null);
  assert.equal(previousRelease({ ...parked, state: "completed" }, [parked, shipped]), null);
});

test("pause during slice 1 parks before slice 2 on a committed tree; resume replays nothing", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-pause-"));
  const store = new JobStore(root);
  await store.init();
  const job = await legacySliceJob(store);
  const fixture = createFixtureProvider();
  const options = { commandRunner: async () => ({ code: 0, output: "passed" }), deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9975" }) };
  const factory = new SoloFactory({ ...options, store, provider: { id: "fixture", run: async (args) => {
    if (args.context.stage === "build-slice-SLICE-SKELETON") await factory.pause(job.id);
    return fixture.run(args);
  } } });
  await assert.rejects(factory.pause(job.id), /not active/);
  const paused = await factory.start(job.id);
  assert.equal(paused.state, "paused");
  assert.equal(paused.failedState, "building");
  assert.deepEqual(paused.sliceDone, ["SLICE-SKELETON"]);
  assert.equal(paused.error, null);
  assert.equal(paused.recovery.canResume, true);
  assert.equal(await store.git("status", "--porcelain"), "", "the tree is committed at the pause point");

  const resumed = await new SoloFactory({ ...options, store, provider: fixture }).resume(job.id);
  assert.equal(resumed.state, "completed", resumed.error?.message);
  assert.deepEqual(resumed.sliceDone, ["SLICE-SKELETON", "SLICE-UI"]);
  const events = await store.events(job.id, 500);
  assert.equal(events.filter((event) => event.type === "job.paused").length, 1);
  assert.equal(events.filter((event) => event.type === "agent.started" && event.message.includes("SLICE-SKELETON")).length, 1, "slice 1 ran exactly once");
});

test("restart from slice 2 rewinds the tree to slice 1's commit and replays only slice 2", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-restart-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture", sdlc: "slices" });
  const fixture = createFixtureProvider();
  const options = { commandRunner: async () => ({ code: 0, output: "passed" }), deployer: async () => ({ mode: "fixture", status: "live", url: "http://127.0.0.1:9976" }) };
  const failAtReview = { id: "fixture", run: async (args) => {
    if (args.context.stage === "review") throw Object.assign(new Error("reviewer crashed"), { code: "unexpected_error" });
    return fixture.run(args);
  } };
  const parked = await new SoloFactory({ ...options, store, provider: failAtReview }).start(job.id);
  assert.equal(parked.state, "failed");
  assert.deepEqual(parked.sliceDone, ["SLICE-SKELETON", "SLICE-UI"]);
  const firstCommit = parked.sliceStats["SLICE-SKELETON"].commit;
  assert.match(firstCommit, /^[0-9a-f]{40}$/);
  await writeFile(path.join(store.appDir(job.id), "stale.txt"), "left over from the parked attempt\n");
  // The live app saved the owner's records; a factory commit must not sweep them into history.
  await mkdir(path.join(store.appDir(job.id), "data"), { recursive: true });
  await writeFile(path.join(store.appDir(job.id), "data", "habits.json"), '["day 1"]');
  await store.commit("test: stale work after slice 2");
  assert.equal(await store.git("ls-files", "data"), "", "owner data stays out of git");

  await assert.rejects(new SoloFactory({ ...options, store, provider: fixture }).restartFromSlice(job.id, "SLICE-SKELETON"), /first slice/);
  const restarted = await new SoloFactory({ ...options, store, provider: fixture }).restartFromSlice(job.id, "SLICE-UI");
  assert.equal(restarted.state, "completed", restarted.error?.message);
  assert.deepEqual(restarted.sliceDone, ["SLICE-SKELETON", "SLICE-UI"]);
  assert.equal(Object.keys(restarted.sliceStats).length, 2);
  assert.equal(restarted.sliceStats["SLICE-SKELETON"].commit, firstCommit, "slice 1's commit survives untouched");
  assert.ok(await store.git("merge-base", "--is-ancestor", firstCommit, "HEAD").then(() => true, () => false));
  await assert.rejects(readFile(path.join(store.appDir(job.id), "stale.txt")), /ENOENT/, "the rewind dropped everything after slice 1");
  assert.equal(await readFile(path.join(store.appDir(job.id), "data", "habits.json"), "utf8"), '["day 1"]', "the rewind keeps owner data");
  const events = await store.events(job.id, 500);
  const builds = (id) => events.filter((event) => event.type === "agent.started" && event.message.includes(`build-slice-${id}`)).length;
  assert.equal(builds("SLICE-SKELETON"), 1);
  assert.equal(builds("SLICE-UI"), 2);
});

test("relaunch starts a stopped app on a new URL, and telemetry marks a dead live app stopped", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-relaunch-"));
  const store = new JobStore(root);
  await store.init();
  await writeFile(path.join(root, "app.mjs"), `import http from "node:http";
http.createServer((q, r) => r.end(q.url === "/health" ? "ok" : JSON.stringify({ uptimeSeconds: 1, requests: { total: 0, errors: 0 }, latencyMs: { average: 0 }, routes: [] }))).listen(process.env.PORT);`);
  const cmd = ["npm", "run", "x"];
  await writeFile(path.join(root, "factory.json"), JSON.stringify({ version: 1, healthPath: "/health", metricsPath: "/_factory/metrics", commands: { install: cmd, test: cmd, build: cmd, start: ["node", "app.mjs"] } }));
  const job = await store.create({ brief, transcript, provider: "fixture" });
  job.state = "completed";
  job.deployment = { mode: "local", status: "live", url: "http://127.0.0.1:1" };
  await store.writeState(job);
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  try {
    await factory.telemetry(job.id);
    assert.equal((await store.read(job.id)).deployment.status, "stopped");
    const relaunched = await factory.relaunch(job.id);
    assert.equal(relaunched.deployment.status, "live");
    assert.notEqual(relaunched.deployment.url, "http://127.0.0.1:1");
    await assert.rejects(factory.relaunch(job.id), /not running/);
    // The owner's Stop reaches the app even from another factory object (the server builds one per request).
    const other = new SoloFactory({ store, provider: createFixtureProvider() });
    const stopped = await other.stopDeployment(job.id);
    assert.equal(stopped.deployment.status, "stopped");
    await assert.rejects(fetch(relaunched.deployment.url + "/health"));
    await assert.rejects(other.stopDeployment(job.id), (error) => error.code === "not_live");
    assert.equal((await factory.relaunch(job.id)).deployment.status, "live", "a stopped app can be relaunched");
  } finally {
    await factory.shutdown();
  }
});

test("a plan approval whose commit fails fails the step instead of continuing uncommitted", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-approve-commit-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  store.commit = async () => { throw new Error("git: index.lock exists"); };
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  try {
    await assert.rejects(factory.approvePlan(job, { slices: [] }, "d", {}), /index\.lock/);
  } finally {
    await factory.shutdown();
  }
});

test("a metrics route that answers 500 is a repairable invalid_metrics, not a park", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-metrics-500-"));
  const store = new JobStore(root);
  await store.init();
  await writeFile(path.join(root, "app.mjs"), `import http from "node:http";
http.createServer((q, r) => { if (q.url === "/health") return r.end("ok"); r.statusCode = 500; r.end("boom"); }).listen(process.env.PORT);`);
  const manifest = { version: 1, healthPath: "/health", metricsPath: "/_factory/metrics", commands: { start: ["node", "app.mjs"] } };
  await mkdir(path.join(root, ".factory", "logs"), { recursive: true });
  const job = await store.create({ brief, transcript, provider: "fixture" });
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  try {
    await assert.rejects(factory.deployLocal(job, manifest, new AbortController().signal), (error) => error.code === "invalid_metrics" && /HTTP 500/.test(error.message));
  } finally {
    await factory.shutdown();
  }
});

test("a relaunch whose app fails its checks stops that app", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-relaunch-fail-"));
  const store = new JobStore(root);
  await store.init();
  await writeFile(path.join(root, "app.mjs"), `import http from "node:http";
http.createServer((q, r) => { if (q.url === "/health") return r.end("ok"); r.statusCode = 500; r.end("boom"); }).listen(process.env.PORT);`);
  const cmd = ["npm", "run", "x"];
  await writeFile(path.join(root, "factory.json"), JSON.stringify({ version: 1, healthPath: "/health", metricsPath: "/_factory/metrics", commands: { install: cmd, test: cmd, build: cmd, start: ["node", "app.mjs"] } }));
  const job = await store.create({ brief, transcript, provider: "fixture" });
  Object.assign(job, { state: "completed", deployment: { mode: "local", status: "stopped", url: "http://127.0.0.1:1" } });
  await store.writeState(job);
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  try {
    await assert.rejects(factory.relaunch(job.id), (error) => error.code === "invalid_metrics");
    for (let waited = 0; factory.deployments.has(job.id) && waited < 2000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(factory.deployments.has(job.id), false, "the failed app was stopped, not orphaned");
  } finally {
    await factory.shutdown();
  }
});

// A minimal app whose health and metrics pass; `home` is the handler body for every other route.
const pageApp = (home) => `import http from "node:http";
http.createServer((q, r) => { if (q.url === "/health") return r.end("ok"); if (q.url === "/_factory/metrics") return r.end(${JSON.stringify(JSON.stringify({ uptimeSeconds: 1, requests: { total: 0, errors: 0 }, latencyMs: { average: 0 }, routes: [] }))}); ${home} }).listen(process.env.PORT);`;

const deployPageApp = async (home) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-page-"));
  const store = new JobStore(root);
  await store.init();
  await writeFile(path.join(root, "app.mjs"), pageApp(home));
  await mkdir(path.join(root, ".factory", "logs"), { recursive: true });
  const job = await store.create({ brief, transcript, provider: "fixture" });
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  const manifest = { version: 1, healthPath: "/health", metricsPath: "/_factory/metrics", commands: { start: ["node", "app.mjs"] } };
  return { job, factory, deploy: () => factory.deployLocal(job, manifest, new AbortController().signal) };
};

test("a home page that answers 5xx or an empty 200 fails the page check and stops the new app", async () => {
  for (const [home, message] of [['r.statusCode = 503; r.end("down");', /HTTP 503/], ["r.end();", /empty body/]]) {
    const { job, factory, deploy } = await deployPageApp(home);
    try {
      await assert.rejects(deploy(), (error) => error.code === "page_check_failed" && message.test(error.message));
      for (let waited = 0; factory.deployments.has(job.id) && waited < 2000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(factory.deployments.has(job.id), false, "the app that failed its page check was stopped");
    } finally {
      await factory.shutdown();
    }
  }
});

test("a 404 home page with a body passes the page check, so an API-only app still deploys", async () => {
  const { factory, deploy } = await deployPageApp('r.statusCode = 404; r.end("Not found");');
  try {
    assert.equal((await deploy()).status, "live");
  } finally {
    await factory.shutdown();
  }
});

test("an app that exits while its live record is being written is stored as stopped", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-exit-gap-"));
  const store = new JobStore(root);
  await store.init();
  await writeFile(path.join(root, "app.mjs"), `import http from "node:http";
http.createServer((q, r) => r.end(q.url === "/health" ? "ok" : JSON.stringify({ uptimeSeconds: 1, requests: { total: 0, errors: 0 }, latencyMs: { average: 0 }, routes: [] }))).listen(process.env.PORT);`);
  const cmd = ["npm", "run", "x"];
  await writeFile(path.join(root, "factory.json"), JSON.stringify({ version: 1, healthPath: "/health", metricsPath: "/_factory/metrics", commands: { install: cmd, test: cmd, build: cmd, start: ["node", "app.mjs"] } }));
  const job = await store.create({ brief, transcript, provider: "fixture" });
  Object.assign(job, { state: "completed", deployment: { mode: "local", status: "stopped", url: "http://127.0.0.1:1" } });
  await store.writeState(job);
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  // The app dies after its health check, before the "live" record lands: the old exit handler saw no live record and did nothing.
  const writeState = store.writeState.bind(store);
  let killed = false;
  store.writeState = async (state) => {
    const child = factory.deployments.get(state.id);
    if (!killed && state.deployment?.status === "live" && child) {
      killed = true;
      await new Promise((resolve) => { child.once("exit", () => setImmediate(resolve)); child.kill("SIGKILL"); });
    }
    return writeState(state);
  };
  try {
    await factory.relaunch(job.id);
    assert.equal(killed, true);
    assert.equal((await store.read(job.id)).deployment.status, "stopped");
  } finally {
    await factory.shutdown();
  }
});

test("a set-aside follow-on that was rolled back does not block relaunching the app it restored", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-relaunch-aside-"));
  const store = new JobStore(root);
  await store.init();
  await writeFile(path.join(root, "app.mjs"), `import http from "node:http";
http.createServer((q, r) => r.end(q.url === "/health" ? "ok" : JSON.stringify({ uptimeSeconds: 1, requests: { total: 0, errors: 0 }, latencyMs: { average: 0 }, routes: [] }))).listen(process.env.PORT);`);
  const cmd = ["npm", "run", "x"];
  await writeFile(path.join(root, "factory.json"), JSON.stringify({ version: 1, healthPath: "/health", metricsPath: "/_factory/metrics", commands: { install: cmd, test: cmd, build: cmd, start: ["node", "app.mjs"] } }));
  const shipped = await store.create({ brief, transcript, provider: "fixture" });
  Object.assign(shipped, { state: "completed", deployment: { mode: "local", status: "stopped", url: "http://127.0.0.1:1" } });
  await store.writeState(shipped);
  const later = await store.create({ brief, transcript, provider: "fixture" });
  Object.assign(later, { state: "failed", createdAt: new Date(Date.now() + 1000).toISOString() });
  await store.writeState(later);
  const factory = new SoloFactory({ store, provider: createFixtureProvider() });
  try {
    await assert.rejects(factory.relaunch(shipped.id), /newer run/, "a parked run may have left its work in the folder");
    later.dismissed = true;
    await store.writeState(later);
    await assert.rejects(factory.relaunch(shipped.id), /newer run/, "set aside without a rollback point, its work is still there");
    later.baseCommit = await store.git("rev-parse", "HEAD").catch(() => "0".repeat(40));
    await store.writeState(later);
    assert.equal((await factory.relaunch(shipped.id)).deployment.status, "live");
  } finally {
    await factory.shutdown();
  }
});

test("agent usage sums into run telemetry and each run segment lands in runs.jsonl", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-usage-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  const fixture = createFixtureProvider();
  const usage = { inputTokens: 1000, cachedInputTokens: 600, cacheWriteTokens: 100, outputTokens: 50, costUsd: 0.01, models: ["m"] };
  const provider = { id: "fixture", async run(options) { return { ...(await fixture.run(options)), usage }; } };
  const factory = new SoloFactory({ store, provider });
  t.after(() => factory.shutdown());

  process.env.SOLOFACTORY_VARIANT = "test-variant";
  t.after(() => delete process.env.SOLOFACTORY_VARIANT);
  const result = await factory.start(job.id);
  assert.equal(result.state, "completed", result.error?.message);

  const { summary } = await factory.telemetry(job.id);
  const turns = summary.agentTurns;
  assert.ok(turns >= 3);
  assert.equal(summary.tokens.total.inputTokens, 1000 * turns);
  assert.equal(summary.tokens.total.costUsd.toFixed(2), (0.01 * turns).toFixed(2));
  assert.equal(summary.tokens.turnsWithoutUsage, 0);
  assert.ok(summary.tokens.byStage.specification && summary.tokens.byStage.review);

  const lines = (await readFile(path.join(root, ".solofactory", "runs.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  const last = lines.at(-1);
  assert.equal(last.jobId, job.id);
  assert.equal(last.state, "completed");
  assert.equal(last.variant, "test-variant");
  assert.equal(last.tokens.total.inputTokens, 1000 * turns);
  assert.match(last.harness.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  assert.ok(last.wallMs > 0 && last.stageMs.specifying >= 0);
});

test("planner, plan reviewer and corrector share one checklist and the controller facts", () => {
  // Live plans took four review rounds, each surfacing a rule the planner was never told.
  for (const prompt of [featurePlanPrompt(), planAuditPrompt(), planCorrectionPrompt(["x"])]) {
    assert.ok(prompt.includes(PLAN_CHECKLIST));
    assert.ok(prompt.includes(CONTROLLER_FACTS));
  }
  assert.ok(planAuditPrompt().includes(ALL_BLOCKERS));
  // Smoke 90b8b32e: reviews kept finding the untested lower end of a range, one surface at a time.
  assert.match(PLAN_CHECKLIST, /BOTH ends/);
  assert.match(PLAN_CHECKLIST, /every input or route that validates it/);
  assert.match(PLAN_CHECKLIST, /step its action never performs/);
  // Smoke 29924815: a third reviewer blocked a case-less requirement two earlier reviews accepted.
  assert.match(PLAN_CHECKLIST, /cases are optional/);
  assert.match(CONTROLLER_FACTS, /Never assert on git status/);
});

test("the specification turns delivery order into dependencies, never into acceptance gates", () => {
  // A smoke brief that fixed delivery order became ACCEPTANCE gates asserting a route was still 404 and
  // the tree was clean: one planning round, three repairs and a failed feature on nothing the product needs.
  for (const prompt of [specificationPrompt(), specificationPrompt(true), specificationPrompt(false, { followOn: true })]) {
    assert.match(prompt, /delivery order[^.]*dependsOn/);
    assert.match(prompt, /never[^.]*(absence|not yet exist)/i);
    assert.match(prompt, /never[^.]*repository state/i);
  }
});

test("the feature reviewer judges cased checks by their tests, not by re-exploring the repo", () => {
  const prompt = featureReviewPrompt({ id: "F2", acceptance: [] });
  assert.match(prompt, /case[^.]*test[^.]*asserts what (the|its) case says/i);
  assert.match(prompt, /earlier features?[^.]*(not|never)[^.]*(reread|re-read|rerun|re-run|explore)/i);
});

test("a resumed build reuses only its own feature's build session", () => {
  const job = { agentSessions: { "build-slice-API-AUTH": "auth", "recovery-p-API-review-1": "reviewer", "recovery-p-API": "build", "build-slice-API": "api" } };
  const factory = Object.create(SoloFactory.prototype);
  assert.equal(factory.resumeSessionFor(job, "slice-resume-API"), "api");
  assert.equal(factory.resumeSessionFor(job, "recovery-p-API-resume"), "build");
  assert.equal(factory.resumeSessionFor(job, "slice-resume-API-AUTH"), "auth");
  assert.equal(factory.resumeSessionFor(job, "slice-resume-WEB"), null);
});

// Lou, 2026-10-16: Docker is optional; container files are written, never executed by checks.
test("every planner, builder, repair and reviewer prompt keeps checks off Docker and other operating systems", async () => {
  const prompts = await import("../src/prompts.mjs");
  const { repairPlanPrompt } = await import("../src/feature-recovery.mjs");
  const slice = { id: "F", title: "F", objective: "o", acceptance: [], closes: [], dependsOn: [] };
  const all = {
    specification: prompts.specificationPrompt(true), featurePlan: prompts.featurePlanPrompt(), planAudit: prompts.planAuditPrompt(),
    planCorrection: prompts.planCorrectionPrompt(["x"]), repairPlan: repairPlanPrompt("p.json", "r.json"),
    build: prompts.featureBuildPrompt(slice, { owned: [], planDigest: "d" }), repair: prompts.repairPrompt("f.txt", slice),
    featureReview: prompts.featureReviewPrompt(slice), review: prompts.reviewPrompt(),
  };
  for (const [name, text] of Object.entries(all)) assert.ok(text.includes(prompts.HOST_RULE), `${name} lacks the host rule`);
  // By-hand checks (brief.manualChecks) stay out of every prompt that writes, plans or audits the contract.
  for (const name of ["specification", "featurePlan", "planAudit", "planCorrection", "repairPlan", "review"]) assert.ok(all[name].includes(prompts.MANUAL_RULE), `${name} lacks the by-hand rule`);
  assert.match(prompts.specificationPrompt(false), /Checked by hand after install/);
  assert.doesNotMatch(prompts.CONTROLLER_FACTS, /Every proof of every built feature reruns/);
});

test("an agent turn that changes data/ is reported, and a turn that doesn't is not", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "solo-factory-data-"));
  const store = new JobStore(root);
  await store.init();
  const job = await store.create({ brief, transcript, provider: "fixture" });
  const appDir = store.appDir(job.id);
  await mkdir(path.join(appDir, "data", "uploads"), { recursive: true });
  await writeFile(path.join(appDir, "data", "keep.json"), "{}");
  let touch = false;
  const provider = { ...createFixtureProvider(), run: async ({ cwd }) => {
    if (touch) await writeFile(path.join(cwd, "data", "uploads", "new.jpg"), "x");
    return { sessionId: null, usage: null };
  } };
  const factory = new SoloFactory({ store, provider });
  await factory.invoke(job, "quiet", "p", undefined);
  touch = true;
  await factory.invoke(job, "noisy", "p", undefined);
  const touched = (await store.events(job.id)).filter((event) => event.type === "data.touched");
  assert.equal(touched.length, 1);
  assert.equal(touched[0].stage, "noisy");
  assert.deepEqual(touched[0].files, ["data/uploads/new.jpg"]);
});
