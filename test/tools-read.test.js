// @ts-check
// What a coding agent's session read of its tools, and what moved since (the lead's replies to lt_d54ddc90 and
// lt_a9458d1c): an agent that keeps the definitions it first read (Claude Code, as the parity probe's `toolsMove` saw)
// calls a tool gone since, or one whose input lost what its calls send, as it no longer is — those make its session
// stale. New tools, new words and input that only grew it goes on past, and a change undone is none.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callLost, callShape, movedWords, notTaken, staleChange, staleMaking, toolsMoved, toolsRead, withAdded } from "../src/core/tools-read.js";
import { agentToolsAnew } from "../src/core/catalogues.js";
import { coderAgentToolFor } from "../src/app/agent/tools.js";
import { SessionMap } from "../src/adapters/agents/acp/sessions.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { COMPACTION_HEADER } from "../src/adapters/agents/compactions.js";
import { FAKE_ACP_AGENT } from "./helpers/app.js";
import { NODE } from "./helpers/runtime.js";
import { removeDirs } from "./helpers/wait.js";

/** @param {Record<string, any>} properties @param {string[]} [required] */
const schema = (properties, required = []) => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const base = schema({ query: { type: "string", description: "What to find." }, kind: { type: "string", enum: ["a", "b"] }, opts: { type: "object", properties: { deep: { type: "boolean" } } } }, ["query"]);
/** @param {any} s */
const lost = (s) => callLost(callShape(base), callShape(s));

describe("what a call made the first way relies on", () => {
  // (fails before: yes — a18: there was no record of what a session read)
  test("a property removed or retyped, one newly required, a value no longer taken: the call may fail", () => {
    assert.equal(lost(schema({ query: base.properties.query, kind: base.properties.kind }, ["query"])), true, "a nested object removed");
    assert.equal(lost(schema({ ...base.properties, opts: { type: "object", properties: {} } }, ["query"])), true, "a nested property removed");
    assert.equal(lost(schema({ ...base.properties, query: { type: "number" } }, ["query"])), true, "retyped");
    assert.equal(lost(schema({ ...base.properties, query: { anyOf: [{ type: "number" }, { type: "boolean" }] } }, ["query"])), true, "retyped as alternatives");
    assert.equal(lost(schema(base.properties, ["query", "kind"])), true, "newly required");
    assert.equal(lost(schema({ ...base.properties, limit: { type: "number" } }, ["query", "limit"])), true, "a new property, required");
    assert.equal(lost(schema({ ...base.properties, kind: { type: "string", enum: ["a"] } }, ["query"])), true, "an enum value removed");
    assert.equal(lost(schema({ ...base.properties, query: { type: "string", enum: ["x"] } }, ["query"])), true, "values named where none were");
  });

  test("words, a new optional property, a value added, a requirement let go: the call still holds", () => {
    assert.equal(lost(base), false);
    assert.equal(lost(schema({ ...base.properties, query: { type: "string", description: "Other words." } }, ["query"])), false, "description only");
    assert.equal(lost({ ...base, description: "The tool's own words moved." }), false);
    assert.equal(lost(schema({ ...base.properties, limit: { type: "number" } }, ["query"])), false, "a new optional property");
    assert.equal(lost(schema({ ...base.properties, kind: { type: "string", enum: ["b", "a", "c"] } }, ["query"])), false, "an enum value added");
    assert.equal(lost(schema({ ...base.properties, kind: { type: "string" } }, ["query"])), false, "values no longer named");
    assert.equal(lost(schema(base.properties)), false, "nothing required now");
    assert.equal(lost(schema({ ...base.properties, query: { anyOf: [{ type: "string" }, { type: "number" }] } }, ["query"])), false, "a string still taken, among alternatives");
    const alt = schema({ v: { anyOf: [{ type: "string", description: "one" }, { type: "number" }] } });
    assert.equal(callLost(callShape(alt), callShape(schema({ v: { anyOf: [{ type: "string", description: "two" }, { type: "number" }] } }))), false, "alternatives whose words moved");
  });

  test("an array's items are read as a property of their own", () => {
    const list = schema({ ids: { type: "array", items: { type: "string" } } });
    assert.deepEqual(callShape(list).p, { ids: { t: "array" }, "ids[]": { t: "string" } });
    assert.equal(callLost(callShape(list), callShape(schema({ ids: { type: "array", items: { type: "number" } } }))), true);
    // (fails before: yes — the review of a18: an array's array was read no deeper than its own type)
    const grid = (/** @type {string} */ type) => schema({ rows: { type: "array", items: { type: "array", items: { type } } } });
    assert.deepEqual(callShape(grid("string")).p, { rows: { t: "array" }, "rows[]": { t: "array" }, "rows[][]": { t: "string" } });
    assert.equal(callLost(callShape(grid("string")), callShape(grid("number"))), true, "the inner items retyped");
  });

  // (fails before: yes — the review of a18: a new optional object that requires its own property read as a call's new
  // requirement, though no call made the first way sends that object)
  test("a requirement under a new optional object moves no call; one under an object the session read does", () => {
    assert.equal(lost(schema({ ...base.properties, filter: { type: "object", properties: { field: { type: "string" } }, required: ["field"] } }, ["query"])), false, "a new optional object");
    assert.equal(lost(schema({ ...base.properties, opts: { type: "object", properties: { deep: { type: "boolean" } }, required: ["deep"] } }, ["query"])), true, "an object it read, its property required now");
  });

  // (fails before: yes — the review of a18: a type that grew to take more read as retyped)
  test("a type that takes more holds a call; one that takes less does not", () => {
    const one = (/** @type {any} */ v) => schema({ v });
    const kept = (/** @type {any} */ was, /** @type {any} */ is) => !callLost(callShape(one(was)), callShape(one(is)));
    assert.equal(kept({ type: "string" }, { type: ["string", "null"] }), true, "null taken as well");
    assert.equal(kept({ type: ["null", "string"] }, { type: ["string", "null"] }), true, "the same types, named in another order");
    assert.deepEqual(callShape(one({ type: ["null", "string"] })), callShape(one({ type: ["string", "null"] })), "read as one shape, so the tools' print does not move");
    assert.equal(kept({ type: "integer" }, { type: "number" }), true, "an integer is a number");
    assert.equal(kept({ type: "number" }, { type: "integer" }), false, "a number is not always an integer");
    assert.equal(kept({ type: ["string", "null"] }, { type: "string" }), false, "null no longer taken");
    assert.equal(kept({ type: "string" }, {}), true, "no type named now");
  });

  // (fails before: yes — the review of a18: alternatives were one type, so one added read as retyped)
  test("an alternative added holds a call; one removed does not", () => {
    const alts = (/** @type {any[]} */ anyOf) => schema({ v: { anyOf } });
    const [s, n, b] = [{ type: "string" }, { type: "number" }, { type: "boolean" }];
    assert.equal(callLost(callShape(alts([s, n])), callShape(alts([n, s, b]))), false, "one added");
    assert.equal(callLost(callShape(alts([s, n])), callShape(alts([s]))), true, "one removed");
    assert.equal(callLost(callShape(schema({ v: { oneOf: [s, n] } })), callShape(alts([n, s]))), false, "oneOf read as anyOf");
  });

  // (fails before: yes — the review of a18: what an `allOf` or a local `$ref` holds was read as no property at all)
  test("what an allOf adds and a local $ref names is read as the properties they hold", () => {
    const merged = (/** @type {Record<string, any>} */ more) => ({ type: "object", allOf: [schema({ query: { type: "string" } }, ["query"]), schema(more)] });
    assert.deepEqual(callShape(merged({ limit: { type: "number" } })), { k: { t: "object", c: { allOf: [{ type: "object" }, { type: "object" }] } }, p: { limit: { t: "number" }, query: { t: "string" } }, r: ["query"] });
    assert.equal(callLost(callShape(merged({ limit: { type: "number" } })), callShape(merged({}))), true, "a property an allOf added, gone");
    const reffed = (/** @type {Record<string, any>} */ props) => ({ ...schema({ where: { $ref: "#/$defs/Where" } }), $defs: { Where: schema(props) } });
    assert.deepEqual(callShape(reffed({ path: { type: "string" } })).p, { where: { t: "object" }, "where.path": { t: "string" } });
    assert.equal(callLost(callShape(reffed({ path: { type: "string" } })), callShape(reffed({}))), true, "a property the reference named, gone");
    assert.equal(callLost(callShape(reffed({ path: { type: "string", description: "one" } })), callShape(reffed({ path: { type: "string", description: "two" } }))), false, "its words moved");
  });

  // (fails before: yes — the review of a18: words were left out by key wherever they stood, a property's own name too)
  test("a property named as words are is read as a property", () => {
    const named = schema({ description: { type: "string" }, title: { type: "string" } }, ["title"]);
    assert.deepEqual(callShape(named), { k: { t: "object" }, p: { description: { t: "string" }, title: { t: "string" } }, r: ["title"] });
    assert.equal(callLost(callShape(named), callShape(schema({ title: { type: "string" } }, ["title"]))), true, "the property named description, gone");
    const alt = (/** @type {Record<string, any>} */ props) => schema({ v: { anyOf: [{ type: "object", properties: props }, { type: "null" }] } });
    assert.equal(callLost(callShape(alt({ description: { type: "string" } })), callShape(alt({}))), true, "gone from an alternative");
  });

  // (fails before: yes — the P0 review of 12-18, finding 7: a bound held tighter was read as nothing, so a call made the
  // first way failed against it)
  test("a bound held tighter: the call may fail; one let go, loosened or the same holds", () => {
    const one = (/** @type {any} */ v) => schema({ v });
    const lostAs = (/** @type {any} */ was, /** @type {any} */ is) => callLost(callShape(one(was)), callShape(one(is)));
    const str = { type: "string" };
    assert.equal(lostAs(str, { ...str, maxLength: 10 }), true, "a bound new");
    assert.equal(lostAs({ ...str, maxLength: 10 }, { ...str, maxLength: 5 }), true, "a lower ceiling");
    assert.equal(lostAs({ type: "number", minimum: 0 }, { type: "number", minimum: 1 }), true, "a higher floor");
    assert.equal(lostAs(str, { ...str, pattern: "^a" }), true, "a pattern new");
    assert.equal(lostAs({ type: "number", multipleOf: 2 }, { type: "number", multipleOf: 4 }), true, "a multiple of more");
    assert.equal(lostAs({ type: "array", items: str }, { type: "array", items: str, uniqueItems: true }), true, "items held unique");
    assert.equal(callLost(callShape(base), callShape({ ...base, additionalProperties: false })), true, "no property but those named");
    assert.equal(lostAs({ ...str, maxLength: 5 }, { ...str, maxLength: 10 }), false, "a higher ceiling");
    assert.equal(lostAs({ ...str, maxLength: 5 }, str), false, "a bound let go");
    assert.equal(lostAs({ type: "number", minimum: 1 }, { type: "number", minimum: 0 }), false, "a lower floor");
    assert.equal(lostAs({ ...str, pattern: "^a" }, { ...str, pattern: "^a" }), false, "the same");
    assert.equal(lostAs({ type: "number", multipleOf: 4 }, { type: "number", multipleOf: 2 }), false, "a multiple of less");
    assert.equal(lostAs({ type: "array", items: str }, { type: "array", items: str, uniqueItems: false }), false, "a bound that holds to nothing");
    assert.equal(lostAs({ ...str, maxLength: 5 }, { ...str, maxLength: 5, description: "five at most" }), false, "its words moved");
  });

  // (fails before: yes — the P0 review of 12-18, finding 7: the input's own alternatives, and an object's, were not read)
  test("the input's own alternatives, and an object's: one removed narrows; one added, or all let go, does not", () => {
    const [a, b] = [schema({ a: { type: "string" } }, ["a"]), schema({ b: { type: "string" } }, ["b"])];
    const lostAs = (/** @type {any} */ was, /** @type {any} */ is) => callLost(callShape(was), callShape(is));
    assert.equal(lostAs({ anyOf: [a, b] }, { anyOf: [a] }), true, "a form of the input gone");
    assert.equal(lostAs({ anyOf: [a] }, { anyOf: [b, a] }), false, "one added");
    const either = (/** @type {any[] | null} */ anyOf) => ({ ...schema({ a: { type: "string" }, b: { type: "string" } }), ...(anyOf ? { anyOf } : {}) });
    assert.equal(lostAs(either([{ required: ["a"] }, { required: ["b"] }]), either([{ required: ["a"] }])), true, "b alone no longer enough");
    assert.equal(lostAs(either([{ required: ["a"] }, { required: ["b"] }]), either(null)), false, "neither needed now");
    assert.equal(lostAs(either(null), either([{ required: ["a"] }, { required: ["b"] }])), true, "one of them needed now");
  });

  // (fails before: yes — the P0 review of 12-18, finding 7: an alternative was read by the hash of its JSON as written, so
  // the same one with its keys in another order read as one gone)
  test("the same schema written otherwise is the same shape: its keys, alternatives and values in another order", () => {
    const one = (/** @type {any} */ v) => schema({ v });
    const was = one({ anyOf: [{ type: "string", maxLength: 3 }, { type: "object", properties: { x: { type: "string" } }, required: ["x"] }] });
    const is = one({ anyOf: [{ required: ["x"], properties: { x: { type: "string" } }, type: "object" }, { maxLength: 3, type: "string" }] });
    assert.equal(callLost(callShape(was), callShape(is)), false);
    assert.equal(JSON.stringify(callShape(is)), JSON.stringify(callShape(was)), "byte for byte, so the tools' print does not move");
    const values = (/** @type {any[]} */ e) => one({ enum: e });
    assert.equal(JSON.stringify(callShape(values([{ a: 1, b: 2 }, "x"]))), JSON.stringify(callShape(values(["x", { b: 2, a: 1 }]))), "values whose keys moved");
  });

  // (fails before: yes — alternatives were one type, read against no other: a type taken among them read as retyped)
  test("a type taken among alternatives, or alternatives as types: what was taken still is", () => {
    const one = (/** @type {any} */ v) => schema({ v });
    const lostAs = (/** @type {any} */ was, /** @type {any} */ is) => callLost(callShape(one(was)), callShape(one(is)));
    const [s, n] = [{ type: "string" }, { type: "number" }];
    assert.equal(lostAs(s, { anyOf: [s, { type: "null" }] }), false, "null taken as well");
    assert.equal(lostAs({ anyOf: [s, n] }, { type: ["number", "string"] }), false, "the same types, named as one");
    assert.equal(lostAs({ anyOf: [s, n] }, s), true, "a number no longer taken");
    assert.equal(lostAs(s, { anyOf: [{ ...s, maxLength: 5 }, { type: "null" }] }), true, "a string held to five now");
    assert.equal(lostAs({ ...s, maxLength: 5 }, { anyOf: [{ ...s, maxLength: 5 }, { type: "null" }] }), false, "held to five as it was");
  });

  // (a guard the mutation pass of rv7 asked for: forms of a schema no test read)
  test("null as nullable, a property forbidden, a tuple's items, both kinds of alternatives, alternatives past the depth read, values under a bound: each read as a call meets it", () => {
    const one = (/** @type {any} */ v) => schema({ v });
    const lostAs = (/** @type {any} */ was, /** @type {any} */ is) => callLost(callShape(one(was)), callShape(one(is)));
    const [s, n] = [{ type: "string" }, { type: "number" }];
    assert.equal(lostAs({ ...s, nullable: true }, s), true, "null no longer taken");
    assert.equal(lostAs(s, { ...s, nullable: true }), false, "null taken as well");
    assert.equal(lostAs(s, false), true, "the property forbidden");
    const tuple = (/** @type {any[]} */ items) => ({ type: "array", items });
    assert.equal(lostAs(tuple([s, n]), tuple([s, s])), true, "a tuple's second item retyped");
    assert.equal(lostAs(tuple([s, n]), tuple([s, n])), false, "the same tuple");
    const both = (/** @type {any[]} */ oneOf) => ({ anyOf: [s, n], oneOf });
    assert.equal(lostAs(both([{ maxLength: 3 }, { minimum: 0 }]), both([{ maxLength: 3 }])), true, "the oneOf beside an anyOf narrowed");
    /** `inner` under seven levels of alternatives, past the depth they are read to. @param {any} inner */
    const deep = (inner) => {
      let x = inner;
      for (let i = 0; i < 7; i++) x = { anyOf: [x, { type: "null" }] };
      return x;
    };
    assert.equal(lostAs(deep({ anyOf: [s, n] }), deep({ anyOf: [s] })), true, "alternatives past the depth, held as written");
    assert.equal(lostAs({ type: "array", contains: { enum: ["a", "b"] } }, { type: "array", contains: { enum: ["b", "a"] } }), false, "values under a bound, in another order");
  });

  // (fails before: yes — the P0 review of 12-18, R-9: the person's word was taken as the session's first read)
  test("what the person took: a tool moved as it stood then is taken; one moved since, or gone since, is not", () => {
    const tool = (/** @type {string} */ name, /** @type {any} */ props = {}) => ({ name, inputSchema: schema(props) });
    const first = toolsRead([{ server: "filament", tools: [tool("a", { k: { type: "string", enum: ["x", "y"] } }), tool("b"), tool("c")] }]);
    const then = toolsRead([{ server: "filament", tools: [tool("a", { k: { type: "string", enum: ["x"] } }), tool("c")] }]);
    const same = toolsRead([{ server: "filament", tools: [tool("a", { k: { type: "string", enum: ["x"] } })] }]);
    const since = toolsRead([{ server: "filament", tools: [tool("a", { k: { type: "string", enum: ["x", "z"] } }), tool("c")] }]);
    assert.deepEqual(notTaken(toolsMoved(first, then), null, then), toolsMoved(first, then), "nothing taken");
    assert.deepEqual(notTaken(toolsMoved(first, then), then, then), { gone: [], changed: [], added: [] }, "as it stood then");
    assert.deepEqual(notTaken(toolsMoved(first, same), then, same), { gone: ["filament/c"], changed: [], added: [] }, "c gone since");
    assert.deepEqual(notTaken(toolsMoved(first, since), then, since), { gone: [], changed: ["filament/a"], added: [] }, "a moved since");
  });

  // (fails before: yes — the lead's ruling on review #6: nothing told one stale change from another)
  test("a stale change as one key: a tool new since, or the tools listed otherwise, moves none of it; another gone, or one changed again, does", () => {
    const tool = (/** @type {string} */ name, /** @type {any} */ props = {}) => ({ name, inputSchema: schema(props) });
    const narrowed = tool("a", { k: { type: "string", enum: ["x"] } });
    const first = toolsRead([{ server: "filament", tools: [tool("a", { k: { type: "string", enum: ["x", "y"] } }), tool("b"), tool("c")] }]);
    const now = toolsRead([{ server: "filament", tools: [narrowed, tool("c")] }]);
    const key = staleChange(toolsMoved(first, now), now);
    const more = toolsRead([{ server: "filament", tools: [tool("d"), tool("c"), narrowed] }]);
    assert.equal(staleChange(toolsMoved(first, more), more), key, "d new, the rest listed otherwise");
    const gone = toolsRead([{ server: "filament", tools: [narrowed] }]);
    assert.notEqual(staleChange(toolsMoved(first, gone), gone), key, "c gone too");
    const again = toolsRead([{ server: "filament", tools: [tool("a", { k: { type: "string", enum: ["y"] } }), tool("c")] }]);
    assert.notEqual(staleChange(toolsMoved(first, again), again), key, "a changed again");
  });

  // (a guard: a read kept before the input's own kind was read is no read of it)
  test("a read kept in another form is none: the call may fail", () => {
    assert.equal(callLost(/** @type {any} */ ({ p: { query: ["string"] }, r: ["query"] }), callShape(base)), true);
  });
});

describe("what moved since a session first read its tools", () => {
  const tool = (/** @type {string} */ name, /** @type {any} */ inputSchema = base, description = `The ${name} tool.`) => ({ name, description, inputSchema });
  const first = toolsRead([{ server: "filament", tools: [tool("tasks"), tool("browser")] }, { server: "github", tools: [tool("search")] }]);

  test("a tool gone, or one whose input lost what its calls send, makes the session stale; one added does not", () => {
    const gone = toolsMoved(first, toolsRead([{ server: "filament", tools: [tool("tasks")] }, { server: "github", tools: [tool("search")] }]));
    assert.deepEqual(gone, { gone: ["filament/browser"], changed: [], added: [] });
    assert.equal(staleMaking(gone), true);
    const changed = toolsMoved(first, toolsRead([{ server: "filament", tools: [tool("tasks", schema({}, [])), tool("browser")] }, { server: "github", tools: [tool("search")] }]));
    assert.deepEqual(changed.changed, ["filament/tasks"]);
    assert.equal(staleMaking(changed), true);
    const added = toolsMoved(first, toolsRead([{ server: "filament", tools: [tool("tasks"), tool("browser"), tool("space")] }, { server: "github", tools: [tool("search")] }]));
    assert.deepEqual(added, { gone: [], changed: [], added: ["filament/space"] });
    assert.equal(staleMaking(added), false);
  });

  // (a18b, the lead's condition on ruling 3 of 12-18) A session that first read the agent tool's kind field with the tags
  // it took then, the field taking any tag since version 144: no call made its first way is lost, so it goes on.
  test("the agent tool's kind field losing its tags whole, at the update to version 144, moves nothing", () => {
    for (const machines of [false, true]) {
      const now = /** @type {any} */ (coderAgentToolFor({ asks: [], machines }));
      const then = { ...now.input_schema, properties: { ...now.input_schema.properties, subagent_type: { type: "string", enum: ["builder", "reviewer", "pm"], description: "builder (the default): …" } } };
      const read = (/** @type {any} */ inputSchema) => toolsRead([{ server: "filament", tools: [{ name: "agent", description: now.description, inputSchema }] }]);
      const moved = toolsMoved(read(then), read(now.input_schema));
      assert.deepEqual(moved, { gone: [], changed: [], added: [] });
      assert.equal(staleMaking(moved), false);
    }
  });

  // (fails before: yes — the lead's reply to lt_a9458d1c: a door server whose words move between listings made every
  // turn go fresh)
  test("a server whose tools' words move between listings moves nothing", () => {
    const again = toolsRead([{ server: "filament", tools: [tool("tasks"), tool("browser")] }, { server: "github", tools: [tool("search", base, `Searched at ${Date.now()}.`)] }]);
    assert.equal(staleMaking(toolsMoved(first, again)), false);
  });

  test("a change undone is none; a server that does not answer now moves nothing", () => {
    assert.deepEqual(toolsMoved(first, first), { gone: [], changed: [], added: [] });
    const down = toolsRead([{ server: "filament", tools: [tool("tasks"), tool("browser")] }]);
    assert.equal(staleMaking(toolsMoved(first, down)), true, "a server gone is its tools gone");
    assert.equal(staleMaking(toolsMoved(first, down, ["github"])), false, "one that does not answer is not known to have moved");
  });

  test("a session that goes on holds what it first read, with the tools new since as they are", () => {
    const now = toolsRead([{ server: "filament", tools: [tool("tasks", schema({}, [])), tool("browser"), tool("space")] }, { server: "linear", tools: [tool("issues")] }]);
    const held = withAdded(first, now);
    assert.deepEqual(held.filament.tasks, first.filament.tasks, "the definition it first read");
    assert.ok(held.filament.space && held.linear.issues, "the new ones");
    assert.deepEqual(held.github, first.github);
  });

  test("in the person's words", () => {
    assert.equal(movedWords({ gone: ["filament/browser", "github/search"], changed: ["filament/tasks"], added: ["filament/space"] }), "Filament's browser; github's search are gone, and Filament's tasks takes its input otherwise");
    assert.equal(movedWords({ gone: ["filament/a", "filament/b", "filament/c", "filament/d"], changed: [], added: [] }), "Filament's a, b, c and 1 more are gone");
  });

  // (fails before: yes — the record was not kept: after a restart a session's first read was not known)
  test("what each session first read survives a restart, kept once in the session map however many sessions read it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-tools-read-"));
    try {
      const stateFile = join(dir, "acp-sessions.json");
      const map = new SessionMap({ stateFile });
      const other = toolsRead([{ server: "filament", tools: [tool("tasks")] }]);
      map.set("a", { sessionId: "s-a", toolsRead: first });
      map.set("b", { sessionId: "s-b", toolsRead: toolsRead([{ server: "filament", tools: [tool("tasks"), tool("browser")] }, { server: "github", tools: [tool("search")] }]) });
      map.set("c", { sessionId: "s-c", toolsRead: other });
      map.save();
      await map.finishSaves();
      assert.equal(Object.keys(JSON.parse(readFileSync(stateFile, "utf8")).shared).length, 2, "two reads, each once");
      const back = new SessionMap({ stateFile });
      back.load();
      assert.deepEqual([back.get("a")?.toolsRead, back.get("b")?.toolsRead, back.get("c")?.toolsRead], [first, first, other]);
      assert.equal(staleMaking(toolsMoved(back.get("a")?.toolsRead, toolsRead([{ server: "filament", tools: [tool("tasks")] }]))), true, "weighed after the restart as before it");
    } finally {
      await removeDirs(dir);
    }
  });
});

describe("a session whose agent keeps what it first read, at the bridge", () => {
  let dir = "";
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "filament-tools-read-bridge-"));
  });
  after(async () => {
    await removeDirs(dir);
  });
  /** JSON lines of a file, oldest first. @param {string} file */
  const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** An agent the catalogue does not know, so it keeps the definitions it first read. @param {string} id @param {Record<string, string>} [env] */
  const agent = (id, env = {}) => ({ id, name: id, acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CALLS: join(dir, `${id}-calls.jsonl`), FAKE_ACP_LOG: join(dir, `${id}-prompts.jsonl`), FAKE_ACP_SESSION_CAPS: "resume,close", ...env }, cwdDefault: dir, permissions: "allow-all" } });
  /** How its sessions opened, in order. @param {string} id */
  const opens = (id) => lines(join(dir, `${id}-calls.jsonl`)).filter((c) => /^session\/(new|load|resume)$/.test(c.method)).map((c) => c.method);
  /** Filament's tasks tool as a session reads it, its `kind` taking `kinds`. @param {string[]} kinds */
  const tasks = (kinds) => toolsRead([{ server: "filament", tools: [{ name: "tasks", inputSchema: schema({ kind: { type: "string", enum: kinds } }) }] }]);
  /** A bridge on `stateFile` whose address serves what `served.now` holds. @param {string} stateFile @param {{ now: any }} served */
  const bridge = (stateFile, served) => {
    const b = new AcpBridge(/** @type {any} */ ({ log: () => {}, stateFile }));
    b.toolsReadFor = async () => ({ read: served.now, unknown: [] });
    return b;
  };
  /**
   * A turn of chat `chat` (the agent's name where none is named), Filament's server given where its graph is on, on
   * compaction `base`; `resume` the session its `#id` names; `stale` what the chat says of a session whose tools moved.
   * @param {AcpBridge} b @param {any} up @param {string} text @param {{ graph?: boolean, base?: number, chat?: string, resume?: string, stale?: any }} [o]
   */
  const turn = async (b, up, text, { graph = true, base = 0, chat = up.id, resume, stale } = {}) => {
    /** @type {any[]} */
    const events = [];
    const out = await b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: { model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] }, headers: { [COMPACTION_HEADER]: String(base) }, conversationId: chat, toolsAt: { chain: chat, turn: "t", graph }, mcpBase: "http://127.0.0.1:9", onEvent: (/** @type {any} */ e) => void events.push(e), ...(resume ? { resumeSessionId: resume } : {}), ...(stale ? { toolsStale: stale } : {}) });
    return { notes: /** @type {string[]} */ (out.notes), said: events.filter((e) => e.type === "text" && e.own).map((e) => e.text).join(""), steps: events.filter((e) => e.type === "step").map((e) => e.step) };
  };
  const LET_GO = /keeps the tool definitions session \S+ first read, and .* since: the session was let go/;

  // (fails before: yes — the mutation pass of a18: a turn that gave no server of Filament's read nothing, so a session
  // that had read Filament's tools went on calling them)
  test("Filament's server no longer given: the tools it read are gone, and a fresh session starts", async () => {
    const up = agent("ungiven");
    const b = bridge(join(dir, "ungiven.json"), { now: tasks(["a"]) });
    try {
      await turn(b, up, "one");
      const two = await turn(b, up, "two", { graph: false });
      assert.ok(two.notes.some((n) => LET_GO.test(n) && n.includes("Filament's tasks is gone")), two.notes.join("\n"));
      assert.deepEqual(opens("ungiven"), ["session/new", "session/new"]);
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the mutation pass of a18: a session kept before its first read was, opened with no server of
  // Filament's, read as not known after a restart and let go, though it had read none of Filament's tools)
  test("a session opened with no server of Filament's, kept before its first read was: after a restart it goes on, Filament's tools new to it", async () => {
    const up = agent("unread");
    const stateFile = join(dir, "unread.json");
    const served = { now: tasks(["a"]) };
    const one = bridge(stateFile, served);
    /** @type {AcpBridge | null} */
    let two = null;
    try {
      await turn(one, up, "one", { graph: false });
      const conv = [...one.convs.values()].find((c) => c.upstreamId === "unread");
      assert.ok(conv?.opened && conv.toolsRead, "opened, and what it read kept");
      delete conv.toolsRead;
      one.convs.save();
      await one.convs.finishSaves();
      await one.shutdown();
      two = bridge(stateFile, served);
      const after = await turn(two, up, "two");
      assert.ok(!after.notes.some((n) => LET_GO.test(n)), after.notes.join("\n"));
      assert.deepEqual(opens("unread"), ["session/new", "session/resume"]);
    } finally {
      await one.shutdown();
      await two?.shutdown();
    }
  });

  // (fails before: yes — the mutation pass of a18: a turn that leaves its session for a compaction since weighed that
  // session's tools too, and said it went stale)
  test("a turn a compaction moves to a fresh session weighs nothing of the one it leaves", async () => {
    const up = agent("compacted");
    const served = { now: tasks(["a"]) };
    const b = bridge(join(dir, "compacted.json"), served);
    try {
      await turn(b, up, "one");
      served.now = toolsRead([{ server: "filament", tools: [] }]);
      const two = await turn(b, up, "two", { base: 4 });
      assert.ok(!two.notes.some((n) => /keeps the tool definitions/.test(n)) && !/Fresh .* session: it keeps/.test(two.said), [...two.notes, two.said].join("\n"));
      assert.deepEqual(opens("compacted"), ["session/new", "session/new"]);
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the mutation pass of a18: the chat's card weighed the session a rewind leaves, not the one its
  // next turn goes back to)
  test("the card's words weigh the session the chat's next turn goes on in, not one a rewind leaves", async () => {
    const up = agent("rewound");
    const served = { now: tasks(["a"]) };
    const b = bridge(join(dir, "rewound.json"), served);
    try {
      await turn(b, up, "one");
      const conv = [...b.convs.values()].find((c) => c.upstreamId === "rewound");
      assert.ok(conv);
      conv.basedOn = 4;
      conv.before = { ...conv, sessionId: "older", basedOn: 0, before: null };
      served.now = toolsRead([{ server: "filament", tools: [] }]);
      const where = { upstream: up, conversationId: "rewound" };
      assert.equal(await b.staleTools({ ...where, base: 4 }), "Filament's tasks is gone");
      assert.equal(await b.staleTools({ ...where, base: 0 }), null, "a rewind goes back to the session before it");
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the mutation pass of a18: a session opened again took what it reads now as what it first read,
  // so a change that undid what it held read as none)
  test("a session opened again keeps what it first read, with the tools new since", async () => {
    const up = agent("reopened");
    const served = { now: tasks(["a"]) };
    const b = bridge(join(dir, "reopened.json"), served);
    try {
      await turn(b, up, "one");
      served.now = { filament: { ...tasks(["a", "b"]).filament, space: callShape(schema({})) } };
      b.letGo("reopened");
      await turn(b, up, "two");
      assert.deepEqual(opens("reopened"), ["session/new", "session/resume"]);
      const conv = [...b.convs.values()].find((c) => c.upstreamId === "reopened");
      assert.deepEqual(conv?.toolsRead, { filament: { ...tasks(["a"]).filament, space: callShape(schema({})) } });
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the mutation pass of a18: a session a `#id` took in was read as having read none of Filament's
  // tools, or as not known, though a chat here had kept what it first read before a compaction moved it on)
  test("a session a #id takes in keeps what it first read in the chat that held it, one a compaction moved on from too; not known where that chat kept none", async () => {
    const up = agent("takenin", { FAKE_ACP_ALLOW_LOAD: "1" });
    /** @type {{ now: import("../src/core/tools-read.js").ToolsRead }} */
    const served = { now: { filament: { ...tasks(["a"]).filament, retired: callShape(schema({})) } } };
    const b = bridge(join(dir, "takenin.json"), served);
    try {
      await turn(b, up, "one", { chat: "holder", resume: "sess_old1" });
      const held = [...b.convs.values()].find((c) => c.sessionId === "sess_old1");
      assert.ok(held?.toolsRead?.filament?.retired, "what it first read, kept in the chat that took it in");
      // The holder's chat compacted onto a fresh session since: the one it took in is its session from before.
      held.before = { ...held, before: null };
      held.sessionId = "sess_later";
      served.now = tasks(["a"]);
      await turn(b, up, "two", { chat: "taker", resume: "sess_old1" });
      const next = await turn(b, up, "three", { chat: "taker" });
      assert.ok(next.notes.some((n) => LET_GO.test(n) && n.includes("Filament's retired is gone")), next.notes.join("\n"));
      // One the chat that holds it kept no read of, as before a18: not known where it is taken in either, so it goes
      // fresh once.
      await turn(b, up, "one", { chat: "unread", resume: "sess_old2" });
      const unread = [...b.convs.values()].find((c) => c.sessionId === "sess_old2");
      assert.ok(unread?.toolsRead);
      delete unread.toolsRead;
      await turn(b, up, "two", { chat: "unknowing", resume: "sess_old2" });
      const after = await turn(b, up, "three", { chat: "unknowing" });
      assert.ok(after.notes.some((n) => LET_GO.test(n) && n.includes("and Filament was updated since")), after.notes.join("\n"));
    } finally {
      await b.shutdown();
    }
  });

  /** The bridge on `stateFile` started again, its map saved first. @param {AcpBridge} b @param {string} stateFile @param {{ now: any }} served */
  const restarted = async (b, stateFile, served) => {
    b.convs.save();
    await b.convs.finishSaves();
    await b.shutdown();
    return bridge(stateFile, served);
  };

  // (fails before: yes — the P0 review of 12-18, R-9: the person's Send as it is took the tools as they stood for what
  // the session first read, so a change since that its calls fail against went on unasked)
  test("Send as it is: the session holds what it first read still; the same change asks nothing again, after a restart too, and one since does", async () => {
    const up = agent("asis");
    const stateFile = join(dir, "asis.json");
    const served = { now: tasks(["a", "b"]) };
    let b = bridge(stateFile, served);
    const where = { upstream: up, conversationId: "asis", base: 0 };
    try {
      await turn(b, up, "one");
      served.now = tasks(["a"]);
      assert.equal(await b.staleTools(where), "Filament's tasks takes its input otherwise");
      const two = await turn(b, up, "two", { stale: async () => ({ goOn: "you chose Send as it is", chosen: true }) });
      assert.ok(two.notes.some((n) => /it goes on in it as it is, as you chose Send as it is/.test(n)), two.notes.join("\n"));
      assert.deepEqual([...b.convs.values()].find((c) => c.upstreamId === "asis")?.toolsRead, tasks(["a", "b"]), "what it first read, which it holds");
      assert.equal(await b.staleTools(where), null, "the same change asks nothing again");
      b = await restarted(b, stateFile, served);
      const three = await turn(b, up, "three");
      assert.ok(!three.notes.some((n) => LET_GO.test(n)), three.notes.join("\n"));
      assert.equal(await b.staleTools(where), null, "nor after a restart, its address served again");
      // A change since that its calls fail against, though the tools as taken would take them: `c` new, `b` gone still.
      served.now = tasks(["a", "c"]);
      assert.equal(await b.staleTools(where), "Filament's tasks takes its input otherwise");
      const four = await turn(b, up, "four");
      assert.ok(four.notes.some((n) => LET_GO.test(n)), four.notes.join("\n"));
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the range read for 0.9.94: a session opened before Filament kept what it read went on past the
  // update's card for one turn, then was let go at the next, though the person had chosen Send as it is)
  test("a session whose first read is not known: Send as it is takes the tools as they stand then, so the turns after go on, after a restart too, and a change since is weighed", async () => {
    const up = agent("unknown");
    const stateFile = join(dir, "unknown.json");
    const served = { now: tasks(["a", "b"]) };
    let b = bridge(stateFile, served);
    const where = { upstream: up, conversationId: "unknown", base: 0 };
    try {
      await turn(b, up, "one");
      const conv = [...b.convs.values()].find((c) => c.upstreamId === "unknown");
      assert.ok(conv?.toolsRead, "what it read kept");
      delete conv.toolsRead;
      b = await restarted(b, stateFile, served);
      const two = await turn(b, up, "two", { stale: async () => ({ goOn: "you chose Send as it is", chosen: true }) });
      assert.ok(two.notes.some((n) => /it goes on in it as it is, as you chose Send as it is/.test(n)), two.notes.join("\n"));
      const three = await turn(b, up, "three");
      assert.ok(!three.notes.some((n) => LET_GO.test(n)), three.notes.join("\n"));
      b = await restarted(b, stateFile, served);
      const four = await turn(b, up, "four");
      assert.ok(!four.notes.some((n) => LET_GO.test(n)), four.notes.join("\n"));
      served.now = tasks(["a"]);
      assert.equal(await b.staleTools(where), "Filament's tasks takes its input otherwise", "a change since the person's word");
      const five = await turn(b, up, "five");
      assert.ok(five.notes.some((n) => LET_GO.test(n)), five.notes.join("\n"));
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the lead's ruling on review #6: a session that went on past its stale tools, their summary not
  // written, was weighed as if it never had, and said so again, at every message)
  test("a stale change the session went on past: the same change under that compaction is told how it went, and said once, after a restart too; another change is weighed anew", async () => {
    const up = agent("wentpast");
    const stateFile = join(dir, "wentpast.json");
    const served = { now: tasks(["a", "b"]) };
    let b = bridge(stateFile, served);
    /** @type {any[]} */
    const went = [];
    const stale = async (/** @type {any} */ o) => (went.push(o.went), { goOn: "its summary was not written (overloaded)", tried: true });
    const GOES_ON = /it goes on in it as it is, as its summary was not written \(overloaded\)/;
    try {
      await turn(b, up, "one");
      served.now = tasks(["a"]);
      const two = await turn(b, up, "two", { stale });
      assert.ok(two.notes.some((n) => GOES_ON.test(n)), two.notes.join("\n"));
      assert.match(two.said, /goes on in its session with the tool definitions it first read/);
      const three = await turn(b, up, "three", { stale });
      assert.ok(!three.notes.some((n) => GOES_ON.test(n)), three.notes.join("\n"));
      assert.doesNotMatch(three.said, /tool definitions/);
      b = await restarted(b, stateFile, served);
      const four = await turn(b, up, "four", { stale });
      assert.ok(!four.notes.some((n) => GOES_ON.test(n)), four.notes.join("\n"));
      served.now = tasks(["c"]);
      const five = await turn(b, up, "five", { stale });
      assert.ok(five.notes.some((n) => GOES_ON.test(n)), five.notes.join("\n"));
      const tried = { why: "its summary was not written (overloaded)", tried: true };
      assert.deepEqual(went, [null, tried, tried, null]);
    } finally {
      await b.shutdown();
    }
  });

  // (a guard: what the chat could not say, failing, may have paid for a summary already)
  test("a chat that fails to say how its session goes on past a stale change: it goes on, and the same change is told it was tried", async () => {
    const up = agent("wentfail");
    const served = { now: tasks(["a", "b"]) };
    const b = bridge(join(dir, "wentfail.json"), served);
    /** @type {any[]} */
    const went = [];
    const stale = async (/** @type {any} */ o) => {
      went.push(o.went);
      throw new Error("no copy");
    };
    try {
      await turn(b, up, "one");
      served.now = tasks(["a"]);
      const two = await turn(b, up, "two", { stale });
      assert.ok(two.notes.some((n) => /it goes on in it as it is, as Filament could not make its copy ready for a fresh session \(no copy\)/.test(n)), two.notes.join("\n"));
      await turn(b, up, "three", { stale });
      assert.deepEqual(went, [null, { why: "Filament could not make its copy ready for a fresh session (no copy)", tried: true }]);
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the P0 review of 12-18, R-9: a session a `#id` named, let go as its tools went stale, came back
  // as the turn began again in a fresh one, read as having read none of Filament's tools)
  test("a session a #id names, let go as its tools went stale: neither the turn's fresh start nor a turn after a restart takes it in again; another chat that does knows what it read", async () => {
    const up = agent("namedgo", { FAKE_ACP_ALLOW_LOAD: "1" });
    const stateFile = join(dir, "namedgo.json");
    const served = { now: tasks(["a", "b"]) };
    let b = bridge(stateFile, served);
    const LEFT = '"sess_old1" names session sess_old, which this chat left for another: it goes on without it';
    try {
      await turn(b, up, "one", { resume: "sess_old1" });
      served.now = tasks(["a"]);
      const two = await turn(b, up, "two", { resume: "sess_old1" });
      assert.ok(two.notes.some((n) => LET_GO.test(n)) && two.notes.some((n) => n.endsWith(LEFT)), two.notes.join("\n"));
      b = await restarted(b, stateFile, served);
      const three = await turn(b, up, "three", { resume: "sess_old1" });
      assert.ok(three.notes.some((n) => n.endsWith(LEFT)), three.notes.join("\n"));
      // Known by its id as one the chat left, the turn's fresh start does not look for it in its agent's list: the page
      // says no resuming.
      assert.deepEqual(two.steps.filter((s) => s === "resuming"), []);
      // Named by the title its agent gave it, it is found in that list as the one the chat left.
      const four = await turn(b, up, "four", { resume: "old chat" });
      assert.ok(four.notes.some((n) => n.endsWith('"old chat" names session sess_old, which this chat left for another: it goes on without it')), four.notes.join("\n"));
      assert.notEqual([...b.convs.values()].find((c) => c.upstreamId === "namedgo")?.sessionId, "sess_old1");
      const opened = opens("namedgo");
      assert.equal(opened.filter((m) => m === "session/new").length, 1, opened.join(", "));
      const old = lines(join(dir, "namedgo-calls.jsonl")).filter((c) => /^session\/(load|resume)$/.test(c.method) && c.sessionId === "sess_old1");
      assert.equal(old.length, 1, `opened once, by the first turn: ${JSON.stringify(old)}`);
      // Another agent's session of the same id is none the chat left: taken in, it reads Filament's tools as they stand.
      const another = agent("namedgo2", { FAKE_ACP_ALLOW_LOAD: "1" });
      await turn(b, another, "one", { resume: "sess_old1" });
      const on = await turn(b, another, "two");
      assert.ok(!on.notes.some((n) => LET_GO.test(n)), on.notes.join("\n"));
      // Taken in by another chat, it is weighed by what it first read: its tools are stale there too.
      await turn(b, up, "one", { chat: "other", resume: "sess_old1" });
      const next = await turn(b, up, "two", { chat: "other" });
      assert.ok(next.notes.some((n) => LET_GO.test(n) && n.includes("Filament's tasks takes its input otherwise")), next.notes.join("\n"));
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the same cause: the turn after a compaction moved the chat on took the session its `#id` named
  // in again, which holds the chat from before the compaction)
  test("a session a #id names, which a compaction moved the chat on from: the turn after goes on where the chat went", async () => {
    const up = agent("namedcompacted", { FAKE_ACP_ALLOW_LOAD: "1" });
    const b = bridge(join(dir, "namedcompacted.json"), { now: tasks(["a"]) });
    try {
      await turn(b, up, "one", { resume: "sess_old1" });
      await turn(b, up, "two", { resume: "sess_old1", base: 4 });
      const three = await turn(b, up, "three", { resume: "sess_old1", base: 4 });
      assert.ok(three.notes.some((n) => n.includes("which this chat left for another")), three.notes.join("\n"));
      assert.equal(opens("namedcompacted").at(-1), "session/new", opens("namedcompacted").join(", "));
    } finally {
      await b.shutdown();
    }
  });
});

describe("whose agent reads its tools anew", () => {
  // (fails before: yes — the parity probe's `toolsMove` on the pinned versions: Codex 0.177.1 and Antigravity 1.5.29
  // read them anew, Claude Code 0.117.1 keeps the first)
  test("as the catalogue says, from the probes; any other keeps what it first read", () => {
    assert.equal(agentToolsAnew({ type: "codex" }), true);
    assert.equal(agentToolsAnew({ type: "acp", acp: { command: "agy" } }), true);
    assert.equal(agentToolsAnew({ type: "acp", acp: { command: "claude-agent-acp" } }), false);
    assert.equal(agentToolsAnew({ type: "cursor-sdk" }), false);
    assert.equal(agentToolsAnew({ type: "acp", acp: { command: "some-new-agent" } }), false);
    assert.equal(agentToolsAnew(null), false);
  });
});
