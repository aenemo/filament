// @ts-check
// Filament's own loop on the tool gateway (s6 g-native): the door finds, loads and calls every tool of a chat's server
// whole under its own name, mcp__<server>__<tool>; a core server's tools are declared as the request's provider takes
// them (core/tool-limits.js `requestToolLimits`, through core/tool-shape.js): a name it takes, two that would meet as one
// each with a name of its own, a call by it mapped back to the tool's own, and on OpenAI's wire no more than its 128
// tools, the rest left to the door — never a refused request, never a tool reached no way.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { removeDirs } from "./helpers/wait.js";
import { startApp, fakeUpstream, anthropicReply, openaiReply } from "./helpers/app.js";
import { OPENAI_TOOLS_MAX, requestToolLimits } from "../src/core/tool-limits.js";
import { shapeTools } from "../src/core/tool-shape.js";
import { MCP_DOOR, doorIndex, namesBack, resolveTool, unwrapDoor } from "../src/core/mcp-door.js";
import { routeWires } from "../src/core/model-caps.js";
import { spaceNames, toolNameFor } from "../src/adapters/tools/mcp-client.js";
import { ruleFor } from "../src/app/agent/rules.js";
import { hooksFor } from "../src/app/agent/hooks.js";
import { pressStandIn } from "../src/app/agent/space-dashboard.js";
import { ruleProblem } from "../src/services/session-settings.js";
import { DOTTED, LONG_WORDS, LONG_WORDS_TEXT } from "./fixtures/mcp-bulk-server.mjs";
import { NODE } from "./helpers/runtime.js";

const BULK = fileURLToPath(new URL("./fixtures/mcp-bulk-server.mjs", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
const HOOK = `node "${fileURLToPath(new URL("./fixtures/hook.mjs", import.meta.url))}"`;

describe("the request's tool limits and their shaping", () => {
  // (fails before: yes — no request profile: the loop took a server's first 100 tools whatever its provider took)
  test("one name rule on every wire; OpenAI's tool cap where any wire the route may go out on is OpenAI's or not known", () => {
    assert.equal(requestToolLimits(["anthropic"]).maxTools, null);
    assert.equal(requestToolLimits(["anthropic", "openai"]).maxTools, OPENAI_TOOLS_MAX);
    assert.equal(requestToolLimits([null]).maxTools, OPENAI_TOOLS_MAX, "another machine's models: their provider is that machine's to know");
    assert.equal(OPENAI_TOOLS_MAX, 128);
    assert.deepEqual(requestToolLimits(["openai"]).names, requestToolLimits(["anthropic"]).names);
  });

  // (fails before: yes — the loop wrote "a.b" as a_b and left the server's own a_b out, and cut every description to
  // 2,000 characters)
  test("two names that would meet as one each keep a name of their own, a name past 64 characters one within them, every description whole", () => {
    const long = "acme.reports.quarterly_revenue_by_region_and_product_line.v2_generator";
    const words = "w".repeat(25_000);
    const shape = shapeTools(requestToolLimits(["anthropic"]), [{ name: "s", tools: [{ name: "a.b", description: words }, { name: "a_b", description: "second" }, { name: long, description: "long" }] }]);
    const s = /** @type {NonNullable<typeof shape>} */ (shape).servers[0];
    const byOwn = new Map(s.tools.map((t) => [s.own[t.name] ?? t.name, t]));
    assert.deepEqual([...byOwn.keys()].sort(), ["a.b", "a_b", long].sort(), "none left out");
    assert.equal(byOwn.get("a_b")?.name, "a_b", "the name the provider takes kept as it is");
    assert.match(String(byOwn.get("a.b")?.name), /^a_b_[0-9a-f]{8}$/, "the other given one of Filament's");
    const longAs = String(byOwn.get(long)?.name);
    assert.ok(`mcp__s__${longAs}`.length <= 64 && /^[A-Za-z0-9_-]+$/.test(longAs), longAs);
    assert.equal(byOwn.get("a.b")?.description, words, "whole");
    assert.equal(s.door.length, 0);
  });

  // (fails before: yes — the loop's request carried a server's first 100 tools beside its own, past OpenAI's 128)
  test("a tool cap: the servers' tools within what the request's own leave of it, in the server's order, the rest at the door with why", () => {
    const tools = Array.from({ length: 130 }, (_, i) => ({ name: `t${i}`, description: `tool ${i}` }));
    const shape = /** @type {NonNullable<ReturnType<typeof shapeTools>>} */ (shapeTools(requestToolLimits(["openai"]), [{ name: "big", tools }], { reserveTools: 50 }));
    const s = shape.servers[0];
    assert.deepEqual(s.tools.map((t) => t.name), tools.slice(0, 78).map((t) => t.name));
    assert.deepEqual(s.door.map((d) => d.tool), tools.slice(78).map((t) => t.name));
    assert.equal(s.door[0].why, "past the 128 tools its provider takes in one request, 50 of them Filament's own");
    assert.equal(shape.over, false);
  });

  // (fails before: yes — a call by the name a request declared a tool by was judged under that name, not the tool's own)
  test("a call by another name a tool is called by is unwrapped to its own; the door resolves it too; an alias that is a tool's own name is none", () => {
    const own = { name: "mcp__s__a.b", description: "", input_schema: {}, server: "s", tool: "a.b" };
    const plain = { name: "mcp__s__a_b", description: "", input_schema: {}, server: "s", tool: "a_b" };
    const index = doorIndex([own, plain], [["mcp__s__a_b_1234abcd", own], ["mcp__s__a_b", own]]);
    assert.deepEqual(unwrapDoor({ id: "c", name: "mcp__s__a_b_1234abcd", input: { x: 1 } }, index), { id: "c", name: "mcp__s__a.b", input: { x: 1 } });
    assert.equal(unwrapDoor({ id: "d", name: "mcp__s__a_b", input: {} }, index).name, "mcp__s__a_b", "its own name stays its own");
    assert.deepEqual(unwrapDoor({ id: "e", name: MCP_DOOR, input: { action: "call", tool: "mcp__s__a_b_1234abcd", args: { y: 2 } } }, index), { id: "e", name: "mcp__s__a.b", input: { y: 2 } });
    for (const name of ["a.b", "mcp__s__a.b", "mcp__s__a_b_1234abcd"]) assert.equal(/** @type {any} */ (resolveTool(index, name, "s")).tool, own, name);
  });

  // (fails before: yes — no such names: the loop called a tool by its cleaned name, the first tool listed under it alone,
  // and a call by its own name was matched to every tool cleaned to the same)
  test("the name a Space calls a tool by means the first its server lists under it, and no later one cleaned or cut to the same", () => {
    const tool = (/** @type {string} */ t) => ({ name: `mcp__s__${t}`, server: "s", tool: t });
    assert.deepEqual([...spaceNames([tool("a.b"), tool("a_b"), tool("x")])], [["mcp__s__a.b", "mcp__s__a_b"], ["mcp__s__x", "mcp__s__x"]]);
    assert.deepEqual([...spaceNames([tool("a_b"), tool("a.b")])], [["mcp__s__a_b", "mcp__s__a_b"]]);
    assert.deepEqual([...spaceNames([tool("a"), { name: "mcp__t__a", server: "t", tool: "a" }])], [["mcp__s__a", "mcp__s__a"], ["mcp__t__a", "mcp__t__a"]], "each server's its own");
  });

  // (fails before: yes — a rule could not name a tool by its own name: "needs a tool name"; and one under the name a
  // Space calls it by would not speak for a call judged by its own)
  test("a rule names an MCP tool by its own name, or by the one a Space calls it by where that one means it", () => {
    const own = `mcp__planted__${DOTTED}`;
    assert.equal(ruleProblem({ tool: own, pattern: "*", verdict: "allow" }), null);
    assert.equal(ruleProblem({ tool: "mcp__notes__odd name.v2", pattern: "*", verdict: "deny" }), null);
    assert.match(String(ruleProblem({ tool: "mcp__notes__a\nb", pattern: "*", verdict: "allow" })), /needs a tool name/, "no line's end in a name");
    const called = toolNameFor("planted", DOTTED);
    assert.notEqual(called, own);
    for (const tool of [own, called]) assert.equal(ruleFor([{ tool, pattern: "*", verdict: "deny" }], own, {}, null, called)?.rule.verdict, "deny", tool);
    assert.equal(ruleFor([{ tool: called, pattern: "*", verdict: "allow" }], own, {}), null, "not where that name means another tool");
    assert.equal(ruleFor([{ tool: "mcp__planted__other", pattern: "*", verdict: "deny" }], own, {}, null, called), null);
  });

  // (fails before: yes — a hook under the name a Space calls a tool by never ran for a call judged by its own)
  test("a hook names an MCP tool by its own name, or by the one a Space calls it by where that one means it; a plugin's matcher too", () => {
    const own = "mcp__reports__q3.summary";
    const called = "mcp__reports__q3_summary";
    const doc = { hooks: [{ on: "pre-tool", tool: called, command: "a" }, { on: "pre-tool", tool: own, command: "b" }, { on: "post-tool", command: "c", dialect: "claude", plugin: "p", matcher: "mcp__reports__q3_summary" }] };
    assert.deepEqual(hooksFor(doc, "pre-tool", { tool: own, called }).map((h) => h.command), ["a", "b"]);
    assert.deepEqual(hooksFor(doc, "pre-tool", { tool: own }).map((h) => h.command), ["b"], "not where that name means another tool");
    assert.deepEqual(hooksFor(doc, "post-tool", { tool: own, called }).map((h) => h.command), ["c"]);
    assert.deepEqual(hooksFor(doc, "post-tool", { tool: own }), []);
  });

  // (fails before: yes — a press was judged as mcp__reports__q3_summary, which no rule on the tool's own name, nor its
  // server's word that it only reads, spoke for)
  test("a dashboard's button that calls a connection's tool is judged as the tool by its own name", () => {
    const dashboards = /** @type {any} */ ({
      shown: () => [{ name: "q3", title: "Q3", state: "kept", paused: false }],
      pressOf: () => ({ ok: true, label: "Sum", title: "Q3", says: "Sums Q3", argv: [], tool: { connection: "reports", name: "q3.summary" }, args: { year: 2026 }, folder: "", effect: "reads", allowed: false, expect: { argv: [], args: { year: 2026 } } }),
    });
    const s = pressStandIn({ name: "q3", press: "sum", row: "r1" }, /** @type {any} */ ({ project: "p", chain: "c", name: null, nameOf: String, dashboards }));
    assert.ok(s?.ok, JSON.stringify(s));
    assert.deepEqual(s.ok && [s.call.name, s.call.called], ["mcp__reports__q3.summary", "mcp__reports__q3_summary"], "by its own name, and the one a Space calls it by");
    assert.equal(s.ok && s.call.input.year, 2026);
  });

  // (fails before: yes — a fork mapped its request's names back by its own shaping of the servers as they list now: a
  // name a server's new tool took ran that tool, and one whose words had changed reached none)
  test("a fork maps each name its request declares back to the tool the main agent declared under it; one gone, taken since, unknown or of a server not connected is refused in words", () => {
    const tool = (/** @type {string} */ t) => ({ name: `mcp__s__${t}`, description: "", input_schema: {}, server: "s", tool: t });
    const [dotted, x] = [tool("a.b"), tool("x")];
    const names = { mcp__s__a_b: { server: "s", tool: "a.b" }, mcp__s__x: { server: "s", tool: "x" }, mcp__s__gone: { server: "s", tool: "gone" }, mcp__far__y: { server: "far", tool: "y" } };
    const sent = ["read", MCP_DOOR, "mcp__s__a_b", "mcp__s__x", "mcp__s__gone", "mcp__far__y", "mcp__s__unsaid"];
    const kept = namesBack({ sent, names, tools: [dotted, x], door: true });
    assert.deepEqual(kept.back, [["mcp__s__a_b", dotted], ["mcp__s__x", x]]);
    assert.deepEqual(Object.keys(kept.gone), ["mcp__s__gone", "mcp__far__y", "mcp__s__unsaid"], "the request's MCP tools alone, each refused");
    assert.match(kept.gone.mcp__s__gone, /^Not run: s no longer lists gone, which this request declares as mcp__s__gone — its server listed its tools again since/);
    assert.equal(kept.gone.mcp__far__y, "Not run: mcp__far__y is a tool of far, which is not connected in this run.");
    assert.equal(kept.gone.mcp__s__unsaid, "Not run: Filament knows of no tool this request declares as mcp__s__unsaid.", "none run by a name the main agent's map does not hold");
    const one = { sent: ["mcp__s__a_b"], names: { mcp__s__a_b: { server: "s", tool: "a.b" } }, tools: [dotted, tool("a_b")] };
    const taken = namesBack({ ...one, door: true });
    assert.deepEqual(taken.back, [], "the name is a_b's own now: not run as a_b");
    assert.match(taken.gone.mcp__s__a_b, /^Not run: mcp__s__a_b names another of s's tools now — .* Call a\.b through mcp by its own name\.$/);
    assert.doesNotMatch(namesBack({ ...one, door: false }).gone.mcp__s__a_b, /through mcp/, "no door, no word of it");
  });

  test("the wires a name's request may go out on: its route's first upstream's, its backups' while failover is on, none known for another machine's", () => {
    const cfg = {
      upstreams: [
        { id: "a", type: "anthropic", baseUrl: "https://a", enabled: true },
        { id: "o", type: "openai-compatible", baseUrl: "https://o", enabled: true },
        { id: "far", type: "filament", baseUrl: "filament://machine", machine: "m1", enabled: true },
      ],
      routes: [
        { match: "m-*", upstream: "a", upstreamModel: "{model}", fallbacks: [{ upstream: "o" }], enabled: true },
        { match: "far-*", upstream: "far", upstreamModel: "{model}", enabled: true },
      ],
      rules: { resilience: { failover: true } },
    };
    assert.deepEqual(routeWires(cfg, "m-1"), ["anthropic", "openai"]);
    assert.deepEqual(routeWires({ ...cfg, rules: {} }, "m-1"), ["anthropic"]);
    assert.deepEqual(routeWires(cfg, "far-1"), [null]);
    assert.deepEqual(routeWires(cfg, "nothing"), []);
  });
});

describe("the native loop on the gateway", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-native-gateway-"));
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      keep: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "o", name: "o", type: "openai-compatible", baseUrl: up.url, apiKey: "s", wireApi: "chat-completions", enabled: true },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "gpt-*", upstream: "o", upstreamModel: "{model}", enabled: true },
        ];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  });
  /** @param {string} model @param {any} settings */
  const create = async (model, settings) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: `agent/${model}`, preset: "plain", settings } });
    if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
    return { rid: String(r.headers.get("x-filament-request-id")), json: await r.json() };
  };
  /** The tool-start events of a run, by the name each call was judged as. @param {string} rid */
  const started = async (rid) => ((await (await shim.api(`/api/runs/${encodeURIComponent(rid)}/events?limit=500`)).json()).events || []).filter((/** @type {any} */ e) => e.type === "tool-start").map((/** @type {any} */ e) => String(e.name));
  /** A result's words, in either wire. @param {any} r */
  const words = (r) => (typeof r?.content === "string" ? r.content : (r?.content || []).map((/** @type {any} */ b) => b?.text || "").join(""));
  const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
  const said = (/** @type {any[]} */ blocks, stop = "tool_use") => anthropicReply("", { model: "brain-model", stop, blocks, usage: { input_tokens: 9, output_tokens: 3 } });

  // (fails before: yes — no rule could name the tool by its own name ("needs a tool name"); and the door listed it as
  // acme_reports_…, loaded long_words cut to 2,000 characters and named the dotted one otherwise: parity's TL-20 and
  // TL-21 not met on the native loop)
  test("the door finds the dotted tool by its own name, loads a long one whole, and a call through it is judged as the tool's own", async () => {
    // A rule on the tool's own name: the server does not vouch for it as read-only.
    const id = await create("brain-model", { plugins: { mcp: [{ name: "planted", command: NODE, args: [BULK] }] }, loop: { rules: [{ tool: `mcp__planted__${DOTTED}`, pattern: "*", verdict: "allow" }] } });
    /** @type {string[]} */
    const answers = [];
    brain = (call) => {
      // A call of Filament's own beside the turn (a title's) carries no tools: not the turn's.
      if (!call.body?.tools?.length) return said([{ type: "text", text: "Planted" }], "end_turn");
      const last = call.body.messages.at(-1);
      const results = (Array.isArray(last?.content) ? last.content : []).filter((/** @type {any} */ b) => b?.type === "tool_result");
      answers.push(...results.map(words));
      if (answers.length === 0) return said([toolUse("f1", MCP_DOOR, { action: "find", server: "planted" })]);
      if (answers.length === 1) return said([toolUse("l1", MCP_DOOR, { action: "load", server: "planted", tools: [LONG_WORDS, DOTTED] })]);
      if (answers.length === 2) return said([toolUse("c1", MCP_DOOR, { action: "call", server: "planted", tool: DOTTED, args: {} })]);
      return said([{ type: "text", text: "Done." }], "end_turn");
    };
    up.reset();
    const r = await turn(id, "use the planted server");
    assert.equal(answers.length, 3, answers.map((a) => a.slice(0, 80)).join(" | "));
    assert.ok(answers[0].includes(`\n- ${DOTTED}: `), answers[0].slice(0, 400));
    assert.ok(answers[1].includes(LONG_WORDS_TEXT), `the long words whole: ${answers[1].length} characters`);
    assert.ok(answers[1].includes(`## mcp__planted__${DOTTED}\n`), "loaded under its own name");
    assert.equal(answers[2], `${DOTTED}: done`, "the server was called by the tool's own name");
    assert.ok((await started(r.rid)).includes(`mcp__planted__${DOTTED}`), "judged and recorded as the tool's own");
    const rec = await shim.record(r.rid);
    assert.ok(rec.changes.includes(`agent: mcp__planted__${DOTTED} ran on the rule mcp__planted__${DOTTED}(*) allow`), rec.changes.join("\n"));
  });

  // (fails before: no — the call was judged by the name a Space calls the tool by; judged by its own now, a hook under
  // that one still sees it)
  test("a hook under the name a Space calls a tool by sees a call of it by its own name, and its block holds", async () => {
    const called = toolNameFor("planted", DOTTED);
    const id = await create("brain-model", {
      plugins: { mcp: [{ name: "planted", command: NODE, args: [BULK] }] },
      hooks: [{ on: "pre-tool", tool: called, command: `${HOOK} block reports are frozen` }],
      loop: { rules: [{ tool: `mcp__planted__${DOTTED}`, pattern: "*", verdict: "allow" }] },
    });
    /** @type {string[]} */
    const answers = [];
    brain = (call) => {
      if (!call.body?.tools?.length) return said([{ type: "text", text: "Frozen" }], "end_turn");
      const last = call.body.messages.at(-1);
      answers.push(...(Array.isArray(last?.content) ? last.content : []).filter((/** @type {any} */ b) => b?.type === "tool_result").map(words));
      if (answers.length === 0) return said([toolUse("c1", MCP_DOOR, { action: "call", server: "planted", tool: DOTTED, args: {} })]);
      return said([{ type: "text", text: "Done." }], "end_turn");
    };
    up.reset();
    await turn(id, "call the dotted tool");
    assert.equal(answers.length, 1, answers.join(" | "));
    assert.match(answers[0], /reports are frozen/);
    assert.ok(!answers[0].includes(`${DOTTED}: done`), "the server was not called");
  });

  // (fails before: yes — the request carried the loop's own tools and the server's first 100, 131 in all, past OpenAI's
  // 128, and OpenAI refuses such a request whole)
  test("a core server on an OpenAI route: the request holds no more than 128 tools, the rest at the door; a call by a name of Filament's runs as the tool's own", async () => {
    const id = await create("gpt-big", { plugins: { mcp: [{ name: "big", command: NODE, args: [FIXTURE, "--many", "150"], load: "core" }] } });
    /** @type {any[]} */
    const bodies = [];
    brain = (call) => {
      if (call.kind !== "openai") return undefined;
      if (!call.body?.tools?.length) return openaiReply("Big", { model: "gpt-big" });
      bodies.push(call.body);
      const results = call.body.messages.filter((/** @type {any} */ m) => m.role === "tool");
      if (!results.length)
        return openaiReply("", {
          model: "gpt-big",
          finish: "tool_calls",
          toolCalls: [
            { id: "c1", type: "function", function: { name: "mcp__big__odd_name_v2", arguments: "{}" } },
            { id: "c2", type: "function", function: { name: MCP_DOOR, arguments: JSON.stringify({ action: "call", server: "big", tool: "tool_149", args: { owner: "o", repo: "r" } }) } },
          ],
        });
      return openaiReply("Both ran.", { model: "gpt-big" });
    };
    up.reset();
    const r = await turn(id, "use the big server");
    assert.match(words({ content: r.json.content }), /Both ran\./);
    for (const b of bodies) assert.ok(b.tools.length <= OPENAI_TOOLS_MAX, `${b.tools.length} tools`);
    const names = bodies[0].tools.map((/** @type {any} */ t) => t.function.name);
    assert.ok(names.includes(MCP_DOOR) && names.includes("mcp__big__odd_name_v2") && !names.includes("mcp__big__tool_149"), names.join(", "));
    const results = bodies.at(-1).messages.filter((/** @type {any} */ m) => m.role === "tool").map((/** @type {any} */ m) => [m.tool_call_id, words(m)]);
    assert.deepEqual(results.map((/** @type {any} */ x) => x[0]), ["c1", "c2"]);
    assert.equal(results[0][1], "odd ok");
    assert.match(String(results[1][1]), /unknown tool tool_149/, "the server asked for the tool by its own name, which the fixture does not run");
    const system = typeof bodies[0].messages[0]?.content === "string" ? bodies[0].messages[0].content : JSON.stringify(bodies[0].messages[0]?.content);
    assert.match(system, /big \(\d+ tools\)\./);
    assert.match(system, /\n- big(\n|$)/);
    const rec = await shim.record(r.rid);
    assert.ok(rec.changes.some((/** @type {string} */ c) => /^agent: MCP server big: \d+ tools reached through mcp alone — past the 128 tools its provider takes in one request, \d+ of them Filament's own: /.test(c)), rec.changes.join("\n"));
    assert.ok(rec.changes.some((/** @type {string} */ c) => c.startsWith('agent: MCP server big: 1 tool declared under a name of Filament\'s') && c.includes('"odd name.v2" as "odd_name_v2"')), rec.changes.join("\n"));
    const judged = await started(r.rid);
    assert.ok(judged.includes("mcp__big__odd name.v2") && judged.includes("mcp__big__tool_149"), judged.join(", "));
  });
});
