// @ts-check
// HarnessV3-ACP AC5-5: a coding agent compacts its own session, asked by Filament — Claude Code's `/compact` through its
// ACP adapter, Codex's `thread/compact/start` — told what to keep where it takes instructions, and forked first where
// it can be, so Undo brings the session from before back. The words for it, then each bridge against its fake, then
// through the app: Compact now under the way own, the line under it, a typed `/compact`, and a message sent while it
// runs.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURES, FAKE_ACP_AGENT, startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { hookedIn } from "./helpers/fake-calls.js";
import { splitHead } from "./helpers/agent-head.js";
import { CONTEXT_HEAD } from "../src/adapters/agents/context.js";
import { SUMMARY_ACK } from "../src/app/sessions/compaction.js";
import { AGENT_CARRIES } from "../src/app/sessions/switch-question.js";
import { CARRY_FORMS } from "../src/services/session-settings.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { CodexBridge } from "../src/adapters/agents/codex/bridge.js";
import { COMPACTED_WORDS, COMPACTION_HEADER } from "../src/adapters/agents/compactions.js";
import { ownInstruction } from "../src/app/sessions/compactor.js";
import { agentHeld, agentSpent, ownAfter } from "../src/app/sessions/agent-line.js";
import { followOwnCompaction, ownCounted } from "../src/app/sessions/agent-copy.js";
import { createUpdateReader } from "../src/adapters/agents/acp/updates.js";
import { createAgentRun } from "../src/app/agent-run.js";
import { Archive } from "../src/services/memory/archive.js";
import { openWords } from "../src/app/agent/still-open.js";

/** The first message after the agent's own compaction, with nothing open: recall's list of the turns named (the owner's of 11-08). */
const AFTER = openWords([], "lost");
/** The fake agent's echo of that message, which says its tail. @param {number} n */
const echoAfter = (n) => new RegExp(`\\becho\\(${n}\\): [^\\n]*with how each answer ended\\.\\]$`);
import { compactionFacts, compactionWords, turnPhaseWords } from "../src/ui/harness/lib/labels.js";
import { NODE } from "./helpers/runtime.js";

const quiet = () => {};
const CODEX = join(FIXTURES, "fake-codex-app-server.mjs");
/** JSON lines of a file, oldest first. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** A harness turn's request: the person's words, naming the chat's newest compaction. @param {string} text @param {number} base */
const asked = (text, base) => ({ format: "anthropic", body: { model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] }, headers: { [COMPACTION_HEADER]: String(base) } });
/**
 * A bridge's turn, with the words the agent said in it.
 * @param {{ run: (o: any) => Promise<any> }} bridge @param {any} o
 */
async function said(bridge, o) {
  let words = "";
  const r = await bridge.run({ ...o, onEvent: (/** @type {any} */ ev) => (words += ev.type === "text" ? ev.text : "") });
  return { ...r, said: words };
}

let dir = "";
before(() => {
  dir = mkdtempSync(join(tmpdir(), "filament-agent-own-compaction-"));
});
after(async () => {
  await removeDirs(dir);
});

describe("what the agent is told, and the words for it", () => {
  test("what to keep: the person's words, on one line", () => {
    assert.equal(ownInstruction(""), "");
    assert.equal(ownInstruction("  the plan\n and the tests "), "the plan and the tests");
  });

  test("what the agent holds after its own compaction: what it said it holds after, from then; a compaction of Filament's since starts a fresh session", () => {
    const turn = { startedAt: 1000, endedAt: 2000, meta: { facts: { upstream: "ag", context: { held: 180_000, window: 200_000, source: "agent" } } } };
    const o = { turns: [turn], upstream: "ag", window: null };
    const own = { created_at: 3000, method: "own", detail: { before: 180_000, after: 18_000 } };
    assert.deepEqual(agentHeld({ ...o, compactions: [own] }), { held: 18_000, window: 200_000, estimated: false, endedAt: 3000 });
    assert.deepEqual(agentHeld({ ...o, compactions: [{ ...own, detail: { before: 180_000 } }] }), { held: 0, window: 200_000, estimated: false, endedAt: 3000, unsaid: true }, "an after it did not say: unsaid, nothing counted until its next turn");
    assert.equal(agentHeld({ ...o, compactions: [own, { created_at: 3500, method: "summary" }] }), null);
  });

  // (fails before: yes — the owner's of 12-03: nothing told a session that can go on no further from one that goes on)
  test("a session that can go on no further: its own compaction left it past the line, or a try of it failed with its context full", () => {
    const turn = { n: 1, startedAt: 1000, endedAt: 2000, meta: { facts: { upstream: "ag", context: { held: 180_000, window: 200_000, source: "agent" } } } };
    const o = { turns: [turn], upstream: "ag", window: null, compaction: { thresholdPercent: 85 } };
    const own = { created_at: 3000, method: "own", detail: { before: 180_000, after: 175_000 } };
    assert.deepEqual(agentSpent({ ...o, compactions: [own] }), { why: "own", held: 175_000, usable: 170_000, tried: false });
    assert.equal(agentSpent({ ...o, compactions: [{ ...own, detail: { before: 180_000, after: 18_000 } }] }), null, "room made");
    assert.equal(agentSpent({ ...o, compactions: [{ ...own, detail: { before: 180_000 } }] }), null, "an after it did not say");
    assert.equal(agentSpent({ ...o, compactions: [] }), null, "past the line, its own compaction still to come");
    const full = { n: 2, startedAt: 2500, meta: { failed: { at: 2600 }, facts: { upstream: "ag", full: true, context: { held: 199_000, window: 200_000, source: "agent" } } } };
    assert.deepEqual(agentSpent({ ...o, turns: [turn, full], compactions: [] }), { why: "full", turn: 2, tried: false });
    assert.equal(agentSpent({ ...o, turns: [turn, full], compactions: [{ created_at: 3000, method: "summary" }] }), null, "Filament compacted since: its next turn starts fresh from that");
    assert.equal(agentSpent({ ...o, turns: [turn, full], compactions: [{ ...own, detail: { before: 199_000, after: 18_000 } }] }), null, "the agent made room since");
    assert.equal(agentSpent({ ...o, turns: [turn, full], upstream: "other", compactions: [] }), null, "another agent's turn");
    // (fails before: yes — the review of the first round: a try that did no work is no turn the model reads, so a prompt
    // refused at once for its size went unseen, and one that switched away and back went on in the spent session)
    const refused = { n: 2, startedAt: 2500, meta: { failed: { at: 2510 }, facts: { upstream: "ag", full: true } } };
    assert.deepEqual(agentSpent({ ...o, tried: [turn, refused], compactions: [] }), { why: "full", turn: 2, tried: false }, "refused at once, before any work");
    const retry = { n: 3, startedAt: 4000, meta: { failed: { at: 4010 }, facts: { upstream: "ag", error: "transport" } } };
    assert.deepEqual(agentSpent({ ...o, tried: [turn, refused, retry], compactions: [] }), { why: "full", turn: 2, tried: true }, "a try since let it go, and counted nothing");
    assert.deepEqual(agentSpent({ ...o, compactions: [own], tried: [turn, retry] }), { why: "own", held: 175_000, usable: 170_000, tried: true });
    const counted = { n: 3, startedAt: 4000, endedAt: 4500, meta: { facts: { upstream: "ag", context: { held: 20_000, window: 200_000, source: "agent" } } } };
    assert.equal(agentSpent({ ...o, turns: [turn, full, counted], compactions: [] }), null, "a turn of a fresh session counted since");
    const other = { n: 3, startedAt: 4000, endedAt: 4500, meta: { facts: { upstream: "m" } } };
    assert.deepEqual(agentSpent({ ...o, turns: [turn, other], compactions: [own] }), { why: "own", held: 175_000, usable: 170_000, tried: false }, "the chat moved to another model since");
    assert.deepEqual(agentSpent({ ...o, turns: [turn, full, other], compactions: [] }), { why: "full", turn: 2, tried: false });
    assert.equal(agentSpent({ ...o, turns: [turn, other], compactions: [{ ...own, created_at: 5000 }] }), null, "a compaction made after the chat moved is none of this session's");
    const reported = { n: 3, startedAt: 2800, endedAt: 2900, meta: { own: true, facts: { upstream: "cx" } } };
    assert.deepEqual(agentSpent({ ...o, turns: [turn, reported], compactions: [own] }), { why: "own", held: 175_000, usable: 170_000, tried: false }, "another agent's own turn reporting back moves nothing");
    // (fails before: yes — the review of the second round: a try on another engine that failed at once cut the session's
    // compactions short, so its own compaction was missed where `agentHeld` read it, and the card came back)
    const elsewhere = { n: 2, startedAt: 2000, meta: { failed: { at: 2010 }, facts: { upstream: "m", error: "not signed in" } } };
    assert.deepEqual(agentSpent({ ...o, tried: [turn, elsewhere], compactions: [own] }), { why: "own", held: 175_000, usable: 170_000, tried: false });
    assert.equal(agentHeld({ ...o, compactions: [own] })?.held, 175_000, "what the gate's line reads too");
    // (fails before: yes — a Retry goes on in its row, which keeps its first start: what was made between the tries read
    // as made since, and the fresh session the Retry ran in was let go again)
    const retried = { ...turn, endedAt: 5000, meta: { lastStart: 4000, facts: { upstream: "ag", context: { held: 30_000, window: 200_000, source: "agent" } } } };
    assert.equal(agentSpent({ ...o, turns: [retried], compactions: [own] }), null, "compacted before the Retry began");
    assert.equal(agentHeld({ ...o, turns: [retried], compactions: [own] })?.held, 30_000);
    // (fails before: yes — the agent's own turn, which no send began, read as a try that let the spent session go)
    const woke = { n: 3, startedAt: 4000, meta: { own: { by: "ag" }, failed: { at: 4010 }, facts: { upstream: "ag" } } };
    assert.deepEqual(agentSpent({ ...o, tried: [turn, refused, woke], compactions: [] }), { why: "full", turn: 2, tried: false });
  });

  test("the page's: the boundary, its figures, and a message waiting for it", () => {
    assert.equal(compactionWords({ fromTurn: 1, toTurn: 4, method: "own" }), "turns 1–4 compacted by the agent, in its own session: it handed no summary over, so Filament's copy keeps the turns until Filament summarizes them");
    assert.equal(compactionFacts({ detail: { before: 120_000, after: 18_000, exact: true, model: "ag/fake-a", how: "agent-own", ms: 31_000 } }), " · 120k → 18k · 31.0 s · ag/fake-a");
    assert.equal(compactionFacts({ detail: { before: 120_000, exact: true, model: "cx/gpt-6-astra", how: "agent-own", ms: 4200 } }), " · at 120k · 4.2 s · cx/gpt-6-astra", "an agent that names no after");
    assert.equal(turnPhaseWords({ kind: "compacting", method: "own" }), "compacting first — the agent is compacting its own context; your message goes to it once that's done");
  });
});

// The lead's X14a+b, chat 4wtlhhsi: Claude Code's /compact said 580,045 → 29,743; the next turn's count fell from 579,402
// to 141,981 and was taken as a second compaction of the agent's, and the row, the meter and the line read 29,743.
describe("one compaction one row, and what the session holds after it (the lead's X14a+b)", () => {
  // (fails before: yes — every agent's fall to under half was taken as a compaction, Claude's adapter's too, which says
  // each of its own)
  test("a fall in what an agent that says its own compactions holds is none; an agent that says none still has its fall taken as one", () => {
    /** @param {boolean} reports */
    const fall = (reports) => {
      /** @type {string[]} */
      const notes = [];
      /** @type {any[]} */
      const events = [];
      const conv = /** @type {any} */ ({ sessionId: "s1" });
      const read = createUpdateReader({ out: { tools: [] }, conv, turn: { bridgePlan: () => null }, onEvent: (/** @type {any} */ e) => events.push(e), notes, reports });
      for (const used of [579_402, 141_981]) read({ sessionUpdate: "usage_update", used, size: 1_000_000 });
      return { compacted: read.compacted(), marks: events.filter((e) => e.type === "compaction").length, notes: notes.length, seen: conv.usedSeen };
    };
    assert.deepEqual(fall(true), { compacted: false, marks: 0, notes: 0, seen: 141_981 }, "Claude's adapter");
    assert.deepEqual(fall(false), { compacted: true, marks: 1, notes: 1, seen: 141_981 }, "an agent that says none, as Gemini CLI compressed its history");
  });

  // (fails before: yes — nothing kept what the first request after the agent's compaction held, nor its own id for it)
  test("the run keeps the first request counted after each of the agent's compactions, the turn's first before any, and the agent's own id for each", () => {
    const run = createAgentRun({ publish: () => {}, sink: { breakBlock: () => 0 }, now: () => 1000 });
    /** @param {number} input @param {number} cacheRead @param {number} cacheWrite */
    const call = (input, cacheRead, cacheWrite) => run.take({ type: "usage", usage: { used: input + cacheRead + cacheWrite }, call: { input, cacheRead, cacheWrite } });
    call(100, 141_000, 881);
    run.take({ type: "compaction", id: "u_1", state: "started" });
    run.take({ type: "compaction", id: "u_1", state: "completed", tokensBefore: 580_045, tokensAfter: 16_689 });
    call(48, 60_000, 7_700);
    call(48, 67_000, 700);
    const own = run.archive();
    assert.deepEqual(run.firstCall(), { held: 141_981, read: 141_000 });
    assert.deepEqual([own.left, own.cut?.compactionId, own.cut?.next, own.cut?.after], ["unsaid", "u_1", { held: 67_748, read: 60_000 }, 16_689]);
    const fell = createAgentRun({ publish: () => {}, sink: { breakBlock: () => 0 }, now: () => 1000 });
    fell.take({ type: "compaction", id: "fell:60000:12000", state: "completed", inferred: true });
    fell.take({ type: "usage", usage: { used: 12_100 }, call: { input: 100, cacheRead: 12_000, cacheWrite: 0 } });
    assert.deepEqual([fell.firstCall(), fell.archive().cut?.compactionId, fell.archive().cut?.next], [null, undefined, { held: 12_100, read: 12_000 }], "one Filament only inferred names no id of the agent's; a request after a compaction in the turn counts that one, not the one before the turn");
  });

  // (fails before: yes — the row kept the agent's own figure, which leaves out its prompt and tools and what it attached
  // again: 29,743 where the next request held 141,981)
  test("what its session holds after it: about the agent's figure and what its session held beside it last time, until a request counts it; the line's check reads either", () => {
    const counted = { method: "own", detail: { upstream: "cc", after: 67_748, agentAfter: 16_689, exact: true, firstRead: 60_000 } };
    assert.deepEqual(ownAfter({ rows: [counted], upstream: "cc", said: 29_743, share: 9_000 }), { after: 80_802, agentAfter: 29_743 }, "what the first request after its last one counted beside its figure");
    assert.deepEqual(ownAfter({ rows: [], upstream: "cc", said: 29_743, share: 9_000, bare: true }), { after: 38_743, agentAfter: 29_743 }, "else, its figure its messages alone (Claude's), its own share, as its sessions' starts measured it");
    const read = { method: "own", detail: { upstream: "cc", after: 70_000, exact: true, firstRead: 60_000 } };
    assert.deepEqual(ownAfter({ rows: [read], upstream: "cc", said: 29_743, bare: true }), { after: 89_743, agentAfter: 29_743 }, "else what the first request after its last one read from cache");
    // (fails before: yes — the review of X14a+b: Codex's figure may hold its prompt already, and its share was added again)
    assert.deepEqual(ownAfter({ rows: [read], upstream: "cc", said: 29_743, share: 9_000 }), { after: 29_743, agentAfter: 29_743 }, "a figure that may hold some of its prompt: nothing guessed beside it");
    assert.deepEqual(ownAfter({ rows: [{ ...counted, detail: { ...counted.detail, upstream: "cx" } }], upstream: "cc", said: 29_743 }), { after: 29_743, agentAfter: 29_743 }, "another agent's says nothing of this one's");
    assert.deepEqual(ownAfter({ rows: [{ ...counted, detail: { ...counted.detail, exact: false } }], upstream: "cc", said: 29_743, share: 9_000, bare: true }), { after: 38_743, agentAfter: 29_743 }, "nor does one still about");
    assert.equal(ownAfter({ rows: [counted], upstream: "cc", said: 0 }), null, "where it said no figure");
    const turn = { n: 1, startedAt: 1000, endedAt: 2000, meta: { facts: { upstream: "cc", context: { held: 579_402, window: 1_000_000, source: "agent" } } } };
    const o = { turns: [turn], upstream: "cc", window: null, compaction: { thresholdPercent: 10 } };
    /** @param {any} detail */
    const row = (detail) => ({ created_at: 3000, method: "own", detail: { upstream: "cc", before: 580_045, agentAfter: 29_743, ...detail } });
    const about = row({ after: 80_802, exact: false });
    assert.deepEqual(agentHeld({ ...o, compactions: [about] }), { held: 80_802, window: 1_000_000, estimated: true, endedAt: 3000 });
    assert.equal(agentSpent({ ...o, compactions: [about] }), null, "under the line, about");
    const exact = row({ after: 141_981, exact: true });
    assert.deepEqual(agentHeld({ ...o, compactions: [exact] }), { held: 141_981, window: 1_000_000, estimated: false, endedAt: 3000 });
    assert.deepEqual(agentSpent({ ...o, compactions: [exact] }), { why: "own", held: 141_981, usable: 100_000, tried: false }, "past it, once counted");
  });

  // (fails before: yes — X14a: a compaction heard twice was two rows; X14b: a row kept the agent's figure for good)
  test("the row: one per compaction the agent names; the request after it in its turn, or the next turn's first, counts what the session held after it", () => {
    const a = new Archive({ file: join(dir, "x14.db") });
    try {
      const chain = a.chainForKey("h:x14", { cwd: dir, client: "harness", model: "m-1" }).id;
      const turnIds = ["one", "two", "three"].map((w) => {
        const { turnId } = a.beginTurn(chain, { requestId: `x14-${w}`, userMessage: { role: "user", content: [{ type: "text", text: w }] } });
        a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `Echo: ${w}` }] } });
        return turnId;
      });
      const first = { summary: "SUMMARY ONE", cutAfter: null, before: 120_000, after: 16_689, ms: 900, compactionId: "u_1", next: { held: 67_748, read: 60_000 } };
      const o = { archive: a, chainId: chain, by: "Claude Code", upstream: "cc", session: "s1" };
      assert.ok(followOwnCompaction({ ...o, turnId: turnIds[1], compacted: first }));
      assert.equal(followOwnCompaction({ ...o, turnId: turnIds[1], compacted: first }), null, "heard again: no second row");
      const figures = () => a.getCompactions(chain).map((/** @type {any} */ c) => [c.detail.upstream, c.detail.after, c.detail.agentAfter, c.detail.firstRead, c.detail.exact, c.detail.compactionId]);
      assert.deepEqual(figures(), [["cc", 67_748, 16_689, 60_000, true, "u_1"]], "its figure the first request's after it, the agent's beside it");
      // One in the next turn that no request in it came after: about its figure and what the first one's request held beside it.
      followOwnCompaction({ ...o, turnId: turnIds[2], compacted: { summary: "SUMMARY TWO", cutAfter: null, before: 580_045, after: 29_743, compactionId: "u_2" } });
      assert.deepEqual(figures().at(-1), ["cc", 80_802, 29_743, undefined, false, "u_2"]);
      const call = { held: 141_981, read: 90_000 };
      assert.equal(ownCounted({ ...o, upstream: "cx", turn: 4, call }), false, "another agent's request says nothing of it");
      // (fails before: yes — the review of X14a+b: a turn that resumed another of the agent's sessions, or came after a
      // turn that worked in this one, counted what the row says nothing of)
      assert.equal(ownCounted({ ...o, session: "s2", turn: 4, call }), false, "another session's");
      assert.equal(ownCounted({ ...o, turn: 3, call }), false, "the turn it compacted in, whose first request came before it");
      const begun = (/** @type {string} */ w) => a.beginTurn(chain, { requestId: `x14-${w}`, userMessage: { role: "user", content: [{ type: "text", text: w }] } }).turnId;
      a.mergeTurnMeta(begun("/compact"), { command: "compact" });
      begun("four");
      assert.equal(ownCounted({ ...o, turn: 6, call }), false, "a turn worked in its session since");
      assert.equal(ownCounted({ ...o, turn: 5, call }), true, "its session's next turn's first request, a command's turn between");
      assert.deepEqual(figures().at(-1), ["cc", 141_981, 29_743, 90_000, true, "u_2"]);
      assert.equal(ownCounted({ ...o, turn: 5, call: { held: 150_000, read: 90_000 } }), false, "counted once");
      // Two in one turn, neither handing a summary over nor its cut known: alike in place, told apart by their ids.
      for (const id of ["u_3", "u_4"]) assert.ok(followOwnCompaction({ ...o, turnId: turnIds[2], pointer: true, compacted: { summary: "", cutAfter: null, before: 300_000, after: 20_000, compactionId: id } }), id);
      assert.deepEqual(a.getCompactions(chain).map((/** @type {any} */ c) => c.detail.compactionId), ["u_1", "u_2", "u_3", "u_4"]);
    } finally {
      a.close();
    }
  });

  // (fails before: yes — the row read was the newest in force whatever it was, so a summary Filament wrote for its copy
  // alone after the agent's own compaction kept what the agent's session held an estimate for good)
  test("the next turn's first request counts the agent's own compaction under a summary Filament wrote for its copy alone after it", () => {
    const a = new Archive({ file: join(dir, "x14-copy.db") });
    try {
      const chain = a.chainForKey("h:x14c", { cwd: dir, client: "harness", model: "m-1" }).id;
      const turnIds = ["one", "two"].map((w) => {
        const { turnId } = a.beginTurn(chain, { requestId: `x14c-${w}`, userMessage: { role: "user", content: [{ type: "text", text: w }] } });
        a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `Echo: ${w}` }] } });
        return turnId;
      });
      const o = { archive: a, chainId: chain, by: "Claude Code", upstream: "cc", session: "s1" };
      assert.ok(followOwnCompaction({ ...o, turnId: turnIds[1], compacted: { summary: "SUMMARY", cutAfter: null, before: 300_000, after: 20_000, compactionId: "u_1" } }));
      a.addCompaction(chain, { fromTurn: 1, toTurn: 2, summaryText: "Filament's, for its copy.", kind: "line", method: "summary", window: "harness", detail: { copy: "line" } });
      assert.equal(ownCounted({ ...o, turn: 3, call: { held: 150_000, read: 90_000 } }), true);
      assert.deepEqual(a.getCompactions(chain).filter((/** @type {any} */ c) => c.method === "own").map((/** @type {any} */ c) => [c.detail.after, c.detail.exact]), [[150_000, true]]);
    } finally {
      a.close();
    }
  });
});

describe("an ACP agent: Claude Code's /compact", () => {
  /** @type {AcpBridge} */ let bridge;
  before(() => {
    bridge = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile: join(dir, "acp-sessions.json") }));
  });
  after(() => bridge.shutdown());
  /** As Claude's adapter is: it publishes `/compact` and says how its compaction went. @param {string} id @param {Record<string, string>} [env] */
  const upstream = (id, env = {}) => ({
    id,
    name: id,
    type: "acp",
    acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CALLS: join(dir, `${id}-calls.jsonl`), FAKE_ACP_LOG: join(dir, `${id}-prompts.jsonl`), FAKE_ACP_CLAUDE: "1", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_SESSION_CAPS: "resume,close,fork,delete", ...env }, cwdDefault: dir, permissions: "allow-all" },
  });
  /** @param {any} up @param {string} text @param {number} base */
  const turn = (up, text, base) => said(bridge, { upstream: up, modelId: "fake-a", conversationId: "chat", ...asked(text, base) });
  /** The chat's session, once the agent published its commands in it. @param {any} up */
  const opened = async (up) => {
    const one = await turn(up, "one", 0);
    const two = await turn(up, "two", 0);
    await until(() => bridge.commandsOf(up.id, two.sessionId).length, "the agent's commands");
    assert.equal(two.sessionId, one.sessionId);
    return two;
  };

  test("forked first, then its /compact, told what to keep: the figures it says, listed by `record` before it answers; the next message goes on in the compacted session and lets the fork go", async () => {
    const up = upstream("own");
    const calls = () => lines(join(dir, "own-calls.jsonl"));
    const where = { upstream: up, conversationId: "chat", base: 0 };
    assert.equal(bridge.compacts(where), null, "no session to compact");
    const two = await opened(up);
    assert.equal(bridge.compacts(where), "fork");
    /** @type {any[]} */ const listed = [];
    /** @type {any[]} */ const events = [];
    const facts = await bridge.compactOwn({ ...where, keep: "the plan", fork: true, record: (f) => (listed.push(f), 7), onEvent: (ev) => events.push(ev) });
    // (fails before: yes — HarnessV4_Tasks C28: the summary the agent kept went no further than the page's row)
    const { compactionId, session, ...rest } = facts;
    assert.deepEqual(rest, { tokensBefore: 120_000, tokensAfter: 18_000, bare: true, ms: 31_000, usage: { input: 30, output: 900, cacheRead: 119_000, cacheWrite: 0, total: 119_930, cacheSeen: true }, forked: true, instructed: true, summary: "Kept: one | two (keeping the plan)" });
    // (fails before: yes — the lead's X14a: the agent's own id for it went nowhere, and what the session held as last seen
    // stayed the count from before it, which the next turn's fell under)
    assert.match(String(compactionId), /^u_own-/);
    assert.equal(session, two.sessionId, "the session it compacted, whose next turn alone counts what it held after");
    const conv = [...bridge.convs.values()].find((/** @type {any} */ c) => c.sessionId === two.sessionId);
    assert.deepEqual([conv?.usedSeen, conv?.usedSeenIn], [18_000, two.sessionId]);
    assert.deepEqual(listed, [facts]);
    assert.deepEqual(events.map((e) => e.state || "figures"), ["started", "completed", "figures"]);
    const fork = calls().find((c) => c.method === "session/fork");
    assert.equal(fork?.from, two.sessionId);
    assert.deepEqual(calls().filter((c) => c.method === "own compact").map((c) => [c.sessionId, c.told]), [[two.sessionId, "the plan"]], "compacted in the session itself, told what to keep");
    assert.equal(calls().some((c) => c.method === "session/resume"), false, "the fork is never opened");
    assert.deepEqual([bridge.compacts(where), bridge.compacts({ ...where, base: 7 })], [null, "fork"], "the session stands on its compaction now");

    const three = await turn(up, "three", 7);
    assert.equal(three.sessionId, two.sessionId);
    assert.match(three.said, /^echo\(2\): three/, "the session holds what its compaction kept, and the message");
    await until(() => calls().some((c) => c.method === "session/delete" && c.sessionId === fork.sessionId), "the fork deleted: the compaction can no longer be undone");
  });

  // (fails before: yes — a session that began without the chat before it, its seed off, was said to hold the whole
  // chat: its compaction would have moved Filament's copy past turns it never held)
  test("a session that began without the chat before it says so of its compaction: it holds less than the chat", async () => {
    const plain = upstream("owed");
    const up = { ...plain, acp: { ...plain.acp, seedHistory: false } };
    const where = { upstream: up, conversationId: "owed", base: 0 };
    const messages = [{ role: "user", content: "zero" }, { role: "assistant", content: "zero said" }, { role: "user", content: "one" }];
    const one = await said(bridge, { upstream: up, modelId: "fake-a", conversationId: "owed", format: "anthropic", body: { model: "m", max_tokens: 100, messages }, headers: { [COMPACTION_HEADER]: "0" } });
    await until(() => bridge.commandsOf(up.id, one.sessionId).length, "the agent's commands");
    const facts = await bridge.compactOwn({ ...where, keep: "", fork: true, record: () => 8 });
    assert.equal(facts.owes, true);
  });

  test("the summary it kept comes with its end, as ACP's compaction updates say it (claude-agent-acp 0.87, AC5-7)", async () => {
    const up = upstream("kept", { FAKE_ACP_COMPACT_CHUNKS: "1" });
    await opened(up);
    /** @type {any[]} */ const events = [];
    await bridge.compactOwn({ upstream: up, conversationId: "chat", base: 0, keep: "the plan", fork: true, record: () => 4, onEvent: (ev) => events.push(ev) });
    assert.match(String(events.find((e) => e.state === "completed")?.summary), /^Kept: .*one.*two.* \(keeping the plan\)$/);
  });

  // (fails before: yes — claude-agent-acp 0.87 says its compaction to a client that declares no compaction updates as
  // its call named `compact`, the figures in `rawOutput`, and Filament read only 0.76's mark: the /compact "ended
  // without a compaction")
  test("so it is read as the adapter says it to a client that declares no compaction updates (0.87): its call named `compact`", async () => {
    const up = upstream("named", { FAKE_ACP_COMPACT_FORM: "tool" });
    await opened(up);
    /** @type {any[]} */ const events = [];
    const facts = await bridge.compactOwn({ upstream: up, conversationId: "chat", base: 0, keep: "", fork: true, record: () => 5, onEvent: (ev) => events.push(ev) });
    assert.deepEqual([facts.tokensBefore, facts.tokensAfter, facts.ms], [120_000, 18_000, 31_000]);
    assert.deepEqual(events.filter((e) => e.state).map((e) => e.state), ["started", "completed"]);
  });

  test("and as 0.76 said it: its call marked `_meta.contextCompaction`", async () => {
    const up = upstream("marked", { FAKE_ACP_COMPACT_FORM: "0.76" });
    await opened(up);
    const facts = await bridge.compactOwn({ upstream: up, conversationId: "chat", base: 0, keep: "", fork: true, record: () => 6 });
    assert.deepEqual([facts.tokensBefore, facts.tokensAfter, facts.ms], [120_000, 18_000, 31_000]);
  });

  // (fails before: yes — what Claude Code kept whole outside its summary, its newest answer, was never read: the row
  // stood for all of the newest turn, and the copy kept none of it; the parity probe's `compaction.keptBetweenTurns`)
  test("what it kept whole outside its summary, its newest answer, handed on by the ids its own conversation gives them; nothing where it kept none", async () => {
    const up = upstream("answer", { FAKE_ACP_KEPT_ANSWER: "1" });
    await opened(up);
    assert.deepEqual((await bridge.compactOwn({ upstream: up, conversationId: "chat", base: 0, keep: "", fork: true, record: () => 8 })).kept, ["ans_2"]);
    const plain = upstream("answerplain");
    await opened(plain);
    assert.equal((await bridge.compactOwn({ upstream: plain, conversationId: "chat", base: 0, keep: "", fork: true, record: () => 9 })).kept, undefined);
  });

  test("an undo brings the session from before back: the fork opened as it was, the compacted session let go; the fork is the chat's session from then, closed when let go", async () => {
    const up = upstream("undo");
    const calls = () => lines(join(dir, "undo-calls.jsonl"));
    const where = { upstream: up, conversationId: "chat", base: 0 };
    const two = await opened(up);
    const facts = await bridge.compactOwn({ ...where, keep: "", fork: true, record: () => 3 });
    assert.equal(facts.instructed, false);
    assert.deepEqual(calls().filter((c) => c.method === "own compact").map((c) => c.told), [""], "told nothing to keep");
    const fork = calls().find((c) => c.method === "session/fork");
    const back = await turn(up, "three", 0);
    assert.equal(back.sessionId, fork.sessionId);
    assert.ok(calls().some((c) => c.method === "session/resume" && c.sessionId === fork.sessionId), "reopened");
    assert.match(back.said, /^echo\(3\): three/, "with the chat as it was before the compaction");
    await until(() => calls().some((c) => c.method === "session/close" && c.sessionId === two.sessionId), "the compacted session let go");
    assert.equal(calls().some((c) => c.method === "session/delete"), false, "the fork is the chat's session now");
    // (fails before: no — a guard the mutation pass asked for: no session an undo brought back was let go after)
    const four = await turn(up, "four", 9);
    assert.notEqual(four.sessionId, fork.sessionId, "a compaction of Filament's since: a fresh session");
    await until(() => calls().some((c) => c.method === "session/close" && c.sessionId === fork.sessionId), "the session the undo brought back, let go");
    assert.equal(calls().some((c) => c.method === "session/delete"), false, "closed, as the chat's sessions are: never deleted");
  });

  // (fails before: yes — the developer's Hunter of 11-01 on 1c8b72028: the attach set the session it held onto the
  // compaction the undo named, so its next turn went on in the compacted session and deleted the fork the undo brings
  // back)
  test("a /resume of the session the chat holds, after an undo of its compaction, leaves the move to the turn and names it: back to the session from before, the fork kept", async () => {
    const up = upstream("heldundo", { FAKE_ACP_ALLOW_LOAD: "1" });
    const calls = () => lines(join(dir, "heldundo-calls.jsonl"));
    /** The chat's `/resume sess_old1`. @param {number} base */
    const attach = (base) => bridge.attach({ upstream: up, modelId: "fake-a", cwdHint: null, conversationId: "chat", sessionId: "sess_old1", ...asked("/resume sess_old1", base) });
    assert.equal((await attach(0)).ok, true);
    const two = await opened(up);
    assert.equal(two.sessionId, "sess_old1");
    await bridge.compactOwn({ upstream: up, conversationId: "chat", base: 0, keep: "", fork: true, record: () => 3 });
    const fork = calls().find((c) => c.method === "session/fork");
    // Undo: the chat's newest compaction is the one before from here.
    const mark = calls().length;
    const at = await attach(0);
    assert.equal(at.ok, true, JSON.stringify(at));
    // (fails before: yes — the review of f98dc6d68: the attach answered with the session the chat held, and the command
    // said it attached that one, while the chat's next turn went on in the session from before and let it go)
    assert.deepEqual([at.session.sessionId, at.undone], [fork.sessionId, "sess_old1"], "the session the chat's turn goes on in, and the one let go");
    assert.deepEqual(calls().slice(mark).filter((c) => /^session\/(close|resume|load|new|fork|delete)$/.test(c.method)), [], "nothing opened, closed or deleted: the chat holds it");
    const back = await turn(up, "three", 0);
    assert.equal(back.sessionId, fork.sessionId, "the session from before the compaction, as the undo left the chat");
    assert.match(back.said, /^echo\(3\): three/, "with the chat as it was before the compaction");
    assert.equal(calls().some((c) => c.method === "session/delete"), false, "the fork kept");
  });

  test("where the agent forks no session: compacted in place; an undo then starts a fresh session", async () => {
    const up = upstream("inplace", { FAKE_ACP_SESSION_CAPS: "resume,close" });
    const calls = () => lines(join(dir, "inplace-calls.jsonl"));
    const where = { upstream: up, conversationId: "chat", base: 0 };
    const two = await opened(up);
    assert.equal(bridge.compacts(where), "session");
    assert.equal((await bridge.compactOwn({ ...where, keep: "", fork: true, record: () => 4 })).forked, false);
    assert.deepEqual(calls().filter((c) => c.method === "session/fork"), []);
    assert.notEqual((await turn(up, "three", 0)).sessionId, two.sessionId);
  });

  test("a compaction that fails: the agent's words, nothing listed, the fork deleted, the chat going on in its session", async () => {
    const up = upstream("fails", { FAKE_ACP_OWN_COMPACT: "fail" });
    const calls = () => lines(join(dir, "fails-calls.jsonl"));
    const where = { upstream: up, conversationId: "chat", base: 0 };
    const two = await opened(up);
    let listed = 0;
    await assert.rejects(bridge.compactOwn({ ...where, keep: "", fork: true, record: () => ++listed }), { message: "Not enough messages to compact." });
    assert.equal(listed, 0);
    const fork = calls().find((c) => c.method === "session/fork");
    await until(() => calls().some((c) => c.method === "session/delete" && c.sessionId === fork.sessionId), "the fork deleted");
    assert.equal((await turn(up, "three", 0)).sessionId, two.sessionId);
  });

  test("a stop while it compacts: its prompt cancelled, nothing listed, the fork deleted", async () => {
    const gate = join(dir, "acp-gate");
    const up = upstream("stops", { FAKE_ACP_OWN_COMPACT_GATE: gate });
    const calls = () => lines(join(dir, "stops-calls.jsonl"));
    const where = { upstream: up, conversationId: "chat", base: 0 };
    await opened(up);
    const stop = new AbortController();
    let listed = 0;
    const going = bridge.compactOwn({ ...where, keep: "", fork: true, record: () => ++listed, signal: stop.signal });
    await until(() => calls().some((c) => c.method === "own compact"), "the agent compacting");
    stop.abort();
    await assert.rejects(going, { message: "stopped while the agent compacted" });
    assert.equal(listed, 0);
    const fork = calls().find((c) => c.method === "session/fork");
    await until(() => calls().some((c) => c.method === "session/delete" && c.sessionId === fork.sessionId), "the fork deleted");
  });

  // (fails before: yes — HarnessV4_Tasks B9: a stop that cut the wait for the fork dropped the fork's answer, so the
  // session the agent then forked stayed in it, held by nothing)
  test("a stop while the agent forks: nothing asked of the session, and the fork it then makes is deleted", async () => {
    const gate = join(dir, "fork-gate");
    const up = upstream("forkstop", { FAKE_ACP_FORK_GATE: gate });
    const calls = () => lines(join(dir, "forkstop-calls.jsonl"));
    const where = { upstream: up, conversationId: "chat", base: 0 };
    await opened(up);
    const stop = new AbortController();
    let listed = 0;
    const going = bridge.compactOwn({ ...where, keep: "", fork: true, record: () => ++listed, signal: stop.signal });
    await until(() => calls().some((c) => c.method === "fork asked"), "the agent asked to fork");
    stop.abort();
    await assert.rejects(going);
    writeFileSync(gate, "");
    const fork = await until(() => calls().find((c) => c.method === "session/fork"), "the fork made after the stop");
    await until(() => calls().some((c) => c.method === "session/delete" && c.sessionId === fork.sessionId), "the fork deleted");
    assert.deepEqual([listed, calls().some((c) => c.method === "own compact")], [0, false], "nothing listed, nothing asked of the session");
  });

  // (fails before: yes — the agent's own compaction was no work on its process: an account signed out or removed
  // meanwhile stopped the process under it)
  test("an agent let go of while it compacts: it ends its compaction, then stops once the fork it made is deleted (the bug report's P3)", async () => {
    const gate = join(dir, "letgo-gate");
    // (fails before: no — a guard the mutation pass asked for: the agent answered the delete as it heard it, so an
    // agent stopped before its answer had still heard it)
    const up = upstream("letgo", { FAKE_ACP_OWN_COMPACT: "fail", FAKE_ACP_OWN_COMPACT_GATE: gate, FAKE_ACP_DELETE_MS: "300" });
    const calls = () => lines(join(dir, "letgo-calls.jsonl"));
    const where = { upstream: up, conversationId: "chat", base: 0 };
    await opened(up);
    const proc = [...bridge.procs.values()].find((p) => p.key.startsWith("letgo|"));
    const going = bridge.compactOwn({ ...where, keep: "", fork: true, record: () => 1 });
    await until(() => calls().some((c) => c.method === "own compact"), "the agent compacting");
    bridge.letGo(up.id);
    assert.equal(bridge.running(up.id), true, "its account is neither signed out nor removed meanwhile");
    writeFileSync(gate, "");
    await assert.rejects(going, { message: "Not enough messages to compact." });
    await until(() => proc.exited, "the agent stopped");
    const fork = calls().find((c) => c.method === "session/fork");
    assert.ok(calls().some((c) => c.method === "session/delete" && c.sessionId === fork.sessionId), "once the fork it made was deleted");
    assert.equal(bridge.running(up.id), false);
  });

  test("none where the agent says nothing of its compaction, publishes no /compact, or the chat's next message leaves the session", async () => {
    const silent = upstream("silent", { FAKE_ACP_CLAUDE: "" });
    const plain = upstream("plain", { FAKE_ACP_OWN_COMPACT: "" });
    for (const up of [silent, plain]) {
      await opened(up);
      assert.equal(bridge.compacts({ upstream: up, conversationId: "chat", base: 0 }), null, up.id);
    }
    const up = upstream("leaves");
    await opened(up);
    assert.equal(bridge.compacts({ upstream: up, conversationId: "chat", base: 5 }), null, "a compaction of Filament's since: the next message starts a fresh session");
    await assert.rejects(bridge.compactOwn({ upstream: up, conversationId: "chat", base: 5, keep: "", fork: true, record: () => 1 }), /nothing to compact in it/);
  });
});

test("after Codex compacts its own thread the next prompt gets one fresh repository reading from memory", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "filament-codex-repo-"));
  const log = join(cwd, "calls.jsonl");
  const app = await startApp({ memory: true, configure: cfg => {
    cfg.memory.autopilot = { enabled: true };
    cfg.upstreams = [{ id: "cx", name: "Codex", type: "codex", acp: { command: NODE, args: [CODEX], env: { FAKE_CODEX_CALLS: log, FAKE_CODEX_VERSION: "0.177.1" }, cwdDefault: cwd, permissions: "allow-all" } }];
    cfg.routes = [{ match: "cx/*", upstream: "cx", upstreamModel: "{1}", enabled: true }];
    cfg.agentLoop = { enabled: true, permissions: "auto", roots: [cwd], readerModel: "" };
  } });
  t.after(async () => { await app.stop(); await removeDirs(cwd); });
  let head = "abcdef1";
  const memory = /** @type {any} */ (app.app.memory);
  memory.brain.repoState = async place => ({ place, head, branch: "main", onBase: true, worktrees: [], own: [], commits: [], uncommitted: { files: 0, added: 0, removed: 0 } });
  const chat = await app.post("/api/sessions", { cwd, model: "cx/gpt-6-astra", preset: "plain" });
  assert.equal(chat.status, 200, await chat.clone().text());
  const path = "/api/sessions/" + (await chat.json()).id;
  const say = async content => {
    const res = await app.post(path + "/turns", { content, stream: false });
    assert.equal(res.status, 200, await res.text());
  };
  await say("Read the project.");
  await say("Continue.");
  const fold = await app.post(path + "/compact", { way: "own" });
  assert.equal(fold.status, 200, await fold.clone().text());
  assert.equal((await fold.json()).compaction.method, "own");
  head = "abcdef2";
  const start = lines(log).length;
  await say("Read it again.");
  const calls = lines(log).slice(start);
  const turn = calls.findIndex(c => c.method === "turn/start");
  assert.ok(turn > 0);
  const items = calls.slice(0, turn).filter(c => c.method === "thread/inject_items").flatMap(c => c.params.items);
  assert.equal(items.filter(i => i.role === "developer" && JSON.stringify(i).includes(head)).length, 1);
  assert.ok(!JSON.stringify(calls).includes("abcdef1"));
  assert.equal(calls[turn].params.input[0].text, "Read it again.");
});

describe("Codex: thread/compact/start", () => {
  /** @type {CodexBridge} */ let bridge;
  before(() => {
    bridge = new CodexBridge({ log: quiet, stateFile: join(dir, "codex-sessions.json") });
  });
  after(() => bridge.shutdown());
  /** @param {string} id @param {Record<string, string>} [env] */
  const upstream = (id, env = {}) => ({ id, name: id, type: "codex", acp: { command: NODE, args: [CODEX], env: { FAKE_CODEX_CALLS: join(dir, `${id}.jsonl`), ...env }, cwdDefault: dir, permissions: "allow-all" } });
  /** @param {any} up @param {string} text @param {number} base */
  const turn = (up, text, base) => said(bridge, { upstream: up, modelId: "gpt-6-astra", conversationId: "chat", ...asked(text, base) });
  /** What the fake heard, by method. @param {any} up @param {string} method */
  const heard = (up, method) => lines(join(dir, `${up.id}.jsonl`)).filter((m) => m.method === method);
  /** The thread the fork made, as Filament let go of it at once. @param {any} up @param {string} thread */
  const forkOf = (up, thread) => heard(up, "thread/unsubscribe").find((m) => m.params.threadId !== thread)?.params.threadId;

  test("forked first — kept on disk, let go of at once — then its compaction, a turn of its own, told nothing; the next message goes on in the compacted thread and deletes the fork", async () => {
    const up = upstream("cx");
    const where = { upstream: up, conversationId: "chat", base: 0 };
    assert.equal(bridge.compacts(where), null, "no thread to compact");
    await turn(up, "one", 0);
    const two = await turn(up, "two", 0);
    assert.equal(bridge.compacts(where), "fork");
    /** @type {any[]} */ const listed = [];
    /** @type {any[]} */ const events = [];
    const { ms, compactionId, session, ...facts } = await bridge.compactOwn({ ...where, keep: "the plan", fork: true, record: (f) => (listed.push(f), 5), onEvent: (ev) => events.push(ev) });
    assert.ok(ms >= 0);
    // (fails before: yes — the owner's of 12-14: Codex's own count of the thread as its compaction ended was never read,
    // so the Context card stood at "Not counted yet" over a thread Codex had just said holds 97K)
    assert.deepEqual(facts, { tokensBefore: 912, tokensAfter: 18_000, usage: { input: 2000, output: 2400, cacheRead: 118_000, cacheWrite: 0, total: 122_400, cacheSeen: true }, forked: true, instructed: false }, "what it held before, from its last turn; what it holds now, as Codex counted it once it had compacted");
    // (fails before: yes — the lead's X14a) And Codex's own id for it, its item's.
    assert.match(String(compactionId), /^cmp_/);
    assert.equal(session, two.sessionId, "the thread it compacted");
    assert.equal(listed.length, 1);
    assert.deepEqual(events.map((e) => e.state), ["started", "completed"]);
    const [fork] = heard(up, "thread/fork");
    assert.deepEqual(fork.params, { threadId: two.sessionId, cwd: two.cwd, ephemeral: false, excludeTurns: true });
    const forkId = forkOf(up, two.sessionId);
    assert.ok(forkId, "the fork let go of at once");
    assert.deepEqual(heard(up, "thread/compact/start").map((m) => m.params), [{ threadId: two.sessionId }]);

    const three = await turn(up, "three", 5);
    assert.equal(three.sessionId, two.sessionId);
    await until(() => heard(up, "thread/delete").some((m) => m.params.threadId === forkId), "the fork deleted");
  });

  test("what Codex counted once it had compacted is what its thread holds: its next compaction starts from it; a Codex that says none leaves the count it had", async () => {
    const up = upstream("cxheld");
    const where = { upstream: up, conversationId: "chat", base: 0 };
    await turn(up, "one", 0);
    await bridge.compactOwn({ ...where, keep: "", fork: false, record: () => 2 });
    const again = await bridge.compactOwn({ ...where, base: 2, keep: "", fork: false, record: () => 3 });
    assert.deepEqual([again.tokensBefore, again.tokensAfter], [18_000, 18_000]);
    const none = upstream("cxheldnone", { FAKE_CODEX_COMPACT_HELD: "0" });
    await turn(none, "one", 0);
    const first = await bridge.compactOwn({ ...where, upstream: none, keep: "", fork: false, record: () => 2 });
    const second = await bridge.compactOwn({ ...where, upstream: none, base: 2, keep: "", fork: false, record: () => 3 });
    assert.deepEqual([first.tokensAfter, second.tokensBefore, second.tokensAfter], [0, first.tokensBefore, 0], "its compaction's own model call is no count of what the thread holds");
  });

  test("an undo brings the thread from before back", async () => {
    const up = upstream("cxundo");
    const where = { upstream: up, conversationId: "chat", base: 0 };
    await turn(up, "one", 0);
    const two = await turn(up, "two", 0);
    await bridge.compactOwn({ ...where, keep: "", fork: true, record: () => 2 });
    const forkId = forkOf(up, two.sessionId);
    const back = await turn(up, "three", 0);
    assert.equal(back.sessionId, forkId);
    assert.ok(heard(up, "thread/resume").some((m) => m.params.threadId === forkId), "reopened");
    assert.deepEqual(heard(up, "thread/delete"), [], "the fork is the chat's thread now");
  });

  test("a compaction that fails: Codex's error, nothing listed, the fork deleted, the chat going on in its thread", async () => {
    const up = upstream("cxfail", { FAKE_CODEX_COMPACT: "fail" });
    const where = { upstream: up, conversationId: "chat", base: 0 };
    const one = await turn(up, "one", 0);
    let listed = 0;
    await assert.rejects(bridge.compactOwn({ ...where, keep: "", fork: true, record: () => ++listed }), /stream disconnected before completion/);
    assert.equal(listed, 0);
    const forkId = forkOf(up, one.sessionId);
    await until(() => heard(up, "thread/delete").some((m) => m.params.threadId === forkId), "the fork deleted");
    assert.equal((await turn(up, "two", 0)).sessionId, one.sessionId);
  });

  test("a stop while it compacts: its turn interrupted, nothing listed", async () => {
    const gate = join(dir, "codex-gate");
    const up = upstream("cxstop", { FAKE_CODEX_COMPACT_GATE: gate });
    const where = { upstream: up, conversationId: "chat", base: 0 };
    await turn(up, "one", 0);
    const stop = new AbortController();
    let listed = 0;
    const going = bridge.compactOwn({ ...where, keep: "", fork: false, record: () => ++listed, signal: stop.signal });
    await until(() => heard(up, "thread/compact/start").length, "Codex compacting");
    stop.abort();
    await assert.rejects(going, { message: "stopped while Codex compacted" });
    assert.equal(listed, 0);
    assert.equal(heard(up, "turn/interrupt").length, 1);
  });

  // (fails before: yes — with no clock on the compaction (HarnessV3-FailurePoints §4 B), nothing ended its wait once
  // the app-server had ended: the compaction waited for Codex's answer for ever)
  test("the app-server ends while Codex compacts: the compaction fails in the process's words, nothing listed", async () => {
    const up = upstream("cxgone", { FAKE_CODEX_COMPACT_GATE: join(dir, "cxgone-gate-never") });
    const where = { upstream: up, conversationId: "chat", base: 0 };
    await turn(up, "one", 0);
    let listed = 0;
    const going = bridge.compactOwn({ ...where, keep: "", fork: false, record: () => ++listed });
    await until(() => heard(up, "thread/compact/start").length, "Codex compacting");
    /** @type {any} */ (bridge.procs.get(up.id)).child.kill();
    await assert.rejects(going, /agent process exited/);
    assert.equal(listed, 0);
  });

  // (fails before: yes — Codex's compaction was no work on the app-server: an account signed out or removed meanwhile
  // stopped the app-server under it)
  test("an app-server let go of while Codex compacts: it ends the compaction, then stops once the thread it made is deleted (the bug report's P3)", async () => {
    const gate = join(dir, "cxletgo-gate");
    // (fails before: no — a guard the mutation pass asked for: Codex answered the delete as it heard it, so an
    // app-server stopped before its answer had still heard it)
    const up = upstream("cxletgo", { FAKE_CODEX_COMPACT: "fail", FAKE_CODEX_COMPACT_GATE: gate, FAKE_CODEX_DROP_MS: "300" });
    const where = { upstream: up, conversationId: "chat", base: 0 };
    const one = await turn(up, "one", 0);
    const proc = bridge.procs.get(up.id);
    assert.ok(proc, "the app-server runs");
    const going = bridge.compactOwn({ ...where, keep: "", fork: true, record: () => 1 });
    await until(() => heard(up, "thread/compact/start").length, "Codex compacting");
    bridge.letGo(up.id);
    assert.equal(bridge.running(up.id), true, "its account is neither signed out nor removed meanwhile");
    writeFileSync(gate, "");
    await assert.rejects(going, /stream disconnected before completion/);
    await until(() => proc.exited, "the app-server stopped");
    assert.ok(heard(up, "thread/delete answered").some((m) => m.params.threadId === forkOf(up, one.sessionId)), "once the thread it made was deleted");
    assert.equal(bridge.running(up.id), false);
  });
});

describe("through the app", () => {
  const SUMMARY = "SUMMARY: the turns so far, condensed.";
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  let gate = "";
  /** @param {string} id */
  const calls = (id) => lines(join(root, `${id}-calls.jsonl`));
  /** @param {string} id */
  const prompts = (id) => lines(join(root, `${id}-prompts.jsonl`));
  /** How Filament's own model answers while a test scripts it (a loop turn that uses a tool); else the summary. @type {((call: any) => any) | null} */
  let loopScript = null;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-agent-own-compaction-app-"));
    projDir = join(root, "project");
    gate = join(root, "gate");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    // Filament's own writer, for the compactions the agent does not make.
    up = await fakeUpstream((call) => loopScript?.(call) || anthropicReply(SUMMARY, { model: "m-1", usage: { input_tokens: 10, output_tokens: 5 } }));
    /** @param {string} id @param {Record<string, string>} [env] */
    const agent = (id, env = {}) => ({
      id,
      name: id,
      type: "acp",
      acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CALLS: join(root, `${id}-calls.jsonl`), FAKE_ACP_LOG: join(root, `${id}-prompts.jsonl`), FAKE_ACP_CLAUDE: "1", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_SESSION_CAPS: "resume,close,fork,delete", ...env }, cwdDefault: projDir, permissions: "allow-all", hints: false },
    });
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [
          agent("own"),
          agent("ownfails", { FAKE_ACP_OWN_COMPACT: "fail" }),
          agent("ownkeeps", { FAKE_ACP_OWN_COMPACT: "keeps" }),
          agent("ownbare", { FAKE_ACP_OWN_COMPACT: "keeps", FAKE_ACP_COMPACT_FORM: "tool" }),
          agent("owngate", { FAKE_ACP_OWN_COMPACT_GATE: gate }),
          agent("ownanswer", { FAKE_ACP_KEPT_ANSWER: "1" }),
          agent("plain", { FAKE_ACP_CLAUDE: "", FAKE_ACP_OWN_COMPACT: "" }),
          { id: "cx", name: "Codex", type: "codex", acp: { command: NODE, args: [CODEX], env: { FAKE_CODEX_CALLS: join(root, "cx.jsonl") }, cwdDefault: projDir, permissions: "allow-all" } },
          // A Codex that says nothing of what its thread holds once it has compacted.
          { id: "cxnone", name: "Codex", type: "codex", acp: { command: NODE, args: [CODEX], env: { FAKE_CODEX_CALLS: join(root, "cxnone.jsonl"), FAKE_CODEX_COMPACT_HELD: "0" }, cwdDefault: projDir, permissions: "allow-all" } },
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "m-1": { input: 1, output: 1, contextTokens: 200000 } } },
        ];
        cfg.routes = [
          ...["own", "ownfails", "ownkeeps", "ownbare", "owngate", "ownanswer", "plain", "cx", "cxnone"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true })),
          { match: "m-1", upstream: "m", upstreamModel: "{model}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });
  /** @param {string} path @param {any} [init] */
  const json = async (path, init) => (await shim.api(path, init)).json();
  /** @param {string} id */
  const at = (id) => `/api/sessions/${encodeURIComponent(id)}`;
  /** A session on `model`, its compaction model Filament's writer. @param {string} model @param {any} [compaction] */
  // Each session makes room by itself at the line (Automatic) unless a test says otherwise: asking first is the
  // default (HarnessV4_Tasks C26).
  const open = async (model, compaction = {}) => String((await json("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", settings: { context: { compaction: { model: "m-1", mode: "auto", ...compaction } } } } })).id);
  /** The turn's reply, its words, and its record. @param {string} id @param {string} content */
  const say = async (id, content) => {
    const res = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(res.status, 200, await res.clone().text());
    const reply = await res.json();
    const text = (reply.content || []).filter((/** @type {any} */ b) => b.type === "text").map((/** @type {any} */ b) => b.text).join("");
    return { reply, text, rec: await shim.record(String(res.headers.get("x-filament-request-id"))) };
  };
  /** Compact now. @param {string} id @param {any} body */
  const compact = (id, body) => shim.api(`${at(id)}/compact`, { method: "POST", body });
  /** The session's compaction rows. @param {string} id */
  const rows = (id) => /** @type {any} */ (shim.app.memory.archive).getCompactions(id);
  /** What the turn's composition said of the compaction and the agent. @param {any} rec */
  const composed = (rec) => (rec.changes || []).filter((/** @type {string} */ x) => /^compose: (agent|compaction):/.test(x));
  /** The sessions an agent was asked to compact, and what it was told. @param {string} id */
  const compacted = (id) => calls(id).filter((c) => c.method === "own compact");

  test("Compact now, the way own: the agent compacts its session itself, forked first, told nothing to keep; its row, its figures, Undo; the next message goes on in the compacted session and lets the fork go", async () => {
    const id = await open("own/fake-a");
    await say(id, "one");
    await say(id, "two");
    /** @type {any[]} */
    const said = [];
    const off = shim.app.events.subscribe("compactions", (/** @type {any} */ p) => p?.type === "compaction-progress" && p.chainId === id && said.push(p.progress));
    const res = await compact(id, { way: "own" });
    off();
    const done = await res.json();
    assert.equal(res.status, 200, JSON.stringify(done));
    // (fails before: yes — HarnessV4_Tasks U3-5: the agent compacting its own session outside a turn said nothing while
    // it ran; only Filament's own writing had a job) who compacts, that it is the agent's own, that it can be stopped
    assert.deepEqual([said[0]?.door, said[0]?.own, said[0]?.stoppable], ["manual", true, true], JSON.stringify(said));
    assert.ok(said.some((p) => /^\S.* compacts its own session$/.test(p?.step || "")), JSON.stringify(said));
    assert.equal(said.at(-1), null, "and its end");
    assert.deepEqual([done.compaction.method, done.compaction.kind, done.compaction.fromTurn, done.compaction.toTurn], ["own", "manual", 1, 2]);
    const { attached, after, compactionId, session: inSession, ...detail } = done.compaction.detail;
    // What it holds after: about the agent's own figure and its own share, until its next request counts it (the lead's X14b).
    assert.deepEqual(detail, { before: 120_000, agentAfter: 18_000, exact: false, model: "own/fake-a", by: "own", upstream: "own", how: "agent-own", ms: 31_000, forked: true });
    assert.ok(after >= 18_000, String(after));
    assert.match(String(compactionId), /^u_own-/);
    assert.match(String(inSession), /^sess_/);
    // (fails before: yes — the review of cb2d2d1f0: a summary handed over on request kept no block, so what starts from
    // the copy lost what a summary of Filament's brings back) Here, the reply that ended turn 2.
    assert.ok(attached?.hash && attached.tokens > 0, JSON.stringify(attached));
    assert.equal(done.note, `compaction: turns 1–2 compacted on request by the agent itself (own/fake-a), in its own session — 120,000 → about ${after.toLocaleString()} tokens; Filament's copy of the chat starts from its summary; a fork keeps the session from before, for Undo`);
    // (fails before: yes — HarnessV4_Tasks C28: the row kept no summary, so Filament's copy kept every turn)
    assert.ok(done.compaction.chars > 0 && /^Kept: /.test(String(done.boundary.text || "")), JSON.stringify(done.boundary));
    assert.equal(done.boundary.undoable, true);
    const [session] = calls("own").filter((c) => c.method === "session/new").map((c) => c.sessionId);
    assert.deepEqual(compacted("own").map((c) => [c.sessionId, c.told]), [[session, ""]]);
    const ops = (await json("/api/ops?kinds=compaction&limit=20")).ops || [];
    const d = ops.find((/** @type {any} */ o) => o.detail?.chainId === id)?.detail || {};
    assert.deepEqual([d.how, d.method, d.trigger, d.forked, d.inputTokens, d.outputTokens, d.cacheReadTokens, d.cacheWriteTokens], ["agent-own", "own", "manual", true, 30, 900, 119_000, 0], "what it cost, as the agent counted it");
    const again = await compact(id, { way: "own" });
    assert.deepEqual([again.status, (await again.json()).error], [409, "nothing to compact: the agent compacted its own context after turn 2, and no turn has finished since"]);

    const fork = calls("own").find((c) => c.method === "session/fork")?.sessionId;
    const { text } = await say(id, "three");
    assert.deepEqual([prompts("own").at(-1)?.sessionId, prompts("own").at(-1)?.text], [session, `three\n\n${AFTER}`], "the compacted session");
    assert.match(text, echoAfter(2));
    await until(() => calls("own").some((c) => c.method === "session/delete" && c.sessionId === fork), "the fork deleted");
  });

  // (fails before: yes — the row stood for all of turn 2, so a fresh session from the copy had the agent's last answer
  // only as the block's reply after the summary, cut where long, never as what the agent holds: its own message after
  // its summary, which Claude Code keeps whole and writes its summary without; and, placed by the session's newest call,
  // a turn that made none was cut after turn 1's, which it does not hold: the copy kept it whole and the block brought
  // its answer back again)
  test("Compact now, the way own, where the agent kept its newest answer whole outside its summary: its row places it by the turn's record, after that turn's own call, never an earlier turn's; a fresh session from the copy holds the answer after the summary, once", async () => {
    /** A chat of two turns the agent compacted: its compaction's answer, and the seed a fresh session from the copy starts from. @param {string} one @param {string} two */
    const compacted = async (one, two) => {
      const id = await open("ownanswer/fake-a");
      await say(id, one);
      await say(id, two);
      const done = await (await compact(id, { way: "own" })).json();
      const res = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "three", stream: false, settingsPatch: { model: { name: "plain/fake-a" } }, sendAsIs: true } });
      assert.equal(res.status, 200, await res.clone().text());
      return { done, seed: String(prompts("plain").at(-1)?.text || "") };
    };
    const plain = await compacted("one ~keptcall", "two");
    assert.deepEqual([plain.done.compaction.toTurn, plain.done.compaction.detail.kept], [2, { turn: 2, cutAfter: null }], JSON.stringify(plain.done.compaction));
    assert.equal(plain.done.note, `compaction: turns 1–2 compacted on request by the agent itself (ownanswer/fake-a), in its own session — 120,000 → about ${plain.done.compaction.detail.after.toLocaleString()} tokens; Filament's copy of the chat starts from its summary, then what it kept whole of turn 2; a fork keeps the session from before, for Undo`);
    assert.match(plain.seed, /Kept: one[\s\S]*echo\(2\): two[\s\S]*three/, plain.seed.slice(0, 1500));
    assert.equal(plain.seed.split("echo(2): two").length, 2, "once: the block after the summary brings no reply of its own back");
    assert.ok(!plain.seed.includes("<last-reply"), plain.seed.slice(0, 1500));
    const called = await compacted("one", "two ~keptcall");
    assert.deepEqual(called.done.compaction.detail.kept, { turn: 2, cutAfter: "kc2" }, JSON.stringify(called.done.compaction));
    assert.match(called.seed, /two ~keptcall[\s\S]*compacted its own context at this point of the turn[\s\S]*echo\(2\): two ~keptcall[\s\S]*three/, called.seed.slice(0, 1500));
    assert.equal(called.seed.split("echo(2): two ~keptcall").length, 2, called.seed.slice(0, 1500));
  });

  // (fails before: yes — every gate asked for a turn past the head's last, so once the agent kept its newest answer
  // outside its summary, which Filament's copy sends, the window view held no turn, /autofit saw only turns under the
  // summary, a switch offered no summary by the side model, and Compact now on Filament's copy said nothing was left)
  test("after an own compaction that kept the agent's newest answer outside its summary: that turn is in the window every gate reads", async () => {
    const id = await open("ownanswer/fake-a");
    await say(id, "one");
    await say(id, `two ${"words the turn said, long enough to weigh. ".repeat(3000)}`);
    const own = await (await compact(id, { way: "own" })).json();
    assert.deepEqual(own.compaction.detail.kept, { turn: 2, cutAfter: null }, JSON.stringify(own).slice(0, 300));
    assert.equal((await shim.app.sessions.windowView(id)).turns, 1, "the window view holds it");
    const fit = await json(`${at(id)}/autofit`, { method: "POST", body: { status: true, margin: 0.3 } });
    assert.deepEqual([fit.wouldCompact?.fromTurn, fit.wouldCompact?.toTurn], [2, 2], fit.note);
    const asks = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "three", stream: false, settingsPatch: { model: { name: "plain/fake-a" } } } });
    const q = (await asks.json()).switchQuestion;
    assert.deepEqual(q?.side, { way: "side", by: "m-1", cache: null }, JSON.stringify(q));
    // The agent's own session is asked whether a turn finished since: compacted again, it would keep the same answer.
    const again = await compact(id, { way: "own" });
    const refused = await again.json();
    assert.deepEqual([again.status, refused.error, refused.covered], [409, "nothing to compact: the agent compacted its own context after turn 2, and no turn has finished since", true], JSON.stringify(refused));
    const three = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "three", stream: false, sendAsIs: true } });
    assert.equal(three.status, 200, await three.clone().text());
    const cut = await json(`${at(id)}/autofit`, { method: "POST", body: { status: true, margin: 0.3 } });
    assert.deepEqual([cut.wouldCompact?.fromTurn, cut.wouldCompact?.toTurn], [2, 2], `the kept turn's rest covers what is needed: ${cut.note}`);
    const res = await compact(id, { way: "ours", method: "summary" });
    const done = await res.json();
    assert.equal(res.status, 200, JSON.stringify(done));
    assert.deepEqual([done.compaction.fromTurn, done.compaction.toTurn], [1, 3]);
  });

  test("an undo of it before the next message brings the session from before back", async () => {
    const id = await open("own/fake-a");
    await say(id, "one");
    await say(id, "two");
    const known = new Set(calls("own").map((c) => c.sessionId));
    const done = await (await compact(id, { way: "own" })).json();
    const undone = await json(`${at(id)}/compactions/${done.compaction.id}/undo`, { method: "POST", body: {} });
    assert.equal(undone.undone?.method, "own", JSON.stringify(undone));
    const fork = calls("own").find((c) => c.method === "session/fork" && !known.has(c.sessionId))?.sessionId;
    const { text } = await say(id, "three");
    assert.equal(prompts("own").at(-1)?.sessionId, fork);
    assert.match(text, /\becho\(3\): three$/, "the session as it was before the compaction");
  });

  // (fails before: yes — the archive gave the undone compaction's id to the next one, so the chat stood on the session
  // the undo had let go, and the fork from before was deleted)
  test("an undo, then Compact now on Filament's copy before the next message: a fresh session from it, never the session the undo let go", async () => {
    const id = await open("own/fake-a");
    // Turns a summary makes smaller: Filament writes none that leaves the chat no smaller (HarnessV4_Tasks C30 item 7).
    const long = "the turn's words, long enough that a summary of them is shorter. ".repeat(20);
    await say(id, `one ${long}`);
    await say(id, `two ${long}`);
    const known = new Set(calls("own").map((c) => c.sessionId));
    const done = await (await compact(id, { way: "own" })).json();
    await json(`${at(id)}/compactions/${done.compaction.id}/undo`, { method: "POST", body: {} });
    const res = await compact(id, { way: "ours", method: "summary" });
    const ours = await res.json();
    assert.equal(res.status, 200, JSON.stringify(ours));
    const { current } = await json(`${at(id)}/compose?dry=1`);
    assert.deepEqual([ours.boundary.detail.after, ours.boundary.detail.exact], [current.whole, false]);
    assert.notEqual(ours.compaction.id, done.compaction.id, "an id is never given twice");
    await say(id, "three");
    const fresh = calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.equal(fresh.length, 1, "one fresh session");
    assert.equal(prompts("own").at(-1)?.sessionId, fresh[0], "the next message starts it, from Filament's compaction");
  });

  test("the plan's word on the session, which the page draws (AC5-8): the way Compact now takes and the ways the agent has, until when its cache is warm, what it holds against the line; after its own compaction, what it said it holds; after one of Filament's, nothing", async () => {
    const id = await open("own/fake-a");
    const preview = () => json(`${at(id)}/compose?dry=1&compaction=1`);
    assert.deepEqual((await preview()).compaction.agent, { chosen: "suggested", way: "ours", suggested: true, weighed: false, own: null, self: null, opens: false, share: null, warmUntil: 0, held: null, window: null, estimated: false, unsaid: false, over: false }, "before its first turn: nothing it holds, Filament's methods");
    await say(id, "one ~holds 1000");
    await say(id, "two ~holds 180000");
    const a = (await preview()).compaction.agent;
    // (the suggestion takes the agent's own compaction where it has one: HarnessV4_Tasks U3-6, decision 15 — it was Self)
    assert.deepEqual({ ...a, warmUntil: 0, share: null }, { chosen: "suggested", way: "own", suggested: true, weighed: true, own: "fork", self: "fork", opens: false, share: null, warmUntil: 0, held: 180_000, window: 200_000, estimated: false, unsaid: false, over: true });
    // (HarnessV4_Tasks C33) Its first turn began a session new to it: what it counted first (1,000), less the message.
    assert.ok(a.share > 900 && a.share < 1000, `its own share, ${a.share}`);
    // (fails before: yes — the plan called the cache cold five minutes after a turn, while the card that asks before a
    // send called the same cache warm for an hour)
    assert.ok(a.warmUntil > Date.now() + 59 * 60_000 && a.warmUntil <= Date.now() + 60 * 60_000, "warm for the hour a cache lasts at the most, from its turn's end: the clock the cold question asks by");
    const done = await (await compact(id, { way: "own" })).json();
    const after = await preview();
    assert.equal(done.boundary.detail.after, after.current.agentHeld.held);
    // About what it said it holds after and its own share, until its next request counts it (the lead's X14b).
    assert.deepEqual([after.current.compactedSince, after.current.agentHeld], [true, { held: 18_000 + a.share, window: 200_000, estimated: true }], "the meter reads about what it holds after");
    assert.deepEqual([after.compaction.agent.held, after.compaction.agent.over, after.compaction.agent.estimated], [18_000 + a.share, false, true]);
    await json(`${at(id)}/compactions/${done.compaction.id}/undo`, { method: "POST", body: {} });
    const sum = await compact(id, { method: "summary" });
    assert.equal(sum.status, 200, await sum.clone().text());
    const ours = await preview();
    const { boundary } = await sum.json();
    assert.deepEqual([boundary.detail.after, boundary.detail.exact], [ours.current.whole, false]);
    assert.deepEqual([ours.current.agentHeld, ours.compaction.agent.weighed, ours.compaction.agent.way], [null, false, "ours"], "its next turn starts a fresh session from Filament's composition");
  });

  // (fails before: yes — the lead's X14a+b, chat 4wtlhhsi: after Claude Code's /compact the next turn's count fell under
  // half of the one before it and was taken as a second compaction; and the row, the meter and the line read the agent's
  // own figure, 29,743, where its next request held 141,981)
  test("the agent's own compaction, then the next turn: one compaction, its session said to hold about what it will until that turn's first request counts it", async () => {
    const id = await open("own/fake-a");
    const preview = () => json(`${at(id)}/compose?dry=1&compaction=1`);
    await say(id, "one ~holds 1000");
    await say(id, "two ~holds 120000");
    const share = Number((await preview()).compaction.agent.share) || 0;
    const done = await (await compact(id, { way: "own" })).json();
    const d = done.compaction.detail;
    assert.deepEqual([d.after, d.agentAfter, d.exact, d.upstream], [18_000 + share, 18_000, false, "own"], JSON.stringify(d));
    assert.match(String(d.compactionId), /^u_own-/, "the agent's own id for it");
    assert.ok(done.note.includes(` — 120,000 → about ${(18_000 + share).toLocaleString()} tokens;`), done.note);
    const after = await preview();
    assert.deepEqual([after.current.agentHeld, after.compaction.agent.held, after.compaction.agent.estimated], [{ held: 18_000 + share, window: 200_000, estimated: true }, 18_000 + share, true], "the meter and the line read it as about that");
    const { rec } = await say(id, "three ~first 40 50000 8000");
    assert.deepEqual(rows(id).map((/** @type {any} */ r) => [r.method, r.detail.after, r.detail.exact, r.detail.agentAfter, r.detail.firstRead]), [["own", 58_040, true, 18_000, 50_000]], "one row, what the next request held on it");
    const three = /** @type {any} */ (shim.app.memory.archive).getTurns(id).at(-1);
    assert.equal(three.meta?.ownCompaction, undefined, "no compaction taken from that turn's count");
    assert.deepEqual((rec.changes || []).filter((/** @type {string} */ x) => /fell|compacted its own context/.test(x)), [], (rec.changes || []).join("\n"));
    // Its next compaction: about its figure and what its session held beside it after this one, as counted.
    await say(id, "four ~holds 120000");
    const again = await (await compact(id, { way: "own" })).json();
    assert.deepEqual([again.compaction.detail.after, again.compaction.detail.exact, rows(id).length], [58_040, false, 2]);
  });

  // (fails before: yes — the lead's X14b: what the session held after the agent's compaction in a turn that made no
  // request after it was the agent's own figure, its prompt and tools left out)
  test("the agent compacts in a turn that makes no request after it: about its figure and its own share, as its session's start measured it", async () => {
    const id = await open("own/fake-a");
    await say(id, "one ~first 40 6000 0");
    const share = Number((await json(`${at(id)}/compose?dry=1&compaction=1`)).compaction.agent.share);
    assert.ok(share > 0, "the chat's first turn measured the agent's own share");
    await say(id, "two ~compact");
    const d = rows(id).find((/** @type {any} */ r) => r.method === "own")?.detail;
    assert.deepEqual([d?.after, d?.agentAfter, d?.exact], [31_000 + share, 31_000, false], JSON.stringify(d));
  });

  test("at the compaction line, the way own: no fork; the turn goes on in the session the agent compacted", async () => {
    const id = await open("own/fake-a", { agent: "own" });
    const known = new Set(calls("own").map((c) => c.sessionId));
    await say(id, "one ~holds 1000");
    await say(id, "two ~holds 180000");
    const { rec, text } = await say(id, "three");
    // A turn that counted no call of its own leaves what its row says it holds after about that (the lead's X14b).
    const [{ detail: d }] = rows(id);
    assert.deepEqual([d.agentAfter, d.exact], [18_000, false]);
    assert.deepEqual(composed(rec), [
      `compose: compaction: turns 1–2 compacted at the compaction line by the agent itself (own/fake-a), in its own session — 120,000 → about ${d.after.toLocaleString()} tokens; Filament's copy of the chat starts from its summary`,
      "compose: agent: the agent's context holds 180,000 of its 200,000-token window, past the 170,000-token compaction line — the agent's own compaction (context.compaction.agent: own); this turn goes on in the session it compacted",
    ], (rec.changes || []).join("\n"));
    assert.deepEqual(calls("own").filter((c) => c.method === "session/fork" && !known.has(c.sessionId)), []);
    const [session] = calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.equal(prompts("own").at(-1)?.sessionId, session);
    assert.match(text, echoAfter(2));
    assert.deepEqual(rows(id).map((/** @type {any} */ r) => [r.method, r.kind, r.detail?.forked ?? false]), [["own", "plain", false]]);
  });

  // HarnessV4_Tasks U3-7 (UX-12). (fails before: yes — and that failure is the proof of today's inheritance: a fresh
  // agent session started from the composition under the session's view, `context.strategy`, which no page shows in
  // an agent's session — a preset or the global layer could fold that start unseen. A coding agent's own turns are
  // kept as text, which no view folds; the turns of Filament's loop, with their tool results, are what a view shapes.)
  test("a fresh agent session's start carries the earlier turns as the session chose (context.carry)", async () => {
    /** The seed an agent's fresh session gets after a turn of Filament's loop that read a file. @param {any} context */
    const seedOf = async (context) => {
      const made = await json("/api/sessions", { method: "POST", body: { cwd: projDir, model: "agent/m-1", preset: "plain", settings: { context: { compaction: { model: "m-1" }, ...context } } } });
      assert.ok(made.id, `the session: ${JSON.stringify(made).slice(0, 300)}`);
      const id = String(made.id);
      let n = 0;
      loopScript = () => (n++ === 0
        ? anthropicReply("", { model: "m-1", stop: "tool_use", blocks: [{ type: "tool_use", id: "t1", name: "read", input: { path: "README.md" } }], usage: { input_tokens: 5, output_tokens: 3 } })
        : anthropicReply("The readme says hello.", { model: "m-1", usage: { input_tokens: 5, output_tokens: 3 } }));
      try {
        await say(id, "read the readme");
      } finally {
        loopScript = null;
      }
      // Before the switch nothing moves; once the session's model is the agent, the preview says the next turn moves the
      // chat (the lead's X12 D2: never Filament's copy weighed as the agent's, as U3-10 had it), and GET …/switch/next
      // says the way the one order takes and what the new session starts with; after its turn the agent holds the chat.
      const preview = async () => await json(`${at(id)}/compose?dry=1&compaction=1`);
      const next = async () => (await json(`${at(id)}/switch/next`)).move;
      assert.deepEqual([(await preview()).moving, await next()], [undefined, null], "Filament's loop holds the chat itself");
      const moved = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: "plain/fake-a" } } } });
      assert.equal(moved.status, 200, await moved.clone().text());
      const fresh = await preview();
      assert.deepEqual([fresh.current.freshStart, fresh.moving], [undefined, { fromAgent: false }]);
      const move = await next();
      assert.deepEqual([move.from, move.loop, move.fromAgent], ["m-1", false, false], JSON.stringify(move));
      assert.ok(String(move.to) && AGENT_CARRIES.includes(move.way) && move.window > 0, JSON.stringify(move));
      if (CARRY_FORMS.includes(move.way)) assert.ok(move.starts > 0, JSON.stringify(move));
      const res = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "two", stream: false, settingsPatch: { model: { name: "plain/fake-a" } }, sendAsIs: true } });
      assert.equal(res.status, 200, `the switched turn: ${await res.clone().text()}`);
      assert.deepEqual([(await preview()).moving, await next()], [undefined, null], "the agent answered: it holds the chat now");
      said = composed(await shim.record(String(res.headers.get("x-filament-request-id"))));
      return String(prompts("plain").at(-1)?.text || "");
    };
    /** What the switched turn's record says of its start. @type {string[]} */
    let said = [];
    // (fails before: yes — the owner's order of 12-19: a chat within the instant line went Folded, not whole)
    const small = await seedOf({});
    assert.deepEqual(said, ["compose: agent: another model answered last, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Whole (a switch carries a chat within the instant line whole)"], "nothing chosen, within the instant line: Whole, and nothing is handed over");
    assert.match(small, /read the readme[\s\S]*hello agent[\s\S]*The readme says hello\./);
    // (fails before: yes — the lead's X12 B3: a switch with no form chosen started from Words, named as context.carry)
    const unchosen = await seedOf({ compaction: { model: "m-1", instantTokens: 0 } });
    assert.equal(said[0], "compose: agent: another model answered last, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Folded (a switch starts from Folded where no form was chosen)");
    assert.match(String(said[1]), /^compose: agent: the chat moved from m-1: its first prompt is handed what stands \(~\d+ tokens: 1 file\)$/, said.join("\n"));
    assert.match(unchosen, /read the readme[\s\S]*\[Filament folded this turn: 1 tool call shown one line each[\s\S]*The readme says hello\./, "nothing chosen: Folded");
    // (fails before: yes — HarnessV4_Tasks C28: unless chosen the start was Whole, every turn with its tool output)
    const words = await seedOf({ carry: "words" });
    // Said where the switch happens: the turn's own record names the form its fresh session carried — and, where the form
    // left a file's read out, that the file is handed over as it stands (the owner's of 11-08), as after a summary.
    const handed = /^compose: agent: the chat moved from m-1: its first prompt is handed what stands \(~\d+ tokens: 1 file\)$/;
    assert.equal(said[0], "compose: agent: another model answered last, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Words (context.carry)");
    assert.ok(said.length === 2 && handed.test(said[1]), said.join("\n"));
    assert.match(words, /read the readme[\s\S]*⚙ \[Filament left this turn's 1 tool call out: read — filament_recall\(\{ turn: \d+ \}\) brings its output back\][\s\S]*The readme says hello\./, "Words: the turn's words and its calls counted");
    const [carried, handover = ""] = words.split("[Filament handed these over");
    assert.ok(!/hello agent/.test(carried), "what the tool read stays out of the turn");
    assert.match(handover, /README\.md[\s\S]*hello agent/, "the file it read, handed over as it stands");
    const whole = await seedOf({ carry: "plain" });
    assert.deepEqual(said, ["compose: agent: another model answered last, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Whole (context.carry)"], "Whole: the turn shows its own read, and nothing is handed over");
    assert.match(whole, /read the readme[\s\S]*hello agent[\s\S]*The readme says hello\./, "chosen outright: Whole, the earlier turn with what its tool read");
    assert.ok(!whole.includes("[Filament handed these over"), whole.slice(-600));
    const folded = await seedOf({ carry: "fold" });
    assert.equal(said[0], "compose: agent: another model answered last, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Folded (context.carry)");
    assert.ok(said.length === 2 && handed.test(said[1]), said.join("\n"));
    assert.match(folded, /read the readme[\s\S]*\[Filament folded this turn: 1 tool call shown one line each[\s\S]*The readme says hello\./, "chosen outright: Folded");
    assert.ok(!/\[tool result:/.test(folded) && /\[tool result:/.test(whole), "the tool's result is a line of the fold, not a message of its own");
  });

  // (fails before: yes — the lead's X12 D1: GET …/switch/next weighed a move while a turn ran, whose own card says a
  // change made meanwhile)
  test("while a turn runs no move is weighed; once it ends, the move its change of model makes is", async () => {
    const made = await json("/api/sessions", { method: "POST", body: { cwd: projDir, model: "agent/m-1", preset: "plain" } });
    const id = String(made.id);
    /** @type {(v?: any) => void} */
    let release = () => {};
    const held = new Promise((resolve) => (release = resolve));
    /** @type {(v?: any) => void} */
    let reached = () => {};
    const running = new Promise((resolve) => (reached = resolve));
    loopScript = (call) => (JSON.stringify(call.body?.messages ?? "").includes("hold this turn")
      ? (reached(), held.then(() => anthropicReply("Done.", { model: "m-1", usage: { input_tokens: 5, output_tokens: 3 } })))
      : undefined);
    try {
      await say(id, "one");
      const turn = shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "hold this turn", stream: false } });
      await running;
      const moved = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: "plain/fake-a" } } } });
      assert.equal(moved.status, 200, await moved.clone().text());
      assert.equal((await json(`${at(id)}/switch/next`)).move, null, "the turn runs");
      release();
      assert.equal((await turn).status, 200);
      assert.equal((await json(`${at(id)}/switch/next`)).move?.fromAgent, false, "between turns, the move into the agent");
    } finally {
      release();
      loopScript = null;
    }
  });

  // (fails before: yes — HarnessV4_Tasks U3-6, decision 15: with nothing set the agent wrote Filament's summary (Self), and
  // the turn started a fresh agent session from it)
  test("at the compaction line with nothing set: the suggestion is the agent's own compaction, and the turn goes on in its session", async () => {
    const id = await open("own/fake-a");
    const known = new Set(calls("own").map((c) => c.sessionId));
    await say(id, "one ~holds 1000");
    await say(id, "two ~holds 180000");
    const { rec, text } = await say(id, "three");
    const [{ detail: d }] = rows(id);
    assert.deepEqual(composed(rec), [
      `compose: compaction: turns 1–2 compacted at the compaction line by the agent itself (own/fake-a), in its own session — 120,000 → about ${d.after.toLocaleString()} tokens; Filament's copy of the chat starts from its summary`,
      "compose: agent: the agent's context holds 180,000 of its 200,000-token window, past the 170,000-token compaction line — suggested: the agent's own compaction; this turn goes on in the session it compacted",
    ], (rec.changes || []).join("\n"));
    const [session] = calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.equal(prompts("own").at(-1)?.sessionId, session, "no fresh session: the one it compacted");
    assert.match(text, echoAfter(2));
    assert.deepEqual(rows(id).map((/** @type {any} */ r) => [r.method, r.kind]), [["own", "plain"]]);
    // Compact now with nothing named takes it too, forked first for Undo.
    const other = await open("own/fake-a");
    await say(other, "one ~holds 1000");
    await say(other, "two ~holds 120000");
    const done = await (await compact(other, {})).json();
    assert.deepEqual([done.compaction.method, done.compaction.detail?.forked ?? false], ["own", true], JSON.stringify(done).slice(0, 300));
  });

  test("an own compaction that fails: at the line, Filament makes room on its copy and says why; Compact now naming the way says why too", async () => {
    const id = await open("ownfails/fake-a", { agent: "own" });
    await say(id, "one ~holds 1000");
    await say(id, "two ~holds 180000");
    const { rec } = await say(id, "three");
    assert.deepEqual(composed(rec), [
      "compose: compaction: turns 1–2 summarized at the compaction line by m-1; nothing learned from them now: memory is off: nothing learns",
      "compose: agent: the agent's context holds 180,000 of its 200,000-token window, past the 170,000-token compaction line — the agent's own compaction failed: Not enough messages to compact, so Filament made room on its copy instead; this turn starts a fresh agent session from the compaction",
    ], (rec.changes || []).join("\n"));
    await say(id, "four");
    const named = await compact(id, { way: "own" });
    assert.deepEqual([named.status, (await named.json()).error], [502, "the agent's own compaction failed: Not enough messages to compact"], "a way named for this once: no other");
    const chosen = await (await compact(id, {})).json();
    assert.match(chosen.note, /^compaction: turns 1–4 summarized on request by m-1.* — the agent's own compaction failed: Not enough messages to compact, so Filament made room on its copy instead$/, chosen.note);
  });

  // (fails before: yes — the owner's of 12-03: Claude Code's own compaction kept its context past the line, which Filament
  // took for what the session holds, so every message asked to make room again, and the agent's own way was refused as
  // made already: the card came back at every send)
  test("an own compaction that leaves the session past the line: the next message lets that session go and starts a fresh one from Filament's copy, asking nothing", async () => {
    const id = await open("ownkeeps/fake-a", { mode: "ask" });
    const known = new Set(calls("ownkeeps").map((c) => c.sessionId));
    await say(id, "one ~holds 1000");
    await say(id, "two ~holds 180000");
    const asks = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "three", stream: false } });
    assert.deepEqual([asks.status, (await asks.json()).needsCompaction], [409, true], "past the line, the card asks");
    const done = await (await compact(id, { way: "own" })).json();
    const d = done.compaction.detail || {};
    assert.deepEqual([d.before, d.agentAfter, d.exact], [180_000, 175_000, false], JSON.stringify(done).slice(0, 300));
    // About what it holds after, its own prompt and tools beside its figure: the spent check reads that (the lead's X14b).
    const held = Number(d.after).toLocaleString();
    assert.ok(done.note.endsWith(`; it still holds about ${held} tokens, past the 170,000-token compaction line, so your next message starts a fresh agent session from Filament's copy`), done.note);
    // The page's: what the agent holds is weighed no more, its next turn starting afresh from Filament's copy.
    const preview = await json(`${at(id)}/compose?dry=1&compaction=1`);
    assert.deepEqual([preview.current.compactedSince, preview.current.agentHeld, preview.compaction.agent.weighed, preview.compaction.agent.over], [true, null, false, false]);
    const again = await compact(id, { way: "own" });
    assert.deepEqual([again.status, (await again.json()).error], [409, `nothing to compact: the agent compacted its own context after turn 2, and no turn has finished since; it still holds about ${held} tokens, past the 170,000-token compaction line, so your next message starts a fresh agent session from Filament's copy`]);
    const [spent] = calls("ownkeeps").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    const fork = calls("ownkeeps").find((c) => c.method === "session/fork" && !known.has(c.sessionId))?.sessionId;
    const { rec } = await say(id, "three ~first 40 1000 0");
    const fresh = calls("ownkeeps").filter((c) => c.method === "session/new" && !known.has(c.sessionId) && c.sessionId !== spent).map((c) => c.sessionId);
    assert.equal(fresh.length, 1, "one fresh session");
    // (fails before: no — a guard the mutation pass asked for: the fresh session's first request counts nothing of what
    // the one let go held after its compaction)
    assert.deepEqual(rows(id).filter((/** @type {any} */ r) => r.method === "own").map((/** @type {any} */ r) => [r.detail.after, r.detail.exact]), [[Number(d.after), false]]);
    assert.equal(prompts("ownkeeps").at(-1)?.sessionId, fresh[0]);
    // Filament's copy, which starts from the summary the agent handed over.
    const seed = String(prompts("ownkeeps").at(-1)?.text);
    assert.ok(seed.startsWith(`${COMPACTED_WORDS}:\n\n### User\n[ownkeeps compacted its own context: its summary below stands for turns 1–2.`) && seed.includes("\nKept: "), seed.slice(0, 400));
    assert.ok(seed.endsWith("\n---\nLatest user message:\n\nthree ~first 40 1000 0"), seed.slice(-200));
    assert.deepEqual(composed(rec), [`compose: agent: ownkeeps compacted its own context and still holds about ${held} tokens, past the 170,000-token compaction line, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Words (context.carry)`], (rec.changes || []).join("\n"));
    await until(() => calls("ownkeeps").some((c) => c.method === "session/close" && c.sessionId === spent), "the spent session let go");
    await until(() => calls("ownkeeps").some((c) => c.method === "session/delete" && c.sessionId === fork), "and the fork kept from before its compaction");
    // The fresh session is the chat's from then: what it holds is weighed again.
    const next = await json(`${at(id)}/compose?dry=1&compaction=1`);
    assert.deepEqual([next.current.compactedSince, next.compaction.agent.weighed], [false, true]);
  });

  // (fails before: yes — the turn went on in the session its own compaction had left past the line)
  test("at the line, an own compaction that leaves the session past it: the turn lets that session go and starts a fresh one from Filament's copy", async () => {
    const id = await open("ownkeeps/fake-a", { agent: "own" });
    const known = new Set(calls("ownkeeps").map((c) => c.sessionId));
    await say(id, "one ~holds 1000");
    await say(id, "two ~holds 180000");
    const { rec } = await say(id, "three");
    const held = Number(rows(id)[0].detail.after).toLocaleString();
    assert.deepEqual(composed(rec), [
      `compose: compaction: turns 1–2 compacted at the compaction line by the agent itself (ownkeeps/fake-a), in its own session — 180,000 → about ${held} tokens; Filament's copy of the chat starts from its summary`,
      `compose: agent: the agent's context holds 180,000 of its 200,000-token window, past the 170,000-token compaction line — the agent's own compaction (context.compaction.agent: own); its own compaction left it holding about ${held} tokens, past the line still, so that session is let go and this turn starts a fresh agent session from Filament's copy`,
    ], (rec.changes || []).join("\n"));
    const made = calls("ownkeeps").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.equal(made.length, 2, "the session it compacted, then a fresh one");
    assert.equal(prompts("ownkeeps").at(-1)?.sessionId, made[1]);
    assert.ok(String(prompts("ownkeeps").at(-1)?.text).includes("Kept: "), "its summary is where the copy starts");
    await until(() => calls("ownkeeps").some((c) => c.method === "session/close" && c.sessionId === made[0]), "the compacted session let go");
  });

  // (fails before: yes — the review of the first round: the copy a fresh session started from was never weighed, so one
  // that kept every turn, the agent having handed no summary over, went out past the line; then the lead's X12 A: Filament
  // made room on a copy that kept the turns the agent had compacted)
  test("at the line, an own compaction that leaves the session past it and hands no summary over: the fresh session starts from Filament's copy, which starts after the turns it compacted, with no summary to write", async () => {
    const id = await open("ownbare/fake-a", { agent: "own", thresholdPercent: 20 });
    const known = new Set(calls("ownbare").map((c) => c.sessionId));
    const long = Array.from({ length: 30_000 }, (_, i) => `word${i}`).join(" ");
    await say(id, `one ~holds 1000 ${long}`);
    await say(id, "two ~holds 180000");
    const { rec } = await say(id, "three");
    const said = composed(rec);
    assert.equal(said.length, 2, said.join("\n"));
    const held = Number(rows(id)[0].detail.after).toLocaleString();
    assert.equal(said[0], `compose: compaction: turns 1–2 compacted at the compaction line by the agent itself (ownbare/fake-a), in its own session — 180,000 → about ${held} tokens; it handed no summary over: Filament's copy starts after turn 2 all the same, the turns before it in the archive`);
    assert.equal(said[1], `compose: agent: the agent's context holds 180,000 of its 200,000-token window, past the 40,000-token compaction line — the agent's own compaction (context.compaction.agent: own); its own compaction left it holding about ${held} tokens, past the line still, so that session is let go and this turn starts a fresh agent session from Filament's copy`);
    assert.deepEqual(rows(id).map((/** @type {any} */ c) => [c.method, c.detail.pointer]), [["own", true]]);
    const made = calls("ownbare").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.equal(made.length, 2, "the session it compacted, then a fresh one");
    const seed = String(prompts("ownbare").at(-1)?.text);
    assert.equal(prompts("ownbare").at(-1)?.sessionId, made[1]);
    assert.ok(seed.includes("[ownbare compacted its own context and handed Filament no summary: turns 1–2 are not in this copy. Carry on from where the conversation stands.]") && !seed.includes("word29999"), seed.slice(0, 400));
    await until(() => calls("ownbare").some((c) => c.method === "session/close" && c.sessionId === made[0]), "the compacted session let go");
  });

  // (fails before: yes — the session a turn filled was weighed by the count it failed at, so the next message asked to
  // make room, and the agent's own way would compact a session that takes no prompt more)
  test("a turn that fails with the agent's context full: the next message lets that session go and starts a fresh one from Filament's copy, asking nothing", async () => {
    const id = await open("own/fake-a", { mode: "ask" });
    await say(id, "one");
    const failed = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "two ~fullonce fills", stream: false } });
    assert.notEqual(failed.status, 200, await failed.text());
    const tr = await json(`${at(id)}/transcript`);
    assert.deepEqual([tr.turns.at(-1)?.n, tr.turns.at(-1)?.facts?.full, tr.turns.at(-1)?.facts?.needsRoom], [2, true, true], JSON.stringify(tr.turns.at(-1)?.facts));
    assert.deepEqual((await json(`${at(id)}/compose?dry=1`)).current.freshStart, { why: "full" }, "the meter weighs Filament's copy");
    const known = new Set(calls("own").map((c) => c.sessionId));
    const full = prompts("own").findLast((p) => /~fullonce fills/.test(String(p.text)))?.sessionId;
    assert.ok(full, "the session the turn filled");
    const { rec } = await say(id, "three");
    const fresh = calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.equal(fresh.length, 1, "one fresh session");
    assert.equal(prompts("own").at(-1)?.sessionId, fresh[0]);
    assert.match(String(prompts("own").at(-1)?.text), /two ~fullonce fills[\s\S]*half read[\s\S]*\n---\nLatest user message:\n\nthree$/, "the failed turn, with its work, is in the copy it starts from");
    assert.deepEqual(composed(rec), ["compose: agent: own's context filled up in turn 2, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Words (context.carry)"], (rec.changes || []).join("\n"));
    await until(() => calls("own").some((c) => c.method === "session/close" && c.sessionId === full), "the full session let go");
  });

  // (fails before: yes — the review of the first round: a prompt refused at once for its size did no work, so no turn
  // the model reads said the session was full, and the next message went into it again)
  test("a prompt refused at once for its size: the next message starts a fresh session all the same", async () => {
    const id = await open("own/fake-a", { mode: "ask" });
    await say(id, "one");
    const full = prompts("own").at(-1)?.sessionId;
    const failed = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "two ~fullnow atonce", stream: false } });
    assert.notEqual(failed.status, 200, await failed.text());
    assert.equal((await json(`${at(id)}/transcript`)).turns.at(-1)?.facts?.full, true);
    const known = new Set(calls("own").map((c) => c.sessionId));
    const { rec } = await say(id, "three");
    const fresh = calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.deepEqual([fresh.length, prompts("own").at(-1)?.sessionId], [1, fresh[0]], "one fresh session, which took the message");
    assert.deepEqual(composed(rec), ["compose: agent: own's context filled up in turn 2, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Words (context.carry)"], (rec.changes || []).join("\n"));
    await until(() => calls("own").some((c) => c.method === "session/close" && c.sessionId === full), "the full session let go");
  });

  // (fails before: yes — the review of the first round: the fresh session a try opened, which failed before any work,
  // was let go again at the next message, the full turn still the newest the model reads)
  test("after a full turn, a fresh try that fails before any work: the next message goes on in the session that try opened", async () => {
    const id = await open("own/fake-a", { mode: "ask" });
    await say(id, "one");
    const failed = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "two ~fullonce retry", stream: false } });
    assert.notEqual(failed.status, 200, await failed.text());
    const known = new Set(calls("own").map((c) => c.sessionId));
    const refused = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "three ~rpcrefuse", stream: false } });
    assert.notEqual(refused.status, 200, await refused.text());
    const [opened] = calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.ok(opened, "the try opened a fresh session");
    const { rec } = await say(id, "four");
    assert.deepEqual(calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId), [opened], "no other");
    assert.equal(prompts("own").at(-1)?.sessionId, opened);
    assert.ok(!calls("own").some((c) => c.method === "session/close" && c.sessionId === opened), "never let go");
    assert.deepEqual(composed(rec), [], "the try that let the full session go said so");
  });

  // (fails before: yes — the review of the first round: back on the agent after another model, the bridge's session was
  // still up, so the chat went on in the one the agent had filled)
  test("a full session, the chat moved to another model and back: the agent starts a fresh session, never the full one", async () => {
    const id = await open("own/fake-a", { mode: "ask" });
    await say(id, "one");
    const failed = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "two ~fullonce away", stream: false } });
    assert.notEqual(failed.status, 200, await failed.text());
    const full = prompts("own").findLast((p) => /~fullonce away/.test(String(p.text)))?.sessionId;
    const away = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "three", stream: false, settingsPatch: { model: { name: "m-1" } }, sendAsIs: true } });
    assert.equal(away.status, 200, await away.clone().text());
    const known = new Set(calls("own").map((c) => c.sessionId));
    const back = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "four", stream: false, settingsPatch: { model: { name: "own/fake-a" } }, sendAsIs: true } });
    assert.equal(back.status, 200, await back.clone().text());
    const fresh = calls("own").filter((c) => c.method === "session/new" && !known.has(c.sessionId)).map((c) => c.sessionId);
    assert.deepEqual([fresh.length, prompts("own").at(-1)?.sessionId], [1, fresh[0]], "one fresh session, which took the message");
    assert.ok(String(prompts("own").at(-1)?.text).endsWith("four"), String(prompts("own").at(-1)?.text).slice(-200));
    assert.deepEqual(composed(await shim.record(String(back.headers.get("x-filament-request-id")))).slice(0, 1), ["compose: agent: another model answered last, so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Whole (a switch carries a chat within the instant line whole)"]);
    await until(() => calls("own").some((c) => c.method === "session/close" && c.sessionId === full), "the full session let go");
  });

  test("a way the session cannot take now is refused, saying why", async () => {
    const plain = await open("plain/fake-a");
    await say(plain, "one");
    const own = await compact(plain, { way: "own" });
    assert.deepEqual([own.status, await own.json()], [409, { error: "the agent cannot compact this session its own way now: it has no compaction of its own that Filament can ask for, or holds no open session of this chat", lacks: "own" }]);
    const bad = await compact(plain, { way: "theirs" });
    assert.deepEqual([bad.status, (await bad.json()).error], [400, "way must be one of own, self, ours"]);
    const both = await compact(plain, { way: "own", method: "summary" });
    assert.deepEqual([both.status, (await both.json()).error], [400, "a method is Filament's, on its copy: name way ours with it, or no way"]);
    const api = String((await json("/api/sessions", { method: "POST", body: { cwd: projDir, model: "m-1", preset: "plain" } })).id);
    await say(api, "one");
    const notAgent = await compact(api, { way: "own" });
    assert.deepEqual([notAgent.status, (await notAgent.json()).error], [400, "way is for a coding agent's session"]);
  });

  test("/compact typed in the chat: the agent compacts its own context, told what to keep, listed with Undo; an agent with none says what the harness can do instead", async () => {
    const id = await open("own/fake-a");
    await say(id, "one");
    await say(id, "two");
    const { text } = await say(id, "/compact the plan");
    // What it holds after is about its figure until its next request counts it (the lead's X14b).
    assert.match(text, /^✓ own compacted its context\n\*\*Compacted\.\*\* own compacted its own context \(turns 1–2\) — 120\.0k → about [\d.]+k tokens, in 31\.0s\. Until your next message, Undo on its row in the conversation brings back the session from before it\.$/, "its mark as the agent said it, then the answer");
    assert.equal(compacted("own").at(-1)?.told, "the plan");
    const [row] = rows(id);
    assert.deepEqual([row.method, row.kind, row.detail.forked, row.detail.agentAfter, row.detail.exact], ["own", "manual", true, 18_000, false]);
    const undone = await json(`${at(id)}/compactions/${row.id}/undo`, { method: "POST", body: {} });
    assert.equal(undone.undone?.id, row.id, "its own turn is no message past it");

    const plain = await open("plain/fake-a");
    await say(plain, "one");
    const none = await say(plain, "/compact");
    assert.match(none.text, /^plain has no compaction of its own that Filament can ask for now\. .* Compact now makes room on Filament's copy of the chat instead — your next message then starts a fresh session from it — or send `\/new` to start an empty one\.$/, none.text);
    assert.deepEqual(rows(plain), []);
  });

  // (fails before: yes — the record of a /compact the agent performed said "acp: chat command /compact answered by
  // Filament, agent not called", and so did the record of a refused one)
  test("/compact typed in the chat: its record says Filament asked the agent to compact, and of a refusal only that nothing was compacted", async () => {
    const id = await open("own/fake-a");
    await say(id, "one");
    await say(id, "two");
    /** @param {any} rec */
    const noted = (rec) => (rec.changes || []).filter((/** @type {string} */ x) => x.startsWith("acp: chat command"));
    const done = await say(id, "/compact");
    assert.match(done.text, /\*\*Compacted\.\*\* own compacted its own context/, done.text);
    assert.deepEqual(noted(done.rec), ["acp: chat command /compact answered by Filament, which asked own to compact its own context"], (done.rec.changes || []).join("\n"));
    const again = await say(id, "/compact");
    assert.equal(again.text, "**Not compacted:** nothing to compact: the agent compacted its own context after turn 2, and no turn has finished since.");
    assert.deepEqual(noted(again.rec), ["acp: chat command /compact answered by Filament: not compacted — nothing to compact: the agent compacted its own context after turn 2, and no turn has finished since"], (again.rec.changes || []).join("\n"));
  });

  test("Codex, typed /compact with words: it takes no instructions for its compaction, and the answer says so", async () => {
    const id = await open("cx/gpt-6-astra");
    await say(id, "one");
    await say(id, "two");
    const { text } = await say(id, "/compact the plan");
    assert.match(text, /^✓ Codex compacted its context\n\*\*Compacted\.\*\* Codex compacted its own context \(turns 1–2\) — 912 → about [\d.]+k tokens, in [\d.]+s\. Until your next message, Undo on its row in the conversation brings back the session from before it\. Codex takes no instructions for its compaction: what you asked it to keep was not passed on\.$/, text);
    const [row] = rows(id);
    assert.deepEqual([row.method, row.detail.before, row.detail.agentAfter, row.detail.forked, row.detail.untold], ["own", 912, 18_000, true, true]);
  });

  // (fails before: yes — the owner's of 12-14: Codex's own count of the thread as its compaction ended was never read)
  test("after Codex's own compaction the session holds what Codex counted once it had compacted, before any turn", async () => {
    const id = await open("cx/gpt-6-astra");
    await say(id, "one");
    await say(id, "two");
    const done = await compact(id, { way: "own" });
    assert.equal(done.status, 200, await done.clone().text());
    const after = await json(`${at(id)}/compose?dry=1&compaction=1`);
    const a = after.compaction.agent;
    // About Codex's own figure, until its next request counts it (the lead's X14b): a figure that may hold some of its
    // prompt already has nothing guessed beside it.
    const [{ detail: d }] = rows(id);
    assert.deepEqual([d.agentAfter, d.exact, d.after], [18_000, false, 18_000]);
    assert.deepEqual([after.current.agentHeld, a.weighed, a.held, a.estimated, a.unsaid, a.over], [{ held: d.after, window: a.window, estimated: true }, true, d.after, true, false, false]);
  });

  // (fails before: yes — a Codex that names no figure after its compaction was taken to hold 0 tokens: the meter
  // estimated a fresh session the agent never starts, and the instrument drew an empty bar)
  test("after the own compaction of a Codex that names no figure after it: nothing counted until its next turn, never 0 held", async () => {
    const id = await open("cxnone/gpt-6-astra");
    await say(id, "one");
    await say(id, "two");
    const done = await compact(id, { way: "own" });
    assert.equal(done.status, 200, await done.clone().text());
    const after = await json(`${at(id)}/compose?dry=1&compaction=1`);
    const a = after.compaction.agent;
    assert.deepEqual([after.current.agentHeld, a.weighed, a.held, a.unsaid, a.over], [{ held: null, window: a.window }, true, null, true, false]);
    assert.ok(a.window > 0, "its window, as it named it");
    await say(id, "three");
    const next = (await json(`${at(id)}/compose?dry=1&compaction=1`)).compaction.agent;
    assert.deepEqual([next.unsaid, next.held > 0], [false, true], "its next turn counts again");
  });

  /** A first message long enough that a summary of its turn makes the copy smaller (a summary is guessed at 1,000 tokens or more). */
  const LONG_ONE = `one ${"word ".repeat(1500)}`.trim();

  // (fails before: yes — the lead's X12 A2: the row kept no text, and the copy kept every turn)
  test("Compact now on Codex asks only Codex: the copy starts after the turns it compacted, a pointer in the summary's place, with Undo and no background job", async () => {
    for (const first of ["one", LONG_ONE]) {
      const id = await open("cx/gpt-6-astra");
      await say(id, first);
      await say(id, "two");
      const asked = up.received.length;
      const res = await compact(id, { way: "own" });
      const done = await res.json();
      assert.equal(res.status, 200, JSON.stringify(done));
      assert.match(done.note, /^compaction: turns 1–2 compacted on request by the agent itself .*; it handed no summary over: Filament's copy starts after turn 2 all the same, the turns before it in the archive/);
      assert.deepEqual(rows(id).map((/** @type {any} */ r) => [r.method, r.detail.pointer]), [["own", true]]);
      assert.doesNotMatch(done.note, /in the background|no summary is written for the copy yet/);
      assert.deepEqual((await json("/api/sessions/holders")).compacting, []);
      const marks = (await json(`${at(id)}/transcript`)).boundaries.filter((b) => b.type === "compaction").map((b) => [b.method, b.afterTurn, b.undoable]);
      assert.deepEqual(marks, [["own", 2, true]]);
      const stopped = await shim.api(`${at(id)}/compact/stop`, { method: "POST" });
      assert.equal(stopped.status, 409, "no copy summary to stop");
      const undo = await shim.api(`${at(id)}/compactions/${rows(id)[0].id}/undo`, { method: "POST" });
      assert.equal(undo.status, 200, await undo.clone().text());
      assert.deepEqual(rows(id), []);
      assert.equal(up.received.length, asked);
    }
  });

  test("a message sent while the agent compacts on Compact now waits for it, said as such, then goes to the compacted session", async () => {
    const id = await open("owngate/fake-a");
    await say(id, "one");
    await say(id, "two");
    const compacting = compact(id, { way: "own" });
    await until(() => compacted("owngate").length, "the agent compacting");
    const sending = say(id, "three");
    await until(async () => (await json(`${at(id)}/transcript?limit=1`)).live?.phase?.method === "own", "the message waiting, said as compacting");
    assert.equal(prompts("owngate").some((p) => p.text === "three"), false, "not sent meanwhile");
    writeFileSync(gate, "");
    assert.equal((await compacting).status, 200);
    const { text } = await sending;
    assert.match(text, echoAfter(2), "it went to the session the agent compacted");
    const [session] = calls("owngate").filter((c) => c.method === "session/new").map((c) => c.sessionId);
    assert.deepEqual(prompts("owngate").map((p) => [p.sessionId === session, p.text.startsWith("/compact") ? "/compact" : p.text]), [[true, "one"], [true, "two"], [true, "/compact"], [true, `three

${AFTER}`]]);
  });

  // (fails before: yes — the owner's of 12-17: no switch, so a project's 35K-token CLAUDE.md came back after each of
  // Claude Code's compactions; and a switch moved mid-chat must not open its session again, its history written again)
  test("the chat's instruction files switched off mid-chat: Claude Code's session goes on as it is until it compacts, then opens again reading none of its CLAUDE.md files; a Codex thread opens again at once, without the project's AGENTS.md as it next compacts", async () => {
    const id = await open("own/fake-a");
    await say(id, "one");
    /** The variables Claude Code's session was last opened with. */
    const env = () => [.../** @type {any} */ (shim.app).acp.convs.values()].find((/** @type {any} */ c) => c.chain === id)?.opened?.sessionMeta?._meta?.claudeCode?.options?.env || {};
    const opens = () => calls("own").filter((c) => /^session\/(new|resume|load)$/.test(c.method)).length;
    assert.equal(env().CLAUDE_CODE_DISABLE_CLAUDE_MDS, undefined, "on by default");
    const set = (/** @type {string} */ chat) => shim.api(`${at(chat)}/settings`, { method: "PATCH", body: { patch: { instructions: { load: false } } } });
    assert.equal((await set(id)).status, 200);
    const before = opens();
    await say(id, "two");
    assert.deepEqual([opens(), env().CLAUDE_CODE_DISABLE_CLAUDE_MDS], [before, undefined], "the session as it is: nothing written again for the switch");
    assert.equal((await compact(id, { way: "own" })).status, 200);
    await say(id, "three");
    assert.equal(env().CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1", "after its compaction it reads none of them");
    assert.ok(opens() > before, "opened again with it");

    // Off from its start: nothing of a CLAUDE.md it no longer reads is told it, not even its change.
    const own = join(root, "off-project");
    mkdirSync(own);
    writeFileSync(join(own, "CLAUDE.md"), "PROBE-OFF first\n");
    const fresh = String((await json("/api/sessions", { method: "POST", body: { cwd: own, model: "own/fake-a", preset: "plain", settings: { instructions: { load: false }, context: { compaction: { model: "m-1", mode: "auto" } } } } })).id);
    await say(fresh, "one");
    writeFileSync(join(own, "CLAUDE.md"), "PROBE-OFF changed\n");
    await say(fresh, "two");
    assert.ok(!JSON.stringify(prompts("own")).includes("PROBE-OFF"), "its CLAUDE.md is no file of its own to tell");

    const cx = await open("cx/gpt-6-astra");
    await say(cx, "one");
    const threads = () => lines(join(root, "cx.jsonl")).filter((c) => c.method === "thread/start" || c.method === "thread/resume");
    assert.equal(threads().at(-1)?.params?.config?.project_doc_max_bytes, undefined);
    assert.equal((await set(cx)).status, 200);
    const { rec } = await say(cx, "two");
    assert.deepEqual([threads().at(-1)?.method, threads().at(-1)?.params?.config?.project_doc_max_bytes], ["thread/resume", 0]);
    assert.ok((rec.changes || []).some((/** @type {string} */ c) => /^codex: thread [0-9a-f]{8} opened again: the chat's instruction files are off now/.test(c)), (rec.changes || []).join("\n"));
  });

  const JUST_NOW = "You compacted your context just now";
  /** A chat whose agent compacted its own context in its second turn, after which Filament told it its task graph. */
  const compactedInTurn = async () => {
    const id = await open("own/fake-a");
    await say(id, `~rawmcp ~mcpcall tasks ${JSON.stringify({ action: "add", goal: "Ship the parser", tasks: [{ id: "t1", name: "Write the parser" }] })}`);
    await say(id, `~rawmcp ~compactthen ~mcpcall tasks ${JSON.stringify({ action: "show" })}`);
    assert.ok(hookedIn(join(root, "own-calls.jsonl")).some((w) => w.includes(JUST_NOW) && w.includes("Write the parser")), "the session heard the block, its graph in it");
    // The session that heard it goes on: nothing of its turn is handed back.
    await say(id, "three");
    assert.equal(prompts("own").at(-1)?.text.split("\n\n")[0], "three", prompts("own").at(-1)?.text);
    return id;
  };

  // (fails before: yes — the owner's of 12-17: a fresh session from the copy after Claude Code compacted in a turn held
  // the task graph twice, the head's block and the stale one told the session in that turn, in words of a compaction it
  // never made; Filament's loop read the same)
  test("what comes back after the agent's own compaction in a turn is its session's alone: a fresh session from the copy, and Filament's loop, read the head's block and none of the turn's, while the session that heard it counts the turn as it did", async () => {
    const fresh = await compactedInTurn();
    const res = await shim.api(`${at(fresh)}/turns`, { method: "POST", body: { content: "four", stream: false, settingsPatch: { model: { name: "plain/fake-a" } }, sendAsIs: true } });
    assert.equal(res.status, 200, await res.clone().text());
    const seed = String(prompts("plain").at(-1)?.text || "");
    assert.ok(seed.startsWith(COMPACTED_WORDS), seed.slice(0, 300));
    assert.ok(!seed.includes(JUST_NOW), seed);
    // The head's block says the graph; the move's handover, which would say it again word for word, says the rest.
    assert.equal(seed.split("<tasks>").length, 2, `the graph once, the head's block's: ${seed}`);
    const looped = await compactedInTurn();
    const asked = up.received.length;
    const loop = await shim.api(`${at(looped)}/turns`, { method: "POST", body: { content: "four", stream: false, settingsPatch: { model: { name: "m-1" } }, sendAsIs: true } });
    assert.equal(loop.status, 200, await loop.clone().text());
    const body = JSON.stringify(up.received.slice(asked).at(-1)?.body?.messages || []);
    assert.ok(body.includes("~compactthen") && body.includes("Write the parser") && !body.includes(JUST_NOW), body);
  });

  // (fails before: no — a pin of what a fresh session's seed holds now, the session a switch to another agent opens: each
  // part named, so a duplicate or a turn from before the start fails here whichever reader brings it; the loop's first
  // request is pinned in first-request-pins)
  test("a fresh session's first prompt after the agent compacted in a turn: Filament's head, the summary with its block, the turn from its cut, the turns after and the new message, each once, and nothing from before the start", async () => {
    const id = await compactedInTurn();
    const res = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "four", stream: false, settingsPatch: { model: { name: "plain/fake-a" } }, sendAsIs: true } });
    assert.equal(res.status, 200, await res.clone().text());
    const whole = String(prompts("plain").at(-1)?.prompt || "");
    const times = (/** @type {string} */ part) => whole.split(part).length - 1;
    // Filament's head, each of its blocks once.
    const { head, rest } = splitHead(whole);
    assert.ok(head.startsWith(CONTEXT_HEAD), whole.slice(0, 300));
    const kinds = [...head.matchAll(/<filament-context kind="([^"]+)">/g)].map((m) => m[1]);
    assert.ok(kinds.includes("work") && kinds.includes("tasks"), kinds.join(", "));
    assert.equal(new Set(kinds).size, kinds.length, kinds.join(", "));
    // The copy: the agent's summary and the block that came back after it, the acknowledgment, turn 2 from its cut,
    // turn 3, then the new message.
    assert.ok(rest.startsWith(`${COMPACTED_WORDS}:\n\n### User\n[own compacted its own context during turn 2: its summary below stands for turn 1 and the work of turn 2 up to then.`), rest.slice(0, 400));
    assert.ok(rest.endsWith("\n---\nLatest user message:\n\nfour"), rest.slice(-300));
    const said = [...rest.matchAll(/^### (User|Assistant)$/gm)].map((m) => m[1]);
    assert.deepEqual(said, ["User", "Assistant", ...Array(4).fill(["User", "Assistant"]).flat()], rest);
    for (const part of [CONTEXT_HEAD, COMPACTED_WORDS, "Kept: the work so far.", "[Filament brought these back after the summary", "<tasks>", "[Filament: where you are", SUMMARY_ACK, "~compactthen", "### User\nthree\n", "Latest user message"])
      assert.equal(times(part), 1, `${part} once: ${rest}`);
    // Nothing from before the start: turn 1, and what the session alone was told after its compaction.
    for (const part of ['"action":"add"', JUST_NOW]) assert.equal(times(part), 0, `${part}: ${rest}`);
  });
});
