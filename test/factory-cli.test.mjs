import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkAction, checkItemId, factoryBoard, locateFactory, projectDir, run } from "../src/factory-cli.mjs";
import { createSoloFactoryServer } from "../src/server.mjs";

// A fake `factory`: echoes its argv as JSON, or plays a canned answer picked by FAKE_MODE.
async function fake(dir, name = "factory") {
  const file = path.join(dir, name);
  await writeFile(file, `#!/bin/sh
case "$FAKE_MODE" in
  refuse) echo '{"error": {"code": "needs-yes", "message": "say yes", "lines": ["a"]}}'; exit 4 ;;
  junk) echo 'Traceback: boom' >&2; exit 1 ;;
  nopython) echo 'env: python3: No such file or directory' >&2; exit 127 ;;
esac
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
