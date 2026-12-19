// @ts-check
// Another model taken by Filament's loop at the turn's next step (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn"): the loop takes it between rounds, the old model's thinking leaves before the
// new model's first call, and what the turn did once on the old model it may do once on the new. Through the app: a
// move to a model on another provider and wire, its prompt written for it with the tools byte for byte, a fold after it
// summarized by the new model; a new model whose line the conversation is past, folded first by the old model from its
// warm cache, as it was sent; a model that takes no tools, which the turn cannot follow and says so, and weighs again
// when asked again; and a larger window, which a level switched after it keeps.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runAgentTurn, switchedLine } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { switchWords } from "../src/core/switch-kind.js";
import { startApp, fakeUpstream, anthropicReply, openaiReply, TEST_ENVIRONMENT } from "./helpers/app.js";
import { readEvents, until, removeDirs } from "./helpers/wait.js";

/** What a turn runs on. @param {string} base @param {Partial<import("../src/core/switch-kind.js").RunsOn>} [o] */
const on = (base, o = {}) => ({ upstream: "m", agent: false, agentKey: null, base, effort: null, fast: false, flex: false, window: null, ...o });

// (fails before: yes — the words said only a level, speed or tier: a switch of the model, provider or window said nothing)
test("switchWords: another model, through another provider where it moved, another provider alone, and the window", () => {
  assert.equal(switchWords(["model"], on("brain-model"), on("other-model")), "the model from brain-model to other-model");
  assert.equal(switchWords(["upstream", "model"], on("brain-model"), on("gpt-model", { upstream: "o" })), "the model from brain-model to gpt-model (through o)");
  assert.equal(switchWords(["upstream"], on("brain-model"), on("brain-model", { upstream: "m2" })), "the provider from m to m2");
  assert.equal(switchWords(["window"], on("brain-model"), on("brain-model", { window: 1_000_000 })), "the context window from the model's standard to 1,000,000 tokens");
  assert.equal(switchWords(["model", "effort"], on("brain-model", { effort: "high" }), on("other-model", { effort: "low" })), "the model from brain-model to other-model and the effort from high to low");
});

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const thought = (/** @type {string} */ sig) => ({ type: "thinking", thinking: `weighing it (${sig})`, signature: sig });
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 0, output_tokens: 5 } }, id: null });
const tooLong = () => ({ ok: false, status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 99999 tokens > 5000 maximum" } }, id: null });
const sink = { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } };
const TOOLS = toolSetFor({ delegateRead: false });
/** The profile a turn on `model` sends. @param {string} model */
const profileOn = (model) => ({ model, system: `the prompt for ${model}`, tools: TOOLS, maxTokens: 4000, thinking: null });
/**
 * A switch from brain-model: to another model (`to`), to a level of it, or to another window of it.
 * @typedef {"model" | "effort" | "window"} What
 * @param {What} what @param {string} to
 * @returns {import("../src/app/agent/loop.js").SwitchTaken}
 */
const took = (what, to) =>
  what === "model"
    ? { kind: "model", changed: ["model"], from: on("brain-model"), to: on(to), model: to }
    : what === "window"
      ? { kind: "model", changed: ["window"], from: on("brain-model"), to: on("brain-model", { window: 1_000_000 }), model: to }
      : { kind: "effort", changed: ["effort"], from: on("brain-model", { effort: "high" }), to: on("brain-model", { effort: "low" }), model: to };

/**
 * A turn whose switch (`what`, to `to`) is taken as its second round begins, its calls answered by `answer` (the call's
 * number from 1): the bodies it sent, and how it ended.
 * @param {What} what @param {string} to @param {(n: number) => any} answer @param {any} [compact] @param {any} [mailbox] @param {boolean} [receiving]
 */
const turnSwitched = async (what, to, answer, compact = null, mailbox = null, receiving = false) => {
  /** @type {any[]} */
  const bodies = [];
  let now = profileOn("brain-model");
  /** @type {Array<string | null>} */
  const destinations = [];
  let starts = 0;
  const out = await runAgentTurn({
    messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
    modeNow: () => "auto",
    root: tmpdir(),
    readerModel: "",
    profile: () => now,
    ...(receiving ? { reserved: { upstream: "m", pictures: false } } : {}),
    takeSwitch: () => {
      if (++starts !== (receiving ? 1 : 2)) return null;
      now = profileOn(to);
      return { ...took(what, to), id: 7 };
    },
    call: async ({ body, reservedUpstream }) => {
      destinations.push(reservedUpstream ?? null);
      bodies.push(structuredClone(body));
      return answer(bodies.length);
    },
    costOf: () => 0,
    runHand: async (/** @type {string} */ name) => `${name} ran`,
    delegateRead: null,
    mailbox: mailbox || { read: () => [] },
    permissions: null,
    tree: null,
    onEvent: () => {},
    previewChars: 0,
    sink,
    signal: null,
    resume: null,
    ...(compact ? { compact } : {}),
  });
  return { bodies, out, destinations };
};
/** Every thinking block a body's conversation holds, by its signature. @param {any} body */
const thoughts = (body) => body.messages.flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : [])).filter((/** @type {any} */ b) => b?.type === "thinking").map((/** @type {any} */ b) => b.signature);

describe("the loop takes another model at a round's start", () => {
  // (fails before: yes — a second switch before the receiving turn's first round took the previous one's words)
  test("the receiving model gets its reserved input before a newer switch can take effect", async () => {
    const { bodies, destinations } = await turnSwitched("model", "other-model", (n) =>
      n === 1 ? reply([toolUse("r1", "read", { path: "a.txt" })]) : reply([{ type: "text", text: "done" }]), null, null, true);
    assert.deepEqual(bodies.map((b) => b.model), ["brain-model", "other-model"]);
    assert.deepEqual(destinations, ["m", null]);
  });

  // (fails before: yes — no switch notes went with the new model's first call)
  test("the new model gets the switch notes with their pictures once, and only an answered call marks them read", async () => {
    for (const ok of [true, false]) {
      const notes = [
        { id: "n1", kind: "note", text: "marker-first", images: [{ mediaType: "image/png", data: "YWJj" }] },
        { id: "n2", kind: "note", text: "marker-second" },
      ];
      /** @type {string[]} */
      const read = [];
      const mailbox = {
        read: () => [],
        claim: (/** @type {number} */ id) => id === 7 ? notes : [],
        took: (/** @type {{id:string}} */ m) => read.push(m.id),
      };
      const { bodies, out, destinations } = await turnSwitched("model", "other-model", (n) => {
        assert.deepEqual(read, []);
        if (n === 1) return reply([toolUse("r1", "read", { path: "a.txt" })]);
        return ok ? reply([{ type: "text", text: "done" }]) : { ok: false, status: 400, json: { error: { message: "bad request" } } };
      }, null, mailbox);
      assert.deepEqual(bodies.map((b) => b.model), ["brain-model", "other-model"]);
      assert.deepEqual(destinations, [null, "m"]);
      assert.doesNotMatch(JSON.stringify(bodies[0]), /marker-/);
      const last = bodies[1].messages.at(-1).content;
      assert.equal(last[0].type, "tool_result");
      assert.deepEqual(JSON.stringify(last).match(/marker-\w+/g), ["marker-first", "marker-second"]);
      assert.deepEqual(last.filter((/** @type {any} */ b) => b.type === "image").map((/** @type {any} */ b) => b.source.data), ["YWJj"]);
      assert.equal(out.status, ok ? "done" : "failed");
      assert.deepEqual(read, ok ? ["n1", "n2"] : []);
    }
  });

  // (fails before: yes — the loop's switch kept every reply's thinking, bound to the model that wrote it, which another
  // provider refuses or never reads; and it told no switch of the model)
  test("the old model's thinking leaves before the new model's first call, which goes out on its profile; its own thinking stays", async () => {
    const { bodies, out } = await turnSwitched("model", "other-model", (n) => (n <= 2 ? reply([thought(`sig-${n}`), toolUse(`r${n}`, "read", { path: "a.txt" })]) : reply([{ type: "text", text: "Done." }])));
    assert.equal(out.status, "done");
    assert.deepEqual(bodies.map((b) => [b.model, b.system]), [["brain-model", "the prompt for brain-model"], ["other-model", "the prompt for other-model"], ["other-model", "the prompt for other-model"]]);
    assert.deepEqual(thoughts(bodies[1]), [], "none of brain-model's thinking reaches other-model");
    assert.deepEqual(bodies[1].messages[1].content, [toolUse("r1", "read", { path: "a.txt" })], "the reply as it stands without it");
    assert.deepEqual(thoughts(bodies[2]), ["sig-2"], "the new model's own thinking goes back to it");
    const line = switchedLine("the model from brain-model to other-model");
    assert.equal(bodies[1].messages.at(-1).content.at(-1).text, line, "told with the newest results");
    assert.ok(out.notes.includes("agent: the model from brain-model to other-model from round 2, as the person chose while the turn ran"), out.notes.join("\n"));
    assert.ok(out.notes.includes("agent: 1 thinking block of the earlier model's left out on the switch: it cannot go to another model"), out.notes.join("\n"));
  });

  // (fails before: no — an effort switch kept the thinking before too, and no window was followed; pinned beside the
  // model's, which leaves it)
  test("a level, or the same model in another window: its thinking stays", async () => {
    for (const what of /** @type {const} */ (["effort", "window"])) {
      const { bodies, out } = await turnSwitched(what, "brain-model", (n) => (n <= 2 ? reply([thought(`sig-${n}`), toolUse(`r${n}`, "read", { path: "a.txt" })]) : reply([{ type: "text", text: "Done." }])));
      assert.deepEqual([thoughts(bodies[1]), thoughts(bodies[2])], [["sig-1"], ["sig-1", "sig-2"]], what);
      assert.ok(!out.notes.some((n) => n.includes("left out on the switch")), what);
    }
  });

  // (fails before: yes — the line weighed the old model's thinking, which the round leaves out: a conversation under
  // the new model's line was folded for thinking it never sends)
  test("the line weighs the conversation as the new model is sent it: without the old model's thinking", async () => {
    // A line at 3,000 tokens that round one's thinking alone (20,000 characters) passes.
    const compact = { usable: 3000, window: 100000, target: 1200, source: null, fixed: 0, thinking: /** @type {const} */ ("all"), summarize: async () => ({ text: "", by: "" }) };
    const big = { type: "thinking", thinking: `weighing it ${"w ".repeat(10000)}`, signature: "sig-1" };
    /** @param {number} n */
    const answer = (n) => (n === 1 ? reply([big, toolUse("r1", "read", { path: "a.txt" })]) : reply([{ type: "text", text: "Done." }]));
    const past = (/** @type {string[]} */ notes) => notes.some((n) => n.includes("still at the 3,000-token compaction line"));
    const level = await turnSwitched("effort", "brain-model", answer, compact);
    assert.ok(past(level.out.notes), `the same model is sent its thinking, which passes the line: ${level.out.notes.join("\n")}`);
    const moved = await turnSwitched("model", "other-model", answer, compact);
    assert.ok(!past(moved.out.notes), moved.out.notes.join("\n"));
    assert.equal(moved.out.status, "done");
  });

  // (fails before: yes — the recovery from a size refusal was once a turn: the old model had spent it, so the new
  // model's refusal ended the turn)
  test("a size refusal the old model spent its recovery on is recovered again on the new model, once; on a level of the same model, not", async () => {
    const compact = { usable: 0, window: 0, target: 0, source: null, fixed: 0, summarize: async () => ({ text: "", by: "" }) };
    /** Refused for size at the first try of each of the two rounds. @param {number} n */
    const answer = (n) => (n === 1 || n === 3 ? tooLong() : n === 2 ? reply([toolUse("r1", "read", { path: "a.txt" })]) : reply([{ type: "text", text: "Done." }]));
    const moved = await turnSwitched("model", "other-model", answer, compact);
    assert.equal(moved.out.status, "done");
    assert.deepEqual(moved.bodies.map((b) => b.model), ["brain-model", "brain-model", "other-model", "other-model"]);
    assert.equal(moved.out.notes.filter((n) => /^agent: round \d+ was refused for size/.test(n)).length, 2, moved.out.notes.join("\n"));
    const level = await turnSwitched("effort", "brain-model-low", answer, compact);
    assert.notEqual(level.out.status, "done", "the same model's turn spent its one recovery");
    assert.equal(level.bodies.length, 3);
  });
});

/** A system prompt's text, as a string or in parts. @param {any} s */
const textOf = (s) => (Array.isArray(s) ? s.map((/** @type {any} */ x) => x?.text ?? "").join("\n") : String(s || ""));
/** The text a body's system prompt holds, on either wire. @param {any} body */
const systemOf = (body) => (Array.isArray(body.messages) && body.messages[0]?.role === "system" ? textOf(body.messages[0].content) : textOf(body.system));
/** The newest message's text on Anthropic's wire. @param {any} m */
const lastText = (m) => (Array.isArray(m?.content) ? m.content.filter((/** @type {any} */ x) => x?.type === "text").map((/** @type {any} */ x) => x.text).join("\n") : String(m?.content || ""));
const bare = (/** @type {any} */ v) => JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x));

describe("through the app: another model answered step while a round's call is out", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-model-")));
    writeFileSync(join(root, "small.txt"), "a small file\n");
    for (let i = 1; i <= 24; i++) writeFileSync(join(root, `big${i}.txt`), `MARKER-START ${"z".repeat(20000)}`);
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      environment: TEST_ENVIRONMENT,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000, windows: [1000000], maxOutputTokens: 32000 }, "words-model": { input: 1, output: 1, contextTokens: 200000, tools: false } } },
          { id: "n", name: "n", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "other-model": { input: 1, output: 1, contextTokens: 100000 } } },
          { id: "o", name: "o", type: "openai-compatible", baseUrl: `${up.url}/v1`, apiKey: "s", enabled: true, pricing: { "gpt-model": { input: 1, output: 1, contextTokens: 200000, maxOutputTokens: 16000 } } },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "words-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "other-*", upstream: "n", upstreamModel: "{model}", enabled: true },
          { match: "gpt-*", upstream: "o", upstreamModel: "{model}", enabled: true },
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
  /** A chat on the loop on brain-model, and its admin path. @param {any} [settings] */
  const chat = async (settings = {}) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    return { id, at: `/api/sessions/${encodeURIComponent(id)}` };
  };
  /**
   * The chat's model knobs patched and the change, of `kind`, answered step.
   * @param {{ at: string }} c @param {any} model @param {"model" | "effort"} [kind]
   */
  const answerStep = async (c, model, kind = "model") => {
    const set = await shim.api(`${c.at}/settings`, { method: "PATCH", body: { patch: { model } } });
    assert.equal(set.status, 200, await set.clone().text());
    const pending = (await (await shim.api(`${c.at}/switch`)).json()).switch?.pending;
    assert.equal(pending?.kind, kind, JSON.stringify(pending));
    const answer = await shim.api(`${c.at}/switch`, { method: "POST", body: { when: "step", id: pending.id } });
    assert.equal(answer.status, 200, await answer.clone().text());
    return pending;
  };
  /** The chat's model set to `name` and the change answered step. @param {{ at: string }} c @param {string} name */
  const switchTo = (c, name) => answerStep(c, { name });
  /** A turn of the chat: its reply's text, record and run's events. @param {{ at: string }} c @param {string} content */
  const turn = async (c, content) => {
    up.reset();
    const r = await shim.api(`${c.at}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const reqId = r.headers.get("x-filament-request-id");
    const j = await r.json();
    const events = reqId ? (await (await shim.api(`/api/runs/${reqId}/events?since=0&limit=5000`)).json()).events || [] : [];
    return { text: JSON.stringify(j), rec: reqId ? await shim.record(reqId) : null, events };
  };
  // Warm replies whose counts stay under the calibration's floor, so they teach the estimator nothing.
  const cached = (/** @type {any[]} */ blocks, /** @type {string} */ stop, /** @type {string} */ model) => anthropicReply("", { model, stop, blocks, usage: { input_tokens: 30, output_tokens: 7, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 } });

  // (fails before: yes — a model switch waited for the next turn; and once followed, the old model's thinking and the
  // spent recovery would have gone with the turn to the new provider, and the recovery's summary to the old model)
  test("to a model on another provider and wire: its prompt names it, the tools byte for byte, the old thinking left out, a size refusal recovered again and its summary the new model's", async () => {
    const c = await chat({ model: { thinking: { budget: 2048 } } });
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello") || null, "the feed to open");
      let m = 0;
      let o = 0;
      /** @type {string[]} */
      const summaries = [];
      // Refusals for size that name no number, which the loop would read as the window.
      brain = async (call) => {
        if (systemOf(call.body).includes("compaction summaries")) {
          summaries.push(`${call.kind}:${call.body.model}`);
          return call.kind === "openai" ? openaiReply("FOLD-SUMMARY", { model: call.body.model }) : anthropicReply("FOLD-SUMMARY", { model: call.body.model });
        }
        if (call.kind === "openai") {
          if (!(call.body.tools || []).length) return openaiReply("A title", { model: "gpt-model" });
          if (++o === 1) return { status: 400, json: { error: { message: "This model's maximum context length was exceeded.", type: "invalid_request_error", code: "context_length_exceeded" } } };
          return openaiReply("Done.", { model: "gpt-model" });
        }
        if (!(call.body.tools || []).length) return anthropicReply("A title", { model: "brain-model" });
        if (++m === 1) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long for this model" } } };
        if (m < 5) return cached([toolUse(`r${m}`, "read", { path: "small.txt" })], "tool_use", "brain-model");
        if (m === 5) {
          await switchTo(c, "gpt-model");
          return cached([thought("sig-5"), toolUse("r5", "read", { path: "small.txt" })], "tool_use", "brain-model");
        }
        // A round the switch never reached ends the turn here.
        return cached([{ type: "text", text: "Done on the old model." }], "end_turn", "brain-model");
      };
      const { text, rec } = await turn(c, "read small.txt again and again");
      assert.match(text, /Done\./);
      const anth = up.received.filter((x) => x.kind === "anthropic" && (x.body.tools || []).length).map((x) => x.body);
      const gpt = up.received.filter((x) => x.kind === "openai" && (x.body.tools || []).length).map((x) => x.body);
      assert.deepEqual([anth.map((b) => b.model), gpt.map((b) => b.model)], [Array(5).fill("brain-model"), ["gpt-model", "gpt-model"]], "round one, its retry and three more on the old model; round five and its retry on the new");
      assert.match(systemOf(gpt[0]), /- Model: gpt-model, through Filament; context window 200,000 tokens/);
      assert.ok(!systemOf(gpt[0]).includes("brain-model"), "the prompt names the model it goes to");
      assert.deepEqual(gpt[0].tools.map((/** @type {any} */ t) => t.function.name), anth.at(-1).tools.map((/** @type {any} */ t) => t.name), "the same tools, in the same order");
      assert.equal(gpt[0].max_completion_tokens ?? gpt[0].max_tokens, 16000, "the new model's own reply room: its stated maximum output");
      const sent = JSON.stringify(gpt[0].messages);
      assert.ok(!sent.includes("weighing it"), "the old model's thinking never reaches the new provider");
      assert.ok(gpt[0].messages.some((/** @type {any} */ x) => x.role === "assistant" && x.tool_calls?.[0]?.id === "r5") && gpt[0].messages.some((/** @type {any} */ x) => x.role === "tool" && x.tool_call_id === "r5"), "the call and its result, by its id");
      assert.ok(sent.includes(switchedLine("the model from brain-model to gpt-model (through o)")), "the agent told");
      assert.deepEqual(summaries, ["openai:gpt-model"], "the refusal's fold summarized by the model the rounds go to now");
      assert.ok(JSON.stringify(gpt[1].messages).includes("FOLD-SUMMARY"), "and the retry carries it");
      const changes = rec?.changes || [];
      assert.ok(changes.includes("agent: the model from brain-model to gpt-model (through o) from round 5, as the person chose while the turn ran"), changes.join("\n"));
      assert.ok(changes.includes("agent: 1 thinking block of the earlier model's left out on the switch: it cannot go to another model"), changes.join("\n"));
      assert.equal(changes.filter((n) => /^agent: round \d+ was refused for size/.test(n)).length, 2, changes.join("\n"));
      const taken = await until(() => feed.events.find((e) => e.data?.type === "switch" && e.data.chainId === c.id && e.data.switched)?.data || null, "the switch taken, on the feed");
      // As the chat names it: a harness chat runs on the loop with or without `agent/` (engine.js `harnessRunsLoop`).
      assert.deepEqual([taken.switched.kind, taken.switched.name, taken.on.name], ["model", "gpt-model", "gpt-model"]);
    } finally {
      await feed.stop();
    }
  });

  // (fails before: yes — as above; and a fold after the switch was written by the new model reading the transcript anew,
  // the old model's warm cache unread)
  for (const scenario of ["declined", "changed", "warm"]) test(
    scenario === "declined" ? "a switch cannot fork the previous model after it declined a summary" :
    scenario === "changed" ? "a refusal consults the live writer setting after a switch" :
    "to a model whose line the conversation is past: the old model folds the turn's rounds from its warm cache, as sent, before the new model's first round", async () => {
    // The chat's line at half the window: 100,000 tokens on brain-model, 50,000 on other-model. The switch is made once a
    // round's request passes ≈60,000 tokens (240,000 characters), well under the old line and the new window.
    const c = await chat({ model: { thinking: { budget: 2048 } }, context: { compaction: { thresholdPercent: 50 } } });
    const { archive } = shim.app.memory;
    assert.ok(archive);
    if (scenario === "declined") archive.mergeMeta(c.id, { summaryRefused: [{ model: "brain-model", base: "brain-model", session: true }] });
    /** @type {{ kind: "round" | "fork" | "transcript", body: any }[]} */
    const calls = [];
    /** @type {{ body?: any, ok?: boolean }} */
    const sideCall = {};
    let read = 0;
    let switched = false;
    brain = async (call) => {
      const b = call.body;
      if (call.kind !== "anthropic") return undefined;
      if (lastText(b.messages.at(-1)).includes("Side check during switch")) {
        sideCall.body = b;
        return cached([{ type: "text", text: "Side answer" }], "end_turn", b.model);
      }
      if (!(b.tools || []).length && !lastText(b.messages.at(-1)).includes("this turn has reached the compaction line")) {
        if (systemOf(b).includes("compaction summaries")) {
          calls.push({ kind: "transcript", body: b });
          return anthropicReply("TRANSCRIPT-SUMMARY", { model: b.model });
        }
        return anthropicReply("A title", { model: b.model });
      }
      if (lastText(b.messages.at(-1)).includes("this turn has reached the compaction line")) {
        calls.push({ kind: "fork", body: b });
        if (scenario === "warm") {
          sideCall.ok = (await shim.app.subagents.forkCall(c.id, "Side check during switch", { signal: AbortSignal.timeout(5000) }))?.ok;
        }
        if (scenario === "changed") {
          const patch = { context: { compaction: { model: "brain-side", writer: "model" } } };
          const set = await shim.api(c.at + "/settings", { method: "PATCH", body: { patch } });
          assert.equal(set.status, 200, await set.clone().text());
          return cached([{ type: "text", text: "DECLINED" }], "refusal", b.model);
        }
        return cached([{ type: "text", text: "FORK-SUMMARY: the big files were read one by one." }], "end_turn", b.model);
      }
      calls.push({ kind: "round", body: b });
      if (b.model === "other-model") return cached([{ type: "text", text: "done on the other model" }], "end_turn", b.model);
      // A round of the old model's after the switch was made: the turn never followed it, and ends here.
      if (switched) return cached([{ type: "text", text: "done on the old model" }], "end_turn", b.model);
      if (JSON.stringify(b).length > 240_000) {
        switched = true;
        await switchTo(c, "other-model");
      }
      read++;
      return cached([thought(`sig-${read}`), toolUse(`t${read}`, "read", { path: `big${read}.txt` })], "tool_use", b.model);
    };
    const { text, rec } = await turn(c, "read the big files one by one until told otherwise");
    assert.match(text, /done on the other model/);
    assert.ok(switched, "the switch was made");
    if (scenario === "changed") {
      assert.deepEqual(calls.filter(x => x.kind !== "round").map(x => [x.kind, x.body.model]), [["fork", "brain-model"], ["transcript", "brain-side"]]);
      return;
    }
    if (scenario === "declined") {
      assert.deepEqual(calls.filter(x => x.kind !== "round").map(x => [x.kind, x.body.model]), [["transcript", "other-model"]]);
      assert.ok(!archive.getChain(c.id).meta.summaryRefused, "the change clears the previous refusal after the turn");
      return;
    }
    const at = calls.findIndex((x) => x.kind === "fork");
    assert.ok(at > 0, `the fold forked: ${calls.map((x) => `${x.kind}:${x.body.model}`).join(" ")}`);
    assert.equal(calls.filter((x) => x.kind === "transcript").length, 0, "no transcript summary");
    const fork = calls[at].body;
    const prev = calls[at - 1].body;
    assert.deepEqual([fork.model, prev.model], ["brain-model", "brain-model"], "the old model writes it, as its last round went");
    assert.equal(bare(fork.messages.slice(0, prev.messages.length)), bare(prev.messages), "every message its last round sent, byte for byte, its thinking among them, leads the fork");
    assert.ok(thoughts(fork).length > 0, "its thinking reads its own cache");
    assert.equal(sideCall.ok, true, "the live side request ran during compaction");
    const side = sideCall.body;
    assert.equal(side.model, prev.model);
    assert.equal(bare(side.system), bare(prev.system));
    assert.equal(bare(side.tools), bare(prev.tools));
    assert.ok(thoughts(side).length > 0);
    assert.equal(bare(side.messages.slice(0, prev.messages.length)), bare(prev.messages));
    assert.deepEqual([bare(fork.system), bare(fork.tools)], [bare(prev.system), bare(prev.tools)], "its own system prompt and tools");
    const next = calls[at + 1].body;
    assert.equal(next.model, "other-model", "the new model's first round comes after the fold");
    assert.ok(JSON.stringify(next.messages).includes("FORK-SUMMARY"), "with the summary in place of the folded rounds");
    assert.deepEqual(thoughts(next), [], "and none of the old model's thinking");
    assert.match(systemOf(next), /- Model: other-model, through Filament; context window 100,000 tokens/);
    assert.equal(bare(next.tools), bare(prev.tools), "the tools byte for byte");
    assert.match((rec?.changes || []).join("\n"), /summarized by brain-model, from its warm cache/);
  });

  // (fails before: yes — the turn could not say it would not follow a change: the change stood answered step and was
  // never taken)
  test("to a model that takes no tools: the turn cannot follow it and says why, weighs it again when asked again, and the next turn runs on it", async () => {
    const c = await chat();
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello") || null, "the feed to open");
      let n = 0;
      /** @type {any[]} */
      const seen = [];
      const pendingNow = async () => (await (await shim.api(`${c.at}/switch`)).json()).switch?.pending;
      brain = async (call) => {
        if (call.kind !== "anthropic") return undefined;
        if (call.body.model === "words-model") return anthropicReply("words only", { model: "words-model" });
        if (!(call.body.tools || []).length) return anthropicReply("A title", { model: "brain-model" });
        if (++n === 1) {
          await switchTo(c, "words-model");
          return cached([toolUse("r1", "read", { path: "small.txt" })], "tool_use", "brain-model");
        }
        const p = await pendingNow();
        seen.push(p);
        if (n === 2) {
          // Asked again: the turn weighs it again at its next step.
          const step = await shim.api(`${c.at}/switch`, { method: "POST", body: { when: "step", id: p?.id } });
          assert.equal(step.status, 200, await step.clone().text());
          seen.push(await pendingNow());
          return cached([toolUse("r2", "read", { path: "small.txt" })], "tool_use", "brain-model");
        }
        return cached([{ type: "text", text: "Done." }], "end_turn", "brain-model");
      };
      const { rec } = await turn(c, "read small.txt");
      const why = "words-model takes no tools, and the turn runs with them";
      assert.equal(n, 3, "every round on brain-model");
      const said = seen.map((p) => [p?.cannot ?? null, p?.follows ?? null]);
      assert.deepEqual(said, [[why, false], [null, true], [why, false]], "said on the switch; asked again, weighed again; said again");
      const line = `agent: the person switched to words-model while the turn ran; it cannot follow there (${why}): the next turn runs on it`;
      assert.equal((rec?.changes || []).filter((x) => x === line).length, 1, (rec?.changes || []).join("\n"));
      assert.ok(feed.events.some((e) => e.data?.type === "switch" && e.data.chainId === c.id && e.data.pending?.cannot === why), "on the feed");
      await turn(c, "and now in words");
      const words = up.received.filter((x) => x.kind === "anthropic" && x.body.model === "words-model").map((x) => x.body);
      assert.ok(words.length >= 1 && words.every((b) => !(b.tools || []).length), "the next turn runs on it, in words");
    } finally {
      await feed.stop();
    }
  });

  // (fails before: yes — a window switch waited for the next turn; and a level switched after it would have sent the
  // model's standard window again, the run's live readout still the window the turn began on)
  test("to a larger window, then a level: the turn's prompt and its live readout say the window it runs in, the level keeps it", async () => {
    const c = await chat({ model: { effort: "high" } });
    let n = 0;
    brain = async (call) => {
      if (call.kind !== "anthropic") return undefined;
      if (!(call.body.tools || []).length) return anthropicReply("A title", { model: "brain-model" });
      n++;
      if (n === 1) await answerStep(c, { window: 1_000_000 }, "model");
      if (n === 2) await answerStep(c, { effort: "low" }, "effort");
      if (n < 4) return cached([toolUse(`w${n}`, "read", { path: "small.txt" })], "tool_use", "brain-model");
      return cached([{ type: "text", text: "Done." }], "end_turn", "brain-model");
    };
    const { rec, events } = await turn(c, "read small.txt three times");
    const rounds = up.received.filter((x) => x.kind === "anthropic" && (x.body.tools || []).length).map((x) => x.body);
    assert.equal(rounds.length, 4);
    // Round 4 takes no switch: the window chosen at the switch stays, never the one the turn began with.
    assert.deepEqual(events.filter((/** @type {any} */ e) => e.type === "window").map((/** @type {any} */ e) => e.window), [200_000, 1_000_000, 1_000_000], "said as the turn began and at each switch it took");
    assert.match(systemOf(rounds[0]), /context window 200,000 tokens/);
    assert.match(systemOf(rounds[1]), /context window 1,000,000 tokens/);
    assert.equal(bare(rounds[2].system), bare(rounds[1].system), "a level leaves the prompt byte for byte");
    assert.equal(bare(rounds[3].system), bare(rounds[2].system));
    assert.deepEqual(rounds.map((b) => b.output_config?.effort), ["high", "high", "low", "low"]);
    const changes = rec?.changes || [];
    assert.ok(changes.includes("agent: the context window from the model's standard to 1,000,000 tokens from round 2, as the person chose while the turn ran"), changes.join("\n"));
    assert.ok(changes.includes("agent: the effort from high to low from round 3, as the person chose while the turn ran"), changes.join("\n"));
  });
});
