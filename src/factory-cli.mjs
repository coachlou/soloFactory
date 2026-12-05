// The one place that spawns BigFactory's `factory` CLI (docs/bigfactory-frontend-spec.md §1).
// The UI keeps no state of its own: it runs `factory <argv> --json`, shows what comes back and passes errors
// through. execFile, never a shell; stdout alone is parsed (runProcess merges it with stderr).
import { execFile } from "node:child_process";
import { access, constants, readdir, stat } from "node:fs/promises";
import path from "node:path";

// factory's exit codes: 0 ok, 1 gate fail, 2 usage, 3 infra, 4 refused, 75 usage limit.
export const ITEM_ID = /^B-[0-9]{3,}$/;

export function checkItemId(id) {
  if (!ITEM_ID.test(String(id))) throw new Error(`Not a backlog item id: ${id}`);
  return id;
}

async function isExecutable(file) {
  try { await access(file, constants.X_OK); return (await stat(file)).isFile(); } catch { return false; }
}

// SOLOFACTORY_FACTORY_BIN, then `factory` on PATH, then any project's stamped copy: `status --all` runs each
// project's own CLI, so one copy can scan the folder.
export async function locateFactory({ root, env = process.env } = {}) {
  if (env.SOLOFACTORY_FACTORY_BIN) return env.SOLOFACTORY_FACTORY_BIN;
  for (const dir of String(env.PATH ?? "").split(path.delimiter)) {
    if (dir && await isExecutable(path.join(dir, "factory"))) return path.join(dir, "factory");
  }
  if (root) for (const parent of ["projects", ""]) {
    for (const entry of await readdir(path.join(root, parent), { withFileTypes: true }).catch(() => [])) {
      const file = path.join(root, parent, entry.name, ".ailib", "factory", "factory");
      if (entry.isDirectory() && await isExecutable(file)) return file;
    }
  }
  return null;
}

const fail = (code, exit, message) => ({ ok: false, code, exit, error: { code, message } });

export function run(cwd, argv, { yes = false, bin, env = process.env, timeoutMs = 120_000 } = {}) {
  if (!bin) return Promise.resolve(fail("no-cli", 3, "The factory CLI was not found. Install BigFactory or set SOLOFACTORY_FACTORY_BIN."));
  if (!Array.isArray(argv) || argv.some((a) => typeof a !== "string")) throw new TypeError("argv must be an array of strings");
  const args = [...argv, "--json", ...(yes ? ["--yes"] : [])];
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error?.code === "ENOENT") return resolve(fail("no-cli", 3, `The factory CLI is not at ${bin}.`));
      if (error?.killed) return resolve(fail("timeout", 3, `factory ${argv.join(" ")} took longer than ${Math.round(timeoutMs / 1000)}s.`));
      const exit = error ? (typeof error.code === "number" ? error.code : 3) : 0;
      // /usr/bin/env exits 127 when the shebang's python3 is missing.
      if (exit === 127) return resolve(fail("no-python", 3, `Python 3 is needed to run the factory CLI. ${String(stderr).trim()}`.trim()));
      let data;
      try { data = JSON.parse(stdout); } catch {
        return resolve(fail("bad-output", exit || 3, String(stderr || stdout).trim().slice(0, 2000) || `factory exited ${exit} with no output.`));
      }
      if (data?.error) return resolve({ ok: false, code: data.error.code ?? "error", exit, error: data.error });
      resolve(exit === 0 ? { ok: true, code: "ok", exit, data } : { ok: false, code: "error", exit, error: { code: "error", message: `factory exited ${exit}.` }, data });
    });
  });
}

// The read-only board (spec §4): `status --all` over root/projects and root, the two places projects live.
// ponytail: one spawn per folder plus one per project on every poll; `status --watch` if polling is too slow.
export async function factoryBoard({ root, env = process.env } = {}) {
  const bin = await locateFactory({ root, env });
  if (!bin) return { ok: false, problem: "The factory CLI was not found. Install BigFactory (it needs Python 3.9 or newer) or set SOLOFACTORY_FACTORY_BIN, then start SoloFactory again. Your projects are not changed.", version: null, projects: [] };
  const folders = [];
  for (const folder of [path.join(root, "projects"), root]) if ((await stat(folder).catch(() => null))?.isDirectory()) folders.push(folder);
  const results = await Promise.all(folders.map((folder) => run(root, ["status", "--all", folder], { bin, env })));
  const bad = results.find((r) => !r.ok);
  return {
    ok: !bad,
    problem: bad ? `The factory CLI at ${bin} did not answer: ${bad.error.message}` : null,
    bin,
    version: results.find((r) => r.ok)?.data.version ?? null,
    projects: results.flatMap((r) => r.ok ? r.data.projects : []),
  };
}

// The verbs the board may run (spec §4 "Actions"). Not here on purpose: unlock (needs your terminal), init and sync
// (PR 3 and the CLI's own yes), lease/drive/home (internal), and the bring-home git lines (spec §7).
const ACTIONS = new Set(["status", "advise", "gate", "pace", "snapshot", "promote", "merge", "publish",
  "backlog add", "backlog next", "backlog resume", "backlog cancel", "release freeze", "release tag",
  "afk run", "afk stop", "afk pause", "afk resume", "afk report"]);
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// Throws on anything the board should never send. --yes is added by run() only, after the user's click.
export function checkAction(argv) {
  if (!Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== "string")) throw new Error("argv must be a non-empty array of strings");
  const verb = ACTIONS.has(argv[0]) ? argv[0] : `${argv[0]} ${argv[1]}`;
  if (!ACTIONS.has(verb)) throw new Error(`The board does not run factory ${verb}.`);
  if (argv.some((a) => a === "--yes" || a === "--json" || a === "--hook")) throw new Error("--yes, --json and --hook are added by SoloFactory, not sent.");
  if (verb === "advise") checkItemId(argv[1]);
  if (["backlog resume", "backlog cancel"].includes(verb)) checkItemId(argv[2]);
  if (verb === "afk resume" && !RUN_ID.test(argv[2] ?? "")) throw new Error(`Not an AFK run id: ${argv[2]}`);
  const item = argv.indexOf("--item");
  if (item >= 0) checkItemId(argv[item + 1]);
  return argv;
}

// A project the board listed: a folder directly in root or root/projects. Anything else is refused.
export async function projectDir(root, dir) {
  const full = path.resolve(String(dir ?? ""));
  const parent = path.dirname(full);
  if (!root || ![path.resolve(root), path.resolve(root, "projects")].includes(parent)) throw new Error("Not a project in this SoloFactory folder.");
  if (!(await stat(full).catch(() => null))?.isDirectory()) throw new Error("That project folder is gone.");
  return full;
}
