// @ts-check
// `/set`, `/unset` and `/settings` keep a server's credentials as every other settings answer does (HS-D8): an MCP
// server's env and headers, and what a language server's options and settings hold under a credential's name, are the
// placeholder in the reply, on its card and in the chat's transcript — the command typed included, as the transcript
// keeps it; a `/set` that sends the placeholder back keeps the value it stands for, in the chat's own layer or beneath
// it, which the chat's servers still start with. Through the real pipeline, in a harness chat.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { SECRET_MARK } from "../src/services/mcp-servers.js";
import { UNREAD_VALUE } from "../src/services/session-settings.js";
import { startApp, fakeUpstream } from "./helpers/app.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

// Credentials no reply, card, turn, search or model request may ever hold in the clear.
const TOKEN = `ghp_${randomBytes(12).toString("hex")}`;
const TYPED = `ghp_${randomBytes(12).toString("hex")}`;
const BEARER = `Bearer lin_${randomBytes(12).toString("hex")}`;
const LICENCE = `lic-${randomBytes(12).toString("hex")}`;
const TYPED_LICENCE = `lic-${randomBytes(12).toString("hex")}`;
const ARG_KEY = randomBytes(12).toString("hex");
const URL_KEY = randomBytes(12).toString("hex");
const SECRETS = [TOKEN, TYPED, BEARER, LICENCE, TYPED_LICENCE, ARG_KEY, URL_KEY];
/** Which of the credentials `x` holds, written as JSON. @param {unknown} x */
const leaks = (x) => SECRETS.filter((s) => JSON.stringify(x ?? null).includes(s));

/** The chat's own MCP server, a key in its env: a program no computer has, so nothing here ever starts it. */
const github = { name: "github", command: "filament-test-no-such-server", env: { GITHUB_TOKEN: TOKEN, LOG_LEVEL: "info" } };
/** An MCP server for all chats (your defaults), a key in its headers. */
const linear = { name: "linear", url: "https://127.0.0.1:9/mcp", headers: { Authorization: BEARER, Accept: "application/json" } };
/** The chat's own language server, a licence key in its options and, deeper, in its settings. */
const zls = { name: "zls", command: "filament-test-no-such-lsp", extensionToLanguage: { ".zig": "zig" }, initializationOptions: { licenceKey: LICENCE, plain: "x" }, settings: { zls: { licenceKey: LICENCE, style: "on" } } };

describe("/set, /unset and /settings keep a server's credentials (HS-D8)", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let id = "";
  const root = mkdtempSync(join(tmpdir(), "filament-set-secrets-"));
  before(async () => {
    up = await fakeUpstream();
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.sessions = { ...cfg.sessions, defaults: { plugins: { mcp: [linear] } } };
      },
    });
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "brain-model" } });
    assert.equal(made.status, 200, await made.clone().text());
    id = String((await made.json()).id);
  });
  after(async () => {
    await shim.stop();
    await up.close();
    removeTreeSync(root);
  });

  /** A command typed in the chat: its reply's words and the record it was answered on. @param {string} content */
  const said = async (content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(r.status, 200, `${content}: ${await r.clone().text()}`);
    const text = ((await r.json()).content || []).map((/** @type {any} */ b) => b.text || "").join("");
    return { text, rec: await shim.record(String(r.headers.get("x-filament-request-id"))) };
  };
  /** The chat's servers as it starts them. */
  const effective = () => shim.app.sessions.settingsOf(id).effective;
  /** The archive the chat's layers and turns are kept in. */
  const archive = () => /** @type {any} */ (shim.app.memory.archive);
  /** The chat's own layer as each test starts: its MCP server and its language server, with their keys. */
  const fresh = () => assert.deepEqual(shim.app.memory.patchSessionSettings(id, { patch: { plugins: { mcp: [github] }, lsp: { servers: [zls] } } }).errors, []);
  /** The person's message of each turn the transcript keeps past the first `from`, as the archive holds it. @param {number} from */
  const typedSince = (from) => archive().turnBodies(id, { after: from }).map((/** @type {any} */ t) => t.user?.content);
  /** What a search of the chat's words finds of each credential: recall quotes what it finds to a model. */
  const found = () => SECRETS.flatMap((s) => archive().searchInputs(s));

  // (fails before: yes — `/settings`'s reply held the chat's MCP key, the defaults' bearer and the language server's
  // licence key in plain; its card's rows carried the same values)
  test("/settings — the list, a section, all, one setting explained — holds no credential: not its reply, not its card, not the turn the transcript keeps", async () => {
    fresh();
    const before = archive().getTurns(id).length;
    for (const words of ["/settings", "/settings plugins", "/settings all", "/settings plugins.mcp", "/settings lsp.servers"]) {
      const { text, rec } = await said(words);
      assert.deepEqual(leaks(text), [], `${words}: its reply\n${text}`);
      assert.deepEqual(leaks(rec.card), [], `${words}: its card`);
      assert.deepEqual(leaks(rec), [], `${words}: its record`);
      assert.ok(text.includes(SECRET_MARK), `${words}: each credential the placeholder\n${text}`);
    }
    // The rest of each server as it is: what it runs, its plain env, its options' other values.
    const one = (await said("/settings plugins.mcp")).text;
    assert.match(one, /- in force: .*"GITHUB_TOKEN":"__SECRET__","LOG_LEVEL":"info"/);
    assert.match(one, /- layers: session \[.*"GITHUB_TOKEN":"__SECRET__".*\] · project — · global \[.*"Authorization":"__SECRET__","Accept":"application\/json".*\]/);
    const { rec } = await said("/settings lsp.");
    const row = rec.card.rows.find((/** @type {any} */ r) => r.path === "lsp.servers");
    assert.deepEqual(row.value, [{ ...zls, enabled: true, initializationOptions: { licenceKey: SECRET_MARK, plain: "x" }, settings: { zls: { licenceKey: SECRET_MARK, style: "on" } } }], "the merged list's, as in force");
    assert.equal(row.valueText, JSON.stringify(row.value), "the card's words are its value's");
    const turns = archive().getTurns(id).slice(before);
    assert.equal(turns.length, 7, "each command a turn of the transcript");
    assert.deepEqual(leaks(turns), [], "the transcript");
    assert.equal(effective().plugins.mcp.find((/** @type {any} */ s) => s.name === "github").env.GITHUB_TOKEN, TOKEN, "the chat runs its servers with the real keys");
  });

  // (fails before: yes — /set's reply said the value it wrote and the one it replaced in plain: the key typed in the
  // command, the chat's MCP key and the defaults' bearer)
  test("/set and /unset say the values written, replaced and followed with each credential the placeholder", async () => {
    fresh();
    const typed = { ...github, env: { GITHUB_TOKEN: TYPED, LOG_LEVEL: "info" } };
    const set = await said(`/set plugins.mcp ${JSON.stringify([typed])}`);
    assert.match(set.text, /^`plugins\.mcp` is \[.*"GITHUB_TOKEN":"__SECRET__".*\] for this session \(it was \[.*"Authorization":"__SECRET__".*\], from this session\)/);
    assert.deepEqual([leaks(set.text), leaks(set.rec.card)], [[], []]);
    assert.equal(archive().chainSettings(id).plugins.mcp[0].env.GITHUB_TOKEN, TYPED, "the key typed is the one kept");
    const again = await said(`/set plugins.mcp ${JSON.stringify([typed])}`);
    assert.match(again.text, /^`plugins\.mcp` is already \[.*"GITHUB_TOKEN":"__SECRET__".*\] \(this session\); nothing was written\.$/);
    assert.deepEqual(leaks(again.text), []);
    const lsp = await said(`/set lsp.servers ${JSON.stringify([{ ...zls, args: ["--stdio"] }])}`);
    assert.match(lsp.text, /\(it was \[.*"licenceKey":"__SECRET__".*\], from this session\)/);
    assert.deepEqual([leaks(lsp.text), leaks(lsp.rec.card)], [[], []]);
    const unset = await said("/unset plugins.mcp");
    assert.match(unset.text, /^`plugins\.mcp` follows your global settings again: \[.*"Authorization":"__SECRET__".*\]\.$/);
    const not = await said("/unset plugins.mcp");
    assert.match(not.text, /^This session doesn't set `plugins\.mcp`; it already follows your global settings: \[.*"Authorization":"__SECRET__".*\]\.$/);
    assert.deepEqual([leaks(unset.text), leaks(unset.rec.card), leaks(not.text)], [[], [], []]);
  });

  // (fails before: yes — /settings showed the chat's key in plain, so what it showed held no placeholder to send back;
  // the write's own restore, the one writer's `applyPatch`, kept a placeholder's value already)
  test("a /set that sends back what /settings showed keeps the kept credentials, which the chat's servers start with", async () => {
    fresh();
    const mcp = JSON.parse(/^- layers: session (.*) · project — · global /m.exec((await said("/settings plugins.mcp")).text)?.[1] || "null");
    assert.deepEqual(mcp, [{ ...github, env: { GITHUB_TOKEN: SECRET_MARK, LOG_LEVEL: "info" } }], "the chat's own list, as /settings showed it");
    const set = await said(`/set plugins.mcp ${JSON.stringify([{ ...mcp[0], env: { ...mcp[0].env, LOG_LEVEL: "debug" } }])}`);
    assert.match(set.text, /^`plugins\.mcp` is /);
    assert.deepEqual(archive().chainSettings(id).plugins.mcp, [{ ...github, env: { GITHUB_TOKEN: TOKEN, LOG_LEVEL: "debug" } }], "the key kept, the rest as written");
    assert.equal(effective().plugins.mcp.find((/** @type {any} */ s) => s.name === "github").env.GITHUB_TOKEN, TOKEN, "the server starts with it");
    const lsp = JSON.parse(/^- layers: session (.*) · project — · global /m.exec((await said("/settings lsp.servers")).text)?.[1] || "null");
    assert.equal(lsp[0].initializationOptions.licenceKey, SECRET_MARK);
    await said(`/set lsp.servers ${JSON.stringify([{ ...lsp[0], args: ["--stdio"] }])}`);
    assert.deepEqual(archive().chainSettings(id).lsp.servers, [{ ...zls, args: ["--stdio"] }]);
    assert.equal(effective().lsp.servers[0].settings.zls.licenceKey, LICENCE, "the language server starts with it");
  });

  // (fails before: yes — the write restored a placeholder from the chat's own layer alone, so the defaults' server
  // written as the chat's own was refused: "the value of the header Authorization is hidden and none is kept")
  test("a /set of a server the chat has from your defaults, its credential the placeholder, keeps the one kept for that server; a placeholder of a server no layer keeps one for is refused and nothing is written", async () => {
    fresh();
    const shown = JSON.parse(/^- layers: session .* · project — · global (.*) · default /m.exec((await said("/settings plugins.mcp")).text)?.[1] || "null");
    const linearShown = { ...linear, headers: { Authorization: SECRET_MARK, Accept: "application/json" } };
    assert.deepEqual(shown, [linearShown], "the defaults' list, as /settings showed it");
    const set = await said(`/set plugins.mcp ${JSON.stringify(shown)}`);
    assert.match(set.text, /^`plugins\.mcp` is \[.*"Authorization":"__SECRET__".*\] for this session/);
    assert.deepEqual(archive().chainSettings(id).plugins.mcp, [linear], "the chat's own, with the bearer your defaults keep for it");
    assert.equal(effective().plugins.mcp.find((/** @type {any} */ s) => s.name === "linear").headers.Authorization, BEARER, "the server starts with it");
    // A server of another name finds nothing kept for it: the defaults' bearer is linear's alone.
    const jira = { name: "jira", url: "https://127.0.0.1:9/jira", headers: { Authorization: SECRET_MARK } };
    const refused = await said(`/set plugins.mcp ${JSON.stringify([linearShown, jira])}`);
    assert.equal(refused.text, 'Memory command failed: "plugins.mcp" server jira: the value of the header Authorization is hidden and none is kept to stand for it — type its value');
    assert.deepEqual(archive().chainSettings(id).plugins.mcp, [linear], "nothing written");
    assert.deepEqual([leaks(set.text), leaks(set.rec), leaks(refused.text), leaks(refused.rec)], [[], [], [], []]);
  });

  // (fails before: yes — the transcript kept each `/set` as typed: the MCP server's key and the language server's licence
  // keys stood in the archived command turns, and a search of the chat's words found them. The next turn's model
  // request held none before either: command turns are left out of every model request, `modelTurnsOf`)
  test("a /set of an MCP server's or a language server's key is archived with each key the placeholder, which no search finds and no model request of the next turn holds; the servers start with the keys; another setting's /set is archived as typed", async () => {
    fresh();
    const from = archive().getTurns(id).length;
    const mcp = [{ ...github, env: { GITHUB_TOKEN: TYPED, LOG_LEVEL: "info" } }];
    const lsp = [{ ...zls, initializationOptions: { licenceKey: TYPED_LICENCE, plain: "x" } }];
    const setMcp = await said(`/set plugins.mcp ${JSON.stringify(mcp)}`);
    const setLsp = await said(`/set lsp.servers ${JSON.stringify(lsp)}`);
    await said("/set model.maxTokens 4,096");
    assert.deepEqual([leaks(setMcp.text), leaks(setMcp.rec), leaks(setLsp.text), leaks(setLsp.rec)], [[], [], [], []]);
    assert.deepEqual(found(), [], "a search of the chat's words");
    assert.deepEqual(typedSince(from), [
      `/set plugins.mcp ${JSON.stringify([{ ...github, env: { GITHUB_TOKEN: SECRET_MARK, LOG_LEVEL: "info" } }])}`,
      `/set lsp.servers ${JSON.stringify([{ ...zls, initializationOptions: { licenceKey: SECRET_MARK, plain: "x" }, settings: { zls: { licenceKey: SECRET_MARK, style: "on" } } }])}`,
      "/set model.maxTokens 4,096",
    ]);
    assert.equal(effective().plugins.mcp.find((/** @type {any} */ s) => s.name === "github").env.GITHUB_TOKEN, TYPED, "the MCP server starts with the key typed");
    assert.equal(effective().lsp.servers[0].initializationOptions.licenceKey, TYPED_LICENCE, "the language server too");
    up.reset();
    const next = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "Which servers does this chat have?", stream: false } });
    assert.equal(next.status, 200, await next.clone().text());
    assert.ok(up.received.some((c) => c.kind === "anthropic"), "the next turn asked the model");
    assert.deepEqual(leaks(up.received.map((c) => c.body)), [], "the next turn's model requests");
  });

  // (fails before: yes — the refusal said what was typed back (`you typed "ghp_…"`), and the transcript kept each command
  // as typed, the key in it, a value typed on over two lines whole)
  test("a /set of an MCP server or a language server its setting does not take is refused without saying what was typed, archived with its value in words, and writes nothing; another setting's refusal says what was typed", async () => {
    fresh();
    const was = archive().chainSettings(id);
    const from = archive().getTurns(id).length;
    const refusals = [];
    for (const words of [
      `/set plugins.mcp ${TYPED}`,
      `/set plugins.mcp [{"name":"github","command":"x","env":{"GITHUB_TOKEN":"${TYPED}"}`,
      `/set plugins.mcp [{"name":"github","env":{"GITHUB_TOKEN":"${TYPED}"}}]`,
      `/set lsp.servers [{"name":"zls","command":"x",\n"extensionToLanguage":{".zig":"zig"},"initializationOptions":{"licenceKey":"${TYPED_LICENCE}"}}]`,
    ]) {
      const { text, rec } = await said(words);
      assert.deepEqual([leaks(text), leaks(rec)], [[], []], `${words}: its reply\n${text}`);
      refusals.push(text);
    }
    assert.match(refusals[0], /^plugins\.mcp takes a JSON list, e\.g\. .* \(what you typed is not one, and is not said back: a server's credentials may be in it\)\. For example: /);
    assert.match(refusals[1], /\(what you typed is not one, and is not said back/);
    assert.equal(refusals[2], 'Memory command failed: "plugins.mcp[0]" needs a command (stdio) or an http(s) url (streamable HTTP)');
    assert.match(refusals[3], /^lsp\.servers takes a JSON list, e\.g\. .* \(what you typed is not one, and is not said back/);
    const other = await said("/set model.maxTokens lots");
    assert.match(other.text, /^model\.maxTokens takes a whole number of at least 1 \(you typed "lots"\)\./);
    assert.deepEqual(found(), [], "a search of the chat's words");
    assert.deepEqual(typedSince(from), [
      `/set plugins.mcp ${UNREAD_VALUE}`,
      `/set plugins.mcp ${UNREAD_VALUE}`,
      `/set plugins.mcp ${UNREAD_VALUE}`,
      `/set lsp.servers ${UNREAD_VALUE}`,
      "/set model.maxTokens lots",
    ]);
    assert.deepEqual(archive().chainSettings(id), was, "nothing written");
  });

  // (fails before: yes — a /set whose name is no one setting was archived as typed: the key of a server written under a
  // mistyped name stood in the command turn, and a search of the chat's words found it)
  test("a /set whose name is no one setting — mistyped, or one several end — says no value back, is archived with its name and its value in words, and writes nothing", async () => {
    fresh();
    const was = archive().chainSettings(id);
    const from = archive().getTurns(id).length;
    const entry = JSON.stringify([{ name: "github", command: "npx", env: { GITHUB_TOKEN: TYPED } }]);
    const typo = await said(`/set plugins.mpc ${entry}`);
    const several = await said(`/set model ${TYPED_LICENCE}`);
    const bare = await said("/set plugins.mpc");
    for (const r of [typo, several, bare]) assert.deepEqual([leaks(r.text), leaks(r.rec)], [[], []], r.text);
    assert.match(typo.text, /plugins\.mpc/);
    assert.deepEqual(found(), [], "a search of the chat's words");
    assert.deepEqual(typedSince(from), [`/set plugins.mpc ${UNREAD_VALUE}`, `/set model ${UNREAD_VALUE}`, "/set plugins.mpc"]);
    assert.deepEqual(archive().chainSettings(id), was, "nothing written");
  });

  // (fails before: yes — a server's credentials were found by an env's or a header's name alone: a flag's value and the
  // key in an address stood in /set's reply, the archived command turn and /settings' reply as typed)
  test("a server's credential in an argument or in its address is said, archived and shown as the placeholder where it stands; sent back so, with the arguments moved, it is kept", async () => {
    fresh();
    const from = archive().getTurns(id).length;
    const server = { name: "keyed", command: "filament-test-no-such-server", args: ["--api-key", ARG_KEY] };
    const remote = { name: "remote", url: `https://127.0.0.1:9/mcp?api_key=${URL_KEY}&team=core` };
    const shown = [{ ...server, args: ["--api-key", SECRET_MARK] }, { ...remote, url: `https://127.0.0.1:9/mcp?api_key=${SECRET_MARK}&team=core` }];
    const set = await said(`/set plugins.mcp ${JSON.stringify([server, remote])}`);
    assert.deepEqual(typedSince(from), [`/set plugins.mcp ${JSON.stringify(shown)}`]);
    const listed = JSON.parse(/^- layers: session (.*) · project — · global /m.exec((await said("/settings plugins.mcp")).text)?.[1] || "null");
    const [own, far] = listed;
    assert.deepEqual(listed, shown, "the chat's own list, as /settings showed it");
    const back = await said(`/set plugins.mcp ${JSON.stringify([{ ...own, args: ["-v", ...own.args] }, far])}`);
    assert.deepEqual(archive().chainSettings(id).plugins.mcp, [{ ...server, args: ["-v", "--api-key", ARG_KEY] }, remote], "each kept, the rest as written");
    assert.deepEqual([leaks(set.text), leaks(set.rec), leaks(back.text), leaks(back.rec), found()], [[], [], [], [], []]);
  });
});
