// @ts-check
// Orchestrator (meta-model) runtime: cache-safe standing persona delivery on both Filament's native loop (via
// turn-said.js / checkpoint meta block, never in the system prompt) and ACP coding agents (via ROLE_BLOCK +
// roleGone, keeping the live session intact), backing model/effort resolution and mid-turn switching, read-only
// enforcement + running-worker guard, toolsOff, workers.parallelize default, workers.ask, and 6-step live
// worker-model precedence.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, copyFakeAcp, startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { CUSTOM_GONE_TEXT, CUSTOM_GONE_WORDS, META_BLOCK, META_GONE_TEXT, META_GONE_WORDS, metaContextText, metaHeardIn, metaPatchProblem, metaToSay, parallelWriters } from "../src/core/meta-words.js";
import { parallelWriters as pageParallelWriters } from "../src/ui/harness/lib/agent-cards.js";
import { cardOffTools } from "../src/app/agent/tools.js";
import { callsCardOff, cardOffWords, handCardOff, toolCardOff } from "../src/core/tools-off.js";
import { filamentCalls } from "../src/core/plugin-hooks.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { workerModel } from "../src/core/worker-model.js";
import { SHIPPED_CARDS } from "../src/services/agent-cards.js";
import { cardSkillsText } from "../src/app/agent/card-skills.js";
import { asksLess, derivedFor, resolveSettings, withMetaBacking } from "../src/services/session-settings.js";
import { NODE } from "./helpers/runtime.js";

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const reply = (/** @type {any[]} */ blocks, stop = "end_turn") => anthropicReply("", { model: "brain-a", stop, blocks, usage: { input_tokens: 30, output_tokens: 7 } });
const said = (/** @type {string} */ t) => reply([{ type: "text", text: t }]);
const textOf = (/** @type {any[]} */ blocks) => (blocks || []).filter((b) => b?.type === "text").map((b) => b.text).join("");
const msgTexts = (/** @type {any} */ msg) => (Array.isArray(msg?.content) ? msg.content.filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text)) : [String(msg?.content ?? "")]);
const lines = (/** @type {string} */ file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

const isSubCall = (/** @type {any} */ call) => !(call.body?.tools || []).some((/** @type {any} */ t) => t.name === "agent");

/** @param {string} root @param {string} name */
const programNamed = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};

describe("core/meta-words and 6-step worker-model precedence", () => {
  // (fails before: yes — the review of 12-07: a read-only orchestrator with its parallel workers' switch on, as Bug
  // Hunter ships, counted as running parallel editing workers everywhere but its standing words)
  test("only an orchestrator that may change files runs parallel writers, and the page reads it as the server does", () => {
    assert.equal(parallelWriters(SHIPPED_CARDS.orchestrator), true);
    assert.equal(SHIPPED_CARDS.bughunter.workers?.parallelize, true, "Bug Hunter ships its switch on");
    assert.equal(parallelWriters(SHIPPED_CARDS.bughunter), false, "it only reads: it runs none");
    assert.equal(parallelWriters({ ...SHIPPED_CARDS.bughunter, may: "edit" }), true, "let change files, its switch counts");
    assert.equal(parallelWriters(SHIPPED_CARDS.builder), false);
    for (const meta of [true, false, undefined])
      for (const may of ["read", "copy", "edit", undefined])
        for (const workers of [null, undefined, {}, { parallelize: true }, { parallelize: false }]) {
          const card = { meta, may, workers };
          assert.equal(pageParallelWriters(card), parallelWriters(card), JSON.stringify(card));
        }
    assert.equal(pageParallelWriters(null), parallelWriters(null));
  });

  test("metaContextText formats static orchestrator instructions with no em dashes or double hyphens", () => {
    const orch = metaContextText(SHIPPED_CARDS.orchestrator);
    assert.ok(orch.startsWith(`<filament-context kind="${META_BLOCK}">\n`), orch);
    assert.ok(orch.endsWith("\n</filament-context>"), orch);
    assert.ok(orch.includes("You are running as the Orchestrator orchestrator"), orch);
    assert.ok(orch.includes("Parallel workers are enabled for this orchestrator"), orch);
    assert.equal(orch.includes("—"), false, "no em dashes in coding-agent instructions");
    assert.equal(orch.includes("--"), false, "no double hyphens in coding-agent instructions");

    const hunter = metaContextText(SHIPPED_CARDS.bughunter);
    assert.ok(hunter.includes("This orchestrator only reads"), hunter);
    assert.equal(hunter.includes("Parallel workers are enabled"), false, "read-only orchestrator omits parallel-editing note");
    assert.equal(hunter.includes("—"), false, "Bug Hunter instructions contain zero em dashes");
    assert.equal(hunter.includes("--"), false, "Bug Hunter instructions contain zero double hyphens");
    // A worker card the chat runs as is a Custom agent (the owner's of 12-11): its own block, never an orchestrator's.
    const asBuilder = metaContextText(SHIPPED_CARDS.builder);
    assert.ok(asBuilder.startsWith('<filament-context kind="custom-agent">'), asBuilder);
    assert.equal(asBuilder.includes(`kind="${META_BLOCK}"`), false, "a Custom agent's block is no orchestrator's");
    assert.ok(asBuilder.includes("You are running as the Builder agent"), asBuilder);
    assert.ok(asBuilder.includes("This chat's permission mode alone decides what you may change"), asBuilder);
    assert.equal(metaContextText(null), "");

    const custom = metaContextText({
      meta: true,
      name: "Strict Orch",
      goodFor: "Checks tools",
      may: "edit",
      toolsOff: ["web", "browser"],
      workers: { ask: ["auditor"], parallelize: false },
      thinks: "Stay focused.",
    });
    assert.ok(custom.includes("Disabled tool groups for this orchestrator: web, browser."), custom);
    assert.ok(custom.includes("Saved worker agents this orchestrator may ask on its own via saved_agent on the agent tool: auditor."), custom);
    assert.equal(custom.includes("—"), false, "custom orchestrator block contains zero em dashes");
  });

  // (fails before: yes — the owner's words of 12-11: an orchestrator's attached skills, at the turn's start rather than
  // the system prompt, whose cache a switch to it would drop)
  test("an orchestrator's skills ride its block after its own words, said again when one changes; with none, the same bytes", () => {
    const set = { full: [{ name: "plan-rules", description: "How we plan", folder: "/lib/plan-rules", text: "Say PLUM-OTTER." }], demand: [{ name: "review", description: "Review a diff", folder: "/lib/review", text: "CEDAR-KITE" }], missing: [] };
    const said = cardSkillsText(set, { name: "Orchestrator", tool: true });
    const orch = metaContextText(SHIPPED_CARDS.orchestrator, said);
    assert.ok(orch.endsWith(`${SHIPPED_CARDS.orchestrator.thinks}\n\n${said}\n</filament-context>`), "after its own words, inside its block");
    assert.ok(orch.includes("Say PLUM-OTTER.") && !orch.includes("CEDAR-KITE"));
    assert.equal(metaContextText(SHIPPED_CARDS.orchestrator, ""), metaContextText(SHIPPED_CARDS.orchestrator), "none: the same bytes as before");
    const heard = [{ role: "user", content: [{ type: "text", text: "go" }, { type: "text", text: orch }] }];
    assert.equal(metaToSay(orch, metaHeardIn(heard)), "", "unchanged: nothing said again");
    const edited = metaContextText(SHIPPED_CARDS.orchestrator, cardSkillsText({ ...set, full: [{ ...set.full[0], text: "Say PINE-WREN." }] }, { name: "Orchestrator", tool: true }));
    assert.equal(metaToSay(edited, metaHeardIn(heard)), edited, "a skill edited since: its block said again at the turn's start");
  });

  test("withMetaBacking resolves backing model with stickyModel stability, inherits card effort on session-pinned model, and updates sources and hash", () => {
    const card = {
      meta: true,
      tag: "arch",
      name: "Arch",
      models: ["brain-1", "brain-2"],
      efforts: { "brain-1": "high", "brain-2": "low" },
    };
    const agentCards = { find: (/** @type {string} */ t) => (t === "arch" ? card : null) };
    const base = resolveSettings({ global: { model: { name: "brain-g", effort: "medium" } }, session: { model: { meta: "arch" } } });

    // Healthy primary selected, source marked "orchestrator", hash updated
    const r1 = withMetaBacking(base, { agentCards, modelProblem: () => null });
    assert.equal(r1.effective.model.name, "brain-1");
    assert.equal(r1.effective.model.effort, "high");
    assert.equal(r1.sources["model.name"], "orchestrator");
    assert.equal(r1.sources["model.effort"], "orchestrator");
    assert.notEqual(r1.hash, base.hash);

    // Primary unhealthy -> falls back to brain-2 with its effort
    const r2 = withMetaBacking(base, { agentCards, modelProblem: (m) => (m === "brain-1" ? "cooldown" : null) });
    assert.equal(r2.effective.model.name, "brain-2");
    assert.equal(r2.effective.model.effort, "low");

    // Sticky model while a turn runs keeps brain-1 despite transient health problem
    const rSticky = withMetaBacking(base, { agentCards, modelProblem: (m) => (m === "brain-1" ? "cooldown" : null), stickyModel: "brain-1" });
    assert.equal(rSticky.effective.model.name, "brain-1");
    assert.equal(rSticky.effective.model.effort, "high");

    // Explicit session model.name listed in card.efforts still inherits card.efforts[model] when model.effort is not pinned on session
    const pinnedModel = resolveSettings({ global: { model: { effort: "medium" } }, session: { model: { meta: "arch", name: "brain-2" } } });
    const r3 = withMetaBacking(pinnedModel, { agentCards });
    assert.equal(r3.effective.model.name, "brain-2");
    assert.equal(r3.effective.model.effort, "low");
    assert.equal(r3.sources["model.name"], "session");
    assert.equal(r3.sources["model.effort"], "orchestrator");
    assert.notEqual(r3.hash, pinnedModel.hash);
  });

  // (fails before: yes — the review of 12-07: what is derived from the chat's model was worked out before its
  // orchestrator's backing model went in, so the first turn on that model was composed with the one before's)
  test("the backing model an orchestrator puts in has what is derived from a model derived again for it, from what was chosen", () => {
    const card = { meta: true, tag: "deep", name: "Deep", models: ["claude-opus-4-6"] };
    const agentCards = { find: (/** @type {string} */ t) => (t === "deep" ? card : null) };
    const cfg = { upstreams: [], routes: [] };
    const chosen = resolveSettings({ global: { model: { thinking: { budget: 16000 } } }, session: { model: { meta: "deep" } } });
    // The chat ran on a model that keeps no thinking, or on none yet: nothing derived.
    for (const before of ["gpt-5", null]) {
      const derived = derivedFor(chosen, cfg, { model: before });
      assert.equal(derived.flat["model.thinking.keepInHistory"] === true, false, String(before));
      const backed = withMetaBacking(derived, { agentCards, cfg });
      assert.equal(backed.effective.model.name, "claude-opus-4-6");
      assert.equal(backed.effective.model.thinking.keepInHistory, true, `derived for the backing model, from ${before}`);
      assert.deepEqual(backed.derived.map((/** @type {any} */ d) => d.path), ["model.thinking.keepInHistory"]);
      assert.equal(backed.sources["model.thinking.keepInHistory"], chosen.sources["model.thinking.keepInHistory"], "a derivation is no choice");
    }
    // From a model that keeps it to one that does not: what was derived goes with it.
    const fromOpus = derivedFor(chosen, cfg, { model: "claude-opus-4-6" });
    assert.equal(fromOpus.flat["model.thinking.keepInHistory"], true);
    const toGpt = withMetaBacking(fromOpus, { agentCards: { find: () => ({ ...card, models: ["gpt-5"] }) }, cfg });
    assert.equal(toGpt.effective.model.thinking.keepInHistory === true, false);
    assert.deepEqual(toGpt.derived, []);
  });

  test("asksLess guards both setting and unsetting model.meta, and metaPatchProblem validates cards and running writers", () => {
    assert.equal(asksLess({ patch: { model: { meta: "orchestrator" } } }), true);
    assert.equal(asksLess({ unset: ["model.meta"] }), true, "unsetting model.meta may lift read-only orchestrator hold");
    assert.equal(asksLess({ patch: { model: { meta: null } } }), true, "clearing model.meta to null requires press");

    const cards = new Map([
      ["bughunter", { tag: "bughunter", name: "Bug Hunter", meta: true, may: "read" }],
      ["builder", { tag: "builder", name: "Builder", meta: false, may: "edit" }],
      ["reviewer", { tag: "reviewer", name: "Reviewer", meta: false, may: "read" }],
    ]);
    assert.equal(metaPatchProblem({ findCard: (t) => cards.get(t), patch: { "model.meta": "missing" } })?.status, 400);
    assert.equal(metaPatchProblem({ findCard: (t) => cards.get(t), patch: { "model.meta": "builder" } }), null, "a worker card is taken as a Custom agent");
    // A Custom agent's own level holds nothing (the chat's mode decides), so writers running never stop a switch to one.
    assert.equal(metaPatchProblem({ findCard: (t) => cards.get(t), runningWriters: () => [{ id: "sa_1", name: "Builder", tag: "builder" }], patch: { "model.meta": "reviewer" } }), null);
    const conflict = metaPatchProblem({
      findCard: (t) => cards.get(t),
      runningWriters: () => [{ id: "sa_1", name: "Builder", tag: "builder" }],
      patch: { "model.meta": "bughunter" },
    });
    assert.equal(conflict?.status, 409);
    assert.equal(conflict?.runningWriters?.length, 1);
  });

  test("metaHeardIn + metaToSay emit on entry, stay silent when unchanged, emit on switch/exit, and re-emit after compaction", () => {
    const orch = metaContextText(SHIPPED_CARDS.orchestrator);
    const hunter = metaContextText(SHIPPED_CARDS.bughunter);
    assert.equal(metaToSay(orch, metaHeardIn([])), orch, "Turn 1 entry emits active block");
    const afterT1 = [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "text", text: orch }] }];
    assert.equal(metaHeardIn(afterT1), orch);
    assert.equal(metaToSay(orch, metaHeardIn(afterT1)), "", "Turn 2 same orchestrator emits nothing (cache-safe)");
    assert.equal(metaToSay(hunter, metaHeardIn(afterT1)), hunter, "switching orchestrator emits new block");
    assert.equal(metaToSay("", metaHeardIn(afterT1)), META_GONE_TEXT, "exiting orchestrator emits cleared block");
    const afterExit = [...afterT1, { role: "user", content: [{ type: "text", text: "plain" }, { type: "text", text: META_GONE_TEXT }] }];
    assert.equal(metaHeardIn(afterExit), "gone");
    assert.equal(metaToSay("", metaHeardIn(afterExit)), "", "plain turn after exit emits nothing");
    const afterCompact = [{ role: "user", content: [{ type: "text", text: "Summary of earlier turns..." }] }];
    assert.equal(metaHeardIn(afterCompact), null, "compaction summary clears prior orchestrator block");
    assert.equal(metaToSay(orch, metaHeardIn(afterCompact)), orch, "post-compaction automatically re-emits active orchestrator");
  });

  // (fails before: yes — a worker card had no words as the chat's own agent, and its end was an orchestrator's)
  test("a Custom agent's words: said on entry, silent while unchanged, swapped for an orchestrator's, ended in their own words", () => {
    const rev = metaContextText(SHIPPED_CARDS.reviewer);
    const orch = metaContextText(SHIPPED_CARDS.orchestrator);
    assert.ok(rev.startsWith('<filament-context kind="custom-agent">') && rev.includes("You are running as the Reviewer agent"), rev);
    assert.equal(metaToSay(rev, metaHeardIn([])), rev, "entry says the Custom agent's block");
    const heard = [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "text", text: rev }] }];
    assert.equal(metaHeardIn(heard), rev);
    assert.equal(metaToSay(rev, metaHeardIn(heard)), "", "unchanged: nothing said (cache-safe)");
    assert.equal(metaToSay(orch, metaHeardIn(heard)), orch, "to an orchestrator: its block");
    assert.ok(orch.includes("in place of any agent or orchestrator Filament named before"), "it ends the Custom agent's words, which have no end of their own on a switch");
    assert.equal(metaToSay("", metaHeardIn(heard)), CUSTOM_GONE_TEXT, "leaving a Custom agent says its own end, not an orchestrator's");
    const gone = [...heard, { role: "user", content: [{ type: "text", text: "plain" }, { type: "text", text: CUSTOM_GONE_TEXT }] }];
    assert.equal(metaHeardIn(gone), "gone");
    assert.equal(metaToSay("", metaHeardIn(gone)), "", "after its end: nothing");
    assert.equal(metaToSay(rev, metaHeardIn(gone)), rev, "back on it: said again");
  });

  test("workerModel follows 6-step precedence: chatCard > chatPool > metaCard > metaWorkers > card > list", () => {
    assert.deepEqual(workerModel({ chatCard: ["m-cc"], chatPool: ["m-cp"], metaCard: ["m-mc"], metaWorkers: ["m-mw"], card: ["m-c"] }), { from: "chat-card", models: ["m-cc"] });
    assert.deepEqual(workerModel({ chatPool: ["m-cp"], metaCard: ["m-mc"], metaWorkers: ["m-mw"], card: ["m-c"] }), { from: "chat-pool", models: ["m-cp"] });
    assert.deepEqual(workerModel({ metaCard: ["m-mc"], metaWorkers: ["m-mw"], card: ["m-c"] }), { from: "meta-card", models: ["m-mc"] });
    assert.deepEqual(workerModel({ metaWorkers: ["m-mw"], card: ["m-c"] }), { from: "meta-workers", models: ["m-mw"] });
    assert.deepEqual(workerModel({ card: ["m-c"] }), { from: "card", models: ["m-c"] });
    assert.deepEqual(workerModel({}), { from: "list", models: [] });
  });
});

describe("Orchestrator runtime end-to-end on Filament's native loop", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  /** @type {(call: any) => any} */
  let brain = () => said("ok");
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-orch-loop-"));
    writeFileSync(join(root, "note.txt"), "hello\n");
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      keep: true,
      overrides: { holdWriters: true },
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  });

  /** @param {any} body */
  const createSession = (body) => shim.api("/api/sessions", { method: "POST", body: { cwd: root, preset: "plain", ...body } });
  /** @param {string} id @param {any} patch @param {string[]} [unset] */
  const patchSession = (id, patch, unset = []) => shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch, ...(unset.length ? { unset } : {}) } });
  /** @param {string} id @param {string} content */
  const runTurn = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const json = await r.json();
    return { text: textOf(json.content), rec: await shim.record(r.headers.get("x-filament-request-id")) };
  };

  test("validation rejects unknown cards as model.meta on create and patch, takes a worker card as a Custom agent, and resolves pinned backing model", async () => {
    const bad1 = await createSession({ settings: { model: { meta: "no-such-orch" } } });
    assert.equal(bad1.status, 400);
    assert.match((await bad1.json()).error, /unknown agent "no-such-orch"/i);

    const asWorker = await createSession({ settings: { model: { meta: "builder" } } });
    assert.equal(asWorker.status, 200, await asWorker.clone().text());
    const workerId = (await asWorker.json()).id;
    const ws = await (await shim.api(`/api/sessions/${encodeURIComponent(workerId)}/settings`)).json();
    assert.equal(ws.effective.model.meta, "builder");

    // Custom orchestrator with a pinned backing model + effort
    const mk = await shim.api("/api/agents", {
      method: "POST",
      body: {
        meta: true,
        tag: "architect",
        name: "Architect",
        goodFor: "Designs architecture",
        thinks: "Design carefully.",
        may: "edit",
        models: ["brain-arch"],
        efforts: { "brain-arch": "high" },
        toolsOff: ["web"],
        workers: {
          models: ["brain-wdef"],
          efforts: { "brain-wdef": "low" },
          byCard: { builder: [{ model: "brain-wcard", effort: "high" }], reviewer: [{ model: "", effort: "low" }] },
          ask: ["product"],
          parallelize: true,
        },
      },
    });
    assert.equal(mk.status, 200, await mk.clone().text());

    // Create chat with model.meta only (no explicit session model.name): resolves pinned backing model + effort
    const made = await createSession({ settings: { model: { meta: "architect" } } });
    assert.equal(made.status, 200, await made.clone().text());
    const created = await made.json();
    assert.equal(created.model, "brain-arch");

    // Explicit mid-chat backing switch wins while preserving model.meta
    const sw = await patchSession(created.id, { model: { name: "brain-b" } });
    assert.equal(sw.status, 200, await sw.clone().text());
    const s = await (await shim.api(`/api/sessions/${encodeURIComponent(created.id)}/settings`)).json();
    assert.equal(s.effective.model.meta, "architect");
    assert.equal(s.effective.model.name, "brain-b");
  });

  test("cache-safe persona lifecycle on native loop: Turn 1 injects once, Turn 2 silent, switch to Bug Hunter enforces read-only + clamps sub-agents, exit sends cleared block", async () => {
    const made = await createSession({ model: "agent/brain-a", settings: { model: { meta: "orchestrator" }, loop: { permissions: "auto" } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();

    up.reset();
    brain = () => said("Plan ready.");
    await runTurn(id, "Turn 1");
    assert.equal(up.received.length, 1);
    // Turn 1 of an Orchestrator chat gets parallel-enabled wording in system prompt (no contradiction with orchestrator block)
    const sys1 = JSON.stringify(up.received[0].body.system);
    assert.equal(sys1.includes(`<filament-context kind="${META_BLOCK}">`), false, "orchestrator instructions never enter system prompt");
    assert.equal(sys1.includes("Parallelize tasks is off:"), false, "Turn 1 of Orchestrator chat omits Parallelize tasks is off block");
    const t1Texts = msgTexts(up.received[0].body.messages.at(-1));
    assert.ok(t1Texts.some((t) => t.startsWith(`<filament-context kind="${META_BLOCK}">`) && t.includes("Orchestrator orchestrator")), t1Texts.join("\n---\n"));

    // Turn 2: same orchestrator -> identical system prompt, no repeated orchestrator block
    await runTurn(id, "Turn 2");
    assert.equal(up.received.length, 2);
    assert.equal(JSON.stringify(up.received[1].body.system), sys1, "system prompt byte-identical across turns");
    const t2Texts = msgTexts(up.received[1].body.messages.at(-1));
    assert.equal(t2Texts.some((t) => t.includes(`<filament-context kind="${META_BLOCK}">`)), false, "Turn 2 does not re-emit unchanged orchestrator block");

    // Switch to Bug Hunter (read-only orchestrator): system prompt still byte-identical; writes refused; Builder sub-agent clamped to read-only (no worktree, no writer hold)
    const p1 = await patchSession(id, { model: { meta: "bughunter" } });
    assert.equal(p1.status, 200, await p1.clone().text());
    let bhStep = 0;
    let subStep = 0;
    /** @type {any[]} */
    const subCalls = [];
    /** @type {string[]} */
    const subToolResults = [];
    /** @type {any[]} */
    let bhResults = [];
    brain = (call) => {
      if (isSubCall(call)) {
        subCalls.push(call);
        subStep++;
        if (subStep === 1) return reply([toolUse("sw1", "write", { path: "sub-blocked.txt", content: "nope" })], "tool_use");
        const last = call.body.messages.at(-1);
        for (const b of Array.isArray(last?.content) ? last.content : []) {
          if (b?.type === "tool_result") subToolResults.push(String(b.content));
        }
        return said("Read-only inspection complete.");
      }
      bhStep++;
      if (bhStep === 1) {
        return reply([
          toolUse("w1", "write", { path: "blocked.txt", content: "nope" }),
          toolUse("s1", "agent", { subagent_type: "builder", description: "inspect note", prompt: "Read note.txt" }),
          toolUse("c1", "agent", { subagent_type: "builder", description: "fix note", prompt: "Fix note.txt", check: ["npm test"] }),
        ], "tool_use");
      }
      bhResults = call.body.messages.flatMap((/** @type {any} */ m) => (Array.isArray(m?.content) ? m.content : [])).filter((/** @type {any} */ b) => b?.type === "tool_result");
      return said("Findings reported.");
    };
    const beforeBh = up.received.length;
    const bhRes = await runTurn(id, "Hunt bugs");
    assert.ok(bhRes.text.includes("Findings reported."), bhRes.text);
    const bhCall1 = up.received[beforeBh];
    assert.equal(JSON.stringify(bhCall1.body.system), sys1, "switching orchestrator keeps native system prompt byte-identical");
    const bhTexts = msgTexts(bhCall1.body.messages.at(-1));
    assert.ok(bhTexts.some((t) => t.includes("Bug Hunter orchestrator") && t.includes("only reads")), bhTexts.join("\n---\n"));
    assert.equal(existsSync(join(root, "blocked.txt")), false, "Bug Hunter refused write tool despite chat permissions: auto");
    assert.equal(existsSync(join(root, "sub-blocked.txt")), false, "Builder sub-agent launched by Bug Hunter refused write too");
    assert.ok(subCalls.length >= 2, "sub-agent launched immediately without parallel-writers confirmation card");
    assert.ok(subToolResults.some((r) => /read-only/i.test(r)), `expected read-only refusal for sub-agent write, got: ${subToolResults.join("; ")}`);
    // (fails before: no — the turn's mode is read-only here already; the review of p8 had the launch read the orchestrator
    // too, `readOnlyNow`, for a turn whose mode is not) A check is refused for a worker held to reading: it keeps nothing
    // for the check to prove.
    const checked = bhResults.find((/** @type {any} */ b) => b.tool_use_id === "c1");
    assert.match(String(checked?.content), /check is for a sub-agent that edits files in its own worktree, and builder changes nothing/, JSON.stringify(bhResults));

    // Exit orchestrator -> system prompt still identical, cleared block emitted once, then silent
    const p2 = await patchSession(id, {}, ["model.meta"]);
    assert.equal(p2.status, 200, await p2.clone().text());
    brain = () => said("Plain reply.");
    const beforeExit = up.received.length;
    await runTurn(id, "Back to plain");
    const exitCall = up.received[beforeExit];
    assert.equal(JSON.stringify(exitCall.body.system), sys1, "exiting orchestrator keeps system prompt byte-identical");
    assert.ok(msgTexts(exitCall.body.messages.at(-1)).includes(META_GONE_TEXT), "cleared block sent on exit turn");

    await runTurn(id, "Plain turn 2");
    const plain2 = up.received[beforeExit + 1];
    assert.equal(msgTexts(plain2.body.messages.at(-1)).some((t) => t.includes(META_BLOCK)), false, "no orchestrator block after exit");
  });

  // (fails before: yes — a worker card was refused as model.meta, so no chat could run as one)
  test("a Custom agent on the native loop: its words at the top of the turn, never the system prompt; the chat's mode decides, not its card's level; leaving says its end once", async () => {
    const made = await createSession({ model: "agent/brain-a", settings: { loop: { permissions: "auto" } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();
    up.reset();
    brain = () => said("Plain.");
    await runTurn(id, "Plain first");
    const sys0 = JSON.stringify(up.received[0].body.system);

    // Mid-chat to Reviewer, whose card only reads: the chat's mode (auto) decides, so a write goes.
    const on = await patchSession(id, { model: { meta: "reviewer" } });
    assert.equal(on.status, 200, await on.clone().text());
    let step = 0;
    brain = () => (++step === 1 ? reply([toolUse("w1", "write", { path: "custom-wrote.txt", content: "yes" })], "tool_use") : said("Reviewed."));
    const before = up.received.length;
    await runTurn(id, "Review and note it");
    const first = up.received[before];
    assert.equal(JSON.stringify(first.body.system), sys0, "a Custom agent keeps the system prompt byte-identical");
    const said1 = msgTexts(first.body.messages.at(-1));
    assert.ok(said1.some((t) => t.startsWith('<filament-context kind="custom-agent">') && t.includes("You are running as the Reviewer agent")), said1.join("\n---\n"));
    assert.equal(existsSync(join(root, "custom-wrote.txt")), true, "the chat's mode, not Reviewer's read level, decides what it may change");

    // Unchanged: nothing said again.
    brain = () => said("Still reviewing.");
    const again = up.received.length;
    await runTurn(id, "More");
    assert.equal(msgTexts(up.received[again].body.messages.at(-1)).some((t) => t.includes("custom-agent")), false);

    // Leaving: its own end, said once.
    const off = await patchSession(id, {}, ["model.meta"]);
    assert.equal(off.status, 200, await off.clone().text());
    const exit = up.received.length;
    await runTurn(id, "Back to plain");
    assert.ok(msgTexts(up.received[exit].body.messages.at(-1)).includes(CUSTOM_GONE_TEXT), "a Custom agent's end is said on leaving it");
    assert.equal(JSON.stringify(up.received[exit].body.system), sys0);
    await runTurn(id, "Plain again");
    assert.equal(msgTexts(up.received[exit + 1].body.messages.at(-1)).includes(CUSTOM_GONE_TEXT), false, "said once");
  });

  test("orchestrator toolsOff stays cache-safe via call-time refusal, workers.parallelize defaults on, /set model.meta validates & enforces 409, and mid-turn switches work after persona switch", async () => {
    const made = await createSession({ model: "agent/brain-a", settings: { model: { meta: "architect" }, loop: { permissions: "auto" }, plugins: { web: { search: true, fetch: true } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();

    // First verify toolsOff: ["web"] keeps tools byte-identical (cache-safe) while refusing calls to web_search at call time
    /** @type {string[]} */
    const refusedTools = [];
    let webStep = 0;
    up.reset();
    brain = (call) => {
      webStep++;
      if (webStep === 1) return reply([toolUse("ws1", "web_search", { query: "filament" })], "tool_use");
      const last = call.body.messages.at(-1);
      for (const b of Array.isArray(last?.content) ? last.content : []) {
        if (b?.type === "tool_result") refusedTools.push(String(b.content));
      }
      return said("Carried on without web.");
    };
    await runTurn(id, "Try web search");
    const toolsOnArch = JSON.stringify((up.received[0].body.tools || []).map((/** @type {any} */ t) => t.name));
    assert.ok(toolsOnArch.includes('"web_search"'), "toolsOff keeps tool array invariant for prompt cache");
    assert.ok(refusedTools.some((t) => /Architect goes without this tool/i.test(t)), `expected call-time refusal, got: ${refusedTools.join("; ")}`);

    // Also verify /set model.meta validates unknown cards cleanly
    const badSet = await runTurn(id, "/set model.meta no-such-card");
    assert.match(badSet.text, /unknown agent "no-such-card"/i);

    // Now verify workers.parallelize: true lets a writing builder start without a hold card, 409 blocks read-only switch,
    // and mid-turn persona + subsequent backing model switches both behave cleanly.
    const gate = { release: () => {} };
    const subStarted = new Promise((r) => {
      let mainCalls = 0;
      brain = async (call) => {
        if (isSubCall(call)) {
          r(call);
          await new Promise((res) => { gate.release = () => res(undefined); });
          return said("Sub finished.");
        }
        mainCalls++;
        if (mainCalls === 1) {
          return reply([toolUse("b1", "agent", { subagent_type: "builder", description: "do work", prompt: "Work in background", run_in_background: true })], "tool_use");
        }
        return said("Main done.");
      };
    });
    up.reset();
    const turnPromise = runTurn(id, "Launch a background builder");
    const subCall = /** @type {any} */ (await subStarted);
    // Architect's workers.byCard.builder pinned builder to brain-wcard!
    assert.equal(subCall.body.model, "brain-wcard", "builder used architect workers.byCard model");

    // While the writing builder is running, switching to read-only bughunter is refused with 409!
    const blocked = await patchSession(id, { model: { meta: "bughunter" } });
    assert.equal(blocked.status, 409, await blocked.clone().text());
    const errBody = await blocked.json();
    assert.match(errBody.error, /cannot switch to read-only orchestrator Bug Hunter while writing worker/i);

    // Mid-turn persona switch with unchanged backing model produces no spurious mid-turn switch card
    const metaSw = await patchSession(id, { model: { meta: "orchestrator" } });
    assert.equal(metaSw.status, 200, await metaSw.clone().text());
    const sw1 = (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/switch`)).json()).switch;
    assert.equal(sw1?.pending ?? null, null, "pure mid-turn persona switch with unchanged backing produces no switch card");

    // A subsequent mid-turn backing model switch AFTER the persona switch STILL works!
    const backSw = await patchSession(id, { model: { name: "agent/brain-b" } });
    assert.equal(backSw.status, 200, await backSw.clone().text());
    const sw2 = (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/switch`)).json()).switch;
    assert.ok(sw2?.pending && sw2.pending.kind === "model", `expected mid-turn backing model switch after persona switch, got ${JSON.stringify(sw2)}`);

    // Release sub-agent and let turn finish
    gate.release();
    const done = await turnPromise;
    assert.ok(done.text.includes("Main done."), done.text);

    // Now that no writing workers run, switching to read-only bughunter succeeds, AND read-only Bug Hunter refuses
    // apply_changes / mark_applied / follow-up on the earlier writing builder!
    const okBh = await patchSession(id, { model: { meta: "bughunter" } });
    assert.equal(okBh.status, 200, await okBh.clone().text());
    const subsRes = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json();
    const builderId = subsRes.subagents?.[0]?.id;
    assert.ok(builderId, "earlier builder sub-agent recorded");
    /** @type {string[]} */
    const roRefusals = [];
    let roStep = 0;
    brain = (call) => {
      roStep++;
      if (roStep === 1) {
        return reply([
          toolUse("ap1", "agent", { agent_id: builderId, apply_changes: true, description: "try apply" }),
          toolUse("mk1", "agent", { agent_id: builderId, mark_applied: true, description: "try mark" }),
          toolUse("fu1", "agent", { agent_id: builderId, prompt: "edit more", description: "try follow up" }),
        ], "tool_use");
      }
      const last = call.body.messages.at(-1);
      for (const b of Array.isArray(last?.content) ? last.content : []) {
        if (b?.type === "tool_result") roRefusals.push(String(b.content));
      }
      return said("Read-only holds.");
    };
    await runTurn(id, "Try touching earlier builder");
    assert.equal(roRefusals.length, 3, roRefusals.join(" | "));
    assert.match(roRefusals[0], /read-only/i);
    assert.match(roRefusals[1], /read-only/i);
    assert.match(roRefusals[2], /read-only/i);
  });

  // (fails before: yes — the review of 12-07: a Reviewer launched before the switch, which reads only but whose mode is
  // its turn's, was taken for a writer by the follow-up's guard under Bug Hunter, and refused)
  test("a reviewer launched before a switch to an orchestrator that only reads is no writer: the switch goes, and a follow-up to it does", async () => {
    const made = await createSession({ model: "agent/brain-a", settings: { loop: { permissions: "auto" } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();
    const gate = { release: () => {} };
    /** @type {string[]} */
    const results = [];
    let mainCalls = 0;
    const subStarted = new Promise((r) => {
      brain = async (call) => {
        if (isSubCall(call)) {
          r(call);
          await new Promise((res) => { gate.release = () => res(undefined); });
          return said("Reviewed.");
        }
        mainCalls++;
        if (mainCalls === 1) return reply([toolUse("r1", "agent", { subagent_type: "reviewer", description: "look over", prompt: "Look over the code", run_in_background: true })], "tool_use");
        return said("Main done.");
      };
    });
    const turnPromise = runTurn(id, "Launch a background reviewer");
    await subStarted;
    const sw = await patchSession(id, { model: { meta: "bughunter" } });
    assert.equal(sw.status, 200, await sw.clone().text());
    const subsRes = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json();
    const reviewerId = subsRes.subagents?.[0]?.id;
    assert.ok(reviewerId, "the reviewer recorded");
    let step = 0;
    const hunting = (/** @type {any} */ call) => {
      if (isSubCall(call)) return said("Reviewed again.");
      step++;
      if (step === 1) return reply([toolUse("fu1", "agent", { agent_id: reviewerId, prompt: "Look again", description: "look again" })], "tool_use");
      for (const b of Array.isArray(call.body.messages.at(-1)?.content) ? call.body.messages.at(-1).content : []) if (b?.type === "tool_result") results.push(String(b.content));
      return said("Hunted.");
    };
    gate.release();
    await turnPromise;
    brain = hunting;
    await runTurn(id, "Follow the reviewer up");
    assert.equal(results.length, 1, results.join(" | "));
    assert.equal(/edits files and this session is read-only/.test(results[0]), false, results[0]);
  });

  test("live 6-step worker-model precedence and workers.ask: meta.byCard (including live backing ''), meta.workers, chat session pool override, chat byCard override", async () => {
    // Create a custom read-only worker (`auditor`) with its own card model so we verify meta.workers beats card.models
    // and workers.ask allows asking it without touching chat-level subagents.ask.
    const mkAuditor = await shim.api("/api/agents", {
      method: "POST",
      body: { tag: "auditor", name: "Auditor", goodFor: "Audits code", thinks: "Read and report.", may: "read", models: ["brain-cardown"] },
    });
    assert.equal(mkAuditor.status, 200, await mkAuditor.clone().text());
    const mk = await shim.api("/api/agents", {
      method: "POST",
      body: {
        meta: true,
        tag: "prec-orch",
        name: "Prec Orch",
        goodFor: "Tests precedence",
        thinks: "Delegate.",
        may: "edit",
        models: ["brain-main1"],
        workers: {
          models: ["brain-mdef"],
          efforts: {},
          byCard: {
            builder: [{ model: "brain-mcard" }],
            reviewer: [{ model: "" }],
          },
          ask: ["auditor"],
          parallelize: true,
        },
      },
    });
    assert.equal(mk.status, 200, await mk.clone().text());

    const made = await createSession({ settings: { model: { meta: "prec-orch" }, loop: { permissions: "auto" } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();

    /** @type {string[]} */
    const subModels = [];
    /** @type {string[]} */
    const toolResults = [];
    /** @param {any} input */
    const runOneLaunch = async (input) => {
      subModels.length = 0;
      toolResults.length = 0;
      let mainStep = 0;
      brain = (call) => {
        if (isSubCall(call)) {
          subModels.push(String(call.body.model));
          return said("Sub done.");
        }
        mainStep++;
        if (mainStep === 1) return reply([toolUse("l1", "agent", input)], "tool_use");
        const last = call.body.messages.at(-1);
        for (const b of Array.isArray(last?.content) ? last.content : []) {
          if (b?.type === "tool_result") toolResults.push(`${b.is_error ? "ERR:" : ""}${String(b.content)}`);
        }
        return said("Done.");
      };
      await runTurn(id, `Launch ${JSON.stringify(input)}`);
      assert.ok(subModels.length > 0, `launch ${JSON.stringify(input)} produced no sub-agent call; tool results: ${toolResults.join(" | ")}`);
      return subModels[0];
    };

    // 1. meta.workers.byCard concrete model (builder -> brain-mcard)
    assert.equal(await runOneLaunch({ subagent_type: "builder", description: "b", prompt: "go" }), "brain-mcard");
    // 2. meta.workers.byCard "" (Same as backing model -> brain-main1)
    assert.equal(await runOneLaunch({ subagent_type: "reviewer", description: "r", prompt: "go" }), "brain-main1");
    // 3. Switch backing model mid-chat -> reviewer ("") follows live backing model brain-main2!
    await patchSession(id, { model: { name: "agent/brain-main2" } });
    assert.equal(await runOneLaunch({ subagent_type: "reviewer", description: "r2", prompt: "go" }), "brain-main2");
    // 4. meta.workers.models beats card.models (auditor is in workers.ask via saved_agent, card has brain-cardown, orchestrator default has brain-mdef)
    assert.equal(await runOneLaunch({ saved_agent: "auditor", description: "a", prompt: "go" }), "brain-mdef");
    // 5. Chat-level all-workers override (`subagents.pool` at session layer) beats meta.workers.byCard and meta.workers.models!
    await patchSession(id, { subagents: { pool: [{ model: "brain-chatpool" }] } });
    assert.equal(await runOneLaunch({ subagent_type: "builder", description: "b2", prompt: "go" }), "brain-chatpool");
    assert.equal(await runOneLaunch({ saved_agent: "auditor", description: "a2", prompt: "go" }), "brain-chatpool");
    // 6. Chat-level per-card override (`subagents.byCard`) beats chat-level `subagents.pool`!
    await patchSession(id, { subagents: { byCard: { builder: [{ model: "brain-chatcard" }] } } });
    assert.equal(await runOneLaunch({ subagent_type: "builder", description: "b3", prompt: "go" }), "brain-chatcard");
    assert.equal(await runOneLaunch({ saved_agent: "auditor", description: "a3", prompt: "go" }), "brain-chatpool");
  });
});

describe("Orchestrator runtime end-to-end on ACP coding agent", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-orch-acp-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    const command = programNamed(root, "claude-agent-acp");
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{
          id: "cc",
          name: "cc",
          type: "acp",
          acp: {
            command,
            args: [],
            modelSelection: "session",
            env: {
              FAKE_ACP_LOG: join(root, "cc-prompts.jsonl"),
              FAKE_ACP_CALLS: join(root, "cc-calls.jsonl"),
              FAKE_ACP_CLAUDE: "1",
              FAKE_ACP_CLAUDE_VERSION: "0.114.0",
              FAKE_ACP_SESSION_CAPS: "resume,close",
              FAKE_ACP_CONFIG: "1",
            },
            cwdDefault: projDir,
            permissions: "allow-all",
            hints: false,
          },
        }];
        cfg.routes = [{ match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  const sent = () => lines(join(root, "cc-prompts.jsonl"));
  const calls = () => lines(join(root, "cc-calls.jsonl"));
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    return await r.json();
  };

  test("ROLE_BLOCK delivers orchestrator on Turn 1, stays silent on Turn 2, updates on switch, sends META_GONE_WORDS on exit — all in one live ACP session", async () => {
    // Create a second editing orchestrator so we test both an in-session switch (no mode change -> prompt update)
    // and a read-only switch (Bug Hunter -> session stays on sid with updated systemPrompt or prompt update).
    const mk = await shim.api("/api/agents", {
      method: "POST",
      body: { meta: true, tag: "alt-lead", name: "Alt Lead", goodFor: "Alternative lead", thinks: "Lead differently.", may: "edit", models: [], workers: { models: [], efforts: {}, byCard: {}, ask: null, parallelize: false } },
    });
    assert.equal(mk.status, 200, await mk.clone().text());

    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cc/sonnet", preset: "plain", settings: { model: { meta: "orchestrator" } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();

    // Turn 1: Orchestrator standing block arrives via systemPrompt channel on session/new
    await turn(id, "Hello Turn 1");
    const p1 = sent();
    const opened = calls().find((c) => c.method === "session/new");
    assert.equal(p1.length, 1);
    const sid = p1[0].sessionId;
    const t1Context = `${opened?.system || ""}\n${p1[0].prompt}`;
    assert.ok(t1Context.includes(`<filament-context kind="${META_BLOCK}">`) && t1Context.includes("Orchestrator orchestrator"), t1Context);

    // Turn 2: same orchestrator -> same ACP session, no duplicate orchestrator block
    await turn(id, "Hello Turn 2");
    const p2 = sent();
    assert.equal(p2.length, 2);
    assert.equal(p2[1].sessionId, sid, "same ACP session kept alive");
    assert.equal(p2[1].prompt.includes(`<filament-context kind="${META_BLOCK}">`), false, "standing orchestrator block not repeated");

    // Turn 3: switch to another editing orchestrator (alt-lead) -> same ACP session, no reopen, prompt carries updated ROLE_BLOCK
    const sw1 = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { meta: "alt-lead" } } } });
    assert.equal(sw1.status, 200, await sw1.clone().text());
    const callsBeforeSw1 = calls().length;
    await turn(id, "Alt Turn 3");
    const p3 = sent();
    assert.equal(p3.length, 3);
    assert.equal(p3[2].sessionId, sid, "ACP session stays alive across orchestrator switch");
    assert.equal(calls().length, callsBeforeSw1, "no session reopen on same-mode orchestrator switch");
    assert.ok(p3[2].prompt.includes("Alt Lead orchestrator") && p3[2].prompt.includes("Lead differently."), p3[2].prompt);

    // Turn 4: exit orchestrator -> same ACP session, META_GONE_WORDS arrives in prompt
    const ex = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { unset: ["model.meta"] } });
    assert.equal(ex.status, 200, await ex.clone().text());
    await turn(id, "Plain Turn 4");
    const p4 = sent();
    assert.equal(p4.length, 4);
    assert.equal(p4[3].sessionId, sid, "ACP session stays alive when exiting orchestrator");
    assert.ok(p4[3].prompt.includes(META_GONE_WORDS), p4[3].prompt);

    // Turn 5: switch to read-only Bug Hunter -> same sessionId, Bug Hunter context arrives (via session/resume systemPrompt or prompt update)
    const swBh = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { meta: "bughunter" } } } });
    assert.equal(swBh.status, 200, await swBh.clone().text());
    const callsBeforeBh = calls().length;
    await turn(id, "Hunt Turn 5");
    const p5 = sent();
    assert.equal(p5.length, 5);
    assert.equal(p5[4].sessionId, sid, "ACP sessionId preserved on read-only orchestrator switch");
    const bhNewCalls = calls().slice(callsBeforeBh);
    const bhContext = `${bhNewCalls.map((c) => c.system || "").join("\n")}\n${p5[4].prompt}`;
    assert.ok(bhContext.includes("Bug Hunter orchestrator") && bhContext.includes("only reads"), bhContext);
  });

  // (fails before: yes — a worker card was refused as model.meta, and the role's end was an orchestrator's)
  test("a Custom agent on a coding agent: its words in the live session on a switch, its card's read level holding nothing, its own end on leaving", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cc/sonnet", preset: "plain", settings: { loop: { permissions: "auto" } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();
    const from = sent().length;
    await turn(id, "Plain first");
    const sid = sent()[from].sessionId;

    const on = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { meta: "reviewer" } } } });
    assert.equal(on.status, 200, await on.clone().text());
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "Review it", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const rec = await shim.record(r.headers.get("x-filament-request-id"));
    assert.ok((rec?.priorChanges || []).includes("acp: Custom agent Reviewer (model.meta): follows the chat's permission mode"), JSON.stringify(rec?.priorChanges));
    const p2 = sent()[from + 1];
    assert.equal(p2.sessionId, sid, "the live session is kept");
    assert.ok(p2.prompt.includes('<filament-context kind="custom-agent">') && p2.prompt.includes("You are running as the Reviewer agent"), p2.prompt);

    await turn(id, "Again");
    assert.equal(sent()[from + 2].prompt.includes("custom-agent"), false, "unchanged: not said again");

    const off = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { unset: ["model.meta"] } });
    assert.equal(off.status, 200, await off.clone().text());
    await turn(id, "Plain again");
    const p4 = sent()[from + 3];
    assert.ok(p4.prompt.includes(CUSTOM_GONE_WORDS), p4.prompt);
    assert.equal(p4.prompt.includes(META_GONE_WORDS), false, "its own end, not an orchestrator's");
  });

  // (fails before: yes — the review of 12-07: the hook before a call refused every mcp__ tool but Filament's and the
  // servers the agent's own config routed through the door, so a server Claude Code loads itself, or a coding agent's
  // built-in one, was refused as the chat's)
  test("an orchestrator that goes without MCP refuses the chat's servers before a call, never the agent's own", async () => {
    const mk = await shim.api("/api/agents", { method: "POST", body: { meta: true, tag: "quiet-acp", name: "Quiet", goodFor: "leads with no MCP", thinks: "Lead.", may: "edit", toolsOff: ["mcp"] } });
    assert.equal(mk.status, 200, await mk.clone().text());
    const files = { name: "files", command: NODE, args: [join(import.meta.dirname, "fixtures", "mcp-server.mjs")] };
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cc/sonnet", preset: "plain", settings: { model: { meta: "quiet-acp" }, plugins: { mcp: [files] } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();
    const before = calls().filter((c) => c.method === "hook").length;
    await turn(id, "~hooked mcp__ide__getDiagnostics");
    await turn(id, "~hooked mcp__files__echo");
    const pre = calls().filter((c) => c.method === "hook").slice(before).filter((h) => h.event === "PreToolUse");
    assert.equal(pre.length, 2, JSON.stringify(pre));
    assert.ok(!/Not run: Quiet/.test(String(pre[0].answer)), `the agent's own server's call runs: ${pre[0].answer}`);
    assert.match(String(pre[1].answer), /Not run: Quiet goes without this tool; the developer switched it off on its card\. Carry on without it\./, "the chat's server's call is refused in its words");
    // (fails before: yes — the review of 12-07: a chat server named as the agent's upstream took the agent's own tools,
    // which Filament names by its upstream, for its own; the door refuses that server's calls itself)
    const twin = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cc/sonnet", preset: "plain", settings: { model: { meta: "quiet-acp" }, plugins: { mcp: [{ ...files, name: "cc" }] } } } });
    assert.equal(twin.status, 200, await twin.clone().text());
    const at = calls().filter((c) => c.method === "hook").length;
    await turn((await twin.json()).id, "~hooked mcp__cc__Read");
    const own = calls().filter((c) => c.method === "hook").slice(at).find((h) => h.event === "PreToolUse");
    assert.ok(own && !/Not run: Quiet/.test(String(own.answer)), `the agent's own tool runs: ${own?.answer}`);
  });

  // (fails before: yes — the review of 12-07: an orchestrator's shell and web switches reached Filament's own tools alone,
  // and a coding agent's own Bash, PowerShell or WebFetch under them ran, the card's words its only hold)
  test("an orchestrator that goes without the shell and the web refuses the agent's own shell and web calls before them, and lets its other tools run", async () => {
    const mk = await shim.api("/api/agents", { method: "POST", body: { meta: true, tag: "dry-acp", name: "Dry", goodFor: "leads with no shell or web", thinks: "Lead.", may: "edit", toolsOff: ["shell", "web"] } });
    assert.equal(mk.status, 200, await mk.clone().text());
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cc/sonnet", preset: "plain", settings: { model: { meta: "dry-acp" } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();
    const before = calls().filter((c) => c.method === "hook").length;
    for (const words of ["~hooked", "~hooked PowerShell", "~hooked WebFetch", "~hooked WebSearch", "~hooked mcp__ide__getDiagnostics"]) await turn(id, words);
    const pre = calls().filter((c) => c.method === "hook").slice(before).filter((h) => h.event === "PreToolUse");
    assert.equal(pre.length, 5, JSON.stringify(pre));
    const refused = /Not run: Dry goes without this tool; the developer switched it off on its card\. Carry on without it\./;
    for (const [i, tool] of ["Bash", "PowerShell", "WebFetch", "WebSearch"].entries()) assert.match(String(pre[i].answer), refused, `${tool} is refused in the card's words`);
    assert.ok(!refused.test(String(pre[4].answer)), `a tool of no switch the card turned off runs: ${pre[4].answer}`);
  });

  // (fails before: yes — the review of the Custom tab: the call-time check read an orchestrator's switches alone, so a
  // Custom agent's own shell and web calls on a coding agent ran)
  test("a Custom agent that goes without the shell and the web refuses the agent's own shell and web calls before them", async () => {
    const mk = await shim.api("/api/agents", { method: "POST", body: { tag: "dry-custom", name: "Dry Custom", goodFor: "works with no shell or web", thinks: "Work.", may: "read", toolsOff: ["shell", "web"] } });
    assert.equal(mk.status, 200, await mk.clone().text());
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cc/sonnet", preset: "plain", settings: { model: { meta: "dry-custom" } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json();
    const before = calls().filter((c) => c.method === "hook").length;
    for (const words of ["~hooked", "~hooked WebFetch", "~hooked mcp__ide__getDiagnostics"]) await turn(id, words);
    const pre = calls().filter((c) => c.method === "hook").slice(before).filter((h) => h.event === "PreToolUse");
    assert.equal(pre.length, 3, JSON.stringify(pre));
    const refused = /Not run: Dry Custom goes without this tool; the developer switched it off on its card\. Carry on without it\./;
    assert.match(String(pre[0].answer), refused, "Bash is refused in the card's words");
    assert.match(String(pre[1].answer), refused, "WebFetch is refused in the card's words");
    assert.ok(!refused.test(String(pre[2].answer)), `a tool of no switch the card turned off runs: ${pre[2].answer}`);
  });

  // (fails before: yes — the review of 12-07: Filament's own hands, as a coding agent's session is given them, went by the
  // person's switches alone)
  test("Filament's own hands a card goes without are known by its switches", () => {
    const off = { tools: cardOffTools(["shell"]), words: cardOffWords("Dry") };
    assert.deepEqual(["Bash", "Read", "Write", "Edit", "Glob", "Grep"].filter((n) => handCardOff(off, n)), ["Bash"]);
    assert.equal(handCardOff(null, "Bash"), false);
    assert.equal(handCardOff({ tools: cardOffTools(["web"]), words: "" }, "Bash"), false);
  });

  // (fails before: yes — the reviewer's read of the fix: a patch Codex applies through its shell was refused as a shell
  // command where the card went without the shell, though writing files is the card's level's)
  test("a coding agent's own call is judged as the loop's calls it does the work of; a patch through its shell as its edits", () => {
    const off = { tools: cardOffTools(["shell", "web"]), words: cardOffWords("Dry") };
    const cwd = tmpdir();
    const patch = "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: new.txt\n+new\n*** End Patch\nEOF";
    assert.equal(callsCardOff(off, filamentCalls("Bash", { command: "npm test" }, cwd, { shellPatches: true })), true, "a command");
    assert.equal(callsCardOff(off, filamentCalls("Bash", { command: patch }, cwd, { shellPatches: true })), false, "a patch through the shell: its edits");
    assert.equal(callsCardOff(off, filamentCalls("Bash", { command: patch }, cwd)), true, "an agent that applies no patch through its shell: a command");
    for (const [tool, input] of [["PowerShell", { command: "dir" }], ["WebFetch", { url: "https://x" }], ["WebSearch", { query: "x" }]]) assert.equal(callsCardOff(off, filamentCalls(String(tool), input, cwd)), true, String(tool));
    assert.equal(callsCardOff(off, filamentCalls("Read", { file_path: "a" }, cwd)), false);
    assert.equal(callsCardOff(null, filamentCalls("Bash", { command: "npm test" }, cwd)), false);
  });

  // (fails before: yes — the reviewer's read of the fix: Filament's own background_command and run_check went by an
  // orchestrator's card alone, read where no sub-agent called, so a coding-agent worker whose card goes without the
  // shell ran both)
  test("Filament's own tools a card in force goes without are refused at the call, a sub-agent's card too", async () => {
    const off = { tools: cardOffTools(["shell"]), words: cardOffWords("Dry") };
    assert.deepEqual(["background_command", "run_check", "agent", "tasks"].filter((n) => toolCardOff(off, n)), ["background_command", "run_check"]);
    const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => /** @type {any} */ ({ offer: () => ({ asks: [] }) }) });
    const ctx = /** @type {any} */ ({ cwd: tmpdir(), upstream: "claude-code", chain: "c1", turn: null, graph: false, launch: false, by: { id: "sa_00000001", exchange: 0 }, cardOff: () => off });
    for (const name of ["background_command", "run_check"]) {
      const r = await tools.call(name, { command: "npm test" }, ctx);
      assert.equal(r.isError, true, name);
      assert.equal(r.text, cardOffWords("Dry"), name);
    }
  });
});
