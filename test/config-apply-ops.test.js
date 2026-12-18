// A template and a manual save record the same flattened, redacted configuration diff.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server.js";
import { defaultConfig } from "../src/config.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

let app, port, dataDir;
const H = { "content-type": "application/json", "x-api-key": "k", "x-filament-ui": "1" };

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "filament-cfgapply-"));
  const cfg = defaultConfig(); cfg.server.port = 0; cfg.server.loopbackTrust = "legacy"; cfg.server.inboundKeys = ["k"]; cfg.observability.logFile = "";
  writeFileSync(join(dataDir, "config.json"), JSON.stringify(cfg));
  app = createApp({ dataDir, overrides: { port: 0 } }); port = (await app.start()).port;
});
after(async () => {
  try { if (app) await app.stop(); } catch {}
  for (let i = 0; i < 10; i++) { try { removeTreeSync(dataDir); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
});

const configOps = async (sub) => (await (await fetch(`http://127.0.0.1:${port}/api/ops?limit=100&kinds=config`, { headers: H })).json()).ops.filter((o) => o.sub === sub);

test("applying a template records a config op with the redacted diff", async () => {
  // direct-anthropic, not claude-visible-thinking: the latter's patch is already the default config, so applying it
  // is a legitimate zero-change op — a template that ADDS an upstream and a route always produces a diff.
  const r = await fetch(`http://127.0.0.1:${port}/api/templates/direct-anthropic/apply`, { method: "POST", headers: H });
  assert.equal(r.status, 200, await r.text());
  const ops = await configOps("template");
  assert.equal(ops.length, 1, "exactly one template op");
  const o = ops[0];
  assert.equal(o.detail.template, "direct-anthropic");
  assert.ok(o.detail.count >= 1, `the template changed something (${o.detail.count})`);
  const flat = JSON.stringify(o.detail.changes || []);
  assert.ok(!/\[obj\]/.test(flat), "flattened to strings, not object placeholders");
  assert.ok(o.detail.changes.every((c) => typeof c === "string" && c.includes(":")), "each entry names its path");
  assert.ok(!/sk-[A-Za-z0-9_-]{12}/.test(flat), "nothing secret-shaped survives");
});

test("a manual save records the changed path in a single flattened config op", async () => {
  const cur = (await (await fetch(`http://127.0.0.1:${port}/api/state`, { headers: H })).json()).config;
  const next = JSON.parse(JSON.stringify(cur));
  next.observability.keepLastRequests = 555;
  const put = await fetch(`http://127.0.0.1:${port}/api/config`, { method: "PUT", headers: H, body: JSON.stringify(next) });
  assert.equal(put.status, 200, await put.text());
  const saves = await configOps("save");
  assert.equal(saves.length, 1);
  assert.ok(saves[0].detail.count >= 1);
  const changes = saves[0].detail.changes;
  assert.ok(changes.every((c) => typeof c === "string" && c.includes(":")));
  assert.match(JSON.stringify(changes), /keepLastRequests/);
  assert.doesNotMatch(JSON.stringify(changes), /\[obj\]/);
});
