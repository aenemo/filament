// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { projectOf } from "../src/services/memory/brain.js";
import { newGoal } from "../src/services/memory/goal.js";
import { READ_ONLY_TEXT } from "../src/core/mode-words.js";
import { estimateBodyTokens } from "../src/core/tokens.js";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";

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
    assert.ok(JSON.stringify(sent.messages).includes("Related memory for this message"));
    assert.ok(JSON.stringify(sent.messages).includes("region from file"));
    assert.ok(JSON.stringify(sent.messages).includes(JSON.stringify(READ_ONLY_TEXT).slice(1, -1)));
    const words = (/** @type {any[]} */ messages) => JSON.stringify(messages, (key, value) => key === "cache_control" ? undefined : value);
    for (const content of ["another message", "last message"]) {
      const rec = await send(content);
      assert.ok(rec.view.receipt);
      const messages = up.received.at(-1)?.body.messages;
      assert.equal(words(messages.slice(0, sent.messages.length)), words(sent.messages));
      const draft = estimateBodyTokens({ messages: [{ role: "user", content: [{ type: "text", text: content }] }] }, "conversation", rec.view.factor);
      assert.ok(rec.view.receipt.fixedTokens > rec.view.fixedTokens, "the composer reserves the goal alongside tools");
      assert.equal(rec.view.sentTokens + rec.view.receipt.fixedTokens, 69962 + 17 + draft);
      const { events } = await (await shim.api("/api/runs/" + rec.id + "/events?since=0&limit=100")).json();
      const start = events.find((/** @type {any} */ e) => e.type === "round-start");
      assert.equal(start?.context, 69962 + 17 + draft);
      assert.equal(rec.context.estimate, 69962);
    }
  } finally {
    await shim.stop();
    await up.close();
  }
});
