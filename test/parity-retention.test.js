// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHANNELS, channelSource, channelTable, marks, memoryChannel, retention, retainedPrompts } from "../scripts/parity-retention.mjs";
import { recordAt } from "../src/core/parity/traits.js";
import { memoryChannelFor } from "../src/core/catalogues.js";

test("a measured memory channel follows the agent, version and observed retention", () => {
  assert.equal(readFileSync(CHANNELS, "utf8"), channelSource());
  const acp = command => ({ type: "acp", acp: { command } });
  assert.equal(memoryChannelFor({ type: "codex" }), "developer");
  assert.equal(memoryChannelFor(acp("claude-agent-acp")), "prompt");
  assert.equal(memoryChannelFor(acp("agy"), "1.5.29"), "hook");
  assert.equal(memoryChannelFor(acp("copilot")), "renew");
  assert.equal(memoryChannelFor(acp("agy"), "1.5.28"), null);
  for (const command of ["qoder", "grok", "glm-acp-agent", "unknown"]) assert.equal(memoryChannelFor(acp(command)), null);
  assert.equal(memoryChannelFor({ type: "cursor-sdk" }), null);
  const dropped = { before: ["user"], after: [] };
  const kept = { before: ["user"], after: ["user"], whole: true };
  const withHook = prompt => memoryChannel({ "compaction.channels": { value: { prompt, hook: dropped } } });
  assert.equal(withHook(dropped), "prompt");
  assert.equal(withHook(kept), "hook");
  assert.equal(memoryChannel({ "compaction.channels": { value: { prompt: kept } } }), null);
});

test("a measured absence supersedes the older memory channel, an unmeasured version does not", () => {
  const capture = (version, after) => ({ agent: "tester", version, traits: { "compaction.channels": { value: { prompt: { before: ["user"], after } } } } });
  const { tester } = channelTable([capture("1.2", ["user"]), { agent: "tester", version: "1.1", traits: {} }, capture("1.0", [])]);
  assert.equal(recordAt(tester, "1.1")?.channel, "prompt");
  assert.equal(recordAt(tester, "1.2")?.channel, null);
  assert.equal(recordAt(tester)?.channel, null);
});

const prompt = (text) => ({ role: "user", content: text });
const request = (...input) => ({ input });
const before = request(prompt(marks.prompt), { role: "developer", content: marks.developer }, { type: "function_call_output", output: marks.tool });
const after = request(prompt(marks.summary), prompt(marks.prompt), prompt(marks.next));

test("retention requires a marked summary in the next request, and reports only channels seen before", () => {
  assert.throws(() => retention([before, request(prompt(marks.next))]), /summary/);
  assert.throws(() => retention([after]), /before/);
  assert.throws(() => retention([before, request(prompt(marks.next)), after]), /summary/);
  for (const role of ["assistant", "model"]) {
    assert.throws(() => retention([before, request({ role, content: marks.summary }, prompt(marks.next))]), /summary/);
  }
  assert.deepEqual(retention([before, after]), {
    prompt: { before: ["user"], after: ["user"] },
    developer: { before: ["developer"], after: [] },
    tool: { before: ["function_call_output"], after: [] },
  });
});

test("retention distinguishes tool results and hooks in a user message and system instructions", () => {
  const system = [{ text: marks.system }];
  const messages = [prompt(marks.prompt), prompt([{ type: "tool_result", content: marks.tool }, { type: "text", text: marks.hook }])];
  const next = [prompt(marks.summary), prompt(marks.next)];
  assert.deepEqual(retention([{ system, messages }, { system, messages: next }]), {
    system: { before: ["system-prompt"], after: ["system-prompt"] },
    prompt: { before: ["user"], after: [] },
    hook: { before: ["user"], after: [] },
    tool: { before: ["user/tool_result"], after: [] },
  });
  const gemini = (rows) => ({ systemInstruction: { parts: system }, contents: rows.map(m => ({ role: m.role, parts: [{ text: m.content }] })) });
  assert.deepEqual(retention([gemini([prompt(marks.prompt)]), gemini(next)]).system.after, ["system-prompt"]);
});

test("a system message is distinct from the cached system prompt even with the same words", () => {
  const system = content => ({ role: "system", content });
  const start = { instructions: marks.system, input: [prompt(marks.prompt), system(marks.system + marks.hook)] };
  const end = { instructions: marks.system, input: [system(marks.summary), prompt(marks.next)] };
  const got = retention([start, end]);
  assert.deepEqual(got.system, { before: ["system-message", "system-prompt"], after: ["system-prompt"] });
  assert.deepEqual(got.hook, { before: ["system-message"], after: [] });
  assert.deepEqual(retention([start, { system: marks.summary, messages: [prompt(marks.next)] }]).hook, got.hook);
});

test("a recalled excerpt of a prompt does not prove that its whole text survived", () => {
  const text = marks.prompt + " a second half";
  const first = request(prompt(text));
  assert.throws(() => retention([before, after], text), /Incomplete/);
  assert.equal(retention([first, after], text).prompt.whole, false);
  assert.equal(retention([first, request(prompt(marks.summary), prompt(text), prompt(marks.next))], text).prompt.whole, true);
});

test("the measured stretch counts whole user prompts and checks what reached the model", () => {
  const rows = ["first", "middle", "last"];
  const first = request(...rows.map(prompt));
  const next = request(prompt("first, mid, last"), { role: "assistant", content: "middle" }, prompt(marks.next));
  assert.deepEqual(retainedPrompts([first, next], rows), { userChars: 15, kept: [1, 3] });
  assert.throws(() => retainedPrompts([first, next], [...rows, "absent"]), /Incomplete/);
});
