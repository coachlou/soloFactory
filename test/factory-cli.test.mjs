import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkAction, checkItemId, factoryBoard, locateFactory, projectDir, run } from "../src/factory-cli.mjs";
import { createSoloFactoryServer } from "../src/server.mjs";
import { briefMarkdown, COVERAGE_KEYS } from "../src/interview.mjs";

// A fake `factory`: echoes its argv as JSON, or plays a canned answer picked by FAKE_MODE.
async function fake(dir, name = "factory") {
  const file = path.join(dir, name);
  await writeFile(file, `#!/bin/sh
case "$FAKE_MODE" in
  refuse) echo '{"error": {"code": "needs-yes", "message": "say yes", "lines": ["a"]}}'; exit 4 ;;
  junk) echo 'Traceback: boom' >&2; exit 1 ;;
  nopython) echo 'env: python3: No such file or directory' >&2; exit 127 ;;
esac
if [ "$1" = init ]; then mkdir -p "$2/.factory" && touch "$2/.factory/config"; fi
if [ "$1" = status ]; then
  echo "{\\"folder\\": \\"$3\\", \\"version\\": \\"2.0.0 test\\", \\"projects\\": [{\\"name\\": \\"$(basename "$3")\\", \\"behind\\": 0}]}"
  exit 0
fi
printf '{"argv": ['; sep=''; for a in "$@"; do printf '%s"%s"' "$sep" "$a"; sep=', '; done; echo ']}'
`);
  await chmod(file, 0o755);
  return file;
}

test("run passes argv without a shell, adds --json and --yes, and parses stdout", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "fcli-"));
  const bin = await fake(dir);
  const r = await run(dir, ["backlog", "add", "$(touch pwned)"], { bin, yes: true });
  assert.deepEqual(r, { ok: true, code: "ok", exit: 0, data: { argv: ["backlog", "add", "$(touch pwned)", "--json", "--yes"] } });
  await assert.rejects(readFile(path.join(dir, "pwned")));
  assert.throws(() => run(dir, ["a", 1], { bin }), TypeError);
});

test("run passes factory's errors and exit codes through", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "fcli-"));
  const bin = await fake(dir);
  const env = (mode) => ({ ...process.env, FAKE_MODE: mode });
  assert.deepEqual(await run(dir, ["merge"], { bin, env: env("refuse") }), { ok: false, code: "needs-yes", exit: 4, error: { code: "needs-yes", message: "say yes", lines: ["a"] } });
  assert.deepEqual(await run(dir, ["gate"], { bin, env: env("junk") }), { ok: false, code: "bad-output", exit: 1, error: { code: "bad-output", message: "Traceback: boom" } });
  assert.equal((await run(dir, ["status"], { bin, env: env("nopython") })).code, "no-python");
  assert.equal((await run(dir, ["status"], { bin: path.join(dir, "missing") })).code, "no-cli");
  assert.equal((await run(dir, ["status"], {})).exit, 3);
});

test("item ids are checked before use", () => {
  assert.equal(checkItemId("B-001"), "B-001");
  assert.equal(checkItemId("B-1234"), "B-1234");
  for (const bad of ["B-01", "b-001", "B-001; rm", "--yes", ""]) assert.throws(() => checkItemId(bad), /Not a backlog item id/);
});

test("the CLI is found from the setting, then PATH, then a project's stamped copy", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "fcli-root-"));
  const onPath = await mkdtemp(path.join(tmpdir(), "fcli-path-"));
  assert.equal(await locateFactory({ root, env: { PATH: "" } }), null);
  const stamped = path.join(root, "projects", "app", ".ailib", "factory");
  await mkdir(stamped, { recursive: true });
  const copy = await fake(stamped);
  assert.equal(await locateFactory({ root, env: { PATH: "" } }), copy);
  const global = await fake(onPath);
  assert.equal(await locateFactory({ root, env: { PATH: onPath } }), global);
  assert.equal(await locateFactory({ root, env: { PATH: onPath, SOLOFACTORY_FACTORY_BIN: "/x/factory" } }), "/x/factory");
});

test("the board scans root/projects and root, and says when the CLI is missing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "fcli-board-"));
  await mkdir(path.join(root, "projects"));
  const none = await factoryBoard({ root, env: { PATH: "" } });
  assert.equal(none.ok, false);
  assert.match(none.problem, /factory CLI was not found.*Python 3\.9/);
  const bin = await fake(root);
  const board = await factoryBoard({ root, env: { ...process.env, SOLOFACTORY_FACTORY_BIN: bin } });
  assert.equal(board.ok, true);
  assert.equal(board.version, "2.0.0 test");
  assert.deepEqual(board.projects.map((p) => p.name), ["projects", path.basename(root)]);
  const broken = await factoryBoard({ root, env: { ...process.env, SOLOFACTORY_FACTORY_BIN: bin, FAKE_MODE: "nopython" } });
  assert.match(broken.problem, /did not answer: Python 3 is needed/);
});

test("the server serves the board page and GET /api/factory/board", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "fcli-server-"));
  const bin = await fake(home);
  const app = await createSoloFactoryServer({ home, fixtureMode: true, factoryEnv: { ...process.env, SOLOFACTORY_FACTORY_BIN: bin } });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const [a, b] = await Promise.all([fetch(`${base}/api/factory/board`).then((r) => r.json()), fetch(`${base}/api/factory/board`).then((r) => r.json())]);
  assert.equal(a.ok, true);
  assert.equal(a.version, "2.0.0 test");
  assert.deepEqual(a, b);
  assert.match(await (await fetch(`${base}/board`)).text(), /<script src="\/board.js">/);
  assert.match(await (await fetch(`${base}/board.js`)).text(), /\/api\/factory\/board/);
});

test("the board's actions are allowlisted and their ids checked", () => {
  for (const ok of [["backlog", "add", "x; rm -rf /"], ["gate", "commit", "--item", "B-001"], ["promote", "vibe"], ["afk", "resume", "20261205-1"], ["advise", "B-002"], ["release", "tag", "--quick"]]) assert.deepEqual(checkAction(ok), ok);
  for (const bad of [[], ["unlock"], ["sync"], ["init"], ["backlog", "list"], ["afk", "run", "--yes"], ["status", "--json"], ["advise", "../x"], ["backlog", "cancel", "B-1"], ["gate", "try", "--item"], ["afk", "resume", "-rf"], ["gate", 1]]) assert.throws(() => checkAction(bad), Error, JSON.stringify(bad));
});

test("only folders in root or root/projects are projects", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "fcli-dir-"));
  await mkdir(path.join(root, "projects", "app"), { recursive: true });
  await mkdir(path.join(root, "repo"));
  assert.equal(await projectDir(root, path.join(root, "projects", "app")), path.join(root, "projects", "app"));
  assert.equal(await projectDir(root, path.join(root, "repo")), path.join(root, "repo"));
  for (const bad of [root, path.dirname(root), path.join(root, "projects", "app", "src"), path.join(root, "gone"), undefined]) await assert.rejects(projectDir(root, bad), Error, String(bad));
});

test("POST /api/factory/run runs an allowed action and passes needs-yes through", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "fcli-run-"));
  await mkdir(path.join(home, "projects", "app"), { recursive: true });
  const bin = await fake(home);
  const factoryEnv = { ...process.env, SOLOFACTORY_FACTORY_BIN: bin };
  const app = await createSoloFactoryServer({ home, fixtureMode: true, factoryEnv });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const project = path.join(home, "projects", "app");
  const call = (body, headers = { "content-type": "application/json" }) => fetch(`${base}/api/factory/run`, { method: "POST", headers, body: JSON.stringify(body) });
  const ran = await call({ path: project, argv: ["promote", "vibe"], yes: true });
  assert.equal(ran.status, 200);
  assert.deepEqual((await ran.json()).data.argv, ["promote", "vibe", "--json", "--yes"]);
  assert.deepEqual((await (await call({ path: project, argv: ["pace", "x"] })).json()).data.argv, ["pace", "x", "--json"]);
  assert.equal((await call({ path: project, argv: ["unlock"] })).status, 400);
  assert.equal((await call({ path: home, argv: ["status"] })).status, 400);
  assert.equal((await call({ path: project, argv: ["status"] }, { "content-type": "text/plain" })).status, 403);
  assert.equal((await call({ path: project, argv: ["status"] }, { "content-type": "application/json", origin: "https://evil.example" })).status, 403);
  factoryEnv.FAKE_MODE = "refuse";
  const refused = await (await call({ path: project, argv: ["publish"] })).json();
  assert.equal(refused.code, "needs-yes");
  assert.equal(refused.error.message, "say yes");
});

const BRIEF = {
  workingName: "Pocket Pulse", promise: "Tracks one daily signal.", primaryUser: "A solo consultant.", problem: "Signals are scattered.",
  currentAlternative: "A paper note.", businessModel: "Personal tool", usage: "Daily", visualDirection: "Calm", deployment: "Local",
  coreWorkflow: ["Open the app", "Record today's score"], mustHaves: ["Add an entry"], nonGoals: ["Teams"], dataAndAccess: ["Local data"],
  integrations: ["None"], acceptanceScenarios: ["A user records a score and sees it in the recent list."], constraints: ["Keyboard accessible"], later: [],
};
const COMPLETE = Object.fromEntries(COVERAGE_KEYS.map((key) => [key, "complete"]));

test("briefMarkdown renders the brief's sections in a fixed order and skips empty ones", () => {
  const md = briefMarkdown(BRIEF);
  assert.match(md, /^# Pocket Pulse\n\n## Promise\n\nTracks one daily signal\.\n/);
  assert.match(md, /## Must-haves\n\n- Add an entry\n\n## Acceptance scenarios\n\n- A user records/);
  assert.doesNotMatch(md, /## Later/);
  assert.equal(md, briefMarkdown({ ...BRIEF }));
});

async function serve(t, home, factoryEnv) {
  const app = await createSoloFactoryServer({ home, fixtureMode: true, factoryEnv });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = (route, body) => fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  post.get = (route) => fetch(`${base}${route}`).then((r) => r.json());
  return post;
}

test("POST /api/factory/intake writes the brief outside the repo, proposes, and adds only on yes", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "fcli-intake-"));
  const project = path.join(home, "projects", "app");
  await mkdir(project, { recursive: true });
  const post = await serve(t, home, { ...process.env, SOLOFACTORY_FACTORY_BIN: await fake(home) });
  assert.equal((await post("/api/factory/intake", { path: project, brief: BRIEF, coverage: COMPLETE })).status, 409);
  await mkdir(path.join(project, ".factory"));
  await writeFile(path.join(project, ".factory", "config"), "");
  assert.equal((await post("/api/factory/intake", { path: project, brief: BRIEF, coverage: { ...COMPLETE, visual: "partial" } })).status, 400);
  const proposed = await (await post("/api/factory/intake", { path: project, brief: BRIEF, coverage: COMPLETE })).json();
  const [verb, file, ...rest] = proposed.data.argv;
  assert.deepEqual([verb, rest], ["intake", ["--json"]]);
  assert.equal(path.dirname(file), path.join(home, "briefs"));
  assert.equal(await readFile(file, "utf8"), briefMarkdown(BRIEF));
  await writeFile(path.join(project, ".factory", "draft-brief.json"), JSON.stringify({ revises: "2026-01-01-abcd1234" }));
  assert.equal((await post("/api/factory/intake", { path: project, brief: { ...BRIEF, promise: "Other." }, coverage: COMPLETE, yes: true })).status, 409);
  const added = await (await post("/api/factory/intake", { path: project, brief: BRIEF, coverage: COMPLETE, yes: true })).json();
  assert.deepEqual(added.data.argv, ["intake", file, "--json", "--yes"]);
  await assert.rejects(readFile(path.join(project, ".factory", "draft-brief.json")));
  assert.deepEqual(JSON.parse(await readFile(path.join(project, ".solofactory", "readded.json"), "utf8")), ["2026-01-01-abcd1234"]);
  assert.equal((await post("/api/factory/intake", { path: project, jobId: "../x" })).status, 400);
  assert.equal((await post("/api/factory/intake", { path: project, jobId: "nope" })).status, 404);
});

test("POST /api/factory/migrate asks first, then runs factory init at Vibe", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "fcli-migrate-"));
  const project = path.join(home, "projects", "old");
  await mkdir(path.join(project, ".solofactory"), { recursive: true });
  const post = await serve(t, home, { ...process.env, SOLOFACTORY_FACTORY_BIN: await fake(home) });
  assert.deepEqual((await post.get("/api/factory/board")).older, [{ path: project, name: "old", migrated: false, unfinished: [] }]);
  const asked = await (await post("/api/factory/migrate", { path: project })).json();
  assert.equal(asked.code, "needs-yes");
  assert.ok(asked.error.files.length);
  await assert.rejects(readFile(path.join(project, ".factory", "config")));
  const moved = await (await post("/api/factory/migrate", { path: project, yes: true })).json();
  assert.deepEqual(moved.data.argv, ["init", project, "--target", "web", "--level", "vibe", "--name", "old", "--json"]);
  assert.match(await readFile(path.join(project, ".gitignore"), "utf8"), /^\.solofactory\/$/m);
  assert.equal((await post("/api/factory/migrate", { path: project, yes: true })).status, 409);
  assert.deepEqual((await post.get("/api/factory/board")).older, []);
});

test("Re-add sends an unfinished 0.14.0 run's brief through intake and drops it from the board", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "fcli-readd-"));
  const project = path.join(home, "projects", "old");
  await mkdir(path.join(project, ".factory"), { recursive: true });
  await writeFile(path.join(project, ".factory", "config"), "");
  // A 0.14.0 run as the old engine left it on disk: .solofactory/runs/<id>/state.json.
  const job = { id: "2026-01-01-abcd1234", brief: BRIEF, state: "failed", createdAt: "2026-01-01T00:00:00.000Z" };
  await mkdir(path.join(project, ".solofactory", "runs", job.id), { recursive: true });
  await writeFile(path.join(project, ".solofactory", "runs", job.id, "state.json"), JSON.stringify(job));
  const post = await serve(t, home, { ...process.env, SOLOFACTORY_FACTORY_BIN: await fake(home) });
  const [older] = (await post.get("/api/factory/board")).older;
  assert.deepEqual(older.unfinished, [{ jobId: job.id, title: "Pocket Pulse", state: "failed" }]);
  assert.equal((await post("/api/factory/intake", { path: project, jobId: job.id })).status, 200);
  assert.equal((await post("/api/factory/intake", { path: project, jobId: job.id, yes: true })).status, 200);
  assert.deepEqual(JSON.parse(await readFile(path.join(project, ".solofactory", "readded.json"), "utf8")), [job.id]);
  assert.deepEqual((await post.get("/api/factory/board")).older, []);
});

test("POST /api/projects scaffolds a new project with factory init and commits it", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "fcli-new-"));
  const post = await serve(t, home, { ...process.env, SOLOFACTORY_FACTORY_BIN: await fake(home) });
  assert.equal((await post("/api/projects", { name: "My App" })).status, 200);
  const dir = path.join(home, "projects", "my-app");
  await readFile(path.join(dir, ".factory", "config"));
  await assert.rejects(readFile(path.join(dir, ".solofactory", "jobs.json")));
  const { execFileSync } = await import("node:child_process");
  assert.match(execFileSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf8" }), /^factory: init$/m);
});

test("with no factory CLI, POST /api/projects makes nothing and says how to install", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "fcli-nocli-"));
  const post = await serve(t, home, { PATH: "" });
  const response = await post("/api/projects", { name: "My App" });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, "no-cli");
  assert.match(body.error, /BigFactory|INSTALL/);
  await assert.rejects(readFile(path.join(home, "projects", "my-app")), { code: "ENOENT" });
});

test("the 0.14.0 engine routes are gone from the server and the page", async (t) => {
  const { readdir } = await import("node:fs/promises");
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  for (const dir of ["src", "public"]) for (const name of await readdir(path.join(root, dir))) {
    if (!/\.(mjs|js|html)$/.test(name)) continue;
    const text = await readFile(path.join(root, dir, name), "utf8");
    assert.doesNotMatch(text, /\/api\/(jobs|board)\b/, `${dir}/${name} still names an engine route`);
  }
  const home = await mkdtemp(path.join(tmpdir(), "fcli-gone-"));
  const post = await serve(t, home, { PATH: "" });
  assert.equal((await post("/api/jobs", { brief: BRIEF })).status, 404);
});
