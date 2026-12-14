// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { projectOf } from "../src/services/memory/brain.js";
import { newGoal } from "../src/services/memory/goal.js";
import { READ_ONLY_TEXT } from "../src/core/mode-words.js";
import { estimateBodyTokens, estimateTokens } from "../src/core/tokens.js";
import { startApp, fakeUpstream, anthropicReply, openaiReply } from "./helpers/app.js";

for (const wireApi of ["chat-completions", "responses"]) test(`${wireApi} charges hidden reasoning without adding it to the next round or message`, async () => {
  const model = "brain-model";
  let calls = 0;
  const up = await fakeUpstream(async ({ kind }) => {
    const use = ++calls === 1;
    const args = JSON.stringify({ path: "region.txt" });
    if (kind === "responses") return { json: {
      id: "resp_fake", object: "response", status: "completed", model,
      output: use ? [{ type: "function_call", id: "fc_fake", call_id: "lookup", name: "read", arguments: args }] :
        [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "answer" }] }],
      usage: { input_tokens: 150000, output_tokens: 20017, output_tokens_details: { reasoning_tokens: 20000 } },
    } };
    return openaiReply(use ? "" : "answer", {
      model, usage: { prompt_tokens: 150000, completion_tokens: 20017, completion_tokens_details: { reasoning_tokens: 20000 } },
      ...(use ? { finish: "tool_calls", toolCalls: [{ type: "function", id: "lookup", function: { name: "read", arguments: args } }] } : {}),
    });
  });
  const shim = await startApp({
    memory: true,
    configure(cfg, { dataDir }) {
      cfg.upstreams = [{ id: "m", name: "m", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi, pricing: { [model]: { input: 1, output: 1, contextTokens: 300000 } } }];
      cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [dataDir], readerModel: "" };
      cfg.memory.autopilot = { enabled: true };
    },
  });
  try {
    const cwd = shim.dataDir;
    writeFileSync(join(cwd, "region.txt"), "us-west");
    const { id } = await (await shim.post("/api/sessions", { cwd, model, preset: "plain" })).json();
    for (const content of ["Read region.txt", "Which region?"]) {
      const r = await shim.post("/api/sessions/" + id + "/turns", { content, stream: false });
      assert.equal(r.status, 200, await r.text());
      const rec = await shim.record(String(r.headers.get("x-filament-request-id")));
      const { events } = await (await shim.api("/api/runs/" + rec.id + "/events?since=0&limit=100")).json();
      const starts = events.filter((/** @type {any} */ e) => e.type === "round-start");
      assert.equal(starts.length, content === "Read region.txt" ? 2 : 1);
      assert.ok(events.some((/** @type {any} */ e) => e.type === "round-written" && e.output === 20017));
      const context = starts.at(-1).context;
      assert.ok(context > 150000 && context < 151000, String(context));
      if (starts.length === 1) {
        assert.ok(rec.view.receipt);
        assert.equal(context, rec.view.sentTokens + rec.view.receipt.fixedTokens);
      }
    }
    assert.equal(up.received.length, 3);
    assert.ok(up.received.every(r => r.kind === (wireApi === "responses" ? "responses" : "openai")));
  } finally {
    await shim.stop();
    await up.close();
  }
});

test("the next native request counts earlier memory, turn-start instructions, the goal and tool work once", async () => {
  const model = "brain-model";
  const usage = { input_tokens: 51842, cache_read_input_tokens: 18000, cache_creation_input_tokens: 120, output_tokens: 17 };
  const up = await fakeUpstream(async ({ body }) => {
    const last = JSON.stringify(body.messages.at(-1));
    if (last.includes("deploy region") && !last.includes("tool_result"))
      return anthropicReply("", { model, usage, stop: "tool_use", blocks: [{ type: "tool_use", name: "read", id: "lookup", input: { path: "region.txt" } }] });
    return anthropicReply("answer", { model, usage });
  });
  const shim = await startApp({
    memory: true,
    configure(cfg, { dataDir }) {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { [model]: { input: 1, output: 1, contextTokens: 200000 } } }];
      cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [dataDir], readerModel: "" };
      cfg.memory.autopilot = { enabled: true };
    },
  });
  try {
    const cwd = shim.dataDir;
    writeFileSync(join(cwd, "region.txt"), "region from file");
    const { id } = await (await shim.post("/api/sessions", { cwd, model, preset: "plain" })).json();
    const memory = /** @type {any} */ (shim.app.memory);
    const goal = "Check the regional configuration.";
    memory.setGoal(id, { ...newGoal(goal, { now: Date.now() }), slice: goal, status: "active", acceptedAt: Date.now() });
    const send = async (/** @type {string} */ content) => {
      const r = await shim.post("/api/sessions/" + id + "/turns", { content, stream: false });
      assert.equal(r.status, 200, await r.text());
      return shim.record(String(r.headers.get("x-filament-request-id")));
    };
    await send("hello there");
    await memory.scope({ role: "owner", project: projectOf({ cwdHint: cwd }).id }).remember("The deploy region for the api server is eu-west-2.", { kind: "fact" });
    await memory.brain.outbox.drain();
    const mode = await shim.api("/api/sessions/" + id + "/settings", { method: "PATCH", body: { loop: { permissions: "read-only" } } });
    assert.equal(mode.status, 200, await mode.text());
    const second = await send("What is the deploy region for the api server?");
    assert.equal(second.context.last.rounds, 2);
    const sent = up.received.at(-1)?.body;
    assert.ok(JSON.stringify(sent.system).includes(goal));
    assert.doesNotMatch(JSON.stringify([sent.system, sent.tools, sent.messages]), /<\/?(?:analysis|thinking|reasoning)>|scratchpad|think step by step|think out loud|your reasoning|private notes/i);
    assert.ok(JSON.stringify(sent.messages).includes("Related memory for this message"));
    assert.ok(JSON.stringify(sent.messages).includes("region from file"));
    assert.ok(JSON.stringify(sent.messages).includes(JSON.stringify(READ_ONLY_TEXT).slice(1, -1)));
    const fixed = estimateTokens(sent.system.map((/** @type {any} */ b) => b.text).join("\n")) + estimateTokens(JSON.stringify(sent.tools, (k,v) => k === "cache_control" ? undefined : v));
    const run = await (await shim.api("/api/runs/" + second.id + "/events?since=0&limit=100")).json();
    const measured = run.events.find((/** @type {any} */ e) => e.type === "window").fixed;
    assert.ok(Math.abs(measured - fixed) < 100, `system and tools measured ${measured}, sent ${fixed}`);
    const words = (/** @type {any[]} */ messages) => JSON.stringify(messages, (key, value) => key === "cache_control" ? undefined : value);
    for (const content of ["another message", "last message"]) {
      const { current } = await (await shim.api(`/api/sessions/${id}/compose?dry=1&prompt=1&text=${encodeURIComponent(content)}`)).json();
      const rec = await send(content);
      assert.ok(rec.view.receipt);
      const messages = up.received.at(-1)?.body.messages;
      assert.equal(words(messages.slice(0, sent.messages.length)), words(sent.messages));
      const draft = Math.round((rec.view.contextRatio ?? 1) * estimateBodyTokens({ messages: [{ role: "user", content: [{ type: "text", text: content }] }] }, "conversation", rec.view.factor));
      assert.ok(rec.view.receipt.fixedTokens > rec.view.fixedTokens, "the composer reserves the goal alongside tools");
      assert.equal(rec.view.sentTokens + rec.view.receipt.fixedTokens, 69962 + 17 + draft);
      const { events } = await (await shim.api("/api/runs/" + rec.id + "/events?since=0&limit=100")).json();
      const start = events.find((/** @type {any} */ e) => e.type === "round-start");
      assert.equal(start?.context, 69962 + 17 + draft);
      assert.equal(current.whole, start.context, "the preview reuses the same receipt as the actual request");
      assert.equal(rec.context.estimate, 69962);
    }
  } finally {
    await shim.stop();
    await up.close();
  }
});
