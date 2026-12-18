// @ts-check
// Each tool a coding agent is served, shaped to what its own program does with it (core/tool-shape.js, s6 g-shape; the
// owner's decision of 11-27): with every probed agent's limits, the planted server's tools (fixtures/mcp-bulk-server.mjs,
// past every agent's limits) all come out declared or at Filament's door, named inside the agent's rule and mapped
// back one to one, their words whole or a head with where the rest is, the declared set within the agent's budget —
// each checked by playing the agent's program on what Filament serves (core/model-tools.js) — and Filament's core set
// within its share of every probed budget.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { CORE_SHARE, keywordsSaid, refsWritten, servedNames, shapeServer, shapeTools, wordsWithin } from "../src/core/tool-shape.js";
import { modelTools } from "../src/core/model-tools.js";
import { descriptionCapOf, limitsKey, limitsNamed, schemaCapOf, toolLimitsAt, withLifts } from "../src/core/tool-limits.js";
import { CODEX_LIFTS } from "../src/adapters/agents/chat-servers.js";
import { CLAUDE_LIFTS } from "../src/adapters/agents/acp/toolset.js";
import { PROBED_TOOL_LIMITS } from "../src/core/tool-limits-probed.js";
import { toolWeight } from "../src/core/tool-budget.js";
import { DOOR_SERVED, MCP_DOOR } from "../src/core/mcp-door.js";
import { CORE_TOOLS, createAgentTools, loadsWhole } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { MCP_TOOLS } from "../src/http/mcp.js";
import { SHIPPED_CARDS } from "../src/services/agent-cards.js";
import { DOTTED, LONG_WORDS, LONG_WORDS_TEXT, PLANTED_TOOLS } from "./fixtures/mcp-bulk-server.mjs";

/** @typedef {import("../src/core/tool-limits.js").ToolLimits} ToolLimits */

const claude = /** @type {ToolLimits} */ (toolLimitsAt("claude-code", "0.93.0"));
const codex = /** @type {ToolLimits} */ (toolLimitsAt("codex", "0.163.0"));
const agy = /** @type {ToolLimits} */ (toolLimitsAt("antigravity-acp", "1.5.15"));
/** Every probed agent's limits, each at the newest version probed. */
const PROBED = Object.entries(PROBED_TOOL_LIMITS).map(([agent, kept]) => ({ agent, limits: /** @type {ToolLimits} */ (toolLimitsAt(agent, kept.at(-1)?.version)) }));

/** The door as Filament's server lists it (s6 g-door). */
const DOOR = loadsWhole(DOOR_SERVED);

/**
 * The saved agents a session's agent tool names, which its words grow by: those that ship that a launch takes (an
 * orchestrator is no worker) and eight of a person's own: a dozen.
 * @type {import("../src/services/agent-cards.js").Askable[]}
 */
const SAVED = [
  ...Object.entries(SHIPPED_CARDS).flatMap(([tag, c]) => ("may" in c && !("meta" in c && c.meta) ? [{ tag, name: c.name, goodFor: c.goodFor, may: /** @type {any} */ (c.may), from: null }] : [])),
  ...[...Array(8).keys()].map((i) => ({ tag: `own-${i}`, name: `Own agent ${i}`, goodFor: `Does one kind of work of the person's own, said in a line as long as a card's usually is (${i})`, may: /** @type {const} */ ("edit"), from: null })),
];

/**
 * Filament's own tools as each kind of session lists them (agent-tools.js `list`), every switch on: a chat's own agent,
 * a sub-agent on a graph task that holds its check, and a crafter's chat — with a dozen saved agents, which no tool's
 * words grow by since version 144 (a18b): the list beside the tool names them.
 */
function sessionsListed() {
  const registry = (/** @type {boolean} */ crafts) =>
    createAgentTools({
      memory: { enabled: () => true, isOpen: () => true, archive: { metaOf: () => ({}) } },
      memoryToolsOn: () => true,
      graphs: () => ({ apply: () => ({ ok: true, text: "" }) }),
      turns: createAgentTurns(),
      subagents: () => /** @type {any} */ ({ offer: () => ({ asks: SAVED }), asks: () => SAVED, checksOf: () => ["npm test"] }),
      artifacts: /** @type {any} */ ({}),
      commands: /** @type {any} */ ({}),
      comeBackOn: () => true,
      skills: () => /** @type {any} */ ({ skills: [{ name: "s" }], plugins: [] }),
      lsp: { pool: () => null, at: () => null },
      browsers: () => /** @type {any} */ ({}),
      craft: crafts ? /** @type {any} */ ({ of: () => true }) : null,
    });
  const all = { cwd: "/w", chain: "c1", upstream: "u", graph: true, visuals: true, artifacts: true, browser: true, skills: true, thread: true, flow: true };
  return {
    chat: registry(false).list(/** @type {any} */ ({ ...all, launch: true })),
    sub: registry(false).list(/** @type {any} */ ({ cwd: "/w", chain: "c1", upstream: "u", graph: true, skills: true, by: { id: "s1", name: "helper" }, report: true })),
    crafter: registry(true).list(/** @type {any} */ ({ ...all, launch: true })),
    // A chat whose agent's program has no question tool of its own, served Filament's ask (SS-08).
    asks: registry(false).list(/** @type {any} */ ({ ...all, launch: true, ask: true })),
  };
}

/** Filament's server as the shaper takes it: a session's tools, its core set marked, and the door. @param {any[]} tools */
const filamentServer = (tools) => ({ name: "filament", tools: [...tools.map(loadsWhole), DOOR], core: [...CORE_TOOLS] });

describe("Filament's core set", () => {
  // (fails before: yes — Filament's tools were one list, every one shortened in turn to fit Antigravity's budget, and
  // nothing said which an agent must never be without, nor held them to what of a budget they take)
  // What the agent's own skills take of a budget it shares with them (Antigravity's) is the caller's `reserve`, measured
  // where the session opens (s6 g-agy): the share holds the core set against the budget as probed.
  test("within its share of every probed budget, in every kind of session, its door and its hands with it", () => {
    const listed = sessionsListed();
    const budgeted = PROBED.filter((p) => p.limits.budget);
    assert.ok(budgeted.length, "a probed agent with a budget");
    for (const { agent, limits } of budgeted) {
      const budget = /** @type {NonNullable<ToolLimits["budget"]>} */ (limits.budget);
      // Each weighed as its program weighs it (core/tool-budget.js), on Filament's server.
      const w = (/** @type {any} */ t) => toolWeight(budget, { name: t.name, declared: `${(limits.names.prefix || "").replace("<server>", "filament")}${t.name}`, description: String(t.description ?? ""), schema: t.inputSchema ?? { type: "object" } });
      const heaviest = Math.max(...Object.values(listed).map((tools) => tools.filter((t) => CORE_TOOLS.includes(t.name)).reduce((n, t) => n + w(t), 0)));
      const core = heaviest + w(DOOR) + MCP_TOOLS.reduce((n, t) => n + w(t), 0);
      const share = Math.floor(budget.bytes * CORE_SHARE);
      assert.ok(core <= share, `${agent}: Filament's core set takes ${core} bytes of the ${share} it may: move a tool out of CORE_TOOLS (agent-tools.js), or shorten what one says`);
    }
  });
  test("each of its names one of Filament's tools, as some session lists it, or the door", () => {
    const names = new Set(Object.values(sessionsListed()).flatMap((tools) => tools.map((t) => t.name)));
    assert.deepEqual(CORE_TOOLS.filter((n) => n !== MCP_DOOR && !names.has(n)), []);
  });
});

describe("a server's tools shaped for each probed agent", () => {
  const planted = { name: "planted", tools: PLANTED_TOOLS };
  for (const { agent, limits } of PROBED) {
    // (fails before: yes — Filament served every server's tools as listed, and each agent's program dropped, cut or
    // renamed them past its own limits: Antigravity left the dotted tool and 46 of 64 out, Codex's model read no format
    // or pattern, Claude Code cut the long description at 16,384)
    test(`${agent}: every planted tool declared or at the door, named in its rule and mapped back, its words whole or where the rest is, within its budget`, () => {
      const chat = sessionsListed().chat;
      const shape = shapeTools(limits, [filamentServer(chat), planted]);
      assert.ok(shape);
      const [own, bulk] = shape.servers;
      // Each tool once: declared, or at the door.
      const declared = bulk.tools.map((t) => bulk.own[t.name] ?? t.name);
      const door = bulk.door.map((d) => d.tool);
      assert.deepEqual([...declared, ...door].sort(), PLANTED_TOOLS.map((t) => t.name).sort());
      // Mapped back one to one: Filament's names each a tool's of the server, none twice.
      assert.equal(new Set(Object.values(bulk.own)).size, Object.keys(bulk.own).length);
      for (const [served, ownName] of Object.entries(bulk.own)) {
        assert.ok(bulk.tools.some((t) => t.name === served));
        assert.ok(PLANTED_TOOLS.some((t) => t.name === ownName));
      }
      // The core set declared whole: none behind the door.
      for (const name of CORE_TOOLS.filter((n) => chat.some((t) => t.name === n) || n === MCP_DOOR)) assert.ok(own.tools.some((t) => t.name === name), `${name} declared`);
      // What the agent's program does with what it is served: none dropped, nothing of it cut.
      const upfront = new Set([...CORE_TOOLS, ...own.tools.map((t) => t.name)]);
      const seen = /** @type {import("../src/core/model-tools.js").ModelTool[]} */ (
        modelTools(
          limits,
          shape.servers.map((s) => ({ name: s.name, tools: s.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, upfront: s.name === "filament" && upfront.has(t.name) })) })),
        )
      );
      assert.deepEqual(seen.filter((t) => t.reach === "dropped").map((t) => `${t.server}'s ${t.tool}: ${t.why}`), []);
      assert.deepEqual(seen.filter((t) => t.cut.length).map((t) => `${t.server}'s ${t.tool}: ${t.cut.join(", ")}`), []);
      // Its words: whole, or as much as its program reads and where the rest is.
      for (const t of bulk.tools) {
        const whole = String(PLANTED_TOOLS.find((p) => p.name === (bulk.own[t.name] ?? t.name))?.description);
        if (t.description === whole || String(t.description).startsWith(`${whole}\n\nIts input: `)) continue;
        assert.match(String(t.description), /more characters of this description are not shown here; Filament's mcp tool reads it whole \(action load, server "planted", tools \[".+"\]\)\.\]$/);
        assert.ok(whole.startsWith(String(t.description).split("\n\n[Filament:")[0]), "its head the tool's own");
      }
      // Within its budget, the lightest declared first.
      if (limits.budget) {
        assert.ok(shape.bytes !== null && shape.room !== null && shape.bytes <= shape.room, `${shape.bytes} of ${shape.room}`);
        assert.equal(shape.over, false);
        assert.ok(door.length > 0, "more than its budget holds goes to the door");
        assert.ok(door.includes(LONG_WORDS), "the heaviest first behind it");
      } else assert.deepEqual(door, [], "an agent with no budget declares them all");
    });
  }
  test("an agent no probe measured: served as listed", () => {
    assert.equal(shapeTools(null, [{ name: "planted", tools: PLANTED_TOOLS }]), null);
  });
});

describe("a tool's name, as each program takes it", () => {
  // (fails before: yes — a name an agent's program leaves out reached no one: Antigravity drops a dotted tool, and one
  // past its 64 characters, without a word)
  test("Antigravity: a dotted name, or one past 64 with its prefix, gets Filament's, marked and inside the cap", () => {
    const names = servedNames(agy, "planted", [DOTTED, "a.b", "plain", "x".repeat(60)]);
    const dotted = String(names.get(DOTTED));
    assert.ok(!dotted.includes(".") && `mcp_planted_${dotted}`.length <= 64, dotted);
    assert.match(dotted, /^acme_reports_quarterly.*_[0-9a-f]{8}$/);
    assert.equal(names.get("a.b"), "a_b", "short: no mark needed");
    assert.equal(names.get("plain"), "plain");
    assert.ok(`mcp_planted_${names.get("x".repeat(60))}`.length <= 64);
  });
  test("the same names whatever order the server lists them in", () => {
    const tools = [DOTTED, "a.b", "a_b", "x".repeat(60), "plain"];
    assert.deepEqual([...servedNames(agy, "planted", tools)].sort(), [...servedNames(agy, "planted", [...tools].reverse())].sort());
  });
  test("two names the model would see as one: the one its program leaves as it is keeps its own", () => {
    const names = servedNames(codex, "s", ["a.b", "a_b"]);
    assert.equal(names.get("a_b"), "a_b");
    assert.match(String(names.get("a.b")), /^a\.b_[0-9a-f]{8}$/, "Codex writes it a_b_…, apart from a_b");
    assert.equal(servedNames(claude, "s", ["a.b"]).get("a.b"), "a.b", "a dot Claude Code writes as _ alone: its own, its program maps it back");
  });
  // (fails before: yes — Copilot CLI writes a dot as `-`, which its record said only as "changed" and Filament read as
  // `_`: a.b and a-b, one name in its model's eyes, were each served as its own)
  test("Copilot CLI: a dot it writes as `-` meets a hyphen, so the name it changes gets Filament's", () => {
    const copilot = /** @type {ToolLimits} */ (toolLimitsAt("github-copilot-cli", "1.0.114"));
    assert.equal(copilot.names.chars["."], "-");
    const names = servedNames(copilot, "s", ["a.b", "a-b"]);
    assert.equal(names.get("a-b"), "a-b");
    assert.match(String(names.get("a.b")), /^a\.b_[0-9a-f]{8}$/, "Copilot CLI writes it a-b_…, apart from a-b");
  });
  test("Claude Code: past 128 with its prefix, Filament's name inside it; a server whose name leaves no room, none", () => {
    const long = `t${"x".repeat(130)}`;
    const name = String(servedNames(claude, "srv", [long]).get(long));
    assert.ok(`mcp__srv__${name}`.length <= 128);
    assert.equal(servedNames(agy, "a.server", ["plain"]).get("plain"), null, "a dot in the server's own name leaves every tool out");
    const tight = servedNames(agy, "s".repeat(52), ["plain", "a_longer_name"]);
    assert.deepEqual([tight.get("plain"), tight.get("a_longer_name")], ["plain", null], "past the prefix, room for a short name alone, none for a mark");
  });
  test("a call by Filament's name reaches the tool's own (shapeServer `own`)", () => {
    const s = shapeServer(agy, "planted", PLANTED_TOOLS);
    const served = Object.keys(s.own).find((n) => s.own[n] === DOTTED);
    assert.ok(served && s.tools.some((t) => t.name === served));
    assert.match(String(s.shaped[DOTTED]), /named .*: its own name is one its agent's program leaves out/);
  });
});

describe("a tool's words and schema, as each program reads them", () => {
  // (fails before: yes — a description past an agent's cap was cut by its program at the cap, its model never told)
  test("words past a cap: a head within it, cut where a sentence ends, and where the rest is", () => {
    const rest = "Filament's mcp tool reads it whole";
    assert.equal(wordsWithin("short", 100, rest), "short");
    assert.equal(wordsWithin(LONG_WORDS_TEXT, null, rest), LONG_WORDS_TEXT);
    const cut = wordsWithin(LONG_WORDS_TEXT, 4096, rest);
    assert.ok(cut.length <= 4096, `${cut.length}`);
    const head = cut.split("\n\n[Filament:")[0];
    assert.ok(LONG_WORDS_TEXT.startsWith(head) && head.endsWith("."), "cut where a sentence ends");
    assert.match(cut, new RegExp(`\\[Filament: ${(LONG_WORDS_TEXT.length - head.length).toLocaleString("en-US")} more characters of this description are not shown here; ${rest}\\.\\]$`));
  });
  test("Claude Code: a deferred tool's words within 16,384, one loaded up front within 4,096", () => {
    const s = shapeServer(claude, "planted", PLANTED_TOOLS.filter((t) => t.name === LONG_WORDS));
    assert.ok(String(s.tools[0].description).length <= 16_384);
    const up = shapeServer(claude, "planted", PLANTED_TOOLS.filter((t) => t.name === LONG_WORDS), { core: [LONG_WORDS] });
    assert.ok(String(up.tools[0].description).length <= 4096);
    const none = shapeServer(claude, "planted", PLANTED_TOOLS.filter((t) => t.name === LONG_WORDS), { door: false });
    assert.equal(none.tools[0].description, LONG_WORDS_TEXT, "no door: whole, as nothing else would reach the model");
  });
  // (fails before: yes — Codex's model never read format, pattern, minimum, maximum or minItems, in 10 of Filament's
  // own tools and in the planted server's)
  test("Codex: the keywords its model never reads said in words beside them, and kept", () => {
    const dated = /** @type {any} */ (PLANTED_TOOLS.find((t) => t.name === "dated")).inputSchema;
    const said = keywordsSaid(dated, new Set(codex.schema.drops));
    assert.equal(said.schema.properties.at.description, 'When. (format "date-time")');
    assert.equal(said.schema.properties.code.description, 'A three-letter code. (pattern "^[A-Z]{3}$")');
    assert.equal(said.schema.properties.at.format, "date-time", "kept, for whatever validates by it");
    assert.deepEqual([...said.said].sort(), ["format", "pattern"]);
    const nested = keywordsSaid({ type: "object", title: "Args", properties: { ids: { type: "array", minItems: 1, items: { type: "integer", minimum: 0 } }, n: { type: "integer", title: "N", description: "How many, n of them." } } }, new Set(codex.schema.drops));
    assert.equal(nested.schema.properties.ids.description, "(minItems 1)");
    assert.equal(nested.schema.properties.ids.items.description, "(minimum 0)");
    assert.equal(nested.schema.properties.n.description, "How many, n of them.", "a title its words hold already");
    assert.deepEqual(nested.root, [], "the root's title: the tool's name says it");
    assert.deepEqual(modelTools(codex, [{ name: "s", tools: [{ name: "t", description: "T.", inputSchema: nested.schema, upfront: true }] }])?.[0].cut, []);
  });
  test("Codex: each $ref written out where it drops $defs, a definition that holds itself named", () => {
    const schema = { type: "object", $defs: { Pt: { type: "object", properties: { x: { type: "number" } } }, Node: { type: "object", description: "A node.", properties: { next: { $ref: "#/$defs/Node" } } } }, properties: { at: { $ref: "#/$defs/Pt", description: "Where." }, head: { $ref: "#/$defs/Node" } } };
    const out = refsWritten(schema);
    assert.equal(out.$defs, undefined);
    assert.deepEqual(out.properties.at, { type: "object", properties: { x: { type: "number" } }, description: "Where." });
    assert.deepEqual(out.properties.head.properties.next, { type: "object", description: "A node. (the same shape as Node, which holds it)" });
    const s = shapeServer(codex, "s", [{ name: "t", description: "T.", inputSchema: schema }]);
    assert.equal(JSON.stringify(s.tools[0].inputSchema).includes("$ref"), false);
    assert.deepEqual(modelTools(codex, [{ name: "s", tools: s.tools.map((t) => ({ ...t, upfront: true })) }])?.[0].cut, []);
    assert.equal(shapeServer(claude, "s", [{ name: "t", description: "T.", inputSchema: schema }]).tools[0].inputSchema, schema, "kept as it is for a program that reads them");
  });
  // (fails before: yes — the review of 11-28: a reference's own properties and required replaced the definition's, and a
  // union that holds itself was told to the model as an object)
  test("a reference's own properties and required join the definition's; a union that holds itself is named, its type unsaid", () => {
    const out = refsWritten({ type: "object", $defs: { P: { type: "object", properties: { a: { type: "string" } }, required: ["a"] }, J: { anyOf: [{ type: "string" }, { type: "array", items: { $ref: "#/$defs/J" } }] } }, properties: { p: { $ref: "#/$defs/P", properties: { b: { type: "number" } }, required: ["b"] }, v: { $ref: "#/$defs/J" } } });
    assert.deepEqual(out.properties.p, { type: "object", properties: { a: { type: "string" }, b: { type: "number" } }, required: ["a", "b"] });
    assert.deepEqual(out.properties.v.anyOf[1].items, { description: "(the same shape as J, which holds it)" });
  });
  // (fails before: yes — a definition reused down every branch was written out at each place, doubling at each level with
  // no bound, and a $ref naming a key every object has — `constructor` — was read as a definition and dropped)
  test("a definition reused down every branch is written out within a bound; a $ref naming no definition of the schema's stays", () => {
    const defs = Object.fromEntries([...Array(20).keys()].map((i) => [`L${i}`, { type: "object", properties: { a: { $ref: `#/$defs/L${i + 1}` }, b: { $ref: `#/$defs/L${i + 1}` } } }]));
    const out = refsWritten({ type: "object", $defs: { ...defs, L20: { type: "string" } }, properties: { root: { $ref: "#/$defs/L0" } } });
    const words = JSON.stringify(out);
    assert.ok(words.length < 1_000_000, `written out within a bound: ${words.length} characters`);
    assert.ok(!words.includes("$ref"), "every reference written out or named");
    assert.match(words, /\(the same shape as L\d+\)/, "past the bound, a reference is named");
    assert.deepEqual(out.properties.root.properties.a.properties.b.type, "object", "the first of it written out");
    const own = refsWritten({ type: "object", $defs: { P: { type: "string" } }, properties: { c: { $ref: "constructor" }, t: { $ref: "toString" }, p: { $ref: "#/$defs/P" } } });
    assert.deepEqual(own.properties, { c: { $ref: "constructor" }, t: { $ref: "toString" }, p: { type: "string" } });
  });
  // (fails before: yes — the review of 11-28: a schema whose definitions are shared, written out at each place, could pass
  // what Codex declares, and Codex would declare a tool it typed before untyped)
  test("Codex: what Filament writes in never takes a schema it declares whole past its cap", () => {
    const big = { type: "object", properties: Object.fromEntries([...Array(40).keys()].map((i) => [`f${i}`, { type: "string", description: `Field ${i}. `.padEnd(120, "More of it. ") }])) };
    const schema = { type: "object", $defs: { Big: big }, properties: Object.fromEntries([...Array(12).keys()].map((i) => [`use${i}`, { $ref: "#/$defs/Big" }])) };
    assert.ok(JSON.stringify(schema).length < 45_691 && JSON.stringify(refsWritten(schema)).length > 45_691, "within it as listed, past it written out");
    const s = shapeServer(codex, "s", [{ name: "t", description: "T.", inputSchema: schema }], { door: false });
    assert.equal(s.tools[0].inputSchema, schema, "its references left as listed");
    assert.match(String(s.shaped.t), /references left as listed: written out, it would pass the 45,691 bytes/);
    assert.notEqual(modelTools(codex, [{ name: "s", tools: s.tools.map((t) => ({ ...t, upfront: true })) }])?.[0].schema, null, "still typed");
  });
  // (fails before: yes — s6 g-codex: nothing lifted Codex's cap, so a schema past 45,691 bytes reached its model untyped,
  // and its shapes held to the cap whatever its entries said)
  test("Codex as Filament gives it its servers: its schema's cap lifted, by name, so past it a schema is written out and stays typed", () => {
    const lifted = withLifts(/** @type {NonNullable<ReturnType<typeof toolLimitsAt>>} */ (toolLimitsAt("codex", "0.163.0")), CODEX_LIFTS);
    assert.equal(limitsKey(lifted), "codex@0.163.0!schema:server", "its name says the lift");
    assert.deepEqual(limitsNamed(limitsKey(lifted)), lifted, "and is found again by that name");
    assert.equal(limitsNamed("codex@0.163.0!schema:nonesuch")?.lifts?.schema.length, 0, "a way its probe never found to lift it is none");
    assert.deepEqual([schemaCapOf(codex), schemaCapOf(lifted)], [45_691, null]);
    const big = { type: "object", properties: Object.fromEntries([...Array(40).keys()].map((i) => [`f${i}`, { type: "string", description: `Field ${i}. `.padEnd(120, "More of it. ") }])) };
    const schema = { type: "object", $defs: { Big: big }, properties: Object.fromEntries([...Array(12).keys()].map((i) => [`use${i}`, { $ref: "#/$defs/Big" }])) };
    const s = shapeServer(lifted, "s", [{ name: "t", description: "T.", inputSchema: schema }], { door: false });
    assert.equal(JSON.stringify(s.tools[0].inputSchema).includes("$ref"), false, "its references written out, past the cap it no longer holds");
    const model = modelTools(lifted, [{ name: "s", tools: s.tools.map((t) => ({ ...t, upfront: true })) }])?.[0];
    assert.deepEqual([model?.schema === null, model?.cut], [false, []], "typed, nothing cut");
  });
  // (fails before: yes — s6 g-claude: nothing lifted Claude Code's cap on a description, so one past 4,096 characters
  // (16,384 once ToolSearch loaded it) reached its model as a head and Filament's door, though its variable lifts both)
  test("Claude Code as Filament opens its session: its description's caps lifted, by name, so a long description is declared whole under the tool's own name", () => {
    const lifted = withLifts(/** @type {NonNullable<ReturnType<typeof toolLimitsAt>>} */ (toolLimitsAt("claude-code", "0.93.0")), CLAUDE_LIFTS);
    assert.equal(limitsKey(lifted), "claude-code@0.93.0!description:env", "its name says the lift");
    assert.deepEqual(limitsNamed(limitsKey(lifted)), lifted, "and is found again by that name");
    assert.deepEqual([descriptionCapOf(claude, false), descriptionCapOf(claude, true), descriptionCapOf(lifted, false), descriptionCapOf(lifted, true)], [4096, 16_384, null, null]);
    const tool = PLANTED_TOOLS.filter((t) => t.name === LONG_WORDS);
    for (const core of [[], [LONG_WORDS]]) {
      const s = shapeServer(lifted, "planted", tool, { core });
      assert.deepEqual([s.tools[0].name, s.tools[0].description, s.door, s.cut], [LONG_WORDS, LONG_WORDS_TEXT, [], []], core.length ? "up front" : "left to ToolSearch");
      const model = modelTools(lifted, [{ name: "planted", tools: s.tools.map((t) => ({ ...t, upfront: core.length > 0 })) }])?.[0];
      assert.deepEqual([model?.description, model?.cut], [LONG_WORDS_TEXT, []], "its model reads it whole");
    }
    // Each lift found again where both are named; a way an agent's probe never found to lift a cut is none.
    const both = limitsNamed("codex@0.163.0!schema:server!description:env");
    assert.deepEqual([both?.lifts?.schema, both?.lifts?.description], [["server"], []]);
    assert.equal(limitsNamed("claude-code@0.93.0!description:nonesuch")?.lifts?.description.length, 0);
    assert.equal(limitsNamed("claude-code@0.93.0!nonesuch:env")?.lifts?.description.length, 0, "a cut no lift names, none");
  });
  test("the server's words as it wrote them, the keywords' after them", () => {
    const said = keywordsSaid({ type: "object", properties: { n: { type: "integer", minimum: 1, description: "Count.  " } } }, new Set(codex.schema.drops));
    assert.equal(said.schema.properties.n.description, "Count.   (minimum 1)");
  });
});
