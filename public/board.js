// The BigFactory board (docs/bigfactory-frontend-spec.md §4). It shows what `factory status` returns and runs
// factory verbs through POST /api/factory/run. Gated verbs go without --yes; the CLI's needs-yes lines are shown
// word for word, and only a click on Yes reruns the same argv with --yes (spec §0). Errors pass through.
// Every value is set with textContent, never as HTML.
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
const badge = (text, warn) => el("span", { className: warn ? "badge warn" : "badge", textContent: text });
const button = (text, onclick, title) => el("button", { type: "button", textContent: text, onclick, title: title ?? "" });
const WHAT = { parked: "Parked", interrupted: "Gate interrupted", "afk-paused": "AFK paused", "afk-done": "AFK run finished" };

// ---------- running a verb ----------

const dlg = () => document.getElementById("dlg");
// Shows a title and lines; resolves true only on the Yes button.
function dialog(title, lines, yesLabel) {
  const d = dlg();
  d.replaceChildren(el("form", { method: "dialog" }, el("h3", { textContent: title }), ...lines.map((l) => (typeof l === "string" ? el("div", { textContent: l }) : l)),
    el("div", { className: "actions" }, yesLabel ? el("button", { type: "submit", value: "yes", className: "primary", textContent: yesLabel }) : null,
      el("button", { type: "submit", value: "no", textContent: yesLabel ? "No" : "Close" }))));
  d.returnValue = "";
  d.showModal();
  return new Promise((resolve) => d.addEventListener("close", () => resolve(d.returnValue === "yes"), { once: true }));
}
const pre = (text) => el("pre", { textContent: text });
const command = (argv) => `factory ${argv.map((a) => (/^[\w./:@=-]+$/.test(a) ? a : JSON.stringify(a))).join(" ")}`;

const post = (project, argv, yes) => call("/api/factory/run", { path: project.path, argv, yes });
async function call(url, payload) {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const body = await r.json();
    return r.ok ? body : { ok: false, error: { code: `http-${r.status}`, message: body.error ?? `The server answered ${r.status}.` } };
  } catch (e) { return { ok: false, error: { code: "unreachable", message: `SoloFactory is not reachable: ${e.message}` } }; }
}

// Runs one verb. `quiet` skips the success dialog (status reads). Returns the run result.
async function act(project, argv, { yes = false, kept = false, quiet = false } = {}) {
  const r = await post(project, argv, yes);
  if (!quiet || !r.ok) poll();
  if (r.ok) {
    if (!quiet) await dialog(`Done: ${command(argv)}`, [pre(JSON.stringify(r.data, null, 2).slice(0, 4000))]);
    return r;
  }
  const e = r.error ?? {};
  if (e.code === "needs-yes" && !yes) {
    if (await dialog(`${command(argv)} needs your yes`, [e.message, ...(e.files?.length ? [pre(e.files.join("\n"))] : [])], "Yes, run it")) return act(project, argv, { yes: true, kept });
    return r;
  }
  if (e.code === "needs-terminal") {
    await dialog("Run this in your terminal", [e.message, pre(`cd ${project.path}\n${command(argv)}`)]);
    return r;
  }
  // G2 (spec §5): AFK at Vibe needs the first keep. Offer it on main only, then show AFK's consent again; once.
  if (argv[0] === "afk" && argv[1] === "run" && e.code === "wrong-level" && !kept && project.branch === "main") {
    if (await dialog("AFK needs the first keep", [e.message, "Do the first keep now? It has its own yes, and then AFK asks again."], "Do the first keep")) {
      const keep = await act(project, ["promote", "vibe"], { quiet: true });
      if (keep.ok) return act(project, argv, { kept: true });
    }
    return r;
  }
  await dialog(`factory said ${e.code ?? "error"}${r.exit != null ? ` (exit ${r.exit})` : ""}`, [e.message ?? "No message.", ...(e.files?.length ? [pre(e.files.join("\n"))] : [])]);
  return r;
}

async function ask(title, label, value = "") {
  const input = el("input", { value, required: true });
  const ok = await dialog(title, [el("label", {}, label, input)], "OK");
  return ok && input.value.trim() ? input.value.trim() : null;
}

async function openReport(project) {
  const r = await act(project, ["afk", "report"], { quiet: true });
  if (!r.ok) return;
  const rep = r.data;
  const list = (head, rows) => [el("h4", { textContent: head }), ...(rows.length ? rows : ["nothing"]).map((t) => el("div", { textContent: `· ${t}` }))];
  await dialog(`AFK report ${rep.run_id ?? ""}`, [
    ...(rep.warning ? [el("div", { className: "problem", textContent: rep.warning })] : []),
    ...list("Decisions that need you", rep.decisions ?? []),
    ...list("Done", (rep.done ?? []).map((x) => `${x.id} ${x.title} (${x.commit})`)),
    ...list("Left", [...(rep.left ?? []).map((x) => `${x.id}: ${x.reason}${x.patch ? ` (patch: ${x.patch})` : ""}`), ...(rep.remaining ?? []).map((x) => `${x}: not started yet`)]),
    ...list("Final", [`stopped by: ${rep.stopped_by}`, `CI: ${rep.ci}`, ...["merge", "release", "publish"].filter((k) => rep[k]).map((k) => `${k}: ${rep[k]}`), `push: ${rep.push}`, `calls: ${rep.calls}, denials: ${rep.denials}, time: ${rep.time}`]),
    // These move main (MANUAL §7), so SoloFactory shows them and never runs them (spec §7).
    ...(rep.bring_home?.length ? [el("h4", { textContent: "Bring it home: run these yourself" }), pre(`cd ${project.path}\n${rep.bring_home.join("\n")}`)] : []),
  ]);
}

// ---------- the needs-you cards ----------

function needsButtons(project, n) {
  if (n.kind === "parked") return [
    button("Answer and resume", async () => { const note = await ask(`Answer for ${n.id}`, "Your answer "); if (note) act(project, ["backlog", "resume", n.id, "--note", note]); }),
    button("Ask advisor", () => act(project, ["advise", n.id])),
    button("Cancel item", () => act(project, ["backlog", "cancel", n.id]))];
  // why is "resume gate <event>"; the gate reruns from the start (--resume only resets a parked item's ladder).
  if (n.kind === "interrupted") {
    const event = (n.why ?? "").split(" ").pop();
    return [button(`Rerun ${event} gate`, () => act(project, ["gate", event, ...(n.id && n.id !== "-" ? ["--item", n.id] : [])]))];
  }
  if (n.kind === "afk-paused") return [button("Resume AFK", () => act(project, ["afk", "resume", n.id]))];
  if (n.kind === "afk-done") return [button("Open report", () => openReport(project))];
  return [];
}

function needsCard(project, n) {
  return el("div", { className: "card" },
    el("b", { textContent: `${WHAT[n.kind] ?? n.kind} · ${project.name}` }),
    n.id ? el("span", { className: "muted", textContent: ` ${n.id}` }) : null,
    n.branch ? el("span", { className: "muted", textContent: ` on ${n.branch}` }) : null,
    n.why ? el("div", { textContent: n.why }) : null,
    el("div", { className: "actions" }, ...needsButtons(project, n)));
}

// ---------- projects and the detail view ----------

function worktree(w) {
  return el("div", { className: "wt" },
    el("div", {}, el("code", { textContent: w.branch ?? "(detached)" }), badge(w.pace ?? "?"), w.afk ? badge(w.calls != null ? `AFK · ${w.calls} calls` : "AFK", true) : null),
    el("div", { className: "muted", textContent: [w.item, w.step].filter(Boolean).join(" · ") || "idle" }));
}

function projectRow(p) {
  const head = el("b", { textContent: p.name }, p.behind ? badge("behind its factory · sync to update", true) : null);
  const row = el("div", { className: p.path === selected ? "row selected" : "row", tabIndex: 0, onclick: () => select(p.path), onkeydown: (e) => e.key === "Enter" && select(p.path) }, head);
  const wts = p.status?.worktrees ?? [];
  if (p.error) row.append(el("div", { className: "problem", textContent: p.error.message ?? String(p.error) }));
  else row.append(...(wts.length ? wts.map(worktree) : [el("span", { className: "muted", textContent: "No worktrees" })]));
  return row;
}

function addForm(project) {
  const title = el("input", { placeholder: "What should it do?", required: true });
  const move = el("select", {}, ...["build", "fix", "tinker"].map((m) => el("option", { value: m, textContent: m })));
  const size = el("select", {}, el("option", { value: "", textContent: "size?" }), ...["S", "M", "L"].map((s) => el("option", { value: s, textContent: s })));
  const feature = el("input", { placeholder: "feature (optional)" });
  const after = el("input", { placeholder: "after, e.g. B-001 (optional)" });
  return el("form", { className: "add", onsubmit: (e) => {
    e.preventDefault();
    const argv = ["backlog", "add", title.value.trim(), "--move", move.value];
    if (size.value) argv.push("--size", size.value);
    if (feature.value.trim()) argv.push("--feature", feature.value.trim());
    if (after.value.trim()) argv.push("--after", after.value.trim());
    act(project, argv).then((r) => r.ok && (title.value = ""));
  } }, title, move, size, feature, after, el("button", { type: "submit", textContent: "Add to backlog" }));
}

function detail(project, st) {
  const dev = st.level === "dev";
  const p = { ...project, branch: st.branch };
  const item = (i, ...btns) => el("div", { className: "item" }, el("code", { textContent: i.id }), ` ${i.title ?? ""}`, ...[i.move, i.size, i.next_step].filter(Boolean).map((t) => badge(t)), ...btns);
  const section = (title, rows) => (rows.length ? [el("h4", { textContent: title }), ...rows] : []);
  const releaseFreeze = async () => { const v = await ask("Freeze a release", "Version (MAJOR.MINOR.PATCH) "); if (v) act(p, ["release", "freeze", "--version", v]); };
  return el("div", { className: "card" },
    el("b", { textContent: `${project.name} ` }), el("code", { textContent: st.line ?? "" }),
    el("div", { className: "muted", textContent: `on ${st.branch} · ${st.level} · ${st.target}` }),
    el("div", { className: "actions" },
      button("Start next item", () => act(p, ["backlog", "next", "--start"])),
      button("Try gate", () => act(p, ["gate", "try"])), button("Commit gate", () => act(p, ["gate", "commit"])),
      button("Pace: vibe", () => act(p, ["pace", "vibe"]), "tinker on the item at no gate"), button("Pace: up", () => act(p, ["pace", "up"])),
      st.snapshots != null ? button(`Snapshot (${st.snapshots})`, () => act(p, ["snapshot"])) : null,
      dev ? null : button("First keep", () => act(p, ["promote", "vibe"])),
      dev ? null : button("Promote to Dev", () => act(p, ["promote", "dev"])),
      dev ? button("Merge", () => act(p, ["merge"])) : null,
      dev ? button("Release: freeze", releaseFreeze) : null, dev ? button("Release: tag", () => act(p, ["release", "tag"])) : null,
      button("Publish", () => act(p, ["publish"]))),
    el("div", { className: "actions" }, el("span", { className: "muted", textContent: "AFK " }),
      button("Run", () => act(p, ["afk", "run"])), button("Pause", () => act(p, ["afk", "pause"])), button("Stop", () => act(p, ["afk", "stop"])),
      st.afk_report ? button("Open report", () => openReport(p)) : null),
    addForm(p),
    ...section("In flight", (st.in_flight ?? []).map((i) => item(i, button("Try", () => act(p, ["gate", "try", "--item", i.id])), button("Commit", () => act(p, ["gate", "commit", "--item", i.id])), button("Cancel", () => act(p, ["backlog", "cancel", i.id]))))),
    ...section("Parked", (st.parked ?? []).map((i) => item({ ...i, next_step: i.note || i.parked }, ...needsButtons(p, { kind: "parked", id: i.id })))),
    ...section("To do", (st.todo ?? []).map((i) => item(i, i.ready ? null : badge(`after ${i.after.join(", ")}`, true), button("Cancel", () => act(p, ["backlog", "cancel", i.id]))))),
    ...section("Features", (st.features ?? []).map((f) => el("div", { textContent: `${f.feature}: ${f.done}/${f.total}${f.next ? ` · next ${f.next}` : ""}` }))),
    ...section("Last gate", st.last_gate ? [el("div", { textContent: [st.last_gate.event, st.last_gate.result, st.last_gate.item].filter(Boolean).join(" · ") || JSON.stringify(st.last_gate) })] : []),
    ...section("Counts", Object.keys(st.counts ?? {}).length ? [el("div", { textContent: Object.entries(st.counts).map(([k, v]) => `${k} ${v}`).join(" · ") })] : []));
}

// ---------- SoloFactory 0.14.0 projects (spec §4c) ----------

// factory intake proposes items; only Yes adds them, from the same brief file. Shared with the interview page.
async function intake(payload, label) {
  if (working) return dialog("One at a time", [`${working} is still running.`]);
  working = `${label}: factory intake is reading the brief (a few minutes)`; render();
  const r = await call("/api/factory/intake", payload).finally(() => { working = null; });
  poll();
  if (!r.ok) return dialog(`factory intake said ${r.error?.code ?? "error"}`, [r.error?.message ?? "No message."]);
  const items = (r.data?.proposed ?? []).map((i) => el("div", { textContent: `${i.n}. ${i.title} (${i.size ?? "?"})${i.after?.length ? ` after ${i.after.join(", ")}` : ""}` }, ...(i.checks ?? []).map((c) => el("div", { className: "muted", textContent: `   check: ${c}` }))));
  if (!(await dialog(`${label}: ${items.length} item(s) proposed`, items.length ? items : ["Nothing proposed."], items.length ? "Yes, add them" : null))) return;
  const added = await call("/api/factory/intake", { ...payload, yes: true });
  poll();
  await dialog(added.ok ? "Added to the backlog" : `factory intake said ${added.error?.code ?? "error"}`, added.ok ? (added.data?.added ?? []).map((a) => `${a.id ?? ""} ${a.title ?? ""}`) : [added.error?.message ?? "No message."]);
}

async function migrate(o) {
  const r = await call("/api/factory/migrate", { path: o.path });
  const e = r.error ?? {};
  if (e.code !== "needs-yes") return dialog("Could not move it", [e.message ?? "No message."]);
  if (!(await dialog(`Move ${o.name} to BigFactory`, [e.message, pre(e.files.join("\n"))], "Yes, move it"))) return;
  const done = await call("/api/factory/migrate", { path: o.path, yes: true });
  poll();
  await dialog(done.ok ? `${o.name} is on BigFactory` : `factory init said ${done.error?.code ?? "error"}`, [done.ok ? "Review and commit the new files when you are ready. Its unfinished 0.14.0 runs can be re-added below." : done.error?.message ?? "No message."]);
}

function olderCard(o) {
  return el("div", { className: "card" },
    el("b", { textContent: o.name }), o.migrated ? badge("on BigFactory") : null,
    o.migrated ? null : el("div", { className: "actions" }, o.running
      ? el("span", { className: "muted", textContent: "A 0.14.0 run is running or queued here. Let it finish or stop it on the main page first." })
      : button("Move to BigFactory", () => migrate(o))),
    ...(o.unfinished ?? []).map((u) => el("div", { className: "item" }, el("code", { textContent: u.jobId }), ` ${u.title ?? ""}`, badge(u.state),
      o.migrated ? button("Re-add", () => intake({ path: o.path, jobId: u.jobId }, `Re-add ${u.title ?? u.jobId}`)) : null)));
}

// ---------- polling ----------

let board = null, selected = null, status = null, working = null;
function select(path) { selected = path; status = null; render(); poll(); }

function render() {
  const meta = document.getElementById("meta"), problem = document.getElementById("problem");
  const needs = document.getElementById("needs"), projects = document.getElementById("projects"), info = document.getElementById("detail");
  if (!board) return;
  meta.textContent = board.version ? `factory ${board.version} · updated ${new Date().toLocaleTimeString()}` : "factory CLI not reached";
  problem.replaceChildren(...(board.problem ? [el("div", { className: "problem", textContent: board.problem })] : []), ...(working ? [el("div", { className: "card", textContent: working })] : []));
  const cards = board.projects.flatMap((p) => (p.status?.needs_you ?? []).map((n) => needsCard(p, n)));
  needs.replaceChildren(...(cards.length ? cards : [el("div", { className: "muted", textContent: "Nothing is waiting on you." })]));
  projects.replaceChildren(...(board.projects.length ? board.projects.map(projectRow)
    : [el("div", { className: "muted", textContent: "No BigFactory projects yet. New projects start on BigFactory; move a 0.14.0 project below." })]));
  const older = board.older ?? [];
  document.getElementById("older").replaceChildren(...(older.length ? older.map(olderCard) : [el("div", { className: "muted", textContent: "No 0.14.0 projects left to move." })]));
  const project = board.projects.find((p) => p.path === selected);
  // Leave the detail alone while the user types in it; the next poll catches up.
  if (info.contains(document.activeElement) && document.activeElement.matches("input, select")) return;
  info.replaceChildren(...(!project ? [el("div", { className: "muted", textContent: "Pick a project to see its items and actions." })]
    : status?.ok ? [detail(project, status.data)] : status ? [el("div", { className: "problem", textContent: status.error?.message ?? "status failed" })] : [el("div", { className: "muted", textContent: "Loading…" })]));
}

async function poll() {
  if (document.hidden || dlg()?.open) return;
  try {
    const r = await fetch("/api/factory/board", { cache: "no-store" });
    board = r.ok ? await r.json() : { problem: `The server answered ${r.status}.`, projects: [] };
  } catch (e) { board = { problem: `SoloFactory is not reachable: ${e.message}`, projects: [] }; }
  const project = board.projects.find((p) => p.path === selected);
  status = project ? await post(project, ["status"], false) : null;
  render();
}
// ponytail: plain polling keeps the server stateless (spec §4); `status --watch` if it is measurably too slow.
poll();
setInterval(poll, 5000);
document.addEventListener("visibilitychange", poll);
