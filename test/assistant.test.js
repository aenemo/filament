// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";

// (fails before: yes — stale console tabs could still start a chat and apply its draft)
test("the six old console Assistant calls are unknown and leave the saved configuration and chats alone", async (t) => {
  const model = "m-test";
  const up = await fakeUpstream(() => anthropicReply("No change.", { model }));
  t.after(() => up.close());
  const host = await startApp({
    configure(cfg) {
      cfg.upstreams = [{ id: "m", name: "Test", type: "anthropic", enabled: true, baseUrl: up.url, apiKey: "s" }];
      cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.observability.keepLastRequests = 555;
    },
  });
  t.after(() => host.stop());
  const state = async () => {
    const r = await host.api("/api/state");
    assert.equal(r.status, 200);
    const { configVersion, config } = await r.json();
    const sessions = await host.api("/api/memory/sessions?internal=all&archived=all");
    assert.equal(sessions.status, 200);
    return { configVersion, config, sessions: (await sessions.json()).sessions };
  };
  const before = await state();
  assert.equal(before.config.observability.keepLastRequests, 555);
  assert.ok(Array.isArray(before.sessions));
  const file = join(host.dataDir, "config.json");
  const saved = readFileSync(file);
  const written = statSync(file, { bigint: true }).mtimeNs;
  const seen = up.received.length;
  const sessionId = "old-console";
  for (const name of ["models", "session", "chat", "apply", "discard", "reset"]) {
    const method = name === "models" || name === "session" ? "GET" : "POST";
    const path = "/assistant/" + name;
    const body = method === "GET" ? undefined : { sessionId, model, message: "Change the routes" };
    const r = await host.api("/api" + path + (name === "session" ? "?id=" + sessionId : ""), { method, body, headers: { "x-filament-ui": "1" } });
    assert.equal(r.status, 404, method + " " + path);
    assert.deepEqual(await r.json(), { error: `unknown admin endpoint ${method} ${path}` });
  }
  assert.equal(up.received.length, seen);
  assert.ok(readFileSync(file).equals(saved), "saved settings are intact");
  assert.equal(statSync(file, { bigint: true }).mtimeNs, written, "no rewrite");
  assert.deepEqual(await state(), before);
});
