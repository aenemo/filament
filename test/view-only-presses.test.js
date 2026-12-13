// @ts-check
// Every press in or beside the open chat that acts on it, on a view-only device's page (the sweep of 12-02, after
// 679eed929 and 3dcec23a5 hid Don't try again and a come-back's Cancel by a second copy of who may act): the server
// refuses that device every write (admin/index.js, remote.js VIEW_ROUTES), so the page offers none — its words and its
// state stay, and each press is back as soon as the page may act. One rule says it: each such press, or the part that
// holds it, carries `data-writes`, and harness.css hides it under the page's `view-only` class (app.js `paintViewOnly`),
// at once and without a draw; a menu lists no item that `writes` there (lib/ui.js `pageViewOnly`). A window that follows
// the chat while another writes it has them all — its press takes the chat over (lib/tab.js `takeNow`,
// services/session-writers.js `refusal`) — and nothing drawn here reads who writes the chat: a following window's page
// is drawn as the writing one's. Drawn on the stub document; what is too big to draw here is read from its source.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stubDocument } from "./helpers/dom-stub.js";

const g = /** @type {any} */ (globalThis);
const hadStorage = g.localStorage;
/** The page's preferences, kept as the browser keeps them. @type {Map<string, string>} */
const kept = new Map();
g.localStorage = { getItem: (/** @type {string} */ k) => kept.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => void kept.set(k, String(v)), removeItem: (/** @type {string} */ k) => void kept.delete(k) };
const doc = stubDocument();
if (typeof g.window.setInterval !== "function") g.window.setInterval = () => 0;
const root = /** @type {any} */ (doc.document.documentElement);
after(() => {
  root.classList.remove("view-only");
  doc.restore();
  if (hadStorage === undefined) delete g.localStorage;
  else g.localStorage = hadStorage;
});

const { h } = await import("../src/ui/lib/dom.js");
const { button, menu } = await import("../src/ui/harness/lib/ui.js");
const { footerEl, userRow, workFold, planReadyEl, planOfferEl, flowOfferEl } = await import("../src/ui/harness/conversation/turn.js");
const { errorBanner } = await import("../src/ui/harness/conversation/interaction.js");
const { cardEl } = await import("../src/ui/harness/conversation/cards.js");
const { rewoundRow, filesRewoundRow } = await import("../src/ui/harness/conversation/rewound.js");
const { compactingRow } = await import("../src/ui/harness/conversation/compacting.js");
const { waitingOnRow } = await import("../src/ui/harness/conversation/waiting-on.js");
const { answerControls } = await import("../src/ui/harness/conversation/decisions.js");
const { createStatusPanel } = await import("../src/ui/harness/conversation/status-panel.js");
const { createWatchLine } = await import("../src/ui/harness/conversation/watch-line.js");
const { prefs } = await import("../src/ui/harness/prefs.js");

const css = readFileSync(new URL("../src/ui/harness.css", import.meta.url), "utf8");
/** The page as app.js `paintViewOnly` paints it: a view-only device's, or not. @param {boolean} on */
const page = (on) => root.classList.toggle("view-only", on);
/** Whether the page offers `el`: harness.css's rule hides one marked `data-writes`, and all under it, on a view-only page. @param {any} el */
const offered = (el) => !(root.classList.contains("view-only") && !!el.closest("[data-writes]"));
/**
 * What the page offers of `els` as each page says: this computer's, a following window's — the same page, nothing of it
 * says who writes —, a view-only device's, and the same page once the device may act again: its elements, not drawn anew.
 * @param {any[]} els
 */
const across = (els) => {
  const seen = [];
  for (const on of [false, false, true, false]) {
    page(on);
    seen.push(els.map(offered));
  }
  page(false);
  return seen;
};
const ALL = (/** @type {number} */ n) => Array(n).fill(true);
const NONE = (/** @type {number} */ n) => Array(n).fill(false);

// (fails before: yes — the rule named five presses by their classes: Fork, Retry, Rewind and a failure's Retry and Sign in)
test("the page's one rule: an element marked data-writes, with all it holds, is gone on a view-only page, whatever its own classes say", () => {
  assert.match(css, /\n\.view-only \[data-writes\] \{ display: none !important; \}\n/);
  assert.equal((css.match(/data-writes/g) || []).length, 2, "the rule and its comment: no rule of a part's own shows one again");
  assert.doesNotMatch(css, /\.view-only \.a-fork|\.view-only \.u-rewind|\.view-only \.f-retry/, "no second copy by the classes");
  // The page paints its class from /api/state's device, and nothing else; a window that follows the chat paints the box.
  const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
  assert.match(app, /const viewOnlyPage = \(\) => device\?\.scope === "view";/);
  const from = app.indexOf("function paintViewOnly()");
  assert.match(app.slice(from, app.indexOf("\n}\n", from)), /const on = viewOnlyPage\(\);\n[\s\S]*document\.documentElement\.classList\.toggle\("view-only", on\);/);
  assert.equal((app.match(/classList\.toggle\("view-only"/g) || []).length, 1, "painted in one place");
  assert.doesNotMatch(app, /followsOnly|paintFollowsOnly/, "no window's say in what the page offers");
});

// (fails before: yes for Send without it — offered on a view-only page; Fork, Retry and Rewind were hidden by their classes,
// which this test does not read)
test("a reply's Fork and Retry, a message's Rewind, a turn's Send without it: gone on a view-only page and back at once; Copy and Details stay", () => {
  const turn = { status: "done", requestId: "r1", reply: { text: "The parser is built." }, facts: {}, startedAt: Date.now() - 1000, endedAt: Date.now() };
  const foot = /** @type {any} */ (footerEl(turn, { onCopy() {}, onFork() {}, onRetry() {}, onWatchRun() {}, onExplain() {} }));
  const acts = foot.querySelectorAll(".a-act");
  assert.deepEqual(acts.map((/** @type {any} */ b) => b.getAttribute("aria-label").split(" ")[0]), ["Copy", "Fork", "Retry", "Details"]);
  assert.deepEqual(across(acts), [ALL(4), ALL(4), [true, false, false, true], ALL(4)]);
  const user = /** @type {any} */ (userRow({ n: 2, userText: "Build the parser", status: "done" }, { onCopy() {}, onRewind() {} }));
  const [copy, rewind] = user.querySelectorAll(".u-act");
  assert.deepEqual([copy.getAttribute("aria-label"), rewind.getAttribute("aria-label")], ["Copy", "Rewind"]);
  assert.deepEqual(across([copy, rewind]), [ALL(2), ALL(2), [true, false], ALL(2)]);
  const fold = workFold({ status: "streaming", phase: { skippable: true }, startedAt: Date.now() }, { onSkip() {} });
  const skip = /** @type {any} */ (fold.el).querySelector(".work-skip");
  assert.equal(skip.textContent, "Send without it");
  assert.deepEqual(across([skip]), [[true], [true], [false], [true]]);
});

// (fails before: yes — a plan's Approve and Amend, the plan offer's depths, Plan and Just do it, and Run as a flow stood
// on a view-only page, and each sent the chat's next message, which the server refused it)
test("the offers under a reply: a plan's Approve and Amend, a plan offer's depths and presses, Run as a flow — gone; View the plan and the offers' words stay", () => {
  const ready = /** @type {any} */ (planReadyEl({ status: "done", planReady: { tasks: 2, steps: 0, goal: "a parser" } }, () => {}, { onApprove() {}, onAmend() {} }));
  const [view, approve, amend] = ready.querySelectorAll("button");
  assert.deepEqual([view, approve, amend].map((b) => b.textContent), ["View the plan", "Approve", "Amend"]);
  assert.deepEqual(across([view, approve, amend, ready.querySelector(".turn-offer-why")]), [ALL(4), ALL(4), [true, false, false, true], ALL(4)]);
  const offer = /** @type {any} */ (planOfferEl({ planOffer: { depth: "standard" }, status: "done", userText: "Build the parser" }, true, { onPlan() {}, onJustDo() {} }));
  const presses = offer.querySelectorAll("button");
  assert.deepEqual(presses.map((/** @type {any} */ b) => b.textContent).slice(-2), ["Plan", "Just do it"]);
  const words = [offer.querySelector(".tpo-title"), offer.querySelector(".turn-offer-why")];
  assert.deepEqual(across([...presses, offer.querySelector(".tpo-what"), ...words]), [ALL(presses.length + 3), ALL(presses.length + 3), [...NONE(presses.length + 1), true, true], ALL(presses.length + 3)]);
  const flow = /** @type {any} */ (flowOfferEl({ flowOffer: true, status: "done", userText: "Build the parser" }, () => {}));
  assert.deepEqual(across([flow.querySelector("button"), flow.querySelector(".turn-offer-why")]), [ALL(2), ALL(2), [false, true], ALL(2)]);
});

// (fails before: yes for a card's commands and Reset, the rewound lines' Undo and Open as a fork, Compacting's and a
// command's Stop — offered on a view-only page; a failure's Retry and Sign in were hidden by their classes)
test("a failure's Retry and Sign in, a card's commands and Reset, a rewind's Undo and Open as a fork, a Stop under the turn — gone; their words, Show them and Show files stay", () => {
  const banner = /** @type {any} */ (errorBanner("the provider refused the request", { onRetry() {}, onSignIn() {} }));
  assert.deepEqual(across([banner.querySelector(".f-retry"), banner.querySelector(".f-sign-in")]), [ALL(2), ALL(2), NONE(2), ALL(2)]);
  const list = /** @type {any} */ (cardEl({ kind: "settings-list", rows: [{ path: "effort", value: "max", source: "session" }, { path: "model", value: "x", source: "default" }] }, { onCommand() {} }));
  const reset = list.querySelectorAll("button").find((/** @type {any} */ b) => b.textContent === "Reset");
  assert.deepEqual(across([reset, list.querySelector(".card-path")]), [ALL(2), ALL(2), [false, true], ALL(2)]);
  const change = /** @type {any} */ (cardEl({ kind: "settings-change", changes: [{ path: "effort", from: "low", to: "max" }], actions: [{ label: "Undo", command: "/unset effort" }] }, { onCommand() {} }));
  assert.deepEqual(across([change.querySelector(".card-actions button"), change.querySelector(".card-title")]), [ALL(2), ALL(2), [false, true], ALL(2)]);
  const line = /** @type {any} */ (rewoundRow({ n: 5, userText: "Build it", rewound: { from: 5, to: 7, line: "r1", by: "harness", what: "both" } }, { chainId: "c1" }, { h, show() {}, undo() {} }));
  const [show, undo, fork] = line.querySelectorAll("button");
  assert.deepEqual([show, undo, fork].map((b) => b.textContent), ["Show them", "Undo", "Open as a fork"]);
  assert.deepEqual(across([show, undo, fork, line.querySelector(".boundary-label")]), [ALL(4), ALL(4), [true, false, false, true], ALL(4)]);
  const files = /** @type {any} */ (filesRewoundRow({ turn: 5, files: 2 }, { h, undo() {}, changes() {} }));
  assert.deepEqual(across(files.querySelectorAll("button")), [ALL(2), ALL(2), [true, false], ALL(2)]);
  const folding = compactingRow();
  folding.set({ since: Date.now(), step: "summarising" }, { onStop() {}, stopTitle: "Stop compacting" });
  const waiting = waitingOnRow({ onStop() {} });
  waiting.set({ commands: [{ id: "bg_1", command: "npm test", startedAt: Date.now() }], agents: 0, comeBack: null, stopped: false });
  const stops = [/** @type {any} */ (folding.el).querySelector(".compacting-stop"), /** @type {any} */ (waiting.el).querySelector(".waiting-on-stop")];
  assert.deepEqual(stops.map((b) => b.classList.contains("hidden")), [false, false], "each shows its Stop on a page that may act");
  assert.deepEqual(across([...stops, /** @type {any} */ (waiting.el).querySelector(".waiting-on-label")]), [ALL(3), ALL(3), [false, false, true], ALL(3)]);
});

// (fails before: yes — an ask's Allow, Always allow and Deny, and a question's choices, stood on a view-only page, which
// the server refused the answer)
test("an ask's answers and a question's choices — on the card, beside it, on a worker's line: gone on a view-only page, back at once", () => {
  const o = { id: "w1", who: "the worker", answer: async () => true, always: async () => true, offer: { shape: "npm test", words: "npm test" } };
  const ask = /** @type {any} */ (answerControls(h, /** @type {any} */ (o)).el);
  const asks = ask.querySelectorAll("button");
  assert.deepEqual(asks.map((/** @type {any} */ b) => b.textContent), ["Deny", "Always allow", "Allow"]);
  assert.deepEqual(across(asks), [ALL(3), ALL(3), NONE(3), ALL(3)]);
  const question = /** @type {any} */ (answerControls(h, /** @type {any} */ ({ ...o, offer: null, choices: ["Yes", "No"] })).el);
  assert.deepEqual(across(question.querySelectorAll("button")), [ALL(3), ALL(3), NONE(3), ALL(3)]);
});

// (fails before: yes — a command's and a terminal's Stop and the goal's Accept and Clear stood on a view-only page)
test("the status panel's Stops and the goal's presses: gone on a view-only page; the rows, Open terminal and their words stay", () => {
  prefs.set("statusPanel", "expanded");
  const p = createStatusPanel(/** @type {any} */ ({ onOpenPlan() {}, onGoal() {}, onStopCommand() {}, onStopTerminal() {}, onOpenTerminal() {} }));
  try {
    p.set(/** @type {any} */ ({
      turn: { phase: "ended", startedAt: null, round: 0, error: "" }, now: Date.now(),
      goal: { text: "Ship the parser", status: "proposed", slice: "Inspect tests", instructions: "Only inspect tests", revision: "123456789abc123456789abc" },
      commands: [{ id: "bg_1", command: "npm test", startedAt: Date.now() - 1000, agent: null, cwd: "", line: "", logPath: null }],
      terminals: [{ id: "t1", cwd: "H:/work", createdAt: Date.now() }],
    }));
    const el = /** @type {any} */ (p.el);
    const stops = el.querySelectorAll('[data-key="stop"]');
    assert.equal(stops.length, 2, "a command's Stop and a terminal's");
    const goal = el.querySelector('[data-key="goal"]');
    const goals = goal.querySelectorAll("button");
    assert.deepEqual(goals.map((/** @type {any} */ b) => b.textContent), ["Accept", "Clear"]);
    const stay = [el.querySelector('[data-key="open"]'), el.querySelector(".sp-command-name"), goal.querySelector(".sp-goal-text")];
    assert.deepEqual(across([...stops, ...goals, ...stay]), [ALL(7), ALL(7), [...NONE(4), true, true, true], ALL(7)]);
  } finally {
    p.set(/** @type {any} */ ({}));
    prefs.set("statusPanel", "composer");
  }
});

// (fails before: yes — the watch line's press offered Approve and Go on, and a menu listed Delete, on a view-only page)
test("the watch line's press, a button made to write, a menu's items that write: none on a view-only page; a menu opened after lists them again", () => {
  const watch = createWatchLine({ onPress() {} });
  assert.deepEqual(across([/** @type {any} */ (watch.el).querySelector(".watch-line-go")]), [[true], [true], [false], [true]]);
  const kinds = [button({ label: "Apply", writes: true }), button({ label: "Copy" })];
  assert.deepEqual(across(kinds), [ALL(2), ALL(2), [false, true], ALL(2)]);
  g.window.addEventListener ||= () => {};
  g.window.removeEventListener ||= () => {};
  const anchor = /** @type {any} */ (doc.document.createElement("button"));
  doc.document.body.append(anchor);
  /** What an open menu lists. @param {boolean} on */
  const listed = (on) => {
    page(on);
    const m = menu([{ label: "Copy path" }, null, { label: "Stop it", writes: true }, { label: "Delete", writes: true }], { anchor });
    const said = /** @type {any} */ (m.el).querySelectorAll(".zc-menu-item").map((/** @type {any} */ r) => r.textContent);
    const lines = /** @type {any} */ (m.el).querySelectorAll(".zc-menu-sep").length;
    m.close();
    return [said, lines];
  };
  assert.deepEqual(listed(false), [["Copy path", "Stop it", "Delete"], 1]);
  assert.deepEqual(listed(true), [["Copy path"], 0], "no line left over what it lists not");
  assert.deepEqual(listed(false), [["Copy path", "Stop it", "Delete"], 1]);
  page(false);
});

/** Each module's presses that act on the chat, too big to draw here: the line that makes each carries the mark. */
const MARKED = /** @type {[string, RegExp[]][]} */ ([
  ["conversation/timeline.js", [/class: "ghost sm file-undo", type: "button", "data-writes": ""/, /"data-writes": "", title: "Take it back into the box to change it/, /"data-writes": "", title: "Take it back: it is never sent"/, /class: "boundary-toggle is-undo", type: "button", "data-writes": "", title: undoWords\(b\)/, /class: "boundary-toggle is-undo", type: "button", "data-writes": "",\n/]],
  ["conversation/tools/render.js", [/class: "tool-bg", type: "button", "data-writes": "",/]],
  ["conversation/agent-card.js", [/button\("Stop", `Stop \$\{name\}[^\n]*, "", true\)/, /c\.button\("Ask again", `Ask \$\{name\} this once more`[^\n]*, "", true\)/, /c\.button\("Ask again", c\.known[^\n]*, "", true\)/, /c\.button\(over \? "Overrule again" : "Overrule"[^\n]*, "", true\)/, /\}, "", true\);\n/]],
  ["conversation/subagent-marks.js", [/class: "sub-mark-send", type: "button", "data-writes": "",/]],
  ["conversation/held-launch.js", [/class: "so-acts", "data-writes": ""/]],
  ["conversation/side-offer.js", [/class: "so-acts", "data-writes": ""/]],
  ["conversation/cards.js", [/"data-writes": "", title: `Puts @mem load/]],
  ["conversation/visual.js", [/label: "Keep as artifact", [^\n]*writes: true/]],
  ["conversation/status-panel.js", [/"data-key": "detach", "data-writes": ""/, /r\.status === "running" \? h\("button", \{ class: "ghost sm", type: "button", "data-key": "stop", "data-writes": ""/, /r\.stop && cb\.onStopAgentTask \? h\("button", \{ class: "ghost sm", type: "button", "data-key": "stop", "data-writes": ""/]],
  ["header.js", [/const move = h\("button", \{ class: "sm ghost", type: "button", "data-writes": ""/]],
  ["widgets/compaction.js", [/class: "inst-link inst-undo", type: "button", "data-writes": ""/]],
  ["panes/changes.js", [/label: "Stop it", [^\n]*writes: true/]],
  ["panes/threads-pane.js", [/label: ALLOW_ONCE, [^\n]*writes: true/, /label: DENY, [^\n]*writes: true/, /"Archiving…" : "Archive", [^\n]*writes: true/]],
  ["panes/agents-band.js", [/class: "chg-link agb-unmark", type: "button", "data-writes": ""/, /class: "agb-apply", key: "apply", [^\n]*writes: true/, /"Mark as applied", [^\n]*writes: true/, /"Send back to rebase", [^\n]*writes: true/, /"Apply with my choices", [^\n]*writes: true/]],
  ["subagent-viewer.js", [/label: "Send to main agent", [^\n]*writes: true/, /const stopBtn = button\(\{ label: "Stop", [^\n]*writes: true/, /const moreBtn = button\(\{ icon: "ellipsis", [^\n]*writes: true/, /menu\(background\.map\(\(b\) => \(\{ label: b\.label, desc: b\.desc, writes: true,/, /"Undoing…" : "Undo", [^\n]*writes: true/, /`Apply \$\{w\.pending\} file[^\n]*writes: true/, /"Marking…" : "Mark as applied", [^\n]*writes: true/, /class: "sav-foot", "data-writes": ""/, /"data-writes": "", title: "Ask it the same question again/]],
  ["views/side.js", [/variant: "destructive", writes: true/, /if \(!d \|\| pageViewOnly\(\)\)/, /if \(e\.key !== "Delete" \|\| pageViewOnly\(\)\)/, /class: "sd-quick", "data-writes": ""/, /class: "sd-who", "data-writes": ""/, /class: "sd-fresh-foot", "data-writes": ""/, /class: "sd-new", type: "button", "data-writes": ""/]],
  ["views/side-watch.js", [/class: "sw-stop", type: "button", "data-writes": ""/]],
  ["views/flow.js", [/\.\.\.\(p\.reads \? \{\} : \{ "data-writes": "" \}\)/, /class: "fl-box-acts", "data-writes": ""/, /class: "fl-add", type: "button", "data-writes": ""/, /class: "fl-add is-step", type: "button", "data-writes": ""/, /class: "fl-foot", "data-writes": ""/, /class: "fl-field", "data-writes": ""/, /"data-key": "goal", "data-writes": ""/, /"data-key": "from", "data-writes": ""/, /"data-key": "froms", "data-writes": ""/, /"data-key": "foot", "data-writes": ""/]],
]);

// (fails before: yes — none of these carried a mark, and each stood on a view-only page, its press refused by the server)
test("the presses of the transcript's other rows, the panes, the views and the sub-agent's viewer carry the mark the page's rule hides", () => {
  for (const [file, marks] of MARKED) {
    const src = readFileSync(new URL(`../src/ui/harness/${file}`, import.meta.url), "utf8");
    for (const m of marks) assert.match(src, m, `${file}: ${m.source.slice(0, 60)}`);
  }
  // The flow's three reads keep no mark: they open what the person answers in, or a box's chat, which writes nothing.
  const flow = readFileSync(new URL("../src/ui/harness/views/flow.js", import.meta.url), "utf8");
  assert.equal((flow.match(/reads: true/g) || []).length, 3);
});
