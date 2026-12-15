// @ts-check
// The words an agent reads of who runs on what where its call names none (the owner's of 11-05: no tool's words left
// wrong to keep the cache): the agent tool's model and effort left out, in the order the server takes them
// (subagents.js `launch`).
import { toolGuide } from "../src/app/agent/tool-guides.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_TOOL } from "../src/app/agent/tools.js";

// (fails before: yes — the agent tool named its card and the session's list alone, never this chat's own models for its
// kind nor the main agent's model last)
test("the agent tool's model and effort left out name this chat's own first and the main agent's last", () => {
  const p = /** @type {any} */ (AGENT_TOOL).input_schema.properties;
  const guide = toolGuide("agent", { coder: false, machines: false }) || "";
  assert.match(p.model.description, /Omit unless requested/);
  assert.match(p.provider.description, /Provider or coding agent for model/);
  assert.equal(p.effort.description, "Omit if the person's list sets the effort for this model. model uses the model default.");
  assert.match(guide, /Defaults follow the kind's settings, card, then chat agent list, falling back to your model/);
  assert.match(guide, /The first available account in the person's order runs it. Effort defaults to the list setting, then yours/);
  assert.match(guide, /A configured list fixes eligible models, order, account and row effort. The first eligible row with room runs/);
  assert.match(guide, /An ambiguous, unavailable or unlisted choice is refused. Leave effort out for a fixed row. A conflicting effort is refused/);
});
