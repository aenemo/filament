// @ts-check
// An agent that keeps only so much of its MCP servers' tools (the owner's chat of 11-25: Antigravity's agy 1.5.15 fills
// one budget for every server's tools, lightest first, and leaves the rest out of its model's prompt without a word —
// beside a GitHub server, Filament's task graph, agent tool, mailbox, artifact, browser, flow and background command were
// left out). The session is given one split of that budget as it opens (s6 g-agy): Filament's door first, its core set
// whole after it, then the lightest of every other tool, never past it — the rest at Filament's door, each under its
// own name and named in the door's words. No tool is shortened, none left out unseen.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toolWeight } from "../src/core/tool-budget.js";
import { shapeTools } from "../src/core/tool-shape.js";
import { agentSkills } from "../src/adapters/agents/acp/agent-skills.js";
import { budgetOf, relayServer, skillPlaces, splitGiven } from "../src/adapters/agents/acp/toolset.js";
import { RELAY_ADDRESS_VAR } from "../src/adapters/agents/acp/mcp-relay.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { limitsKey, toolLimitsAt } from "../src/core/tool-limits.js";
import { PROBED_TOOL_LIMITS } from "../src/core/tool-limits-probed.js";
import { DOOR_SERVED, MCP_DOOR } from "../src/core/mcp-door.js";
import { CORE_TOOLS, loadsWhole } from "../src/app/agent-tools.js";
import { McpToolServer } from "../src/http/mcp.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @typedef {import("../src/core/tool-limits.js").ToolLimits} ToolLimits */

/** @typedef {NonNullable<ReturnType<typeof toolLimitsAt>>} Probed */
const agy = /** @type {Probed} */ (toolLimitsAt("antigravity-acp", "1.5.15"));
const claude = /** @type {Probed} */ (toolLimitsAt("claude-code", "0.93.0"));
/** Antigravity's limits with a budget of `bytes`. @param {number} bytes @returns {ToolLimits} */
const budgeted = (bytes) => ({ ...agy, budget: { .../** @type {NonNullable<ToolLimits["budget"]>} */ (agy.budget), bytes } });

/** A tool on `server` as Antigravity weighs it. @param {string} server @param {any} t */
const weightOf = (server, t) => toolWeight(/** @type {NonNullable<ToolLimits["budget"]>} */ (agy.budget), { name: t.name, declared: `mcp_${server}_${t.name}`, description: t.description, schema: t.inputSchema });
/** A tool of `n` bytes as the agent weighs it. @param {string} name @param {number} n */
const sized = (name, n) => {
  const params = { type: "object", properties: { x: { type: "string", description: "Anything." } } };
  const base = weightOf("any", { name, description: "", inputSchema: params });
  return { name, description: "w".repeat(Math.max(0, n - base)), inputSchema: params };
};

describe("a tool weighed as Antigravity weighs it", () => {
  // (fails before: yes — the review of 11-28: Filament weighed a tool as the JSON agy saves of it, its keys and quotes
  // among them, so its split of the budget left room unused that agy's own count would have declared a tool in)
  test("its own name, its words and its schema's JSON, in UTF-8 bytes, and the overhead its probe found", () => {
    const budget = /** @type {NonNullable<ToolLimits["budget"]>} */ (agy.budget);
    assert.deepEqual([budget.prefixCounted, budget.overhead], [false, 3], "as probed on 1.5.15");
    const t = { name: "a", description: "x<é", inputSchema: { type: "object" } };
    assert.equal(weightOf("server", t), Buffer.byteLength(`ax<é{"type":"object"}`) + 3, "its own name, not mcp_server_a; é two bytes");
    assert.equal(toolWeight({ ...budget, prefixCounted: true }, { name: "a", declared: "mcp_s_a", description: "", schema: {} }), Buffer.byteLength("mcp_s_a{}") + 3, "as declared where the probe found the prefix counted");
    assert.equal(weightOf("any", sized("t", 2000)), 2000);
  });
});

describe("a session's split of its agent's budget for its servers' tools", () => {
  const filament = { name: "filament", tools: [sized("big_core", 2000), sized("small_core", 1000), sized("extra", 300), sized("heavy_extra", 3000), sized("door", 500)], core: ["big_core", "small_core"], first: ["door"] };
  const github = { name: "github", tools: [sized("search", 400), sized("everything", 5000)] };
  // (fails before: yes — Filament's own were shortened to a share fixed up front and every other server cut by a relay
  // to an even part of the rest: a tool's words went missing, and a lighter server's room went unused)
  test("the door first, then the core set, then the rest, each the lightest first, none past the budget; the rest at the door", () => {
    const shape = shapeTools(budgeted(4300), [filament, github]);
    assert.ok(shape);
    assert.deepEqual(shape.declared, { filament: ["big_core", "small_core", "extra", "door"], github: ["search"] }, "in each server's own order");
    assert.deepEqual([shape.bytes, shape.room, shape.over], [4200, 4300, false]);
    const [own, gh] = shape.servers;
    assert.deepEqual(own.door.map((d) => d.tool), ["heavy_extra"]);
    assert.deepEqual(gh.door.map((d) => d.tool), ["everything"]);
    assert.match(gh.door[0].why, /^past its agent's program's budget for its servers' tools \(4,300 bytes\), Filament's core set and then the lighter ones declared first$/);
    assert.deepEqual(own.tools.map((t) => t.name), ["big_core", "small_core", "extra", "door"], "every one declared as it was, none shortened");
    assert.deepEqual(own.tools[0], filament.tools[0]);
  });
  // (fails before: yes — the budget agy shares with its skills was Filament's alone to fill, and its skills put tools past it)
  test("within the budget less what the program spends besides; past it, the core set the lightest first and said over", () => {
    const tight = shapeTools(budgeted(4300), [filament, github], { reserve: 800 });
    assert.deepEqual(tight?.declared, { filament: ["big_core", "small_core", "door"], github: [] });
    assert.equal(tight?.room, 3500);
    const over = shapeTools(budgeted(1600), [filament, github]);
    assert.deepEqual(over?.declared, { filament: ["small_core", "door"], github: [] });
    assert.equal(over?.over, true);
    assert.match(String(over?.servers[0].door.find((d) => d.tool === "big_core")?.why), /Filament's core set declared first, the lightest of it first/);
    assert.equal(shapeTools(budgeted(1000), [filament], { reserve: 5000 })?.room, 0, "never below none");
  });
  test("an agent that keeps all its servers' tools declares them all; one no probe measured is served as listed", () => {
    const all = shapeTools(claude, [filament, github]);
    assert.deepEqual(all?.declared, { filament: filament.tools.map((t) => t.name), github: ["search", "everything"] });
    assert.deepEqual([all?.bytes, all?.room, all?.over], [null, null, false]);
    assert.equal(shapeTools(null, [filament]), null);
  });
});

describe("Antigravity's session given its servers within its budget", () => {
  const agyCard = { id: "antigravity-acp", acp: { command: "agy" } };
  const init = (/** @type {string} */ version) => ({ agentInfo: { name: "Antigravity ACP Server", version }, agentCapabilities: { _meta: { antigravity: { tier: true, systemPrompt: { append: true } } } } });
  test("its profile says its budget as probed on its version, an older one held to the oldest probed; Claude's says none", () => {
    const probed = toolLimitsAt("antigravity-acp", "1.5.15");
    assert.equal(typeof probed?.budget?.bytes, "number");
    assert.deepEqual(readProfile(init("1.5.15"), confirmedOf(agyCard)).toolLimits, probed);
    assert.equal(budgetOf(readProfile(init("1.5.15"), confirmedOf(agyCard))), probed?.budget?.bytes);
    assert.equal(budgetOf(readProfile(init("1.4.5"), confirmedOf(agyCard))), PROBED_TOOL_LIMITS["antigravity-acp"][0].limits.budget?.bytes, "no warrant that an older one has none");
    // (fails before: yes — the review of 11-28: the program Antigravity ran until an update, never probed, was held to
    // its new program's limits by version numbers of another program's)
    assert.equal(readProfile(init("1.5.2"), confirmedOf({ acp: { command: "agy_acp_server" } })).toolLimits, null, "its former program: none");
    assert.equal(budgetOf(readProfile(init("1.5.15"), confirmedOf({ acp: { command: "claude-agent-acp" } }))), null);
    assert.equal(budgetOf(readProfile(init("1.5.15"), confirmedOf({ acp: { command: "some-agent-acp" } }))), null, "an agent never probed: none");
  });
  // (fails before: yes — s6 g-gateway: a chat's server at Filament's door listed every tool it had, its tools free to
  // crowd Filament's own out)
  test("a chat's server at Filament's door, over HTTP or through the relay, is given at an address naming the split; another as it is", () => {
    const base = "http://127.0.0.1:4321";
    const door = { type: "http", name: "github", url: `${base}/mcp/c/chat/github/sig?shape=k`, headers: [] };
    const relayed = relayServer(`${base}/mcp/c/chat/linear/sig`, { name: "linear", execPath: "/app/filament", electron: false });
    const elsewhere = { type: "http", name: "web", url: "https://example.com/mcp", headers: [] };
    const own = { type: "http", name: "filament", url: `${base}/mcp/tok`, headers: [] };
    const [d, r, e, f] = splitGiven([door, relayed, elsewhere, own], base, "k1");
    assert.equal(d.url, `${base}/mcp/c/chat/github/sig?shape=k&split=k1`);
    assert.deepEqual(r.env, [{ name: RELAY_ADDRESS_VAR, value: `${base}/mcp/c/chat/linear/sig?split=k1` }]);
    assert.deepEqual(r.args, relayed.args);
    assert.equal(e, elsewhere, "another's address, given as it is");
    assert.equal(f, own, "Filament's own server reads the split from its session");
  });
});

describe("Antigravity's own skills in its budget", () => {
  // (fails before: yes — agy fills one budget with its servers' tools and its skills, its own built-in ones among them,
  // the lightest first, probed offline on 1.5.15: Filament weighed its tools against all of it, and a skill past it was
  // listed by its name alone, or a tool left out unseen)
  test("read where agy reads them, by their front matter's name, each weighing its line as agy lists it and the probe's bytes more", () => {
    const root = mkdtempSync(join(tmpdir(), "filament-agy-skills-"));
    try {
      const cwd = join(root, "work");
      const added = join(root, "added");
      const gemini = join(root, "gemini");
      const skill = (/** @type {string} */ at, /** @type {string} */ text) => (mkdirSync(join(at, ".."), { recursive: true }), writeFileSync(at, text));
      const fm = (/** @type {string} */ name, /** @type {string} */ words) => `---\nname: ${name}\ndescription: ${words}\n---\n# ${name}\n`;
      skill(join(cwd, ".agents", "skills", "one", "SKILL.md"), fm("one", "The first."));
      skill(join(cwd, ".agents", "skills", "folder-x", "SKILL.md"), fm("named-y", "Named by its front matter."));
      skill(join(cwd, ".agents", "skills", "bare", "SKILL.md"), "# No front matter\n");
      skill(join(cwd, ".agent", "skills", "two", "SKILL.md"), fm("two", "The second."));
      skill(join(cwd, ".gemini", "skills", "nope", "SKILL.md"), fm("nope", "Not a folder agy reads."));
      skill(join(added, ".agents", "skills", "three", "SKILL.md"), fm("three", "An added folder's."));
      skill(join(gemini, "config", "skills", "four", "SKILL.md"), fm("four", "Its folder's config."));
      skill(join(gemini, "antigravity-acp", "builtin", "skills", "five", "SKILL.md"), fm("five", "One of its own."));
      const kept = /** @type {NonNullable<NonNullable<ToolLimits["budget"]>["skills"]>} */ (agy.budget?.skills);
      assert.ok(kept && kept.perLine > 0 && kept.folders.includes("<gemini-dir>/<app-data-dir>/builtin/skills"), "as the probe found");
      const got = agentSkills(agy, { cwd, added: [added], geminiDir: gemini, appDataDir: "antigravity-acp" });
      assert.ok(got);
      assert.deepEqual(got.skills.map((s) => s.name), ["named-y", "one", "two", "three", "four", "five"]);
      const one = got.skills[1];
      assert.equal(one.bytes, Buffer.byteLength(`- one (${join(cwd, ".agents", "skills", "one", "SKILL.md")}): The first.\n`) + kept.perLine);
      assert.equal(got.bytes, got.skills.reduce((n, s) => n + s.bytes, 0));
      assert.deepEqual(agentSkills(agy, { cwd, added: [], geminiDir: gemini, appDataDir: null })?.skills.map((s) => s.name), ["named-y", "one", "two", "four"], "its app-data folder unnamed: none of it");
      assert.equal(agentSkills(claude, { cwd }), null, "an agent whose skills take none of a budget");
      assert.deepEqual(skillPlaces({ type: "acp" }, { command: "agy", args: ["acp", "--app-data-dir", "antigravity-acp"], home: gemini }), { geminiDir: gemini, appDataDir: "antigravity-acp" });
      // As its command line names them, the last of each, in either form: its own arguments' folder too.
      assert.deepEqual(skillPlaces({ type: "acp" }, { command: "agy", args: ["acp", "--gemini-dir", "x", `--gemini-dir=${gemini}`, "--app-data-dir=a", "--app-data-dir", "b"] }), { geminiDir: gemini, appDataDir: "b" });
      assert.deepEqual(skillPlaces({ type: "acp" }, { command: "claude-agent-acp" }), { geminiDir: null, appDataDir: null });
    } finally {
      removeTreeSync(root);
    }
  });
});

describe("Filament's server and the session's split", () => {
  const TASKS = { name: CORE_TOOLS[0], description: "The graph.", inputSchema: { type: "object" } };
  const ARTIFACT = { name: "artifact", description: "Make a page.\nKept apart.", inputSchema: { type: "object" } };
  const tools = { memoryOn: () => false, list: () => [TASKS, ARTIFACT], has: () => false, teamsOn: () => true };
  /** @param {any} [o] */
  const sessionAt = (o = {}) => ({ conv: null, turn: null, cwd: "/w", upstream: { id: "agy" }, native: false, chain: null, turnId: null, graph: true, ...o });
  /** @param {any} ctx @param {any} [connectors] */
  const serverOf = (ctx, connectors = null) => {
    const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: (/** @type {string} */ t) => (t === "tok" ? ctx : null) }), tools: /** @type {any} */ (tools) });
    if (connectors) srv.connectors = connectors;
    return srv;
  };
  /** @param {McpToolServer} srv */
  const listOf = async (srv) => {
    let body = "";
    const res = { writeHead() {}, end: (/** @type {string} */ s) => void (body = s), on() {} };
    await srv.handle(/** @type {any} */ ({ method: "POST" }), /** @type {any} */ (res), "tok", { jsonrpc: "2.0", id: 1, method: "tools/list" });
    return JSON.parse(body).result.tools.map((/** @type {any} */ t) => t.name);
  };
  // (fails before: yes — tools/list served Filament's own shortened to a fixed share, whatever else the session took)
  test("it lists its share of the session's split; with none made, its door and core set alone; where the agent keeps all, every one", async () => {
    assert.deepEqual(await listOf(serverOf(sessionAt({ shape: limitsKey(agy), split: { declared: { filament: [MCP_DOOR, "artifact"] } } }))), ["artifact", MCP_DOOR]);
    assert.deepEqual(await listOf(serverOf(sessionAt({ shape: limitsKey(agy), split: null }))), [TASKS.name, MCP_DOOR], "none made: none of the rest left out unseen");
    assert.deepEqual(await listOf(serverOf(sessionAt({ shape: limitsKey(claude) }))), [TASKS.name, "artifact"]);
  });
  // (fails before: yes — the same)
  test("the split is made as the session opens, of Filament's own and every chat server at the door, held by the connector under its key", async () => {
    /** @type {any[]} */
    const held = [];
    /** @type {any[]} */
    const asked = [];
    const connectors = {
      tools: async (/** @type {string} */ chat, /** @type {any} */ as, /** @type {string[]} */ names) => (
        asked.push({ chat, as, names }),
        [
          { server: "github", tools: [sized("search", 400), sized("everything", 60_000)], listed: new Set(), whole: new Set(), problem: null },
          { server: "down", tools: [], listed: new Set(), whole: new Set(), problem: "no connection" },
        ]
      ),
      holdSplit: (/** @type {string} */ chat, /** @type {string} */ key, /** @type {any} */ declared) => (held.push({ chat, key, declared }), true),
    };
    const door = { chat: "chat-1", servers: ["github", "down"], shape: limitsKey(agy), split: null };
    const srv = serverOf(sessionAt({ shape: limitsKey(agy), door }), connectors);
    const split = await srv.splitFor("tok");
    assert.ok(split);
    assert.deepEqual(split.declared, { filament: [TASKS.name, "artifact", MCP_DOOR], github: ["search"] }, "a server that does not answer now has none declared");
    assert.deepEqual(split.door.github.map((d) => d.tool), ["everything"]);
    assert.deepEqual([split.room, split.over], [agy.budget?.bytes, false]);
    assert.ok(split.bytes <= split.room);
    assert.match(split.key, /^[0-9a-f]{12}$/);
    assert.deepEqual(held, [{ chat: "chat-1", key: split.key, declared: split.declared }]);
    assert.deepEqual(asked[0], { chat: "chat-1", as: { limits: agy, door: true, split: null }, names: ["github", "down"] }, "as they list them now, before any split");
    assert.equal((await srv.splitFor("tok"))?.key, split.key, "the same split, the same key");
    // What the program spends besides (its skills) is the session's to say: the room left holds the door and core set.
    const reserve = /** @type {number} */ (agy.budget?.bytes) - weightOf("filament", loadsWhole(DOOR_SERVED)) - weightOf("filament", TASKS);
    const tight = await serverOf(sessionAt({ shape: limitsKey(agy), door, reserve }), connectors).splitFor("tok");
    assert.deepEqual(tight?.declared, { filament: [TASKS.name, MCP_DOOR], github: [] });
    assert.notEqual(tight?.key, split.key);
    assert.equal(await serverOf(sessionAt({ shape: limitsKey(claude), door }), connectors).splitFor("tok"), null, "an agent that keeps all: none");
    assert.equal(await srv.splitFor("gone"), null, "no session behind the token");
  });
  // (fails before: yes — a tool Filament's list left out of a budget was said nowhere: its agent never knew it was there)
  test("the door's words name Filament's own the split left to the door, by whole name and first line", async () => {
    const srv = serverOf(sessionAt({ shape: limitsKey(agy), split: { declared: { filament: [MCP_DOOR, TASKS.name] } } }));
    const words = await srv.doorWords(null, "tok");
    assert.match(String(words), /\n- filament: 2 tools, 1 of them not among yours, reached here alone:\n {2}- mcp__filament__artifact: Make a page\.$/);
    assert.equal(await serverOf(sessionAt({ shape: limitsKey(claude) })).doorWords(null, "tok"), null, "none left out: no words");
  });
});
