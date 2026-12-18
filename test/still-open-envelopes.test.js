// @ts-check
// The envelopes still sealed for a chat's main agent, in what is still open (the owner's of 12-03: a thread's letter
// waited an hour unopened inside one long turn, and the Plan's Still open card said nothing was open): a row each on the
// card and in a done's "Also still open", whoever sent it — a chat's letter, a sub-agent's report —, never a line of the
// list a block says (their own list is said there, HarnessV4_Envelopes_Plan EN-D6) nor one the agent dismisses; and said
// again at the agent's next call once one waited sealed WAITS_LONG_MS in the turn with nothing said of it, each
// WAITS_LONG_MS while it stays so. The list's other kinds are still-open.test.js's and still-open-retold.test.js's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Archive } from "../src/services/memory/archive.js";
import { OPEN_MOST, WAITS_LONG_MS, createStillOpen, openList, openWords, sealedWaitText } from "../src/app/agent/still-open.js";
import { createSubagentRegistry } from "../src/app/agent/subagents.js";
import { listedLine, openedLetters, openedText } from "../src/app/agent/envelopes.js";
import { READERS, compose } from "../src/app/agent/checkpoint.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const NOW = 1_800_000_000_000;
/** A thread's letter, sealed an hour before NOW. @type {import("../src/app/agent/subagents.js").Envelope} */
const LETTER = { n: 3, from: "c2", description: "ZSwarm UI art", sender: 'the chat "ZSwarm UI art (Codex)" (c2)', subject: "The art pass is done", via: "chat", at: NOW - 3_600_000 };
/** A sub-agent's report, sealed a minute before NOW. @type {import("../src/app/agent/subagents.js").Envelope} */
const REPORT = { n: 4, from: "sa_1", description: "Audit", sender: 'sub-agent sa_1 ("Audit")', subject: "Audited", at: NOW - 60_000 };

// (fails before: yes — the owner's of 12-03: the list left the envelopes still sealed out, so the card said "nothing")
test("an envelope still sealed is a row of the card and a line of its own, whoever sent it — never a line, a key or a thing to dismiss of the list a block says", () => {
  const l = openList({ shells: [], agent: null, sealed: [LETTER, REPORT], now: NOW });
  assert.deepEqual(
    l.rows.map((r) => [r.key, r.view.group, r.view.tone, r.view.title, r.since]),
    [
      ["envelope:3", "waiting", "wait", "The art pass is done", LETTER.at],
      ["envelope:4", "waiting", "wait", "Audited", REPORT.at],
    ],
  );
  assert.equal(l.rows[0].view.detail, 'Envelope from the chat "ZSwarm UI art (Codex)" (c2) · 1 h ago · unopened: the agent has not read it yet');
  assert.deepEqual(l.plain, [
    '- envelope 3, from the chat "ZSwarm UI art (Codex)" (c2): "The art pass is done", still sealed, 1 h ago — open it with Filament\'s envelope tool',
    '- envelope 4, from sub-agent sa_1 ("Audit"): "Audited", still sealed, 1 min ago — open it with Filament\'s envelope tool',
  ]);
  assert.deepEqual([l.lines, l.keys, l.all], [[], [], []], "their own list says them where a block says the list");
  // One sealed before Filament kept when: no time said.
  const { at: _at, ...kept } = LETTER;
  assert.equal(openList({ shells: [], agent: null, sealed: [kept], now: NOW }).rows[0].view.detail, 'Envelope from the chat "ZSwarm UI art (Codex)" (c2) · unopened: the agent has not read it yet');
  // Past OPEN_MOST, the card's lines count the rest; every one keeps its row.
  const many = Array.from({ length: OPEN_MOST + 2 }, (_, i) => ({ ...REPORT, n: i + 1 }));
  const m = openList({ shells: [], agent: null, sealed: many, now: NOW });
  assert.equal(m.rows.length, OPEN_MOST + 2);
  assert.deepEqual([m.plain.length, m.plain.at(-1)], [OPEN_MOST + 1, "- and 2 more envelopes still sealed"]);
});

// (fails before: yes — the review of 12-03: a letter that asks for a reply, still sealed, was two rows of the card — its
// envelope's and its letter's)
test("a sealed letter that waits for the agent's reply is one row, its letter's, which says it is unopened; one whose letter the agent dismissed keeps its envelope's row", () => {
  const asks = { ...LETTER, letter: "lt_1" };
  const letters = [{ id: "lt_1", subject: LETTER.subject, from: "c2", who: LETTER.sender, at: NOW - 3_600_000 }];
  const l = openList({ shells: [], agent: null, sealed: [asks, REPORT], letters, now: NOW });
  assert.deepEqual(
    l.rows.map((r) => [r.key, r.view.detail]),
    [
      ["envelope:4", 'Envelope from sub-agent sa_1 ("Audit") · 1 min ago · unopened: the agent has not read it yet'],
      ["letter:lt_1", 'Letter from the chat "ZSwarm UI art (Codex)" (c2), 1 h ago · unopened: the agent has not read it yet, and it waits for its reply'],
    ],
  );
  assert.deepEqual(l.keys, ["letter:lt_1"], "the agent's list says the letter, as before");
  // Opened, its letter's row says it waits for the reply alone.
  const opened = openList({ shells: [], agent: null, sealed: [REPORT], letters, now: NOW });
  assert.equal(opened.rows.find((r) => r.key === "letter:lt_1")?.view.detail, 'Letter from the chat "ZSwarm UI art (Codex)" (c2), 1 h ago · waits for the agent\'s reply');
  // Its letter dismissed: still sealed, its envelope is a row of its own.
  const dismissed = openList({ shells: [], agent: null, sealed: [asks], letters, dismissed: { "letter:lt_1": "" }, now: NOW });
  assert.deepEqual(dismissed.rows.map((r) => [r.key, !!r.dismissed]), [["envelope:3", false], ["letter:lt_1", true]]);
});

/**
 * A sub-agents' registry on the test's clock, whose session keeps its messages in `store`, as a restart's next process
 * reads them. @param {() => number} now @param {Map<string, any[]>} [store]
 */
const registryOn = (now, store = new Map()) =>
  createSubagentRegistry({
    config: () => ({ agentLoop: {} }),
    log: () => {},
    events: { publish: () => {} },
    runs: null,
    now,
    context: /** @type {any} */ ({
      settings: () => ({ subagents: { pool: [{ model: "", seats: 4 }] }, loop: { permissions: "edit" } }),
      session: () => ({ cwd: tmpdir(), model: "m", projectId: "p1" }),
      view: async () => ({ text: "", turns: 0 }),
      brief: async () => null,
      modelProblem: () => null,
      mark: (/** @type {string} */ _c, /** @type {any} */ m) => ({ ...m, afterTurn: 1 }),
      reportWaits: () => {},
      saveQueue: (/** @type {string} */ chain, /** @type {any[]} */ list) => void store.set(chain, JSON.parse(JSON.stringify(list))),
      loadQueue: (/** @type {string} */ chain) => store.get(chain) || [],
    }),
    call: async () => {
      throw new Error("no launch here");
    },
  });
/** A thread's letter to chat "b". */
const THREADS = { text: "Done.", from: "c2", description: "ZSwarm UI art", sender: LETTER.sender, subject: LETTER.subject };

// (fails before: yes — the owner's of 12-03: a thread's letter sealed for the chat never reached the Plan's card)
test("the card of a chat lists the envelopes its registry keeps sealed — a thread's letter and a sub-agent's report alike —, each until it is opened, and none can be dismissed", () => {
  const root = tmpdir();
  let clock = NOW;
  const registry = registryOn(() => clock);
  const open = createStillOpen({ registry, now: () => clock });
  // A thread's letter with no turn running: sealed at once, kept for the chat.
  assert.deepEqual(registry.letter("b", THREADS), { ok: true, at: "sealed" });
  // A turn runs; a sub-agent's report comes into it ten minutes on, sealed at the agent's next step.
  clock += 600_000;
  const door = registry.openTurn({ chainId: "b", runId: "turn-1", cwd: root, mode: "edit", model: "m", thinking: null, fork: null });
  registry.hand("b", { id: "sa_1", text: "The report.", description: "Audit", sender: REPORT.sender, subject: "Audited" });
  door.inbox.take({ seal: true });
  clock += 60_000;
  const card = () => open.shown("b").items.map((x) => [x.key, x.dismissed, x.view.title, x.view.detail]);
  assert.deepEqual(card(), [
    ["envelope:1", false, LETTER.subject, `Envelope from ${LETTER.sender} · 11 min ago · unopened: the agent has not read it yet`],
    ["envelope:2", false, "Audited", `Envelope from ${REPORT.sender} · 1 min ago · unopened: the agent has not read it yet`],
  ]);
  assert.deepEqual(open.shown("b").lines.length, 2, "the card's own lines say them");
  // The agent's list holds none of them: a dismissal finds no such line, and both stay.
  assert.deepEqual(open.dismiss("b", ["envelope:1"]), { dismissed: [], unknown: ["envelope:1"], waits: [] });
  assert.equal(card().length, 2);
  // Opened, it leaves the card.
  door.inbox.open({});
  assert.deepEqual(card().map(([k]) => k), ["envelope:2"]);
  door.close();
});

// (fails before: yes — the review of 12-03: a sealed one's time was not among the fields kept for a restart, so after one
// the card said no time and a long wait counted from the turn's start alone)
test("an envelope keeps when it was sealed, and the letter it holds, through a restart", () => {
  const store = new Map();
  assert.deepEqual(registryOn(() => NOW, store).letter("b", { ...THREADS, letter: "lt_1" }), { ok: true, at: "sealed" });
  assert.deepEqual(registryOn(() => NOW + 60_000, store).envelopes("b").map((e) => [e.n, e.at, e.letter]), [[1, NOW, "lt_1"]]);
});

/** A chat's main agent's list over a real archive, its envelopes still sealed (`sealed`) and its sub-agents (`agents`) set by the test. */
function rig() {
  const dir = mkdtempSync(join(tmpdir(), "filament-still-open-sealed-"));
  const a = new Archive({ file: join(dir, "a.db") });
  const c = a.chainForKey("k1", { cwd: "H:\\p", client: "harness" }).id;
  const r = {
    c,
    /** @type {import("../src/app/agent/subagents.js").Envelope[]} */
    sealed: [],
    /** @type {import("../src/app/agent/still-open.js").OpenAgent[]} */
    agents: [],
    /** When each sub-agent's exchange ended, by its id. @type {Record<string, number>} */
    ended: {},
    clock: NOW,
    heard: () => a.metaOf(c, ["openHeard"])?.openHeard,
    close: () => {
      a.close();
      removeTreeSync(dir);
    },
  };
  const registry = {
    envelopes: (/** @type {string} */ chain) => (chain === c ? r.sealed : []),
    openWork: (/** @type {string} */ chain) => (chain === c ? r.agents : []),
    get: (/** @type {string} */ id) => (Object.hasOwn(r.ended, id) ? { chainId: c, status: "done", endedAt: r.ended[id] } : null),
  };
  const open = createStillOpen({ registry, archive: () => a, now: () => r.clock });
  return { r, open };
}

// (fails before: yes — the owner's of 12-03: a thread's letter waited sealed an hour inside one long turn, and nothing
// said it again: their list was said at the turn's start, after a compaction and at its end alone)
test("an envelope sealed WAITS_LONG_MS in a turn with nothing said of it: the next call says their list, again each WAITS_LONG_MS while one stays sealed — counted from their list said in the turn, its own sealing, or a done that named it", () => {
  const { r, open } = rig();
  const { c } = r;
  try {
    r.sealed = [LETTER];
    assert.equal(open.waited(c), null, "no turn begun: nothing weighed");
    open.begin(c);
    r.clock = NOW + WAITS_LONG_MS - 1_000;
    assert.equal(open.waited(c), null, "its turn's start listed it: counted from there, however long it was sealed before");
    r.clock = NOW + WAITS_LONG_MS;
    const w = open.waited(c);
    assert.deepEqual(w, { text: "", sealedText: sealedWaitText([LETTER], r.clock), keys: [], waits: [], sealed: ["envelope:3"], listed: false });
    assert.equal(
      w?.sealedText,
      '[Filament: one envelope is still sealed, for 1 h 20 min, oldest first:\n- envelope 3, from the chat "ZSwarm UI art (Codex)" (c2): The art pass is done.\nOpen it with Filament\'s envelope tool at your next stopping point: what it says waits for you until then.]',
    );
    assert.equal(open.waited(c, { opens: false }), null, "an agent that opens no envelopes is told none");
    assert.deepEqual(open.waited(c)?.sealed, ["envelope:3"], "not heard yet: weighed again at the next call");
    open.waitedHeard(c, /** @type {any} */ (w));
    assert.equal(r.heard(), undefined, "their list alone: nothing kept as heard of what is open");
    r.clock += WAITS_LONG_MS - 1_000;
    assert.equal(open.waited(c), null);
    r.clock += 1_000;
    const again = open.waited(c);
    assert.deepEqual(again?.sealed, ["envelope:3"], "still sealed WAITS_LONG_MS after it was said: said again");
    open.waitedHeard(c, /** @type {any} */ (again));
    // Opened; one sealed in the turn after waits from its own sealing.
    const t0 = r.clock;
    r.clock += 10 * 60_000;
    r.sealed = [{ ...REPORT, at: r.clock }];
    r.clock = t0 + WAITS_LONG_MS;
    assert.equal(open.waited(c), null, "sealed ten minutes ago");
    r.clock = t0 + 10 * 60_000 + WAITS_LONG_MS;
    const report = open.waited(c);
    assert.deepEqual(report?.sealed, ["envelope:4"]);
    // The block after a compaction lists them: counted from there.
    open.heard(c, []);
    const t1 = r.clock;
    r.clock = t1 + WAITS_LONG_MS - 1_000;
    assert.equal(open.waited(c), null, "a compaction's block listed it");
    // A done's "Also still open" named it: counted from there.
    assert.match(open.also(c, new Set()), /^Also still open, beside your graph: envelope 4, from sub-agent sa_1 \("Audit"\): "Audited", still sealed, /);
    const t2 = r.clock;
    r.clock = t1 + WAITS_LONG_MS;
    assert.equal(open.waited(c), null, "a done named it since");
    r.clock = t2 + WAITS_LONG_MS;
    assert.deepEqual(open.waited(c)?.sealed, ["envelope:4"]);
    // None sealed: nothing, however long.
    r.sealed = [];
    r.clock += 5 * WAITS_LONG_MS;
    assert.equal(open.waited(c), null);
  } finally {
    r.close();
  }
});

// (fails before: yes — the owner's of 12-03: a long wait said the changes that waited alone)
test("a change and an envelope that both waited long are said in one: the list, then the envelopes still sealed, and the chat keeps the list as heard", () => {
  const { r, open } = rig();
  const { c } = r;
  try {
    r.sealed = [LETTER];
    r.agents = [{ id: "sa_2", description: "add export", running: false, files: 2 }];
    r.ended.sa_2 = NOW - 3_600_000;
    open.begin(c);
    r.clock = NOW + WAITS_LONG_MS;
    const w = open.waited(c);
    assert.deepEqual(w && { keys: w.keys, waits: w.waits, sealed: w.sealed, listed: w.listed }, { keys: ["agent:sa_2:waits"], waits: ["agent:sa_2:waits"], sealed: ["envelope:3"], listed: true });
    assert.deepEqual([w?.text, w?.sealedText], [openWords(open.lines(c), "long"), sealedWaitText([LETTER], r.clock)]);
    open.waitedHeard(c, /** @type {any} */ (w));
    assert.deepEqual(r.heard(), { keys: ["agent:sa_2:waits"] }, "the list the chat keeps heard holds no envelope");
    r.clock += WAITS_LONG_MS;
    assert.deepEqual(open.waited(c)?.sealed, ["envelope:3"], "the change is said once a turn; the envelope again while sealed");
  } finally {
    r.close();
  }
});

// (fails before: yes — the review of 12-03: a turn that goes on from the last lists no envelope at its start, and was
// counted as one that did, so the reminder came up to WAITS_LONG_MS late)
test("a turn whose start lists no envelope — one that goes on from the last — weighs them from when they were last listed", () => {
  const { r, open } = rig();
  const { c } = r;
  try {
    r.sealed = [LETTER];
    open.begin(c);
    open.over(c);
    r.clock = NOW + 15 * 60_000;
    open.begin(c, { sealed: false });
    r.clock = NOW + WAITS_LONG_MS;
    assert.deepEqual(open.waited(c)?.sealed, ["envelope:3"], "listed at the turn before's start, twenty minutes ago");
    open.over(c);
    r.clock = NOW + 25 * 60_000;
    open.begin(c);
    r.clock = NOW + 25 * 60_000 + WAITS_LONG_MS - 1_000;
    assert.equal(open.waited(c), null, "a start that lists them: from there");
  } finally {
    r.close();
  }
});

// (fails before: yes — the review of 12-03: the reminder's lines put how long each waited after its subject, and a fold's
// reader of the letters opened took it as the subject's end)
test("the reminder lists each in their own list's words, which a fold's reader of the letters opened takes the subject from", () => {
  const list = [{ ...LETTER, n: 1 }];
  const opened = openedText(/** @type {any} */ ({ envelope: 1, sender: LETTER.sender, from: "c2", description: "", text: "Done.\n\n[Filament: letter lt_1, from the chat. It asks for no reply.]" }));
  const messages = [{ role: "user", content: sealedWaitText(list, NOW) }, { role: "user", content: opened }];
  assert.deepEqual(openedLetters(messages), [{ id: "lt_1", from: LETTER.sender, subject: LETTER.subject }]);
  assert.ok(sealedWaitText(list, NOW).includes(`\n${listedLine(list[0])}\n`), "the line their own list says");
});

// (fails before: yes — the review of 12-03: the reminder rode the still-open slot, past the gate that keeps the
// envelopes' words from an agent without the envelope tool)
test("at a call, the envelopes' reminder follows what is still open, for an agent that opens envelopes alone", () => {
  const facts = { open: "OPEN", sealed: "SEALED" };
  assert.deepEqual(compose("action", READERS.claude, facts).blocks.map((b) => [b.id, b.text]), [["still-open", "OPEN"], ["sealed", "SEALED"]]);
  assert.deepEqual(compose("action", READERS.codingWorker, facts).blocks.map((b) => b.id), ["still-open"]);
});
