// @ts-check
// The remote-agents plan's s-tools: the agent tool — the loop's and a coding agent's — takes machine, list_machines and
// cwd, and its text says in one sentence where such a sub-agent runs. c-tools does the same for bash_background and a
// coding agent's background_command: machine and cwd, and one sentence; rt2a for the thread tool: machine, and one
// sentence (version 134). Since version 144 (a18b, the lead's ruling 3 of 12-18) they take them wherever the chat may
// send work to a machine of this Filament's at all — a fact of the chat, never of what is paired now: a pairing moves no
// tool's bytes, the machines paired are named in the list beside the agent tool (tools.js `launchesNow`), and a call
// that names a machine none is kept as is refused in words that say how to pair one. Another machine's agents' chat
// and a sub-agent take none.
import { toolGuide } from "../src/app/agent/tool-guides.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { PROMPT_VERSION, TOOL_TEXT } from "../src/app/agent/prompt.js";
import { AGENT_TOOL, COMMAND_MACHINE_FIELDS, agentsMachines, coderAgentToolFor, launchKey, launchesNow, loopToolArgs } from "../src/app/agent/tools.js";
import { BACKGROUND_COMMAND_TOOL, createBackgroundCommands } from "../src/app/agent/commands.js";
import { HAND_TOOLS } from "../src/adapters/tools/hands.js";
import { THREAD_TOOL_THERE } from "../src/app/agent/thread-tool.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { asV116Tools, asV119Tools, asV122Tools } from "./helpers/words-then.js";
import { removeDirs } from "./helpers/wait.js";

const sha = (/** @type {unknown} */ x) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
// The tools a chat that sends no work to a machine is offered, whole: main's, byte for byte (version 105's, pinned again
// as main's was merged). A release that changes them on purpose pins them again; version 117 moved the agent tool's
// line on what a sub-agent goes without alone, read back as version 116's (asV116Tools); version 120 a coding agent's
// task field alone, read back as version 119's (asV119Tools); version 122 both tools' stop and their sentences on it
// (ag-stop), read back as version 121's by the same two, first of all; version 127 both tools' attach, read back as
// version 126's by the same two, first of all; version 144 the kind field's words and enum (a18b), read back as version
// 143's by the same two, first of all.
const LOOP_AGENT_TOOL_SHA = "4bdb16d0b07eeea317232afc2947400321f00400a6d941ca85bf176a4226b6f4";
const CODER_AGENT_TOOL_SHA = "d8a867a55fe7ae3e2de6c91d3ab45293e946b5a8931d167c654a77044d514311";
// bash_background as main sends it, whole (version 105's; version 123 adds its sentence on the filtered environment,
// which asV122Tools takes back). background_command's words name this machine's shell, so it is held to the tool as it
// is defined (`BACKGROUND_COMMAND_TOOL`) and its own fields instead.
const BASH_BACKGROUND_SHA = "d8f77193cf181d430f5ecb7c385b8b739e20d8bac50aee0c5002db20188acffb";
const BASH_BACKGROUND_KEYS = ["command", "grace", "watch"];
const BACKGROUND_COMMAND_KEYS = ["command", "description", "watch", "id", "stop", "list"];
const COMMAND_MACHINE_KEYS = ["machine", "cwd"];
/** bash_background as the hands define it. */
const OWN_BASH_BACKGROUND = /** @type {any} */ (HAND_TOOLS.find((t) => t.name === "bash_background"));
/** A tool as a coding agent's list gives it, in the shape the loop's are. @param {any} t */
const asDefined = (t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema });
const OWN_KEYS = ["action", "description", "prompt", "subagent_type", "saved_agent", "model", "provider", "effort", "run_in_background", "agent_id", "stop", "apply_changes", "overlap", "reason", "mark_applied", "sync", "context", "changes", "attach", "check", "list_models"];
const CODER_KEYS = ["action", "description", "prompt", "subagent_type", "saved_agent", "model", "provider", "effort", "run_in_background", "agent_id", "stop", "apply_changes", "overlap", "reason", "mark_applied", "sync", "task", "context", "changes", "attach", "check", "list_models"];
const MACHINE_KEYS = ["machine", "cwd", "list_machines"];
/** @type {import("../src/app/agent/tools.js").Askable[]} */
const ASKS = [
  { tag: "pm", name: "PM", goodFor: "Scope, priority and what to leave out.", may: "read", from: null },
  { tag: "designer", name: "Designer", goodFor: "How it reads and feels", may: "read", from: null },
];
/** A row of remotes.json: `scope` "agent" for an agents' device, "full" for the person's. */
const remote = (/** @type {string} */ name, /** @type {string} */ scope) => ({ name, url: "https://127.0.0.1:1", token: `tok-${name}-${scope}`, machine: { id: `id-${name}`, name }, device: { id: `dev-${name}`, name: "here", scope }, connectedAt: 1 });
/** The machines store as the agent tools read it, counting its reads. @param {any[]} rows */
const storeOf = (rows) => {
  const s = { reads: 0, list: () => (s.reads++, rows.map(({ token: _t, ...m }) => m)) };
  return s;
};

test("the version is 144", () => {
  assert.equal(PROMPT_VERSION, 144);
});

// (fails before: no — it guards that a chat that sends no work to a machine is offered the agent tool it always was,
// byte for byte, both the loop's and a coding agent's)
describe("no machine field: the tool as it was", () => {
  test("the loop's agent tool and a coding agent's, whole", () => {
    for (const set of [loopToolArgs({}), loopToolArgs({ machines: false }), loopToolArgs({ machines: true, disabled: ["agent"] })]) {
      const agent = set.find((t) => t.name === "agent");
      if (agent) assert.equal(agent, AGENT_TOOL);
    }
    assert.equal(sha(asV116Tools(AGENT_TOOL)), LOOP_AGENT_TOOL_SHA);
    assert.deepEqual(Object.keys(AGENT_TOOL.input_schema.properties), OWN_KEYS);
    // With the agent tool off, bash_background still takes machine (c-tools, below), and so does thread (rt2a, the
    // remote threads plan): with the three off, nothing moves; with the agent tool and bash_background off, thread alone.
    const off = ["agent", "bash_background", "thread"];
    assert.equal(sha(loopToolArgs({ machines: true, disabled: off })), sha(loopToolArgs({ disabled: off })), "with the agent tool, bash_background and thread off, nothing moves");
    const threadOn = loopToolArgs({ machines: true, disabled: ["agent", "bash_background"] });
    assert.deepEqual(
      threadOn.map((t) => (t.name === "thread" ? t : sha(t))),
      loopToolArgs({ disabled: ["agent", "bash_background"] }).map((t) => (t.name === "thread" ? THREAD_TOOL_THERE : sha(t))),
      "with the agent tool and bash_background off, thread alone takes machine",
    );
    const coder = coderAgentToolFor({ asks: [], machines: false });
    assert.equal(coder, coderAgentToolFor({ asks: [] }));
    assert.equal(sha(asV119Tools(coder)), CODER_AGENT_TOOL_SHA);
    assert.deepEqual(Object.keys(coder.input_schema.properties), CODER_KEYS);
  });

  // (fails before: yes — the session's word hashed the saved agents' lines, so a card's edit reopened the session)
  test("the session's word is the tool's own bytes: the saved agents named move neither", () => {
    for (const machines of [false, true]) {
      const tool = coderAgentToolFor({ asks: [], machines });
      assert.equal(launchKey({ asks: [], machines }), sha(tool).slice(0, 16), "a word of its bytes");
      assert.equal(coderAgentToolFor({ asks: ASKS, machines }), tool, "one frozen tool whoever the session names");
      assert.equal(launchKey({ asks: ASKS, machines }), launchKey({ asks: [], machines }));
    }
    assert.notEqual(launchKey({ asks: [], machines: true }), launchKey({ asks: [], machines: false }), "a changed tool is a changed word: the session takes it as it opens");
  });

  test("a person's device alone is no machine for its agents", () => {
    assert.deepEqual(agentsMachines(null), []);
    assert.deepEqual(agentsMachines(/** @type {any} */ (storeOf([]))), []);
    assert.deepEqual(agentsMachines(/** @type {any} */ (storeOf([remote("Mac", "full")]))), []);
    assert.deepEqual(agentsMachines(/** @type {any} */ (storeOf([remote("Mac", "full"), remote("Mac", "agent")]))), ["Mac"]);
  });
});

// (fails before: yes — the agent tool had no machine, list_machines or cwd, and its text never said a sub-agent could run
// on another machine, though a launch there was taken: no model knew to ask for one)
describe("machine, list_machines and cwd", () => {
  test("the loop's agent tool: its three fields after its own, its sentence after its text", () => {
    const agent = loopToolArgs({ machines: true }).find((t) => t.name === "agent");
    assert.notEqual(agent, AGENT_TOOL);
    assert.ok(Object.isFrozen(agent));
    assert.equal(agent.description, `${TOOL_TEXT.agent} ${TOOL_TEXT.agentMachine}`);
    assert.deepEqual(Object.keys(agent.input_schema.properties), [...OWN_KEYS, ...MACHINE_KEYS]);
    const p = agent.input_schema.properties;
    assert.deepEqual([p.machine.type, p.cwd.type, p.list_machines.type], ["string", "string", "boolean"]);
    for (const k of OWN_KEYS) assert.equal(JSON.stringify(p[k]), JSON.stringify(AGENT_TOOL.input_schema.properties[k]), `${k} as it was`);
    assert.equal(loopToolArgs({ machines: true }).find((t) => t.name === "agent"), agent, "one frozen tool, the same bytes each turn");
  });

  // (fails before: yes — the tool named the machines kept and the saved agents, so a pairing or a card's edit moved it)
  test("who it launches and the machines paired are said beside the tool, never in it", () => {
    const list = launchesNow({ asks: ASKS, machines: ["Mac", "Build box"] }, "your tools");
    assert.match(list, /^Who Filament's agent tool launches now \(subagent_type\): builder \(the default\): your tools under this session's permission mode\. reviewer: read-only/);
    assert.match(list, /\nSaved agents you may ask, by tag: `pm` \(PM\): Scope, priority and what to leave out \(reads only\)\. `designer` \(Designer\): How it reads and feels \(reads only\)\./);
    assert.match(list, /\nMachines paired for Filament's agents \(machine\): Mac, Build box\.$/);
    assert.match(launchesNow({ machines: [] }, "your tools"), /\nNo machine is paired for Filament's agents now\.$/);
    assert.doesNotMatch(launchesNow({}, "your tools"), /[Mm]achine/, "a chat whose tool takes no machine hears of none");
    for (const t of [AGENT_TOOL, loopToolArgs({ machines: true }).find((x) => x.name === "agent"), coderAgentToolFor({ asks: ASKS, machines: true })]) {
      const words = JSON.stringify(t);
      for (const named of ["`pm`", "Designer", "Mac"]) assert.ok(!words.includes(named), `${named} is no part of the tool`);
      assert.ok(!("enum" in t.input_schema.properties.subagent_type), "the kind field takes any tag, checked at the call");
    }
  });

  test("a coding agent's copy: the same fields and sentence, under 2,048 characters, its session's word another", () => {
    const tool = coderAgentToolFor({ asks: [], machines: true });
    assert.equal(tool.description, `${TOOL_TEXT.agent} ${TOOL_TEXT.agentMachine}`);
    assert.ok(tool.description.length < 2048, `${tool.description.length}: whole where a client cuts a long description (Claude Code: 2,048 characters)`);
    assert.deepEqual(Object.keys(tool.input_schema.properties), [...CODER_KEYS, ...MACHINE_KEYS]);
    assert.equal(tool.input_schema.properties.machine, loopToolArgs({ machines: true }).find((t) => t.name === "agent").input_schema.properties.machine);
    const held = coderAgentToolFor({ asks: [], machines: true, held: true });
    assert.equal(held, tool, "held back beside the agent's own: the same tool");
  });

  // (fails before: yes — the hunt on s-tools: the tool's own words said to apply a sub-agent's changes, which one on
  // another machine refuses, and list_models with machine said nothing of what model and provider do there)
  // (fails before: yes — cp-back: the sentence said a sub-agent there was never applied here, its own copy's change too)
  test("its sentence says a sub-agent in its own copy there comes back to apply, one in a folder there stays there; its fields say how list_models reads there and that list_machines answers beside it", () => {
    assert.match(TOOL_TEXT.agentMachine, /remote copy returns edits for apply.*With cwd, edits stay there/);
    const guide = toolGuide("agent", { coder: false, machines: true }) || "";
    assert.match(guide, /No sync or send_back for remote copies.*Ignored files, secret files and files over 100 MB never travel/);
    assert.match(guide, /Without cwd.*changes return for apply.*With cwd or without a copy.*remote folder or clone.*own branch there, push it and fetch it here/);
    const p = /** @type {any} */ (loopToolArgs({ machines: true }).find((t) => t.name === "agent")).input_schema.properties;
    assert.match(p.machine.description, /Remote models filter by name only/);
    assert.match(p.list_machines.description, /Combine with list_models/);
    assert.doesNotMatch(TOOL_TEXT.agentMachine, /—|--/, "no dash pair in the tool's words");
    // (fails before: yes — the sentence said a paired machine can take the work, where a chat may have none paired)
    assert.match(TOOL_TEXT.agentMachine, /^Where a machine is paired for Filament's agents \(its list of who this tool launches names them\)/);
  });

  // (fails before: yes — the swarm's review of 11-10: one cwd field for both said a launch with none ran in its clone
  // there, where it works in its own copy, and told the agent to have the person's clone there committed and pushed whole)
  test("cwd: a launch's says its own copy there, a command's its clone; neither commits the person's work there", () => {
    const tools = loopToolArgs({ machines: true });
    const launch = /** @type {any} */ (tools.find((t) => t.name === "agent")).input_schema.properties.cwd.description;
    const command = /** @type {any} */ (tools.find((t) => t.name === "bash_background")).input_schema.properties.cwd.description;
    assert.equal(launch, "Path on machine. Default project copy or clone.");
    assert.equal(command, "With machine: the folder there it runs in. Left out: its clone of this project there, found by its git remote.");
    assert.doesNotMatch(TOOL_TEXT.agentMachine, /commit and push there, then pull here/);
  });

  // (fails before: yes — the list read the store and offered machine only while one was kept: a pairing reopened the session)
  test("a coding agent's tool list reads no store: machine stands in a plain chat whatever is paired, the same bytes", () => {
    /** @type {any[]} */
    let rows = [];
    const store = { reads: 0, list: () => (store.reads++, rows.map(({ token: _t, ...m }) => m)) };
    const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => /** @type {any} */ ({ offer: () => ({ asks: [] }) }) });
    const ctx = /** @type {any} */ ({ cwd: tmpdir(), upstream: "claude-code", chain: "c1", turn: null, graph: false, launch: true });
    const agentOf = () => /** @type {any} */ (tools.list(ctx).find((t) => t.name === "agent"));
    const none = agentOf();
    assert.deepEqual(Object.keys(none.inputSchema.properties), [...CODER_KEYS, ...MACHINE_KEYS]);
    assert.ok(none.description.endsWith(TOOL_TEXT.agentMachine));
    for (const kept of [[remote("Mac", "full")], [remote("Mac", "full"), remote("Mac", "agent")]]) {
      rows = kept;
      assert.equal(JSON.stringify(agentOf()), JSON.stringify(none), "a pairing moves no byte");
    }
    assert.equal(store.reads, 0);
    // A call given no agent tool (a sub-agent's) has none.
    assert.equal(tools.list(/** @type {any} */ ({ ...ctx, launch: false })).find((t) => t.name === "agent"), undefined);
  });

  // (fails before: yes — a coding agent's thread took machine only beside the agent tool, where the loop's takes it
  // wherever its chat has the thread tool)
  test("a coding agent's thread takes machine wherever its chat has the thread tool, the agent tool or none", () => {
    const thread = /** @type {any} */ ({ starts: () => true, on: () => true });
    const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => /** @type {any} */ ({ offer: () => ({ asks: [] }) }), thread });
    const ctx = /** @type {any} */ ({ cwd: tmpdir(), upstream: "claude-code", chain: "c1", turn: null, graph: false, launch: true, thread: true });
    for (const c of [ctx, { ...ctx, launch: false }]) {
      const t = /** @type {any} */ (tools.list(c).find((x) => x.name === "thread"));
      assert.equal(t.description, THREAD_TOOL_THERE.description);
      assert.deepEqual(t.inputSchema, THREAD_TOOL_THERE.input_schema);
    }
  });

  // (fails before: yes — a chat whose meta could not be read was read as the person's: machine was offered on it)
  test("a chat whose meta cannot be read is taken as another machine's agents': its agent tool offers no machine", () => {
    const memory = /** @type {any} */ ({ archive: { metaOf: () => { throw new SyntaxError("Unexpected token } in JSON at position 3"); } } });
    const tools = createAgentTools({ memory, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => /** @type {any} */ ({ offer: () => ({ asks: [] }) }) });
    const tool = /** @type {any} */ (tools.list(/** @type {any} */ ({ cwd: tmpdir(), upstream: "claude-code", chain: "c1", turn: null, graph: false, launch: true })).find((t) => t.name === "agent"));
    assert.deepEqual(Object.keys(tool.inputSchema.properties), CODER_KEYS);
  });
});

// (fails before: no — it guards that a call that sends no command to a machine is offered bash_background and
// background_command as they always were, byte for byte)
describe("c-tools, no machine field: the commands' tools as they were", () => {
  test("bash_background, whole, in every set that takes no machine; a sub-agent's background_command as it is defined", () => {
    assert.equal(sha(asV122Tools(OWN_BASH_BACKGROUND)), BASH_BACKGROUND_SHA);
    assert.deepEqual(Object.keys(OWN_BASH_BACKGROUND.input_schema.properties), BASH_BACKGROUND_KEYS);
    for (const set of [loopToolArgs({}), loopToolArgs({ machines: false }), loopToolArgs({ machines: false, disabled: ["agent"] })])
      assert.equal(set.find((t) => t.name === "bash_background"), OWN_BASH_BACKGROUND);
    assert.deepEqual(Object.keys(BACKGROUND_COMMAND_TOOL.input_schema.properties), BACKGROUND_COMMAND_KEYS);
    const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => /** @type {any} */ ({ offer: () => ({ asks: [] }) }), commands: createBackgroundCommands() });
    const offered = tools.list(/** @type {any} */ ({ cwd: tmpdir(), upstream: "claude-code", chain: "c1", turn: null, graph: false, launch: false, by: { id: "sa_1" } })).find((t) => t.name === "background_command");
    assert.equal(JSON.stringify(asDefined(offered)), JSON.stringify(BACKGROUND_COMMAND_TOOL), "a sub-agent's: as it was");
  });
});

// (fails before: yes — bash_background and background_command took no machine: a command ran on this machine alone, and
// no text said it could run on another)
describe("c-tools: machine and cwd on the commands' tools", () => {
  test("bash_background: its two fields after its own, its sentence after its text, on its own switch", () => {
    const bg = /** @type {any} */ (loopToolArgs({ machines: true }).find((t) => t.name === "bash_background"));
    assert.notEqual(bg, OWN_BASH_BACKGROUND);
    assert.ok(Object.isFrozen(bg));
    assert.equal(bg.description, `${OWN_BASH_BACKGROUND.description} ${TOOL_TEXT.commandMachine}`);
    assert.deepEqual(Object.keys(bg.input_schema.properties), [...BASH_BACKGROUND_KEYS, ...COMMAND_MACHINE_KEYS]);
    assert.deepEqual(bg.input_schema.required, ["command"]);
    for (const k of BASH_BACKGROUND_KEYS) assert.equal(JSON.stringify(bg.input_schema.properties[k]), JSON.stringify(OWN_BASH_BACKGROUND.input_schema.properties[k]), `${k} as it was`);
    const agent = /** @type {any} */ (loopToolArgs({ machines: true }).find((t) => t.name === "agent"));
    // Its own cwd since the swarm's review of 11-10: a command left without one runs in the clone, a launch in its copy.
    assert.equal(bg.input_schema.properties.cwd, COMMAND_MACHINE_FIELDS.cwd, "cwd is a command's own");
    assert.notEqual(bg.input_schema.properties.cwd.description, agent.input_schema.properties.cwd.description);
    assert.equal(loopToolArgs({ machines: true }).find((t) => t.name === "bash_background"), bg, "one frozen tool, the same bytes each turn");
    // On its own switch: with the agent tool off it still takes machine; switched off, it is gone and the agent's stays.
    assert.equal(loopToolArgs({ machines: true, disabled: ["agent"] }).find((t) => t.name === "bash_background"), bg);
    const noBg = loopToolArgs({ machines: true, disabled: ["bash_background"] });
    assert.ok(!noBg.some((t) => t.name === "bash_background"));
    assert.equal(noBg.find((t) => t.name === "agent"), agent);
    assert.ok(TOOL_TEXT.commandMachine.length < 300, "one short sentence");
  });

  test("a coding agent's background_command: the same two fields and sentence beside the agent tool, whatever is paired", () => {
    const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => /** @type {any} */ ({ offer: () => ({ asks: [] }), asks: () => [] }), commands: createBackgroundCommands() });
    const ctx = /** @type {any} */ ({ cwd: tmpdir(), upstream: "claude-code", chain: "c1", turn: null, graph: false, launch: true });
    const list = tools.list(ctx);
    const bg = /** @type {any} */ (list.find((t) => t.name === "background_command"));
    assert.equal(bg.description, `${BACKGROUND_COMMAND_TOOL.description} ${TOOL_TEXT.commandMachine}`);
    assert.deepEqual(Object.keys(bg.inputSchema.properties), [...BACKGROUND_COMMAND_KEYS, ...COMMAND_MACHINE_KEYS]);
    assert.equal(JSON.stringify(bg.inputSchema.properties.machine), JSON.stringify(COMMAND_MACHINE_FIELDS.machine));
    assert.deepEqual(Object.keys(/** @type {any} */ (list.find((t) => t.name === "agent")).inputSchema.properties).slice(-3), MACHINE_KEYS);
  });
});

// (fails before: yes — a turn's tools took machine only while a machine was kept, so a pairing rewrote the chat's prefix)
describe("a loop turn: machine in its tools whatever is paired, the machines named in its prompt", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** @type {any[]} */
  let bodies = [];
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-machines-tool-"));
    up = await fakeUpstream(async (call) => {
      if (call.kind !== "anthropic") return undefined;
      bodies.push(call.body);
      return anthropicReply("", { model: call.body.model, stop: "end_turn", blocks: [{ type: "text", text: "Done." }], usage: { input_tokens: 30, output_tokens: 4 } });
    });
    shim = await startApp({
      memory: true,
      keep: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await up?.close();
    for (const dir of [shim?.dataDir, root]) {
      try {
        if (dir) await removeDirs(dir);
      } catch {}
    }
  });

  /** One turn on a fresh session: the agent tool and bash_background its first request carried, its system, and the turn's record. */
  const turn = async () => {
    const created = await (await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/m-1", preset: "plain", settings: {} } })).json();
    bodies = [];
    const r = await shim.api(`/api/sessions/${encodeURIComponent(created.id)}/turns`, { method: "POST", body: { content: "say hello", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    await r.json();
    const rec = /** @type {any} */ (await shim.record(r.headers.get("x-filament-request-id")));
    const sent = bodies.find((b) => Array.isArray(b.tools));
    assert.ok(sent, "the turn sent its tools");
    return { agent: sent.tools.find((/** @type {any} */ t) => t.name === "agent"), bg: sent.tools.find((/** @type {any} */ t) => t.name === "bash_background"), system: JSON.stringify(sent.system), rec };
  };
  const keep = (/** @type {any[]} */ rows) => writeFileSync(join(shim.dataDir, "remotes.json"), `${JSON.stringify({ remotes: rows }, null, 2)}\n`);
  const NONE = "No machine is paired for Filament's agents now.";
  const MAC = "Machines paired for Filament's agents (machine): Mac.";

  test("none kept, the person's device alone, an agents' device: the same tools each time, the prompt's list naming the machine", async () => {
    const none = await turn();
    assert.deepEqual(Object.keys(none.agent.input_schema.properties), [...OWN_KEYS, ...MACHINE_KEYS]);
    assert.equal(none.agent.description, `${TOOL_TEXT.agent} ${TOOL_TEXT.agentMachine}`);
    assert.deepEqual(Object.keys(none.bg.input_schema.properties), [...BASH_BACKGROUND_KEYS, ...COMMAND_MACHINE_KEYS]);
    assert.equal(none.bg.description, `${OWN_BASH_BACKGROUND.description} ${TOOL_TEXT.commandMachine}`);
    assert.ok(none.system.includes(NONE), none.system);
    keep([remote("Mac", "full")]);
    const person = await turn();
    assert.equal(JSON.stringify([person.agent, person.bg]), JSON.stringify([none.agent, none.bg]), "a machine paired for the person moves no tool");
    assert.ok(person.system.includes(NONE));
    keep([remote("Mac", "full"), remote("Mac", "agent")]);
    const kept = await turn();
    assert.equal(JSON.stringify([kept.agent, kept.bg]), JSON.stringify([none.agent, none.bg]), "nor one paired for its agents");
    assert.ok(kept.system.includes(MAC), kept.system);
    assert.ok(!kept.system.includes(NONE));
  });

  // (fails before: yes — turn.js read a meta it could not read as the person's chat's: its turn was offered the machine
  // kept for this Filament's agents, the browser and the web, where server.js and the agent tools read it as theirs)
  test("a chat whose meta cannot be read runs its turn as another machine's agents' chat: no machine, browser or web; read again, the person's", async () => {
    keep([remote("Mac", "agent")]);
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const metaOf = archive.metaOf;
    archive.metaOf = (/** @type {string} */ id, /** @type {string[]} */ keys) => {
      if (Array.isArray(keys) && keys.includes("agentDevice")) throw new SyntaxError("Unexpected token in JSON at position 3");
      return metaOf.call(archive, id, keys);
    };
    /** @type {Awaited<ReturnType<typeof turn>>} */
    let unread;
    try {
      unread = await turn();
    } finally {
      archive.metaOf = metaOf;
    }
    assert.deepEqual(Object.keys(unread.agent.input_schema.properties), OWN_KEYS, "no machine");
    assert.deepEqual(Object.keys(unread.bg.input_schema.properties), BASH_BACKGROUND_KEYS);
    assert.ok(!/[Mm]achines? (is )?paired for Filament's agents/.test(unread.system), "its list names no machine");
    const names = bodies.find((b) => Array.isArray(b.tools)).tools.map((/** @type {any} */ t) => t.name);
    for (const off of ["browser", "web_fetch", "web_search"]) assert.ok(!names.includes(off), `${off} is not offered: ${names.join(", ")}`);
    assert.ok(unread.rec.changes.some((/** @type {string} */ c) => /could not be read: the turn runs as theirs/.test(c)), unread.rec.changes.join("\n"));
    const read = await turn();
    assert.deepEqual(Object.keys(read.agent.input_schema.properties), [...OWN_KEYS, ...MACHINE_KEYS], "read, the person's: machine is offered");
  });
});
