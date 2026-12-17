// @ts-check
// HarnessV3-NewTask and the Start of proposal_ux §4.13, the page half: the board's rules as pure answers (what the bar
// draws, where the first request stands, where a value comes from, what Starts from says, what each card's head says,
// what a tool's chip holds, when two values are the same), the board drawn on the fake DOM (three questions, the first
// request, every card open in two stacks — one screen since the design pass of 10-24, UX5 — each change marked with ↺
// and one Undo all; every engine with every card, what it does not read greyed with why — D8; every control holds its
// change through the host, never a fetch), and the host's wiring pinned in
// the page's source — the board asks with the body the first send carries. The server half is in new-task.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { anatomy, standing, engineWords, environmentWords, markOf, fromWords, knowsWords, headWords, sameValue, toolsAfter, createStartBoard, PARTS } from "../src/ui/harness/conversation/start-board.js";
import { prettyModel } from "../src/ui/harness/lib/families.js";
import { fakeH, textOf, buttonsOf } from "./helpers/fake-dom.js";
import { poolChips } from "./helpers/views-io.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (/** @type {string} */ f) => readFileSync(join(ROOT, f), "utf8");

/** A draft-start answer as the server gives it (new-task.test.js pins the server's side of this shape). @param {any} [o] */
const answer = (o = {}) => ({
  cwd: "H:/proj",
  projectId: null,
  flat: { "context.strategy": "plain", "context.compaction.method": "summary", "context.compaction.thresholdPercent": 85, "loop.tools": null },
  sources: { "context.strategy": "global" },
  engine: { kind: "loop", model: "brain-model" },
  window: { tokens: 200000, source: "price card" },
  line: { percent: 85, tokens: 170000 },
  parts: [
    { id: "prompt", tokens: 3000 },
    { id: "instructions", tokens: 400 },
    { id: "skills", tokens: 120 },
    { id: "tools", tokens: 5000 },
    { id: "memory", tokens: 1650, upTo: true },
    { id: "message", tokens: 12 },
  ],
  loopFixed: 8520,
  instructions: { files: [{ file: "AGENTS.md", chars: 600, truncated: false }], missing: ["CLAUDE.md"], sessionChars: 0 },
  skills: { on: ["deploy", "lint"], list: [{ name: "deploy", description: "Ship a build" }, { name: "lint", description: "" }], triggered: ["deploy"], problems: [] },
  tools: { offered: ["read", "glob", "grep", "write", "edit", "bash", "agent", "ask", "plan"], off: ["bash_background"], memory: 0, recall: false, mcp: [] },
  memory: { global: true, autopilot: true, on: true, ready: true, briefing: 1200, recall: 450, tools: 0, knows: { memories: 3, dossier: 2 } },
  ...o,
});

/** Every node under `el` whose class list holds `cls`. @param {any} el @param {string} cls @returns {any[]} */
const allWith = (el, cls) => {
  /** @type {any[]} */
  const out = [];
  /** @param {any} n */
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (String(n.attrs?.class || "").split(/\s+/).includes(cls)) out.push(n);
    for (const k of n.kids || []) walk(k);
  };
  walk(el);
  return out;
};
const hidden = (/** @type {any} */ n) => n.classList.contains("hidden");

/**
 * The board on the fake DOM with a recording host; `menu` hears the menus it opens. Every card shows (UX5); `card("context")`
 * is the first request, which says what the Context card said.
 * @param {{ held?: Record<string, any>, chat?: any, models?: any[], menu?: (items: any[], o: any) => void,
 *   agents?: { cards: any[], asks: string[] }, agentName?: string, worksIn?: { control: any, line: any }, live?: boolean }} [o]
 */
const boardWith = (o = {}) => {
  /** @type {any[]} */
  const calls = [];
  const held = o.held || {};
  // `live`: what is set is held at once, as the page's host holds it (empty.js), before the board paints again.
  const io = {
    held: () => held,
    set: (/** @type {string} */ path, /** @type {any} */ value) => { calls.push(["set", path, value]); if (o.live) held[path] = value; },
    unset: (/** @type {string} */ path) => { calls.push(["unset", path]); if (o.live) delete held[path]; },
    permission: () => "edit",
    setPermission: (/** @type {string} */ id) => calls.push(["permission", id]),
    models: () => o.models ?? [{ id: "brain-model" }],
    mainModel: () => "brain-model",
    agentName: () => o.agentName || "",
    agents: () => o.agents || { cards: [], asks: [] },
    manageMcp: () => calls.push(["manageMcp"]),
    chat: () => o.chat || {},
    reset: () => calls.push(["reset"]),
    ...(o.worksIn ? { worksIn: o.worksIn } : {}),
  };
  const modelSelect = () => ({ el: fakeH("span", { class: "fake-model-select" }), set() {}, setModels() {} });
  const pools = poolChips();
  const board = createStartBoard(/** @type {any} */ (io), { h: /** @type {any} */ (fakeH), modelSelect: /** @type {any} */ (modelSelect), poolChip: /** @type {any} */ (pools.make), menu: /** @type {any} */ (o.menu) });
  const el = /** @type {any} */ (board.el);
  // The two stacks' cards, left then right.
  const cards = () => el.querySelector(".nt-grid").kids.flatMap((/** @type {any} */ s) => s.kids);
  const card = (/** @type {string} */ id) => (id === "context" ? el.querySelector(".nt-first") : cards().find((/** @type {any} */ c) => c.attrs["aria-label"] === id));
  return { board, calls, cards, card, pools, el };
};
/** The six cards, by their ids, in the stacks' order. */
const CARDS = ["tools", "memory", "skills", "compaction", "subagents", "instructions"];

// ---- the pure answers ------------------------------------------------------------------------------------------------

test("with no model to choose, the first request says no model can answer yet and links to the console's catalogue, in its own window (HarnessV3-Launch LD-D4)", () => {
  const { board, card } = boardWith({ models: [] });
  board.paint(answer({ engine: { kind: "none", model: null, why: "no model chosen yet" } }));
  const ctx = card("context");
  // (fails before: yes — it said "Nothing would answer yet — no model chosen yet", with no way to get one)
  assert.match(textOf(ctx), /\|No model can answer yet: connect one in the console\. \|Connect a model/);
  /** @type {any[]} */
  const links = [];
  const walk = (/** @type {any} */ n) => { if (n && typeof n === "object") { if (n.tag === "a") links.push(n); for (const k of n.kids || []) walk(k); } };
  walk(ctx);
  assert.deepEqual(links.map((a) => [a.attrs.href, a.attrs.target, textOf(a)]), [["/ui/?add=1#destinations", "filament-console", "Connect a model"]]);
  const withModel = boardWith();
  withModel.board.paint(answer({ engine: { kind: "none", model: null, why: "no model chosen yet" } }));
  assert.match(textOf(withModel.card("context")), /Nothing would answer yet — no model chosen yet/, "a model to choose: the server's why");
});

test("anatomy: the parts that weigh something, in the bar's order, memory's as a ceiling; an unknown part is never drawn", () => {
  const rows = anatomy(answer({ parts: [...answer().parts, { id: "mystery", tokens: 99 }] }));
  assert.deepEqual(rows.map((r) => r.id), ["prompt", "instructions", "skills", "tools", "memory", "message"]);
  assert.equal(rows.find((r) => r.id === "memory")?.upTo, true);
  assert.equal(rows.find((r) => r.id === "tools")?.upTo, false);
  assert.equal(rows.find((r) => r.id === "message")?.color, PARTS.message.color);
  assert.deepEqual(anatomy(null), []);
});

test("standing: the total over the window and the line — orange past the line (no history to compact yet), red past the window, quiet without a window", () => {
  const base = standing(answer());
  assert.equal(base.total, 3000 + 400 + 120 + 5000 + 1650 + 12);
  assert.deepEqual([base.window, base.line, base.percent, base.tone], [200000, 170000, 85, ""]);
  const at = (/** @type {number} */ msg) => standing(answer({ parts: [{ id: "message", tokens: msg }] })).tone;
  assert.equal(at(169999), "");
  assert.equal(at(170000), "warn", "at the line is past it: the first reply would compact nothing");
  assert.equal(at(200000), "error", "a first request as big as the window is refused");
  assert.equal(standing(answer({ window: { tokens: 0 }, parts: [{ id: "message", tokens: 9e9 }] })).tone, "", "an unknown window makes no claim");
});

test("engineWords: one sentence per engine — the loop's first request, a coding agent's own context, plain chat, nothing yet", () => {
  assert.match(engineWords({ kind: "loop", model: "m" }), /agent loop runs this chat/);
  assert.match(engineWords({ kind: "agent", model: "agent/claude" }), /agent\/claude is a coding agent: it builds its own context/);
  assert.match(engineWords({ kind: "model", model: "m" }), /plain chat/);
  assert.match(engineWords({ kind: "none", why: "no route matches x" }), /Nothing would answer yet — no route matches x/);
  assert.match(engineWords(null), /Choose a model/);
});

test("markOf (NT-D2): a held change, the project's — and nothing for the dashboard's own value or the default", () => {
  const d = answer({ sources: { a: "session", b: "project", c: "global", e: "default" } });
  assert.equal(markOf("a", d, {}), "changed here", "a session knob is this chat's own");
  assert.equal(markOf("b", d, { b: 1 }), "changed here", "a held change outranks the project's value");
  assert.equal(markOf("b", d, {}), "this project");
  assert.equal(markOf("c", d, {}), "");
  assert.equal(markOf("e", d, {}), "");
});

// (fails before: yes — U5 phase 6: the head said "Starts from your defaults" beside a Start from… button; the owner's of
// 11-07: there are no presets, so the start comes from your defaults alone)
test("fromWords: where the start comes from — your defaults for the folder's project", () => {
  assert.equal(fromWords(answer()), "Your defaults for proj.");
  assert.equal(fromWords(answer({ cwd: null })), "Your defaults.");
  // (fails before: yes — the owner's of 10-31: a worktree's Start said "Your defaults for app-space", where the defaults
  // are its project's)
  assert.equal(fromWords(answer({ cwd: "H:\\w\\proj-space", projectName: "proj" })), "Your defaults for proj.", "a worktree: its project's");
  assert.equal(fromWords(answer({ outside: true, projectName: "Everything" })), "Your defaults, outside any project.", "no folder chosen: the chat works in Everything");
});

// (fails before: yes — outside a project the card said "Knows 0 memories about this project", the count of
// Everything's own alone, while the chat draws on what holds everywhere, and recall reaches every project's)
test("knowsWords: a project's memories and its dossier; outside a project, what holds everywhere and what earlier chats there left", () => {
  const knows = (/** @type {any} */ k, o = {}) => knowsWords(answer({ memory: { ...answer().memory, knows: k }, ...o }));
  assert.equal(knows({ memories: 3, dossier: 2 }), "Knows 3 memories about this project, and opens with its dossier (v2)");
  assert.equal(knows({ memories: 1, dossier: null }), "Knows 1 memory about this project");
  const outside = { outside: true, projectName: "Everything" };
  assert.equal(knows({ memories: 0, dossier: null, everywhere: 4 }, outside), "Knows 4 memories that hold everywhere. Your projects' memories join where your messages touch them.");
  assert.equal(knows({ memories: 2, dossier: null, everywhere: 1 }, outside), "Knows 1 memory that holds everywhere, and 2 from earlier chats outside a project. Your projects' memories join where your messages touch them.");
  assert.equal(knows({ memories: 0, dossier: null, everywhere: 0 }, outside), "Knows 0 memories that hold everywhere. Your projects' memories join where your messages touch them.");
  assert.equal(knowsWords(answer({ memory: { ...answer().memory, out: "kept out in Memory settings" } })), null, "a chat Memory settings leave out says no such thing");
  assert.equal(knows(null), null);
  // The card's head counts the same memories.
  assert.equal(headWords(answer({ ...outside, memory: { ...answer().memory, knows: { memories: 2, dossier: null, everywhere: 1 } } }), { permission: "edit", main: "m", held: {} }).memory.value, "On · 3 memories");
  assert.equal(headWords(answer({ memory: { ...answer().memory, knows: { memories: 2, dossier: null, everywhere: 9 } } }), { permission: "edit", main: "m", held: {} }).memory.value, "On · 2 memories", "in a project, its own alone");
});

// (fails before: a tool switched back on was dropped from the held object, and a tool your defaults switched off stayed off)
test("toolsAfter: a chip flips its own name and keeps the rest — on is set true, not dropped, so the held object outranks your defaults' false", () => {
  assert.deepEqual(toolsAfter(null, "bash", false), { bash: false });
  assert.deepEqual(toolsAfter({ bash: false, write: false }, "bash", true), { bash: true, write: false });
  assert.deepEqual(toolsAfter({ bash: false }, "bash", true), { bash: true }, "the start's off is overridden, not inherited again");
  assert.deepEqual(toolsAfter("junk", "edit", false), { edit: false });
});

// ---- the board on the fake DOM ---------------------------------------------------------------------------------------

// (fails before: yes — the design pass of 10-24, UX5: seven tiles over the cards, the cards shown on Show all cards, the
// first request at the foot under all of them)
test("the loop's board: the questions, then the first request with the Context card's words, then six cards in two stacks, every one painted", () => {
  const { board, card, cards, el } = boardWith();
  board.paint(answer());
  assert.deepEqual(el.kids.map((/** @type {any} */ k) => k.attrs.class.split(" ")[0]), ["nt-ask", "nt-first", "nt-grid"], "no tiles, no Show all cards");
  assert.deepEqual(el.querySelector(".nt-grid").kids.map((/** @type {any} */ s) => s.kids.map((/** @type {any} */ c) => c.attrs["aria-label"])), [["tools", "memory", "skills"], ["compaction", "subagents", "instructions"]]);
  assert.equal(cards().filter(hidden).length, 0);
  assert.ok(cards().every((/** @type {any} */ c) => c.kids.length > 0), "every card painted");
  const first = el.querySelector(".nt-first");
  assert.match(textOf(first), /^The first request\|what Brain Model will get with your message — it grows as you type\|10\.2K\| of 200K\|compacts at 170K · 85%\|/);
  assert.match(textOf(first), /Filament's agent loop runs this chat — this is its first request\./, "who builds it, as the Context card said");
  assert.equal(allWith(first, "is-hatch").length, 1, "memory's share is a ceiling, drawn striped");
  assert.match(String(allWith(first, "inst-stack-notch")[0]?.attrs.style), /left:85%/);
  assert.match(textOf(first), /Memory up to 1\.6K/);
  assert.match(textOf(card("memory")), /Knows 3 memories about this project, and opens with its dossier \(v2\)/);
  assert.match(textOf(card("skills")), /deploy\|Your message names it: the agent loads it as it needs it\|lint/);
  assert.match(textOf(card("instructions")), /AGENTS\.md\|600 characters/);
  assert.match(textOf(card("instructions")), /Looked for, not found: CLAUDE\.md/);
  assert.match(textOf(card("compaction")), /^Compaction\|How room is made when the chat is full\|/, "the card says how room is made, not how earlier turns are sent: every turn goes whole");
  assert.doesNotMatch(textOf(card("compaction")), /Sent as/);
});

// (fails before: yes — U5 phase 6, D8: another engine's board hid the cards it does not read, three for plain chat and
// two for a coding agent, and nothing said what Filament adds to it)
test("every engine has every card (D8): what it does not read is greyed under the line that says why, out of reach; the rest works", () => {
  const { board, cards, card, el, calls } = boardWith({ agentName: "Claude Code" });
  const dimOf = (/** @type {string} */ id) => allWith(card(id), "nt-dim");
  board.paint(answer({ engine: { kind: "agent", model: "agent/claude" }, tools: { offered: [], off: ["artifact"], adds: ["browser", "show_visual", "flow"], hands: "own", memory: 6, recall: false, mcp: ["github"] }, instructions: { files: [], missing: [], sessionChars: 0 }, skills: { on: [], list: [], triggered: [], problems: [] } }));
  assert.equal(cards().filter(hidden).length, 0, "all six");
  // Tools: its permission and what Filament adds work; the loop's switches that do not reach it are greyed with why.
  const tools = card("tools");
  assert.match(textOf(tools), /^Tools\|Claude Code's own, and what Filament adds\|Claude Code's own\|Permission mode/);
  // (fails before: yes — the owner's look of 10-24: every one of the loop's switches was greyed, the browser,
  // pictures, artifacts and flows among them, though each reaches Claude Code over Filament's MCP server)
  assert.equal(allWith(tools, "nt-card-tag")[0].classList.contains("is-dim"), false, "what Filament adds works: the head is not greyed");
  assert.match(textOf(tools), /From Filament\|Browser\|Pictures\|Artifacts\|Workflows\|Filament's agent tool comes with every chat\.\|Plus memory's 6 tools\.\|Connectors\|github/);
  const live = allWith(tools, "nt-chip").filter((/** @type {any} */ c) => c.attrs.role === "switch");
  assert.deepEqual(live.map((/** @type {any} */ c) => [c.attrs["data-tool"], c.attrs["aria-checked"]]), [["browser", "true"], ["show_visual", "true"], ["artifact", "false"], ["flow", "true"]], "no Space chip: the chat has no project's");
  live[1].dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { show_visual: false }]);
  live[2].dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { artifact: true }]);
  live[0].dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "plugins.browser", false], "the browser rides its plugin switch, as the loop's does");
  assert.match(textOf(tools), /Files, commands, the web's fetch and search, questions and plans: Claude Code's own tools, so the loop's switches for these don't reach it\./);
  assert.deepEqual([dimOf("tools").length, dimOf("tools")[0].attrs.inert, dimOf("tools")[0].attrs["aria-disabled"]], [1, "", "true"]);
  assert.match(textOf(dimOf("tools")[0]), /^Files\|Read\|Find files\|Search text\|Language servers\|Write\|Edit\|Shell\|.*\|Agents\|Ask you\|Plan\|Reader\|Web\|Fetch a page\|Web search$/, "its own to do, by family; nothing it is handed");
  assert.equal(allWith(dimOf("tools")[0], "inst-seg").length, 0, "the permission mode is not greyed: it reaches the agent");
  // Its client bridge native: Filament's six hands do its files and commands, and the card says so.
  board.paint(answer({ engine: { kind: "agent", model: "agent/claude" }, tools: { offered: [], off: [], adds: [], hands: "native", memory: 0, recall: false, mcp: [] } }));
  assert.match(textOf(card("tools")), /Files and commands: Filament's Read, Write, Edit, Bash, Glob and Grep, in place of Claude Code's own \(its client bridge is native\)/);
  // Skills reach it through Filament's skill tool (HarnessV4_Skills_Plan S1-1), and the instruction files and the box
  // in its context (the parity plan's k5): nothing greyed; the files it reads itself named so.
  // (fails before: yes — the instruction files were greyed and the box off, said to ride the loop's prompt alone)
  assert.match(textOf(card("skills")), /Claude Code loads these with Filament's skill tool, and the skills of its own folders with its own\./);
  assert.equal(dimOf("skills").length, 0, "nothing of the card is greyed for a coding agent");
  board.paint(answer({ engine: { kind: "agent", model: "agent/claude" }, instructions: { files: [{ file: "AGENTS.md", chars: 1200, truncated: false }], missing: [], sessionChars: 0, theirs: ["CLAUDE.md"] } }));
  assert.equal(dimOf("instructions").length, 0);
  assert.match(textOf(card("instructions")), /CLAUDE\.md\|Claude Code reads it itself\|AGENTS\.md\|1,200 characters/);
  const box = allWith(card("instructions"), "nt-extra")[0];
  assert.equal(box.disabled, false);
  assert.doesNotMatch(textOf(card("instructions")), /rides Filament's loop's prompt/);
  // Compaction: its own way.
  assert.match(textOf(card("compaction")), /Makes room by\|.*\|Suggested/);
  assert.match(textOf(card("context")), /agent\/claude is a coding agent/);
  // Plain chat: tools, the agents on the side, skills and instructions greyed; memory and compaction work.
  board.paint(answer({ engine: { kind: "model", model: "plain-model" } }));
  assert.equal(cards().filter(hidden).length, 0);
  for (const id of ["tools", "subagents", "skills", "instructions"]) assert.equal(dimOf(id).length, 1, id);
  for (const id of ["memory", "compaction", "context"]) assert.equal(dimOf(id).length, 0, id);
  assert.match(textOf(card("tools")), /Filament's agent loop does not run plain-model: the turns go to it as plain chat\./);
  // Back on the loop, nothing is greyed and the box takes words again.
  board.paint(answer());
  assert.equal(CARDS.map((id) => dimOf(id).length).join(""), "000000");
  assert.equal(allWith(card("instructions"), "nt-extra")[0].disabled, false);
  assert.equal(el.querySelector(".nt-extra-why").classList.contains("hidden"), true);
});

// (fails before: yes — the owner's of 12-17: no switch to start a chat without its instruction files, a 35K-token
// CLAUDE.md riding every request) On by default; off is held as the chat's change, the card says none is read, and a
// coding agent's files it cannot skip are named.
test("the Instructions card's switch: on by default, off held as one change; off, none read, and what an agent still reads itself named", () => {
  const { board, calls, card } = boardWith({ agentName: "Codex" });
  board.paint(answer());
  const load = () => allWith(card("instructions"), "ios-switch").find((/** @type {any} */ s) => s.attrs["aria-label"] === "Read instruction files");
  assert.equal(load()?.checked, true);
  load().dispatch("change", { target: { checked: false } });
  assert.deepEqual(calls.at(-1), ["set", "instructions.load", false]);
  board.paint(answer({ flat: { ...answer().flat, "instructions.load": false }, instructions: { files: [], missing: [], sessionChars: 0, off: true } }));
  assert.equal(load()?.checked, false);
  assert.match(textOf(card("instructions")), /None is read\./);
  assert.doesNotMatch(textOf(card("instructions")), /Folders below/);
  board.paint(answer({ engine: { kind: "agent", model: "cx/gpt" }, flat: { ...answer().flat, "instructions.load": false }, instructions: { files: [], missing: [], sessionChars: 0, theirs: ["~/.codex/AGENTS.md"], off: true } }));
  assert.match(textOf(card("instructions")), /Codex still reads ~\/\.codex\/AGENTS\.md itself: it has no way to start without it\./);
});

test("the cards hold, never write: a tool's chip, memory's switch and the permission each go to the host as one held change", () => {
  const { board, calls, card } = boardWith();
  board.paint(answer());
  // A chip by its tool's own name; its face in plain words, the name in its title (the design pass of 10-24).
  const chip = (/** @type {string} */ name) => allWith(card("tools"), "nt-chip").find((/** @type {any} */ c) => c.attrs["data-tool"] === name);
  assert.deepEqual([chip("bash").kids[0], chip("bash").attrs.title], ["Commands", "Commands (bash): offered — click to switch it off for this chat"]);
  assert.deepEqual([chip("bash_background").kids[0], chip("bash_background").attrs.title], ["Background commands", "Background commands (bash_background): off — click to offer it"]);
  assert.equal(chip("bash").classList.contains("is-on"), true);
  chip("bash").dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { bash: false }]);
  assert.equal(chip("bash_background").classList.contains("is-on"), false, "a tool the start switched off shows off");
  chip("bash_background").dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { bash_background: true }]);
  assert.equal(chip("delegate_read"), undefined, "a tool this task cannot offer (no reader model) has no chip");
  // A web hand rides its plugin switch.
  chip("web_search").dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "plugins.web.search", true]);
  // The space tool's chip stands where the turn offers it, once the project's Space is in use (proposal_ux §4.14).
  assert.equal(chip("space"), undefined, "a project whose Space is not in use: no chip");
  board.paint(answer({ tools: { ...answer().tools, offered: [...answer().tools.offered, "space"] } }));
  assert.equal(chip("space").classList.contains("is-on"), true);
  chip("space").dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { space: false }]);

  const memSwitch = allWith(card("memory"), "ios-switch")[0];
  memSwitch.dispatch("change", { target: { checked: false } });
  assert.deepEqual(calls.pop(), ["set", "memory.enabled", false]);

  const seg = allWith(card("tools"), "inst-seg")[0];
  assert.deepEqual(seg.kids.map((/** @type {any} */ b) => b.kids[0]), ["Read-only", "Ask", "Edit", "Full"], "least free to most");
  assert.equal(seg.kids[2].classList.contains("is-on"), true, "the composer's mode is the chosen one");
  seg.kids[3].dispatch("click");
  assert.deepEqual(calls.pop(), ["permission", "auto"]);
});

// (fails before: yes — come_back had no chip: the chat's switch for coming back later was out of the person's reach)
test("Come back later (the Designer's of 10-27): its chip where the turn offers it, on by default; a press switches it off for this chat; a coding agent's from Filament", () => {
  const { board, calls, card } = boardWith();
  const chip = () => allWith(card("tools"), "nt-chip").find((/** @type {any} */ c) => c.attrs["data-tool"] === "come_back");
  board.paint(answer());
  assert.equal(chip(), undefined, "a start that does not offer it (a lead's chat) has no chip");
  board.paint(answer({ tools: { ...answer().tools, offered: [...answer().tools.offered, "come_back"] } }));
  assert.deepEqual([chip().kids[0], chip().attrs.title, chip().attrs["aria-checked"]], ["Come back later", "Come back later (come_back): offered — click to switch it off for this chat", "true"]);
  assert.match(textOf(card("tools")), /\|Come back later\|Come back later$/, "a family of its own, last");
  chip().dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { come_back: false }]);
  board.paint(answer({ tools: { ...answer().tools, off: ["come_back"] } }));
  assert.equal(chip().attrs["aria-checked"], "false", "switched off, it shows off");
  // (fails before: yes — x50: a coding agent's come-back is Filament's, on the chat's own switch, never a tool of its own)
  const coder = (/** @type {string[]} */ adds, /** @type {string[]} */ off = []) => board.paint(answer({ engine: { kind: "agent", model: "agent/claude" }, tools: { offered: [], off, adds, hands: "own", memory: 0, recall: false, mcp: [] } }));
  coder(["come_back"]);
  assert.match(textOf(card("tools")), /From Filament\|Browser\|Come back later\|Filament's agent tool/, "among what Filament adds");
  assert.equal(chip().attrs["aria-checked"], "true");
  chip().dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { come_back: false }]);
  coder([], ["come_back"]);
  assert.equal(chip().attrs["aria-checked"], "false", "switched off for this chat, it shows off");
  assert.equal(textOf(card("tools")).match(/Come back later/g)?.length, 1, "never a tool of its own beside it");
});

// (fails before: yes — the card had "A memory brief", a switch that sent sub-agents out without memory's brief; the
// owner's of 11-09: "memory system is core", so every sub-agent gets it where the chat's memory is on)
test("the sub-agents card has no switch for memory's brief: whatever an old chat holds, no row says it", () => {
  const { board, card } = boardWith();
  board.paint(answer({ flat: { ...answer().flat, "subagents.memory": false } }));
  assert.equal(allWith(card("subagents"), "ios-switch").find((/** @type {any} */ s) => s.attrs["aria-label"] === "A memory brief"), undefined);
  assert.doesNotMatch(textOf(card("subagents")), /memory brief|Rules, dossier and pitfalls/i);
});

// (fails before: yes — the owner's word of 10-31: a sub-agent handed the chat takes on its view, and one handed its task
// alone answers apart; the card had a "Carry earlier turns as" row that set what every sub-agent of the chat saw)
test("the sub-agents card sets no view of the chat for them: each sees its task alone, unless its launch hands it more", () => {
  const { board, card } = boardWith();
  board.paint(answer());
  const text = textOf(card("subagents"));
  assert.ok(!text.includes("Carry earlier turns as"), text);
  assert.ok(!text.includes("What they see"));
  assert.equal(wordsOf(answer()).subagents.sub, "each sees its task alone", "the tile says so");
});

// (fails before: yes — U5 phase 6: the head was one sentence over the cards, with Start from… and Reset beside it;
// the design pass of 10-24, UX5: "2 changes held for this chat." and a Reset link)
test("Starts from: the chip, where the start comes from, how many changes are held and one Undo all, and a failed answer said in words — before any answer too", () => {
  const quiet = boardWith();
  quiet.board.paint(answer());
  const row = (/** @type {any} */ b) => b.el.querySelector(".nt-from");
  assert.equal(textOf(row(quiet)), "Starts from|your settings, then what you change below|Your defaults for proj.|Nothing starts until you send · a row you change shows a dot and ↺");
  assert.equal(buttonsOf(quiet.el.querySelector(".nt-undo-all")).length, 0, "nothing held: nothing to undo");

  const busy = boardWith({ held: { "memory.enabled": false, "context.strategy": "rolling" } });
  busy.board.paint(answer());
  const all = busy.el.querySelector(".nt-undo-all");
  assert.equal(textOf(row(busy)), "Starts from|your settings, then what you change below|Your defaults for proj.|2 changed for this chat");
  assert.deepEqual(buttonsOf(all).map((x) => [x.attrs["aria-label"], x.attrs.title]), [["Undo all", "Undo all: drop every change you made for this chat"]]);
  buttonsOf(all)[0].dispatch("click");
  assert.deepEqual(busy.calls.pop(), ["reset"]);

  busy.board.pending(true);
  assert.equal(busy.el.classList.contains("is-pending"), true);
  busy.board.failed("the folder is gone");
  assert.equal(busy.el.classList.contains("is-pending"), false);
  assert.equal(textOf(busy.el.querySelector(".nt-status")), "the folder is gone");
  busy.board.paint(answer());
  assert.equal(textOf(busy.el.querySelector(".nt-status")), "", "the next answer clears it");

  // Before its first answer the board stands with its questions alone, and says why it has no figures.
  const early = boardWith();
  assert.equal(early.el.classList.contains("is-blank"), true);
  early.board.failed("the server is gone");
  assert.equal(textOf(early.el.querySelector(".nt-status")), "the server is gone");
  early.board.paint(answer());
  assert.equal(early.el.classList.contains("is-blank"), false);
});

test("the Instructions card's box: held after a pause, dropped when emptied, and shown from the held text across paints", async () => {
  const { board, calls, card } = boardWith({ held: { "instructions.session": "Be brief." } });
  board.paint(answer());
  const box = allWith(card("instructions"), "nt-extra")[0];
  assert.equal(box.value, "Be brief.", "the held text, not the start's");
  box.value = "  Always cite the file.  ";
  box.dispatch("input");
  assert.equal(calls.length, 0, "held after a pause, not on every key");
  await new Promise((r) => setTimeout(r, 350));
  assert.deepEqual(calls.pop(), ["set", "instructions.session", "Always cite the file."]);
  box.value = "   ";
  box.dispatch("input");
  await new Promise((r) => setTimeout(r, 350));
  assert.deepEqual(calls.pop(), ["unset", "instructions.session"]);
  board.paint(answer());
  assert.equal(allWith(card("instructions"), "nt-extra")[0], box, "the same box survives a paint (the caret is never lost)");
});

// (fails before: the drive's coding-agent board filled a window-less bar)
test("another engine's context is Filament's side only, said so; no window notches no line; a coding agent's memory is any engine's", () => {
  const { board, card, el } = boardWith({ agentName: "Coder" });
  board.paint(answer({ engine: { kind: "agent", model: "coder-one" }, parts: [{ id: "message", tokens: 40 }] }));
  assert.match(textOf(el.querySelector(".nt-first-head")), /^The first request\|what Filament adds to Coder's own — it grows as you type\|40\| of 200K\|compacts at 170K · 85%$/);
  assert.match(textOf(card("context")), /coder-one is a coding agent: it builds its own context/);
  assert.match(textOf(card("memory")), /What it will remember and recall/, "memory hands a coding agent what it hands any engine (AC4-2)");
  board.paint(answer({ window: { tokens: null }, line: { percent: 85, tokens: null } }));
  assert.match(textOf(card("context")), /This model's window is not known/);
  assert.equal(textOf(el.querySelector(".nt-first-line")), "", "no window: no line said");
  const first = el.querySelector(".nt-first");
  assert.equal(allWith(first, "inst-stack-notch").length, 0, "no window: no line to notch, the parts share the bar");
  assert.match(textOf(first), /Filament's agent prompt 3K/, "the legend still says the parts");
  assert.match(textOf(first), /This model's window is not known — set it on the Upstreams page\./);
});

test("the first request's tone: past the line it is orange in words, past the window red, and MCP servers are named, not guessed", () => {
  const { board, card, el } = boardWith();
  board.paint(answer({ parts: [{ id: "prompt", tokens: 180000 }], tools: { ...answer().tools, mcp: ["github", "linear"] } }));
  assert.equal(el.querySelector(".nt-first-fig").classList.contains("is-warn"), true);
  assert.match(textOf(card("context")), /Past the compaction line before any history/);
  assert.match(textOf(card("context")), /Plus the tools of github, linear — counted once they connect on the first turn/);
  board.paint(answer({ parts: [{ id: "prompt", tokens: 250000 }] }));
  assert.equal(el.querySelector(".nt-first-fig").classList.contains("is-error"), true);
  assert.match(textOf(card("context")), /Bigger than the window: the model would refuse it/);
});

// (fails before: yes — the Tools card named the servers in one line, with no test and no way to the list)
test("HC-26: the Tools card lists the connectors the task starts with, each dotted by its last test, and goes to Library › Plugins & Connectors", () => {
  const { board, card, calls } = boardWith();
  board.paint(answer({ tools: { ...answer().tools, mcp: ["github", "linear", "fs"], mcpTests: { github: { ok: true, words: "2 tools: 1 only read" }, linear: { ok: false, words: "The server refused: 401. Check the Authorization header." }, fs: null } } }));
  const chips = allWith(card("tools"), "nt-mcp");
  assert.deepEqual(chips.map((c) => textOf(c)), ["github", "linear", "fs"]);
  assert.deepEqual(chips.map((c) => allWith(c, "nt-mcp-dot")[0].attrs.class), ["nt-mcp-dot is-ok", "nt-mcp-dot is-bad", "nt-mcp-dot"]);
  assert.deepEqual(chips.map((c) => c.attrs.title), ["github: 2 tools: 1 only read", "linear: failed — The server refused: 401. Check the Authorization header.", "fs: not tested — Library › Plugins & Connectors tests it"]);
  assert.match(textOf(card("tools")), /Connectors\|github\|linear\|fs\|Connected on the first turn\.\|Connectors in the Library/);
  buttonsOf(card("tools")).find((b) => textOf(b) === "Connectors in the Library").dispatch("click");
  assert.deepEqual(calls.at(-1), ["manageMcp"]);
  board.paint(answer());
  assert.equal(allWith(card("tools"), "nt-mcp").length, 0, "no server: no section");
});

test("environmentWords and the first request (HarnessV3-SystemPrompt): where the prompt says the agent runs, in one line; nothing when the loop sends no section", () => {
  const env = { system: "Windows 11 Pro", shell: "cmd.exe", zone: "Europe/London", git: "main" };
  assert.equal(environmentWords(env), "Its prompt says where it runs: Windows 11 Pro · cmd.exe for commands · Europe/London · git main.");
  assert.equal(environmentWords({ ...env, git: null }), "Its prompt says where it runs: Windows 11 Pro · cmd.exe for commands · Europe/London · not a git repository.");
  assert.equal(environmentWords(null), null);
  const { board, card } = boardWith();
  board.paint(answer({ environment: env }));
  assert.match(textOf(card("context")), /Its prompt says where it runs: Windows 11 Pro · cmd\.exe for commands · Europe\/London · git main\./);
  board.paint(answer());
  assert.doesNotMatch(textOf(card("context")), /Its prompt says where it runs/);
});

// (fails before: yes — HarnessV3-AtHome AH-D3: the foot linked "All settings" and Start from… offered "All settings…",
// both opening the Customize this start dialog over every knob)
// (and the owner's of 11-07: there are no presets, so Starts from is words and an Undo all, no menu)
test("no door to a settings dialog (AH-D3): nothing starts until you send, said once, and Starts from offers no presets", () => {
  /** @type {any[][]} */
  const menus = [];
  const { board, el } = boardWith({ menu: (items) => menus.push(items) });
  board.paint(answer());
  assert.doesNotMatch(textOf(el), /All settings|[Pp]reset/);
  assert.equal(textOf(el).match(/Nothing starts until you send/gi)?.length, 1, "said once, beside Starts from");
  assert.equal(el.querySelector(".nt-from-chip"), null, "no Start from… chip");
  assert.equal(menus.length, 0);
});

// (fails before: yes — HarnessV4_Skills_Plan S1-6: the card had one master switch over a list of folders, and the
// abilities under it; a skill could not be turned off for one chat)
test("the Skills card: a switch for each skill on here — off holds it off for this chat alone, on again drops that; none on says where to turn one on", () => {
  const { board, card, calls } = boardWith();
  board.paint(answer());
  const switches = () => allWith(card("skills"), "ios-switch");
  assert.deepEqual(switches().map((s) => [s.attrs["aria-label"], s.checked]), [["deploy", true], ["lint", true]]);
  switches()[1].dispatch("change", { target: { checked: false } });
  assert.deepEqual(calls.pop(), ["set", "skills.on", [{ name: "lint", enabled: false }]]);
  // Held off: the skill leaves the list the server answers, and stays here with its switch off.
  const held = { "skills.on": [{ name: "lint", enabled: false }] };
  const off = boardWith({ held });
  off.board.paint(answer({ skills: { on: ["deploy"], list: [{ name: "deploy", description: "Ship a build" }], triggered: [], problems: [] } }));
  const sw = allWith(off.card("skills"), "ios-switch");
  assert.deepEqual(sw.map((s) => [s.attrs["aria-label"], s.checked]), [["deploy", true], ["lint", false]]);
  assert.match(textOf(off.card("skills")), /lint\|Off in this chat/);
  sw[1].dispatch("change", { target: { checked: true } });
  assert.deepEqual(off.calls.pop(), ["unset", "skills.on"], "on again: back to what it starts with");
  // None on: where to turn one on, and no dialog (AH-D3).
  board.paint(answer({ skills: { on: [], list: [], triggered: [], problems: ["the skill pdf is on here but is not in Library › Skills, or its folder is gone"] } }));
  assert.match(textOf(card("skills")), /No skill is on here yet: Library › Skills turns one on for all chats or this project\.\|the skill pdf is on here but is not in Library › Skills/);
  assert.doesNotMatch(textOf(card("skills")), /All settings|Abilities/);
});

// (fails before: yes — Hunter's finds: two switches turned before the board painted again kept only the second's word;
// a plugin's skill had a switch whose off wrote a name skills.on refuses)
test("the Skills card: two turned off before it paints again are both held; a plugin's skill is on where its plugin is, its switch not pressed", () => {
  const { board, card, calls } = boardWith({ live: true });
  board.paint(answer());
  const switches = () => allWith(card("skills"), "ios-switch");
  switches()[1].dispatch("change", { target: { checked: false } });
  switches()[0].dispatch("change", { target: { checked: false } });
  assert.deepEqual(calls.pop(), ["set", "skills.on", [{ name: "lint", enabled: false }, { name: "deploy", enabled: false }]], "the first's word kept");
  const plug = boardWith();
  plug.board.paint(answer({ skills: { on: ["deploy"], list: [{ name: "deploy", description: "Ship a build" }, { name: "linear:triage", description: "Triage issues", plugin: "linear" }], triggered: [], problems: [] } }));
  const sw = allWith(plug.card("skills"), "ios-switch");
  assert.deepEqual(sw.map((s) => [s.attrs["aria-label"], s.checked, "disabled" in s.attrs]), [["deploy", true, false], ["linear:triage", true, true]]);
  assert.match(textOf(plug.card("skills")), /linear:triage\|From the linear plugin: on where the plugin is on/);
});

// ---- the cards' heads: the tiles' words until UX5 (proposal_ux §4.13, D5, D8) ----------------------------------------

/** The heads' words for an answer, with the page's side as a test sets it. @param {any} d @param {Record<string, any>} [o] */
const wordsOf = (d, o = {}) => headWords(d, { who: "", permission: "edit", main: "brain-model", held: {}, ...o });

// (fails before: yes — U5 phase 6: the board drew seven cards and no tiles)
// (fails before: yes — the bug round of 10-23: the board said "up to 4" in a team's chat, which ran as its team says)
// (fails before: yes — the owner's word of 11-05: a chat has no number of its own, so the board says none)
test("headWords says the model agents run on, and no count: each model's limit holds", () => {
  assert.equal(wordsOf({ ...answer(), most: 7 }).subagents.value, "Brain Model", "an older server's count says nothing");
  assert.equal(wordsOf(answer()).subagents.value, "Brain Model");
});

test("headWords on the loop: each card's value, and a line more for its tooltip", () => {
  const w = wordsOf(answer());
  assert.deepEqual(CARDS.map((id) => [id, w[/** @type {keyof typeof w} */ (id)].value, w[/** @type {keyof typeof w} */ (id)].sub, !!w[/** @type {keyof typeof w} */ (id)].dim]), [
    ["tools", "9 tools", "Edit automatically", false],
    ["memory", "On · 3 memories", "recalled from your message", false],
    ["skills", "2 on", "120 tokens", false],
    ["compaction", "At 85% · ask me", "One summary", false],
    ["subagents", "Brain Model", "each sees its task alone", false],
    ["instructions", "AGENTS.md", "+ nothing extra", false],
  ]);
  assert.equal(Object.hasOwn(w, "context"), false, "the first request says its own figure");
  // Memory muted or off, the agent tool off, a pool of its own, words held.
  assert.deepEqual(wordsOf(answer({ memory: { ...answer().memory, on: false } })).memory, { value: "Muted", sub: "recording continues" });
  assert.deepEqual(wordsOf(answer({ memory: { ...answer().memory, global: false } })).memory, { value: "Off", sub: "off in Memory settings" });
  assert.deepEqual(wordsOf(answer({ tools: { ...answer().tools, off: ["agent"] } })).subagents, { value: "Off", sub: "the agent tool is off", tone: "warn" });
  const flat = { ...answer().flat, "subagents.pool": [{ model: "glm-5.3-flash" }], "context.compaction.mode": "auto", "context.compaction.thresholdPercent": 70, "context.compaction.method": "fold" };
  const own = wordsOf(answer({ flat, skills: { ...answer().skills, triggered: [] }, parts: [{ id: "skills", tokens: 800 }] }), { held: { "instructions.session": "Be brief." } });
  // (the owner's word of 11-05: no count of the chat's own — each model's limit holds)
  assert.deepEqual([own.subagents.value, own.subagents.sub], ["GLM-5.3 Flash", "each sees its task alone"]);
  assert.deepEqual([own.compaction.value, own.compaction.sub], ["At 70% · by itself", "Instant fold"]);
  assert.deepEqual([own.skills.value, own.skills.sub], ["2 on", "800 tokens"]);
  assert.deepEqual(wordsOf(answer({ skills: { on: [], list: [], triggered: [], problems: [] }, parts: [] })).skills, { value: "None on", sub: "Library › Skills turns one on" });
  assert.equal(own.instructions.sub, "+ your words");
});

// (fails before: yes — U5 phase 6, D8)
test("headWords for a coding agent and for plain chat: what does not apply is greyed, with why; what Filament adds is counted", () => {
  const coder = wordsOf(answer({ engine: { kind: "agent", model: "claude-code" }, tools: { offered: [], off: [], adds: ["browser", "show_visual"], memory: 6, recall: false, mcp: ["github"] } }), { who: "Claude Code" });
  // (the owner's look of 10-24: what Filament adds is counted, and the card is no longer greyed)
  assert.deepEqual(coder.tools, { value: "Claude Code's own", sub: "+ 8 tools, 1 server from Filament" });
  // (fails before: yes — the owner's of 11-06: "Named at each launch", where a launch that names none runs on the chat's model)
  assert.deepEqual([coder.subagents.value, coder.compaction.sub], ["Brain Model", "The suggested way"]);
  // (fails before: yes — the parity plan's k5: the card was greyed as its own, though Filament gives it what it does not read)
  assert.deepEqual(coder.instructions, { value: "AGENTS.md", sub: "+ nothing extra" });
  const named = wordsOf(answer({ engine: { kind: "agent", model: "claude-code" }, instructions: { files: [{ file: "AGENTS.md", chars: 10, truncated: false }], missing: [], sessionChars: 0, theirs: ["CLAUDE.md"] } }), { who: "Claude Code" });
  assert.deepEqual(named.instructions, { value: "CLAUDE.md +1", sub: "+ nothing extra" }, "what it reads itself, then what Filament gives it");
  assert.deepEqual(coder.skills, { value: "2 on", sub: "through Filament's skill tool" }, "its skill tool offers them");
  const way = (/** @type {string} */ id) => wordsOf(answer({ engine: { kind: "agent", model: "claude-code" }, flat: { ...answer().flat, "context.compaction.agent": id } }), { who: "Claude Code" }).compaction.sub;
  assert.deepEqual(["own", "self", "ours"].map(way), ["Claude Code's own way", "Claude Code writes the summary", "Filament's copy"]);
  const plain = wordsOf(answer({ engine: { kind: "model", model: "plain-model" } }));
  // (the abilities that reached plain chat are gone: its skills head is greyed with the card)
  assert.deepEqual(CARDS.filter((id) => plain[/** @type {keyof typeof plain} */ (id)].dim), ["tools", "skills", "subagents", "instructions"]);
  assert.equal(plain.tools.why, "Filament's agent loop does not run plain-model: the turns go to it as plain chat");
});

// (fails before: yes — the design pass of 10-24, UX5: a change said "changed" on its tile and "changed here" under its
// row, and only Reset took changes back, all of them)
test("a row you changed has its dot and ↺ beside it, which drops that change alone; a section's title the same; the rest unmarked", () => {
  const held = { "memory.learn": false, "context.compaction.thresholdPercent": 60, "subagents.ask": ["pm"], "skills.on": [{ name: "old", enabled: false }] };
  const { board, calls, card } = boardWith({ held });
  board.paint(answer({ flat: { ...answer().flat, ...held } }));
  const owns = (/** @type {string} */ id) => allWith(card(id), "nt-own");
  // Memory: Learn from this chat, marked; its sub its own words, not "changed here".
  assert.deepEqual(owns("memory").map((x) => textOf(x.kids[0]).split("|")[0]), ["Learn from this chat"]);
  assert.doesNotMatch(textOf(card("memory")), /changed here/);
  const back = buttonsOf(owns("memory")[0]).at(-1);
  assert.deepEqual([back.attrs["aria-label"], back.attrs.title], ["Put back Learn from this chat", "Put back Learn from this chat as the chat starts: drop your change"]);
  back.dispatch("click");
  assert.deepEqual(calls.pop(), ["unset", "memory.learn"]);
  // A section's title: the line. The skills this chat turned off, marked as one.
  const titled = (/** @type {string} */ id) => allWith(card(id), "nt-own-k").map((x) => textOf(x));
  assert.deepEqual(titled("compaction"), ["The line"]);
  assert.equal(owns("skills").length, 1);
  buttonsOf(owns("skills")[0]).at(-1).dispatch("click");
  assert.deepEqual(calls.pop(), ["unset", "skills.on"]);
  buttonsOf(allWith(card("compaction"), "nt-own-k")[0])[0].dispatch("click");
  assert.deepEqual(calls.pop(), ["unset", "context.compaction.thresholdPercent"]);
  // A row that is a button keeps ↺ outside it.
  const asks = owns("subagents")[0];
  assert.deepEqual([asks.kids[0].tag, asks.kids[1].attrs.class], ["button", "nt-undo"]);
  assert.equal(owns("tools").length + titled("tools").length + titled("instructions").length, 0, "nothing else marked");
});

test("a change back to what the start gives is none: the held one dropped; a choice of the value it has holds nothing", () => {
  assert.equal(sameValue("loop.tools", { bash: false, edit: false }, { edit: false, bash: false }), true, "the names in any order");
  assert.equal(sameValue("loop.tools", {}, null), true);
  assert.equal(sameValue("loop.tools", { bash: true }, null), false, "set true is not left out: a lower layer may switch it off");
  assert.equal(sameValue("context.strategy", "plain", "plain"), true);
  const held = { "memory.learn": false };
  const { board, calls, card } = boardWith({ held });
  board.paint(answer({ flat: { ...answer().flat, ...held, "subagents.workspace": "auto" }, base: { "memory.learn": true } }));
  const learn = allWith(card("memory"), "ios-switch").find((/** @type {any} */ s) => s.attrs["aria-label"] === "Learn from this chat");
  learn.dispatch("change", { target: { checked: true } });
  assert.deepEqual(calls, [["unset", "memory.learn"]], "flipped back: dropped, not held as true");
  calls.length = 0;
  const auto = allWith(card("subagents"), "inst-seg-btn").find((/** @type {any} */ b) => textOf(b) === "Auto");
  auto.dispatch("click");
  assert.deepEqual(calls, [], "the value it has: nothing held");
});

test("a tool family's ↺ puts its chips back as the start has them and keeps the other families' changes; a chip flipped twice is no change", () => {
  // The start (your defaults) switched bash off; this chat switched it on, and write off; the web's search is the chat's too.
  const held = { "loop.tools": { bash: true, write: false }, "plugins.web.search": true };
  const { board, calls, card } = boardWith({ held });
  board.paint(answer({ flat: { ...answer().flat, ...held }, base: { "loop.tools": { bash: false }, "plugins.web.search": false } }));
  const family = (/** @type {string} */ label) => allWith(card("tools"), "nt-own-k").find((x) => textOf(x) === label);
  assert.deepEqual(allWith(card("tools"), "nt-own-k").map((x) => textOf(x)), ["Files", "Shell", "Web"]);
  buttonsOf(family("Shell"))[0].dispatch("click");
  assert.deepEqual(calls.pop(), ["set", "loop.tools", { bash: false, write: false }], "bash back to the start's off, Files' write kept");
  buttonsOf(family("Web"))[0].dispatch("click");
  assert.deepEqual(calls.pop(), ["unset", "plugins.web.search"]);
  // Files' ↺ with Shell already the start's: the whole change is gone.
  const files = boardWith({ held: { "loop.tools": { write: false } } });
  files.board.paint(answer({ flat: { ...answer().flat, "loop.tools": { write: false } }, base: { "loop.tools": null }, tools: { ...answer().tools, offered: answer().tools.offered.filter((n) => n !== "write"), off: ["write"] } }));
  const filesK = allWith(files.card("tools"), "nt-own-k").find((x) => textOf(x) === "Files");
  buttonsOf(filesK)[0].dispatch("click");
  assert.deepEqual(files.calls.pop(), ["unset", "loop.tools"]);
  // The chip itself, flipped back on: its name dropped, so nothing is held.
  allWith(files.card("tools"), "nt-chip").find((/** @type {any} */ c) => c.attrs["data-tool"] === "write").dispatch("click");
  assert.deepEqual(files.calls.pop(), ["unset", "loop.tools"]);
});

test("each card's head says at its end what its tile said: the value, a line more on its tooltip, greyed or orange as the tile was", () => {
  const { board, card } = boardWith();
  board.paint(answer({ tools: { ...answer().tools, off: ["agent"] } }));
  const tagOf = (/** @type {string} */ id) => allWith(card(id), "nt-card-tag")[0];
  assert.deepEqual(CARDS.map((id) => textOf(tagOf(id))), ["9 tools", "On · 3 memories", "2 on", "At 85% · ask me", "Off", "AGENTS.md"]);
  assert.equal(tagOf("memory").attrs.title, "recalled from your message");
  assert.equal(tagOf("subagents").classList.contains("is-warn"), true, "the agent tool off: orange");
});

// (fails before: yes — U5 phase 6: the bar was the Context card's)
test("the first request: what the model will get with your message, its figure of the window, the bar with the line notched, the parts in one line, and why it is orange or red", () => {
  const { board, el } = boardWith();
  board.paint(answer());
  const first = el.querySelector(".nt-first");
  assert.equal(textOf(first.querySelector(".nt-first-head")), "The first request|what Brain Model will get with your message — it grows as you type|10.2K| of 200K|compacts at 170K · 85%");
  assert.equal(textOf(first.querySelector(".nt-first-legend")), "Filament's agent prompt 3K|Instructions 400|Skills 120|Tools 5K|Memory up to 1.6K|Your message 12");
  assert.equal(textOf(first.querySelector(".nt-first-note")), "");
  board.paint(answer({ parts: [{ id: "prompt", tokens: 250000 }] }));
  assert.equal(first.querySelector(".nt-first-fig").classList.contains("is-error"), true);
  assert.equal(textOf(first.querySelector(".nt-first-note")), "Bigger than the window: the model would refuse it.");
});

// (fails before: yes — U5 phase 6: Works in was a chip in the sentence above the board)
test("Works in is the first question where the page gives its control: the control in the row, its line under it", () => {
  const control = fakeH("div", { class: "wi-ctl" });
  const line = fakeH("div", { class: "wi-line" });
  const { board, el } = boardWith({ worksIn: { control, line } });
  board.paint(answer());
  const ask = el.querySelector(".nt-ask");
  assert.deepEqual(ask.kids.map((/** @type {any} */ q) => q.attrs["aria-label"]), ["where", "from"]);
  const where = el.querySelector(".nt-where");
  assert.equal(textOf(where.querySelector(".nt-q-k")), "Works in|where it changes files");
  assert.equal(where.querySelector(".wi-ctl"), control);
  assert.equal(where.querySelector(".wi-line"), line);
  assert.deepEqual(boardWith().el.querySelector(".nt-ask").kids.map((/** @type {any} */ q) => q.attrs["aria-label"]), ["from"], "no control: no row");
});

// ---- the host's wiring ---------------------------------------------------------------------------------------------

// (fails before: yes — AH-D3: the empty state opened "Customize this start", the shared editor over the draft's every
// knob, read from POST /sessions/draft-settings)
test("the empty state mounts no settings editor and asks for no draft settings (AH-D3)", () => {
  assert.doesNotMatch(read("src/ui/harness/conversation/empty.js"), /Customize this start|settingsEditor|draft-settings|openAll/);
});

test("the host asks with the first send's own body (NT-D6) plus the draft, keeps only the newest answer, and the page tells it what moved", () => {
  const empty = read("src/ui/harness/conversation/empty.js");
  assert.match(empty, /api\("\/sessions\/draft-start", \{ method: "POST", body: \{ \.\.\.body, text: cb\.start\.text\(\) \} \}\)/);
  assert.match(empty, /if \(mine !== asked \|\| chat\(\) !== c \|\| startFolder\(cb\.getFolder\(\)\) !== folder \|\| c\.chainId \|\| viewOnly\(\)\) return;/, "an answer for a chat or folder the page left is dropped, and one a view-only page would show");
  assert.match(empty, /if \(mine === asked && chat\(\) === c && startFolder\(cb\.getFolder\(\)\) === folder && !c\.chainId && !viewOnly\(\)\)/, "a late failure needs the same folder and chat too");
  assert.doesNotMatch(empty, /preset-card|paintPresets/, "the preset cards are gone (NT-D3), and the presets with them (the owner's of 11-07)");
  const app = read("src/ui/harness/app.js");
  assert.match(app, /if \(before !== chat\.held\["model\.accountPriority"\]\) composer\.setAccounts\(state\.accounts\);/, "Undo all repaints the account choice");
  const sends = [...app.matchAll(/sessionStartBody\(startChoiceOf\(chat\), ([^,]+), [^;]*composer\.heldSettings\(\)\)/g)].map((m) => m[1]);
  assert.deepEqual(sends, ["folder", "chat.cwd"], "the board's body and the create call's are the one builder over the same held choices");
  // (fails before: yes — the design pass of 10-24: a chat started in a folder left the chooser where it was, so the
  // board weighed the chooser's folder while the send used the chat's)
  assert.match(app, /function newChat\(\{ cwd = null, model = null, worksIn = null, held = null, fresh = false \} = \{\}\) \{\n(?:  \/\/[^\n]*\n)+  if \(cwd == null && hostFolder\(\)\) cwd = hostFolder\(\);\n  const into = startFolder\(String\(cwd \?\? ""\)\.trim\(\)\);\n  if \(into !== folderIn\.value\.trim\(\)\) \{\n    folderIn\.value = into;\n    folderIn\.dispatchEvent\(new Event\("input"\)\);/, "a chat started in a folder moves the chooser there");
  assert.match(app, /onHeldChange: \(\) => transcript\.startChanged\(\)/);
  assert.match(app, /if \(!chatOf\(state\.currentId\)\?\.chainId\) transcript\.startChanged\(\);/, "the draft's estimate moves the board of an unborn chat only");
  const composer = read("src/ui/harness/composer/composer.js");
  assert.equal(composer.match(/cb\.onHeldChange\?\.\(\);/g)?.length, 3, "account choice, tuning pick and reset each tell the page");
});
