// @ts-check
// Version 105 (the bug hunt of 11-08 on the graph's and the sealed reports' words, verified on 11-09): what the main
// agent, a coding agent and a fork read of planning and of how a report reaches them says what the code does. A coding
// agent's graph words let a line of its reply stand for the checklist it always has; the agent texts said every report
// arrives as a message while one that lands as it works waits sealed; the envelope tool said every result waits sealed,
// false under the chat's Whole; and a fork kept the main agent's planning rule beside "the checklist is the main
// agent's". A team's lead read the same rule and the same sealed words, until Teams went (the plan's p8).
import { toolGuide } from "../src/app/agent/tool-guides.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODER_GRAPH_TEXT } from "../src/app/agent-context.js";
import { TOOL_TEXT, systemPromptFor } from "../src/app/agent/prompt.js";
import { SUBAGENT_NOTES } from "../src/app/agent/subagents.js";

/** Version 98's rule, as every planning line says it. */
const NEVER_NEITHER = "never do work of more than one step with neither";

// (fails before: yes — a lead's graph line ended "Nothing has to go on the graph" beside the rule)
test("the main agent plans work of more than one step on the checklist or the graph: no line frees it from the plan", () => {
  const loop = systemPromptFor({ root: "/w", delegateRead: false, graph: true });
  assert.ok(!loop.includes("Nothing has to go on the graph"), "no line frees its work from the plan");
  assert.ok(loop.toLowerCase().includes(NEVER_NEITHER), "its prompt says the rule");
});

// (fails before: yes — "or in a line of your reply where you have none", while the graph's words stand only beside
// Filament's checklist)
test("a coding agent's graph words send straight steps to Filament's checklist, with no line of its reply in its place", () => {
  assert.ok(!CODER_GRAPH_TEXT.includes("a line of your reply"));
  // Its items are tasks on the graph since version 119 (c-mirror): never tasks the agent adds itself.
  assert.ok(CODER_GRAPH_TEXT.includes("Steps you take yourself one after another go on Filament's checklist tool, never as tasks you add: "));
  assert.ok(CODER_GRAPH_TEXT.includes("Never do work of more than one step with neither"));
});

// (fails before: yes — each said the report arrives as a message, nothing of the envelope)
test("the agent tool says a sub-agent's report waits sealed where Filament's line says so", () => {
  assert.match(toolGuide("agent", { coder: false, machines: false }) || "", /Background reports arrive as messages or sealed envelopes. The turn waits for them/);
});

// (fails before: yes — "A result that lands while you work shows as one line … and waits sealed", whatever the switch)
test("the envelope tool says a result waits sealed unless the chat takes results whole", () => {
  assert.ok(TOOL_TEXT.envelope.includes("Unless the chat takes results whole, one that lands while you work shows as one line (who sent it, what it is about) and waits sealed until you open it here"));
});

// (fails before: yes — the fork read "the checklist is the main agent's" under a prompt that says never to work without it)
test("a fork is told the rule to plan is the main agent's, as the checklist is", () => {
  assert.ok(SUBAGENT_NOTES.fork.includes("the checklist and the rule to plan are the main agent's"));
});
