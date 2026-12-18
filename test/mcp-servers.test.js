// @ts-check
// HarnessV4_Settings_Plan HS-1, the server half: your MCP servers across the layers (HS-D7 — the lists add up by name,
// a switch turns an inherited server on or off), their credentials never back on a page, in a log or unsealed on disk
// (HS-D8), one place's list read and written one entry at a time through the admin rows (HC-25), Test in words a person
// can act on (HC-7 to HC-11), and the New Task board's dots (HC-26). The page half is in mcp-servers-ui.test.js.
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { SECRET_MARK, cryptLayer, isSwitch, maskAnswer, maskEntry, mergeServers, restoreList, serversOn } from "../src/services/mcp-servers.js";
import { applyPatch, mcpEntryProblem, resolveSettings, validateLayer } from "../src/services/session-settings.js";
import { isSealed, openConfig, sealConfig } from "../src/services/config/secrets.js";
import { createConfigStore, mergeSecrets, redactConfig } from "../src/services/config/store.js";
import { Archive } from "../src/services/memory/archive.js";
import { MemoryService } from "../src/services/memory/index.js";
import { sidecar } from "../src/adapters/sidecar/index.js";
import { createSessions } from "../src/app/sessions/service.js";
import { createMcpServers, testWords } from "../src/app/sessions/mcp-servers.js";
import { McpError, connectMcp, specKey } from "../src/adapters/tools/mcp-client.js";
import { mcpServerRoutes } from "../src/http/admin/mcp-servers.js";
import { sessionRoutes } from "../src/http/admin/sessions.js";
import { memoryRoutes } from "../src/http/admin/memory.js";
import { createRouter } from "../src/http/router.js";
import { SessionWriters } from "../src/services/session-writers.js";
import { NODE } from "./helpers/runtime.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
// Credentials no answer, log or file may ever hold in the clear.
const TOKEN = `ghp_${randomBytes(12).toString("hex")}`;
const BEARER = `Bearer lin_${randomBytes(12).toString("hex")}`;
const CHAT_KEY = `sk-${randomBytes(12).toString("hex")}`;

const LICENCE = `lic-${randomBytes(12).toString("hex")}`;
const BEARER_LSP = `lsp-${randomBytes(12).toString("hex")}`;

const github = { name: "github", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_TOKEN: TOKEN, LOG_LEVEL: "info" } };
const linear = { name: "linear", url: "https://mcp.linear.app/mcp", headers: { Authorization: BEARER, Accept: "application/json" } };
// Credentials no name of an env's or a header's gives away: a flag's value, an argument's own, a key's shape under any
// name, an address's password and query parameter.
const FLAG_KEY = randomBytes(12).toString("hex");
const NAMED_KEY = randomBytes(12).toString("hex");
const SHAPED_KEY = `sk-${randomBytes(12).toString("hex")}`;
const ODD_PAT = `ghp_${randomBytes(12).toString("hex")}`;
const PASSWORD = randomBytes(8).toString("hex");
const QUERY_KEY = randomBytes(12).toString("hex");
const ARG_SECRETS = [FLAG_KEY, NAMED_KEY, SHAPED_KEY, ODD_PAT, PASSWORD, QUERY_KEY];
const keyed = { name: "keyed", command: "npx", args: ["-y", "srv", "--api-key", FLAG_KEY, `--token=${NAMED_KEY}`, SHAPED_KEY], env: { MY_PAT: ODD_PAT, LOG_LEVEL: "info" } };
const keyedUrl = { name: "keyed-url", url: `https://bob:${PASSWORD}@mcp.example/mcp?api_key=${QUERY_KEY}&team=core` };
/** `keyed` and `keyedUrl` as every answer shows them. */
const keyedShown = { ...keyed, args: ["-y", "srv", "--api-key", SECRET_MARK, `--token=${SECRET_MARK}`, SECRET_MARK], env: { MY_PAT: SECRET_MARK, LOG_LEVEL: "info" } };
const keyedUrlShown = { name: "keyed-url", url: `https://bob:${SECRET_MARK}@mcp.example/mcp?api_key=${SECRET_MARK}&team=core` };

/** A language server whose options and settings hold credentials: under a credential's name, and within one. */
const zls = { name: "zls", command: "zls", extensionToLanguage: { ".zig": "zig" }, initializationOptions: { licenceKey: LICENCE, auth: { bearer: BEARER_LSP }, depth: 2, plain: "x" }, settings: { zls: { licenceKey: LICENCE, style: "on" } } };

describe("the merge (HS-D7)", () => {
  // (fails before: yes — the narrowest layer's list replaced the others whole, and a switch entry was refused)
  test("lists add up by name: a narrower spec replaces, a switch turns on or off, a switch with nothing beneath is an orphan", () => {
    const merged = mergeServers([
      { at: "global", list: [github, { name: "fs", command: "fs-server" }, { name: "old", command: "old", enabled: false }] },
      { at: "project", list: [{ name: "github", command: "gh-local" }, { name: "fs", enabled: false }] },
      { at: "session", list: [{ name: "fs", enabled: true }, { name: "old", enabled: true }, { name: "ghost", enabled: false }, linear] },
    ]);
    const by = Object.fromEntries(merged.map((s) => [s.name, s]));
    assert.deepEqual([by.github.from, by.github.replaces, by.github.spec?.command, by.github.on], ["project", "global", "gh-local", true]);
    assert.deepEqual([by.fs.from, by.fs.on, by.fs.switchedAt], ["global", true, "session"], "off for the project, on again for the chat");
    assert.deepEqual([by.old.on, by.old.switchedAt], [true, "session"], "a server kept off is switched on beneath it");
    assert.deepEqual([by.ghost.orphan, by.ghost.spec], [true, null]);
    assert.deepEqual([by.linear.from, by.linear.replaces], ["session", null]);
    assert.deepEqual(serversOn(merged).map((s) => s.name), ["github", "fs", "old", "linear"], "the orphan and nothing off runs");
    assert.equal("enabled" in serversOn(merged)[2], false, "the spec a chat starts carries no switch");
  });

  test("resolveSettings runs the merged list; the narrowest layer that names one is the source; none names one: the default", () => {
    const r = resolveSettings({ global: { plugins: { mcp: [github] } }, project: { "plugins.mcp": [{ name: "github", enabled: false }] }, session: { plugins: { mcp: [linear] } } });
    assert.deepEqual(r.flat["plugins.mcp"].map((/** @type {any} */ s) => s.name), ["linear"]);
    assert.equal(r.sources["plugins.mcp"], "session");
    // (fails before: yes — HC-21: a chat that set a list of its own lost yours; now its entries add to yours by name)
    const old = resolveSettings({ global: { plugins: { mcp: [github] } }, session: { plugins: { mcp: [{ name: "fs", command: "fs" }] } } });
    assert.deepEqual(old.flat["plugins.mcp"].map((/** @type {any} */ s) => s.name), ["github", "fs"]);
    assert.deepEqual(resolveSettings({}).flat["plugins.mcp"], []);
  });

  test("a layer's entries: a switch is { name, enabled } only; a spec may say enabled: false; a name once; a refused one is said in words", () => {
    assert.equal(isSwitch({ name: "a", enabled: false }), true);
    assert.equal(isSwitch({ name: "a", enabled: false, command: "x" }), false);
    assert.equal(mcpEntryProblem({ name: "a", enabled: true }), null);
    assert.equal(mcpEntryProblem({ name: "a", command: "x", enabled: false }), null);
    assert.match(String(mcpEntryProblem({ name: "a", command: "x", enabled: "no" })), /enabled must be true or false/);
    assert.match(String(mcpEntryProblem({ name: "Bad", enabled: true })), /needs a name/);
    assert.match(String(mcpEntryProblem({ name: "filament", enabled: true })), /Filament's own server's name/);
    const twice = validateLayer({ "plugins.mcp": [github, { name: "github", enabled: false }] }, { at: "session" });
    assert.deepEqual(twice.errors, ['"plugins.mcp" names the server github twice']);
  });
});

describe("credentials (HS-D8)", () => {
  test("masked by their names: a key or token in env, Authorization in headers; the rest as written", () => {
    const m = /** @type {any} */ (maskEntry(github));
    assert.deepEqual(m.env, { GITHUB_TOKEN: SECRET_MARK, LOG_LEVEL: "info" });
    assert.equal(github.env.GITHUB_TOKEN, TOKEN, "the entry itself is not touched");
    assert.deepEqual(/** @type {any} */ (maskEntry(linear)).headers, { Authorization: SECRET_MARK, Accept: "application/json" });
  });

  // (fails before: yes — no answer masked a server's credentials)
  test("maskAnswer finds the knob anywhere — flat, nested, a change row — and copies a Date or a Buffer as it is", () => {
    const at = new Date(1_758_000_000_000);
    const buf = Buffer.from("x");
    const out = maskAnswer({
      flat: { "plugins.mcp": [github] },
      layers: { session: { plugins: { mcp: [linear], web: { fetch: true } } } },
      changes: [{ path: "plugins.mcp", from: [github], to: [linear] }, { path: "model.name", to: "m" }],
      at,
      buf,
    });
    const text = JSON.stringify(out);
    assert.equal(text.includes(TOKEN) || text.includes(BEARER), false, text);
    assert.deepEqual(out.layers.session.plugins.web, { fetch: true });
    assert.equal(out.changes[1].to, "m");
    assert.equal(out.at, at, "a Date is written as it is, not walked into {}");
    assert.equal(out.buf, buf);
  });

  test("a placeholder sent back keeps the stored value, nearest layer first; one nothing stands behind is refused in words", () => {
    const back = restoreList([{ ...github, env: { GITHUB_TOKEN: SECRET_MARK } }], [[{ name: "github", env: { GITHUB_TOKEN: "near" } }], [github]]);
    assert.deepEqual([back.list[0].env.GITHUB_TOKEN, back.errors], ["near", []]);
    const none = restoreList([{ name: "new", command: "x", env: { API_KEY: SECRET_MARK } }], [[github]]);
    assert.deepEqual(none.errors, ['"plugins.mcp" server new: the value of the environment\'s API_KEY is hidden and none is kept to stand for it — type its value']);
    // The settings' one writer does the same against the layer it writes (a page's JSON row sends the mask back).
    const layer = { plugins: { mcp: [github] } };
    const r = applyPatch(layer, { patch: { plugins: { mcp: [{ ...github, args: ["-y", "other"], env: { GITHUB_TOKEN: SECRET_MARK } }] } } }, { at: "session" });
    assert.deepEqual([r.errors, r.layer.plugins.mcp[0].env.GITHUB_TOKEN, r.layer.plugins.mcp[0].args], [[], TOKEN, ["-y", "other"]]);
  });

  test("sealed in a stored layer and opened with the same key; another key opens to empty; no key leaves it as written", () => {
    const key = randomBytes(32);
    const sealed = cryptLayer({ plugins: { mcp: [github] }, "plugins.mcp": [linear], model: { name: "m" } }, key, "seal");
    assert.equal(isSealed(sealed.plugins.mcp[0].env.GITHUB_TOKEN), true);
    assert.equal(sealed.plugins.mcp[0].env.LOG_LEVEL, "info");
    assert.equal(isSealed(sealed["plugins.mcp"][0].headers.Authorization), true);
    assert.deepEqual(sealed.model, { name: "m" });
    assert.equal(cryptLayer(sealed, key, "open").plugins.mcp[0].env.GITHUB_TOKEN, TOKEN);
    assert.equal(cryptLayer(sealed, randomBytes(32), "open").plugins.mcp[0].env.GITHUB_TOKEN, "");
    const plain = { plugins: { mcp: [github] } };
    assert.equal(cryptLayer(plain, null, "seal"), plain);
  });

  // (fails before: yes — a server's credentials were found by an env's or a header's name alone: a flag's value, an
  // argument, an env value under a name that names none, an address's password and query key went out in every answer
  // and stood in plain in a stored layer)
  test("a credential no name gives away — in an argument, under an odd name, in an address — is masked where it stands, sealed at rest, and put back from what was shown", () => {
    assert.deepEqual([maskEntry(keyed), maskEntry(keyedUrl)], [keyedShown, keyedUrlShown], "each credential as the placeholder, the rest as written");
    // A reference to where a credential is kept, which is filled in as the server starts, is none: shown as written.
    const referred = { name: "referred", url: "https://${user_config.user}:${user_config.password}@mcp.example/mcp?api_key=${API_KEY}", args: ["--token", "${user_config.token}", "--api-key=${API_KEY}", "Authorization: Bearer ${GITHUB_TOKEN}"] };
    assert.equal(maskEntry(referred), referred);
    const text = JSON.stringify(maskAnswer({ flat: { "plugins.mcp": [keyed, keyedUrl] }, changes: [{ path: "plugins.mcp", from: [], to: [keyed, keyedUrl] }] }));
    for (const secret of ARG_SECRETS) assert.equal(text.includes(secret), false, `${secret} in no answer`);
    // Sealed at rest, each whole; the rest as written; opened as it was.
    const key = randomBytes(32);
    const sealed = cryptLayer({ plugins: { mcp: [keyed, keyedUrl] } }, key, "seal");
    for (const secret of ARG_SECRETS) assert.equal(JSON.stringify(sealed).includes(secret), false, `${secret} sealed`);
    assert.deepEqual(sealed.plugins.mcp[0].args.slice(0, 3), ["-y", "srv", "--api-key"]);
    assert.equal(sealed.plugins.mcp[0].env.LOG_LEVEL, "info");
    assert.deepEqual(cryptLayer(sealed, key, "open").plugins.mcp, [keyed, keyedUrl]);
    // Sent back as shown: the values kept; an argument the list moved keeps its own.
    assert.deepEqual(restoreList([keyedShown, keyedUrlShown], [[keyed, keyedUrl]]), { list: [keyed, keyedUrl], errors: [] });
    const moved = restoreList([{ ...keyedShown, args: ["--verbose", ...keyedShown.args.slice(4), ...keyedShown.args.slice(0, 4)] }], [[keyed]]);
    assert.deepEqual(moved, { list: [{ ...keyed, args: ["--verbose", ...keyed.args.slice(4), ...keyed.args.slice(0, 4)] }], errors: [] });
    // A placeholder in a text changed around it, or a flag's value under another flag, stands for nothing kept.
    const changed = restoreList([{ ...keyedShown, args: ["-y", "srv", "--org-token", SECRET_MARK, `--token=${SECRET_MARK}`, SECRET_MARK] }, { ...keyedUrlShown, url: keyedUrlShown.url.replace("mcp.example", "other.example") }], [[keyed, keyedUrl]]);
    assert.deepEqual(changed.errors, [
      '"plugins.mcp" server keyed: the value of its argument 4 is hidden and none is kept to stand for it — type its value',
      '"plugins.mcp" server keyed-url: the value of its address is hidden and none is kept to stand for it — type its value',
    ]);
  });

  // (fails before: yes — config.json kept your servers' credentials in plain text, and the dashboard's answer showed them)
  test("config.json: your defaults' servers sealed, nested or dotted; the dashboard's answer masked; its placeholder kept by where it sits", () => {
    const key = randomBytes(32);
    const cfg = { sessions: { defaults: { plugins: { mcp: [github] }, "plugins.mcp": [linear] } }, upstreams: [] };
    const sealed = sealConfig(cfg, key);
    assert.equal(isSealed(sealed.sessions.defaults.plugins.mcp[0].env.GITHUB_TOKEN), true);
    assert.equal(sealed.sessions.defaults.plugins.mcp[0].env.LOG_LEVEL, "info");
    assert.equal(isSealed(sealed.sessions.defaults["plugins.mcp"][0].headers.Authorization), true);
    assert.equal(openConfig(sealed, key).config.sessions.defaults.plugins.mcp[0].env.GITHUB_TOKEN, TOKEN);
    const shown = redactConfig(cfg);
    assert.equal(JSON.stringify(shown).includes(TOKEN) || JSON.stringify(shown).includes(BEARER), false);
    const back = mergeSecrets(shown, cfg);
    assert.equal(back.sessions.defaults.plugins.mcp[0].env.GITHUB_TOKEN, TOKEN);
    assert.equal(back.sessions.defaults["plugins.mcp"][0].headers.Authorization, BEARER);
  });

  // (fails before: yes — a chat's or a project's layer held them in plain text in archive.db)
  test("the archive seals a chat's and a project's servers with its secret key, bodies encrypted or not", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-mcps-archive-"));
    try {
      const secretKey = randomBytes(32);
      const file = join(dir, "archive.db");
      const a = new Archive({ file, key: null, secretKey });
      const project = a.ensureProject(dir);
      const chain = a.chainForKey("h:mcps", { project: project.id, cwd: dir, client: "harness" });
      a.setChainSettings(chain.id, { plugins: { mcp: [github] } });
      a.setProjectSettings(project.id, { "plugins.mcp": [linear] });
      assert.equal(a.chainSettings(chain.id).plugins.mcp[0].env.GITHUB_TOKEN, TOKEN);
      assert.equal(a.getChain(chain.id)?.settings.plugins.mcp[0].env.GITHUB_TOKEN, TOKEN);
      assert.equal(a.projectSettings(project.id)["plugins.mcp"][0].headers.Authorization, BEARER);
      // The same file read without the key: what is at rest.
      const raw = new Archive({ file, key: null, secretKey: null });
      assert.equal(isSealed(raw.chainSettings(chain.id).plugins.mcp[0].env.GITHUB_TOKEN), true);
      assert.equal(isSealed(raw.projectSettings(project.id)["plugins.mcp"][0].headers.Authorization), true);
      raw.close();
      a.close();
    } finally {
      removeTreeSync(dir);
    }
  });

  // (fails before: yes — g1's C4: the alignment opened the layer, where a value another key sealed opens as "", and wrote
  // that back: a secret.key missing or another's cost the credential for good, with no one's act)
  test("a chat's layer brought to its row as an older file opens keeps a credential another secret key sealed, as it was kept", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-mcps-align-"));
    /** @type {Archive[]} */
    const opened = [];
    const open = (/** @type {Buffer} */ secretKey) => {
      const a = new Archive({ file: join(dir, "archive.db"), key: null, secretKey });
      opened.push(a);
      return a;
    };
    try {
      const mine = randomBytes(32);
      const a = open(mine);
      const chain = a.chainForKey("h:align", { cwd: dir, client: "harness" });
      a.setChainSettings(chain.id, { display: { pinned: true }, plugins: { mcp: [github] } });
      // As 0.9.93 left a fork: its layer pinned, its row not.
      a.db.prepare("UPDATE chains SET meta_json = ? WHERE id = ?").run("{}", chain.id);
      a.schemaMetaSet("mirrorsAligned", 0);
      a.close();
      const other = open(randomBytes(32));
      assert.equal(other.schemaMetaGet("mirrorsAligned"), 1);
      assert.equal(other.chainSettings(chain.id).display?.pinned, undefined, "brought to its row: unpinned");
      other.close();
      assert.equal(open(mine).chainSettings(chain.id).plugins.mcp[0].env.GITHUB_TOKEN, TOKEN, "its own key opens it still");
    } finally {
      for (const a of opened) a.close();
      removeTreeSync(dir);
    }
  });

  // (fails before: yes — a language server's options and settings went out in plain in every settings answer)
  test("a language server's credentials, under a credential's name or within one: masked wherever the knob sits — flat, nested, a change row —, the rest as written", () => {
    const out = maskAnswer({
      flat: { "lsp.servers": [zls] },
      layers: { session: { lsp: { servers: [zls], timeoutMs: 5000 } } },
      changes: [{ path: "lsp.servers", from: [], to: [zls] }],
    });
    const text = JSON.stringify(out);
    assert.equal(text.includes(LICENCE) || text.includes(BEARER_LSP), false, text);
    const masked = { ...zls, initializationOptions: { licenceKey: SECRET_MARK, auth: { bearer: SECRET_MARK }, depth: 2, plain: "x" }, settings: { zls: { licenceKey: SECRET_MARK, style: "on" } } };
    assert.deepEqual([out.flat["lsp.servers"], out.layers.session.lsp.servers, out.changes[0].to], [[masked], [masked], [masked]]);
    assert.equal(out.layers.session.lsp.timeoutMs, 5000);
    assert.equal(zls.initializationOptions.auth.bearer, BEARER_LSP, "the entry itself is not touched");
  });

  // (fails before: yes — a placeholder sent back for a language server's credential was written over the key)
  test("a placeholder sent back for a language server's credential keeps the layer's value, nested or dotted; one nothing stands behind is refused in words", () => {
    const shown = maskAnswer({ "lsp.servers": [zls] })["lsp.servers"][0];
    const r = applyPatch({ lsp: { servers: [zls] } }, { patch: { lsp: { servers: [{ ...shown, args: ["--stdio"], enabled: false }] } } }, { at: "session" });
    assert.deepEqual([r.errors, r.layer.lsp.servers], [[], [{ ...zls, args: ["--stdio"], enabled: false }]]);
    const dotted = applyPatch({ "lsp.servers": [zls] }, { patch: { "lsp.servers": [shown] } }, { at: "project" });
    assert.deepEqual([dotted.errors, dotted.changes], [[], []], "sent back as it was read: nothing changed");
    const none = applyPatch({ lsp: { servers: [zls] } }, { patch: { lsp: { servers: [{ ...shown, name: "zig" }] } } }, { at: "session" });
    assert.deepEqual(none.errors, ["initializationOptions.licenceKey", "initializationOptions.auth.bearer", "settings.zls.licenceKey"].map((at) => `"lsp.servers" server zig: the value of ${at} is hidden and none is kept to stand for it — type its value`));
  });

  // (fails before: yes — a language server's credentials were kept in plain text in a stored layer and in config.json)
  test("a language server's credentials sealed in a stored layer, nested or dotted, and in config.json's defaults; opened with the same key; the dashboard's answer masked", () => {
    const key = randomBytes(32);
    const sealed = cryptLayer({ lsp: { servers: [zls] }, "lsp.servers": [zls], model: { name: "m" } }, key, "seal");
    for (const e of [sealed.lsp.servers[0], sealed["lsp.servers"][0]]) {
      assert.deepEqual([e.initializationOptions.licenceKey, e.initializationOptions.auth.bearer, e.settings.zls.licenceKey].map(isSealed), [true, true, true]);
      assert.deepEqual([e.initializationOptions.depth, e.initializationOptions.plain, e.settings.zls.style], [2, "x", "on"]);
    }
    assert.deepEqual(sealed.model, { name: "m" });
    assert.deepEqual(cryptLayer(sealed, key, "open")["lsp.servers"], [zls]);
    assert.equal(cryptLayer(sealed, randomBytes(32), "open").lsp.servers[0].settings.zls.licenceKey, "");
    const cfg = { sessions: { defaults: { lsp: { servers: [zls] }, "lsp.servers": [{ ...zls, name: "zig" }] } }, upstreams: [] };
    const c = sealConfig(cfg, key);
    const text = JSON.stringify(c);
    assert.equal(text.includes(LICENCE) || text.includes(BEARER_LSP), false, text);
    assert.deepEqual(openConfig(c, key).config, cfg);
    const shown = redactConfig(cfg);
    assert.equal(JSON.stringify(shown).includes(LICENCE) || JSON.stringify(shown).includes(BEARER_LSP), false);
    assert.deepEqual(mergeSecrets(shown, cfg).sessions.defaults, cfg.sessions.defaults, "its placeholders kept by where they sit");
  });

  // (fails before: yes — the archive and config.json kept them in plain text, and went on doing so at every write)
  test("a language server's credentials kept in plain before: read as they were, and sealed at the next write — the archive's layers, config.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-lsp-secrets-"));
    try {
      const file = join(dir, "archive.db");
      const before = new Archive({ file, key: null, secretKey: null });
      const project = before.ensureProject(dir);
      const chain = before.chainForKey("h:lsps", { project: project.id, cwd: dir, client: "harness" });
      before.setChainSettings(chain.id, { lsp: { servers: [zls] } });
      before.setProjectSettings(project.id, { "lsp.servers": [zls] });
      before.close();
      const a = new Archive({ file, key: null, secretKey: randomBytes(32) });
      assert.deepEqual([a.chainSettings(chain.id).lsp.servers, a.projectSettings(project.id)["lsp.servers"]], [[zls], [zls]], "read as they were kept");
      a.setChainSettings(chain.id, a.chainSettings(chain.id));
      a.setProjectSettings(project.id, { model: { name: "m" } });
      assert.deepEqual([a.chainSettings(chain.id).lsp.servers, a.projectSettings(project.id)["lsp.servers"]], [[zls], [zls]]);
      const raw = new Archive({ file, key: null, secretKey: null });
      assert.deepEqual([raw.chainSettings(chain.id).lsp.servers[0].settings.zls.licenceKey, raw.projectSettings(project.id)["lsp.servers"][0].initializationOptions.auth.bearer].map(isSealed), [true, true], "sealed at the next write");
      raw.close();
      a.close();
      // A config.json written in plain (by hand, or before this): read as it is, and sealed as it is loaded.
      const data = mkdtempSync(join(dir, "data-"));
      writeFileSync(join(data, "config.json"), JSON.stringify({ sessions: { defaults: { lsp: { servers: [zls] } } } }));
      const config = createConfigStore({ dataDir: data });
      assert.deepEqual(config.get().sessions.defaults.lsp.servers, [zls]);
      const onDisk = readFileSync(join(data, "config.json"), "utf8");
      assert.equal(onDisk.includes(LICENCE) || onDisk.includes(BEARER_LSP), false, onDisk);
    } finally {
      removeTreeSync(dir);
    }
  });
});

describe("Test in words (HC-7 to HC-11)", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-mcps-test-"));
  after(() => removeTreeSync(dir));

  // (fails before: #31 — Test included the private folder, output or startup arguments)
  test("a stdio failure names the program and cause without echoing the launch environment", () => {
    const spec = { name: "local", command: "/private/bin/helper", args: ["sample-argument"] };
    const output = "private-output";
    for (const [detail, expected] of /** @type {const} */ ([
      ["could not start (spawn /private/bin/helper EACCES)", /could not start/],
      ["exited (code 3): private-output", /code 3/],
      ["initialize did not answer within 15 s", /15 s/],
      ["sample-argument", /start/],
    ])) {
      const result = testWords(new McpError("MCP server local " + detail, { data: { output } }), spec);
      assert.match(result.words, /helper/);
      assert.match(result.words, expected);
      assert.doesNotMatch(JSON.stringify(result), /private|sample-argument/);
    }
  });

  test("each failure says what to do: not on PATH, no program at a path, a refusal, another status, no answer, no host", () => {
    const stdio = { name: "github", command: "npx" };
    const http = { name: "linear", url: "https://mcp.linear.app/mcp" };
    assert.deepEqual(testWords(new McpError("MCP server github could not start (spawn npx ENOENT)"), stdio), { words: "npx was not found on this computer's PATH" });
    assert.deepEqual(testWords(new McpError("MCP server x could not start (spawn C:\\tools\\srv.exe ENOENT)"), { name: "x", command: "C:\\tools\\srv.exe" }), { words: "srv.exe was not found at the configured path" });
    assert.deepEqual(testWords(new McpError("linear: initialize: HTTP 401 — Unauthorized"), http), { words: "The server refused: 401. Check the Authorization header." });
    assert.deepEqual(testWords(new McpError("linear: initialize: HTTP 500 — boom"), http), { words: "The server answered HTTP 500: boom." });
    assert.deepEqual(testWords(new McpError("github: initialize did not answer within 15 s"), stdio), { words: "npx did not answer within 15 s. The program was stopped." });
    assert.deepEqual(testWords(new McpError("linear: initialize did not answer within 15 s"), http), { words: "No answer in 15 s." });
    assert.deepEqual(testWords(new McpError("linear: initialize: mcp.linear.app could not be reached (ENOTFOUND)"), http), { words: "mcp.linear.app could not be reached (ENOTFOUND)." });
    // (fails before: yes — s6 g-client: an SSE server was said to be one Filament may not answer; it speaks SSE now)
    assert.deepEqual(testWords(new McpError("linear: initialize: HTTP 405 — no"), { ...http, type: "sse" }), { words: "The server answered HTTP 405: no." });
    assert.deepEqual(testWords(new McpError("MCP server github: something else"), stdio), { words: "npx failed during startup. Check the launcher and its settings." });
  });

  // (fails before: #31 — the page showed the program’s stderr, which may contain private values)
  test("a real program: Test names the exit but keeps stderr in the client, and a missing program says where it looked", async () => {
    const ended = { name: "fx", command: NODE, args: [FIXTURE, "--stderr", "--crash"] };
    const e1 = await connectMcp(ended, { cwd: dir, timeoutMs: 10_000 }).then(() => null, (e) => e);
    assert.ok(e1, "the program ended");
    assert.equal(e1.data.output, "fixture: hello from stderr");
    assert.deepEqual(testWords(e1, ended), { words: `${basename(NODE)} exited (code 3)` });
    const missing = { name: "fx", command: "filament-no-such-program-hs1" };
    const e2 = await connectMcp(missing, { cwd: dir, timeoutMs: 10_000 }).then(() => null, (e) => e);
    assert.deepEqual(testWords(e2, missing), { words: "filament-no-such-program-hs1 was not found on this computer's PATH" });
  });
});

describe("one place's list, through the admin rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-mcps-"));
  const folder = mkdtempSync(join(dir, "project-"));
  let clock = 1_758_000_000_000;
  const now = () => (clock += 1000);
  const config = createConfigStore({ dataDir: dir });
  config.set({ ...config.get(), memory: { ...config.get().memory, enabled: true } });
  const memory = new MemoryService(/** @type {any} */ ({
    sidecar,
    getConfig: config.get,
    dataDir: dir,
    log: () => {},
    selfBase: () => "http://127.0.0.1:20399",
    getModelNames: () => ["cheap"],
    now,
  }));
  /** @type {any[]} */
  const ops = [];
  // The op forwarder the server wires (wireMemoryOps): the archive's audit lines land in the same list.
  /** @type {any} */ (memory).onArchiveOp = (/** @type {string} */ title, /** @type {any} */ o) => ops.push({ kind: "archive", title, ...(o || {}) });
  memory.start();
  const archive = /** @type {Archive} */ (memory.archive);
  // The op log as the History reads it: newest first.
  const record = {
    record: (/** @type {string} */ kind, /** @type {string} */ title, /** @type {any} */ o) => ops.push({ kind, title, ...(o || {}) }),
    list: ({ kinds = /** @type {string[]} */ ([]) } = {}) => ops.filter((o) => kinds.includes(o.kind)).reverse(),
  };
  const mcpTests = new Map();
  const sessions = createSessions(/** @type {any} */ ({ memory, config, pipeline: { handle() {} }, ops: record, log: () => {}, forkSession: async () => ({}), mcpTests }));
  /** @type {any[]} */
  const connects = [];
  /** @type {import("../src/adapters/tools/mcp-client.js").connectMcp} */
  const connect = async (spec, o) => {
    connects.push({ spec, cwd: o?.cwd });
    if (spec.name === "broken") throw new McpError("MCP server broken could not start (spawn nope ENOENT)");
    return /** @type {any} */ ({ tools: [{ tool: "read_issue", readOnly: true }, { tool: "create_issue", readOnly: false }], close: async () => {} });
  };
  const mcpServers = createMcpServers({ sessions, memory, config, tests: mcpTests, connect, now, home: dir });
  const sessionWriters = new SessionWriters();
  const a = { memory, sessions, mcpServers, sessionWriters, config, ops: record, usage: { forChain: () => ({ records: [], capped: false }), publicRecord: (/** @type {any} */ r) => r, records: [] } };
  const route = createRouter([...mcpServerRoutes(a), ...sessionRoutes(a), ...memoryRoutes(a)]);
  /** Every answer this suite saw, for the sweep at its end. @type {string[]} */
  const answers = [];
  /** @param {string} method @param {string} path @param {any} [body] @param {Record<string, string>} [headers] */
  const call = async (method, path, body = undefined, headers = {}) => {
    const url = new URL(`http://x${path}`);
    const m = route(method, url.pathname);
    assert.ok(m, `${method} ${path} has a row`);
    let out = "";
    let status = 0;
    const res = /** @type {any} */ ({
      headersSent: false,
      writableEnded: false,
      setHeader() {},
      getHeader() {},
      writeHead(/** @type {number} */ s) { status = s; this.headersSent = true; return this; },
      write(/** @type {string} */ c) { out += c; },
      end(/** @type {string} */ c = "") { out += c; this.writableEnded = true; },
      on() {},
    });
    const req = { headers: { "x-api-key": "k", ...headers }, method, socket: { remoteAddress: "127.0.0.1" }, on() {} };
    await m.handler({ req, res, url, path: url.pathname, method, params: m.params, json: async () => body }, a);
    answers.push(out);
    return { status, body: out ? JSON.parse(out) : null };
  };
  const enc = encodeURIComponent;
  const chat = sessions.create({ cwd: folder, model: "cheap" });
  const projectScope = `project:${chat.projectId}`;
  const chatScope = `chat:${chat.id}`;

  after(async () => {
    await memory.shutdown();
    for (let i = 0; i < 10; i++) {
      try {
        removeTreeSync(dir);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  });

  // (fails before: yes — no row read or wrote one place's servers)
  test("HC-1, HC-17, HC-20: a server for all chats, one for a project, one for a chat — each place lists what reaches it, credentials masked", async () => {
    let r = await call("GET", "/mcp-servers?scope=all");
    assert.deepEqual([r.status, r.body.label, r.body.servers, r.body.held], [200, "all chats", [], false]);
    r = await call("PUT", `/mcp-servers/all/github`, github);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.servers.map((/** @type {any} */ s) => [s.name, s.kind, s.from, s.own, s.on]), [["github", "stdio", "global", true, true]]);
    assert.equal(r.body.servers[0].spec.env.GITHUB_TOKEN, SECRET_MARK);
    assert.equal(config.get().sessions.defaults.plugins.mcp[0].env.GITHUB_TOKEN, TOKEN, "kept whole in the config");
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/linear`, linear);
    assert.deepEqual(r.body.servers.map((/** @type {any} */ s) => [s.name, s.from, s.own]), [["github", "global", false], ["linear", "project", true]]);
    // (changed with the bug hunt of 12-10: a project is said by its name alone, as every other page says it)
    const project = archive.getProject(chat.projectId);
    assert.equal(r.body.label, project.name || project.cwd);
    assert.equal("name" in r.body, false, "one name for a place: its label");
    r = await call("PUT", `/mcp-servers/${enc(chatScope)}/notes`, { command: "node", args: ["notes.js"], env: { API_KEY: CHAT_KEY } });
    assert.deepEqual([r.body.label, r.body.servers.map((/** @type {any} */ s) => [s.name, s.from])], ["this chat", [["github", "global"], ["linear", "project"], ["notes", "session"]]]);
    const settings = sessions.settingsOf(chat.id);
    assert.deepEqual(settings.effective.plugins.mcp.map((/** @type {any} */ s) => s.name), ["github", "linear", "notes"], "the chat runs all three");
    assert.equal(settings.effective.plugins.mcp[0].env.GITHUB_TOKEN, TOKEN, "with the real credentials");
  });

  // (fails before: yes — the JetBrains plugin's IDE tools: a connector could hide none of its server's tools)
  test("a project's connector keeps the tools it turns off and whether it is steady: an edit that names neither keeps them, null and false take them back, a bad one is refused", async () => {
    const ide = { url: "http://127.0.0.1:64342/stream", type: "http", toolsOff: ["read_file", "search_text"], steady: true };
    let r = await call("PUT", `/mcp-servers/${enc(projectScope)}/rider`, ide);
    assert.deepEqual(r.body.servers.find((/** @type {any} */ s) => s.name === "rider").spec.toolsOff, ["read_file", "search_text"]);
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/rider`, { url: "http://127.0.0.1:64343/stream" });
    assert.deepEqual(archive.projectSettings(chat.projectId).plugins.mcp.find((/** @type {any} */ e) => e.name === "rider"), { name: "rider", url: "http://127.0.0.1:64343/stream", toolsOff: ["read_file", "search_text"], steady: true }, "an editor that shows neither changes neither");
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/rider`, { url: "http://127.0.0.1:64343/stream", toolsOff: null, steady: false });
    assert.deepEqual(archive.projectSettings(chat.projectId).plugins.mcp.find((/** @type {any} */ e) => e.name === "rider"), { name: "rider", url: "http://127.0.0.1:64343/stream" }, "null and false take them back");
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/rider`, { url: "http://127.0.0.1:64343/stream", toolsOff: "read_file" });
    assert.deepEqual([r.status, /toolsOff must be/.test(r.body.error)], [400, true]);
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/rider`, { url: "http://127.0.0.1:64343/stream", steady: "yes" });
    assert.deepEqual([r.status, /steady must be/.test(r.body.error)], [400, true]);
    r = await call("DELETE", `/mcp-servers/${enc(projectScope)}/rider`);
    assert.equal(r.status, 200);
  });

  test("HC-19: a chat switches an inherited server off, then on again — the switch is dropped where it says what beneath says", async () => {
    let r = await call("PUT", `/mcp-servers/${enc(chatScope)}/github`, { enabled: false });
    const row = r.body.servers.find((/** @type {any} */ s) => s.name === "github");
    assert.deepEqual([row.on, row.switchedAt, row.switchedHere, row.own], [false, "session", true, false]);
    assert.deepEqual(archive.chainSettings(chat.id).plugins.mcp.find((/** @type {any} */ e) => e.name === "github"), { name: "github", enabled: false });
    assert.deepEqual(sessions.settingsOf(chat.id).effective.plugins.mcp.map((/** @type {any} */ s) => s.name), ["linear", "notes"]);
    r = await call("PUT", `/mcp-servers/${enc(chatScope)}/github`, { enabled: true });
    assert.equal(archive.chainSettings(chat.id).plugins.mcp.some((/** @type {any} */ e) => e.name === "github"), false, "back to what beneath says: no switch kept");
    r = await call("PUT", `/mcp-servers/${enc(chatScope)}/nobody`, { enabled: false });
    assert.deepEqual([r.status, r.body.error], [404, "no server named nobody reaches this chat"]);
  });

  test("HC-16, HC-14: switching your own server off keeps it, off; an edit that sends the placeholder keeps the token; a project's switch puts it back on there", async () => {
    let r = await call("PUT", `/mcp-servers/all/github`, { enabled: false });
    assert.deepEqual(config.get().sessions.defaults.plugins.mcp[0].enabled, false);
    r = await call("PUT", `/mcp-servers/all/github`, { command: "npx", args: ["-y", "gh-v2"], env: { GITHUB_TOKEN: SECRET_MARK, LOG_LEVEL: "debug" } });
    const kept = config.get().sessions.defaults.plugins.mcp[0];
    assert.deepEqual([kept.args, kept.env.GITHUB_TOKEN, kept.env.LOG_LEVEL, kept.enabled], [["-y", "gh-v2"], TOKEN, "debug", false], "the edit keeps the switch");
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/github`, { enabled: true });
    assert.equal(r.body.servers.find((/** @type {any} */ s) => s.name === "github").on, true);
    r = await call("GET", `/mcp-servers?scope=all`);
    assert.equal(r.body.servers[0].on, false, "still off for all chats");
    r = await call("PUT", `/mcp-servers/all/github`, { enabled: true });
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/github`, { enabled: true });
    assert.deepEqual(archive.projectSettings(chat.projectId).plugins.mcp.map((/** @type {any} */ e) => e.name), ["linear"], "the project's switch now says what beneath says: dropped");
  });

  test("a placeholder with nothing behind it, a bad name, a rename onto a taken one: refused in words, nothing written", async () => {
    let r = await call("PUT", `/mcp-servers/all/fresh`, { command: "x", env: { API_KEY: SECRET_MARK } });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /API_KEY is hidden and none is kept to stand for it/);
    r = await call("PUT", `/mcp-servers/all/Bad`, { command: "x" });
    assert.deepEqual([r.status, r.body.error], [400, "server Bad needs a name: a-z, 0-9, -, up to 32 characters"]);
    await call("PUT", `/mcp-servers/all/fs`, { command: "fs-server" });
    r = await call("PUT", `/mcp-servers/all/fs`, { name: "github", command: "fs-server" });
    assert.deepEqual([r.status, r.body.error], [409, "all chats already has a server named github"]);
    assert.deepEqual(config.get().sessions.defaults.plugins.mcp.map((/** @type {any} */ e) => e.name), ["github", "fs"]);
  });

  // (fails before: yes — s6 g-client: a server had no clocks of its own; a call stopped after Filament's minute)
  test("a server's time limits: kept as said, kept by an edit that names none, taken away by null; one past its range refused in words", async () => {
    const fs = () => config.get().sessions.defaults.plugins.mcp.find((/** @type {any} */ e) => e.name === "fs");
    let r = await call("PUT", `/mcp-servers/all/fs`, { command: "fs-server", startupTimeoutSec: 45, toolTimeoutSec: 600 });
    assert.deepEqual([r.status, fs()], [200, { name: "fs", command: "fs-server", startupTimeoutSec: 45, toolTimeoutSec: 600 }]);
    assert.deepEqual(r.body.servers.find((/** @type {any} */ s) => s.name === "fs").spec, fs(), "the row carries them for the sheet");
    r = await call("PUT", `/mcp-servers/all/fs`, { command: "fs-server", args: ["--v2"] });
    assert.deepEqual(fs(), { name: "fs", command: "fs-server", args: ["--v2"], startupTimeoutSec: 45, toolTimeoutSec: 600 }, "an editor that shows no clock changes none");
    r = await call("PUT", `/mcp-servers/all/fs`, { command: "fs-server", toolTimeoutSec: null, startupTimeoutSec: null });
    assert.deepEqual(fs(), { name: "fs", command: "fs-server" });
    r = await call("PUT", `/mcp-servers/all/fs`, { command: "fs-server", toolTimeoutSec: 0 });
    assert.deepEqual([r.status, r.body.error], [400, "server fs toolTimeoutSec must be a number of seconds above 0, 86,400 at most"]);
    r = await call("PUT", `/mcp-servers/all/fs`, { command: "fs-server", startupTimeoutSec: "30" });
    assert.deepEqual([r.status, r.body.error], [400, "server fs startupTimeoutSec must be a number of seconds above 0, 600 at most"]);
    assert.deepEqual(fs(), { name: "fs", command: "fs-server" }, "nothing written");
  });

  test("an edit for a place of a server it inherits becomes the place's own, its credentials kept from beneath; a rename keeps them too", async () => {
    let r = await call("PUT", `/mcp-servers/${enc(projectScope)}/github`, { command: "gh-local", env: { GITHUB_TOKEN: SECRET_MARK } });
    const row = r.body.servers.find((/** @type {any} */ s) => s.name === "github");
    assert.deepEqual([row.from, row.replaces, row.own], ["project", "global", true]);
    assert.equal(archive.projectSettings(chat.projectId).plugins.mcp.find((/** @type {any} */ e) => e.name === "github").env.GITHUB_TOKEN, TOKEN);
    r = await call("PUT", `/mcp-servers/${enc(projectScope)}/github`, { name: "gh", command: "gh-local", env: { GITHUB_TOKEN: SECRET_MARK } });
    const own = archive.projectSettings(chat.projectId).plugins.mcp;
    assert.deepEqual(own.map((/** @type {any} */ e) => e.name), ["linear", "gh"]);
    assert.equal(own[1].env.GITHUB_TOKEN, TOKEN);
    await call("DELETE", `/mcp-servers/${enc(projectScope)}/gh`);
  });

  test("HC-15: remove — a place that does not hold the server is told where it comes from; yours gone leaves a chat's switch as an orphan to clear", async () => {
    await call("PUT", `/mcp-servers/${enc(chatScope)}/fs`, { enabled: false });
    let r = await call("DELETE", `/mcp-servers/${enc(chatScope)}/linear`);
    assert.deepEqual([r.status, r.body.error], [404, "this chat holds no server named linear: switch it off here, or remove it where it comes from"]);
    r = await call("DELETE", `/mcp-servers/all/fs`);
    assert.deepEqual(r.body.servers.map((/** @type {any} */ s) => s.name), ["github"]);
    r = await call("GET", `/mcp-servers?scope=${enc(chatScope)}`);
    const orphan = r.body.servers.find((/** @type {any} */ s) => s.name === "fs");
    assert.deepEqual([orphan.orphan, orphan.spec], [true, undefined]);
    r = await call("DELETE", `/mcp-servers/${enc(chatScope)}/fs`);
    assert.equal(r.body.servers.some((/** @type {any} */ s) => s.name === "fs"), false, "Clear takes the switch away");
  });

  test("a read-only tab is refused a chat's write in words; another place's write is not a chat's", async () => {
    const close = sessionWriters.connect("tab-a");
    sessionWriters.open("tab-a", chat.id);
    try {
      // (fails before: yes — the bug hunt of 12-10: the refusal was answered and the write made all the same, as
      // sendJson said nothing of having answered and the row went on)
      const was = structuredClone(archive.chainSettings(chat.id));
      let r = await call("PUT", `/mcp-servers/${enc(chatScope)}/github`, { enabled: false }, { "x-filament-tab": "tab-b" });
      assert.deepEqual([r.status, r.body.readOnly], [409, true]);
      r = await call("POST", "/mcp-servers/sign-in", { scope: ` ${chatScope} `, name: "github", recovery: "outage" }, { "x-filament-tab": "tab-b" });
      assert.deepEqual([r.status, r.body.readOnly], [409, true]);
      r = await call("DELETE", `/mcp-servers/${enc(chatScope)}`, undefined, { "x-filament-tab": "tab-b" });
      assert.equal(r.status, 409);
      assert.deepEqual(archive.chainSettings(chat.id), was, "nothing written");
      r = await call("PUT", `/mcp-servers/all/github`, { enabled: true }, { "x-filament-tab": "tab-b" });
      assert.equal(r.status, 200);
      r = await call("PUT", `/mcp-servers/${enc(chatScope)}/github`, { enabled: false }, { "x-filament-tab": "tab-a" });
      assert.equal(r.status, 200, "the writing tab writes");
    } finally {
      close();
    }
  });

  test("Back to what it inherits: the place's own list goes, so it reads the layers beneath; a place that names nothing is refused", async () => {
    let r = await call("GET", `/mcp-servers?scope=${enc(chatScope)}`);
    assert.equal(r.body.held, true);
    r = await call("DELETE", `/mcp-servers/${enc(chatScope)}`);
    assert.deepEqual([r.body.held, r.body.servers.map((/** @type {any} */ s) => [s.name, s.on])], [false, [["github", true], ["linear", true]]]);
    assert.equal("plugins" in archive.chainSettings(chat.id), false);
    for (const [scope, status] of /** @type {const} */ ([["bogus", 400], ["project:nope", 404], ["chat:nope", 404]]))
      assert.equal((await call("GET", `/mcp-servers?scope=${scope}`)).status, status, scope);
  });

  test("HC-11, HC-26: Test connects in the place's folder with the kept credentials, says what it found, and the list and the New Task board dot it", async () => {
    connects.length = 0;
    // The page sends the row as it was listed, its credentials as the placeholder.
    let r = await call("GET", `/mcp-servers?scope=${enc(projectScope)}`);
    const listed = r.body.servers.find((/** @type {any} */ s) => s.name === "github");
    r = await call("POST", "/mcp-servers/test", { scope: projectScope, server: { name: listed.name, ...listed.spec } });
    assert.deepEqual([r.status, r.body.ok, r.body.words, r.body.tools], [200, true, "2 tools: 1 only read", [{ name: "read_issue", readOnly: true }, { name: "create_issue", readOnly: false }]]);
    assert.deepEqual([connects[0].cwd, connects[0].spec.env.GITHUB_TOKEN], [folder, TOKEN]);
    r = await call("GET", `/mcp-servers?scope=${enc(projectScope)}`);
    assert.deepEqual([r.body.servers[0].test.ok, r.body.servers[0].test.words], [true, "2 tools: 1 only read"]);
    r = await call("POST", "/mcp-servers/test", { scope: "all", server: { name: "broken", command: "nope" } });
    assert.deepEqual([r.body.ok, r.body.words], [false, "nope was not found on this computer's PATH"]);
    assert.equal(connects.at(-1).cwd, dir, "all chats: a test starts in your home folder");
    r = await call("POST", "/mcp-servers/test", { scope: "all", server: { name: "x" } });
    assert.equal(r.status, 400);
    // The board weighs a new chat in the folder: each server it would start, with its last test.
    const board = await sessions.draftStart({ cwd: folder, model: "cheap" });
    assert.deepEqual(board.tools.mcp, ["github", "linear"]);
    assert.deepEqual(board.tools.mcpTests, { github: { ok: true, words: "2 tools: 1 only read" }, linear: null });
    assert.equal(mcpTests.get(specKey(/** @type {any} */ (sessions.settingsOf(chat.id).effective.plugins.mcp[0]))).ok, true, "one map: the list's and the board's");
  });

  // (fails before: yes — a Space of the person's own was "project Work" in its Connections, and "this project" where a draft could not send)
  test("a Space of your own is said by its name, and as a Space where a draft's server is missing", () => {
    const own = createMcpServers({ sessions, memory, config, connect, now, home: dir, ownName: (id) => (id === chat.projectId ? "Work" : null) });
    // (changed with the bug hunt of 12-10: a project is said by its name alone, "Northwind", never "project Northwind")
    const project = archive.getProject(chat.projectId);
    assert.deepEqual([own.placeOf(projectScope).label, mcpServers.placeOf(projectScope).label], ["Work", project.name || project.cwd]);
    const missing = own.serverFor(chat.projectId, "nope");
    assert.equal(!missing.ok && missing.error, "nope is no MCP server of this Space's chats (its Connectors, or Library › Plugins & Connectors for all chats)");
  });

  // (fails before: yes — the sessions and memory areas answered a chat's settings and its row with the credentials; a
  // language server's were answered, logged and kept at rest in plain, and a page's placeholder was written over its key)
  test("the sweep: no answer of the sessions, memory or MCP areas, no ops line, no file under the data folder holds a credential", async () => {
    await call("PUT", `/mcp-servers/${enc(chatScope)}/notes`, { command: "node", env: { API_KEY: CHAT_KEY } });
    await call("PATCH", `/sessions/${chat.id}/settings`, { patch: { plugins: { mcp: [{ name: "notes", command: "node", args: ["v2"], env: { API_KEY: SECRET_MARK } }] } } });
    assert.equal(archive.chainSettings(chat.id).plugins.mcp[0].env.API_KEY, CHAT_KEY, "the JSON row's placeholder kept the key");
    // A language server with a licence key for all chats, for the project and for the chat (a project's dotted).
    for (const [method, path, patch] of /** @type {const} */ ([["PATCH", "/defaults/settings", { lsp: { servers: [zls] } }], ["POST", `/projects/${chat.projectId}/settings`, { "lsp.servers": [{ ...zls, name: "zls-project" }] }], ["PATCH", `/sessions/${chat.id}/settings`, { lsp: { servers: [{ ...zls, name: "zls-chat" }] } }]]))
      assert.equal((await call(method, path, { patch })).status, 200, path);
    // Each written back as a page reads it, its credentials the placeholder: the keys are kept.
    const shownChat = (await call("GET", `/sessions/${chat.id}/settings`)).body.layers.session.lsp.servers[0];
    assert.equal(shownChat.initializationOptions.licenceKey, SECRET_MARK);
    await call("PATCH", `/sessions/${chat.id}/settings`, { patch: { lsp: { servers: [{ ...shownChat, args: ["--stdio"] }] } } });
    assert.deepEqual(archive.chainSettings(chat.id).lsp.servers, [{ ...zls, name: "zls-chat", args: ["--stdio"] }]);
    const shownAll = (await call("GET", "/defaults/settings")).body.layer.lsp.servers[0];
    await call("PATCH", "/defaults/settings", { patch: { lsp: { servers: [{ ...shownAll, enabled: false }] } } });
    assert.deepEqual(config.get().sessions.defaults.lsp.servers, [{ ...zls, enabled: false }]);
    assert.equal(sessions.settingsOf(chat.id).effective.lsp.servers.find((/** @type {any} */ s) => s.name === "zls-project").settings.zls.licenceKey, LICENCE, "the chat runs them with the real keys");
    for (const path of [`/sessions/${chat.id}/settings`, `/sessions/${chat.id}/settings/history`, `/defaults/settings`, `/projects/${chat.projectId}/settings`, `/memory/sessions/${chat.id}`, `/memory/sessions`, `/mcp-servers?scope=${enc(chatScope)}`])
      assert.equal((await call("GET", path)).status, 200, path);
    const secrets = [TOKEN, BEARER, CHAT_KEY, LICENCE, BEARER_LSP];
    const leaks = (/** @type {string} */ text) => secrets.filter((s) => text.includes(s));
    assert.deepEqual(answers.flatMap(leaks), [], "no answer");
    assert.deepEqual(leaks(JSON.stringify(ops)), [], "no ops line");
    /** @param {string} d @returns {string[]} */
    const files = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : [join(d, n)]));
    const found = files(dir).filter((f) => leaks(readFileSync(f).toString("latin1")).length);
    assert.deepEqual(found, [], "no file at rest");
    assert.ok(files(dir).some((f) => f.endsWith("config.json")) && files(dir).some((f) => /archive\.db/.test(f)), "the sweep read the config and the archive");
  });
});
