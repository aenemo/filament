// @ts-check
// A move to another engine, provider or account made while a chat's turn runs (the owner's of 12-05: "i should be able
// to switch models and efforts in a running turn ... in case of coding agent create a new session in that coding agent
// ... and handoff the folded turn"): the person says step on the switch's card, with the form the chat is carried in,
// and the turn ends at its next step — Filament's loop at a round's start, a coding agent once a call of its own ended
// with none running —, its reply closing on the line that says where the chat went. Filament then starts the next turn
// on the side switched to by itself (`by: "switch"`), with the unanswered message, the chat's copy carried in the form
// chosen, ahead of anything the person sent meanwhile. The person's Stop wins over a move; a turn that ends by itself
// before its next step moves nothing, and its next message asks as any switch between turns does.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { modelTurnsOf } from "../src/app/sessions/shapes.js";
import { movedLine, movedOnLine } from "../src/app/sessions/switch-question.js";
import { startApp, fakeUpstream, anthropicReply, FAKE_ACP_AGENT, TEST_ENVIRONMENT } from "./helpers/app.js";
import { authoredParts } from "../src/core/wire/flatten.js";
import { readEvents, removeDirs, until } from "./helpers/wait.js";
import { estimateBodyTokens } from "../src/core/tokens.js";
import { NODE } from "./helpers/runtime.js";

const fixtureNode = NODE;
const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
/** A prompt log's lines. @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** Every text a request to the fake provider carried, its messages' blocks joined. @param {any} body */
const sentText = (body) => JSON.stringify(body.messages || []);
/** What the side model writes when asked for a summary. */
const SIDE_SUMMARY = "SIDE-SUMMARY: the person sent a long message of words, and the agent stepped through the work they asked for.";

describe("a move to another engine, provider or account while the turn runs", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let gate = "";
  /** What a `~steps` turn's cancel waits for: there but in the test that holds it. */
  let cancelGate = "";
  /** What brain-model answers a request with tools, per test. @type {(body: any) => Promise<any> | any} */
  let brain = () => anthropicReply("done on brain-model");
  /** The requests brain-model was sent with tools, in order. @type {any[]} */
  const toBrain = [];
  /** What the side model's summary waits for, and who hears it was asked. @type {Promise<void>} */
  let sideHold = Promise.resolve();
  /** @type {(() => void) | null} */
  let sideAsked = null;
  /** Whether the side model refuses to write a summary. */
  let sideFails = false;
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-move-")));
    gate = join(root, "step-gate");
    cancelGate = join(root, "step-cancel-gate");
    writeFileSync(cancelGate, "");
    for (let i = 1; i <= 3; i++) writeFileSync(join(root, `big${i}.txt`), `BIG-${i} ${"z ".repeat(400)}`);
    up = await fakeUpstream(async (/** @type {any} */ call) => {
      const b = call.body;
      if (call.kind !== "anthropic") return undefined;
      if (b.model === "brain-side") {
        sideAsked?.();
        if (sideFails) return { status: 400, json: { error: { type: "invalid_request_error", message: "side writer refused" } } };
        await sideHold;
        return anthropicReply(SIDE_SUMMARY, { model: b.model });
      }
      if (!(b.tools || []).length) return anthropicReply("A title", { model: b.model });
      toBrain.push(b);
      if (b.model === "brain-refused") return { status: 404, json: { error: { type: "not_found_error", message: "model unavailable" } } };
      if (b.model === "brain-backup") return anthropicReply("on backup", { model: b.model });
      return brain(b);
    });
    shim = await startApp({
      memory: true,
      environment: TEST_ENVIRONMENT,
      configure: (cfg) => {
        cfg.rules.resilience = { ...cfg.rules.resilience, failover: true };
        cfg.upstreams = [
          { id: "backup", name: "Backup", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "refuser", name: "Refuser", type: "acp", acp: { command: fixtureNode, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_FAIL_KIND: "invalid_request" }, cwdDefault: root, permissions: "allow-all", hints: false }, pricing: { "fake-big": { contextTokens: 1_000_000 } } },
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 } } },
          { id: "ag", name: "ag", type: "acp", acp: { command: fixtureNode, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_STEP_GATE: gate, FAKE_ACP_STEP_CANCEL_GATE: cancelGate, FAKE_ACP_LOG: join(root, "ag.jsonl") }, cwdDefault: root, permissions: "allow-all", hints: false }, pricing: { "fake-big": { contextTokens: 1_000_000 } } },
          // Another account of the same agent (HarnessV3-ACP AC3-7).
          { id: "ag2", name: "ag2", type: "acp", acp: { command: fixtureNode, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_LOG: join(root, "ag2.jsonl") }, cwdDefault: root, permissions: "allow-all", hints: false, account: "Second" }, pricing: { "fake-big": { contextTokens: 1_000_000 } } },
        ];
        cfg.routes = [
          { match: "brain-refused", upstream: "m", upstreamModel: "{model}", enabled: true, fallbacks: [{ upstream: "backup", upstreamModel: "brain-backup" }] },
          { match: "reject/*", upstream: "refuser", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "ag2", upstreamModel: "fake-big" }] },
          { match: "other-account", upstream: "backup", upstreamModel: "brain-backup", enabled: true },
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
          { match: "ag2/*", upstream: "ag2", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });
  /** A chat on `model`: its admin path and id. @param {string} model */
  const newChat = async (model) => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model, preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    return { at: `/api/sessions/${encodeURIComponent(id)}`, id };
  };
  /** The chat's model set. @param {string} at @param {string} name */
  const setModel = async (at, name) => {
    const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name } } } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /**
   * The person's answer to the change that stands: step, with `carry`, and the side model picked on the card.
   * @param {string} at @param {string | null} carry @param {string | null} [sideModel]
   */
  const step = async (at, carry, sideModel = null) => {
    const now = await (await shim.api(`${at}/switch`)).json();
    assert.ok(now.switch?.pending, `a change waits: ${JSON.stringify(now)}`);
    const r = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: now.switch.pending.id, ...(carry ? { carry } : {}), ...(sideModel ? { sideModel } : {}) } });
    assert.equal(r.status, 200, await r.clone().text());
    return (await r.json()).switch;
  };
  /** The chat's turns as the archive keeps them. @param {string} id */
  const turns = (id) => /** @type {NonNullable<typeof shim.app.memory.archive>} */ (shim.app.memory.archive).turnBodies(id);
  /** The words of a message. @param {any} m */
  const words = (m) => (Array.isArray(m?.content) ? m.content.map((/** @type {any} */ b) => b?.text || "").join("") : String(m?.content || ""));
  /** Until the chat has `n` finished turns. @param {string} id @param {number} n */
  const finished = (id, n) => until(() => (turns(id).filter((t) => t.finished).length >= n ? turns(id) : null), `${n} finished turns`, { timeoutMs: 20_000 });
  /** `count` files of some 3,000 tokens each, which a read returns whole: their names. @param {number} count */
  const midFiles = (count) => {
    const names = Array.from({ length: count }, (_, i) => `mid-${i + 1}.txt`);
    for (const name of names) writeFileSync(join(root, name), Array.from({ length: 300 }, (_, i) => `RESULT-${name} line ${i} some words`).join("\n"));
    return names;
  };

  // (fails before: yes — a move to another engine waited for the turn's end: the turn ran on brain-model to its end,
  // and nothing went on on ag until the person's next message, whose card asked again)
  test("from Filament's loop to a coding agent: the turn ends at its next round, and the next turn goes on on the agent by itself, carrying the turn whole", async () => {
    const { at, id } = await newChat("agent/brain-model");
    let n = 0;
    brain = async (b) => {
      n++;
      if (n === 2) {
        await setModel(at, "ag/fake-big");
        await step(at, "plain");
      }
      if (n <= 2) return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [toolUse(`r${n}`, "read", { path: `big${n}.txt` })] });
      return anthropicReply("done on brain-model", { model: b.model });
    };
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read the big files one by one", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.ok((await r.text()).includes(movedLine("ag")), "the reply closes on where the chat went");
    assert.equal(n, 2, "no round went to brain-model after the move");
    const [moved, on] = await finished(id, 2);
    assert.deepEqual(moved.meta?.moved, { to: "ag/fake-big", carry: "plain" });
    assert.ok(words(moved.final).includes(movedLine("ag")));
    assert.deepEqual([on.meta?.by, on.meta?.facts?.upstream, words(on.user)], ["switch", "ag", movedOnLine("brain-model", "ag") + "read the big files one by one"]);
    assert.equal(on.meta?.composed?.form, "plain", "the form the person chose on the card, not the chat's own (words)");
    const sent = lines(join(root, "ag.jsonl")).map((p) => String(p.prompt));
    const prompt = sent.find((p) => p.includes(movedOnLine("brain-model", "ag")));
    assert.ok(prompt?.includes("BIG-2"), "the agent reads the second result");
    assert.equal(prompt?.split("read the big files one by one").length, 2);
    assert.equal((await (await shim.api(`${at}/switch`)).json()).switch, null, "no turn runs, and nothing waits");
    // (fails before: yes — a settings row "Model: ag/fake-big" stood over the turn that goes on, whose own row says the move)
    assert.equal(moved.meta?.switchedTo?.["model.name"], "ag/fake-big", "the moved turn keeps what the move left the chat on");
    const tr = await (await shim.api(`${at}/transcript`)).json();
    assert.deepEqual(tr.boundaries.filter((/** @type {any} */ b) => b.type === "settings"), [], "no settings row says the move again");
  });

  // (fails before: yes — a coding agent's turn ran on to its end, and the loop was asked nothing until the next message)
  test("from a coding agent to Filament's loop: the agent's turn is cancelled once a call of its own ended, and the loop goes on, reading what the agent did", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    brain = (b) => anthropicReply("done on brain-model", { model: b.model });
    const before = toBrain.length;
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      await step(at, "send");
    } finally {
      writeFileSync(gate, "");
    }
    const r = await going;
    assert.equal(r.status, 200, await r.clone().text());
    const text = await r.text();
    assert.ok(text.includes(movedLine("brain-model")), "the reply closes on where the chat went");
    assert.ok(!text.includes("all steps done"), "the agent's second step never ran to its end");
    const [moved, on] = await finished(id, 2);
    assert.deepEqual(moved.meta?.moved, { to: "agent/brain-model", carry: "send" });
    assert.ok(!moved.meta?.stopped, "a move is no stop");
    assert.deepEqual([on.meta?.by, on.meta?.facts?.upstream, words(on.user)], ["switch", "agent-loop", movedOnLine("ag", "brain-model") + "~steps"]);
    const asked = toBrain.slice(before);
    assert.ok(asked.length >= 1 && sentText(asked[0]).includes("step 1 done"), "the loop reads the agent's first step and its result");
    assert.ok(sentText(asked[0]).includes(movedOnLine("ag", "brain-model")));
  });

  // (fails before: yes — the receiving turn carried the switch alone and the page had to send the notes again)
  for (const destination of ["agent/brain-model", "ag2/fake-big"]) {
    test("the first prompt after moving to " + destination + " includes both pending steers once", async () => {
      rmSync(gate, { force: true });
      const { at, id } = await newChat("ag/fake-big");
      const before = toBrain.length;
      const file = join(root, "ag2.jsonl");
      const from = lines(file).length;
      brain = (b) => anthropicReply("done on brain-model", { model: b.model });
      const res = await shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: true, runEvents: true } });
      const runId = res.headers.get("x-filament-request-id");
      const reply = res.text();
      const ids = [];
      try {
        await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
        await setModel(at, destination);
        await step(at, destination.startsWith("ag2") ? null : "send");
        for (const text of ["switch-first", "switch-second"]) {
          const r = await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "note", text, from: "harness" } });
          assert.equal(r.status, 200, await r.clone().text());
          ids.push((await r.json()).message.id);
        }
      } finally {
        writeFileSync(gate, "");
        await reply;
      }
      const [moved, on] = await finished(id, 2);
      const sent = destination.startsWith("ag2") ? lines(file)[from].text : sentText(toBrain[before]);
      assert.deepEqual(String(sent).match(/switch-\w+/g), ["switch-first", "switch-second"]);
      assert.deepEqual(on.meta?.receivedSteers, ids);
      const authors = authoredParts(on.user.content, true, on.meta.personBlocks);
      assert.deepEqual(authors?.person.split(/\s+/), ["~steps", "switch-first", "switch-second"], "only the person's words go to the Codex user role");
      assert.match(authors?.filament.join(" ") || "", /moved this chat/);
      assert.doesNotMatch(JSON.stringify(moved.work), /switch-first|switch-second/);
      const log = await (await shim.api(`/api/runs/${runId}/events?since=0&limit=5000`)).json();
      assert.ok(!log.events.some((/** @type {any} */ e) => e.type === "steer-unread" && e.ids.some((/** @type {string} */ msg) => ids.includes(msg))));
    });
  }
  for (const destination of ["ag2", "ag"]) {
    test("a second switch carries one copy of the question and picture with both steps to " + destination, async () => {
      rmSync(gate, { force: true });
      const { at, id } = await newChat("ag/fake-big");
      const question = "~steps read this picture twice";
      const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" } };
      const log = join(root, destination + ".jsonl");
      const since = lines(log).length;
      brain = async (b) => {
        await setModel(at, destination + "/fake-big");
        await step(at, "plain");
        if (destination === "ag") {
          const run = turns(id)[1].requestIds[0];
          const r = await shim.api(`/api/runs/${run}/steer`, { method: "POST", body: { kind: "note", text: "return-note", from: "harness" } });
          assert.equal(r.status, 200, await r.clone().text());
        }
        return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [toolUse("bridge", "read", { path: "big2.txt" })] });
      };
      const going = shim.api(at + "/turns", { method: "POST", body: { content: [{ type: "text", text: question }, picture], stream: false } });
      try {
        await until(async () => (await (await shim.api(at + "/switch")).json()).switch?.on?.upstream === "ag", "the agent's turn running");
        await setModel(at, "agent/brain-model");
        await step(at, "send");
      } finally {
        writeFileSync(gate, "");
      }
      const result = await going;
      assert.equal(result.status, 200, await result.clone().text());
      const all = await finished(id, 3);
      const prompts = lines(log).slice(since);
      assert.equal(prompts.length, destination === "ag" ? 2 : 1);
      const last = prompts.at(-1);
      if (destination === "ag") assert.equal(last.sessionId, prompts[0].sessionId, "keep the original session and its cache");
      const seen = prompts.filter(p => p.sessionId === last.sessionId);
      assert.deepEqual([all[1].meta?.switchFrom, all[2].meta?.switchFrom, seen.reduce((n, p) => n + p.images, 0),
        seen.reduce((n, p) => n + p.prompt.split(question).length - 1, 0)], [1, 2, 1, 1]);
      if (destination !== "ag") assert.match(String(last.prompt), /step 1 done/);
      assert.match(String(last.prompt), /BIG-2/);
      if (destination === "ag") assert.deepEqual(last.prompt.match(/return-note/g), ["return-note"]);
      assert.deepEqual(authoredParts(all[2].user.content, true, all[2].meta.personBlocks)?.person, question + "\n[image]" + (destination === "ag" ? "\nreturn-note" : ""));
    });
  }

  // (fails before: yes — the move to another account waited for the turn's end)
  test("to another account of the same agent: the next turn goes on there, carrying the turn whole as an account switch does", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "ag2/fake-big");
      const sw = await step(at, null);
      assert.deepEqual([sw.pending.kind, sw.pending.account], ["engine", true]);
    } finally {
      writeFileSync(gate, "");
    }
    const r = await going;
    assert.equal(r.status, 200, await r.clone().text());
    const [moved, on] = await finished(id, 2);
    assert.deepEqual(moved.meta?.moved, { to: "ag2/fake-big" }, "no form named: the chat's own, an account switch's whole");
    assert.deepEqual([on.meta?.by, on.meta?.facts?.upstream], ["switch", "ag2"]);
    const sent = lines(join(root, "ag2.jsonl")).map((p) => String(p.prompt));
    assert.ok(sent.some((p) => p.includes("step 1 done")), "the other account's fresh session is handed the turn whole");
  });

  // (fails before: yes — the move into the loop waited for the turn's end, and the side model's summary was the card's
  // to press between turns; and a message sent while it was written ran first, or met the switch's card; and a read of
  // the chat's switch then said nothing of the move owed)
  test("into Filament's loop with the side model's summary: it is written first, the turn that goes on starts from it, and a message sent meanwhile waits for that turn", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    const side = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { model: "brain-side" } } } } });
    assert.equal(side.status, 200, await side.clone().text());
    writeFileSync(gate, "");
    const first = await shim.api(`${at}/turns`, { method: "POST", body: { content: `one ${"words ".repeat(3000)}`, stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    rmSync(gate, { force: true });
    brain = (b) => anthropicReply("done on brain-model", { model: b.model });
    const before = toBrain.length;
    const sideBefore = up.received.filter((c) => c.body?.model === "brain-side").length;
    /** @type {() => void} */
    let release = () => {};
    sideHold = new Promise((r) => (release = () => r(undefined)));
    const writing = new Promise((r) => (sideAsked = () => r(undefined)));
    try {
      const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
      try {
        await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
        await setModel(at, "agent/brain-model");
        await step(at, "side");
      } finally {
        writeFileSync(gate, "");
      }
      const r = await going;
      assert.equal(r.status, 200, await r.clone().text());
      // The summary is being written: a page that was not listening as the turn ended reads where the chat goes.
      await writing;
      const owed = (await (await shim.api(`${at}/switch`)).json()).switch;
      assert.deepEqual(owed, { on: null, takes: null, pending: null, moving: null, owed: { id: owed?.owed?.id, name: "agent/brain-model", carry: "side", loop: true, switchFrom: 2, at: owed?.owed?.at } });
      assert.ok(Number(owed.owed.at) > 0 && Number(owed.owed.at) <= Date.now(), "since when, on the clock a holder's since is on");
      // (fails before: yes — the lead's X12 B3: kept in the process alone, a restart now lost it)
      const kept = /** @type {any} */ (shim.app.memory.archive).metaOf(id, ["moveOwed"])?.moveOwed;
      // (fails before: yes — the P0 review of 12-18, R-4: it named no question, which a restart then lost)
      assert.deepEqual([kept?.carry, kept?.attempted, kept?.question], ["side", true, { turn: 2 }], "kept on the chat, its summary begun, the message it left unanswered named by its turn");
      // A message the person sends now waits for the turn that goes on, and meets it.
      const meanwhile = shim.api(`${at}/turns`, { method: "POST", body: { content: "and then this", stream: false } });
      await new Promise((res) => setTimeout(res, 300));
      release();
      const m = await meanwhile;
      const body = await m.json();
      assert.deepEqual([m.status, !!body.switchQuestion], [409, false], JSON.stringify(body).slice(0, 300));
    } finally {
      release();
      sideHold = Promise.resolve();
      sideAsked = null;
    }
    const all = await finished(id, 3);
    assert.equal(/** @type {any} */ (shim.app.memory.archive).metaOf(id, ["moveOwed"])?.moveOwed, undefined, "its turn took the chat: kept no more");
    assert.deepEqual(all[1].meta?.moved, { to: "agent/brain-model", carry: "side" });
    assert.deepEqual([all[2].meta?.by, all[2].meta?.facts?.upstream], ["switch", "agent-loop"]);
    assert.equal(up.received.filter((c) => c.body?.model === "brain-side").length, sideBefore + 1, "the side model wrote it");
    const rows = /** @type {any} */ (shim.app.memory.archive).compactionsWithText(id);
    assert.deepEqual(rows.map((/** @type {any} */ c) => [c.method, c.detail?.model, c.to_turn, c.kind, c.detail?.trigger]), [["summary", "brain-side", 1, "plain", "switch"]], "only the earlier turn goes to the writer");
    assert.ok(String(rows[0].text).includes("SIDE-SUMMARY"), JSON.stringify(rows[0]).slice(0, 300));
    const asked = toBrain.slice(before);
    assert.ok(asked.length >= 1 && sentText(asked[0]).includes("SIDE-SUMMARY"), "the loop starts from the summary");
    assert.ok(!sentText(asked[0]).includes("words ".repeat(50)), "the long message is under it");
    assert.ok(sentText(asked[0]).includes("step 1 done"));
    assert.equal(words(asked[0].messages.at(-1)).split("~steps").length - 1, 1);
  });

  test("a running switch gives the receiving model the unanswered question and its picture, apart from the summary", async () => {
    const { at, id } = await newChat("ag/fake-big");
    const side = await shim.api(at + "/settings", { method: "PATCH", body: { patch: { context: { compaction: { model: "brain-side" } } } } });
    assert.equal(side.status, 200, await side.clone().text());
    writeFileSync(gate, "");
    const first = await shim.api(at + "/turns", { method: "POST", body: { content: "earlier " + "word ".repeat(3000), stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    rmSync(gate, { force: true });
    let continuing = 0;
    let archivedWhileRunning = 0;
    let afterRestart = "";
    brain = async (b) => {
      const running = turns(id);
      archivedWhileRunning = running.at(-1)?.meta?.switchFrom;
      afterRestart = JSON.stringify(modelTurnsOf(running, Date.now() + 10_000).map(t => t.user));
      continuing = (await (await shim.api(at + "/switch")).json()).switch?.switchFrom;
      return anthropicReply("done on brain-model", { model: b.model });
    };
    const before = toBrain.length;
    const summaries = up.received.length;
    const question = "~steps Can you read the number beside the arrow?";
    const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" } };
    const content = [{ type: "text", text: question }, picture];
    const going = shim.api(at + "/turns", { method: "POST", body: { content, stream: false } });
    try {
      await until(async () => (await (await shim.api(at + "/switch")).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      await step(at, "side");
    } finally {
      writeFileSync(gate, "");
    }
    const result = await going;
    assert.equal(result.status, 200, await result.clone().text());
    const all = await finished(id, 3);
    const summary = up.received.slice(summaries).find(c => c.body?.model === "brain-side")?.body;
    assert.ok(summary);
    const asked = toBrain[before];
    assert.ok(asked);
    const last = asked.messages.at(-1);
    const rows = /** @type {any} */ (shim.app.memory.archive).compactionsWithText(id);
    const times = (/** @type {any} */ v, /** @type {string} */ s) => JSON.stringify(v).split(s).length - 1;
    assert.deepEqual({
      summaryEnd: rows[0]?.to_turn, questionInSummary: times(summary, question), pictureInSummary: times(summary, picture.source.data),
      handed: all[1].meta?.moved?.carry, receiver: all[2].meta?.by, summarized: sentText(asked).includes("SIDE-SUMMARY"),
      currentUser: last.role, currentQuestion: times(last.content, question), currentPicture: times(last.content, picture.source.data),
      totalQuestion: times(asked.messages, question), totalPicture: times(asked.messages, picture.source.data),
    }, {
      summaryEnd: 1, questionInSummary: 0, pictureInSummary: 0,
      handed: "side", receiver: "switch", summarized: true,
      currentUser: "user", currentQuestion: 1, currentPicture: 1, totalQuestion: 1, totalPicture: 1,
    });
    assert.equal(all[2].meta?.switchFrom, all[1].n);
    assert.equal(continuing, 2);
    assert.deepEqual([archivedWhileRunning, times(afterRestart, question), times(afterRestart, picture.source.data)], [2, 1, 1]);
    const transcript = await (await shim.api(at + "/transcript")).json();
    assert.equal(transcript.turns.at(-1)?.switchFrom, 2);
    assert.equal(transcript.boundaries.find((/** @type {any} */ b) => b.type === "compaction")?.detail?.trigger, "switch");
    assert.ok(sentText(asked).includes("step 1 done"));
    const next = await shim.api(at + "/turns", { method: "POST", body: { content: "and next?", stream: false } });
    assert.equal(next.status, 200, await next.clone().text());
    const after = toBrain.at(-1).messages;
    assert.deepEqual([times(after, question), times(after, picture.source.data)], [1, 1]);
    assert.equal(times(after.at(-1), question), 0);
  });

  // (fails before: yes — the side summary was weighed with the unanswered question's turn in it, though that turn goes on
  // whole: chosen where only a short turn came before it, it was attempted for a summary of that short turn alone)
  test("a side summary chosen where only a short turn comes before the unanswered question is not made: the question goes on whole", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    const side = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { model: "brain-side" } } } } });
    assert.equal(side.status, 200, await side.clone().text());
    writeFileSync(gate, "");
    assert.equal((await shim.api(`${at}/turns`, { method: "POST", body: { content: "hi", stream: false } })).status, 200);
    rmSync(gate, { force: true });
    brain = (b) => anthropicReply("done on brain-model", { model: b.model });
    const before = toBrain.length;
    const sideBefore = up.received.filter((c) => c.body?.model === "brain-side").length;
    // The question's turn reads 60,000 characters before it moves: a summary of the chat with it would shrink it.
    const question = "~steps ~stepreads 60000 QUESTION-MARKER: read it all";
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: question, stream: false } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      await step(at, "side");
    } finally {
      writeFileSync(gate, "");
    }
    assert.equal((await going).status, 200);
    const all = await finished(id, 3);
    assert.equal(up.received.filter((c) => c.body?.model === "brain-side").length, sideBefore, "no side summary was asked for");
    assert.deepEqual(all[2].meta?.carriedBy?.struck?.map((/** @type {any} */ s) => [s.way, s.why]), [["side", "no summary by the side model can be made now"]]);
    const asked = toBrain[before];
    assert.equal(sentText(asked).split("QUESTION-MARKER").length - 1, 1, "the question reaches the loop once, whole");
  });

  // (fails before: yes — the turn the move started, at its line in the middle, composed the earlier turns again with the
  // moved turn's message in its place: the fold kept it, and the model read the question twice)
  test("a moved question whose turn folds the earlier turns at its line mid-turn reaches the model once", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("agent/brain-model");
    const percent = 40;
    const set = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { method: "fold", mode: "auto", thresholdPercent: percent } } } } });
    assert.equal(set.status, 200, await set.clone().text());
    const names = midFiles(40);
    let n = 0;
    brain = (b) => {
      const usage = { input_tokens: estimateBodyTokens(b, "request"), output_tokens: 5 };
      return ++n <= 4 ? anthropicReply("", { model: b.model, usage, stop: "tool_use", blocks: [toolUse(`e${n}`, "read", { path: names[n - 1] })] })
        : anthropicReply("done on brain-model", { model: b.model, usage });
    };
    assert.equal((await shim.api(`${at}/turns`, { method: "POST", body: { content: "read four files", stream: false } })).status, 200);
    await setModel(at, "ag/fake-big");
    // The moved turn's first round reads past its line, so the earlier turns give way before its next request.
    const line = Math.floor(200000 * percent / 100);
    let k = 0;
    brain = (b) => {
      const tokens = estimateBodyTokens(b, "request");
      const usage = { input_tokens: tokens, output_tokens: 5 };
      if (++k > 1) return anthropicReply("done on brain-model", { model: b.model, usage });
      assert.ok(tokens < line, `the moved turn starts under its line: ${tokens} of ${line}`);
      const reads = Math.ceil((line - tokens) / 2500) + 1;
      assert.ok(reads <= names.length - 4, `enough files to pass the line: ${reads}`);
      return anthropicReply("", { model: b.model, usage, stop: "tool_use", blocks: names.slice(4, 4 + reads).map((p, i) => toolUse(`m${i}`, "read", { path: p })) });
    };
    const before = toBrain.length;
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps QUESTION-MARKER: go on from here", stream: false, carry: "plain" } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      await step(at, "send");
    } finally {
      writeFileSync(gate, "");
    }
    assert.equal((await going).status, 200);
    await finished(id, 3);
    const rows = /** @type {any} */ (shim.app.memory.archive).compactionsWithText(id);
    assert.deepEqual(rows.map((/** @type {any} */ c) => [c.method, c.from_turn, c.to_turn]), [["fold", 1, 2]], "the earlier turns folded");
    const asked = toBrain.slice(before);
    assert.equal(asked.length, 2);
    assert.ok(sentText(asked[0]).includes(`RESULT-${names[0]} line 299`) && !sentText(asked[1]).includes(`RESULT-${names[0]} line 299`), "folded between the moved turn's two requests");
    assert.deepEqual(asked.map((b) => sentText(b).split("QUESTION-MARKER").length - 1), [1, 1], "the question once, before the fold and after it");
  });

  // (fails before: yes — the owner's of 12-07: a side model picked on the card for this once was no answer the switch
  // took, and the summary was the chat's side model's or none)
  test("into Filament's loop with a side model picked on the card: that model writes the summary, this once, and the chat's settings stay", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    writeFileSync(gate, "");
    const first = await shim.api(`${at}/turns`, { method: "POST", body: { content: `one ${"words ".repeat(3000)}`, stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    rmSync(gate, { force: true });
    brain = (b) => anthropicReply("done on brain-model", { model: b.model });
    const sideBefore = up.received.filter((c) => c.body?.model === "brain-side").length;
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      const bad = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", carry: "send", sideModel: "brain-side" } });
      assert.deepEqual([bad.status, (await bad.json()).error], [400, "sideModel goes with carry side: it names who writes that summary"]);
      // (fails before: yes — the review of 12-07: a carry that was no word was read as one, ["fold"] as fold)
      const list = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", carry: ["fold"] } });
      assert.deepEqual([list.status, (await list.json()).error], [400, "carry names what the move carries: a word"]);
      const sw = await step(at, "side", "brain-side");
      assert.deepEqual([sw.pending.carry, sw.pending.sideModel], ["side", "brain-side"]);
    } finally {
      writeFileSync(gate, "");
    }
    const r = await going;
    assert.equal(r.status, 200, await r.clone().text());
    const all = await finished(id, 3);
    assert.deepEqual([all[2].meta?.by, all[2].meta?.facts?.upstream], ["switch", "agent-loop"]);
    assert.equal(up.received.filter((c) => c.body?.model === "brain-side").length, sideBefore + 1, "the model picked wrote it");
    const rows = /** @type {any} */ (shim.app.memory.archive).compactionsWithText(id);
    assert.deepEqual(rows.map((/** @type {any} */ c) => [c.method, c.detail?.model]), [["summary", "brain-side"]]);
    const settings = await (await shim.api(`${at}/settings`)).json();
    assert.equal(settings.effective?.context?.compaction?.model ?? null, null, "for this once: nothing is saved to the chat");
  });

  // (fails before: yes — the review of 12-07: a pick of the model switched to was taken, then left out unsaid at the
  // move, as the chat's own side model is where it would be the handoff's writer)
  test("into Filament's loop with the model switched to picked as the side summary's writer: it writes it, as picked", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    writeFileSync(gate, "");
    const first = await shim.api(`${at}/turns`, { method: "POST", body: { content: `one ${"words ".repeat(3000)}`, stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    rmSync(gate, { force: true });
    brain = (b) => anthropicReply("done on brain-model", { model: b.model });
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      const none = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", carry: "side", sideModel: "no-such-model" } });
      assert.deepEqual([none.status, (await none.json()).error], [400, 'sideModel: no route reaches "no-such-model"']);
      const sw = await step(at, "side", "brain-model");
      assert.deepEqual([sw.pending.carry, sw.pending.sideModel], ["side", "brain-model"]);
    } finally {
      writeFileSync(gate, "");
    }
    const r = await going;
    assert.equal(r.status, 200, await r.clone().text());
    await finished(id, 3);
    const rows = /** @type {any} */ (shim.app.memory.archive).compactionsWithText(id);
    assert.deepEqual(rows.map((/** @type {any} */ c) => [c.method, c.detail?.model]), [["summary", "brain-model"]], "the summary the person picked, written");
  });

  // (fails before: yes — the owner's of 12-07: a move into the loop offered no instant fold)
  test("into Filament's loop with the instant fold: the copy is folded first with no model call, and the turn that goes on reads it so", async () => {
    const { at, id } = await newChat("agent/brain-model");
    let n = 0;
    brain = async (b) => {
      n++;
      if (n <= 2) return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [toolUse(`f${n}`, "read", { path: `big${n}.txt` })] });
      return anthropicReply("done on brain-model", { model: b.model });
    };
    const read = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read the big files", stream: false } });
    assert.equal(read.status, 200, await read.clone().text());
    rmSync(gate, { force: true });
    await setModel(at, "ag/fake-big");
    const asked = up.received.length;
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false, carry: "plain" } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      // (fails before: yes — the review of 12-07: offered with the instant fold switched off, which the compaction card keeps off)
      /** The move's weights once the turn has handed over what it holds, the question asked of them. */
      const weighed = async () => {
        /** @type {any} */
        let w = null;
        await until(async () => (w = (await (await shim.api(`${at}/switch/weights`)).json()).weights)?.running === true && !!w.question, "the turn's weights");
        return w;
      };
      const off = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { instantTokens: 0 } } } } });
      assert.equal(off.status, 200, await off.clone().text());
      assert.equal((await weighed()).question.fold ?? null, null, "the instant fold switched off is not offered");
      const on = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { instantTokens: 20000 } } } } });
      assert.equal(on.status, 200, await on.clone().text());
      const fold = (await weighed()).question.fold;
      assert.ok(Number(fold?.after) > 0, `the fold is offered, with what it leaves: ${JSON.stringify(fold)}`);
      await step(at, "fold");
    } finally {
      writeFileSync(gate, "");
    }
    const r = await going;
    assert.equal(r.status, 200, await r.clone().text());
    const all = await finished(id, 3);
    assert.deepEqual(all[1].meta?.moved, { to: "agent/brain-model", carry: "fold" });
    assert.deepEqual([all[2].meta?.by, all[2].meta?.facts?.upstream], ["switch", "agent-loop"]);
    const rows = /** @type {any} */ (shim.app.memory.archive).compactionsWithText(id);
    assert.deepEqual(rows.map((/** @type {any} */ c) => [c.method, c.detail?.how, c.detail?.trigger]), [["fold", "local", "switch"]]);
    assert.equal(up.received.slice(asked).filter((c) => !(c.body?.tools || []).length && c.body?.model !== "brain-model").length, 0, "no model wrote anything for it");
    const last = toBrain.at(-1);
    assert.ok(!sentText(last).includes("BIG-1 z z z"), "the read's result is folded to its line");
    assert.equal(sentText(last).split("~steps").length - 1, 1);
  });

  /**
   * A chat on ag whose first turn holds a long message, its compaction model brain-side, then a `~steps` turn moved to
   * the loop with the side model's summary, held while brain-side writes it: `during` runs then. → the chat's id and path.
   * @param {(at: string, id: string) => Promise<void>} during
   */
  const movedWhileWritten = async (during, picture = false) => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    const side = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { model: "brain-side" } } } } });
    assert.equal(side.status, 200, await side.clone().text());
    assert.equal((await shim.api(`${at}/turns`, { method: "POST", body: { content: `one ${"words ".repeat(3000)}`, stream: false } })).status, 200);
    brain = (b) => anthropicReply("done on brain-model", { model: b.model });
    /** @type {() => void} */
    let release = () => {};
    sideHold = new Promise((r) => (release = () => r(undefined)));
    const writing = new Promise((r) => (sideAsked = () => r(undefined)));
    try {
      const content = picture ? [{ type: "text", text: "~steps" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" } }] : "~steps";
      const going = shim.api(`${at}/turns`, { method: "POST", body: { content, stream: false } });
      try {
        await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
        await setModel(at, "agent/brain-model");
        await step(at, "side");
        const runId = turns(id).at(-1)?.requestIds[0];
        const post = await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "note", text: "handoff-marker", from: "harness" } });
        assert.equal(post.status, 200, await post.clone().text());
      } finally {
        writeFileSync(gate, "");
      }
      assert.equal((await going).status, 200);
      await writing;
      const tr = await (await shim.api(at + "/transcript?work=false")).json();
      assert.equal(tr.turns[1].steerMove.status, "pending");
      await during(at, id);
      return { at, id, version: tr.version };
    } finally {
      release();
      sideHold = Promise.resolve();
      sideAsked = null;
    }
  };

  test("a text question cannot move to a different provider while the summary is written", async () => {
    const before = toBrain.length;
    const { id } = await movedWhileWritten((at) => setModel(at, "agent/other-account"));
    await until(() => turns(id)[1].meta?.steerMove?.status !== "pending", "handoff settled");
    assert.equal(turns(id)[1].meta?.steerMove?.status, "returned");
    assert.equal(turns(id).length, 2);
    assert.equal(toBrain.length, before);
  });

  test("a different model during the summary does not inherit a reservation for a picture", async () => {
    const before = toBrain.length;
    const { id } = await movedWhileWritten((at) => setModel(at, "agent/brain-new"), true);
    await until(() => turns(id)[1].meta?.steerMove?.status !== "pending", "handoff settled");
    assert.equal(turns(id)[1].meta?.steerMove?.status, "returned");
    assert.equal(turns(id).length, 2);
    assert.equal(toBrain.length, before);
  });

  for (const change of ["effort", "model"]) {
    test("changing the destination " + change + " during the summary still hands over the question and steers", async () => {
      const before = toBrain.length;
      const { id } = await movedWhileWritten(async (at) => {
        if (change === "model") return setModel(at, "agent/brain-new");
        const r = await shim.api(at + "/settings", { method: "PATCH", body: { patch: { model: { effort: "low" } } } });
        assert.equal(r.status, 200, await r.clone().text());
      });
      await until(() => turns(id)[1].meta?.steerMove?.status !== "pending", "handoff settled");
      assert.equal(turns(id)[1].meta?.steerMove?.status, "received");
      const on = (await finished(id, 3))[2];
      assert.equal(on.meta?.switchFrom, 2);
      assert.equal(toBrain[before].model, change === "model" ? "brain-new" : "brain-model");
      assert.deepEqual(words(toBrain[before].messages.at(-1)).match(/~steps|handoff-marker/g), ["~steps", "handoff-marker"]);
    });
  }

  // (fails before: yes — no turn moved then; with `moveStands` undone, the turn went on on brain-model, told the chat
  // came to it from ag, though the chat's settings named ag2)
  test("switched to another engine again while the handoff is written: no turn goes on, and the chat's next message runs where it names", async () => {
    const { id, at, version } = await movedWhileWritten(async (at) => setModel(at, "ag2/fake-big"));
    await finished(id, 2);
    await new Promise((res) => setTimeout(res, 600));
    assert.equal(turns(id).length, 2, "no turn went on on brain-model, told the chat came to it");
    const receipt = turns(id)[1].meta?.steerMove;
    assert.equal(receipt?.status, "returned");
    assert.deepEqual(/** @type {any} */ (shim.app.memory.archive).getCompactions(id), [], "the superseded handoff left the copy untouched");
    const source = turns(id)[1];
    const delta = await (await shim.api(at + "/transcript?work=false&written=" + encodeURIComponent(version))).json();
    assert.equal(delta.written, version);
    assert.deepEqual(delta.turns.find((/** @type {any} */ t) => t.turnId === source.turnId)?.steerMove, receipt, "a tab holding the pending message learns the outcome on its next incremental read");
    // A restart can leave a pending stamp without a sender. It is no longer safe to assume failure or resend.
    shim.app.memory.archive?.mergeTurnMeta(source.turnId, { steerMove: { ...receipt, status: "pending" } });
    const tr = await (await shim.api(`/api/sessions/${id}/transcript?work=false`)).json();
    assert.deepEqual(tr.turns[1].steerMove, { ids: receipt.ids, status: "uncertain" });
  });

  // (fails before: yes — no turn moved then; with the stopped handoff's check undone, the turn went on all the same)
  test("the person stops the handoff: nothing is written, and no turn goes on", async () => {
    const { id } = await movedWhileWritten(async (at) => {
      const stop = await shim.api(`${at}/compact/stop`, { method: "POST", body: {} });
      assert.equal(stop.status, 200, await stop.clone().text());
    });
    await finished(id, 2);
    await new Promise((res) => setTimeout(res, 600));
    assert.equal(turns(id).length, 2, "no turn went on");
    assert.equal(turns(id)[1].meta?.steerMove?.status, "returned");
    assert.deepEqual(/** @type {any} */ (shim.app.memory.archive).getCompactions(id), [], "nothing was written");
  });

  // (fails before: yes — the lead's X12 B P4: a summary chosen for the move that failed once paid for left no turn on the
  // side switched to)
  test("a summary chosen for the move that fails: no second summary is made, and the turn goes on, said in its notes", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    // A line under the chat's copy, which then does not go whole first (the owner's order of 12-19).
    const side = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { model: "brain-side", instantTokens: 2000 } } } } });
    assert.equal(side.status, 200, await side.clone().text());
    writeFileSync(gate, "");
    const first = await shim.api(`${at}/turns`, { method: "POST", body: { content: `one ${"words ".repeat(3000)}`, stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    rmSync(gate, { force: true });
    brain = (b) => anthropicReply("done on brain-model", { model: b.model });
    const sideBefore = up.received.filter((c) => c.body?.model === "brain-side").length;
    sideFails = true;
    /** @type {any[]} */
    let all = [];
    try {
      const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
      try {
        await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
        await setModel(at, "agent/brain-model");
        await step(at, "side");
      } finally {
        writeFileSync(gate, "");
      }
      assert.equal((await going).status, 200);
      all = await finished(id, 3);
    } finally {
      sideFails = false;
    }
    assert.deepEqual([all[2].meta?.by, all[2].meta?.facts?.upstream], ["switch", "agent-loop"], "the turn went on");
    assert.equal(up.received.filter((c) => c.body?.model === "brain-side").length, sideBefore + 1, "one summary asked for, none after it");
    const rows = /** @type {any} */ (shim.app.memory.archive).getCompactions(id);
    assert.deepEqual(rows.map((/** @type {any} */ c) => [c.method, c.detail?.how]), [["fold", "local"]], "the fold that fits next, with no model call");
    const notes = (await shim.record(String(all[2].requestIds?.at(-1) || "")))?.changes || [];
    assert.ok(notes.some((/** @type {string} */ n) => n.includes("a summary by the side model, chosen on the switch's card, could not be made")), JSON.stringify(notes));
    assert.ok(notes.some((/** @type {string} */ n) => n.includes("went from Filament's instant fold, as the switch's card recommends")), JSON.stringify(notes));
    // (fails before: yes — the record kept no word of what carried the move, nor of the summary struck before it)
    const carriedBy = all[2].meta?.carriedBy;
    assert.equal(carriedBy?.way, "fold", JSON.stringify(carriedBy));
    // The card offered ag's own summary too, which leaves the unanswered message out (the P0 review of 12-18, R-2): only
    // the one chosen is made.
    assert.deepEqual(carriedBy.struck.map((/** @type {any} */ s) => [s.way, s.by, s.why]), [
      ["side", "a summary by the side model", carriedBy.struck[0].why],
      ["handoff", "a summary by ag", "only the summary chosen on the switch's card is made"],
    ]);
    assert.ok(carriedBy.struck[0].why, "why it was struck");
  });

  // (fails before: yes — the agent's turn said nothing of a change it does not take inside a turn: the step was taken,
  // the switch stood as followed at its next step until the turn ended, and the page's card said it was switching)
  test("a coding agent asked for another model of its own inside its turn says from the change that its next turn takes it, and the step is refused", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    const why = "ag takes a change of its model or effort at its next turn, not inside the one running: Filament has not seen it keep a turn's work when paused at a step";
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello"), "the feed to open");
      const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
      try {
        await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
        await setModel(at, "ag/fake-small");
        const now = (await (await shim.api(`${at}/switch`)).json()).switch;
        assert.deepEqual([now?.pending?.kind, now?.pending?.stays], ["model", why]);
        const r = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: now.pending.id } });
        assert.equal(r.status, 409, await r.clone().text());
        assert.equal((await r.json()).error, `${why}: the change waits for the next turn`);
      } finally {
        writeFileSync(gate, "");
      }
      assert.equal((await going).status, 200);
      const told = feed.events.map((e) => e.data).find((d) => d?.type === "switch" && d.chainId === id && d.pending);
      assert.equal(told?.pending?.stays, why, "said on the feed as the change was weighed");
      assert.equal(feed.events.some((e) => e.data?.type === "switch" && e.data.pending?.cannot), false, "never handed it at a step");
      assert.equal(turns(id).length, 1, "nothing moved: the next turn takes it");
    } finally {
      await feed.stop();
    }
  });

  // (fails before: yes — the turn's end said nothing where no change waited and it owed no move: a page that heard the
  // move at its step held what the person sent for that move for good)
  test("a move said at its step whose turn the person then stops, the change taken back, is said ended", async () => {
    rmSync(gate, { force: true });
    rmSync(cancelGate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello"), "the feed to open");
      const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
      try {
        await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
        await setModel(at, "agent/brain-model");
        await step(at, "send");
        writeFileSync(gate, "");
        // Its step came: the agent's turn is cancelled for the move, and its cancel waits.
        await until(() => feed.events.some((e) => e.data?.type === "switch" && e.data.chainId === id && e.data.moving), "the move said at its step");
        await setModel(at, "ag/fake-big");
        const stop = await shim.api(`${at}/stop`, { method: "POST", body: {} });
        assert.equal(stop.status, 200, await stop.clone().text());
      } finally {
        writeFileSync(gate, "");
        writeFileSync(cancelGate, "");
      }
      assert.equal((await going).status, 200);
      const said = () => feed.events.map((e) => e.data).filter((d) => d?.type === "switch" && d.chainId === id);
      const endAfterMove = () => {
        const all = said();
        const moved = all.findIndex((d) => d.moving);
        return all.find((d, i) => moved >= 0 && i > moved && d.ended) || null;
      };
      const ended = await until(endAfterMove, "its end said", { timeoutMs: 5_000 }).catch(() => null);
      assert.ok(ended, `its end said: ${JSON.stringify(said().slice(-3)).slice(0, 600)}`);
      assert.equal(ended.moves, undefined, "and that it owes no move");
      await new Promise((res) => setTimeout(res, 400));
      assert.equal(turns(id).length, 1, "no turn went on by itself");
    } finally {
      writeFileSync(cancelGate, "");
      await feed.stop();
    }
  });

  // (fails before: yes — a move into a coding agent took a form alone: the side model's summary, which the switch's card
  // between turns offers there, was refused)
  test("into a coding agent with the side model's summary: it is written first, and the agent's fresh session starts from it", async () => {
    const { at, id } = await newChat("agent/brain-model");
    const side = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { model: "brain-side" } } } } });
    assert.equal(side.status, 200, await side.clone().text());
    brain = (b) => anthropicReply("noted", { model: b.model });
    assert.equal((await shim.api(`${at}/turns`, { method: "POST", body: { content: `one ${"words ".repeat(3000)}`, stream: false } })).status, 200);
    let n = 0;
    brain = async (b) => {
      n++;
      if (n === 2) {
        await setModel(at, "ag/fake-big");
        await step(at, "side");
      }
      if (n <= 2) return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [toolUse(`s${n}`, "read", { path: `big${n}.txt` })] });
      return anthropicReply("done on brain-model", { model: b.model });
    };
    const sideBefore = up.received.filter((c) => c.body?.model === "brain-side").length;
    const sentBefore = lines(join(root, "ag.jsonl")).length;
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read the big files one by one", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const all = await finished(id, 3);
    assert.deepEqual(all[1].meta?.moved, { to: "ag/fake-big", carry: "side" });
    assert.deepEqual([all[2].meta?.by, all[2].meta?.facts?.upstream], ["switch", "ag"]);
    assert.equal(up.received.filter((c) => c.body?.model === "brain-side").length, sideBefore + 1, "the side model wrote it");
    const rows = /** @type {any} */ (shim.app.memory.archive).compactionsWithText(id);
    assert.deepEqual(rows.map((/** @type {any} */ c) => [c.method, c.detail?.model, c.to_turn, c.kind, c.detail?.trigger]), [["summary", "brain-side", 1, "plain", "switch"]], "only the earlier turn goes to the writer");
    const fresh = lines(join(root, "ag.jsonl")).slice(sentBefore).map((p) => String(p.prompt)).find((p) => p.includes(movedOnLine("brain-model", "ag")));
    assert.ok(fresh?.includes("SIDE-SUMMARY"), `the agent's fresh session starts from the summary: ${String(fresh).slice(0, 300)}`);
    assert.ok(!fresh?.includes("words ".repeat(50)), "the long message is under it");
    assert.equal(fresh?.split("read the big files one by one").length, 2);
  });

  // (fails before: yes — the person's message sent as the moved turn ended was the next turn, on a chat whose move nothing
  // started)
  test("a message the person sends as the moved turn ends goes after the turn that goes on", async () => {
    const { at, id } = await newChat("agent/brain-model");
    let n = 0;
    brain = async (b) => {
      n++;
      if (n === 1) {
        await setModel(at, "ag/fake-big");
        await step(at, "words");
        return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [toolUse("q1", "read", { path: "big3.txt" })] });
      }
      return anthropicReply("done on brain-model", { model: b.model });
    };
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read big3", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    // The page's queue sends at once; while the turn that goes on holds the chat it meets the 409 any second send meets,
    // and goes once that turn ended. Never the switch's card: the move it would ask about is under way.
    /** @type {any[]} */
    const met = [];
    const sendAfter = async () => {
      for (;;) {
        const s = await shim.api(`${at}/turns`, { method: "POST", body: { content: "and then this", stream: false } });
        if (s.status !== 409) return s;
        met.push(await s.json());
        await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch === null && !turns(id).some((t) => !t.finished), "the chat free again", { timeoutMs: 20_000 });
      }
    };
    const s = await sendAfter();
    assert.equal(s.status, 200, await s.clone().text());
    assert.deepEqual(met.filter((b) => b.switchQuestion), [], "it waited for the turn that goes on, and met that turn");
    const all = await finished(id, 3);
    assert.deepEqual(all.map((t) => t.meta?.by || "person"), ["person", "switch", "person"]);
    assert.equal(words(all[2].user), "and then this");
    assert.deepEqual(all[0].meta?.moved, { to: "ag/fake-big", carry: "words" });
  });

  // (fails before: yes, at its last line alone — `switch` was no kind of turn, refused 400; the Stop won before as well, as
  // nothing moved a turn then: it pins that the person's Stop wins over a move they said step to)
  test("the person's Stop before the step comes: the turn ends stopped, and nothing goes on by itself", async () => {
    rmSync(gate, { force: true });
    const { at, id } = await newChat("ag/fake-big");
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
    try {
      await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on?.upstream === "ag", "the agent's turn running");
      await setModel(at, "agent/brain-model");
      await step(at, "send");
      const stop = await shim.api(`${at}/stop`, { method: "POST", body: {} });
      assert.equal(stop.status, 200, await stop.clone().text());
    } finally {
      writeFileSync(gate, "");
    }
    const r = await going;
    assert.equal(r.status, 200, await r.clone().text());
    await new Promise((res) => setTimeout(res, 600));
    const all = turns(id);
    assert.equal(all.length, 1, "no turn went on by itself");
    assert.equal(all[0].meta?.moved, undefined);
    const refused = await shim.api(`${at}/turns`, { method: "POST", body: { by: "switch", content: "", stream: false } });
    assert.equal(refused.status, 409, await refused.clone().text());
  });

  // A receiving agent's second prompt was required to carry the first one's picture all over again.
  test("a transferred picture belongs to the first prompt alone, even with a late objection", async () => {
    rmSync(gate, { force: true });
    const log = join(root, "ag.jsonl");
    const since = lines(log).length;
    const { at, id } = await newChat("agent/brain-model");
    brain = async (b) => {
      await setModel(at, "ag/fake-big");
      await step(at, "plain");
      const runId = turns(id)[0].requestIds[0];
      const images = [{ name: "one.png", mediaType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" }];
      const r = await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "note", text: "~steps with image", images, from: "harness" } });
      assert.equal(r.status, 200, await r.clone().text());
      return anthropicReply("finished", { model: b.model });
    };
    try {
      const res = await shim.api(at + "/turns", { method: "POST", body: { content: "just answer", stream: false } });
      assert.equal(res.status, 200, await res.clone().text());
      await until(() => lines(log).length > since, "the receiving prompt");
      const runId = turns(id)[1].requestIds[0];
      const r = await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "veto", text: "keep the name", from: "harness" } });
      assert.equal(r.status, 200, await r.clone().text());
    } finally {
      writeFileSync(gate, "");
    }
    await until(() => turns(id)[0].meta?.steerMove?.status !== "pending", "the agent's answer");
    const prompts = lines(log).slice(since);
    assert.deepEqual(prompts.map((p) => p.images), [1, 0]);
    assert.match(prompts[1].text, /keep the name/);
    assert.equal(turns(id)[0].meta?.steerMove.status, "received");
  });

  // (fails before: yes — the route retried the person's held message on the backup account)
  for (const target of ["reject/fake-big", "agent/brain-refused"]) {
    test("a failed switch cannot send held words to the route's backup account for " + target, async () => {
      const log = join(root, "ag2.jsonl");
      const before = toBrain.length;
      const since = lines(log).length;
      const { at, id } = await newChat("agent/brain-model");
      brain = async (b) => {
        await setModel(at, target);
        await step(at, target.startsWith("agent/") ? null : "plain");
        const runId = turns(id)[0].requestIds[0];
        const r = await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "note", text: "held-for-refuser", from: "harness" } });
        assert.equal(r.status, 200, await r.clone().text());
        return anthropicReply("finished", { model: b.model });
      };
      const res = await shim.api(at + "/turns", { method: "POST", body: { content: "just answer", stream: false } });
      assert.equal(res.status, 200, await res.clone().text());
      await until(() => ["received", "uncertain", "returned"].includes(turns(id)[0].meta?.steerMove?.status), "a settled handoff");
      assert.equal(lines(log).slice(since).some((p) => p.text.includes("held-for-refuser")), false);
      const sent = toBrain.slice(before);
      if (target.startsWith("agent/")) assert.ok(sent.some((b) => b.model === "brain-refused" && sentText(b).includes("held-for-refuser")));
      assert.equal(sent.some((b) => b.model === "brain-backup" && sentText(b).includes("held-for-refuser")), false);
      assert.notEqual(turns(id)[0].meta?.steerMove.status, "received");
    });
  }

  test("an ordinary request can still use the route’s backup", async () => {
    const { at } = await newChat("agent/brain-refused");
    const before = toBrain.length;
    const res = await shim.api(at + "/turns", { method: "POST", body: { content: "ordinary words", stream: false } });
    assert.equal(res.status, 200, await res.clone().text());
    assert.ok(toBrain.slice(before).some((b) => b.model === "brain-backup" && sentText(b).includes("ordinary words")));
  });

  // (fails before: yes — the final reply left the notes to the page, with no record of who got them)
  test("a steer before the switch after a final answer moves just the new question", async () => {
    const { at, id } = await newChat("agent/brain-model");
    const mark = lines(join(root, "ag.jsonl")).length;
    const question = "question to answer only once";
    let calls = 0;
    brain = async (b) => {
      if (calls++) return anthropicReply("done", { model: b.model });
      const runId = turns(id)[0].requestIds[0];
      const r = await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "note", text: "late-marker", from: "harness" } });
      assert.equal(r.status, 200, await r.clone().text());
      await setModel(at, "ag/fake-big");
      await step(at, "plain");
      return anthropicReply("final source answer", { model: b.model });
    };
    const res = await shim.api(at + "/turns", { method: "POST", body: { content: question, stream: false } });
    assert.equal(res.status, 200, await res.clone().text());
    const [, on] = await finished(id, 2);
    const sent = lines(join(root, "ag.jsonl")).slice(mark).map(p => String(p.prompt)).join("");
    assert.deepEqual(words(on.user).match(/question to answer only once|late-marker/g), ["late-marker"]);
    assert.deepEqual(sent.match(/question to answer only once|final source answer|late-marker/g), [question, "final source answer", "late-marker"]);
  });

  for (const target of ["ag/fake-big", "agent/brain-new"]) {
    test("a final reply before the step carries held words once to " + target, async () => {
      const { at, id } = await newChat("agent/brain-model");
      let first = "";
      brain = async (b) => {
        if (b.model === "brain-new") return anthropicReply("on brain-new", { model: b.model });
        await setModel(at, target);
        await step(at, target.startsWith("ag/") ? "plain" : null);
        const runId = turns(id)[0].requestIds[0];
        const r = await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "note", text: "final-marker", from: "harness" } });
        first = (await r.json()).message.id;
        return anthropicReply("done on brain-model", { model: b.model });
      };
      const res = await shim.api(at + "/turns", { method: "POST", body: { content: "just answer", stream: false } });
      assert.equal(res.status, 200, await res.clone().text());
      assert.ok(first);
      await until(() => turns(id)[0].meta?.steerMove?.status === "received", "recorded receipt on the first turn");
      const [source, on] = turns(id);
      assert.deepEqual(source.meta?.steerMove?.ids, [first]);
      assert.deepEqual(on.meta?.receivedSteers, [first]);
      assert.deepEqual(words(on.user).match(/final-marker/g), ["final-marker"]);
      assert.equal(on.meta?.facts?.upstream, target.startsWith("ag/") ? "ag" : "agent-loop");
      const transcript = await (await shim.api(at + "/transcript?work=false")).json();
      assert.deepEqual(transcript.turns[0].steerMove, { ids: [first], status: "received" });
      assert.deepEqual(transcript.turns[1].receivedSteers, [first]);
    });
  }

  // (fails before: no — it pins that a turn that ends by itself first carries no move: its next message asks the card)
  test("a turn that ends by itself before its next step moves nothing: the next message asks as any switch between turns does", async () => {
    const { at, id } = await newChat("agent/brain-model");
    brain = async (b) => {
      await setModel(at, "ag/fake-big");
      await step(at, "plain");
      return anthropicReply("done on brain-model", { model: b.model });
    };
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "just answer", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.ok(!(await r.text()).includes(movedLine("ag")));
    await new Promise((res) => setTimeout(res, 600));
    assert.equal(turns(id).length, 1, "nothing went on by itself");
    assert.equal(turns(id)[0].meta?.moved, undefined);
    const next = await shim.api(`${at}/turns`, { method: "POST", body: { content: "now on ag", stream: false } });
    assert.equal(next.status, 409, "the switch's card asks");
    assert.ok((await next.json()).switchQuestion);
  });

  // (fails before: yes — the owner's of 12-07: a move nobody answered waited for the turn's end, and the next message
  // asked the switch's card)
  test("Ask before a handoff off: a move nobody answers is taken at the next step, the turn that goes on carrying what the card recommends, said in its notes", async () => {
    const off = await shim.api("/api/config/fields", { method: "PATCH", body: { set: { "experimental.askHandoff": false } } });
    assert.equal(off.status, 200, await off.clone().text());
    try {
      const { at, id } = await newChat("agent/brain-model");
      let n = 0;
      brain = async (b) => {
        n++;
        if (n === 2) await setModel(at, "ag/fake-big");
        if (n <= 2) return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [toolUse(`r${n}`, "read", { path: `big${n}.txt` })] });
        return anthropicReply("done on brain-model", { model: b.model });
      };
      const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read the big files one by one", stream: false } });
      assert.equal(r.status, 200, await r.clone().text());
      assert.ok((await r.text()).includes(movedLine("ag")), "the turn moved at its next step, unasked");
      const [moved, on] = await finished(id, 2);
      assert.deepEqual(moved.meta?.moved, { to: "ag/fake-big" }, "nobody named a form");
      assert.deepEqual([on.meta?.by, on.meta?.facts?.upstream], ["switch", "ag"]);
      // Into another coding agent, a chat within the instant line goes whole (the owner's order of 12-19).
      assert.equal(on.meta?.composed?.form, "plain");
      const notes = (await shim.record(String(on.requestIds?.at(-1) || "")))?.changes || [];
      assert.ok(notes.includes("compose: asked: ag's fresh session carries the chat as Whole, as the switch's card recommends"), JSON.stringify(notes));
    } finally {
      await shim.api("/api/config/fields", { method: "PATCH", body: { set: { "experimental.askHandoff": true } } });
    }
  });

  // (fails before: yes — `switch` was no kind of turn, refused 400)
  test("the turn that goes on is Filament's to start, and only where a move is owed", async () => {
    const { at } = await newChat("agent/brain-model");
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { by: "switch", content: "", stream: false } });
    assert.equal(r.status, 409, await r.clone().text());
    assert.equal((await r.json()).switch, "told");
  });
});

// (fails before: yes — the line was not there)
test("movedOnLine: the message of the turn that goes on names where the chat came from and where it went", () => {
  assert.equal(movedOnLine("ag", "brain-model"), "[Filament: the person moved this chat to you (brain-model) from ag while ag's turn ran. That turn ended at its last step, where the conversation above ends: go on from there with what the person asked.]");
});
