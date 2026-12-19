// @ts-check
// Nothing is written into a chat's history between a question and its answer (the decision of 11-02): a turn that
// paused for the person's answer — a question, a permission, a lead's proposal — holds the session for a compaction as
// the `/compaction` card says, refused in words: answer it first. The server's rule, so every door has it — Compact
// now and Fold now, the card that asks before a message, a typed /compact — and Stop and compact's wait, which ends
// with the turn's lock and may find the turn paused rather than stopped. A message sent while a compaction is being
// written waits for it, and asks after it lands; one asked there meanwhile all the same writes nothing.
import { countedUpstream } from "./helpers/counted-upstream.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { until, removeDirs, upstreamControls } from "./helpers/wait.js";

/** @param {string} id @param {string} name @param {any} input */
const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });
/** @param {any[]} blocks @param {string} [stop] */
const reply = (blocks, stop = "end_turn") => anthropicReply("", { model: "brain-model", stop, blocks, usage: { input_tokens: 30, output_tokens: 7 } });
/** The words every door says while a question waits. */
const ASKING = "a question waits for your answer: answer it first, then compact";
/** The command a turn asks permission for in Edit: it runs nothing until the person says yes. */
const CHECK = toolUse("c1", "bash", { command: `node -e "console.log('checked')"` });
/** @param {any} m */
const textOf = (m) => (typeof m?.content === "string" ? m.content : (m?.content || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => b.text).join("\n"));
/** The calls a request's newest message answers. @param {any} call */
const answersTo = (call) => (Array.isArray(call.body?.messages?.at(-1)?.content) ? call.body.messages.at(-1).content : []).filter((/** @type {any} */ b) => b?.type === "tool_result").map((/** @type {any} */ b) => b.tool_use_id);
/** A summary's call carries no tools; a turn's does. @param {any} call */
const isSummary = (call) => !(call.body?.tools || []).length;

describe("a compaction while a question waits for the person's answer", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  const { hold, letGo } = upstreamControls();
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-compact-asking-"));
    writeFileSync(join(root, "notes.txt"), "hello\n");
    up = await countedUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    letGo();
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  });

  /**
   * The model as these turns need it: a summary's call is answered with one; a turn reads the notes, then answers — or,
   * asked to run the check, asks for its command, and once that has run says so.
   * @param {any} call
   */
  const answer = (call) => {
    if (isSummary(call)) return reply([{ type: "text", text: "A summary of the chat so far." }]);
    if (answersTo(call).includes("c1")) return reply([{ type: "text", text: "The check printed checked." }]);
    // Long enough that a summary leaves the chat smaller.
    if (answersTo(call).includes("r1")) return reply([{ type: "text", text: `The notes say hello. ${"Read with care, line by line. ".repeat(300)}` }]);
    if (/run the check/.test(textOf(call.body?.messages?.at(-1)))) return reply([CHECK], "tool_use");
    return reply([toolUse("r1", "read", { path: "notes.txt" })], "tool_use");
  };
  /** A new chat whose first turn read the notes: something to compact. */
  const chat = async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    brain = answer;
    await say(id, "read the notes");
    return { id, at: `/api/sessions/${encodeURIComponent(id)}` };
  };
  /** @param {string} id @param {string} content */
  const say = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    return textOf(await r.json());
  };
  /** The compactions a transcript holds, wherever its rows stand. @param {any} tr */
  const compactionsIn = (tr) => [...(tr.boundaries || []), ...(tr.turns || []).flatMap((/** @type {any} */ t) => [...(t.boundaries || []), ...(t.boundariesAfter || [])])].filter((/** @type {any} */ b) => b.type === "compaction");
  /** @param {string} at */
  const transcript = async (at) => (await shim.api(`${at}/transcript`)).json();

  // (fails before: yes — every door compacted between the question and its answer: Compact now answered 200 with a
  // summary of the turns, the question's among them, Fold now and a typed /compact likewise)
  test("Compact now, Fold now and a typed /compact are refused in words while a question waits; answered, the session compacts", async () => {
    const { id, at } = await chat();
    assert.match(await say(id, "run the check"), /May I run this command\?/);
    assert.equal((await transcript(at)).paused?.kind, "permission", "the question is parked");
    for (const body of [{}, { method: "fold" }]) {
      const r = await shim.api(`${at}/compact`, { method: "POST", body });
      assert.deepEqual([r.status, (await r.json()).error], [409, ASKING], JSON.stringify(body));
    }
    assert.equal(await say(id, "/compact"), `/compact did not compact the session — ${ASKING}.`);
    const asked = await transcript(at);
    assert.deepEqual(compactionsIn(asked), [], "nothing was written");
    assert.equal(asked.paused?.kind, "permission", "the question still waits");
    // Answered, the turn goes on to its end, and the session compacts as ever.
    assert.equal(await say(id, "yes"), "The check printed checked.");
    const made = await shim.api(`${at}/compact`, { method: "POST", body: {} });
    assert.equal(made.status, 200, await made.clone().text());
    assert.equal(compactionsIn(await transcript(at)).length, 1);
  });

  // (fails before: yes — the wait ended as the lock came free at the pause, and the summary was written inside the
  // paused turn: 200, a compaction of turns 1–2 under the question)
  test("Stop and compact: the wait that ends with the turn's lock finds the turn paused on a question, and is refused in words", async () => {
    const { id, at } = await chat();
    const asks = hold(reply([CHECK], "tool_use"));
    brain = (call) => (isSummary(call) ? answer(call) : asks.script(call));
    // The lock's listeners, counted: the compaction's wait is one of them.
    const turns = /** @type {any} */ (shim.app).sessionTurns;
    const subscribe = turns.onChange.bind(turns);
    let waits = 0;
    turns.onChange = (/** @type {string} */ key, /** @type {any} */ fn) => {
      waits++;
      const un = subscribe(key, fn);
      return () => (waits--, un());
    };
    try {
      const turn = shim.api(`${at}/turns`, { method: "POST", body: { content: "run the check", stream: false } });
      await asks.arrived;
      const compacting = shim.api(`${at}/compact`, { method: "POST", body: { onceTurnEnds: true } });
      await until(() => waits === 1, "the compaction to wait for the running turn");
      // The model asks for the command: the turn pauses on its question, and its lock comes free.
      asks.release();
      const paused = await turn;
      assert.match(textOf(await paused.json()), /May I run this command\?/);
      const r = await compacting;
      assert.deepEqual([r.status, (await r.json()).error], [409, ASKING]);
      assert.equal(waits, 0, "its wait is over");
      const tr = await transcript(at);
      assert.deepEqual([compactionsIn(tr), tr.paused?.kind], [[], "permission"], "nothing was written under the question");
    } finally {
      turns.onChange = subscribe;
      brain = answer;
    }
    assert.equal(await say(id, "yes"), "The check printed checked.");
  });

  /** Whether the chat's turn waits, said as compacting. @param {string} at */
  const waitsForRoom = async (at) => (await (await shim.api(`${at}/transcript?limit=1`)).json()).live?.phase?.kind === "compacting";

  // (changed in the open, the P0 handoff's t220: a message sent while a summary was written ran at once on the history
  // being compacted away, its question landed under the summary, and the summary paid for was thrown away. The message
  // waits for the room now: the summary lands, and its turn asks after it — nothing is still written between a question
  // and its answer.)
  test("a message that asks, sent while a summary is being written, waits for it: the summary lands, then its turn asks", async () => {
    const { id, at } = await chat();
    const summary = hold(reply([{ type: "text", text: "A summary of the chat so far." }]));
    brain = (call) => (isSummary(call) ? summary.script(call) : answer(call));
    try {
      const compacting = shim.api(`${at}/compact`, { method: "POST", body: {} });
      await summary.arrived;
      const asking = say(id, "run the check");
      await until(() => waitsForRoom(at), "the message waiting, said as compacting");
      summary.release();
      const r = await compacting;
      assert.equal(r.status, 200, await r.clone().text());
      assert.match(await asking, /May I run this command\?/);
      assert.equal(compactionsIn(await transcript(at)).length, 1, "the summary landed");
    } finally {
      brain = answer;
    }
    assert.equal(await say(id, "yes"), "The check printed checked.");
  });

  // (fails before: yes — the message went at once, composed from the history the summary was being written of: the
  // summary, once it landed, stood for turns the model had just read whole; at the line, a second card asked, or a second
  // summary was written for it)
  test("a message sent while a summary is being written waits for it and goes on what it leaves: one summary, its words and picture whole", async () => {
    const { at } = await chat();
    // As long as a summary of these turns is: one shorter than the compactor's floor is read again in slices.
    const summary = hold(reply([{ type: "text", text: `A summary of the chat so far. ${"The person asked to read the notes; they say hello. ".repeat(8)}` }]));
    let summaries = 0;
    /** @type {any[]} */
    const sent = [];
    brain = (call) => (isSummary(call) ? (summaries++, summary.script(call)) : (sent.push(call), reply([{ type: "text", text: "Seen." }])));
    const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" } };
    try {
      const compacting = shim.api(`${at}/compact`, { method: "POST", body: {} });
      await summary.arrived;
      const sending = shim.api(`${at}/turns`, { method: "POST", body: { content: [{ type: "text", text: "What does this picture show?" }, picture], stream: false } });
      await until(() => waitsForRoom(at), "the message waiting, said as compacting");
      assert.equal(sent.length, 0, "nothing of it reached the model while the summary was written");
      summary.release();
      const r = await compacting;
      assert.equal(r.status, 200, await r.clone().text());
      const s = await sending;
      assert.equal(s.status, 200, await s.clone().text());
      assert.equal(summaries, 1, "one summary, written once");
      assert.equal(compactionsIn(await transcript(at)).length, 1, "the summary paid for is kept");
      const messages = sent.at(-1)?.body?.messages || [];
      assert.match(textOf(messages[0]), /^\[Filament compacted turn 1 into the summary below\.[^]*A summary of the chat so far\./, "the message goes on the summary");
      const calls = messages.flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : [])).filter((/** @type {any} */ b) => b?.type === "tool_use" || b?.type === "tool_result");
      assert.deepEqual(calls, [], "not on the turn it stands for, read whole");
      const said = messages.at(-1)?.content || [];
      assert.ok(said.some((/** @type {any} */ b) => b?.type === "text" && b.text === "What does this picture show?"), "its words whole");
      assert.ok(said.some((/** @type {any} */ b) => b?.type === "image" && b.source?.data === picture.source.data), "its picture whole");
    } finally {
      brain = answer;
    }
  });

  // (fails before: yes — a turn that took the session while Compact now weighed the room went on as it was; the summary
  // was paid for, and thrown away as it landed: "a turn started while the compaction ran")
  test("the session taken while Compact now weighs the room: refused in words before any summary is paid for", async () => {
    const { id, at } = await chat();
    let summaries = 0;
    brain = (call) => (isSummary(call) ? (summaries++, answer(call)) : answer(call));
    const app = /** @type {any} */ (shim.app);
    const key = app.memory.archive.getChain(id).key;
    const asks = app.subagents.asks;
    /** @type {any} */
    let taken = null;
    // Taken as a move takes it, while the loop's part of the next request is weighed — after the compaction's first check.
    app.subagents.asks = (/** @type {any[]} */ ...a) => {
      if (!taken && String(a[0]) === id) taken = app.sessionTurns.acquire(key, { window: "move", client: "the move to another folder" });
      return asks.apply(app.subagents, a);
    };
    try {
      const r = await shim.api(`${at}/compact`, { method: "POST", body: {} });
      assert.ok(taken?.ok, "the session was taken in the room's weighing");
      assert.deepEqual([r.status, (await r.json()).error], [409, "a turn is running in this session; compact when it ends"]);
      assert.equal(summaries, 0, "no summary was paid for");
      assert.deepEqual(compactionsIn(await transcript(at)), []);
    } finally {
      app.subagents.asks = asks;
      if (taken?.ok) app.sessionTurns.release(key, taken.token);
      brain = answer;
    }
  });

  // (fails before: no — a guard: a command Filament answers itself reaches no model, so it does not wait for the room)
  test("/status typed while a summary is being written is answered at once, and the summary lands", async () => {
    const { at } = await chat();
    const summary = hold(reply([{ type: "text", text: `A summary of the chat so far. ${"The person asked to read the notes; they say hello. ".repeat(8)}` }]));
    brain = (call) => (isSummary(call) ? summary.script(call) : answer(call));
    try {
      const compacting = shim.api(`${at}/compact`, { method: "POST", body: {} });
      await summary.arrived;
      /** @type {any} */
      let status = null;
      void shim.api(`${at}/turns`, { method: "POST", body: { content: "/status", stream: false } }).then(async (r) => (status = [r.status, textOf(await r.json())]));
      await until(() => status, "/status answered while the summary is written");
      assert.equal(status[0], 200, status[1]);
      assert.ok(status[1].trim(), "it says the chat's status");
      summary.release();
      const r = await compacting;
      assert.equal(r.status, 200, await r.clone().text());
      assert.equal(compactionsIn(await transcript(at)).length, 1, "the summary landed");
    } finally {
      brain = answer;
    }
  });

  // (fails before: yes — nothing waited, so the message reached the model at once)
  test("a message waiting for a summary, stopped: its wait ends at once and nothing is sent; the summary lands all the same", async () => {
    const { at } = await chat();
    const summary = hold(reply([{ type: "text", text: `A summary of the chat so far. ${"The person asked to read the notes; they say hello. ".repeat(8)}` }]));
    /** @type {any[]} */
    const sent = [];
    brain = (call) => (isSummary(call) ? summary.script(call) : (sent.push(call), reply([{ type: "text", text: "Seen." }])));
    try {
      const compacting = shim.api(`${at}/compact`, { method: "POST", body: {} });
      await summary.arrived;
      let ended = false;
      const sending = shim.api(`${at}/turns`, { method: "POST", body: { content: "run the check", stream: false } }).then(async (r) => {
        const text = await r.text();
        ended = true;
        return [r.status, text];
      });
      await until(() => waitsForRoom(at), "the message waiting, said as compacting");
      const stop = await shim.api(`${at}/stop`, { method: "POST", body: {} });
      assert.equal(stop.status, 200, await stop.clone().text());
      await until(() => ended, "the stopped message's end, while the summary is still being written");
      const [status, text] = await sending;
      assert.match(`${status} ${text}`, /stopped from the harness before it was sent to the model/);
      assert.equal(sent.length, 0, "nothing of it reached the model");
      summary.release();
      const r = await compacting;
      assert.equal(r.status, 200, await r.clone().text());
      assert.equal(compactionsIn(await transcript(at)).length, 1, "the summary landed");
    } finally {
      brain = answer;
    }
  });
});
