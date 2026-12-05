// The BigFactory board (docs/bigfactory-frontend-spec.md §4), read-only: it shows what
// `factory status --all` returns, via GET /api/factory/board. Actions come later (spec §6, PR 2).
// Every value is set with textContent, never as HTML.
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
const badge = (text, warn) => el("span", { className: warn ? "badge warn" : "badge", textContent: text });
const WHAT = { parked: "Parked", interrupted: "Gate interrupted", "afk-paused": "AFK paused", "afk-done": "AFK run finished" };

function needsCard(project, n) {
  return el("div", { className: "card" },
    el("b", { textContent: `${WHAT[n.kind] ?? n.kind} · ${project.name}` }),
    n.id ? el("span", { className: "muted", textContent: ` ${n.id}` }) : null,
    n.branch ? el("span", { className: "muted", textContent: ` on ${n.branch}` }) : null,
    n.why ? el("div", { textContent: n.why }) : null);
}

function worktree(w) {
  return el("div", { className: "wt" },
    el("div", {}, el("code", { textContent: w.branch ?? "(detached)" }), badge(w.pace ?? "?"), w.afk ? badge(w.calls != null ? `AFK · ${w.calls} calls` : "AFK", true) : null),
    el("div", { className: "muted", textContent: [w.item, w.step].filter(Boolean).join(" · ") || "idle" }));
}

function projectRow(p) {
  const head = el("b", { textContent: p.name }, p.behind ? badge("behind its factory · sync to update", true) : null);
  if (p.error) return el("div", { className: "row" }, head, el("div", { className: "problem", textContent: p.error.message ?? String(p.error) }));
  const wts = p.status?.worktrees ?? [];
  return el("div", { className: "row" }, head, ...(wts.length ? wts.map(worktree) : [el("span", { className: "muted", textContent: "No worktrees" })]));
}

let board = null;
function render() {
  const meta = document.getElementById("meta"), problem = document.getElementById("problem");
  const needs = document.getElementById("needs"), projects = document.getElementById("projects");
  if (!board) return;
  meta.textContent = board.version ? `factory ${board.version} · updated ${new Date().toLocaleTimeString()}` : "factory CLI not reached";
  problem.replaceChildren(...(board.problem ? [el("div", { className: "problem", textContent: board.problem })] : []));
  const cards = board.projects.flatMap((p) => (p.status?.needs_you ?? []).map((n) => needsCard(p, n)));
  needs.replaceChildren(...(cards.length ? cards : [el("div", { className: "muted", textContent: "Nothing is waiting on you." })]));
  projects.replaceChildren(...(board.projects.length ? board.projects.map(projectRow)
    : [el("div", { className: "muted", textContent: "No BigFactory projects yet. A project shows here once it has .factory/config (factory init). Projects from SoloFactory 0.14.0 stay on the main page." })]));
}

async function poll() {
  if (document.hidden) return;
  try {
    const r = await fetch("/api/factory/board", { cache: "no-store" });
    board = r.ok ? await r.json() : { problem: `The server answered ${r.status}.`, projects: [] };
  } catch (e) { board = { problem: `SoloFactory is not reachable: ${e.message}`, projects: [] }; }
  render();
}
// ponytail: plain polling keeps the server stateless (spec §4); `status --watch` if it is measurably too slow.
poll();
setInterval(poll, 5000);
document.addEventListener("visibilitychange", poll);
