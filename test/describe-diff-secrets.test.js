// describeDiff's secret mask has THREE independent clauses (segment-shaped names, anything inside a `headers` map,
// anything inside an `env` map). The e2e save test (ops.test.js) pins the headers clause but passes with the segment
// clause mutated away — its upstream credential lives under `headers.`, so the headers clause masks it either way.
// These unit tests pin each clause distinctly, plus the over-masking negative (maxOutputTokens is a number, not a
// credential — substring matching would mask it; anchored segment matching must not).
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeDiff } from "../src/server.js";
import { changeLines } from "../src/app/config-change.js";

const base = {
  rules: {}, server: {}, observability: {}, pricing: {},
  upstreams: [{ id: "u", apiKey: "old-key-aaaa1111", acp: { env: { CURSOR_API_KEY: "cursor-secret-abc" } }, rules: { headers: { set: { "X-Routing": "plain-value-1" } } } }],
  routes: [],
};
const changed = () => {
  const b = structuredClone(base);
  b.upstreams[0].apiKey = "new-key-bbbb2222";                        // segment clause: `apiKey` is credential-shaped
  b.upstreams[0].acp.env.CURSOR_API_KEY = "cursor-secret-xyz";       // env clause: the segment alone is NOT credential-shaped
  b.upstreams[0].rules.headers.set["X-Routing"] = "plain-value-2";   // headers clause: the value has no secret shape at all
  b.server = { adminToken: "brand-new-admin-token" };                // segment clause on a top-level group
  b.rules = { maxOutputTokens: 9999 };                               // the negative: a number under a token-ish name
  return b;
};

test("the segment clause masks credentials by path shape, even outside headers/env maps", () => {
  const d = describeDiff(base, changed());
  const by = Object.fromEntries(d.map((x) => [x.path, x]));
  assert.equal(by["upstreams.u.apiKey"]?.secret, true, "apiKey is masked by its path segment alone");
  assert.equal(by["upstreams.u.apiKey"]?.to, "••••••");
  assert.equal(by["server.adminToken"]?.secret, true, "adminToken likewise");
  const flat = JSON.stringify(d);
  assert.ok(!flat.includes("new-key-bbbb2222") && !flat.includes("brand-new-admin-token"), `no raw value survives: ${flat.slice(0, 300)}`);
});

test("the headers and env clauses mask values that have no secret SHAPE", () => {
  const d = describeDiff(base, changed());
  const by = Object.fromEntries(d.map((x) => [x.path, x]));
  assert.equal(by["upstreams.u.rules.headers.set.X-Routing"]?.secret, true, "a plain string inside a headers map is masked — the map, not the value, decides");
  assert.equal(by["upstreams.u.acp.env.CURSOR_API_KEY"]?.secret, true, "and inside an env map");
  const flat = JSON.stringify(d);
  assert.ok(!flat.includes("plain-value-2"), `the headers value is masked: ${flat.slice(0, 300)}`);
  assert.ok(!flat.includes("cursor-secret-xyz"), "and the env value");
});

test("the negative: a non-secret path is NOT masked, so the trail stays useful", () => {
  const d = describeDiff(base, changed());
  const by = Object.fromEntries(d.map((x) => [x.path, x]));
  assert.equal(by["rules.maxOutputTokens"]?.to, 9999, "an ordinary number is recorded in clear");
  assert.ok(!by["rules.maxOutputTokens"]?.secret, "and carries no secret flag");
});

// (fails before: yes — the walk named its sections by hand and left the agent loop's and the sessions' out, so a
// save that changed only the loop's permissions said "0 changes")
test("describeDiff walks every section, so a save cannot hide as 0 changes", () => {
  const a = { rules: {}, server: {}, observability: {}, memory: { enabled: true }, alerts: { dailyCostUsd: 10 }, agentLoop: { enabled: true, permissions: "edit" }, sessions: { resumeAfterRestart: true }, upstreams: [], routes: [] };
  const b = structuredClone(a);
  b.memory.enabled = false;
  b.alerts.dailyCostUsd = 50;
  b.agentLoop.permissions = "auto";
  b.sessions.resumeAfterRestart = false;
  assert.deepEqual(describeDiff(a, b).map((x) => [x.path, x.from, x.to]), [
    ["memory.enabled", true, false],
    ["alerts.dailyCostUsd", 10, 50],
    ["agentLoop.permissions", "edit", "auto"],
    ["sessions.resumeAfterRestart", true, false],
  ]);
});

// (fails before: yes — a list was one leaf, masked by its own path alone, which names no credential: each server's env
// and header values were in the diff's `to` whole, and in the head of its line)
test("a credential inside a list's items is masked by the same rule: an agent's MCP servers and your defaults', both spellings", () => {
  const a = { rules: {}, server: {}, sessions: { defaults: {} }, upstreams: [{ id: "agent", acp: { mcpServers: [] } }], routes: [] };
  const b = structuredClone(a);
  b.upstreams[0].acp.mcpServers = [{ name: "z", command: "npx", env: { Z_AI_API_KEY: "zai-secret-1" }, headers: { Authorization: "Basic hdr-secret-2" } }];
  b.sessions.defaults = {
    plugins: { mcp: [{ env: { Z_AI_API_KEY: "zzz-secret-3" }, name: "x", command: "y" }] },
    "plugins.mcp": [{ name: "h", url: "https://mcp.example", headers: { "x-api-key": "hdr-secret-4" } }],
  };
  const d = describeDiff(a, b);
  const said = `${JSON.stringify(d)}\n${changeLines(d).join("\n")}`;
  for (const v of ["zai-secret-1", "hdr-secret-2", "zzz-secret-3", "hdr-secret-4"]) assert.ok(!said.includes(v), `${v} is masked: ${said}`);
  const at = (/** @type {string} */ path) => d.filter((x) => x.path === path).map((x) => x.to);
  assert.deepEqual(at("upstreams.agent.acp.mcpServers"), [[{ name: "z", command: "npx", env: { Z_AI_API_KEY: "••••••" }, headers: { Authorization: "••••••" } }]], "what is no credential still shows");
  assert.deepEqual(at("sessions.defaults.plugins.mcp"), [
    [{ env: { Z_AI_API_KEY: "••••••" }, name: "x", command: "y" }],
    [{ name: "h", url: "https://mcp.example", headers: { "x-api-key": "••••••" } }],
  ]);
  assert.ok(d.every((x) => !x.secret), "each list changed more than a credential, so each is said as it is");
});

// (fails before: yes — both sides were the list's JSON whole, so its line held the old key and the new one)
test("a list whose items change in a credential alone is said as a secret's change", () => {
  const a = { sessions: { defaults: { plugins: { mcp: [{ name: "x", command: "y", env: { Z_AI_API_KEY: "zzz-old-key" } }] } } }, upstreams: [], routes: [] };
  const b = structuredClone(a);
  b.sessions.defaults.plugins.mcp[0].env.Z_AI_API_KEY = "zzz-new-key";
  const d = describeDiff(a, b);
  assert.equal(d.length, 1);
  assert.equal(d[0].secret, true);
  assert.deepEqual(changeLines(d), ["sessions.defaults.plugins.mcp: •••• (secret)"]);
  assert.ok(!JSON.stringify(d).includes("zzz-"), JSON.stringify(d));
});

// (fails before: yes — an argument or an address names no credential by its path, so an agent's own key argument, a
// server's flag value, `--token=…` and the key in its address's query stood in the diff and its line in plain)
test("a credential in an argument or an address is masked where it stands by the rule that seals it: an agent's own arguments, its MCP servers' and your defaults'", () => {
  const a = { rules: {}, server: {}, sessions: { defaults: {} }, upstreams: [{ id: "agent", acp: { args: ["acp"], mcpServers: [] } }], routes: [] };
  const b = structuredClone(a);
  b.upstreams[0].acp.args = ["acp", "--api-key", "arg-secret-1"];
  b.upstreams[0].acp.mcpServers = [{ name: "r", url: "https://mcp.example/mcp?api_key=url-secret-2&team=core" }];
  b.sessions.defaults = { plugins: { mcp: [{ name: "x", command: "npx", args: ["-y", "srv", "--token=arg-secret-3"] }] } };
  const d = describeDiff(a, b);
  const said = `${JSON.stringify(d)}\n${changeLines(d).join("\n")}`;
  for (const v of ["arg-secret-1", "url-secret-2", "arg-secret-3"]) assert.ok(!said.includes(v), `${v} is masked: ${said}`);
  const at = (/** @type {string} */ path) => d.filter((x) => x.path === path).map((x) => x.to);
  assert.deepEqual(at("upstreams.agent.acp.args"), [["acp", "--api-key", "••••••"]]);
  assert.deepEqual(at("upstreams.agent.acp.mcpServers"), [[{ name: "r", url: "https://mcp.example/mcp?api_key=••••••&team=core" }]], "the rest of the address still shows");
  assert.deepEqual(at("sessions.defaults.plugins.mcp"), [[{ name: "x", command: "npx", args: ["-y", "srv", "--token=••••••"] }]]);
});

/** A language server whose settings hold a licence key, written settings first, so its line's head holds the key. */
const licLs = { settings: { licenceKey: "lsp-secret-1", style: "on" }, name: "lic", command: "lic-ls", extensionToLanguage: { ".lic": "lic" } };
/** One whose options hold credentials no path names: a key within an object, and a list of tokens. */
const zls = { name: "zls", command: "zls", extensionToLanguage: { ".zig": "zig" }, initializationOptions: { licence: { productKey: "lsp-secret-2" }, seatTokens: ["lsp-secret-3"], depth: 2 } };

// (fails before: yes — no segment of a language server's way to its key names a credential (`licenceKey`, `productKey`,
// `seatTokens`), so the diff's `to` held all three in plain, and the line's head held `"licenceKey":"lsp-secret-1"`)
test("a language server's credentials in a list's items are masked by the rule that seals them: settings and options at any depth, both spellings", () => {
  const a = { rules: {}, server: {}, sessions: { resumeAfterRestart: true, defaults: {} }, upstreams: [], routes: [] };
  const b = structuredClone(a);
  b.sessions.resumeAfterRestart = false;
  b.sessions.defaults = { lsp: { servers: [licLs] }, "lsp.servers": [zls] };
  const d = describeDiff(a, b);
  const said = `${JSON.stringify(d)}\n${changeLines(d).join("\n")}`;
  for (const v of ["lsp-secret-1", "lsp-secret-2", "lsp-secret-3"]) assert.ok(!said.includes(v), `${v} is masked: ${said}`);
  assert.deepEqual(d.map((x) => [x.path, x.from, x.to]), [
    ["sessions.resumeAfterRestart", true, false],
    ["sessions.defaults.lsp.servers", undefined, [{ ...licLs, settings: { licenceKey: "••••••", style: "on" } }]],
    ["sessions.defaults.lsp.servers", undefined, [{ ...zls, initializationOptions: { licence: { productKey: "••••••" }, seatTokens: ["••••••"], depth: 2 } }]],
  ], "what is no credential still shows, and the other change is as it was");
  assert.equal(changeLines(d)[0], "sessions.resumeAfterRestart: true → false");
  assert.ok(d.every((x) => !x.secret), "each list changed more than a credential, so each is said as it is");
  assert.equal(licLs.settings.licenceKey, "lsp-secret-1", "the configuration's entry itself is not touched");
});

// (fails before: yes — both sides were the list's JSON whole, so the diff held the old key and the new one, and was not
// said as a secret's change)
test("a language server's list whose items change in a credential alone is said as a secret's change", () => {
  const a = { sessions: { defaults: { "lsp.servers": [zls, licLs] } }, upstreams: [], routes: [] };
  const b = structuredClone(a);
  b.sessions.defaults["lsp.servers"][0].initializationOptions.licence.productKey = "lsp-secret-new";
  const d = describeDiff(a, b);
  assert.equal(d.length, 1);
  assert.equal(d[0].secret, true);
  assert.deepEqual(changeLines(d), ["sessions.defaults.lsp.servers: •••• (secret)"]);
  assert.ok(!/lsp-secret/.test(JSON.stringify(d)), JSON.stringify(d));
});

// (fails before: yes — the change was said as it is, but with the licence key in plain on both sides)
test("a language server's list that changes beside its credential is said as it is, the credential masked on both sides", () => {
  const a = { sessions: { defaults: { lsp: { servers: [licLs] } } }, upstreams: [], routes: [] };
  const b = structuredClone(a);
  b.sessions.defaults.lsp.servers[0].settings.style = "off";
  const d = describeDiff(a, b);
  assert.equal(d.length, 1);
  assert.ok(!d[0].secret, "a style changed, not a credential alone");
  assert.deepEqual([d[0].from[0].settings, d[0].to[0].settings], [{ licenceKey: "••••••", style: "on" }, { licenceKey: "••••••", style: "off" }]);
});
