// @ts-check
// A failed turn's sub-agents (the owner's of 11-28: "when an agent loop fails for some reasons let's say limit reached or
// whatever and their were sub agents running then is it noted down into the Still open field so that when agent is
// resumed it should know that it's sub agents might have also been stopped if they were on the same model and
// provider"): a turn of the main agent's that failed while sub-agents of its worked is kept with the chat, a line of
// what is open — where each of them stands now, and that one at work where the turn failed may stop on the same —
// until a list the agent hears says it. Then through the app: Filament's loop fails on a usage limit with a background
// sub-agent at work, and the person's next message hears where it stands; a coding agent's turn a backup served after
// it failed is no failed turn, and one that failed on every agent of its route says each.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStillOpen, failedWhere, goThrough, openWords } from "../src/app/agent/still-open.js";
import { meteredWith } from "../src/core/agent-limits.js";
import { createInternalCall } from "../src/app/internal-call.js";
import { FAKE_ACP_AGENT, anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const NOW = 1_800_000_000_000;
const OUT = "m says this account's allowance is used up";
const SAID = "round 2's model call to m-1 at m failed: usage limit reached (HTTP 429).";
/** A failed turn on m, out of its allowance, with these at work then. @param {string[]} agents @returns {import("../src/app/agent/still-open.js").FailedTurn} */
const onM = (agents) => ({ at: NOW, said: SAID, where: [{ kind: "out", provider: "m", model: "m-1" }], agents });

describe("where a sub-agent at work runs", () => {
  /** @param {string} upstream @param {string} [model] */
  const on = (upstream, model = "m-1") => ({ upstream, name: upstream === "m" ? "m" : "Z.ai", model });
  // (fails before: yes — nothing said where a sub-agent ran beside the turn that failed)
  test("where the turn failed, one at work as it failed says so; elsewhere, after, or on a failure not its provider's, nothing", () => {
    assert.deepEqual(failedWhere({ id: "sa_1", on: on("m") }, onM(["sa_1"])), { name: "m", cause: OUT });
    assert.equal(failedWhere({ id: "sa_1", on: on("z") }, onM(["sa_1"])), null, "another provider");
    assert.equal(failedWhere({ id: "sa_2", on: on("m") }, onM(["sa_1"])), null, "launched after it failed");
    assert.equal(failedWhere({ id: "sa_1", on: on("m") }, { ...onM(["sa_1"]), where: [] }), null, "a failure not the provider's: Filament's own, a request too long");
    assert.equal(failedWhere({ id: "sa_1", on: null }, onM(["sa_1"])), null, "where it runs unknown: another machine's");
    // A model the provider refuses this account: only that model meets it.
    const model = { ...onM(["sa_1"]), where: [{ kind: /** @type {const} */ ("model"), provider: "m", model: "m-1" }] };
    assert.equal(failedWhere({ id: "sa_1", on: on("m", "m-2") }, model), null);
    assert.deepEqual(failedWhere({ id: "sa_1", on: on("m") }, model), { name: "m", cause: "m says this account may not use this model" });
    // (fails before: yes — the review of 11-28: matched by the session's names, an alias of the same model was not)
    const sent = { ...onM(["sa_1"]), where: [{ kind: /** @type {const} */ ("model"), provider: "m", model: "fast", sent: "m-1-2026" }] };
    assert.deepEqual(failedWhere({ id: "sa_1", on: { ...on("m", "m-1"), sent: "m-1-2026" } }, sent), { name: "m", cause: "m says this account may not use this model" }, "another name for the model the provider received");
    assert.equal(failedWhere({ id: "sa_1", on: { ...on("m", "fast"), sent: "m-2" } }, sent), null, "the same name, another model there");
  });

  // (fails before: yes — the review of 11-28: a route that failed on Claude Code and then on Codex said only Codex, and a
  // model Antigravity's plan meters apart warned a sub-agent on another of its groups)
  test("each agent of the route it failed on counts; a model its plan meters apart stops only the models of its window", () => {
    const both = { ...onM(["sa_1", "sa_2"]), where: [{ kind: /** @type {const} */ ("out"), provider: "m", model: "m-1" }, { kind: /** @type {const} */ ("rate"), provider: "z", model: "glm" }] };
    assert.deepEqual(failedWhere({ id: "sa_2", on: on("z", "glm-air") }, both), { name: "Z.ai", cause: "Z.ai limited this account's rate of calls" });
    const account = { windows: [{ models: ["claude-*", "gpt-*"] }, { models: ["gemini-3-pro*"] }, {}] };
    assert.deepEqual(meteredWith(account, "agy/claude-sonnet-4-6"), ["claude-*", "gpt-*"], "the window that bounds it");
    assert.deepEqual(meteredWith(account, "agy/other"), [], "metered with the whole account");
    // (fails before: yes — the review of 11-28: the whole account's window spent read as one group's)
    assert.deepEqual(meteredWith({ ...account, spent: true }, "agy/claude-sonnet-4-6"), [], "the whole account spent: every model stops");
    const two = { windows: [{ models: ["claude-*"], state: "ok" }, { models: ["claude-opus*"], state: "spent" }] };
    assert.deepEqual(meteredWith(two, "agy/claude-opus-4-6"), ["claude-opus*"], "the spent window of those that bound it");
    const agy = { ...onM(["sa_1", "sa_2"]), where: [{ kind: /** @type {const} */ ("out"), provider: "agy", model: "agy/claude-sonnet-4-6", models: meteredWith(account, "agy/claude-sonnet-4-6") }] };
    assert.deepEqual(failedWhere({ id: "sa_1", on: { upstream: "agy", name: "Antigravity", model: "agy/gpt-oss-120b" } }, agy), { name: "Antigravity", cause: "Antigravity says this account's allowance is used up" }, "the same group");
    assert.equal(failedWhere({ id: "sa_2", on: { upstream: "agy", name: "Antigravity", model: "agy/gemini-3-pro-high" } }, agy), null, "another group keeps its room");
  });

  test("the list's lead says why it comes; with nothing listed, nothing", () => {
    assert.equal(
      openWords(["- a"], "failed", true, true),
      `[Filament: Your last turn failed while sub-agents of yours were at work: where each stands now is in this list, with what else is open. ${goThrough("it")} As it stands now — read a command's output or stop it by its id rather than starting it again:]\n<open>\n- a\n</open>`,
    );
    assert.equal(openWords([], "failed", true, true), "");
  });
});

describe("what the chat keeps of a failed turn", () => {
  /** A chat's meta, as the archive keeps it, and a registry of sub-agents whose state the test moves. */
  const rig = () => {
    /** @type {Record<string, any>} */
    const meta = {};
    const archive = {
      metaOf: (/** @type {string} */ _c, /** @type {readonly string[]} */ keys) => Object.fromEntries(keys.filter((k) => k in meta).map((k) => [k, meta[k]])),
      mergeMeta: (/** @type {string} */ _c, /** @type {Record<string, any>} */ patch) => {
        for (const [k, v] of Object.entries(patch)) if (v === undefined) delete meta[k];
        else meta[k] = v;
      },
      getCompactions: () => [],
    };
    /** @type {Record<string, { status: string, description: string, upstream: string, provider: string, model: string, task?: string }>} */
    const subs = {
      sa_1: { status: "running", description: "Audit the cache", upstream: "m", provider: "m", model: "m-1" },
      sa_2: { status: "running", description: "Read the docs", upstream: "z", provider: "Z.ai", model: "glm" },
      sa_3: { status: "running", description: "Fix the parser", upstream: "m", provider: "m", model: "m-1", task: "t3" },
    };
    const registry = {
      openWork: (/** @type {string} */ _c) => Object.entries(subs).filter(([, s]) => !s.task && (s.status === "running" || s.status === "failed")).map(([id, s]) => ({ id, description: s.description, running: s.status === "running", files: 0, ...(s.status === "failed" ? { failed: "usage limit reached" } : {}) })),
      get: (/** @type {string} */ id) => (subs[id] ? { chainId: "c1", ...subs[id] } : null),
      workingFor: (/** @type {string} */ _c) => Object.entries(subs).filter(([, s]) => s.status === "running").map(([id]) => id),
    };
    return { meta, subs, open: createStillOpen({ registry, archive: () => archive, now: () => NOW }) };
  };
  const FAILED = `your last turn failed — round 2's model call to m-1 at m failed: usage limit reached (HTTP 429) — while 3 sub-agents of yours were at work`;
  const GRAPH = `sub-agent sa_3 ("Fix the parser"), on task t3 of your task graph: still working on m, where your last turn failed — ${OUT} — and may stop on the same; the graph says its end`;
  const SA_1 = `sub-agent sa_1 ("Audit the cache"): still working; it works on m, where your last turn failed — ${OUT} — and may stop on the same; its report comes to you`;
  const SA_2 = `sub-agent sa_2 ("Read the docs"): still working; its report comes to you`;

  // (fails before: yes — the variant "runs" of the reproduction: the resumed turn's request said nothing of a sub-agent at
  // work as its turn failed on a usage limit, the last word of it "Launched … 1 running")
  test("its next turn's start says where each stands: the failure first, a graph task's there, then one on its provider that may stop on the same", () => {
    const { meta, open } = rig();
    open.failed("c1", { said: SAID, where: onM([]).where });
    assert.deepEqual(meta.openFailed.agents, ["sa_1", "sa_2", "sa_3"], "those at work as it failed, a graph task's among them");
    const due = open.due("c1");
    assert.equal(due?.why, "failed");
    assert.deepEqual(due?.keys, [`failed:${NOW}`, `failed:${NOW}:sa_3`, "agent:sa_1:working", "agent:sa_2:working"]);
    assert.ok(String(due?.text).endsWith(`\n<open>\n- ${FAILED} [failed:${NOW}]\n- ${GRAPH} [failed:${NOW}:sa_3]\n- ${SA_1} [agent:sa_1:working]\n- ${SA_2} [agent:sa_2:working]\n</open>`), due?.text);
    // The Plan's card says it in the person's words.
    const items = open.shown("c1").items;
    assert.deepEqual(items.find((i) => i.key === `failed:${NOW}`)?.view, { group: "waiting", tone: "fail", title: "The agent's last turn failed", detail: "3 sub-agents were at work as it failed: round 2's model call to m-1 at m failed: usage limit reached (HTTP 429)." });
    assert.equal(items.find((i) => i.key === "agent:sa_1:working")?.view.detail, "Sub-agent at work: its report comes to the agent · on m, where the agent's last turn failed");
    // Heard: the list's lines say it no more, and no start says it again.
    open.ended("c1", true);
    assert.equal(meta.openFailed, undefined);
    assert.equal(open.due("c1"), null);
    assert.doesNotMatch(open.lines("c1").join("\n"), /where your last turn failed|your last turn failed/);
  });

  // (fails before: yes — the review of 11-28: a compaction of the agent's own, Filament's fold or a summary before the
  // next turn said the list without the failure, and let it go)
  test("whatever says the list says the failure — a compaction's list, the block after a summary — and once it is heard it goes", () => {
    for (const how of ["lost", "folded", "summary", "dismissed"]) {
      const { meta, open } = rig();
      open.failed("c1", { said: SAID, where: onM([]).where });
      if (how === "summary") {
        // The block after a summary carries the lines as they stand: the failure's among them.
        assert.equal(open.lines("c1")[0], `- ${FAILED} [failed:${NOW}]`, how);
        open.told("c1");
        assert.equal(meta.openFailed, undefined, `${how}: heard`);
        continue;
      }
      if (how === "dismissed") {
        assert.deepEqual(open.dismiss("c1", [`failed:${NOW}`]).dismissed, [`failed:${NOW}`]);
        assert.ok(!open.lines("c1").some((l) => l.includes(`[failed:${NOW}]`)), "its line goes");
        open.ended("c1", false);
        assert.equal(meta.openFailed, undefined, `${how}: let go`);
        continue;
      }
      if (how === "lost") open.lost("c1");
      else open.folded("c1");
      const due = open.due("c1");
      assert.equal(due?.why, how, how);
      assert.ok(String(due?.text).includes(`\n<open>\n- ${FAILED} [failed:${NOW}]\n- ${GRAPH} [failed:${NOW}:sa_3]\n`), `${how}: ${due?.text}`);
      open.ended("c1", true);
      assert.equal(meta.openFailed, undefined, `${how}: heard`);
    }
  });

  test("one that failed since is said as failed; once none of them is open, nothing is kept; a turn that failed with none at work keeps the one before", () => {
    const { meta, subs, open } = rig();
    open.failed("c1", { said: "usage limit", where: onM([]).where });
    subs.sa_1.status = "failed";
    subs.sa_2.status = "done";
    subs.sa_3.status = "done";
    const due = open.due("c1");
    assert.equal(due?.why, "failed");
    assert.match(String(due?.text), new RegExp(`\\n<open>\\n- your last turn failed — usage limit — while 3 sub-agents of yours were at work \\[failed:${NOW}\\]\\n- sub-agent sa_1 \\("Audit the cache"\\): failed — usage limit reached; follow it up to try again, or leave it \\[agent:sa_1:failed\\]\\n</open>$`));
    // A wake that failed before its model did anything, nothing at work: what the first kept stands.
    open.failed("c1", { said: "the wake failed", where: onM([]).where });
    assert.equal(meta.openFailed.said, "usage limit");
    // A turn that heard no list ends: kept while one of them is open, let go once none is.
    open.ended("c1", false);
    assert.ok(meta.openFailed);
    subs.sa_1.status = "done";
    assert.equal(open.due("c1"), null, "each said how it ended by itself");
    open.ended("c1", false);
    assert.equal(meta.openFailed, undefined);
    // None at work as it failed: nothing to keep.
    open.failed("c1", { said: "usage limit", where: onM([]).where });
    assert.equal(meta.openFailed, undefined);
  });

  // (fails before: yes — the review of 11-28: a second failure counted those at work as the first did, ended since)
  test("the newest failure is the one said, with those at work as it failed", () => {
    const { meta, subs, open } = rig();
    open.failed("c1", { said: "the first", where: onM([]).where });
    subs.sa_2.status = "done";
    subs.sa_3.status = "done";
    open.failed("c1", { said: "the second", where: onM([]).where });
    assert.deepEqual([meta.openFailed.said, meta.openFailed.agents], ["the second", ["sa_1"]], "those at work as it failed");
    assert.equal(open.lines("c1")[0], `- your last turn failed — the second — while a sub-agent of yours was at work [failed:${NOW}]`);
    assert.equal(open.lines("c1")[1], `- ${SA_1} [agent:sa_1:working]`);
  });

  // (fails before: yes — the review of 11-28: a failure nothing tied to a sub-agent said they may have stopped)
  test("a failure no line ties to a sub-agent says nothing: one no provider's, those at work elsewhere", () => {
    for (const where of [[], [{ kind: /** @type {const} */ ("out"), provider: "elsewhere", model: "e-1" }]]) {
      const { meta, open } = rig();
      open.failed("c1", { said: "the loop threw", where });
      assert.ok(meta.openFailed, "kept, for one that fails since");
      assert.equal(open.due("c1"), null, JSON.stringify(where));
      assert.ok(!open.lines("c1").some((l) => /failed/.test(l)), open.lines("c1").join("\n"));
    }
  });

  // (fails before: yes — the review of 11-28: a cause another build wrote threw in every read of the chat's list, and a
  // done's "Also still open" named the failure, which is nothing to do)
  test("a stored cause this build has no words for says nothing of where it failed; a done's answer never names the failure", () => {
    const { meta, open } = rig();
    meta.openFailed = { at: NOW, said: "usage limit", where: [{ kind: "melted", provider: "m", model: "m-1" }, { kind: "out", provider: "m", model: "m-1" }], agents: ["sa_1"] };
    assert.equal(open.lines("c1")[1], `- ${SA_1} [agent:sa_1:working]`, "the cause it has words for");
    meta.openFailed.where = [{ kind: "melted", provider: "m" }];
    assert.doesNotThrow(() => open.lines("c1"));
    meta.openFailed.where = onM([]).where;
    const also = open.also("c1", new Set(["sa_3"]));
    assert.match(also, /sub-agent sa_1 \("Audit the cache"\): still working; it works on m, where your last turn failed/, also);
    assert.doesNotMatch(also, /of yours was at work|of your task graph/, "the failure's own lines, nothing to do");
  });

  // (fails before: yes — a coding agent's turn ends after its failure is kept: a turn whose start said a list, which then
  // failed, let go of its own failure as it ended)
  test("the turn that failed keeps its failure through its own end, whatever its start said; the next turn's start says it", () => {
    const { meta, open } = rig();
    open.begin("c1");
    open.failed("c1", { said: "usage limit", where: onM([]).where });
    open.ended("c1", true);
    open.over("c1");
    assert.ok(meta.openFailed, "kept for the next start");
    open.begin("c1");
    assert.equal(open.due("c1")?.why, "failed");
    open.ended("c1", true);
    open.over("c1");
    assert.equal(meta.openFailed, undefined, "heard");
  });
});

describe("through the app", () => {
  const CHILD = "You are a sub-agent run by Filament";
  /** The words at which the route's first agent's plan runs out (the fake's FAKE_ACP_SPENT_ON). */
  const WALLED = "~walled";
  /** @param {any} m */
  const textOf = (m) => (typeof m?.content === "string" ? m.content : (m?.content || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => b.text).join("\n"));
  /** @type {string} */ let folder;
  /** @type {any} */ let up;
  /** @type {any} */ let shim;
  let limited = false;
  let tripped = false;
  /** The round after a launch meets the account's limit, once: its turn fails, its sub-agent works on. */
  let tripOnce = false;
  /** @type {() => void} */
  let release = () => {};
  const childWaits = new Promise((r) => (release = () => r(undefined)));
  const LIMIT = () => ({ status: 429, json: { type: "error", error: { type: "rate_limit_error", message: `Claude AI usage limit reached|${Math.floor(Date.now() / 1000) + 3600}` } } });
  before(async () => {
    folder = mkdtempSync(join(tmpdir(), "filament-failed-subs-"));
    // A port something listened on and let go: a call there is refused.
    const closedPort = await new Promise((resolve) => {
      const s = createServer();
      s.listen(0, "127.0.0.1", () => {
        const { port } = /** @type {import("node:net").AddressInfo} */ (s.address());
        s.close(() => resolve(port));
      });
    });
    up = await fakeUpstream(async (/** @type {any} */ call) => {
      const messages = call.body?.messages || [];
      const blocks = (/** @type {any[]} */ b, stop = "end_turn") => anthropicReply("", { model: call.body?.model || "m-1", stop, blocks: b, usage: { input_tokens: 5, output_tokens: 3 } });
      const last = messages.at(-1);
      const answered = Array.isArray(last?.content) && last.content.some((/** @type {any} */ b) => b?.type === "tool_result");
      // A model this account may not use, at a route's backup: refused in the provider's words.
      if (String(call.body?.model || "").startsWith("refused-")) return { status: 404, json: { type: "error", error: { type: "not_found_error", message: `model ${call.body.model} is not available to your account` } } };
      // A model whose reply, answered 200, says the provider is overloaded inside its stream: as it opens, or after its
      // first words.
      if (String(call.body?.model || "").startsWith("streamerr-")) {
        const overloaded = { event: "error", data: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } };
        const words = [
          { event: "message_start", data: { type: "message_start", message: { id: "msg_se", type: "message", role: "assistant", model: call.body.model, content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 0 } } } },
          { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
          { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Partly" } } },
        ];
        return { sse: String(call.body.model).endsWith("opens") ? [overloaded] : [...words, overloaded] };
      }
      if (JSON.stringify(call.body?.system ?? "").includes(CHILD)) {
        await childWaits;
        return blocks([{ type: "text", text: "CHILD REPORT" }]);
      }
      if (limited) return LIMIT();
      if (/launch (it|again)/.test(textOf(last)) && !answered) return blocks([{ type: "tool_use", id: "toolu_a1", name: "agent", input: { run_in_background: true, description: "Audit the cache", prompt: "audit the cache" } }], "tool_use");
      if (answered && tripOnce) {
        tripOnce = false;
        return LIMIT();
      }
      // The round after the launch meets the account's limit.
      if (answered && !tripped) {
        tripped = limited = true;
        return LIMIT();
      }
      return blocks([{ type: "text", text: "GOING ON" }]);
    });
    /** A coding agent, as the fake plays Claude's adapter. @param {string} id @param {Record<string, string>} [env] */
    const agent = (id, env = {}) => ({ id, name: id, type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_AUTH: "max", FAKE_ACP_LOG: join(folder, `${id}-prompts.jsonl`), ...env }, cwdDefault: folder, permissions: "allow-all", hints: false } });
    const spent = { FAKE_ACP_SPENT: "1" };
    shim = await startApp({
      memory: true,
      configure: (/** @type {any} */ cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "m2", name: "m2", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "m3", name: "m3", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "m4", name: "m4", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "m5", name: "m5", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "m6", name: "m6", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "m7", name: "m7", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          // Nothing listens there.
          { id: "gone", name: "gone", type: "anthropic", baseUrl: `http://127.0.0.1:${closedPort}`, apiKey: "s", enabled: true },
          { id: "gone2", name: "gone2", type: "anthropic", baseUrl: `http://127.0.0.1:${closedPort}`, apiKey: "s", enabled: true },
          { id: "m8", name: "m8", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          agent("first", { FAKE_ACP_SPENT_ON: WALLED }),
          agent("thinker", { FAKE_ACP_SPENT_ON: WALLED }),
          agent("served"),
          agent("spent2", spent),
          agent("spent3", spent),
          agent("spent4", spent),
          agent("spent5", spent),
          agent("spent6", spent),
          agent("spent7", spent),
          ...["spent8", "spent9", "spent10", "spent11", "spent12", "spent13", "spent14", "spent15", "spent16", "spent17", "spent18", "spent19", "spent20"].map((id) => agent(id, spent)),
          // A backup whose session opens slowly: the turn waits between the agent that handed it on and this one's run.
          agent("slownew", { FAKE_ACP_SLOW_NEW_MS: "1500" }),
          // A backup gone at its start, as its session would open.
          agent("deadstart", { FAKE_ACP_NEW_CRASH: "1" }),
          // Spent ones that act before the wall with no call of it said, each in its own way (the fake's `~writefirst`,
          // `~termfirst`, `~ownfirst`, `~oddfirst`); and one whose session a fork weighs a note in while it waits at its
          // gate, the fork's verdict never coming.
          ...["spent21", "spent22", "spent23", "spent24"].map((id) => agent(id, spent)),
          agent("spent25", { ...spent, FAKE_ACP_SPENT_GATE: join(folder, "spent25-gate"), FAKE_ACP_SESSION_CAPS: "resume,close,fork,delete", FAKE_ACP_WEIGH_GATE: join(folder, "no-verdict") }),
          // A spent one that sends a kind ACP's schema has, not drawn yet (the fake's `~planfirst`): no act.
          agent("spent26", spent),
        ];
        cfg.routes = [
          { match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          // An agent whose plan runs out at a word, with a backup that serves; a spent one alone; two spent, one after
          // the other; a spent one whose backup is a provider's model this account may not use.
          { match: "backed/*", upstream: "first", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "thought/*", upstream: "thinker", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "alone/*", upstream: "spent2", upstreamModel: "{1}", enabled: true },
          { match: "both/*", upstream: "spent3", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "spent4", upstreamModel: "{1}" }] },
          { match: "plain/*", upstream: "spent5", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "m2", upstreamModel: "refused-{1}" }] },
          // Spent ones whose backup is a provider's model that says an error inside the 200 it answers.
          { match: "se/*", upstream: "spent6", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "m5", upstreamModel: "streamerr-{1}" }] },
          { match: "se2/*", upstream: "spent7", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "m6", upstreamModel: "streamerr-{1}" }] },
          // Streamed turns, each on spent agents of its own: a backup agent that serves (as a sender reads the turn, and as
          // its page does), a provider's model whose stream says an error after its words, a second spent agent, a model
          // this account may not use, a provider out of reach.
          { match: "sb/*", upstream: "spent8", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "sh/*", upstream: "spent9", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "ss/*", upstream: "spent10", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "m7", upstreamModel: "streamerr-{1}" }] },
          { match: "sf/*", upstream: "spent11", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "spent12", upstreamModel: "{1}" }] },
          { match: "sr/*", upstream: "spent13", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "m2", upstreamModel: "refused-{1}" }] },
          { match: "sg/*", upstream: "spent14", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "gone2", upstreamModel: "{1}" }] },
          // A spent agent that read a file first, one that said a notice first, one that thought first — each with a backup
          // agent; one whose backup's session opens slowly; one whose backup is a provider's model.
          { match: "sc/*", upstream: "spent15", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "sn/*", upstream: "spent16", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "st/*", upstream: "spent19", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "sp/*", upstream: "spent17", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "slownew", upstreamModel: "{1}" }] },
          { match: "sa/*", upstream: "spent18", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "m8", upstreamModel: "streamerr-{1}" }] },
          { match: "sd/*", upstream: "spent20", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "deadstart", upstreamModel: "{1}" }] },
          // Those that act unsaid before the wall, and the one a fork weighs a note in, each with a backup agent.
          { match: "wr/*", upstream: "spent21", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "tm/*", upstream: "spent22", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "ow/*", upstream: "spent23", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "od/*", upstream: "spent24", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "wf/*", upstream: "spent25", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          { match: "pu/*", upstream: "spent26", upstreamModel: "{1}", enabled: true, fallbacks: [{ upstream: "served", upstreamModel: "{1}" }] },
          // Filament's loop on a provider's model this account may not use, its backup m.
          { match: "lf-*", upstream: "m2", upstreamModel: "refused-{model}", enabled: true, fallbacks: [{ upstream: "m", upstreamModel: "{model}" }] },
          // And one whose backup is out of reach; and one whose backup is another model at the same provider.
          { match: "gone-*", upstream: "m2", upstreamModel: "refused-{model}", enabled: true, fallbacks: [{ upstream: "gone", upstreamModel: "{model}" }] },
          { match: "tw-*", upstream: "m2", upstreamModel: "refused-{model}", enabled: true, fallbacks: [{ upstream: "m2", upstreamModel: "{model}" }] },
          // And one whose first model is refused at a provider of its own, its backup another's.
          { match: "sw-*", upstream: "m3", upstreamModel: "refused-{model}", enabled: true, fallbacks: [{ upstream: "m4", upstreamModel: "{model}" }] },
        ];
        // A route's backups are tried (failover, off unless switched on).
        cfg.rules.resilience = { ...cfg.rules.resilience, failover: true };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [folder], readerModel: "" };
        cfg.memory.autopilot = { enabled: false };
      },
    });
  });
  after(async () => {
    release();
    await shim.stop();
    await up.close();
    await removeDirs(folder);
  });
  /** @param {string} id */
  const at = (id) => `/api/sessions/${encodeURIComponent(id)}`;
  /**
   * A chat whose Filament's loop launched a background sub-agent, which works on: the turn that launched it failed on
   * the limit — a turn waits for what it launched in the background —, and the next, which heard it, went on.
   */
  const launched = async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    tripOnce = true;
    const r = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "launch again", stream: false } });
    assert.equal(r.status, 502, await r.clone().text());
    const subs = (await (await shim.api(`${at(id)}/subagents`)).json()).subagents;
    assert.deepEqual(subs.map((/** @type {any} */ x) => x.status), ["running"]);
    const on = await until(async () => {
      const t = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "go on", stream: false } });
      return t.status === 409 ? null : t;
    }, "the chat to take the message", { timeoutMs: 30_000 });
    assert.equal(on.status, 200, await on.clone().text());
    assert.equal(keptOf(id), null, "the loop's failure, heard");
    return { id, sa: String(subs[0].id) };
  };
  /** A turn of the chat's on `model`. @param {string} id @param {string} model @param {string} [content] */
  const onAgent = (id, model, content = `go on with ${model}`) => shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: false, settingsPatch: { model: { name: model } }, sendAsIs: true } });
  const open = () => /** @type {any} */ (shim.app).stillOpen;
  const keptOf = (/** @type {string} */ id) => /** @type {any} */ (shim.app).memory.archive.metaOf(id, ["openFailed"])?.openFailed ?? null;
  /**
   * A streamed turn of the chat's on `model`, as a sender other than its page reads it, or as its page does, its run's
   * events beside the reply (`runEvents`): its head, and each frame's data in order (a comment line as `{ comment }`).
   * `content`: the message's words; `onFrame`: each frame as it comes, with the request's id.
   * @param {string} id @param {string} model
   * @param {{ runEvents?: boolean, content?: string, onFrame?: (frame: any, requestId: string) => void }} [o]
   */
  const streamed = async (id, model, { runEvents = false, content = `go on with ${model}`, onFrame = () => {} } = {}) => {
    const r = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: true, ...(runEvents ? { runEvents: true } : {}), settingsPatch: { model: { name: model } }, sendAsIs: true } });
    const requestId = String(r.headers.get("x-filament-request-id") || "");
    /** @param {string} x */
    const frameOf = (x) => {
      const data = x.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
      try {
        return JSON.parse(data);
      } catch {
        return { comment: x };
      }
    };
    let text = "";
    let rest = "";
    /** @type {any[]} */
    const frames = [];
    const reader = /** @type {ReadableStream<Uint8Array>} */ (r.body).getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      const s = done ? dec.decode() : dec.decode(value, { stream: true });
      text += s;
      const parts = (rest + s).split(/\n\n+/);
      rest = done ? "" : /** @type {string} */ (parts.pop());
      for (const x of parts.filter((p) => p.trim())) {
        const f = frameOf(x);
        frames.push(f);
        onFrame(f, requestId);
      }
      if (done) break;
    }
    return { r, text, frames, id: requestId };
  };
  /** The frames of a type. @param {any[]} frames @param {string} type */
  const ofType = (frames, type) => frames.filter((x) => x?.type === type);
  /** Where a kept failed turn says it failed: each place's cause, provider, model and the name sent there. @param {any} kept */
  const whereOf = (kept) => kept?.where?.map((/** @type {any} */ w) => [w.kind, w.provider, w.model, w.sent]);
  /** The prompts an agent was sent, in their order. @param {string} agent @returns {string[]} */
  const promptsOf = (agent) => (existsSync(join(folder, `${agent}-prompts.jsonl`)) ? readFileSync(join(folder, `${agent}-prompts.jsonl`), "utf8").trim().split("\n").filter(Boolean).map((l) => String(JSON.parse(l).text || "")) : []);

  // (fails before: yes — the reproduction's "runs": the resumed request held "Launched sub-agent … 1 running", then
  // "[this turn failed: … usage limit …]", and nothing of where the sub-agent stood)
  test("Filament's loop fails on a usage limit with a background sub-agent at work: the person's next message hears it still works on that provider", async () => {
    const s = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } });
    const id = String((await s.json()).id);
    const failed = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "launch it", stream: false } });
    assert.equal(failed.status, 502, await failed.clone().text());
    const subs = (await (await shim.api(`${at(id)}/subagents`)).json()).subagents;
    assert.deepEqual(subs.map((/** @type {any} */ x) => x.status), ["running"]);
    const sa = String(subs[0].id);
    limited = false;
    const mark = up.received.length;
    const r = await until(async () => {
      const t = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "the limit reset: go on", stream: false } });
      return t.status === 409 ? null : t;
    }, "the chat to take the message", { timeoutMs: 30_000 });
    assert.equal(r.status, 200, await r.clone().text());
    const asked = up.received.slice(mark).find((/** @type {any} */ c) => !JSON.stringify(c.body?.system ?? "").includes(CHILD));
    const said = textOf(asked?.body?.messages?.at(-1));
    assert.match(said, /^the limit reset: go on\n\[Filament: Your last turn failed while sub-agents of yours were at work: where each stands now is in this list/);
    assert.match(said, /\n<open>\n- your last turn failed — round 2's model call to m-1 at m failed: Claude AI usage limit reached\|\d+ \(HTTP 429\) — while a sub-agent of yours was at work \[failed:\d+\]\n/);
    assert.ok(said.includes(`\n- sub-agent ${sa} ("Audit the cache"): still working; it works on m, where your last turn failed — ${OUT} — and may stop on the same; its report comes to you [agent:${sa}:working]\n`), said);
  });

  // (fails before: yes — the loop's failed turn named the provider whose word ended it alone)
  test("Filament's loop whose route's backup fails on a usage limit after its first provider refused it says where each failed", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "lf-1" } })).json()).id);
    tripOnce = true;
    const r = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "launch again", stream: false } });
    assert.equal(r.status, 502, await r.clone().text());
    const kept = keptOf(id);
    assert.equal(kept?.agents?.length, 1, JSON.stringify(kept));
    assert.deepEqual(kept?.where?.map((/** @type {any} */ w) => [w.kind, w.provider, w.model, w.sent ?? null]), [["model", "m2", "lf-1", "refused-lf-1"], ["out", "m", "lf-1", "lf-1"]], JSON.stringify(kept));
  });

  // (fails before: yes — the review of t-loop-failover-where: the route's last candidate, out of reach, was told as one
  // that failed before the provider the reply names, itself)
  test("a call of Filament's own hears each candidate that failed before the next was asked; the last, which its reply names, is none of them", async () => {
    const call = createInternalCall({ config: () => ({ server: {} }), log: () => {}, selfBase: () => shim.url });
    const r = await call({ body: { model: "gone-1", max_tokens: 16, messages: [{ role: "user", content: "hello" }] } });
    assert.deepEqual([r.ok, r.upstream, r.sent], [false, "gone", "gone-1"], JSON.stringify(r));
    assert.deepEqual(r.failedBefore?.map((w) => [w.kind, w.provider, w.sent ?? null]), [["model", "m2", "refused-gone-1"]], JSON.stringify(r));
  });

  // (fails before: yes — the review of 11-28: the agent's failure was kept before its route's backup took the turn, so
  // the turn the backup served was told, after, that it had failed; and, under load, the backup's newest prompt was the
  // `/usage` that read its plan after the turn, taken for the turn's own)
  test("a coding agent's turn its route's backup served after it failed is no failed turn", async () => {
    const { id } = await launched();
    const moved = await onAgent(id, "backed/sonnet");
    assert.equal(moved.status, 200, await moved.clone().text());
    assert.equal((await shim.record(String(moved.headers.get("x-filament-request-id"))))?.upstream, "first", "the chat's agent served the move");
    const r = await onAgent(id, "backed/sonnet", `${WALLED}: go on`);
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal((await shim.record(String(r.headers.get("x-filament-request-id"))))?.upstream, "served", "its plan ran out: the backup served it");
    // The prompt that carried the turn's words, wherever it stands in the agent's log: Filament reads a Claude login's
    // plan with a prompt of its own while and after a turn (acp/bridge.js `/usage`), which the log can hold after it.
    const told = promptsOf("served").findLast((p) => p.includes(`${WALLED}: go on`)) || "";
    assert.ok(told, promptsOf("served").join("\n---\n"));
    // Its first agent's failure, which the backup took the turn from, is no failure of the turn's.
    assert.doesNotMatch(told, /5-hour limit/, "the turn it serves failed nowhere");
    assert.equal(keptOf(id), null, "nothing kept of a failure");
    assert.notEqual(open().due(id)?.why, "failed");
  });

  // (fails before: yes — the first agent's end marked what its prompt carried as heard, so the backup's new session, which
  // took the turn, was told nothing of it)
  test("a route's backup that takes the turn from an agent that failed before its output hears what that agent was told", async () => {
    // A sub-agent Filament's loop launched works on; the chat moves to an agent's route, whose first agent serves it.
    const { id, sa } = await launched();
    const moved = await onAgent(id, "thought/sonnet");
    assert.equal(moved.status, 200, await moved.clone().text());
    assert.equal((await shim.record(String(moved.headers.get("x-filament-request-id"))))?.upstream, "thinker");
    // The chat's agent compacted its own context, and nothing said what is open since: its next turn's start says it.
    open().lost(id);
    assert.equal(open().due(id)?.why, "lost");
    // Its first agent is at work on the prompt that carries the list, and meets its plan's wall before any output.
    const r = await onAgent(id, "thought/sonnet", `${WALLED} ~thinkfirst: go on`);
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal((await shim.record(String(r.headers.get("x-filament-request-id"))))?.upstream, "served", "its backup served it");
    /**
     * The whole of the newest prompt an agent was sent with the turn's words: a walled agent is asked its plan's usage
     * after (acp/bridge.js `/usage`), a prompt of its own. @param {string} agent
     */
    const sentTo = (agent) =>
      String(
        readFileSync(join(folder, `${agent}-prompts.jsonl`), "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l || "{}"))
          .findLast((p) => String(p.text ?? "").includes(`${WALLED} ~thinkfirst: go on`))?.prompt ?? "",
      );
    assert.ok(sentTo("thinker").includes(`- sub-agent ${sa} ("Audit the cache"): still working`), sentTo("thinker"));
    assert.ok(sentTo("served").includes(`- sub-agent ${sa} ("Audit the cache"): still working`), sentTo("served"));
    // The backup heard it: the chat keeps the list as heard.
    assert.equal(open().due(id), null);
  });

  test("one that failed with no backup to serve it is kept, said where it failed; a route whose agents all failed says each", async () => {
    const alone = await launched();
    const r = await onAgent(alone.id, "alone/sonnet");
    assert.notEqual(r.status, 200, await r.clone().text());
    const kept = keptOf(alone.id);
    assert.deepEqual([kept?.agents, kept?.where?.map((/** @type {any} */ w) => [w.kind, w.provider, w.model, w.sent])], [[alone.sa], [["out", "spent2", "alone/sonnet", "sonnet"]]], JSON.stringify(kept));
    // Its sub-agent works on m, not where the turn failed: nothing of it ties to the list.
    assert.equal(open().due(alone.id), null);
    const both = await launched();
    const b = await onAgent(both.id, "both/sonnet");
    assert.notEqual(b.status, 200, await b.clone().text());
    assert.deepEqual(keptOf(both.id)?.where?.map((/** @type {any} */ w) => w.provider), ["spent3", "spent4"], JSON.stringify(keptOf(both.id)));
  });

  // (fails before: yes — a turn whose route ended on a provider's model kept nothing, and a provider's failure before an
  // agent was not said where the agent's turn failed)
  test("a route that ends on a provider's model after its agent failed before its output keeps the failed turn, said where each failed", async () => {
    const { id, sa } = await launched();
    // Its agent's plan is spent: its backup, a provider's model, refuses this account the model.
    const r = await onAgent(id, "plain/sonnet");
    assert.equal(r.status, 404, await r.clone().text());
    assert.deepEqual([keptOf(id)?.agents, whereOf(keptOf(id))], [[sa], [["out", "spent5", "plain/sonnet", "sonnet"], ["model", "m2", "plain/sonnet", "refused-sonnet"]]], JSON.stringify(keptOf(id)));
    // The agent its plan holds goes last now: the provider's model fails first, and the agent's failure says both.
    const again = await onAgent(id, "plain/sonnet", "go on, again");
    assert.notEqual(again.status, 200, await again.clone().text());
    assert.equal((await shim.record(String(again.headers.get("x-filament-request-id"))))?.upstream, "spent5", "the agent was asked last");
    assert.deepEqual(whereOf(keptOf(id)), [["model", "m2", "plain/sonnet", "refused-sonnet"], ["out", "spent5", "plain/sonnet", "sonnet"]], JSON.stringify(keptOf(id)));
  });

  // (fails before: yes — the review of t-failover-heard: a route's API backup whose reply answered 200 and said an error
  // in its stream named no cause, so the failed turn was said where its agent failed alone)
  test("a route whose API backup's reply opens with an error inside its 200 after its agent failed keeps the turn, said where each failed", async () => {
    const { id, sa } = await launched();
    const r = await onAgent(id, "se/opens");
    assert.notEqual(r.status, 200, await r.clone().text());
    assert.equal((await shim.record(String(r.headers.get("x-filament-request-id"))))?.upstream, "m5", "its backup answered");
    assert.deepEqual([keptOf(id)?.agents, whereOf(keptOf(id))], [[sa], [["out", "spent6", "se/opens", "opens"], ["busy", "m5", "se/opens", "streamerr-opens"]]], JSON.stringify(keptOf(id)));
  });

  // (fails before: yes — the review of t-stream-cause: an error a 200 stream said after its first words was the reply's,
  // its cause never read)
  test("a route whose API backup's reply says an error after its first words keeps the turn, said where each failed", async () => {
    const { id, sa } = await launched();
    const r = await onAgent(id, "se2/later");
    assert.notEqual(r.status, 200, await r.clone().text());
    assert.equal((await shim.record(String(r.headers.get("x-filament-request-id"))))?.upstream, "m6", "its backup answered");
    assert.deepEqual([keptOf(id)?.agents, whereOf(keptOf(id))], [[sa], [["out", "spent7", "se2/later", "later"], ["busy", "m6", "se2/later", "streamerr-later"]]], JSON.stringify(keptOf(id)));
  });

  // (fails before: yes — a streamed chat turn's head went out at its run's start with the message's start, and its pings
  // started the message too, so its agent that failed before its output handed the turn to no backup)
  test("a streamed chat turn whose agent fails before its output goes on to its route's backup agent, in the same stream", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    const t = await streamed(id, "sb/sonnet");
    assert.equal(t.r.status, 200, t.text);
    assert.ok(t.id, "the head names the request from the run's start");
    assert.equal((await shim.record(t.id))?.upstream, "served", t.text);
    assert.equal(ofType(t.frames, "message_start").length, 1, `one message: ${t.text}`);
    assert.deepEqual(ofType(t.frames, "error"), [], t.text);
    assert.ok(ofType(t.frames, "content_block_delta").some((x) => x.delta?.text), t.text);
    assert.doesNotMatch(t.text, /spent8 failed/, "the agent that handed the turn on says nothing in it");
    assert.equal(ofType(t.frames, "message_stop").length, 1, t.text);
  });

  // (fails before: yes — the same, on the page's own turn, whose reply carries its run's events; and, before the run was
  // held open, the first agent's run ended at the hand-on, so the page's follow and the run's stop ended with it)
  test("a page's streamed turn whose agent fails before its output goes on to its backup in the same run: each event carried once, the hand-on said, one run-end", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    const t = await streamed(id, "sh/sonnet", { runEvents: true });
    assert.equal(t.r.status, 200, t.text);
    assert.equal(t.r.headers.get("x-filament-run-events"), "1");
    assert.equal(t.r.headers.get("x-filament-upstream"), null, "a head out before the message names no upstream while a backup may answer");
    assert.equal((await shim.record(t.id))?.upstream, "served", t.text);
    assert.equal(ofType(t.frames, "message_start").length, 1, t.text);
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    const types = JSON.stringify(run.map((e) => e.type));
    const ns = run.map((e) => e.n);
    assert.deepEqual(ns, [...new Set(ns)].sort((a, b) => a - b), `each of the run's events once, in its order: ${ns}`);
    // The first agent's end is said as handed on, and the backup's run-start takes the run up: one run-end, the last.
    const starts = run.flatMap((e, i) => (e.type === "run-start" ? [i] : []));
    assert.deepEqual(starts.map((i) => run[i].meta?.upstream), ["spent9", "served"], types);
    const handed = run.findIndex((e) => e.type === "handed-on");
    assert.ok(handed > starts[0] && handed < starts[1], types);
    assert.deepEqual([run[handed].upstream, run[handed].agent], ["spent9", "spent9"], JSON.stringify(run[handed]));
    assert.match(String(run[handed].error), /5-hour limit/, JSON.stringify(run[handed]));
    assert.deepEqual(run.filter((e) => e.type === "run-end").map((e) => e.status), ["done"], types);
    assert.equal(run.at(-1)?.type, "run-end", types);
  });

  // (fails before: no — no streamed turn handed on before; this holds that one whose agent acted, a read here, never
  // does: the backup would answer without what the first had done, and the page's turn would show the call under it)
  test("a page's streamed turn whose agent made a call before it failed goes to no backup: the call stands in the turn, which fails", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    const t = await streamed(id, "sc/sonnet", { runEvents: true, content: "~callfirst read it then go on (callfirst-mark)" });
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, "spent15", t.text);
    assert.equal(ofType(t.frames, "error").length, 1, t.text);
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    assert.ok(run.some((e) => e.type === "tool-start"), JSON.stringify(run.map((e) => e.type)));
    assert.deepEqual([run.filter((e) => e.type === "run-start").length, run.filter((e) => e.type === "handed-on").length], [1, 0], JSON.stringify(run.map((e) => e.type)));
    assert.ok(!promptsOf("served").some((p) => p.includes("callfirst-mark")), "the backup was never asked");
  });

  /**
   * A page's streamed turn whose agent acted before it failed, its words marked `mark`: it fails on that agent, which
   * handed it on to no backup — none was asked. @param {Awaited<ReturnType<typeof streamed>>} t @param {string} upstream
   * @param {string} mark
   */
  const keptFromBackup = async (t, upstream, mark) => {
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, upstream, t.text);
    assert.equal(ofType(t.frames, "error").length, 1, t.text);
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    assert.deepEqual([run.filter((e) => e.type === "run-start").length, run.filter((e) => e.type === "handed-on").length], [1, 0], JSON.stringify(run.map((e) => e.type)));
    assert.ok(!promptsOf("served").some((p) => p.includes(mark)), "the backup was never asked");
  };
  /** A new chat in the folder, on m-1. @param {Record<string, unknown>} [settings] */
  const newChat = async (settings) => String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1", ...(settings ? { settings } : {}) } })).json()).id);

  // (fails before: yes — a write Filament served the agent was a note for the record, no act: with no call of it said,
  // the turn went on to its backup, which would write again)
  test("a page's streamed turn whose agent had Filament write a file before it failed, no call of it said, goes to no backup", async () => {
    const t = await streamed(await newChat(), "wr/sonnet", { runEvents: true, content: "~writefirst then go on (writefirst-mark)" });
    assert.equal(readFileSync(join(folder, "spent-wrote.txt"), "utf8"), "written before the wall\n", "the write was served");
    await keptFromBackup(t, "spent21", "writefirst-mark");
  });

  // (fails before: yes — the same for a command Filament ran for the agent: a note, no act)
  test("a page's streamed turn whose agent had Filament run a command before it failed, no call of it said, goes to no backup", async () => {
    const t = await streamed(await newChat({ loop: { permissions: "auto" } }), "tm/sonnet", { runEvents: true, content: "~termfirst then go on (termfirst-mark)" });
    await keptFromBackup(t, "spent22", "termfirst-mark");
  });

  // (fails before: yes — a call of Filament's own tools counted only once the agent's word of it came, so one its agent
  // made before saying it, then failed, handed the turn on)
  test("a page's streamed turn whose agent called Filament's own tool before it failed, ahead of any word of the call, goes to no backup", async () => {
    const t = await streamed(await newChat(), "ow/sonnet", { runEvents: true, content: "~ownfirst then go on (ownfirst-mark)" });
    await keptFromBackup(t, "spent23", "ownfirst-mark");
  });

  // (fails before: yes — an update of a kind Filament does not draw was a note for the record alone, though it may be
  // the agent at work)
  test("a page's streamed turn whose agent sent an update of a kind Filament does not know before it failed goes to no backup", async () => {
    const t = await streamed(await newChat(), "od/sonnet", { runEvents: true, content: "~oddfirst then go on (oddfirst-mark)" });
    await keptFromBackup(t, "spent24", "oddfirst-mark");
  });

  // (fails before: yes — the weigher's close at the hand-on stopped the fork and left the note aside, which no read
  // takes: the backup never read it, and the run's end would have said it unread)
  test("a note a fork weighs aside as the agent hands its turn on goes on to the backup, aside no more, which reads it", async () => {
    const id = await newChat();
    /** @type {(requestId: string) => void} */
    let named = () => {};
    const runId = new Promise((/** @type {(requestId: string) => void} */ r) => (named = r));
    const turn = streamed(id, "wf/sonnet", { runEvents: true, content: "~weighfirst ~steerable go on", onFrame: (_f, requestId) => named(requestId) });
    const run = await runId;
    /** @returns {Promise<any[]>} */
    const events = async () => (await (await shim.api(`/api/runs/${encodeURIComponent(run)}/events?since=0&limit=5000`)).json()).events;
    await until(async () => (await events()).find((e) => e.type === "round-cache") || null, "the agent's model call, read from its cache");
    const sent = await shim.api(`/api/runs/${encodeURIComponent(run)}/steer`, { method: "POST", body: { kind: "note", text: "look at lib/ too", from: "chat", weigh: true } });
    assert.equal(sent.status, 200, await sent.clone().text());
    const note = String((await sent.json()).message.id);
    await until(async () => (await events()).find((e) => e.type === "steer-aside" && e.id === note && e.as === "weighing") || null, "the fork at work");
    // Its plan's wall: the agent fails, nothing done, while the fork still weighs.
    writeFileSync(join(folder, "spent25-gate"), "");
    await until(async () => (await events()).find((e) => e.type === "steer-read" && (e.ids || []).includes(note)) || null, "the backup to read the note", { timeoutMs: 15_000 }).catch(async (e) => {
      // A backup that never reads it works on: stopped, so its stream ends.
      await shim.api(`/api/runs/${encodeURIComponent(run)}/steer`, { method: "POST", body: { kind: "stop", text: "", from: "harness" } });
      await turn;
      throw e;
    });
    const t = await turn;
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, "served", t.text);
    assert.match(t.text, /heard:look at lib\/ too/, "the backup took the note into its turn");
    const said = ofType(t.frames, "filament_run").map((x) => x.event);
    const types = JSON.stringify(said.map((e) => e.type));
    assert.deepEqual(said.filter((e) => e.type === "run-start").map((e) => e.meta?.upstream), ["spent25", "served"], types);
    const handed = said.findIndex((e) => e.type === "handed-on");
    const back = said.findIndex((e) => e.type === "steer-aside" && e.id === note && e.as === "straight");
    assert.ok(handed >= 0 && back > handed, types);
    assert.equal(said[back].why, "the turn went on to its route's next agent before its fork weighed it");
    assert.ok(!said.some((e) => e.type === "steer-unread" && (e.ids || []).includes(note)), types);
  });

  // (fails before: yes — a notice of the agent's own was an act, so its backup was never asked)
  test("a streamed turn whose agent said a notice before it failed still goes on to its backup", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    const t = await streamed(id, "sn/sonnet", { runEvents: true, content: "~noticefirst then go on" });
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, "served", t.text);
    assert.equal(ofType(t.frames, "message_start").length, 1, t.text);
    assert.deepEqual(ofType(t.frames, "error"), [], t.text);
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    assert.equal(run.filter((e) => e.type === "handed-on").length, 1, JSON.stringify(run.map((e) => e.type)));
  });

  // (fails before: no — an undrawn kind was no act before; this holds that one ACP's schema has stays none now that a
  // kind outside it is one: an agent that sends ACP's plan_update would otherwise never hand a turn on)
  test("a streamed turn whose agent sent a kind ACP's schema has, not drawn yet, before it failed still goes on to its backup", async () => {
    const t = await streamed(await newChat(), "pu/sonnet", { runEvents: true, content: "~planfirst then go on (planfirst-mark)" });
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, "served", t.text);
    assert.deepEqual(ofType(t.frames, "error"), [], t.text);
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    assert.equal(run.filter((e) => e.type === "handed-on").length, 1, JSON.stringify(run.map((e) => e.type)));
    assert.ok(promptsOf("served").some((p) => p.includes("planfirst-mark")), "the backup was asked");
  });

  // (fails before: no — a thought that went out began the reply's message, before as now: this holds it)
  test("a streamed turn whose agent's thought went out before it failed ends on its failure: its message began", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    const t = await streamed(id, "st/sonnet", { content: "~thinkfirst then go on" });
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, "spent19", t.text);
    assert.equal(ofType(t.frames, "message_start").length, 1, t.text);
    assert.ok(ofType(t.frames, "content_block_delta").some((x) => x.delta?.thinking === "Looking first."), t.text);
    assert.equal(ofType(t.frames, "error").length, 1, t.text);
  });

  // (fails before: yes — the first agent's run ended at the hand-on, so a stop pressed before the backup's run began was
  // refused as one of an ended run, and the backup answered)
  test("a stop pressed as the turn goes on to its backup stops the backup's turn as its run takes it up", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    /** @type {Promise<Response> | null} */
    let stop = null;
    const t = await streamed(id, "sp/sonnet", {
      runEvents: true,
      onFrame: (f, requestId) => {
        if (f?.type === "filament_run" && f.event?.type === "handed-on" && !stop) stop = shim.api(`/api/runs/${encodeURIComponent(requestId)}/steer`, { method: "POST", body: { kind: "stop", text: "" } });
      },
    });
    assert.ok(stop, t.text);
    const stopped = await /** @type {Promise<Response>} */ (stop);
    assert.equal(stopped.status, 200, await stopped.clone().text());
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    const types = JSON.stringify(run.map((e) => e.type));
    assert.deepEqual(run.filter((e) => e.type === "run-start").map((e) => e.meta?.upstream), ["spent17", "slownew"], types);
    assert.deepEqual(run.filter((e) => e.type === "run-end").map((e) => e.status), ["stopped"], types);
    assert.ok(run.some((e) => e.type === "notice" && e.kind === "stop"), types);
  });

  // (fails before: yes — the run the first agent held open for its backup, which failed before its own run began, was
  // ended by nobody, and its live words were held for good)
  test("a page's streamed turn whose backup agent fails before its run begins ends the run held for it, its live words let go", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    // What the app holds of other turns — a sub-agent an earlier test left at work —: this turn's are let go of.
    const heldBefore = /** @type {any} */ (shim.app).liveWords.held();
    const t = await streamed(id, "sd/sonnet", { runEvents: true });
    assert.equal(t.r.status, 200, t.text);
    assert.equal(ofType(t.frames, "error").length, 1, t.text);
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    assert.deepEqual(run.filter((e) => e.type === "run-start").map((e) => e.meta?.upstream), ["spent20"], "the backup's run never began");
    assert.equal((await shim.record(t.id))?.upstream, "deadstart", t.text);
    const app = /** @type {any} */ (shim.app);
    assert.deepEqual([app.runs.getRun(t.id)?.status, app.runs.getRun(t.id)?.endedAt != null], ["error", true], JSON.stringify(app.runs.getRun(t.id)));
    await until(() => app.liveWords.held() === heldBefore || null, "the held run's live words to be let go");
  });

  // (fails before: yes — the streamed turn's message began at its run's start, so its agent handed it to no backup; a
  // provider's model takes no run up, so the run ends in the stream before its reply)
  test("a page's streamed turn whose backup is a provider's model carries the run's end before that model's reply", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    const t = await streamed(id, "sa/later", { runEvents: true });
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, "m8", t.text);
    const end = t.frames.findIndex((f) => f?.type === "filament_run" && f.event?.type === "run-end");
    const message = t.frames.findIndex((f) => f?.type === "message_start");
    assert.ok(end >= 0 && message > end, t.text);
    assert.equal(t.frames[end].event.status, "error", t.text);
    const run = ofType(t.frames, "filament_run").map((x) => x.event);
    assert.equal(run.filter((e) => e.type === "handed-on").length, 0, JSON.stringify(run.map((e) => e.type)));
  });

  // (fails before: yes — the same: the API backup was never asked)
  test("a streamed turn whose agent fails before its output goes on to its API backup in the same stream, its in-stream error kept where it failed", async () => {
    const { id, sa } = await launched();
    const t = await streamed(id, "ss/later");
    assert.equal(t.r.status, 200, t.text);
    assert.equal((await shim.record(t.id))?.upstream, "m7", t.text);
    assert.equal(ofType(t.frames, "message_start").length, 1, `the backup's message alone: ${t.text}`);
    assert.ok(ofType(t.frames, "content_block_delta").some((x) => x.delta?.text === "Partly"), t.text);
    assert.equal(ofType(t.frames, "error").length, 1, t.text);
    assert.deepEqual([keptOf(id)?.agents, whereOf(keptOf(id))], [[sa], [["out", "spent10", "ss/later", "later"], ["busy", "m7", "ss/later", "streamerr-later"]]], JSON.stringify(keptOf(id)));
  });

  // (fails before: yes — the same: no backup was asked, and the stream ended on the first agent's failure)
  test("a streamed turn whose route's candidates all fail after the head went out ends the stream on the last one's failure", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "m-1" } })).json()).id);
    // Its backup agent fails too: its failure ends the stream.
    const agents = await streamed(id, "sf/sonnet");
    assert.equal(agents.r.status, 200, agents.text);
    assert.doesNotMatch(agents.text, /spent11 failed/, agents.text);
    assert.match(agents.text, /spent12 failed/, agents.text);
    assert.equal(ofType(agents.frames, "error").length, 1, agents.text);
    // Its backup, a provider's model, refuses this account the model: the refusal's words end the stream, the record
    // closing on the 200 its client got.
    const refused = await streamed(id, "sr/sonnet");
    assert.equal(refused.r.status, 200, refused.text);
    assert.deepEqual(ofType(refused.frames, "message_start"), [], refused.text);
    assert.match(String(ofType(refused.frames, "error")[0]?.error?.message), /^m2 answered HTTP 404: model refused-sonnet is not available to your account/, refused.text);
    const rr = await shim.record(refused.id);
    assert.deepEqual([rr?.upstream, rr?.status, rr?.httpStatus], ["m2", "error", 200], JSON.stringify(rr));
    // Its backup is out of reach: the failure no candidate answered ends the stream.
    const gone = await streamed(id, "sg/sonnet");
    assert.equal(gone.r.status, 200, gone.text);
    assert.equal(ofType(gone.frames, "error").length, 1, gone.text);
    assert.match(String(ofType(gone.frames, "error")[0]?.error?.message), /gone2/, gone.text);
    const gr = await shim.record(gone.id);
    assert.deepEqual([gr?.status, gr?.httpStatus], ["error", 200], JSON.stringify(gr));
  });

  // (fails before: yes — a sub-agent at work was said where its model's route lands first, never where its calls go: one
  // its route's backup served ran at m3 by its word, and a turn that failed at m4 named it nowhere)
  test("a sub-agent at work on its route's backup is said there where the chat's turn fails", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "sw-1" } })).json()).id);
    tripOnce = true;
    const failed = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "launch again", stream: false } });
    assert.equal(failed.status, 502, await failed.clone().text());
    const sa = String((await (await shim.api(`${at(id)}/subagents`)).json()).subagents[0]?.id);
    // Its first model is refused it at m3: its calls go to m4.
    /** @returns {Promise<any>} */
    const seen = async () => (await (await shim.api(`${at(id)}/subagents`)).json()).subagents.find((/** @type {any} */ x) => x.id === sa);
    const on = await until(async () => ((await seen())?.upstream === "m4" ? seen() : null), "the sub-agent's calls to go to m4", { timeoutMs: 10_000 }).catch(async () => seen());
    assert.deepEqual([on?.status, on?.upstream, on?.provider, on?.upstreamModel], ["running", "m4", "m4", "sw-1"], JSON.stringify(on));
    const mark = up.received.length;
    const r = await until(async () => {
      const t = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "go on", stream: false } });
      return t.status === 409 ? null : t;
    }, "the chat to take the message", { timeoutMs: 30_000 });
    assert.equal(r.status, 200, await r.clone().text());
    const asked = up.received.slice(mark).find((/** @type {any} */ c) => c.body?.model === "sw-1" && !JSON.stringify(c.body?.system ?? "").includes(CHILD));
    const said = textOf(asked?.body?.messages?.at(-1));
    assert.ok(said.includes(`\n- sub-agent ${sa} ("Audit the cache"): still working; it works on m4, where your last turn failed — m4 says this account's allowance is used up — and may stop on the same; its report comes to you [agent:${sa}:working]\n`), said);
  });

  // Last: its usage limit walls m2, which the tests above ask.
  // (fails before: yes — the review of t-loop-failover-where: the provider whose word ended the loop's turn was named by
  // the model its route's first candidate sends there, never the one its backup sent)
  test("Filament's loop whose route's backup is another model at the same provider names the model the backup sent where it failed", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "tw-1" } })).json()).id);
    tripOnce = true;
    const r = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "launch again", stream: false } });
    assert.equal(r.status, 502, await r.clone().text());
    const kept = keptOf(id);
    assert.equal(kept?.agents?.length, 1, JSON.stringify(kept));
    assert.deepEqual(kept?.where?.map((/** @type {any} */ w) => [w.kind, w.provider, w.model, w.sent ?? null]), [["model", "m2", "tw-1", "refused-tw-1"], ["out", "m2", "tw-1", "tw-1"]], JSON.stringify(kept));
  });
});
