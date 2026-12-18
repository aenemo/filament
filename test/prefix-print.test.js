// @ts-check
// What a chat's agent loop sends ahead of its history, as a print (the owner's of 11-06: a card when the tools or the
// system prompt changed — Filament updated, an MCP server connected, whatever happened): the build's words and tools,
// and the chat's MCP servers, switched-off tools, skills, web and browser. The same settings give the same print, so
// the card never comes for nothing; what changed is said in words.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentBuildPrint, agentPrint, agentToolsPrint, buildPrint, loopPrint, printChanges, printWithdraws, toolsPrintOf } from "../src/app/agent/prefix.js";
import { buildAgentTools } from "../src/app/agent-tools.js";
import { acpSessionSwitches } from "../src/adapters/agents/acp/toolset.js";
import { CODEX_SESSION_SWITCHES } from "../src/adapters/agents/codex/bridge.js";

const doc = (o = {}) => ({ plugins: { mcp: [{ name: "github", type: "http", url: "https://api.example/mcp", headers: { Authorization: "Bearer one" } }], web: { fetch: true } }, loop: { tools: {} }, ...o });

describe("a chat's print", () => {
  // (fails before: yes — there was none)
  test("the same settings give the same print; a token renewed moves nothing", () => {
    const a = loopPrint(doc());
    assert.deepEqual(loopPrint(doc()), a);
    assert.equal(a.build, buildPrint());
    assert.match(a.build, /^[0-9a-f]{16}$/);
    const renewed = doc({ plugins: { mcp: [{ name: "github", type: "http", url: "https://api.example/mcp", headers: { Authorization: "Bearer two" } }], web: { fetch: true } } });
    assert.deepEqual(loopPrint(renewed), a, "a header's value is no change of what is sent");
    assert.deepEqual(printChanges(a, loopPrint(doc())), []);
    assert.deepEqual(printChanges(null, a), [], "a chat that kept none asks nothing");
  });

  test("what changed, in words: the build, MCP servers, tools, web and browser", () => {
    const was = loopPrint(doc());
    assert.deepEqual(printChanges({ ...was, build: "0000000000000000" }, was), ["Filament was updated: what it tells the agent, or its tools, changed"]);
    const more = loopPrint(doc({ plugins: { mcp: [{ name: "github", type: "http", url: "https://api.example/mcp" }, { name: "linear", type: "http", url: "https://linear.example/mcp" }], web: { fetch: true } } }));
    assert.deepEqual(printChanges(was, more), ["MCP server linear connected"]);
    assert.deepEqual(printChanges(more, was), ["MCP server linear removed"]);
    const moved = loopPrint(doc({ plugins: { mcp: [{ name: "github", type: "http", url: "https://other.example/mcp" }], web: { fetch: true } } }));
    assert.deepEqual(printChanges(was, moved), ["MCP server github changed"]);
    const off = loopPrint(doc({ loop: { tools: { bash: false } } }));
    assert.deepEqual(printChanges(was, off), ["tools switched off: bash"]);
    assert.deepEqual(printChanges(off, was), ["tools switched on: bash"]);
    const web = loopPrint(doc({ plugins: { mcp: [{ name: "github", type: "http", url: "https://api.example/mcp" }], web: { fetch: true, search: true } } }));
    assert.deepEqual(printChanges(was, web), ["web search switched on"]);
  });

  // (fails before: yes — p8c's review: a chat that had the team tool off read "tools switched on: team" once teams went)
  test("a tool that is gone, kept off in an older print, moves nothing", () => {
    const now = loopPrint(doc());
    assert.deepEqual(printChanges({ ...now, off: [...now.off, "team"].sort() }, now), []);
    assert.deepEqual(printChanges({ ...now, off: [...now.off, "team", "bash"].sort() }, now), ["tools switched on: bash"]);
  });
});

describe("a coding agent's print", () => {
  // (fails before: yes — there was none; a resumed Claude Code session kept the tools it first loaded, unsaid)
  test("Filament's tools for it and its standing words, with the chat's MCP servers; the session's own switches stay out", () => {
    const a = agentPrint(doc());
    assert.equal(a.build, agentBuildPrint());
    assert.notEqual(a.build, buildPrint(), "an agent's tools are not the loop's");
    assert.deepEqual(agentPrint(doc({ loop: { tools: { bash: false } }, plugins: { mcp: [{ name: "github", type: "http", url: "https://api.example/mcp" }], web: { search: true } } })), a, "the loop's switches are no agent's");
    const names = buildAgentTools().map((t) => t.name);
    for (const n of ["tasks", "envelope", "background_command", "skill", "filament_memory_search"]) assert.ok(names.includes(n), n);
    const more = agentPrint(doc({ plugins: { mcp: [{ name: "github", type: "http", url: "https://api.example/mcp" }, { name: "linear", type: "http", url: "https://linear.example/mcp" }] } }));
    assert.deepEqual(printChanges(a, more), ["MCP server linear connected"]);
    assert.deepEqual(printChanges({ ...a, build: "0000000000000000" }, a), ["Filament was updated: what it tells the agent, or its tools, changed"]);
  });

  // (fails before: yes — k13: a switch flipped opened a coding agent's session again with its tools moved, its prompt
  // cache written anew, and nobody was asked)
  test("the switches whose flip opens its session again, as its bridge says, are in it, and a flip of one asks; one that opens nothing asks nothing", () => {
    const claude = { reopens: acpSessionSwitches({ holds: true }) };
    const bash = doc({ loop: { tools: { bash: false } } });
    assert.deepEqual(agentPrint(bash, { reopens: acpSessionSwitches() }).opens, [], "an agent that holds none of its own back: its Bash stands, and nothing opens again");
    assert.deepEqual(agentPrint(bash, claude).opens, ["bash"]);
    assert.deepEqual(printChanges(agentPrint(doc(), claude), agentPrint(bash, claude)), ["tools switched off: bash"]);
    assert.deepEqual(printChanges(agentPrint(bash, claude), agentPrint(doc(), claude)), ["tools switched on: bash"]);
    // The loop's plan takes Filament's checklist from an agent over ACP; its agent tool, a shell's output and its
    // background shells (off already beside Filament's agent tool) open nothing again.
    const plan = doc({ loop: { tools: { plan: false, agent: false, bash_output: false, bash_background: false } } });
    assert.deepEqual(agentPrint(plan, claude).opens, ["plan"]);
    assert.deepEqual(agentPrint(plan, { reopens: acpSessionSwitches() }).opens, ["plan"]);
    // (fails before: yes — k18) In native mode Claude's own tools are off but its Skill and its question to the person: a
    // switch of one already off moves nothing of its own, and Filament's file tools it is given in their place open it
    // again instead; in steering mode it keeps its own and is given Filament's beside them.
    const off = doc({ loop: { tools: { bash: false, grep: false, web_fetch: false, ask: false } } });
    const native = { reopens: acpSessionSwitches({ holds: true, native: true }) };
    assert.deepEqual(agentPrint(off, native).opens, ["ask", "bash", "grep"]);
    assert.deepEqual(agentPrint(doc({ loop: { tools: { web_fetch: false } } }), native).opens, [], "its WebFetch is off already: nothing opens again");
    assert.deepEqual(agentPrint(off, { reopens: acpSessionSwitches({ holds: true, hands: true }) }).opens, ["ask", "bash", "grep", "web_fetch"]);
    assert.deepEqual(agentPrint(off, { reopens: acpSessionSwitches({ hands: true }) }).opens, ["bash", "grep"], "an agent that holds none of its own back: Filament's hands alone");
    // Its mode moving is no flip of the person's: a switch weighed in one mode and not the other asks nothing; one weighed
    // in both does. A print kept before k18 weighs none: brought up to date without a card.
    assert.deepEqual(printChanges(agentPrint(off, claude), agentPrint(off, native)), [], "web_fetch no longer weighed, ask and the hands still off");
    assert.deepEqual(printChanges(agentPrint(off, claude), agentPrint(doc({ loop: { tools: { grep: false, web_fetch: false, ask: false } } }), native)), ["tools switched on: bash"]);
    const before = /** @type {any} */ ({ ...agentPrint(off, claude) });
    delete before.weighs;
    assert.deepEqual(printChanges(before, agentPrint(off, native)), []);
    // Codex keeps its checklist and its own hands, and its thread opens again for Filament's other tools; Cursor's SDK
    // takes Filament's tools with every message, and nothing opens again.
    const many = doc({ loop: { tools: { plan: false, bash: false, space: false, show_visual: false } } });
    assert.deepEqual(agentPrint(many, { reopens: CODEX_SESSION_SWITCHES }).opens, ["show_visual", "space"]);
    assert.deepEqual(printChanges(agentPrint(doc()), agentPrint(many)), [], "none to open again: no card");
    // A print kept before its switches were says nothing of them.
    const old = /** @type {any} */ ({ ...agentPrint(doc()) });
    delete old.opens;
    assert.deepEqual(printChanges(old, agentPrint(bash, claude)), []);
  });

  // (fails before: yes — k19, the k13 reviewer's finding 7: the browser, memory's tools and the skill tool each open a
  // coding agent's session again as they come or go, its prompt cache written anew, and no card asked first)
  test("the browser, memory's tools and the skill tool, whose coming or going opens its session again, are in it where its bridge says so, and a flip asks", () => {
    const library = { library: [{ name: "greet", path: join(tmpdir(), "library", "greet"), description: "Greet the person." }] };
    for (const reopens of [acpSessionSwitches({ holds: true }), acpSessionSwitches(), CODEX_SESSION_SWITCHES]) {
      const at = { reopens, memory: true };
      const base = agentPrint(doc(), at);
      assert.deepEqual(base.gives, ["memory"], "memory on gives its tools; no browser, no skills");
      // The browser: its plugin switched on, and off again by the chat's tool switch.
      const plugins = { ...doc().plugins, browser: true };
      const browser = agentPrint(doc({ plugins }), at);
      assert.deepEqual(browser.gives, ["browser", "memory"]);
      assert.deepEqual(printChanges(base, browser), ["the browser switched on"]);
      assert.deepEqual(printChanges(browser, agentPrint(doc({ plugins, loop: { tools: { browser: false } } }), at)), ["the browser switched off"]);
      // Memory's tools: the chat's own switch, and memory's as a whole.
      assert.deepEqual(printChanges(base, agentPrint(doc({ memory: { tools: false } }), at)), ["memory's tools switched off"]);
      assert.deepEqual(printChanges(agentPrint(doc(), { reopens }), base), ["memory's tools switched on"]);
      // The skill tool: offered where the chat has skills for the agent.
      const skills = agentPrint(doc({ skills: library }), at);
      assert.deepEqual(skills.gives, ["memory", "skill"]);
      assert.deepEqual(printChanges(base, skills), ["the skill tool offered"]);
      assert.deepEqual(printChanges(skills, base), ["the skill tool no longer offered"]);
    }
    // Cursor's SDK takes Filament's tools with every message: nothing opens again, and nothing asks.
    const sdk = agentPrint(doc({ plugins: { ...doc().plugins, browser: true }, memory: { tools: false } }), { memory: true });
    assert.deepEqual(sdk.gives, []);
    assert.deepEqual(printChanges(agentPrint(doc(), { memory: true }), sdk), []);
    // A print kept before k19 says nothing of them: brought up to date without a card.
    const old = /** @type {any} */ ({ ...agentPrint(doc(), { reopens: acpSessionSwitches({ holds: true }), memory: true }) });
    delete old.gives;
    assert.deepEqual(printChanges(old, agentPrint(doc({ plugins: { ...doc().plugins, browser: true } }), { reopens: acpSessionSwitches({ holds: true }), memory: true })), []);
    // (fails before: yes — k19-weigh) A chat's first print, taken before its agent said it opens no session again, weighs
    // them all; the next weighs none: nothing moved, nothing asks. One kept between k19 and k18 weighs nothing it says.
    const browserOn = doc({ plugins: { ...doc().plugins, browser: true }, skills: library });
    assert.deepEqual(printChanges(agentPrint(browserOn, { reopens: acpSessionSwitches(), memory: true }), agentPrint(browserOn, { reopens: [], memory: true })), []);
    const unweighed = /** @type {any} */ ({ ...agentPrint(browserOn, { reopens: acpSessionSwitches(), memory: true }) });
    delete unweighed.weighs;
    assert.deepEqual(printChanges(unweighed, agentPrint(doc(), { reopens: acpSessionSwitches(), memory: true })), []);
    // A skill in a folder the agent reads by itself is its own skill tool's: Filament's offers none for it.
    const own = { library: [{ name: "greet", path: join(tmpdir(), "work", ".claude", "skills", "greet") }] };
    assert.deepEqual(agentPrint(doc({ skills: own }), { reopens: acpSessionSwitches({ holds: true }), upstream: { type: "acp", acp: { command: "claude-agent-acp" } }, cwd: join(tmpdir(), "work") }).gives, []);
  });

  // (fails before: yes — a18: every change asked, though a session that keeps the definitions it first read takes new
  // ones in as it goes on, and an update that moved only the standing words leaves no tool stale)
  test("what withdraws from a session's tools: a definition gone or defined anew, not one added", () => {
    const claude = { reopens: acpSessionSwitches({ holds: true }), memory: true };
    const a = agentPrint(doc(), claude);
    assert.equal(a.tools, agentToolsPrint());
    assert.notEqual(a.tools, a.build, "the build's tool definitions alone, without its standing words");
    assert.equal(printWithdraws(a, a), false);
    assert.equal(printWithdraws(null, a), false, "a chat that kept none asks nothing");
    // An update: its tools defined anew withdraw; its words alone do not; a print kept before a18 is not known to keep them.
    assert.equal(printWithdraws({ ...a, build: "0000000000000000", tools: "0000000000000000" }, a), true);
    assert.equal(printWithdraws({ ...a, build: "0000000000000000" }, a), false);
    const old = /** @type {any} */ ({ ...a, build: "0000000000000000" });
    delete old.tools;
    assert.equal(printWithdraws(old, a), true);
    // Servers: one connected adds; one removed, or changed, withdraws.
    const more = agentPrint(doc({ plugins: { mcp: [{ name: "github", type: "http", url: "https://api.example/mcp" }, { name: "linear", type: "http", url: "https://linear.example/mcp" }] } }), claude);
    assert.equal(printWithdraws(a, more), false);
    assert.equal(printWithdraws(more, a), true);
    assert.equal(printWithdraws(a, agentPrint(doc({ plugins: { mcp: [{ name: "github", type: "http", url: "https://other.example/mcp" }] } }), claude)), true);
    // Switches: one off withdraws, one on adds; what it is given the same.
    const bash = agentPrint(doc({ loop: { tools: { bash: false } } }), claude);
    assert.equal(printWithdraws(a, bash), true);
    assert.equal(printWithdraws(bash, a), false);
    const browser = agentPrint(doc({ plugins: { ...doc().plugins, browser: true } }), claude);
    assert.equal(printWithdraws(a, browser), false);
    assert.equal(printWithdraws(browser, a), true);
    // The words of each change are the same as before.
    assert.deepEqual(printChanges(browser, a), ["the browser switched off"]);
    // A loop's print reads the same way, its browser and web its own lines.
    const loop = loopPrint(doc());
    const loopBrowser = loopPrint(doc({ plugins: { ...doc().plugins, browser: true } }));
    assert.deepEqual([printWithdraws(loop, loopBrowser), printWithdraws(loopBrowser, loop)], [false, true]);
  });

  // (fails before: yes — a18: the print read each tool's whole schema, so an update that moved only a tool's words
  // asked as if its calls had changed)
  test("the tools' print reads their calls: words moved leave it, a property taken away or retyped moves it", () => {
    const tool = (/** @type {any} */ props, required = ["path"]) => ({ name: "read", inputSchema: { type: "object", description: "Reads a file.", properties: props, required } });
    const base = toolsPrintOf([tool({ path: { type: "string", description: "The file." }, limit: { type: "number" } })]);
    assert.equal(toolsPrintOf(buildAgentTools()), agentToolsPrint());
    assert.equal(toolsPrintOf([{ ...tool({ path: { type: "string", description: "Its path." }, limit: { type: "number", title: "Lines" } }), description: "Reads it." }]), base, "words alone");
    assert.notEqual(toolsPrintOf([tool({ path: { type: "string" } })]), base, "a property taken away");
    assert.notEqual(toolsPrintOf([tool({ path: { type: "string" }, limit: { type: "string" } })]), base, "a property retyped");
    assert.notEqual(toolsPrintOf([tool({ path: { type: "string" }, limit: { type: "number" } }, ["path", "limit"])]), base, "a property newly required");
    assert.notEqual(toolsPrintOf([{ ...tool({ path: { type: "string" }, limit: { type: "number" } }), name: "open" }]), base, "a tool renamed");
  });
});
