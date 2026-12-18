import { test } from "node:test";
import assert from "node:assert/strict";
import fs, { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { loadKey, seal, open, sealConfig, openConfig, isSealed } from "../src/secrets.js";
import { defaultConfig, saveConfig, loadConfig, redactConfig, mergeSecrets, normalizeConfig, validateConfig } from "../src/config.js";
import { TEMPLATES, getTemplate, applyTemplate } from "../src/services/config/templates.js";
import { configuredMcpServers } from "../src/adapters/agents/acp/toolset.js";
import { upstreamServersOf } from "../src/adapters/agents/chat-servers.js";
import { agentLaunchEnv } from "../src/core/catalogues.js";
import { ownDefaults } from "../src/services/session-settings.js";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

test("seal/open round-trip, idempotent sealing, wrong key detected", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec-")); const k = loadKey(dir); assert.equal(k.length, 32); assert.ok(existsSync(join(dir, "secret.key")));
  const s = seal("sk-abc", k); assert.ok(isSealed(s)); assert.equal(open(s, k), "sk-abc"); assert.equal(seal(s, k), s, "already sealed stays sealed"); assert.equal(seal("", k), "");
  const otherDir = mkdtempSync(join(tmpdir(), "filament-sec2-"));
  const other = loadKey(otherDir); assert.throws(() => open(s, other));
  const cfg = { server: { adminToken: "adm", inboundKeys: ["k1", "k2"] }, upstreams: [{ id: "a", apiKey: "sk-1" }, { id: "q", apiKey: "", qoder: { accessToken: "dt-1", refreshToken: "" } }] };
  const sealed = sealConfig(cfg, k);
  assert.ok(isSealed(sealed.upstreams[0].apiKey) && isSealed(sealed.upstreams[1].qoder.accessToken) && isSealed(sealed.server.adminToken) && sealed.server.inboundKeys.every(isSealed));
  assert.equal(sealed.upstreams[1].apiKey, ""); assert.equal(sealed.upstreams[1].qoder.refreshToken, "");
  const { config, problems } = openConfig(sealed, k); assert.deepEqual(problems, []); assert.equal(config.upstreams[0].apiKey, "sk-1"); assert.deepEqual(config.server.inboundKeys, ["k1", "k2"]); assert.equal(config.upstreams[1].qoder.accessToken, "dt-1");
  const bad = openConfig(sealed, other); assert.ok(bad.problems.length >= 3); assert.equal(bad.config.upstreams[0].apiKey, "");
  rmSync(dir, { recursive: true, force: true });
  rmSync(otherDir, { recursive: true, force: true });
});

test("saveConfig writes sealed secrets, loadConfig reads them back; a key typed into the file by hand is sealed on load", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec3-"));
  const cfg = defaultConfig(); cfg.upstreams = [{ id: "a", type: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "sk-secret-value" }];
  saveConfig(dir, cfg);
  const onDisk = readFileSync(join(dir, "config.json"), "utf8");
  assert.ok(!onDisk.includes("sk-secret-value") && onDisk.includes("enc:v1:"), "secret not in plain text on disk");
  assert.ok(!onDisk.includes(cfg.server.inboundKeys[0]));
  const loaded = loadConfig(dir); assert.equal(loaded.config.upstreams[0].apiKey, "sk-secret-value"); assert.deepEqual(loaded.config.server.inboundKeys, cfg.server.inboundKeys);
  // a key typed into config.json in plain text is sealed when the file is loaded
  const dir2 = mkdtempSync(join(tmpdir(), "filament-sec4-")); const plain = defaultConfig(); plain.upstreams = [{ id: "a", type: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "sk-plain" }]; writeFileSync(join(dir2, "config.json"), JSON.stringify(plain));
  const l2 = loadConfig(dir2); assert.equal(l2.config.upstreams[0].apiKey, "sk-plain"); assert.ok(readFileSync(join(dir2, "config.json"), "utf8").includes("enc:v1:"));
  // encryption can be turned off
  const dir3 = mkdtempSync(join(tmpdir(), "filament-sec5-")); const off = defaultConfig(); off.server.encryptSecrets = false; off.upstreams = [{ id: "a", type: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "sk-visible" }]; saveConfig(dir3, off);
  assert.ok(readFileSync(join(dir3, "config.json"), "utf8").includes("sk-visible")); assert.ok(!existsSync(join(dir3, "secret.key")));
  for (const d of [dir, dir2, dir3]) rmSync(d, { recursive: true, force: true });
});

// (fails before: yes — the bug hunt of 10-30, SEC-2: a coding agent's MCP server's GITHUB_TOKEN stayed plain text in
// config.json, in GET /api/state and in the placeholder view)
test("a coding agent's MCP servers' env credentials are secrets: sealed on disk, redacted with and without a mask, a placeholder written back keeps them", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec7-"));
  const cfg = defaultConfig();
  cfg.upstreams = [{ id: "cur", type: "acp", acp: { command: "cursor-agent", mcpServers: [{ name: "github", command: "npx", args: ["gh-mcp"], env: { GITHUB_TOKEN: "ghp-secret-1", LOG_LEVEL: "info" } }, { command: "uvx", env: { API_KEY: "ak-2" } }] } }];
  saveConfig(dir, cfg);
  const onDisk = readFileSync(join(dir, "config.json"), "utf8");
  assert.ok(!onDisk.includes("ghp-secret-1") && !onDisk.includes("ak-2"), "sealed on disk");
  assert.ok(onDisk.includes('"LOG_LEVEL": "info"'), "a value that names no credential stays as written");
  const loaded = loadConfig(dir).config;
  assert.deepEqual(loaded.upstreams[0].acp.mcpServers.map((/** @type {any} */ m) => m.env), [{ GITHUB_TOKEN: "ghp-secret-1", LOG_LEVEL: "info" }, { API_KEY: "ak-2" }]);
  const shown = redactConfig(loaded);
  assert.deepEqual(shown.upstreams[0].acp.mcpServers.map((/** @type {any} */ m) => m.env), [{ GITHUB_TOKEN: "__SECRET__", LOG_LEVEL: "info" }, { API_KEY: "__SECRET__" }]);
  const back = mergeSecrets(shown, loaded);
  assert.deepEqual(back.upstreams[0].acp.mcpServers.map((/** @type {any} */ m) => m.env), [{ GITHUB_TOKEN: "ghp-secret-1", LOG_LEVEL: "info" }, { API_KEY: "ak-2" }]);
  rmSync(dir, { recursive: true, force: true });
});

/** A coding agent's MCP servers whose env is ACP's own list (`[{ name, value }]`), as a config.json written by hand holds them. */
const listEnvServers = () => [
  { name: "github", command: "npx", args: ["gh-mcp"], env: [{ name: "GITHUB_TOKEN", value: "ghp-list-secret-1" }, { name: "LOG_LEVEL", value: "info" }] },
  { name: "twice", command: "uvx", env: [{ name: "API_KEY", value: "ak-list-first" }, { name: "API_KEY", value: "ak-list-second" }] },
];
/** Each of a config's coding agent's MCP servers' env. @param {any} c */
const envsOf = (c) => c.upstreams.find((/** @type {any} */ u) => u.id === "cur").acp.mcpServers.map((/** @type {any} */ m) => m.env);

// (fails before: yes — an env in ACP's list form found its credentials by the list's positions, which name none: the
// value stayed plain text in config.json and in redactConfig's output)
test("a coding agent's MCP server's env written as ACP's list is kept as the map is: sealed on disk, redacted with and without a mask, a placeholder written back keeps each value, and the agent is given the real one", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec-list-"));
  const cfg = defaultConfig();
  cfg.upstreams = [{ id: "cur", type: "acp", acp: { command: "cursor-agent", mcpServers: listEnvServers() } }];
  saveConfig(dir, cfg);
  const onDisk = readFileSync(join(dir, "config.json"), "utf8");
  for (const secret of ["ghp-list-secret-1", "ak-list-first", "ak-list-second"]) assert.ok(!onDisk.includes(secret), `${secret} sealed on disk`);
  assert.ok(onDisk.includes('"value": "info"'), "a value that names no credential stays as written");
  const loaded = loadConfig(dir).config;
  const real = listEnvServers().map((m) => m.env);
  assert.deepEqual(envsOf(loaded), real);
  const placeheld = [[{ name: "GITHUB_TOKEN", value: "__SECRET__" }, { name: "LOG_LEVEL", value: "info" }], [{ name: "API_KEY", value: "__SECRET__" }, { name: "API_KEY", value: "__SECRET__" }]];
  assert.deepEqual(envsOf(redactConfig(loaded)), placeheld, "the page's view");
  assert.deepEqual(envsOf(redactConfig(loaded, { masked: false })), placeheld, "the placeholder view");
  assert.deepEqual(envsOf(mergeSecrets(redactConfig(loaded), loaded)), real, "each placeholder back to its own value, two by one name each their own");
  // What the agent is given: its session's servers (ACP's list) and its own servers at Filament's door (a map, the last
  // value of a name, as the agent's process takes its environment).
  assert.deepEqual(configuredMcpServers(loaded.upstreams[0].acp).map((/** @type {any} */ s) => s.env), [real[0], [{ name: "API_KEY", value: "ak-list-second" }]]);
  assert.deepEqual(upstreamServersOf(loaded.upstreams[0].acp).map((s) => s.env), [{ GITHUB_TOKEN: "ghp-list-secret-1", LOG_LEVEL: "info" }, { API_KEY: "ak-list-second" }]);
  rmSync(dir, { recursive: true, force: true });
});

// (fails before: yes — a config.json written by hand with an agent's MCP server's env as ACP's list kept the value in
// plain on disk after Filament started; redactConfig, which /api/state answers with, passed it through as well)
test("a config.json written by hand with an agent's MCP server's env as ACP's list: sealed as Filament starts, in no answer of /api/state nor of a save, kept through a save that sends its placeholder back", async () => {
  const shim = await startApp({
    keep: true,
    configure: (cfg) => {
      cfg.upstreams.push({ id: "cur", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], mcpServers: listEnvServers() } });
    },
  });
  const secrets = ["ghp-list-secret-1", "ak-list-first", "ak-list-second"];
  /** @param {string} text @param {string} what */
  const holdsNone = (text, what) => {
    for (const secret of secrets) assert.ok(!text.includes(secret), `${secret} not in ${what}`);
  };
  const disk = () => readFileSync(join(shim.dataDir, "config.json"), "utf8");
  try {
    holdsNone(disk(), "config.json as Filament started");
    const stateText = await (await shim.api("/api/state")).text();
    holdsNone(stateText, "/api/state");
    const st = JSON.parse(stateText);
    assert.deepEqual(envsOf(st.config)[0], [{ name: "GITHUB_TOKEN", value: "__SECRET__" }, { name: "LOG_LEVEL", value: "info" }]);
    // The page's copy sent back whole, its placeholders with it, and another field changed.
    st.config.server.logLevel = "debug";
    const saved = await shim.api(`/api/config?base=${st.configVersion}&read=${st.configVersion}`, { method: "PUT", body: st.config });
    const savedText = await saved.text();
    assert.equal(saved.status, 200, savedText);
    holdsNone(savedText, "the save's answer");
    holdsNone(disk(), "config.json after the save");
  } finally {
    await shim.stop();
  }
  try {
    const loaded = loadConfig(shim.dataDir).config;
    assert.equal(loaded.server.logLevel, "debug", "the save went through");
    assert.deepEqual(envsOf(loaded), listEnvServers().map((m) => m.env), "each value kept through the save");
    assert.deepEqual(configuredMcpServers(loaded.upstreams.find((/** @type {any} */ u) => u.id === "cur").acp)[0].env, [{ name: "GITHUB_TOKEN", value: "ghp-list-secret-1" }, { name: "LOG_LEVEL", value: "info" }], "the agent is given the real value");
  } finally {
    await removeDirs(shim.dataDir);
  }
});

/**
 * Every other place of an environment or of headers, each written as ACP's own list (`[{ name, value }]`), as a
 * config.json written by hand or a whole Save holds them: an agent's environment, an upstream's headers, the headers
 * its rules, the global rules and a route's rules set, and your defaults' MCP servers' env and headers.
 * @param {{ off?: boolean }} [o]  `off`: the upstreams switched off, so nothing is started with them
 */
const listPlaces = ({ off = false } = {}) => ({
  upstreams: [
    { id: "cur", type: "acp", ...(off ? { enabled: false } : {}), acp: { command: "cursor-agent", env: [{ name: "CURSOR_API_KEY", value: "ck-list-env" }, { name: "LOG_LEVEL", value: "info" }] } },
    { id: "gw", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", ...(off ? { enabled: false } : {}), headers: [{ name: "Authorization", value: "Bearer hd-list-upstream" }, { name: "x-team", value: "blue" }], rules: { headers: { set: [{ name: "x-api-key", value: "rk-list-upstream" }] } } },
  ],
  rules: { headers: { set: [{ name: "Authorization", value: "Bearer rk-list-global" }] } },
  routes: [{ match: "gw/*", upstream: "gw", rules: { headers: { set: [{ name: "x-api-key", value: "rk-list-route" }] } } }],
  sessions: { defaults: { plugins: { mcp: [
    { name: "gh", command: "npx", env: [{ name: "GITHUB_TOKEN", value: "ghp-list-defaults" }, { name: "LOG_LEVEL", value: "info" }] },
    { name: "remote", url: "https://mcp.example/mcp", headers: [{ name: "Authorization", value: "Bearer hd-list-defaults" }] },
  ] } } },
});
const LIST_SECRETS = ["ck-list-env", "hd-list-upstream", "rk-list-upstream", "rk-list-global", "rk-list-route", "ghp-list-defaults", "hd-list-defaults"];
/** Each list place of a config (`listPlaces`), in its order. @param {any} c */
const listsOf = (c) => {
  const up = (/** @type {string} */ id) => c.upstreams.find((/** @type {any} */ u) => u.id === id);
  const mcp = c.sessions.defaults.plugins.mcp;
  return [up("cur").acp.env, up("gw").headers, up("gw").rules.headers.set, c.rules.headers.set, c.routes.find((/** @type {any} */ r) => r.match === "gw/*").rules.headers.set, mcp[0].env, mcp[1].headers];
};
/** The same places with each credential as the placeholder, what is no credential as written. */
const LIST_PLACEHELD = [
  [{ name: "CURSOR_API_KEY", value: "__SECRET__" }, { name: "LOG_LEVEL", value: "info" }],
  [{ name: "Authorization", value: "__SECRET__" }, { name: "x-team", value: "blue" }],
  [{ name: "x-api-key", value: "__SECRET__" }],
  [{ name: "Authorization", value: "__SECRET__" }],
  [{ name: "x-api-key", value: "__SECRET__" }],
  [{ name: "GITHUB_TOKEN", value: "__SECRET__" }, { name: "LOG_LEVEL", value: "info" }],
  [{ name: "Authorization", value: "__SECRET__" }],
];

// (fails before: yes — secretSlots read an agent's environment, an upstream's headers, every rules' headers and your
// defaults' MCP servers' env and headers as maps alone, so a list there named no credential: each value stayed plain
// in config.json and in redactConfig's masked and placeholder views)
test("every place of an environment or of headers written as ACP's list is kept as the map is: sealed on disk, redacted with and without a mask, a placeholder written back keeps each value", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec-lists-"));
  const cfg = defaultConfig();
  Object.assign(cfg, listPlaces());
  saveConfig(dir, cfg);
  const onDisk = readFileSync(join(dir, "config.json"), "utf8");
  for (const secret of LIST_SECRETS) assert.ok(!onDisk.includes(secret), `${secret} sealed on disk`);
  assert.ok(onDisk.includes('"value": "blue"') && onDisk.includes('"value": "info"'), "a value that names no credential stays as written");
  const loaded = loadConfig(dir).config;
  const real = listsOf(listPlaces());
  assert.deepEqual(listsOf(loaded), real);
  for (const [view, shown] of /** @type {const} */ ([["the page's view", redactConfig(loaded)], ["the placeholder view", redactConfig(loaded, { masked: false })]])) {
    assert.deepEqual(listsOf(shown), LIST_PLACEHELD, view);
    for (const secret of LIST_SECRETS) assert.ok(!JSON.stringify(shown).includes(secret), `${secret} not in ${view}`);
  }
  assert.deepEqual(listsOf(mergeSecrets(redactConfig(loaded), loaded)), real, "each placeholder back to its own value");
  rmSync(dir, { recursive: true, force: true });
});

/**
 * A credential written as a number in each kind of place — an upstream's key, its headers, an agent's environment, an
 * agent's MCP server's env as ACP's list, your defaults' MCP servers' env and headers, the admin token, an inbound key —,
 * each with its text, which no other part of a config holds.
 */
const numberPlaces = () => ({
  upstreams: [
    { id: "gw", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", apiKey: 90817263544536, headers: { "x-api-key": 71625344536271 } },
    { id: "cur", type: "acp", acp: { command: "cursor-agent", env: { CURSOR_API_KEY: 61524354657687 }, mcpServers: [{ name: "gh", command: "npx", env: [{ name: "GITHUB_TOKEN", value: 51423364758697 }] }] } },
  ],
  sessions: { defaults: { plugins: { mcp: [
    { name: "gh", command: "npx", env: { GITHUB_TOKEN: 41322435465768 } },
    { name: "remote", url: "https://mcp.example/mcp", headers: { Authorization: 31221324354657 } },
  ] } } },
});
const NUMBER_SECRETS = ["90817263544536", "71625344536271", "61524354657687", "51423364758697", "41322435465768", "31221324354657", "20110213243546", "19001102132435"];
/** Each number place of a config (`numberPlaces`, the admin token, the last inbound key), in its order. @param {any} c */
const numbersOf = (c) => {
  const up = (/** @type {string} */ id) => c.upstreams.find((/** @type {any} */ u) => u.id === id);
  const mcp = c.sessions.defaults.plugins.mcp;
  return [up("gw").apiKey, up("gw").headers["x-api-key"], up("cur").acp.env.CURSOR_API_KEY, up("cur").acp.mcpServers[0].env[0].value, mcp[0].env.GITHUB_TOKEN, mcp[1].headers.Authorization, c.server.adminToken, c.server.inboundKeys.at(-1)];
};

// (fails before: yes — sealing took text alone, so every number stayed plain in config.json; redactConfig showed one in
// an environment or headers as written, and a key, the admin token or an inbound key it masked came back from a page's
// save as nothing — mergeSecrets put back text alone)
test("a credential written as a number is one: sealed on disk as its text, redacted with and without a mask, a placeholder written back keeps it, and each reader is given its text", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec-numbers-"));
  const cfg = defaultConfig();
  Object.assign(cfg, numberPlaces());
  Object.assign(cfg.server, { adminToken: 20110213243546, inboundKeys: [...cfg.server.inboundKeys, 19001102132435] });
  saveConfig(dir, cfg);
  const onDisk = readFileSync(join(dir, "config.json"), "utf8");
  for (const secret of NUMBER_SECRETS) assert.ok(!onDisk.includes(secret), `${secret} sealed on disk`);
  const loaded = loadConfig(dir).config;
  assert.deepEqual(numbersOf(loaded), NUMBER_SECRETS, "each read back as its text");
  // Masked whether it is held as its text (read back) or as the number (a save's, until the next start).
  for (const [held, what] of /** @type {const} */ ([[loaded, "read back"], [cfg, "as saved"]])) {
    for (const masked of [true, false]) {
      const shown = redactConfig(held, { masked });
      for (const secret of NUMBER_SECRETS) assert.ok(!JSON.stringify(shown).includes(secret), `${secret} not in ${masked ? "the page's" : "the placeholder-only"} view, ${what}`);
      assert.deepEqual(numbersOf(shown), Array(8).fill("__SECRET__"), `${what}, masked: ${masked}`);
    }
    assert.deepEqual(numbersOf(mergeSecrets(redactConfig(held), held)), numbersOf(held), `each placeholder back to its own value, ${what}`);
  }
  // Its readers, given the text: the agent's process, the agent's MCP server, your defaults' servers — which a number
  // would keep from every chat (session-settings.js `mcpServerProblem`).
  const cur = loaded.upstreams.find((/** @type {any} */ u) => u.id === "cur");
  assert.equal(agentLaunchEnv(cur).CURSOR_API_KEY, "61524354657687");
  assert.deepEqual(upstreamServersOf(cur.acp)[0].env, { GITHUB_TOKEN: "51423364758697" });
  assert.deepEqual(ownDefaults(loaded)["plugins.mcp"].map((/** @type {any} */ m) => m.env?.GITHUB_TOKEN ?? m.headers?.Authorization), ["41322435465768", "31221324354657"]);
  rmSync(dir, { recursive: true, force: true });
});

// (fails before: yes — config.json's credentials were found by an env's or a header's name alone: an agent's own
// arguments, its MCP servers' and your defaults' arguments and addresses, and a key under a name that names none stood in
// plain on disk and in the page's and the placeholder views)
test("a credential no name gives away — an agent's argument, a server's argument or address, a key under an odd name — is sealed on disk, shown with the placeholder where it stands, and put back from what was shown; a text changed around its placeholder is refused", () => {
  const hex = () => randomBytes(12).toString("hex");
  const [flagKey, namedKey, shaped, oddPat, password, queryKey] = [hex(), hex(), `sk-${hex()}`, `ghp_${hex()}`, hex(), hex()];
  const secrets = [flagKey, namedKey, shaped, oddPat, password, queryKey];
  const remote = { name: "remote", url: `https://bob:${password}@mcp.example/mcp?api_key=${queryKey}&team=core` };
  const places = () => ({
    upstreams: [{ id: "cur", type: "acp", acp: { command: "cursor-agent", args: ["acp", "--api-key", flagKey], env: { MY_PAT: oddPat }, mcpServers: [{ ...remote }] } }],
    sessions: { defaults: { plugins: { mcp: [{ name: "keyed", command: "npx", args: ["-y", "srv", `--token=${namedKey}`, shaped] }] } } },
  });
  /** Each place of `places`, in its order. @param {any} c */
  const placesOf = (c) => {
    const acp = c.upstreams.find((/** @type {any} */ u) => u.id === "cur").acp;
    return [acp.args, acp.env.MY_PAT, acp.mcpServers[0].url, c.sessions.defaults.plugins.mcp[0].args];
  };
  const dir = mkdtempSync(join(tmpdir(), "filament-sec-within-"));
  const cfg = defaultConfig();
  Object.assign(cfg, places());
  saveConfig(dir, cfg);
  const onDisk = readFileSync(join(dir, "config.json"), "utf8");
  for (const secret of secrets) assert.ok(!onDisk.includes(secret), `${secret} sealed on disk`);
  assert.ok(onDisk.includes('"--api-key"') && onDisk.includes('"srv"'), "an argument that holds none stays as written");
  const loaded = loadConfig(dir).config;
  assert.deepEqual(placesOf(loaded), placesOf(places()));
  const shownPlaces = [["acp", "--api-key", "__SECRET__"], "__SECRET__", "https://bob:__SECRET__@mcp.example/mcp?api_key=__SECRET__&team=core", ["-y", "srv", "--token=__SECRET__", "__SECRET__"]];
  for (const [view, shown] of /** @type {const} */ ([["the page's view", redactConfig(loaded)], ["the placeholder view", redactConfig(loaded, { masked: false })]])) {
    assert.deepEqual(placesOf(shown), shownPlaces, view);
    for (const secret of secrets) assert.ok(!JSON.stringify(shown).includes(secret), `${secret} not in ${view}`);
  }
  assert.deepEqual(placesOf(mergeSecrets(redactConfig(loaded), loaded)), placesOf(places()), "each placeholder back to its own value");
  const moved = redactConfig(loaded);
  moved.upstreams[0].acp.args = ["--api-key", "__SECRET__", "acp"];
  assert.deepEqual(mergeSecrets(moved, loaded).upstreams[0].acp.args, ["--api-key", flagKey, "acp"], "an argument the list moved keeps its own");
  const elsewhere = redactConfig(loaded);
  elsewhere.upstreams[0].acp.mcpServers[0].url = elsewhere.upstreams[0].acp.mcpServers[0].url.replace("mcp.example", "other.example");
  assert.throws(() => mergeSecrets(elsewhere, loaded), /Not saved: nothing is kept for upstreams\.cur\.acp\.mcpServers\.0\.url, where this page holds __SECRET__/);
  rmSync(dir, { recursive: true, force: true });
});

// (fails before: yes — a value that is a list or an object in a credential's place, and headers written as a list of
// pairs, were found by no rule: each stayed plain in config.json and in redactConfig's views, though its readers send
// its text, and a save took them)
test("a credential written by hand as a list or an object is read as the text its readers send, sealed on disk and masked; headers as a list of pairs are sealed and masked where they stand; a save is refused each shape in words, never its value", () => {
  const hex = () => randomBytes(12).toString("hex");
  const [listKey, listHeader, listEnv, objectEnv, oddName, pairBearer, listInbound] = [`sk-${hex()}`, hex(), hex(), hex(), `ghp_${hex()}`, hex(), hex()];
  const secrets = [listKey, listHeader, listEnv, objectEnv, oddName, pairBearer, listInbound];
  const dir = mkdtempSync(join(tmpdir(), "filament-sec-odd-"));
  const cfg = defaultConfig();
  Object.assign(cfg, {
    upstreams: [
      { id: "gw", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", apiKey: [listKey], headers: { "x-api-key": [listHeader] } },
      { id: "cur", type: "acp", acp: { command: "cursor-agent", env: { CURSOR_API_KEY: [listEnv], OTHER_TOKEN: { v: objectEnv }, MY_PAT: [oddName], LOG_LEVEL: "info" } } },
      { id: "pairs", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", headers: [["Authorization", `Bearer ${pairBearer}`], ["x-team", "blue"]] },
    ],
  });
  cfg.server.inboundKeys = [...cfg.server.inboundKeys, [listInbound]];
  writeFileSync(join(dir, "config.json"), JSON.stringify(cfg));
  const loaded = loadConfig(dir).config;
  const onDisk = readFileSync(join(dir, "config.json"), "utf8");
  for (const secret of secrets) assert.ok(!onDisk.includes(secret), `${secret} sealed on disk`);
  const up = (/** @type {string} */ id) => loaded.upstreams.find((/** @type {any} */ u) => u.id === id);
  // What each reader has sent all along, its text: the key, the header, the agent's process.
  assert.deepEqual([up("gw").apiKey, up("gw").headers["x-api-key"], loaded.server.inboundKeys.at(-1)], [listKey, listHeader, listInbound]);
  assert.deepEqual(agentLaunchEnv(up("cur")), { CURSOR_API_KEY: listEnv, OTHER_TOKEN: "[object Object]", MY_PAT: oddName, LOG_LEVEL: "info" });
  assert.deepEqual(up("pairs").headers, [["Authorization", `Bearer ${pairBearer}`], ["x-team", "blue"]], "pairs read back as written");
  for (const masked of [true, false]) {
    const shown = redactConfig(loaded, { masked });
    for (const secret of secrets) assert.ok(!JSON.stringify(shown).includes(secret), `${secret} not in ${masked ? "the page's" : "the placeholder-only"} view`);
    assert.deepEqual(shown.upstreams.find((/** @type {any} */ u) => u.id === "pairs").headers, [["Authorization", "__SECRET__"], ["x-team", "blue"]]);
  }
  assert.deepEqual(mergeSecrets(redactConfig(loaded), loaded).upstreams, loaded.upstreams, "each placeholder back to its own value");
  // A save: the pairs, still as written, are refused; a list or an object put in a credential's place is too.
  assert.deepEqual(validateConfig(loaded).errors, ['upstreams.pairs.headers is written as ["name", "value"] pairs, which nothing reads: write it as { "Name": "value" }']);
  const odd = structuredClone(loaded);
  odd.upstreams = odd.upstreams.filter((/** @type {any} */ u) => u.id !== "pairs");
  odd.upstreams[0].apiKey = [listKey];
  odd.upstreams[1].acp.env.OTHER_TOKEN = { v: objectEnv };
  odd.server.inboundKeys.push([listInbound]);
  const words = validateConfig(odd).errors;
  assert.deepEqual(words, [
    "upstreams.gw.apiKey holds a list where a credential goes: write the credential as text",
    "upstreams.cur.acp.env.OTHER_TOKEN holds an object where a credential goes: write the credential as text",
    `server.inboundKeys[${odd.server.inboundKeys.length - 1}] holds a list where a key goes: write the key as text`,
  ]);
  for (const secret of secrets) assert.ok(!words.join("\n").includes(secret), `${secret} not in the refusal`);
  rmSync(dir, { recursive: true, force: true });
});

// (fails before: yes — a config.json written by hand with lists and numbers in credentials' places kept each value in
// plain after Filament started, the agent's environment's first)
test("a config.json written by hand with lists and numbers in credentials' places: sealed as Filament starts, in no answer of /api/state nor of a save, kept through a save that sends the placeholders back; a whole Save that writes one stores it sealed", async () => {
  const shim = await startApp({
    keep: true,
    configure: (cfg) => {
      const lists = listPlaces({ off: true }), numbers = numberPlaces();
      cfg.upstreams.push(...lists.upstreams);
      cfg.routes.push(...lists.routes);
      cfg.rules.headers.set = lists.rules.headers.set;
      cfg.upstreams.push({ id: "num", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", enabled: false, apiKey: 90817263544536, headers: { "x-api-key": 71625344536271 } });
      cfg.sessions = { ...cfg.sessions, defaults: { ...lists.sessions.defaults, "plugins.mcp": numbers.sessions.defaults.plugins.mcp } };
    },
  });
  const secrets = [...LIST_SECRETS, "90817263544536", "71625344536271", "41322435465768", "31221324354657", "ghp-saved-whole"];
  /** @param {string} text @param {string} what */
  const holdsNone = (text, what) => {
    for (const secret of secrets) assert.ok(!text.includes(secret), `${secret} not in ${what}`);
  };
  const disk = () => readFileSync(join(shim.dataDir, "config.json"), "utf8");
  /** @param {any} st */
  const put = (st) => shim.api(`/api/config?base=${st.configVersion}&read=${st.configVersion}`, { method: "PUT", body: st.config });
  try {
    holdsNone(disk(), "config.json as Filament started");
    const stateText = await (await shim.api("/api/state")).text();
    holdsNone(stateText, "/api/state");
    const st = JSON.parse(stateText);
    assert.deepEqual(listsOf(st.config), LIST_PLACEHELD);
    // The page's copy sent back whole, its placeholders with it, and another field changed.
    st.config.server.logLevel = "debug";
    const saved = await put(st);
    const savedText = await saved.text();
    assert.equal(saved.status, 200, savedText);
    holdsNone(savedText, "the save's answer");
    holdsNone(disk(), "config.json after the save");
    // A whole Save that writes a list of its own into your defaults (no check reads sessions.defaults' shape).
    const now = JSON.parse(savedText);
    now.config.sessions.defaults.plugins.mcp[0].env.push({ name: "NPM_TOKEN", value: "ghp-saved-whole" });
    const whole = await shim.api(`/api/config?base=${now.version}`, { method: "PUT", body: now.config });
    const wholeText = await whole.text();
    assert.equal(whole.status, 200, wholeText);
    holdsNone(wholeText, "the whole Save's answer");
    holdsNone(disk(), "config.json after the whole Save");
  } finally {
    await shim.stop();
  }
  try {
    const loaded = loadConfig(shim.dataDir).config;
    assert.equal(loaded.server.logLevel, "debug", "the save went through");
    assert.deepEqual(listsOf(loaded), listsOf(listPlaces()).map((l, i) => (i === 5 ? [...l, { name: "NPM_TOKEN", value: "ghp-saved-whole" }] : l)), "each value kept through the saves");
    const num = loaded.upstreams.find((/** @type {any} */ u) => u.id === "num");
    assert.deepEqual([num.apiKey, num.headers["x-api-key"]], ["90817263544536", "71625344536271"]);
    assert.deepEqual(loaded.sessions.defaults["plugins.mcp"].map((/** @type {any} */ m) => m.env?.GITHUB_TOKEN ?? m.headers?.Authorization), ["41322435465768", "31221324354657"]);
  } finally {
    await removeDirs(shim.dataDir);
  }
});

// (fails before: yes — the bug hunt of 10-30, SEC-1: config.json brought back without its secret.key — Filament made a
// key, opened every sealed value as "", minted an inbound key and saved, and every stored secret was gone for good)
test("a secret.key missing or another's costs no secret: what it cannot open stays sealed on disk until one is entered in its place, and opens again with its own key", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec6-"));
  const cfg = defaultConfig();
  cfg.server.adminToken = "adm";
  cfg.upstreams = [
    { id: "a", type: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "sk-a", headers: { "x-api-key": "hk-a" } },
    { id: "q", type: "qoder", apiKey: "", qoder: { accessToken: "qt", refreshToken: "qr" } },
  ];
  const inbound = cfg.server.inboundKeys[0];
  saveConfig(dir, cfg);
  const keyFile = join(dir, "secret.key");
  const ownKey = readFileSync(keyFile, "utf8");
  // Brought back without its key: Filament starts, says what it cannot read, and makes a key and an inbound key of its own.
  rmSync(keyFile);
  const lost = loadConfig(dir);
  assert.deepEqual([lost.config.upstreams[0].apiKey, lost.config.upstreams[1].qoder.accessToken, lost.config.server.adminToken], ["", "", ""]);
  assert.equal(lost.secretProblems.length, 6, lost.secretProblems.join("\n"));
  assert.equal(lost.config.server.inboundKeys.length, 1);
  assert.notEqual(lost.config.server.inboundKeys[0], inbound);
  // A change saved meanwhile: one header entered anew, the rest left as they stood.
  lost.config.upstreams[0].headers["x-api-key"] = "hk-new";
  saveConfig(dir, lost.config);
  assert.equal(loadConfig(dir).config.upstreams[0].headers["x-api-key"], "hk-new");
  // Its own key back: every secret it held opens again; the one entered meanwhile under the other key is said.
  writeFileSync(keyFile, ownKey);
  const back = loadConfig(dir);
  assert.deepEqual([back.config.upstreams[0].apiKey, back.config.upstreams[1].qoder.accessToken, back.config.upstreams[1].qoder.refreshToken, back.config.server.adminToken], ["sk-a", "qt", "qr", "adm"]);
  assert.deepEqual(back.config.server.inboundKeys, [inbound]);
  assert.equal(back.config.upstreams[0].headers["x-api-key"], "");
  assert.deepEqual(back.secretProblems, ["upstreams.a.headers.x-api-key: could not decrypt (wrong secret.key?)", "inboundKeys[0]: could not decrypt (wrong secret.key?)"]);
  // One entered in its place replaces it; an upstream removed takes its sealed values with it.
  back.config.upstreams[0].apiKey = "sk-b";
  back.config.upstreams = back.config.upstreams.filter((/** @type {any} */ u) => u.id !== "q");
  saveConfig(dir, back.config);
  const again = loadConfig(dir);
  assert.equal(again.config.upstreams[0].apiKey, "sk-b");
  assert.deepEqual(again.config.upstreams.map((/** @type {any} */ u) => u.id), ["a"]);
  assert.ok(!readFileSync(join(dir, "config.json"), "utf8").includes('"q"'), "the removed upstream is gone from the file");
  rmSync(dir, { recursive: true, force: true });
});

// (fails before: yes — the bug hunt of 10-30: a placeholder came back by the place it was read at, so an upstream renamed
// on its card saved with no key and its headers' kept values gone, and a header renamed with its kept value lost it, or
// kept "__SECRET__" as its value)
test("a rename keeps its secrets or is refused in words: renamed on its card, an upstream takes them to its new id, two swapped each their own; a name changed by hand is refused, never saved without its value", () => {
  const stored = {
    server: {},
    upstreams: [
      { id: "a", type: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "sk-ant-aaaa-1111", headers: { Authorization: "Bearer h-a" }, rules: { headers: { set: { "x-api-key": "rk-a" } } } },
      { id: "b", type: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "sk-ant-bbbb-2222" },
    ],
    routes: [],
  };
  const page = () => redactConfig(stored);
  // Renamed on its card: the id it was read under goes with it, and its secrets go to the new id.
  const renamed = page();
  Object.assign(renamed.upstreams[0], { id: "c", renamedFrom: "a" });
  const c = mergeSecrets(renamed, stored).upstreams[0];
  assert.deepEqual([c.id, c.apiKey, c.headers, c.rules.headers.set, "renamedFrom" in c], ["c", "sk-ant-aaaa-1111", { Authorization: "Bearer h-a" }, { "x-api-key": "rk-a" }, false]);
  // Two swapped: each takes its own, never the other's.
  const swapped = page();
  Object.assign(swapped.upstreams[0], { id: "b", renamedFrom: "a" });
  Object.assign(swapped.upstreams[1], { id: "a", renamedFrom: "b" });
  assert.deepEqual(mergeSecrets(swapped, stored).upstreams.map((/** @type {any} */ u) => [u.id, u.apiKey]), [["b", "sk-ant-aaaa-1111"], ["a", "sk-ant-bbbb-2222"]]);
  // By hand (the raw JSON), with nothing to say what it was: refused, each place named, and how to say the id it had.
  const byHand = page();
  byHand.upstreams[0].id = "c";
  assert.throws(
    () => mergeSecrets(byHand, stored),
    (/** @type {any} */ e) => e.status === 400 && /^Not saved: nothing is kept for upstreams\.c\.apiKey, upstreams\.c\.headers\.Authorization, upstreams\.c\.rules\.headers\.set\.x-api-key, .*: type each value again, or put back the names they had; upstreams\.c has an id the configuration does not hold: an upstream renamed here takes its secrets with it when it names the id it had — add "renamedFrom": "<the id it had>" to it\.$/.test(e.message),
  );
  // Said so, it carries them.
  byHand.upstreams[0].renamedFrom = "a";
  assert.equal(mergeSecrets(byHand, stored).upstreams[0].apiKey, "sk-ant-aaaa-1111");
  // A header renamed with its kept value, to a credential's name or to any other: refused, never saved as "__SECRET__".
  for (const name of ["X-Api-Key", "X-Team"]) {
    const header = page();
    header.upstreams[0].headers = { [name]: "__SECRET__" };
    assert.throws(() => mergeSecrets(header, stored), (/** @type {any} */ e) => e.status === 400 && e.message.includes(`nothing is kept for upstreams.a.headers.${name},`) && e.message.endsWith("type the value again, or put back the name it had."), name);
  }
});

// (fails before: yes — the bug hunt of 10-30: an upstream renamed took its places' values to the new id, and a sealed one
// this secret.key cannot open, which the file keeps only under its own place, was gone at the next save)
test("a secret this secret.key cannot open never moves with a rename: the save is refused in words, and saying nothing of the rename keeps it", () => {
  const stored = { server: {}, upstreams: [{ id: "b", type: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "" }], routes: [] };
  const unreadable = ["upstreams.b.apiKey"];
  const page = redactConfig(stored, { unreadable });
  assert.equal(page.upstreams[0].apiKey, "__SECRET__");
  assert.deepEqual(mergeSecrets(page, stored, { unreadable }).upstreams[0].apiKey, "", "kept where it is: the file keeps its sealed value");
  Object.assign(page.upstreams[0], { id: "c", renamedFrom: "b" });
  assert.throws(
    () => mergeSecrets(page, stored, { unreadable }),
    (/** @type {any} */ e) => e.status === 400 && e.message === "Not saved: upstreams.b.apiKey cannot be read (it was sealed with another secret.key), so it cannot move to upstreams.c.apiKey: put back the secret.key it was sealed with and start Filament again, or type the value again.",
  );
});

// (fails before: yes — a coding agent's two MCP servers by one name shared one place, so the first came back with the
// second's secret)
test("a coding agent's two MCP servers by one name each keep their own secret", () => {
  const stored = { server: {}, routes: [], upstreams: [{ id: "cur", type: "acp", acp: { command: "agent", mcpServers: [
    { name: "gh", command: "npx", env: { GITHUB_TOKEN: "ghp-first" } },
    { name: "gh", command: "uvx", env: { GITHUB_TOKEN: "ghp-second" } },
  ] } }] };
  const page = redactConfig(stored);
  assert.deepEqual(page.upstreams[0].acp.mcpServers.map((/** @type {any} */ m) => m.env.GITHUB_TOKEN), ["__SECRET__", "__SECRET__"]);
  assert.deepEqual(mergeSecrets(page, stored).upstreams[0].acp.mcpServers.map((/** @type {any} */ m) => m.env.GITHUB_TOKEN), ["ghp-first", "ghp-second"]);
});

// (fails before: yes — your defaults' MCP servers by one name, which a whole Save stores as written, shared one place:
// each came back with the last one's secret)
test("your defaults' MCP servers by one name each keep their own secret — two in one list, or one in each spelling", () => {
  const stored = { server: {}, upstreams: [], routes: [], sessions: { defaults: {
    plugins: { mcp: [{ name: "gh", command: "npx", env: { GITHUB_TOKEN: "ghp-first" } }, { name: "gh", command: "uvx", env: { GITHUB_TOKEN: "ghp-second" } }] },
    "plugins.mcp": [{ name: "gh", url: "https://gh.example/mcp", headers: { Authorization: "Bearer ghp-dotted" } }],
  } } };
  const page = redactConfig(stored);
  assert.deepEqual(page.sessions.defaults.plugins.mcp.map((/** @type {any} */ m) => m.env.GITHUB_TOKEN), ["__SECRET__", "__SECRET__"]);
  const back = mergeSecrets(page, stored).sessions.defaults;
  assert.deepEqual(back.plugins.mcp.map((/** @type {any} */ m) => m.env.GITHUB_TOKEN), ["ghp-first", "ghp-second"]);
  assert.equal(back["plugins.mcp"][0].headers.Authorization, "Bearer ghp-dotted");
});

// (fails before: yes — the bug hunt of 10-30: a Remove of a secret this secret.key cannot open sent "" and the save kept
// the sealed value anyway, so the Remove silently did nothing)
test("a Remove forgets a secret this secret.key cannot open — the card's key, the admin token; a field merely left empty keeps it", async () => {
  const other = randomBytes(32);
  const sealedKey = seal("sk-ant-sealed-elsewhere-0000", other);
  const sealedToken = seal("adm-sealed-elsewhere", other);
  const shim = await startApp({
    configure: (cfg) => {
      cfg.server.adminToken = sealedToken;
      cfg.upstreams.push({ id: "b", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: sealedKey });
    },
  });
  const disk = () => JSON.parse(readFileSync(join(shim.dataDir, "config.json"), "utf8"));
  const state = async () => (await shim.api("/api/state")).json();
  const put = async (/** @type {any} */ st) => shim.api(`/api/config?base=${st.configVersion}&read=${st.configVersion}`, { method: "PUT", body: st.config });
  try {
    const st = await state();
    assert.deepEqual(st.unreadable, ["upstreams.b.apiKey", "server.adminToken"]);
    // The fields left as they came (empty boxes): both kept as sealed.
    assert.equal((await put(st)).status, 200);
    assert.deepEqual([disk().upstreams.find((/** @type {any} */ u) => u.id === "b").apiKey, disk().server.adminToken], [sealedKey, sealedToken]);
    // Remove on each: the page sends them empty, and the save forgets them.
    const now = await state();
    now.config.upstreams.find((/** @type {any} */ u) => u.id === "b").apiKey = "";
    now.config.server.adminToken = "";
    const saved = await put(now);
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.deepEqual((await saved.json()).unreadable, []);
    assert.deepEqual([disk().upstreams.find((/** @type {any} */ u) => u.id === "b").apiKey, disk().server.adminToken], [undefined, undefined], "gone from the file");
    assert.equal((await state()).config.upstreams.find((/** @type {any} */ u) => u.id === "b").apiKey, "", "no key, said as none");
  } finally {
    await shim.stop();
  }
});

// (fails before: yes — the bug hunt of 10-30: a route's secret header came back by the route's place, so a route added
// above took the next one's header and the last lost its own)
test("each route keeps its own secret header when a route is added above it, or the routes move", () => {
  const stored = {
    server: {},
    upstreams: [{ id: "gw", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1" }],
    routes: [
      { match: "a/*", upstream: "gw", rules: { headers: { set: { Authorization: "Bearer route-a" } } } },
      { match: "b/*", upstream: "gw", rules: { headers: { set: { Authorization: "Bearer route-b" } } } },
    ],
  };
  const page = redactConfig(stored);
  assert.deepEqual(page.routes.map((/** @type {any} */ r) => r.rules.headers.set.Authorization), ["__SECRET__", "__SECRET__"]);
  page.routes.unshift({ match: "gw/*", upstream: "gw", rules: {} });
  const headers = (/** @type {any} */ c) => c.routes.map((/** @type {any} */ r) => [r.match, r.rules.headers?.set?.Authorization]);
  assert.deepEqual(headers(mergeSecrets(page, stored)), [["gw/*", undefined], ["a/*", "Bearer route-a"], ["b/*", "Bearer route-b"]]);
  page.routes.reverse();
  assert.deepEqual(headers(mergeSecrets(page, stored)), [["b/*", "Bearer route-b"], ["a/*", "Bearer route-a"], ["gw/*", undefined]]);
});

// (fails before: yes — the bug hunt of 10-30, #4: a sealed value this secret.key cannot open came to the pages as no value
// at all, so its card offered "paste key" and Settings said nothing, though the file kept it — SEC-1)
test("a secret this secret.key cannot open: shown to the pages as kept and named, kept on disk as sealed through a save of other fields, open again with its own key; one typed in its place replaces it", async () => {
  const other = randomBytes(32);
  const sealedElsewhere = seal("sk-ant-sealed-elsewhere-0000", other);
  const shim = await startApp({
    keep: true,
    configure: (cfg, { dataDir }) => {
      const key = loadKey(dataDir);
      cfg.upstreams.push(
        { id: "a", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: seal("sk-ant-readable-1111", key) },
        { id: "b", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: sealedElsewhere },
      );
    },
  });
  const onDisk = () => JSON.parse(readFileSync(join(shim.dataDir, "config.json"), "utf8")).upstreams.find((/** @type {any} */ u) => u.id === "b").apiKey;
  const state = async () => (await shim.api("/api/state")).json();
  try {
    const st = await state();
    assert.deepEqual(st.unreadable, ["upstreams.b.apiKey"]);
    const up = (/** @type {string} */ id) => st.config.upstreams.find((/** @type {any} */ u) => u.id === id);
    assert.deepEqual([up("b").apiKey, up("b").apiKeyMasked], ["__SECRET__", undefined], "kept, with no part of it to show");
    assert.equal(up("a").apiKeyMasked, "sk-a…1111");
    // A save of another field, the page's copy sent back whole: the sealed value stays as it was stored.
    st.config.server.logLevel = "debug";
    const saved = await shim.api(`/api/config?base=${st.configVersion}&read=${st.configVersion}`, { method: "PUT", body: st.config });
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.deepEqual((await saved.json()).unreadable, ["upstreams.b.apiKey"]);
    assert.equal(onDisk(), sealedElsewhere, "on disk, untouched");
    // The add flow's answer is the same view.
    const added = await (await shim.api("/api/upstreams", { method: "POST", body: { type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", prefix: "c" } })).json();
    assert.deepEqual([added.unreadable, added.config.upstreams.find((/** @type {any} */ u) => u.id === "b").apiKey], [["upstreams.b.apiKey"], "__SECRET__"]);
    assert.equal(onDisk(), sealedElsewhere, "on disk, untouched");
    // One typed in its place replaces it, and nothing is unreadable any more.
    const now = await state();
    now.config.upstreams.find((/** @type {any} */ u) => u.id === "b").apiKey = "sk-ant-typed-2222";
    assert.equal((await shim.api(`/api/config?base=${now.configVersion}`, { method: "PUT", body: now.config })).status, 200);
    assert.notEqual(onDisk(), sealedElsewhere);
    assert.deepEqual((await state()).unreadable, []);
  } finally {
    await shim.stop();
  }
  try {
    // Its own key back, before the value was typed over: it opens again.
    const dir = mkdtempSync(join(tmpdir(), "filament-sec9-"));
    const cfg = defaultConfig();
    cfg.upstreams = [{ id: "b", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: sealedElsewhere }];
    saveConfig(dir, cfg);
    assert.equal(loadConfig(dir).config.upstreams[0].apiKey, "", "this secret.key cannot open it");
    writeFileSync(join(dir, "secret.key"), other.toString("base64") + "\n");
    assert.equal(loadConfig(dir).config.upstreams[0].apiKey, "sk-ant-sealed-elsewhere-0000");
    rmSync(dir, { recursive: true, force: true });
  } finally {
    await removeDirs(shim.dataDir);
  }
});

// (fails before: yes — the bug hunt of 10-30, SEC-7: config.json was written with the process's default mode, so on a
// Unix machine any account could read it, and with encryptSecrets off every key in it)
test("config.json is written its owner's alone (0o600)", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-sec8-"));
  /** @type {[unknown, any][]} */
  const writes = [];
  const real = fs.writeFileSync;
  fs.writeFileSync = (/** @type {any} */ file, /** @type {any} */ data, /** @type {any} */ o) => {
    writes.push([file, o]);
    real(file, data, o);
  };
  syncBuiltinESMExports();
  try {
    saveConfig(dir, defaultConfig());
  } finally {
    fs.writeFileSync = real;
    syncBuiltinESMExports();
  }
  assert.equal(writes.find(([file]) => String(file).endsWith("config.json.tmp"))?.[1]?.mode, 0o600);
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "config.json")).mode & 0o777, 0o600);
  rmSync(dir, { recursive: true, force: true });
});

// (fails before: yes — the bug hunt of 10-30, SEC-6: a template applied again over its upstream put its own `qoder` and
// `acp` in place whole, so a Qoder sign-in's tokens and a coding agent's environment keys were gone)
test("a template applied again keeps its upstream's credentials — its Qoder sign-in, its agent's environment — and sets its own fields", () => {
  const qoder = getTemplate("qoder-cloud");
  const signedIn = { authMethod: "device", accessToken: "dt-1", refreshToken: "rt-1", region: "china" };
  // Applied as every caller applies one: normalised, a configuration of its own.
  const once = normalizeConfig(applyTemplate(defaultConfig(), qoder));
  once.upstreams.find((/** @type {any} */ u) => u.id === "qoder-cloud").qoder = signedIn;
  assert.deepEqual(applyTemplate(once, qoder).upstreams.find((/** @type {any} */ u) => u.id === "qoder-cloud").qoder, signedIn);
  const agent = /** @type {any} */ (TEMPLATES.find((t) => /** @type {any} */ (t).patch?.upstreams?.[0]?.acp));
  const id = agent.patch.upstreams[0].id;
  const made = normalizeConfig(applyTemplate(defaultConfig(), agent));
  const up = made.upstreams.find((/** @type {any} */ u) => u.id === id);
  up.acp.env = { ...up.acp.env, CURSOR_API_KEY: "ck-1" };
  up.acp.permissions = "ask";
  const again = applyTemplate(made, agent).upstreams.find((/** @type {any} */ u) => u.id === id);
  assert.equal(again.acp.env.CURSOR_API_KEY, "ck-1");
  assert.equal(again.acp.permissions, "allow-all", "the template's own fields are its own");
});
