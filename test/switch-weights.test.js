// @ts-check
// What a change of a chat's model or effort made while its turn runs weighs (the owner's of 12-05: "i should be able
// to switch models and efforts in a running turn"), the running turn counted as finished work: the switch's card over
// the message box reads it (GET /sessions/:id/switch/weights). Each engine says the work its turn holds so far, as the
// chat's copy would keep it were the turn to end now: Filament's loop from its conversation, a call still running by a
// line that says so; a coding agent from its run. An effort's change says what it writes to the cache again; another
// model on the same engine, what the turn carries to it and whether that fits under its line, else who writes the
// summary that makes room; a move to another engine, the question the next turn's start would ask, each form of the
// copy weighed with the running turn in it, and what the model that answered last can write first.
import { countedUpstream } from "./helpers/counted-upstream.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runAgentTurn, STILL_RUNNING } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { movedLine, switchWords } from "../src/app/sessions/switch-question.js";
import { startApp, fakeUpstream, anthropicReply, FAKE_ACP_AGENT, TEST_ENVIRONMENT } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 10, output_tokens: 5 } }, id: null });
const sink = { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } };
const TOOLS = toolSetFor({ delegateRead: false });
/** A tool_result's words, whatever shape its content takes. @param {any} b */
const resultText = (b) => (typeof b?.content === "string" ? b.content : (b?.content || []).map((/** @type {any} */ c) => c?.text || "").join(""));

// (fails before: yes — the loop handed no reader of its work: what a running turn had done was nowhere but in its
// conversation, which a move to another engine could not weigh)
test("the loop's work so far: what the chat would keep were the turn to end now, a call still running answered by a line that says so, the conversation untouched", async () => {
  /** @type {(() => any[]) | null} */
  let workNow = null;
  /** @type {any[][]} */
  const seen = [];
  const out = await runAgentTurn({
    messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
    modeNow: () => "auto",
    root: tmpdir(),
    readerModel: "",
    profile: () => ({ model: "brain-model", system: "the prompt", tools: TOOLS, maxTokens: 4000, thinking: null }),
    call: async ({ body }) => {
      const n = body.messages.filter((/** @type {any} */ m) => m.role === "assistant").length;
      return reply(n < 2 ? [toolUse(`r${n + 1}`, "read", { path: `f${n + 1}.txt` })] : [{ type: "text", text: "Done." }]);
    },
    costOf: () => 0,
    runHand: async (/** @type {string} */ _name, /** @type {any} */ input) => {
      seen.push(structuredClone(/** @type {() => any[]} */ (workNow)()));
      return `${input.path} holds words`;
    },
    delegateRead: null,
    mailbox: { read: () => [] },
    permissions: null,
    tree: null,
    onEvent: () => {},
    previewChars: 0,
    sink,
    signal: null,
    resume: null,
    expose: (_c, _round, _weigh, work) => {
      workNow = work;
    },
  });
  assert.equal(out.status, "done");
  assert.equal(seen.length, 2);
  // While r1 ran: its call, answered by the line.
  assert.deepEqual(seen[0].map((m) => m.role), ["assistant", "user"]);
  assert.deepEqual(seen[0][0].content.map((/** @type {any} */ b) => b.id), ["r1"]);
  assert.deepEqual(seen[0][1].content.map((/** @type {any} */ b) => [b.tool_use_id, resultText(b)]), [["r1", STILL_RUNNING]]);
  // While r2 ran: r1 with its result, then r2 answered by the line.
  assert.deepEqual(seen[1].map((m) => m.role), ["assistant", "user", "assistant", "user"]);
  assert.match(resultText(seen[1][1].content[0]), /f1\.txt holds words/);
  assert.deepEqual(seen[1][3].content.map((/** @type {any} */ b) => [b.tool_use_id, resultText(b)]), [["r2", STILL_RUNNING]]);
  // What the turn kept: every result as it came back, the line nowhere.
  assert.ok(!JSON.stringify(out.work).includes(STILL_RUNNING), "the reads changed nothing the turn holds");
  assert.match(resultText(out.work[3].content[0]), /f2\.txt holds words/);
});

/**
 * brain-model on one provider (a 200,000-token window); small-model on another, whose 20,000-token window the turn's
 * reads do not fit; a coding agent, ag, whose first step runs until `gate` is there; and cl, an agent as Claude's
 * adapter says one, whose first step waits for `gate2`.
 * @param {any} cfg @param {string} root @param {string} url @param {string} gate @param {string} gate2
 */
const configure = (cfg, root, url, gate, gate2) => {
  cfg.upstreams = [
    { id: "m", name: "m", type: "anthropic", baseUrl: url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 } } },
    { id: "n", name: "n", type: "anthropic", baseUrl: url, apiKey: "s", enabled: true, pricing: { "small-model": { input: 2, output: 2, contextTokens: 20000 } } },
    { id: "ag", name: "ag", type: "acp", acp: { command: scriptNode() || "node", args: [FAKE_ACP_AGENT], env: { FAKE_ACP_STEP_GATE: gate }, cwdDefault: root, permissions: "allow-all", hints: false }, pricing: { "fake-big": { contextTokens: 1_000_000 } } },
    { id: "cl", name: "cl", type: "acp", acp: { command: scriptNode() || "node", args: [FAKE_ACP_AGENT], env: { FAKE_ACP_STEP_GATE: gate2, FAKE_ACP_CLAUDE: "1" }, cwdDefault: root, permissions: "allow-all", hints: false }, pricing: { "fake-big": { contextTokens: 1_000_000 } } },
  ];
  cfg.routes = [
    { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
    { match: "small-*", upstream: "n", upstreamModel: "{model}", enabled: true },
    { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
    { match: "cl/*", upstream: "cl", upstreamModel: "{1}", enabled: true },
  ];
  cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
};
/** A reply that read the provider's cache and wrote to it. @param {any[]} blocks @param {string} stop @param {string} model */
const cached = (blocks, stop, model) => anthropicReply("", { model, stop, blocks, usage: { input_tokens: 30, output_tokens: 7, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 } });

describe("through the app: what a switch made while the turn runs weighs", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let gate = "";
  let gate2 = "";
  /** What runs while brain-model's fourth call is out, three big files read. @type {(() => Promise<void>) | null} */
  let atFourth = null;
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-weights-")));
    gate = join(root, "step-gate");
    gate2 = join(root, "step-gate-2");
    for (let i = 1; i <= 4; i++) writeFileSync(join(root, `big${i}.txt`), `BIG-${i} ${"z ".repeat(12000)}`);
    let read = 0;
    up = await countedUpstream(async (/** @type {any} */ call) => {
      const b = call.body;
      if (call.kind !== "anthropic") return undefined;
      if (!(b.tools || []).length) return anthropicReply("A title", { model: b.model });
      if (b.model !== "brain-model") return cached([{ type: "text", text: `done on ${b.model}` }], "end_turn", b.model);
      read++;
      if (read === 4 && atFourth) await atFourth();
      if (read > 4) return cached([{ type: "text", text: "done on brain-model" }], "end_turn", b.model);
      return cached([toolUse(`t${read}`, "read", { path: `big${read}.txt` })], "tool_use", b.model);
    });
    shim = await startApp({ memory: true, environment: TEST_ENVIRONMENT, configure: (cfg) => configure(cfg, root, up.url, gate, gate2) });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });
  /** A chat on `model` with `settings`: its admin path. @param {string} model @param {any} [settings] */
  const newChat = async (model, settings = {}) => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model, preset: "plain", settings } });
    assert.equal(made.status, 200, await made.clone().text());
    return `/api/sessions/${encodeURIComponent(String((await made.json()).id))}`;
  };
  /** The chat's settings patched. @param {string} at @param {any} model */
  const set = async (at, model) => {
    const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model } } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** The weights as they stand. @param {string} at */
  const weights = async (at) => {
    const r = await shim.api(`${at}/switch/weights`);
    assert.equal(r.status, 200, await r.clone().text());
    return (await r.json()).weights;
  };

  // (fails before: yes — nothing weighed a switch while the turn ran: the route was not there, and the card's figures,
  // the compose preview's, left the running turn out)
  test("a loop turn three big files in: an effort's rewrite, another model past its line and who makes room, a move to a coding agent with each form weighed", async () => {
    const at = await newChat("agent/brain-model");
    assert.equal(await weights(at), null, "no turn runs");
    /** @type {any} */
    const got = {};
    atFourth = async () => {
      atFourth = null;
      // A level of the same model: it writes the cache again, as much as the turn holds.
      await set(at, { effort: "low" });
      got.effort = await weights(at);
      await set(at, { effort: null });
      got.none = await weights(at);
      // Another model, whose line the turn is past.
      await set(at, { name: "agent/small-model" });
      got.model = await weights(at);
      // A coding agent: the turn ends at its next step and the next starts there, carrying the form chosen.
      await set(at, { name: "ag/fake-big" });
      got.engine = await weights(at);
      got.preview = (await (await shim.api(`${at}/compose?dry=1&form=plain,fold`)).json()).forms;
      await set(at, { name: "agent/brain-model" });
    };
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read the big files one by one", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(await r.text(), /done on brain-model/);
    assert.equal(atFourth, null, "the fourth call came");

    const e = got.effort;
    assert.deepEqual([e.kind, e.cache, e.running, e.window, e.usable, e.fits, e.writer, e.question, e.forms], ["effort", "rewrites", true, 200000, 170000, true, null, null, null]);
    assert.ok(e.held > 36000 && e.held < 170000, `three files of some 12,000 tokens each, and the loop's prompt and tools: ${e.held}`);
    assert.equal(got.none, null, "a change back is none");

    const m = got.model;
    assert.deepEqual([m.kind, m.cache, m.running, m.window, m.usable, m.fits], ["model", "cold", true, 20000, 17000, false]);
    assert.ok(m.held > 17000, `past small-model's line: ${m.held}`);
    assert.deepEqual([m.writer?.way, m.writer?.by, m.writer?.cache?.state], ["summary", "brain-model", "warm"], "brain-model writes it from its warm cache");

    const g = got.engine;
    assert.deepEqual([g.kind, g.cache, g.running, g.fits, g.writer], ["engine", "cold", true, null, null]);
    const { handoff, side, fold, ...q } = g.question;
    assert.deepEqual(q, {
      from: { upstream: "agent-loop", name: "brain-model", model: "brain-model" },
      to: { upstream: "ag", name: "ag", model: "fake-big" },
      // Folded first where no layer chose a form (the lead's X12 B3).
      account: false, sameModel: false, resumes: false, compacted: false, suggested: "fold", session: "words", window: 1_000_000, usable: 850_000, own: null,
      // Three files of some 12,000 tokens: past the instant line, so the window does not go whole first.
      small: false,
    });
    assert.equal(fold?.instant, true, "folded, a line a call: within the instant line (B1)");
    assert.equal(handoff, null, "the only turn is still answering the person, so there is no earlier turn to summarize");
    assert.equal(side, null, "the side model cannot summarize this question either");
    assert.deepEqual([g.window, g.usable], [1_000_000, 850_000]);
    // Each form weighed with the running turn in it: whole, it is the three files; folded, a line a call.
    const f = g.forms;
    assert.deepEqual(Object.keys(f).sort(), ["fold", "fold+2", "plain", "words"]);
    assert.ok(f.plain.tokens > 18000, `whole: ${f.plain.tokens}`);
    assert.ok(f["fold+2"].tokens > 18000, `the newest two whole, the running turn among them: ${f["fold+2"].tokens}`);
    assert.ok(f.fold.tokens < f.plain.tokens / 4, `folded: ${f.fold.tokens} of ${f.plain.tokens}`);
    assert.ok(f.plain.whole >= f.plain.tokens);
    assert.ok(got.preview.plain.tokens < 2000, `the preview of the finished turns leaves the running one out: ${got.preview.plain.tokens}`);
  });

  // (fails before: yes — a coding agent's turn said nothing of its work, so no move off it was weighed)
  test("a coding agent's turn a step in, moved to Filament's loop: what the agent holds, and the copy the loop would read with the turn in it", async () => {
    const at = await newChat("ag/fake-big");
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps ~holds 50000", stream: false } });
    try {
      await set(at, { name: "agent/brain-model" });
      const w = await until(async () => {
        const now = await weights(at);
        return now?.running && now.held === 50000 ? now : null;
      }, "the agent's first step and its count");
      assert.deepEqual([w.kind, w.cache, w.fits, w.writer, w.forms], ["engine", "cold", null, null, null]);
      const { handoff, side, fold, held, handed, ...q } = w.question;
      assert.equal(fold, null, "no finished turn to fold yet: no instant fold offered");
      assert.deepEqual(q, {
        from: { upstream: "ag", name: "ag", model: "fake-big" },
        to: { upstream: "agent-loop", name: "brain-model", model: "brain-model" },
        account: false, sameModel: false, resumes: false, loop: true, fromAgent: true, answeredBefore: false, compacted: false,
        suggested: "send", session: "words", window: 200000, usable: 170000, own: null,
        // The copy the loop reads is one short message and the running turn, within the instant line: it goes whole.
        small: true,
      });
      assert.ok(held > 0 && held < 170000, `the copy as the loop would read it: ${held}`);
      const shown = (await (await shim.api(`${at}/compose?dry=1&form=plain`)).json()).current;
      assert.ok(held > shown.whole, `the running turn is in it: ${held} over the finished turns' ${shown.whole}`);
      assert.deepEqual([w.window, w.usable], [200000, 170000]);
      await set(at, { name: "ag/fake-big" });
      assert.equal(await weights(at), null, "back on the agent: nothing to weigh");
    } finally {
      writeFileSync(gate, "");
      const r = await going;
      assert.equal(r.status, 200, await r.clone().text());
    }
  });

  // (fails before: yes — the copy was weighed as the archive held it, and a coding agent's own compaction in the running
  // turn is written there only at the turn's end: the loop's copy was weighed from no summary)
  test("a coding agent that compacted its own context in the running turn, moved to Filament's loop: the copy starts from its summary, as the turn's end will have it", async () => {
    const at = await newChat("cl/fake-big");
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps ~holds 50000 ~stepcompact", stream: false } });
    try {
      await set(at, { name: "agent/brain-model" });
      const w = await until(async () => {
        const now = await weights(at);
        return now?.running && now.held === 31000 ? now : null;
      }, "the agent's own compaction and its count after it");
      assert.deepEqual([w.kind, w.question?.loop, w.question?.fromAgent, w.question?.compacted], ["engine", true, true, true], "the copy starts from the agent's summary");
    } finally {
      writeFileSync(gate2, "");
      const r = await going;
      assert.equal(r.status, 200, await r.clone().text());
    }
    // The turn's end wrote the compaction the weights read before it.
    const after = (await (await shim.api(`${at}/compose?dry=1&form=plain`)).json()).compactions;
    assert.deepEqual(after.map((/** @type {any} */ c) => [c.method, c.toTurn]), [["own", 0]]);
  });

  // (fails before: yes — the agent's own compaction the running turn had not written yet stood for no session's base,
  // having no id: ag's session from the first turn was said to go on, where the turn's end starts it fresh, and no form
  // was weighed)
  test("a coding agent that compacted its own context in the running turn, moved to another that still has a session of the chat: that one starts fresh, each form weighed", async () => {
    rmSync(gate2, { force: true });
    const at = await newChat("ag/fake-big");
    const first = await shim.api(`${at}/turns`, { method: "POST", body: { content: "hello", stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    await set(at, { name: "cl/fake-big" });
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps ~holds 50000 ~stepcompact", stream: false, carry: "plain" } });
    try {
      await until(async () => (await shim.api(`${at}/switch`).then((r) => r.json())).switch?.on?.upstream === "cl", "cl's turn running");
      await set(at, { name: "ag/fake-big" });
      const w = await until(async () => {
        const now = await weights(at);
        return now?.running && now.held === 31000 ? now : null;
      }, "cl's own compaction and its count after it");
      assert.deepEqual([w.kind, w.question?.to?.upstream, w.question?.resumes, w.question?.compacted], ["engine", "ag", false, true], "ag's session from before holds less than the summary stands for");
      assert.deepEqual(Object.keys(w.forms || {}).sort(), ["fold", "fold+2", "plain", "words"]);
    } finally {
      writeFileSync(gate2, "");
      const r = await going;
      assert.equal(r.status, 200, await r.clone().text());
    }
  });
});

// (fails before: yes — the line a moved turn ends on was not there; then it was in the brackets of Filament's lines to
// an agent, where a turn's closing notes are in parentheses)
test("movedLine: the words a turn that moved ends on name where it went, a closing note as a stop's is", () => {
  assert.equal(movedLine("ag"), "(Filament: the chat moved to ag here, while this turn ran: ag goes on from this point in the next turn.)");
});

// (fails before: yes — the review of 12-07: a question into the loop with the instant fold alone, no summary listed
// before it, said "Or Filament can fold…" after nothing)
test("switchWords into the loop: the instant fold said as the one way first where it stands alone, and as another after a summary", () => {
  /** @type {any} */
  const q = { from: { name: "Codex" }, to: { name: "brain", upstream: "agent-loop" }, account: false, sameModel: false, resumes: false, compacted: false, suggested: "send", session: "words", window: null, usable: null, own: null, loop: true, fromAgent: false, answeredBefore: true, handoff: null, side: null, fold: { after: 1200, turns: 3 } };
  const alone = switchWords(q);
  assert.match(alone, / Filament can fold its copy first, every tool call to one line, with no model call, for brain to start from\.$/);
  assert.doesNotMatch(alone, /Or Filament/);
  const after = switchWords({ ...q, side: { way: "side", by: "brain-side", cache: null } });
  assert.match(after, /brain-side, the side model, can write a summary of it first from Filament's copy, for brain to start from\. Or Filament can fold its copy first, every tool call to one line, with no model call\.$/);
});
