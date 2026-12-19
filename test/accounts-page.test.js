// @ts-check
// Library › Accounts & limits (ui-limits, the owner's design of 11-30): every coding agent account's plan at once — a card
// per account whose plan shows a window (its bars with the even pace's tick, its resets, the line that matters most),
// the plans that report none, the agents turned off, what spends each account now (Now's rows), the resets ahead; an
// empty page that offers the sign-ins; stale accounts checked quietly as it opens (the owner's of 12-01), Check all.
// Settings › Coding agents keeps its meters and the same acts (lib/account-acts.js), and links to the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardName, evenPace, footOf, renderAccounts, resetLine, resetsAhead, spendersOf, spendWords, STALE_MS } from "../src/ui/harness/library/accounts.js";
import { LIMIT_BARS, limitsGlance } from "../src/ui/lib/accounts.js";
import { accountActs } from "../src/ui/harness/lib/account-acts.js";
import { barsSvg } from "../src/ui/harness/widgets/kit.js";
import { nowRows } from "../src/ui/harness/lib/now.js";
import { LIBRARY_PAGES, parseRoute, routeFor } from "../src/ui/harness/lib/router.js";
import { fakeH, textOf, buttonsOf } from "./helpers/fake-dom.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { every, one, settle } from "./helpers/agents-page.js";

const T = Date.UTC(2026, 11, 1, 12, 0);
const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;

/** @param {any} [o] */
const win = (o = {}) => ({ id: "five", kind: "session", label: "5-hour", usedPercent: 40, resetsAt: T + 2 * H, windowMins: 300, status: null, at: T - MIN, source: "usage", state: "ok", pace: null, ...o });
/** @param {any} [o] */
const acct = (o = {}) => ({
  identity: { kind: "account", label: "Claude Max", plan: "max", email: "ada@example.com", organization: null, detail: null, billing: "plan" },
  signedOut: false, identityAt: T, identitySource: "auth", windows: [], fullest: null, spent: false, extraCovers: false, freeAt: null,
  extra: null, credits: null, resetCredits: null, reached: null, noWindows: null, at: T - MIN, ...o,
});
/** @param {any} [o] */
const row = (o = {}) => ({
  upstream: "claude-code", name: "Claude Code", type: "acp", agent: "claude-code", agentName: "Claude Code", here: true, says: true,
  login: null, account: null, label: "Default", added: false, home: null, style: "folder", oneAccount: null,
  ways: [{ id: "web", name: "On the web", description: "" }], signsOut: true, signingIn: null, lastSignIn: null, ...o,
});

test("private history setup is offered once on upgrade, only for a local signed-in Codex user", async () => {
  const personal = row({ type: "codex", upstream: "codex", workerHistory: "shared", account: acct() });
  const worker = row({ type: "codex", upstream: "cw", added: true, workerFor: "codex", workerHistory: "separate" });
  const actions = /** @type {string[]} */ ([]);
  let accept = false;
  const acts = accountActs(/** @type {any} */ ({
    keeper: { keep() {} }, paint() {}, toast: assert.fail, signIn: (/** @type {string} */ id) => actions.push("login " + id),
  }), {
    confirm: async (o) => { actions.push("prompt"); assert.match(String(o.description), /personal.*Recents/i); return accept; },
    api: async (url, o) => {
      actions.push(url);
      if (url === "/config/fields") {
        assert.equal(o.body.set["ui.welcome.codexWorkersSeen"], true);
        return { changes: ["ui.welcome.codexWorkersSeen"] };
      }
      assert.deepEqual(o.body, { from: "codex", workers: true });
      return { agent: worker };
    },
  });
  const local = { config: { ui: { welcome: { codexWorkersSeen: false } } }, viewer: "local", codexWorkerUpgrade: true };
  await acts.workerUpgrade({ ...local, codexWorkerUpgrade: false }, [personal]);
  await acts.workerUpgrade({ ...local, config: { ui: { welcome: { codexWorkersSeen: true } } } }, [personal]);
  await acts.workerUpgrade({ ...local, viewer: "remote" }, [personal]);
  assert.equal(actions.length, 0);
  for (const rows of [[], [row()], [{ ...personal, off: true }], [{ ...personal, account: null }], [personal, worker]]) {
    await acts.workerUpgrade(local, rows);
    assert.ok(!actions.includes("prompt"));
    actions.length = 0;
  }
  await acts.workerUpgrade(local, [personal]);
  assert.deepEqual(actions, ["/config/fields", "prompt"], "declining never changes sharing or starts a login");
  actions.length = 0;
  accept = true;
  await acts.workerUpgrade(local, [{ ...personal, workerHistory: "blocked" }]);
  assert.deepEqual(actions, ["/config/fields", "prompt", "/agent-accounts", "login cw"]);
});

// (fails before: yes — a worker could write personal history with no confirmation)
test("the Codex account menu asks before enabling shared worker history and can block it again", async () => {
  const calls = /** @type {any[]} */ ([]);
  let ok = false;
  const acts = accountActs(/** @type {any} */ ({ keeper: { keep() {} }, paint() {}, toast: assert.fail }), {
    confirm: async () => ok,
    api: async (url, o) => { calls.push([url, o.method, o.body]); return {}; },
  });
  /** @param {any} r */
  const item = (r) => /** @type {any[]} */ (acts.items(r)).find((i) => /worker history/i.test(i.label));
  const codex = row({ upstream: "codex", agent: "codex", type: "codex", workerHistory: "blocked" });
  assert.equal(item(row()), undefined);
  assert.equal(item({ ...codex, workerHistory: "separate" }), undefined);
  await item(codex).onClick();
  assert.deepEqual(calls, []);
  ok = true;
  await item(codex).onClick();
  await item({ ...codex, workerHistory: "shared" }).onClick();
  assert.deepEqual(calls, [true, false].map((shareWorkerHistory) => ["/agent-accounts/codex", "PATCH", { shareWorkerHistory }]));
});

/** Claude's Default four-fifths into its weekly Opus window; its Work spent; Codex with a reset credit; Cursor that reports no windows; Grok not heard from; Qoder turned off. */
const rows = () => [
  row({
    account: acct({
      windows: [
        win({ resetsAt: T + 2 * H + 14 * MIN, usedPercent: 64 }),
        win({ id: "week", kind: "weekly", label: "Weekly", usedPercent: 38, resetsAt: T + 3 * DAY, windowMins: 7 * 24 * 60 }),
        win({ id: "opus", kind: "weekly", label: "Weekly · Opus", usedPercent: 81, resetsAt: T + 3 * DAY, windowMins: 7 * 24 * 60, state: "warning" }),
      ],
      fullest: "opus",
    }),
  }),
  row({
    upstream: "claude-code-work", label: "Work", added: true,
    account: acct({
      identity: { kind: "account", label: "Claude Team", plan: "team", email: "ada@northwind.dev", organization: "Northwind Labs", detail: null, billing: "plan" },
      windows: [win({ usedPercent: 100, resetsAt: T + 39 * MIN, state: "spent" }), win({ id: "week", kind: "weekly", label: "Weekly", usedPercent: 24, resetsAt: T + 4 * DAY, windowMins: 7 * 24 * 60 })],
      fullest: "five", spent: true, freeAt: T + 39 * MIN, at: T - STALE_MS - MIN,
    }),
  }),
  row({
    upstream: "codex", name: "Codex", type: "codex", agent: "codex", agentName: "Codex", style: null,
    account: acct({
      identity: { kind: "account", label: "ChatGPT Plus", plan: "plus", email: "ada@example.com", organization: null, detail: null, billing: "plan" },
      windows: [win({ id: "primary", usedPercent: 22, windowMins: null, resetsAt: T + 4 * H })],
      fullest: "primary", resetCredits: { available: 1, nextExpiresAt: T + 13 * DAY },
    }),
  }),
  row({
    upstream: "cursor-sdk", name: "Cursor (official SDK)", type: "cursor-sdk", agent: "cursor", agentName: "Cursor", style: "key",
    account: acct({ identity: { kind: "account", label: "Cursor Pro", plan: "pro", email: "ada@example.com", organization: null, detail: null, billing: "plan" }, noWindows: "Cursor doesn't publish its plan's limits" }),
  }),
  row({ upstream: "grok", name: "Grok Build", agent: "grok-build", agentName: "Grok Build", style: null, ways: [] }),
  row({ upstream: "qoder", name: "Qoder", agent: "qoder", agentName: "Qoder", off: true, style: null }),
];

/** Now as the left bar holds it: a chat waiting for you and one at work on Claude's Default — its reviewer with it, a worker done —, one on Codex, one on a provider's key. */
const groups = () => {
  const on = (/** @type {string} */ upstream, /** @type {string} */ model) => ({ model, agent: upstream.startsWith("claude") ? "claude-code" : "codex", upstream });
  return {
    needs: [{ key: "chat:c2", chain: "c2", thread: null, group: "needs", title: "Migrate billing", under: [], ranOn: on("claude-code", "claude-opus-5-5") }],
    works: [
      {
        key: "chat:c1", chain: "c1", thread: null, group: "works", title: "Ship remote access", ranOn: on("claude-code", "claude-opus-5-5"),
        under: [
          { key: "thread:a1", thread: "a1", name: "Reviewer · checks exec.js", at: 0, ranOn: on("claude-code", "claude-sonnet-5-5") },
        ],
      },
      { key: "chat:c3", chain: "c3", thread: null, group: "works", title: "Fix SSE reconnect", ranOn: on("codex", "gpt-5.5"), under: [] },
      { key: "chat:c4", chain: "c4", thread: null, group: "works", title: "On a key", ranOn: { model: "glm-5.3", upstream: "lab" }, under: [] },
    ],
  };
};

/**
 * The page on the fake DOM. Every call of the routes, of Check now, of the sheets and of Now is recorded.
 * @param {{ rows?: any[], entries?: any[], viewOnly?: boolean, now?: () => any, failure?: string }} [o]
 */
function open(o = {}) {
  let list = o.rows ?? rows();
  /** @type {[() => void, number][]} */
  const ticks = [];
  /** @type {[string, string][]} */
  const calls = [];
  /** @type {[string, boolean][]} */
  const checks = [];
  /** @type {any[]} */
  const opened = [];
  /** @type {string[]} */
  const signIns = [];
  /** @type {string[]} */
  const installs = [];
  /** @type {any[]} */
  const dialogs = [];
  /** @type {any[][]} */
  const menus = [];
  /** @type {any[]} */
  const writes = [];
  const acts = fakeH("span");
  const body = fakeH("div");
  const page = renderAccounts(/** @type {any} */ (body), {
    accounts: { rows: () => list, listen: () => () => {}, check: async () => {}, keep: (r) => { list = list.map((x) => (x.upstream === r.upstream ? r : x)); } },
    agents: /** @type {any} */ ({ now: () => ({ entries: o.entries ?? [{ id: "copilot", name: "GitHub Copilot", state: "off" }, { id: "qoder", name: "Qoder", state: "connected" }] }), listen: () => () => {}, keep: () => {} }),
    signIn: (u) => void signIns.push(u),
    install: (id) => void installs.push(id),
    useResetCredit: async () => {},
    check: async (r, many) => void checks.push([r.upstream, many]),
    now: () => /** @type {any} */ ((o.now ?? groups)()),
    openNow: (r) => void opened.push(r),
    viewOnly: () => !!o.viewOnly,
    acts: /** @type {any} */ (acts),
    clock: () => T,
  }, {
    h: /** @type {any} */ (fakeH),
    api: async (path, x) => {
      calls.push([x?.method || "GET", path]);
      if (x?.body) writes.push(x.body);
      if (o.failure) throw new Error(o.failure);
      if (path.endsWith("/payment")) return { payment: { until: x.method === "POST" ? T + x.body.durationMs : null } };
      return {};
    },
    confirm: async () => false,
    dialog: /** @type {any} */ ((/** @type {any} */ d) => { dialogs.push(d); return { close() { d.onClose?.(); } }; }),
    menu: /** @type {any} */ ((/** @type {any[]} */ items) => void menus.push(items)),
    every: (fn, ms) => {
      ticks.push([fn, ms]);
      return () => {};
    },
  });
  return { body, acts, page, calls, writes, checks, opened, signIns, installs, dialogs, menus, ticks };
}

/** A card by its account. @param {any} body @param {string} upstream */
const cardOf = (body, upstream) => every(body, "acl-card").find((c) => c.attrs["data-upstream"] === upstream);

// (fails before: yes — no page said every account's plan at once)
test("the pure readings: the even pace's place, a reset's words, the line under a card, what spends each account, the resets ahead", () => {
  const list = /** @type {any[]} */ (rows());
  const [def, play, codex] = list;
  // 166 of the 5-hour window's 300 minutes have gone: an even pace is at 55 %.
  assert.equal(Math.round(Number(evenPace(def.account.windows[0], T)) * 100), 55);
  assert.equal(evenPace(codex.account.windows[0], T), null, "Codex named no length: no tick");
  assert.match(resetLine(def.account, def.account.windows[0], T), /^Resets .+ · in 2 h 14 m$/);
  assert.match(resetLine(play.account, play.account.windows[0], T), /^Back .+ · in 39 min$/, "a spent window says when it is back");
  assert.match(resetLine(def.account, def.account.windows[1], T), /^Resets \w{3} /, "three days off: its day, no countdown");

  const spent = footOf(list, play, T);
  assert.equal(spent?.tone, "error");
  assert.match(String(spent?.text), /^Spent until .+\. A chat on this account can switch to Default from its account pill\.$/);
  assert.match(String(footOf(list, codex, T)?.text), /^1 reset credit, saved for when the plan is spent · it expires /);
  const paced = { ...def, account: { ...def.account, windows: def.account.windows.map((/** @type {any} */ w) => (w.id === "opus" ? { ...w, pace: T + DAY } : w)) } };
  assert.match(String(footOf(list, paced, T)?.text), /^At this pace, its weekly Opus window runs out around /);
  assert.equal(footOf(list, def, T), null, "nothing to say: no line");

  const spend = spendersOf(/** @type {any} */ (groups()), new Set(list.filter((r) => !r.off).map((r) => r.upstream)));
  assert.deepEqual(spend.get("claude-code")?.map((s) => [s.title, s.role, s.run, s.waits]), [
    ["Migrate billing", "", false, true],
    ["Ship remote access", "lead", true, false],
    ["Reviewer · checks exec.js", "agent", true, false],
  ], "each chat at work or waiting for you, and each agent at work for one");
  assert.deepEqual(spend.get("codex")?.map((s) => s.title), ["Fix SSE reconnect"]);
  assert.equal(spend.has("lab"), false, "a provider's key is no account");
  assert.equal(spendWords(spend.get("claude-code") || []), "2 chats and 1 agent on it now");
  assert.equal(spendWords([]), "nothing on it now");

  const ahead = resetsAhead(list, T).map((x) => [x.words, x.spent]);
  assert.deepEqual(ahead.slice(0, 3), [["Work · 5-hour", true], ["Default · 5-hour", false], ["Codex · 5-hour", false]]);
  assert.ok(ahead.some(([w]) => w === "Default · weekly, weekly Opus"), "an account's windows that reset together are said once");
  assert.equal(cardName(list, def), "Claude Code · Default");
  assert.equal(cardName(list, codex), "Codex");

  // The row's glance says every account, not the fullest window alone (the owner's of 12-02): Work's spent plan is one
  // bar of four, and three can run.
  const g = limitsGlance(/** @type {any} */ (list));
  assert.deepEqual(g.bars.map((b) => [b.row.upstream, b.share, b.tone, b.ready]), [
    ["claude-code", 0.81, "warn", true],
    ["claude-code-work", 1, "error", false],
    ["codex", 0.22, "", true],
    ["cursor-sdk", null, "", true],
  ], "in the accounts' order; Grok not heard from and Qoder off draw none");
  assert.deepEqual([g.ready, g.on, g.tone], [3, 4, ""], "one spent beside accounts with room is no alarm");
  assert.deepEqual(g.spent.map((s) => [s.row.upstream, s.freeAt]), [["claude-code-work", T + 39 * MIN]]);
  assert.deepEqual(g.out, []);
});

// (fails before: yes — the row read the fullest window alone: one spent account's 100 % in red whatever the others had)
test("Accounts & limits' glance: red where no account can run, amber where each that can is near its limit, a signed-out account hollow, eight bars at most", () => {
  const [def, work, codex, cursor] = rows();
  const spentToo = row({ upstream: "codex", agentName: "Codex", account: acct({ spent: true, freeAt: null, reached: "rate_limit_reached" }) });
  const none = limitsGlance(/** @type {any} */ ([work, spentToo]));
  assert.deepEqual([none.ready, none.on, none.tone], [0, 2, "error"], "none can run: red");
  assert.deepEqual(none.spent.map((s) => [s.row.upstream, s.freeAt]), [["claude-code-work", T + 39 * MIN], ["codex", null]], "a plan stopped with no window to show it is spent with no time it frees");
  assert.deepEqual(none.bars.map((b) => b.share), [1, 1]);

  const near = limitsGlance(/** @type {any} */ ([def, work]));
  assert.deepEqual([near.ready, near.on, near.tone], [1, 2, "warn"], "the one that can run is near its limit: amber");
  assert.equal(limitsGlance(/** @type {any} */ ([def, codex])).tone, "", "one with room is enough");

  const covered = row({ upstream: "cc-extra", account: acct({ windows: [win({ usedPercent: 100, state: "spent" })], fullest: "five", extraCovers: true }) });
  const group = row({ upstream: "ag", account: acct({ windows: [win({ id: "pro", usedPercent: 100, state: "spent", models: ["gemini-3.1-pro"] })], fullest: "pro" }) });
  assert.deepEqual(limitsGlance(/** @type {any} */ ([covered, group])).bars.map((b) => [b.share, b.tone, b.ready]), [[1, "warn", true], [1, "warn", true]],
    "extra usage that pays past a spent window, or a window spent for some models alone: amber, and it can run");

  const out = row({ upstream: "grok", agentName: "Grok Build", account: acct({ identity: { kind: "none" }, signedOut: true }) });
  const unnamed = row({ upstream: "qoder", agentName: "Qoder", account: acct({ identity: null, identitySource: "turn", windows: [win({ usedPercent: 100, state: "spent" })], fullest: "five", spent: true, freeAt: T + H }) });
  const unknown = row({ upstream: "kiro", agentName: "Kiro", account: acct({ identity: null, identitySource: null }) });
  const said = limitsGlance(/** @type {any} */ ([cursor, out, unnamed, unknown]));
  assert.deepEqual(said.bars.map((b) => [b.row.upstream, b.out, b.ready, b.tone]), [["cursor-sdk", false, true, ""], ["grok", true, false, ""], ["qoder", false, false, "error"]],
    "signed out: a bar of its own that cannot run; someone signed in unnamed reads as its plan does; nothing known of who is signed in: none");
  assert.deepEqual(said.out.map((r) => r.upstream), ["grok"]);
  assert.deepEqual([said.ready, said.on], [1, 3]);

  // (fails before: yes — the review of x105: an account whose agent's program isn't on this computer counted as able to run)
  const gone = { ...codex, here: false };
  const away = limitsGlance(/** @type {any} */ ([def, gone]));
  assert.deepEqual(away.bars.map((b) => [b.row.upstream, b.share, b.gone, b.ready]), [["claude-code", 0.81, false, true], ["codex", null, true, false]],
    "its program gone: a bar of its own that cannot run, whatever its plan says");
  assert.deepEqual([away.ready, away.on, away.gone.map((r) => r.upstream), away.out], [1, 2, ["codex"], []]);
  assert.equal(limitsGlance(/** @type {any} */ ([gone])).tone, "error", "none can run here: red");
  // (fails before: yes — the outside review of 12-03: one whose program isn't here and that was never heard from was
  // left out, as if nothing were known of it)
  assert.deepEqual(limitsGlance(/** @type {any} */ ([{ ...unknown, here: false }])).gone.map((r) => r.upstream), ["kiro"], "its program gone, said first");

  const many = Array.from({ length: 10 }, (_, i) =>
    row({ upstream: `a${i}`, account: acct({ windows: [win({ usedPercent: i * 10, state: i === 7 ? "warning" : "ok" })], fullest: "five", ...(i === 2 ? { spent: true } : {}) }) }));
  const cut = limitsGlance(/** @type {any} */ (many));
  assert.equal(cut.bars.length, LIMIT_BARS);
  assert.deepEqual([cut.ready, cut.on], [9, 10], "the count says every account, past the bars drawn");
  assert.deepEqual(cut.bars.map((b) => b.row.upstream), ["a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9"], "those nearest their limit kept, in the accounts' order");
});

test("the bars as drawn: a track each, filled from the bottom, a sliver at the least; an outline alone where nobody is signed in", () => {
  const svg = barsSvg({ bars: [{ f: 0.5, color: "red" }, { f: 0.01, color: "grey" }, { f: null, color: "grey" }, { f: null, color: "grey", hollow: true }], bar: 3, height: 12, gap: 2, track: "silver" });
  assert.match(svg, /^<svg viewBox="0 0 18 12" width="18" height="12" aria-hidden="true">/, "four bars 3 wide, 2 apart");
  const rects = [...svg.matchAll(/<rect ([^>]*)\/>/g)].map((m) => m[1]);
  assert.deepEqual(rects, [
    'x="0" y="0" width="3" height="12" rx="1.5" style="fill:silver"',
    'x="0" y="6" width="3" height="6" rx="1.5" style="fill:red"',
    'x="5" y="0" width="3" height="12" rx="1.5" style="fill:silver"',
    'x="5" y="10.5" width="3" height="1.5" rx="1.5" style="fill:grey"',
    'x="10" y="0" width="3" height="12" rx="1.5" style="fill:silver"',
    'x="15.5" y="0.5" width="2" height="11" rx="1.5" fill="none" stroke-width="1" style="stroke:grey"',
  ]);
});

// (fails before: yes — a thread's chat read "lead" where its agent worked and no role where none did: Now's rows did not
// say whose thread a chat is, the page had no role for one, and its card counted a thread as a chat)
test("Spending now marks a thread's chat a thread, its sub-agent still an agent, and the card counts threads apart", () => {
  /** @param {string} id @param {string} chain @param {string} status @param {number} ago */
  const turn = (id, chain, status, ago) => ({ id, kind: "coding-agent", status, startedAt: T - ago, endedAt: null, meta: { chain, model: "gpt-5.5", agentKey: "codex", upstream: "codex" } });
  /** @type {Record<string, any>} */
  const chats = {
    c1: { title: "Ship remote access", project: "llmshim", when: T, unread: false, threads: ["t1", "t2"] },
    t1: { title: "Owner gate on every path", project: "llmshim", when: T, unread: false, threadOf: "c1", threads: [] },
    t2: { title: "Pairing sheet UI", project: "llmshim", when: T, unread: false, threadOf: "c1", threads: [] },
    c3: { title: "Fix SSE reconnect", project: "llmshim", when: T, unread: false, threads: [] },
  };
  const g = nowRows({
    runs: [turn("r1", "t1", "running", 2 * MIN), turn("r2", "t2", "paused", 3 * MIN), turn("r3", "c3", "running", 4 * MIN)],
    folds: new Map(),
    threads: new Map([["t1", [{ id: "sa1", origin: "agent", status: "running", card: { name: "Reviewer" }, description: "checks the gate", startedAt: T - MIN, model: "gpt-5.5", agent: "codex", upstream: "codex" }]]]),
    chats: (c) => chats[c] || null, unread: new Set(), holders: new Map(), now: T,
  });
  const spend = spendersOf(g, new Set(["claude-code", "codex"]));
  assert.deepEqual(spend.get("codex")?.map((s) => [s.title, s.role, s.waits]), [
    ["Pairing sheet UI", "thread", true],
    ["Owner gate on every path", "thread", false],
    ["Reviewer · checks the gate", "agent", false],
    ["Fix SSE reconnect", "", false],
  ], "a thread's chat is a thread, at work or waiting, whatever its agents do; the sub-agent at work for it an agent");
  assert.equal(spendWords(spend.get("codex") || []), "2 threads, 1 chat and 1 agent on it now");
  assert.equal(spendWords((spend.get("codex") || []).filter((s) => s.role !== "agent" && !s.waits)), "1 thread and 1 chat on it now", "the design's words");

  const { body } = open({ now: () => g });
  assert.match(textOf(cardOf(body, "codex")), /2 threads, 1 chat and 1 agent on it now/);
  assert.match(textOf(one(body, "acl-side")), /Codex · Plus\|Pairing sheet UI\|thread · waits\|Owner gate on every path\|thread\|Reviewer · checks the gate\|agent\|Fix SSE reconnect/);
});

// (fails before: yes — a chat read "lead" only while its own sub-agents worked, so one leading threads alone had no role;
// the owner's answer of 12-02: leading threads counts, as the design draws "Ship remote access v2")
test("Spending now marks a chat whose threads work or wait a lead; a finished thread leads nothing", () => {
  /** @param {string} id @param {string} chain @param {string} status @param {number} ago */
  const turn = (id, chain, status, ago) => ({ id, kind: "coding-agent", status, startedAt: T - ago, endedAt: null, meta: { chain, model: "gpt-5.5", agentKey: "codex", upstream: "codex" } });
  /** @type {Record<string, any>} */
  const chats = {
    c1: { title: "Ship remote access", project: "llmshim", when: T, unread: false, threads: ["t1"] },
    t1: { title: "Owner gate on every path", project: "llmshim", when: T, unread: false, threadOf: "c1", threads: [] },
    c2: { title: "Fix SSE reconnect", project: "llmshim", when: T, unread: false, threads: ["t2"] },
    t2: { title: "Pairing sheet UI", project: "llmshim", when: T, unread: false, threadOf: "c2", threads: [] },
  };
  /** @param {any[]} runs */
  const rolesOf = (runs) => {
    const g = nowRows({ runs, folds: new Map(), threads: new Map(), chats: (c) => chats[c] || null, unread: new Set(), holders: new Map(), now: T });
    return Object.fromEntries((spendersOf(g, new Set(["codex"])).get("codex") || []).map((s) => [s.title, s.role]));
  };
  assert.deepEqual(rolesOf([turn("r1", "c1", "running", MIN), turn("r2", "t1", "paused", 2 * MIN), turn("r3", "c2", "running", 3 * MIN)]), {
    "Ship remote access": "lead",
    "Owner gate on every path": "thread",
    "Fix SSE reconnect": "",
  }, "its thread waits for you: it leads; the other's thread runs nothing now, so it leads nothing");
  assert.equal(rolesOf([turn("r1", "c1", "running", MIN), turn("r2", "t1", "running", 2 * MIN)])["Ship remote access"], "lead", "its thread at work");
});

test("worker history states follow each Codex account with or without a quota meter", () => {
  const list = rows().map((r) => r.upstream === "codex" ? { ...r, workerHistory: "shared" } : r);
  list.push(row({ type: "codex", upstream: "workers", agent: "codex", agentName: "Codex", label: "Workers", added: true, workerHistory: "separate" }));
  const { body } = open({ rows: list });
  assert.match(textOf(cardOf(body, "codex")), /Worker history · Shared/);
  const quiet = every(body, "acl-qr").find((q) => q.attrs["data-upstream"] === "workers");
  assert.match(textOf(quiet), /Worker history · Separate/);
});

// (fails before: yes — no page)
test("the page: a card per account with windows, the plans that report none, the agents off, what spends each account and the resets", async () => {
  const { body, acts, opened } = open();
  const text = textOf(body);
  // Claude's two accounts named apart; Codex alone by its agent's name.
  assert.deepEqual(every(body, "acl-card").map((c) => c.attrs["data-upstream"]), ["claude-code", "claude-code-work", "codex"]);
  const def = cardOf(body, "claude-code");
  assert.match(textOf(def), /Claude Code · Default\|Max\|a••@example\.com · 2 chats and 1 agent on it now\|Weekly Opus 81%/);
  assert.ok(def.attrs.class.includes("is-warn"), "four-fifths of a window: amber");
  assert.equal(every(def, "acl-wp").length, 3, "each window that names its length has its even pace's tick");
  assert.equal(every(def, "acl-wp")[0].attrs.style, "left:55.3%");
  const play = cardOf(body, "claude-code-work");
  assert.ok(play.attrs.class.includes("is-error"));
  assert.match(textOf(play), /Northwind Labs · nothing on it now\|5-hour spent/);
  assert.match(textOf(one(play, "acl-foot")), /Spent until .+ can switch to Default/);
  const codex = cardOf(body, "codex");
  assert.equal(every(codex, "acl-wp").length, 0, "Codex named no length");
  assert.match(textOf(codex), /Codex\|Plus\|.*1 chat on it now\|5-hour 22%/);
  // The rest, each saying why it shows no window.
  assert.match(text, /Plans that don't report limits/);
  const quiet = every(body, "acl-qr").map((q) => [q.attrs["data-upstream"], textOf(q)]);
  assert.deepEqual(quiet.map(([u]) => u), ["cursor-sdk", "grok"]);
  assert.match(quiet[0][1], /Cursor\|Pro\|a••@example\.com · Cursor doesn't publish its plan's limits\./);
  assert.match(quiet[1][1], /Grok Build\|Not heard from yet\.\|Check now/);
  assert.match(text, /Off: Qoder, GitHub Copilot\. Their programs and switches stay in \|Settings › Coding agents/);
  // Beside: who spends each account, under its name and plan; a row opens its chat.
  const side = one(body, "acl-side");
  assert.match(textOf(side), /Spending now\|Default · Max\|Migrate billing\|waits\|Ship remote access\|lead\|Reviewer · checks exec\.js\|agent\|Codex · Plus\|Fix SSE reconnect/);
  assert.doesNotMatch(textOf(side), /Builder|On a key/);
  every(side, "acl-sr").find((b) => textOf(b).startsWith("Ship remote access"))?.dispatch("click");
  assert.deepEqual(opened.map((r) => r.key), ["chat:c1"]);
  assert.match(textOf(side), /Resets\|.+\|Work · 5-hour\|/);
  assert.equal(every(side, "acl-dot").length, 1, "the spent window's reset wears the red dot");
  // The head's acts: how old the oldest reading is, Check all, Add account.
  assert.match(textOf(acts), /Checking…\|Check all\|Add account/, "the stale Work is being checked");
  await settle();
});

// (fails before: yes — the page looked at Now every 15 s: opened first, as an address loads, it said "nothing on it now"
// of an account two chats ran on until then, the screenshots of 12-01)
test("Now's rows the left bar learns of after the page opened are drawn within two seconds", async () => {
  let shown = /** @type {any} */ ({ needs: [], works: [] });
  const { body, ticks } = open({ now: () => shown });
  await settle();
  assert.match(textOf(cardOf(body, "claude-code")), /nothing on it now/);
  assert.match(textOf(one(body, "acl-side")), /Nothing is spending a plan now\./);
  assert.equal(ticks.length, 1);
  assert.ok(ticks[0][1] <= 2000, `looked at every ${ticks[0][1]} ms`);
  shown = groups();
  ticks[0][0]();
  assert.match(textOf(cardOf(body, "claude-code")), /2 chats and 1 agent on it now/);
  assert.match(textOf(one(body, "acl-side")), /Ship remote access/);
});

// (fails before: yes — nothing checked a stale account as a page opened)
test("as it opens, a stale account whose plan reports windows is checked once, quietly; never on a view-only device", async () => {
  const a = open();
  await settle();
  assert.deepEqual(a.calls, [["POST", "/agent-accounts/claude-code-work/check"]], "only Work, read more than ten minutes ago; Cursor reports no windows, Grok isn't signed in");
  a.page.paint();
  await settle();
  assert.equal(a.calls.length, 1, "once an opening");
  assert.match(textOf(a.acts), /^Checked 11 min ago\|/, "the oldest reading's age");
  const b = open({ viewOnly: true });
  await settle();
  assert.deepEqual(b.calls, []);
});

// (fails before: yes — the page drew Check all, Add account, Check now, ⋯, Use a reset credit and the sign-ins on a
// view-only device's page too, each a write its server refuses that device, pressable there)
test("every act on the page is a write a view-only device's page hides (harness.css `data-writes`), its sign-ins too; a row of Spending now, which opens a chat, is none", async () => {
  const css = readFileSync("src/ui/harness.css", "utf8");
  assert.match(css, /\.view-only \[data-writes\] \{ display: none !important; \}/, "the page's view-only class hides them");
  /** Each button by its words, and whether it writes. @param {any[]} list */
  const marked = (list) => list.map((b) => [textOf(b) || b.attrs["aria-label"], "data-writes" in b.attrs]);
  // Codex spent, its reset credit offered.
  const { body, acts } = open({ viewOnly: true, rows: rows().map((r) => (r.upstream === "codex" ? { ...r, account: { ...r.account, spent: true } } : r)) });
  await settle();
  const pressed = [...buttonsOf(acts), ...buttonsOf(body)];
  const spenders = pressed.filter((b) => String(b.attrs.class).includes("acl-sr"));
  assert.ok(spenders.length > 0, "Spending now's rows");
  assert.deepEqual(marked(spenders).filter(([, w]) => w), [], "opening a chat is no write");
  const writes = marked(pressed.filter((b) => !spenders.includes(b)));
  for (const words of ["Check all", "Add account", "More", "Use a reset credit", "Check now"]) assert.ok(writes.some(([w]) => w === words), words);
  assert.deepEqual(writes.filter(([, w]) => !w), [], "each hidden on a view-only device's page");
  const signedOut = row({ account: acct({ identity: { kind: "none", label: "", plan: null, email: null, organization: null, detail: null, billing: null }, signedOut: true }) });
  const empty = open({
    viewOnly: true,
    rows: [signedOut],
    entries: [
      { id: "claude-code", name: "Claude Code", state: "connected", upstreams: ["claude-code"], primary: "claude-code" },
      { id: "codex", name: "Codex", state: "ready" },
      { id: "antigravity-acp", name: "Antigravity", state: "missing", install: {} },
    ],
  });
  assert.deepEqual(marked(buttonsOf(empty.body)), [["Sign in", true], ["Connect", true], ["Install…", true]]);
});

// (fails before: yes — no page)
test("Check all asks every account on that is signed in or not heard from; Add account names one beside an agent that keeps several", async () => {
  const { acts, checks, dialogs, menus } = open();
  await settle();
  buttonsOf(acts).find((b) => textOf(b).endsWith("Check all"))?.dispatch("click");
  await settle();
  assert.deepEqual(checks, [["claude-code", true], ["claude-code-work", true], ["codex", true], ["cursor-sdk", true], ["grok", true]]);
  // Claude Code keeps a login per account, Cursor a key per account; Codex and Grok keep one login on this computer.
  buttonsOf(acts).find((b) => textOf(b).endsWith("Add account"))?.dispatch("click");
  assert.deepEqual(menus[0]?.map((x) => x.label), ["Claude Code account…", "Cursor account…"]);
  menus[0][0].onClick();
  assert.equal(dialogs[0]?.title, "Add a Claude Code account");
});

// (fails before: yes — no page)
test("nobody signed in: the agents whose plans report limits, each with what signs it in", async () => {
  const signedOut = row({ account: acct({ identity: { kind: "none", label: "", plan: null, email: null, organization: null, detail: null, billing: null }, signedOut: true }) });
  const { body, acts, signIns, installs, calls } = open({
    rows: [signedOut],
    entries: [
      { id: "claude-code", name: "Claude Code", state: "connected", upstreams: ["claude-code"], primary: "claude-code" },
      { id: "codex", name: "Codex", state: "ready" },
      { id: "antigravity-acp", name: "Antigravity", state: "missing", install: {} },
    ],
  });
  assert.equal(acts.kids[0].hidden, true, "no head's acts with nothing to check");
  // (fails before: yes — `.acl-acts` and the page's buttons set their display, which outdid [hidden]: the page with
  // nobody signed in still showed Check all and Add account, the screenshot of 12-01)
  const css = readFileSync("src/ui/harness/library/library.css", "utf8");
  for (const cls of ["acl-acts", "acl-btn"]) assert.match(css, new RegExp(`\\.${cls}\\[hidden\\][^{]*\\{ display: none; \\}`), `.${cls}[hidden] is hidden`);
  const text = textOf(body);
  assert.match(text, /No coding agent is signed in/);
  assert.match(text, /Claude Code\|Claude Pro, Max or Team, or an API key\|Sign in/);
  assert.match(text, /Codex\|ChatGPT Plus, Pro or Business · Installed, not connected\|Connect/);
  assert.match(text, /Antigravity\|A Google account · Not installed\|Install…/);
  assert.match(text, /What they cost is in \|Settings › Usage stats/);
  const press = (/** @type {string} */ words) => buttonsOf(body).find((b) => textOf(b).endsWith(words))?.dispatch("click");
  press("Sign in");
  press("Connect");
  press("Install…");
  await settle();
  assert.deepEqual(signIns, ["claude-code"]);
  assert.deepEqual(installs, ["antigravity-acp"]);
  assert.deepEqual(calls, [["POST", "/coding-agents/codex/connect"]]);
});

// (fails before: yes — the row drew the fullest window's gauge and share, one spent account's red 100 %, and a red dot)
test("the left bar's row draws a bar per account and how many can run now, in words for its name; red once none can", async () => {
  const doc = stubDocument();
  const g = /** @type {any} */ (globalThis);
  const had = { EventSource: g.EventSource, fetch: g.fetch, addEventListener: g.addEventListener, removeEventListener: g.removeEventListener, localStorage: g.localStorage };
  const d = /** @type {any} */ (document);
  d.addEventListener = () => {};
  d.removeEventListener = () => {};
  g.EventSource = class { addEventListener() {} close() {} };
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [], projects: [], runs: [] }) });
  // Work is free again an hour from now, as the page reads the clock.
  let list = rows().map((r) => (r.upstream === "claude-code-work" ? { ...r, account: { ...r.account, freeAt: Date.now() + H } } : r));
  /** @type {(() => void)[]} */
  const heard = [];
  try {
    const { createSidebar } = await import("../src/ui/harness/sidebar.js");
    const host = /** @type {any} */ (document.createElement("div"));
    createSidebar(host, {
      onNew() {}, onSettings() {}, onHide() {}, onSelectChat() {}, onOpen() {}, onChanged() {},
      limits: { rows: () => /** @type {any} */ (list), listen: (/** @type {() => void} */ fn) => (heard.push(fn), () => {}) },
    });
    /** Every element under `el` that wears the class, itself first. @param {any} el @param {string} cls @returns {any[]} */
    const under = (el, cls) => [...(el.classList?.contains(cls) ? [el] : []), ...[...(el.children || [])].flatMap((k) => under(k, cls))];
    const row = under(host, "lib-row").find((el) => /^Accounts & limits/.test(el.textContent));
    const slot = under(row, "lib-limits")[0];
    const bars = under(slot, "lib-bars")[0];
    assert.equal(slot.textContent, "3/4", "three of the four accounts on can run now");
    assert.deepEqual([slot.classList.contains("is-warn"), slot.classList.contains("is-error")], [false, false]);
    assert.deepEqual([...String(bars.innerHTML).matchAll(/fill:(var\(--color-[\w-]+\))/g)].map((m) => m[1]), [
      "var(--color-sys-orange)", "var(--color-sys-red)", "var(--color-foreground-subtle)",
    ], "Default amber, Work red, Codex grey; Cursor's track alone, its plan says no share");
    assert.match(String(row.getAttribute("aria-label")), /^Accounts & limits, 3 of 4 accounts can run now\. Claude Code · Work is spent until \S/);

    // Every account spent: the count turns red, and the row says so in words.
    list = [rows()[1]];
    for (const fn of heard) fn();
    assert.equal(slot.textContent, "0/1");
    assert.equal(slot.classList.contains("is-error"), true);
    assert.match(String(row.getAttribute("aria-label")), /^Accounts & limits, 0 of 1 account can run now\. Claude Code · Work is spent/);

    // Codex's program gone from this computer: an outline, not counted, and said by name.
    list = [rows()[0], { ...rows()[2], here: false }];
    for (const fn of heard) fn();
    assert.equal(slot.textContent, "1/2");
    assert.match(String(under(slot, "lib-bars")[0].innerHTML), /stroke:var\(--color-foreground-subtle\)/, "its bar an outline");
    assert.match(String(row.getAttribute("aria-label")), /\. Codex's program isn't on this computer$/);

    // (fails before: yes — the review of 0.9.87: past LIMIT_BARS accounts the row drew fewer bars than its count, and
    // nothing said so) More accounts than it draws bars for: its words say how many it draws.
    list = Array.from({ length: LIMIT_BARS + 2 }, (_, i) => ({ ...rows()[0], upstream: `a${i}` }));
    for (const fn of heard) fn();
    assert.equal(slot.textContent, `${LIMIT_BARS + 2}/${LIMIT_BARS + 2}`);
    assert.equal([...String(under(slot, "lib-bars")[0].innerHTML).matchAll(/fill:var\(--color-sys-orange\)/g)].length, LIMIT_BARS);
    assert.equal(row.getAttribute("aria-label"), `Accounts & limits, ${LIMIT_BARS + 2} of ${LIMIT_BARS + 2} accounts can run now. its bars show the ${LIMIT_BARS} nearest their limit`);

    // No account has said how it stands: no bars, no count.
    list = [rows()[4]];
    for (const fn of heard) fn();
    assert.equal(slot.textContent, "");
    assert.equal(row.getAttribute("aria-label"), "Accounts & limits");
  } finally {
    for (const [k, v] of Object.entries(had)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
    doc.restore();
  }
});

// (fails before: yes — the Library had no such page, Settings no link to it, and its row no gauge)
test("the page is the Library's, its row in the left bar shows every account, and Settings › Coding agents links to it", () => {
  assert.ok(LIBRARY_PAGES.includes("accounts"));
  assert.equal(routeFor("library", { page: "accounts" }), "#/library/accounts");
  assert.deepEqual({ kind: parseRoute("#/library/accounts").kind, page: /** @type {any} */ (parseRoute("#/library/accounts")).page }, { kind: "library", page: "accounts" });
  const bar = readFileSync("src/ui/harness/sidebar.js", "utf8");
  assert.match(bar, /\{ id: "accounts", label: "Accounts & limits", icon: "gauge"/);
  assert.match(bar, /const g = limitsGlance\(cb\.limits\?\.rows\(\) \|\| \[\]\);/);
  assert.match(readFileSync("src/ui/harness/app.js", "utf8"), /limits: accountKeeper,/);
  assert.match(readFileSync("src/ui/harness/settings/agents.js", "utf8"), /routeFor\("library", \{ page: "accounts" \}\) \}, "Library › Accounts & limits"\)/);
});

const ordered = (until = 0) => rows().slice(0, 2).map((r, i) => ({
  ...r,
  account: { ...r.account, at: T },
  priority: {
    policy: { order: ["claude-code", "claude-code-work"] },
    askHandoff: true,
    payment: i ? { billing: "extra", review: until ? null : "current", until: until || null,
      credits: { balance: "37", at: T, source: "balance" },
      extra: { spent: 470, limit: 1000, currency: "USD", at: T, source: "/usage" } } : { billing: "plan" },
  },
}));

test("reordering keeps focus, announces the move and supports cancelling a keyboard drag", () => {
  const { body, dialogs, writes } = open({ rows: ordered() });
  buttonsOf(body).find((b) => textOf(b) === "Edit order")?.dispatch("click");
  const sheet = dialogs[0].body;
  buttonsOf(sheet).find((b) => b.attrs["aria-label"] === "Move Work up")?.dispatch("click");
  const top = () => one(sheet, "acl-grip");
  assert.ok(top()?.focused);
  const status = () => textOf(one(sheet, "acl-announcement"));
  assert.match(status(), /Work.*1 of 2/);
  top().dispatch("keydown", { key: " " });
  top().dispatch("keydown", { key: "ArrowDown" });
  const second = every(sheet, "acl-grip")[1];
  assert.ok(second.focused);
  assert.match(status(), /Work.*2 of 2/);
  second.dispatch("keydown", { key: "Escape" });
  assert.ok(top().focused);
  assert.match(top().attrs["aria-label"], /Work/);
  top().dispatch("keydown", { key: "ArrowDown", altKey: true });
  assert.match(status(), /Work.*2 of 2/);
  assert.equal(writes.length, 0);
});

test("a stale save keeps the reordered accounts and payment choice available for review", async () => {
  const { body, dialogs } = open({ rows: ordered(), failure: "The account order changed." });
  buttonsOf(body).find((b) => textOf(b) === "Edit order")?.dispatch("click");
  const d = dialogs[0];
  buttonsOf(d.body).find((b) => b.attrs["aria-label"] === "Move Work up")?.dispatch("click");
  one(d.body, "acl-block-paid").checked = true;
  d.actions.find((/** @type {any} */ a) => a.label === "Save order").onClick();
  await settle();
  assert.match(textOf(one(d.body, "cag-error")), /order changed/);
  assert.match(one(d.body, "acl-grip").attrs["aria-label"], /Work/);
  assert.ok(one(d.body, "acl-block-paid").checked);
  assert.ok(d.guard());
});

test("a legacy spending setting stays blocked until the person changes it", async () => {
  for (const monthlyLimitCents of [0, 12000]) {
    const rows = ordered();
    const policy = { order: rows[0].priority.policy.order, monthlyLimitCents };
    rows[0].priority.policy = policy;
    const { body, dialogs, writes } = open({ rows });
    buttonsOf(body).find((b) => textOf(b) === "Edit order")?.dispatch("click");
    const d = dialogs[0];
    const block = one(d.body, "acl-block-paid");
    assert.ok(block?.checked);
    assert.doesNotMatch(textOf(d.body), /US cents/);
    buttonsOf(d.body).find((b) => b.attrs["aria-label"] === "Move Work up")?.dispatch("click");
    d.actions.find((/** @type {any} */ a) => a.label === "Save order").onClick();
    await settle();
    assert.deepEqual(writes[0].policy, { order: [...policy.order].reverse(), monthlyLimitCents,
      returnToPrimary: false, onPaymentDenied: "skip" });
  }
});

test("account order edits stay local through refresh, keep the previous policy and never approve payment", async () => {
  const list = ordered();
  const { body, dialogs, calls, writes, page } = open({ rows: list });
  assert.doesNotMatch(textOf(body), /Backups/, "the order itself is the consent: Backups governs a route's own backups alone");
  assert.match(textOf(body), /Ask before a handoff/);
  buttonsOf(body).find((b) => textOf(b) === "Edit order")?.dispatch("click");
  const d = dialogs[0];
  assert.equal(d?.title, "Claude Code account order");
  const move = buttonsOf(d.body).find((b) => b.attrs["aria-label"] === "Move Work up");
  assert.ok(move);
  move.dispatch("click");
  one(d.body, "acl-return").checked = true;
  one(d.body, "acl-stop").checked = true;
  const block = one(d.body, "acl-block-paid");
  assert.equal(block.checked, false);
  block.checked = true;
  assert.match(textOf(d.body), /separate approval.*no guaranteed spending cap/);
  const save = d.actions.find((/** @type {any} */ a) => a.label === "Save order");
  assert.deepEqual(calls, []);
  list[0].label = "Personal";
  page.paint();
  save.onClick();
  await settle();
  assert.deepEqual(calls, [["PUT", "/account-priorities/claude-code"]]);
  assert.deepEqual(writes, [{ was: { order: ["claude-code", "claude-code-work"] },
    policy: { order: ["claude-code-work", "claude-code"], returnToPrimary: true, onPaymentDenied: "stop", blockPaid: true } }]);
  assert.deepEqual(list[0].priority.policy.order, ["claude-code", "claude-code-work"]);
  const disabled = open({ rows: list });
  buttonsOf(disabled.body).find((b) => textOf(b) === "Edit order")?.dispatch("click");
  disabled.dialogs[0].actions.find((/** @type {any} */ a) => a.label === "Disable").onClick();
  await settle();
  assert.deepEqual(disabled.writes, [{ was: list[0].priority.policy, policy: null }]);
  assert.doesNotMatch(textOf(open().body), /Edit order|Set order/);
});

test("automatic paid use shows separate balances, requires a decision and expires, and can be revoked", async () => {
  for (const duration of [0, H / 4, H]) {
    const { body, calls, dialogs, writes } = open({ rows: ordered() });
    assert.match(textOf(body), /37 credits/);
    assert.match(textOf(body), /\$4\.70 of \$10\.00 spent this month/);
    buttonsOf(body).find((b) => textOf(b) === "Allow paid use…")?.dispatch("click");
    await settle();
    const review = dialogs[0];
    assert.match(review?.description, /Work.*claude-code-work[\s\S]*without a spending cap/);
    assert.match(review.description, /all chats.*restart/i);
    assert.deepEqual(review.actions.map((/** @type {any} */ a) => a.label), ["Cancel", "Allow 15 minutes", "Allow one hour"]);
    assert.deepEqual(calls, []);
    const pick = review.actions[duration === H ? 2 : duration ? 1 : 0];
    pick.onClick();
    pick.onClick();
    await settle();
    assert.deepEqual(calls, duration ? [["POST", "/agent-accounts/claude-code-work/payment"]] : []);
    assert.deepEqual(writes, duration ? [{ billing: "extra", review: "current", durationMs: duration, uncapped: true }] : []);
  }
  const { body, calls } = open({ rows: ordered(T + H) });
  buttonsOf(body).find((b) => textOf(b) === "Revoke")?.dispatch("click");
  await settle();
  assert.deepEqual(calls, [["DELETE", "/agent-accounts/claude-code-work/payment"]]);
});
