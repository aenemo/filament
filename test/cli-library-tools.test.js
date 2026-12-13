// @ts-check
// `filament library connectors`, `library skills`, `library plugins` and `library flows` (x81c): the connectors (MCP
// servers), skills and plugins of every chat or one chat, and the saved flows, from the command line, through the
// routes their pages write with; a connector's env only on stdin; a saved flow put into a chat as a draft.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough, Readable } from "node:stream";
import { EXIT } from "../src/cli/client.js";
import { runCli } from "../src/cli/main.js";
import { runConnectors, runFlows } from "../src/cli/library-tools.js";
import { startApp, fakeUpstream } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";

const MCP_FIXTURE = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));

test("the CLI keeps a personal workflow addressable when a recipe shares its name", async () => {
  const shipped = { key: "recipe:single-issue", name: "Single issue", shipped: true, steps: [] };
  const personal = { key: "single-issue", name: "Single issue", shipped: false, steps: [] };
  const client = { get: async () => ({ flows: [shipped, personal] }) };
  for (const key of ["Single issue", "single-issue"]) {
    assert.equal((await runFlows(client, { words: ["show", key] })).json.key, personal.key);
  }
  assert.equal((await runFlows(client, { words: ["show", shipped.key] })).json.key, shipped.key);
});

// (fails before: #31 — a selected but blocked connector was listed as off with an empty waits line)
test("connector readiness in the CLI distinguishes a missing launcher from a switch", async () => {
  const server = { from: "plugin", plugin: "dev@m", name: "issues", on: false, selected: true, waits: [],
    readiness: { blocked: true, words: "runner was not found on PATH." } };
  const client = { get: async () => ({ servers: [server] }) };
  for (const words of [["list"], ["show", "issues"]]) {
    const result = await runConnectors(client, { words, flags: { chat: "one" } });
    const text = result.lines.join("\n");
    assert.match(text, /runner was not found on PATH/);
    assert.match(text, /\bon\b/);
    assert.doesNotMatch(text, /waits for/);
  }
  server.selected = false;
  const off = await runConnectors(client, { words: ["list"], flags: { chat: "one" } });
  assert.match(off.lines.join("\n"), /issues .*off.*runner was not found on PATH/);
});

// (fails before: #31 — where reported the plugin switch even when this connector defaulted off)
test("connector where reads a plugin connector's own default and overrides", async () => {
  const server = { from: "plugin", plugin: "dev@m", name: "issues", on: false };
  const client = { get: async (/** @type {string} */ url) => {
    if (url.startsWith("/mcp-servers?")) return { servers: [server] };
    assert.equal(url, "/mcp-servers/where?name=issues");
    return {
      places: [{ place: "all", kind: "all" }, { place: "project:p", kind: "project", label: "Work" }],
      at: { all: { plugin: server.plugin, on: false, set: null }, "project:p": { plugin: server.plugin, on: true, set: true } },
    };
  } };
  const { lines, json } = await runConnectors(client, { words: ["where", "issues"], flags: {} });
  assert.equal(json.plugin, server.plugin);
  assert.equal(json.at.all.on, false);
  assert.match(lines.join("\n"), /all chats +off +plugin default/);
  assert.match(lines.join("\n"), /Work +on +turned on here/);
});

// (fails before: #31 — an inactive plugin looked like an absent connector)
test("the CLI explains when the plugin itself keeps a connector off", async () => {
  const server = { from: "plugin", plugin: "dev@m", name: "issues", on: false, pluginOff: true };
  const client = { get: async (/** @type {string} */ url) => url.startsWith("/mcp-servers?")
    ? { servers: [server] } : { places: [{ place: "all", kind: "all" }], at: { all: { on: false, set: null, from: null } } } };
  for (const words of [["where", "issues"], ["show", "issues"], ["list"]]) {
    const result = await runConnectors(client, { words, flags: {} });
    assert.match(result.lines.join("\n"), /plugin dev@m is off/);
  }
  await assert.rejects(runConnectors(client, { words: ["on", "issues"], flags: { chat: "one" } }), /plugin dev@m is off.*library plugins on dev@m --chat one/);
});

// Before, chat list and show preferred an old green test and included pending browser details in JSON.
test("connector recovery in the CLI names the account and keeps browser actions in the chat", async () => {
  const signIn = { state: "waiting", id: "pending-id", page: "browser-page", account: "work", host: "example.test" };
  const server = { name: "issues", on: true, account: "work", spec: { url: "https://example.test/" }, signIn, recoverable: true, test: { ok: true, words: "old test" } };
  const client = { get: async () => ({ signInBack: "return-address", servers: [server] }) };
  for (const words of [["list"], ["show", "issues"]]) {
    const { lines, json } = await runConnectors(client, { words, flags: { chat: "one" } });
    assert.doesNotMatch(JSON.stringify(json), /pending-id|browser-page|return-address/);
    assert.match(lines.join("\n"), /Finish sign-in as work in this chat/);
    signIn.state = "ended";
    const again = await runConnectors(client, { words, flags: { chat: "one" } });
    assert.match(again.lines.join("\n"), /Sign in as work in this chat/);
    signIn.state = "waiting";
  }
});

describe("filament library connectors, skills, plugins and flows, against a running Filament", () => {
  /** @type {string} */
  let root;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** A chat of the project's. */
  let chat = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-cli-tools-"));
    up = await fakeUpstream(() => undefined);
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-model", upstream: "m", upstreamModel: "brain-model", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
    /** @type {any} */
    const made = await (await shim.api("/api/sessions", { method: "POST", body: JSON.stringify({ cwd: root, model: "brain-model" }), headers: { "content-type": "application/json" } })).json();
    chat = String(made.id);
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /** A command as an agent runs it: no terminal, stdin `input`. @param {string[]} argv @param {string} [input] */
  const run = async (argv, input = "") => {
    /** @type {{ out: string[], err: string[] }} */
    const said = { out: [], err: [] };
    const term = /** @type {any} */ ({ input: Readable.from(input ? [input] : []), output: new PassThrough(), tty: false });
    const code = await runCli(argv, { dataDir: shim.dataDir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s) });
    return { code, ...said, text: [...said.out, ...said.err].join("\n") };
  };
  /** @param {string} path */
  const read = async (path) => /** @type {any} */ (await (await shim.api(`/api${path}`)).json());

  test("both Workflow skill names open the same entry and control the same chat setting", async () => {
    const former = "filament-flows";
    const current = "filament-workflows";
    const show = await run(["library", "skills", "show", current]);
    assert.equal(show.code, 0, show.text);
    assert.match(show.text, /GitLab milestone/);
    const full = await run(["library", "skills", "show", current, "--json"]);
    assert.equal(full.code, 0, full.text);
    assert.match(JSON.parse(full.out.join("\n")).text, /recipe:gitlab-milestone/);
    assert.deepEqual((await run(["library", "skills", "show", former])).out, show.out);
    const listing = async () => (await run(["library", "skills", "--chat", chat])).text;
    const before = await listing();
    assert.match(before, /\nfilament-workflows +off /);
    assert.doesNotMatch(before, /\nfilament-flows +/);
    // A chat saved before the rename still has the old spelling.
    assert.equal((await shim.api(`/api/sessions/${chat}/settings`, { method: "PATCH", body: { patch: { skills: { on: [{ name: former }] } } } })).status, 200);
    assert.match(await listing(), /\nfilament-workflows +on here /);
    assert.equal((await run(["library", "skills", "off", current, "--chat", chat])).code, 0);
    assert.match(await listing(), /\nfilament-workflows +off /);
    assert.equal((await run(["library", "skills", "on", former, "--chat", chat])).code, 0);
    assert.match(await listing(), /\nfilament-workflows +on here /);
    assert.equal((await run(["library", "skills", "inherit", current, "--chat", chat])).code, 0);
    assert.match(await listing(), /\nfilament-workflows +off /);
  });

  test("a new default honors a chat's former Workflow opt-out in Settings and its fingerprint", async () => {
    const at = `/api/sessions/${chat}/settings`;
    const read = async () => (await shim.api(at)).json();
    const before = await read();
    const inheritance = (/** @type {boolean} */ on) => shim.api("/api/skills/filament-workflows/on", { method: "POST", body: { place: "all", on } });
    try {
      assert.equal((await inheritance(true)).status, 200);
      const enabled = await read();
      assert.notEqual(enabled.hash, before.hash);
      assert.equal((await shim.api(at, { method: "PATCH", body: { patch: { skills: { on: [{ name: "filament-flows", enabled: false }] } } } })).status, 200);
      const disabled = await read();
      assert.deepEqual(disabled.flat["skills.on"], before.flat["skills.on"]);
      assert.deepEqual(disabled.effective.skills.on, before.effective.skills.on);
      assert.equal(disabled.hash, before.hash);
    } finally {
      await inheritance(false);
      await shim.api(at, { method: "PATCH", body: { unset: ["skills.on"] } });
    }
  });

  test("connectors events lists grants without credentials and revokes only a matching selection", async () => {
    const projectId = shim.app.memory.archive?.chainHead(chat)?.project_id;
    assert.ok(projectId);
    const feed = shim.app.mcpEvents;
    const scope = { projectId, events: ["turn.settled"], expiresAt: Date.now() + 60000 };
    const a = feed.issue({ ...scope, chatId: chat });
    const b = feed.issue({ ...scope, chatId: null });
    const cmd = ["library", "connectors", "events"];
    const all = await run(cmd);
    assert.equal(all.code, EXIT.ok, all.text);
    assert.ok(all.text.includes(a.grant.id) && all.text.includes(b.grant.id));
    const one = await run([...cmd, "list", "--chat", chat, "--json"]);
    assert.equal(one.code, EXIT.ok, one.text);
    assert.deepEqual(JSON.parse(one.text).grants, [a.grant]);
    for (const { token } of [a, b]) assert.ok(!(all.text + one.text).includes(token));
    for (const flag of ["--chat", "--project"]) {
      assert.equal((await run([...cmd, "list", flag, ""])).code, EXIT.usage);
      assert.equal((await run([...cmd, "revoke", a.grant.id, flag, "", "--yes"])).code, EXIT.usage);
      assert.equal((await run([...cmd, flag, "  "])).code, EXIT.usage);
    }
    assert.equal((await run([...cmd, "revoke", b.grant.id, "--chat", chat, "--yes"])).code, EXIT.usage);
    assert.equal((await run([...cmd, "revoke", a.grant.id])).code, EXIT.needsPerson);
    assert.equal((await run([...cmd, "revoke", a.grant.id, "--yes"])).code, EXIT.ok);
    assert.deepEqual(feed.list(), [b.grant]);
    feed.revoke(b.grant.id);
  });

  // (fails before: yes — no command added, changed or switched a connector: an agent asked for one could only say the steps)
  test("connectors: added for every chat, its env on stdin alone and never shown, tested, switched off for one chat, and removed", async () => {
    assert.match((await run(["library", "connectors"])).out.join("\n"), /^No connector reaches every chat\./);
    const flagged = await run(["library", "connectors", "add", "demo", "--command", process.execPath, "--args", MCP_FIXTURE, "--env", "TOKEN=s3cret"]);
    assert.equal(flagged.code, EXIT.usage);
    assert.match(flagged.text, /env may hold keys, which a command line shows to every program here: hand them in on stdin with --json-stdin/);
    const bare = await run(["library", "connectors", "add", "demo", "--command", process.execPath, "--args", "--stdio"]);
    assert.equal(bare.code, EXIT.usage, "a flag left with no value is refused, never dropped unsaid");
    assert.match(bare.text, /--args takes a value: one that starts with -- goes as --args=--stdio/);
    const add = await run(["library", "connectors", "add", "demo", "--command", process.execPath, "--args", MCP_FIXTURE, "--note", "for the tests", "--json-stdin"], JSON.stringify({ env: { TOKEN: "s3cret", DATABASE_URL: "postgres://u:hunter2@db/app" } }));
    assert.equal(add.code, EXIT.ok, add.text);
    assert.match(add.out[0], /^Added demo for every chat, on: its chats get its tools from their next turn\./);
    const again = await run(["library", "connectors", "add", "demo", "--url", "https://example.invalid/mcp"]);
    assert.equal(again.code, EXIT.usage, "one of that name is changed with edit");
    const list = await run(["library", "connectors"]);
    assert.match(list.out.join("\n"), /\ndemo +stdio +on +all chats/);
    const show = await run(["library", "connectors", "show", "demo"]);
    assert.match(show.out.join("\n"), /^demo \(stdio, on, from all chats\)\n {2}program: [^\n]*mcp-server\.mjs\n {2}env: TOKEN, DATABASE_URL \(values kept, not shown\)\n {2}note: for the tests\n/);
    assert.doesNotMatch(show.text + JSON.stringify(await read("/mcp-servers?scope=all")), /s3cret/, "the key is never said back");
    const json = [(await run(["library", "connectors", "show", "demo", "--json"])).text, (await run(["library", "connectors", "--json"])).text].join("\n");
    assert.match(json, /"DATABASE_URL": "\(kept\)"/);
    assert.doesNotMatch(json, /s3cret|hunter2/, "--json says no env value, whatever its name");
    const edit = await run(["library", "connectors", "edit", "demo", "--note", "echoes for the tests"]);
    assert.equal(edit.code, EXIT.ok, edit.text);
    assert.match((await run(["library", "connectors", "show", "demo"])).out.join("\n"), /note: echoes for the tests/);
    const args = await run(["library", "connectors", "edit", "demo", "--args", `["${MCP_FIXTURE.replace(/\\/g, "\\\\")}", "--stderr"]`]);
    assert.equal(args.code, EXIT.ok, args.text);
    /** @type {any} */
    const kept = (await read("/mcp-servers?scope=all")).servers.find((/** @type {any} */ s) => s.name === "demo");
    assert.deepEqual([kept.spec.args.at(-1), Object.keys(kept.spec.env)], ["--stderr", ["TOKEN", "DATABASE_URL"]], "an edit keeps what it does not name, its env too");
    // Env merges by name (null takes one out), and a new program alone keeps its arguments. Each write past the first
    // puts TOKEN's hidden value back from what is stored, which the route refuses when none stands behind it.
    const env = await run(["library", "connectors", "edit", "demo", "--json-stdin"], JSON.stringify({ env: { EXTRA: "1", DATABASE_URL: null } }));
    assert.equal(env.code, EXIT.ok, env.text);
    const program = await run(["library", "connectors", "edit", "demo", "--command", process.execPath]);
    assert.equal(program.code, EXIT.ok, program.text);
    /** @type {any} */
    const merged = (await read("/mcp-servers?scope=all")).servers.find((/** @type {any} */ s) => s.name === "demo");
    assert.deepEqual([merged.spec.args.at(-1), Object.keys(merged.spec.env).sort()], ["--stderr", ["EXTRA", "TOKEN"]]);
    assert.equal((await run(["library", "connectors", "edit", "demo", "--note", ""])).code, EXIT.ok);
    assert.doesNotMatch((await run(["library", "connectors", "show", "demo"])).out.join("\n"), /note:/, '--note "" takes the note away');
    // (fails before: yes — s6 g-client: a server had no time limits of its own to set)
    assert.equal((await run(["library", "connectors", "edit", "demo", "--startup-timeout", "45", "--tool-timeout", "600"])).code, EXIT.ok);
    assert.match((await run(["library", "connectors", "show", "demo"])).out.join("\n"), /\n {2}time limits: 45 s to start, 600 s a call\n/);
    const bad = await run(["library", "connectors", "edit", "demo", "--tool-timeout", "soon"]);
    assert.equal(bad.code, EXIT.usage);
    assert.match(bad.text, /--tool-timeout takes a number of seconds above 0, or "" for Filament's own/);
    assert.equal((await run(["library", "connectors", "edit", "demo", "--tool-timeout", ""])).code, EXIT.ok);
    assert.match((await run(["library", "connectors", "show", "demo"])).out.join("\n"), /\n {2}time limits: 45 s to start\n/, '--tool-timeout "" takes that one away');
    const tested = await run(["library", "connectors", "test", "demo"]);
    assert.equal(tested.code, EXIT.ok, tested.text);
    assert.match(tested.out[0], /^demo answered: \d+ tools?/);
    assert.match(tested.out.join("\n"), /echo \(reads\)/);
    const off = await run(["library", "connectors", "off", "demo", "--chat", chat]);
    assert.equal(off.code, EXIT.ok, off.text);
    assert.match(off.out[0], new RegExp(`^demo is off for chat ${chat}`));
    assert.match((await run(["library", "connectors", "--chat", chat])).out.join("\n"), /\ndemo +stdio +off +all chats/);
    assert.match((await run(["library", "connectors"])).out.join("\n"), /\ndemo +stdio +on +all chats/, "every other chat keeps it on");
    // (fails before: yes — the bug hunt of 12-10: where a connector stands at every place, and a switch taken back alone,
    // were the page's only)
    const where = await run(["library", "connectors", "where", "demo"]);
    assert.equal(where.code, EXIT.ok, where.text);
    assert.match(where.out.join("\n"), /^Where demo stands:\nPLACE +ON +WHY\nall chats +on +its own server here\n/);
    assert.match(where.out.join("\n"), /\n0 chats turn it on and 1 chat off in their own settings: filament library connectors --chat <id> shows one$/);
    assert.equal((await run(["library", "connectors", "where", "nothing"])).code, EXIT.usage, "a name kept nowhere");
    const held = await run(["library", "connectors", "inherit", "demo"]);
    assert.equal(held.code, EXIT.usage);
    assert.match(held.text, /demo is kept for every chat itself, with nothing beneath to go back to: switch it on or off/);
    const back = await run(["library", "connectors", "inherit", "demo", "--chat", chat]);
    assert.equal(back.code, EXIT.ok, back.text);
    assert.equal(back.out[0], `demo follows all chats again for chat ${chat}: on, from its chats' next turn.`);
    assert.equal((await run(["library", "connectors", "inherit", "demo", "--chat", chat])).out[0], `Chat ${chat} has no switch of its own on demo: it follows all chats, on.`);
    assert.equal((await run(["library", "connectors", "off", "demo", "--chat", chat])).code, EXIT.ok);
    // Remove at the chat takes out the chat's own switch (the page's Clear): it follows every chat's again.
    const here = await run(["library", "connectors", "remove", "demo", "--chat", chat, "--yes"]);
    assert.equal(here.code, EXIT.ok, here.text);
    assert.equal(here.out[0], `Chat ${chat} has no word of its own on demo now: it follows all chats again.`);
    assert.match((await run(["library", "connectors", "--chat", chat])).out.join("\n"), /\ndemo +stdio +on +all chats/);
    const none = await run(["library", "connectors", "remove", "demo", "--chat", chat, "--yes"]);
    assert.equal(none.code, EXIT.usage);
    assert.match(none.text, /comes from all chats: remove it there, or switch it off here/);
    // (fails before: yes — the bug hunt of 12-10: a list its chats cannot read was said, with no way from a shell to take
    // out what they refuse)
    const archive = shim.app.memory.archive;
    assert.ok(archive);
    archive.setChainSettings(chat, { plugins: { mcp: [{ name: "fs", enabled: "yes" }, { name: "demo", enabled: false }] } });
    const unread = (await run(["library", "connectors", "--chat", chat])).out.join("\n");
    assert.match(unread, /\ndemo +stdio +on +all chats/, "a list not read is left out whole, its switch with it");
    assert.match(unread, /\nNot read:\n {2}session's list is not read: [^\n]+\n {4}filament library connectors tidy --chat \S+ takes out what its chats cannot read$/);
    const tidy = await run(["library", "connectors", "tidy", "--chat", chat]);
    assert.equal(tidy.code, EXIT.ok, tidy.text);
    assert.match(tidy.out.join("\n"), new RegExp(`^Took out of the list for chat ${chat} what its chats cannot read:\\n {2}fs: `));
    assert.match((await run(["library", "connectors", "--chat", chat])).out.join("\n"), /\ndemo +stdio +off +all chats/, "the rest of its list is read again");
    assert.equal((await run(["library", "connectors", "tidy", "--chat", chat])).out[0], `The list for chat ${chat} is read whole: nothing to take out.`);
    // A place's word that is a note alone is the place's too: remove clears it (it was refused as one from beneath).
    assert.equal((await run(["library", "connectors", "remove", "demo", "--chat", chat, "--yes"])).code, EXIT.ok);
    assert.equal((await run(["library", "connectors", "edit", "demo", "--chat", chat, "--note", "this chat's word"])).code, EXIT.ok);
    const noted = await run(["library", "connectors", "remove", "demo", "--chat", chat, "--yes"]);
    assert.equal(noted.code, EXIT.ok, noted.text);
    assert.equal(noted.out[0], `Chat ${chat} has no word of its own on demo now: it follows all chats again.`);
    assert.doesNotMatch((await run(["library", "connectors", "show", "demo", "--chat", chat])).out.join("\n"), /note:/);
    assert.equal((await run(["library", "connectors", "remove", "demo"])).code, EXIT.needsPerson, "a removal asks first");
    const gone = await run(["library", "connectors", "remove", "demo", "--yes"]);
    assert.equal(gone.code, EXIT.ok, gone.text);
    assert.equal((await read("/mcp-servers?scope=all")).servers.length, 0);
    assert.equal((await run(["library", "connectors", "show", "nothing"])).code, EXIT.usage);
  });

  // (fails before: yes — the skill tool only read skills: none was made, turned on or off, or removed on the person's word)
  test("skills: added off as the page adds one, or on with --on; written from stdin, off for one chat and back to what it inherits, and removed", async () => {
    const quiet = await run(["library", "skills", "add", "--make", "draft-notes"]);
    assert.equal(quiet.code, EXIT.ok, quiet.text);
    assert.match(quiet.out[0], /^Added draft-notes, off: filament library skills on <name> turns one on\.\n/);
    assert.match((await run(["library", "skills"])).out.join("\n"), /\ndraft-notes +off /);
    const add = await run(["library", "skills", "add", "--make", "release-notes", "--description", "Writes the release notes", "--on"]);
    assert.equal(add.code, EXIT.ok, add.text);
    assert.match(add.out.join("\n"), /^Added release-notes; on for every chat: release-notes\.\nWrite its SKILL\.md: filament library skills write release-notes < SKILL\.md$/);
    const words = "---\nname: release-notes\ndescription: Writes the release notes from the commits since the last tag\n---\n\n# Release notes\n\n1. Read git log.\n";
    const wrote = await run(["library", "skills", "write", "release-notes"], words);
    assert.equal(wrote.code, EXIT.ok, wrote.text);
    // (fails before: yes — the review of 12-10: a write said nothing of what it started from, and went over whatever stood)
    const wasAt = join(root, "was.md");
    writeFileSync(wasAt, "---\nname: release-notes\n---\nan older read\n");
    const stale = await run(["library", "skills", "write", "release-notes", "--was", wasAt], `${words}\n2. Not this.\n`);
    assert.notEqual(stale.code, EXIT.ok);
    assert.match(stale.text, /SKILL\.md changed since it was read: read it again before writing over it\./);
    // A copy of the file as it stands, as an agent keeps one before it edits.
    writeFileSync(wasAt, (await read("/skills/release-notes")).text);
    const fresh = await run(["library", "skills", "write", "release-notes", "--was", wasAt], words);
    assert.equal(fresh.code, EXIT.ok, fresh.text);
    assert.equal((await run(["library", "skills", "write", "release-notes", "--was", join(root, "none.md")], words)).code, EXIT.usage);
    const show = await run(["library", "skills", "show", "release-notes"]);
    assert.match(show.out.join("\n"), /^release-notes \([^)]*\)\n {2}for: Writes the release notes from the commits since the last tag\n/);
    assert.match((await run(["library", "skills"])).out.join("\n"), /\nrelease-notes +on here /);
    const off = await run(["library", "skills", "off", "release-notes", "--chat", chat]);
    assert.equal(off.code, EXIT.ok, off.text);
    assert.match(off.out[0], /^release-notes is off for /);
    assert.match((await run(["library", "skills", "--chat", chat])).out.join("\n"), /\nrelease-notes +off /);
    // (fails before: yes — the bug hunt of 12-10: where a skill stands at every place was the page's only)
    const where = await run(["library", "skills", "where", "release-notes"]);
    assert.equal(where.code, EXIT.ok, where.text);
    assert.match(where.out.join("\n"), /^Where release-notes stands:\nPLACE +ON +WHY\nall chats +on +turned on here\n/);
    assert.match(where.out.join("\n"), /\n0 chats turn it on and 1 chat off in their own settings: filament library skills --chat <id> shows one$/);
    assert.match((await run(["library", "skills", "where", "draft-notes"])).out.join("\n"), /\nall chats +off +nothing turns it on\n[^]*\nNo chat turns it on or off in its own settings\.$/);
    const back = await run(["library", "skills", "inherit", "release-notes", "--chat", chat]);
    assert.match(back.out[0], /^release-notes is on \(all chats\) for /);
    assert.equal((await run(["library", "skills", "add"])).code, EXIT.usage, "say what to add");
    for (const n of ["release-notes", "draft-notes"]) {
      const gone = await run(["library", "skills", "remove", n, "--yes"]);
      assert.equal(gone.code, EXIT.ok, gone.text);
    }
    assert.ok(!(await read("/skills")).skills.some((/** @type {any} */ s) => s.name === "release-notes" || s.name === "draft-notes"));
  });

  test("plugins: none installed is said", async () => {
    const list = await run(["library", "plugins"]);
    assert.equal(list.code, EXIT.ok, list.text);
    assert.match(list.out.join("\n"), /^No plugin is installed: Library › Plugins & Connectors installs them\.$/);
  });

  // (fails before: yes — the bug hunt of 12-10: where a plugin stands at every place, and a place's switch taken back,
  // were the page's only)
  test("plugins: turned on for every chat and off for one, where it stands at every place, and back to what a place inherits", async () => {
    const market = join(root, "cli-market");
    const write = (/** @type {string} */ path, /** @type {string} */ text) => {
      mkdirSync(dirname(join(market, path)), { recursive: true });
      writeFileSync(join(market, path), text);
    };
    write(".claude-plugin/marketplace.json", JSON.stringify({ name: "cli-market", plugins: [{ name: "notes", source: "./notes" }, { name: "stamp", source: "./stamp" }] }));
    write("notes/.claude-plugin/plugin.json", JSON.stringify({ name: "notes", version: "1.0.0", description: "Jots notes" }));
    write("notes/skills/jot/SKILL.md", "---\nname: jot\ndescription: Jot a note\n---\nJot it down.");
    write("stamp/.claude-plugin/plugin.json", JSON.stringify({ name: "stamp", version: "1.0.0", description: "Stamps each command" }));
    write("stamp/hooks/hooks.json", JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo stamped" }] }] } }));
    /** @type {any} */
    const added = await (await shim.api("/api/plugins/marketplaces", { method: "POST", body: JSON.stringify({ source: market }), headers: { "content-type": "application/json" } })).json();
    const install = async (/** @type {string} */ name) => {
      /** @type {any} */
      const done = await (await shim.api("/api/plugins/install", { method: "POST", body: JSON.stringify({ from: added.marketplace.id, name }), headers: { "content-type": "application/json" } })).json();
      return String(done.plugin.id);
    };
    const id = await install("notes");
    const stamp = await install("stamp");
    try {
      assert.match((await run(["library", "plugins"])).out.join("\n"), new RegExp(`\\n${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} +Notes +1\\.0\\.0 +nowhere$`, "m"));
      assert.equal((await run(["library", "plugins", "on", id])).code, EXIT.ok);
      assert.equal((await run(["library", "plugins", "off", id, "--chat", chat])).out[0], `${id} is off for this chat, from its chats' next turn.`);
      const where = await run(["library", "plugins", "where", id]);
      assert.equal(where.code, EXIT.ok, where.text);
      // (changed with the owner's of 12-10: Library redesign — a plugin with no hooks Filament runs has no HOOKS column,
      // as the page's Where speaks of hooks only for one that has some)
      assert.match(where.out.join("\n"), /\nPLACE +ON +WHY\nall chats +on +turned on here\n/);
      assert.match(where.out.join("\n"), /\n0 chats turn it on and 1 chat off in their own settings: filament library plugins --chat <id> shows one$/);
      // (fails before: yes — the column was there for a plugin with no hooks, "off" where it is on)
      assert.equal((await run(["library", "plugins", "on", stamp])).code, EXIT.ok);
      assert.match((await run(["library", "plugins", "where", stamp])).out.join("\n"), /\nPLACE +ON +HOOKS +WHY\nall chats +on +off +turned on here\n/);
      const back = await run(["library", "plugins", "inherit", id, "--chat", chat]);
      assert.equal(back.code, EXIT.ok, back.text);
      assert.equal(back.out[0], `${id} is on for this chat now, as it inherits, from its chats' next turn.`);
      assert.match((await run(["library", "plugins", "where", id])).out.join("\n"), /\nNo chat turns it on or off in its own settings\.$/);
      assert.equal((await run(["library", "plugins", "inherit", id])).out[0], `${id} is off for all chats now, as it inherits, from its chats' next turn.`);
      assert.equal((await run(["library", "plugins", "where", "none@here"])).code, EXIT.failed, "a plugin not installed has no where");
      assert.match((await run(["library", "plugins", "bogus"])).text, /no library plugins command "bogus"/);
    } finally {
      for (const p of [id, stamp]) await shim.api(`/api/plugins/installed/${encodeURIComponent(p)}`, { method: "DELETE" });
    }
  });

  // (fails before: yes — the saved flows were the Agents tab's alone)
  test("flows: the saved ones listed and shown, one put into a chat as a draft for the person's Start; the one that ships stays", async () => {
    /** @type {any} */
    const saved = await read("/flows/saved");
    const first = saved.flows[0];
    const list = await run(["library", "flows"]);
    assert.equal(list.code, EXIT.ok, list.text);
    assert.match(list.out.join("\n"), new RegExp(`\\n${first.key} +${first.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} +\\d+ +\\d+ +Filament\\n`));
    const current = await run(["library", "workflows"]);
    assert.equal(current.code, EXIT.ok, current.text);
    assert.deepEqual(current.out, list.out);
    assert.match(current.out.join("\n"), /\/workflow\b/);
    const milestone = await run(["library", "workflows", "show", "recipe:gitlab-milestone"]);
    assert.equal(milestone.code, EXIT.ok);
    assert.match(milestone.out.join("\n"), /GitLab[\s\S]*snapshot[\s\S]*Your review[\s\S]*@reviewer, a gate, read-only/);
    const show = await run(["library", "flows", "show", first.key]);
    assert.deepEqual((await run(["library", "workflows", "show", first.key])).out, show.out);
    assert.match(show.out.join("\n"), new RegExp(`^${first.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(\`${first.key}\`, ships with Filament\\)\\n {2}1\\. `));
    assert.equal((await run(["library", "flows", "draft", first.key, "a login page"])).code, EXIT.usage, "a draft goes into a chat");
    const draft = await run(["library", "flows", "draft", first.key, "--chat", chat, "build", "a", "login", "page"]);
    assert.equal(draft.code, EXIT.ok, draft.text);
    assert.match(draft.out[0], new RegExp(`waits in chat ${chat} as a draft[^:]*: it starts on the person's Start, on its card there\\.$`));
    /** @type {any} */
    const flows = await read(`/sessions/${encodeURIComponent(chat)}/flows`);
    assert.equal(flows.flows.length, 1);
    assert.notEqual(flows.flows[0].state, "running", "nothing started");
    const second = await run(["library", "workflows", "draft", first.key, "--chat", chat, "second draft"]);
    assert.equal(second.code, EXIT.ok, second.text);
    const both = /** @type {any} */ (await read(`/sessions/${encodeURIComponent(chat)}/flows`));
    assert.deepEqual(both.flows.map((/** @type {any} */ f) => [f.goal, f.state]).sort(), [["build a login page", "draft"], ["second draft", "draft"]]);
    const shipped = await run(["library", "flows", "remove", first.key, "--yes"]);
    assert.equal((await run(["library", "workflows", "remove", first.key, "--yes"])).code, shipped.code);
    assert.equal(shipped.code, EXIT.usage);
    assert.match(shipped.text, /ships with Filament and stays/);
  });
});

test("event access lists the approved origin and each subscription's delivery status", async () => {
  const subscription = {
    id: "sub_test", name: "turn.settled", arguments: { chatId: "abcd1234" }, refreshBefore: "2030-01-01T00:00:00Z",
    abandoned: 2, deliveryStatus: { lastError: "timeout", lastDeliveryAt: null, active: true },
  };
  const grant = { id: "grant", projectId: "demo", events: ["turn.settled"], expiresAt: Date.now() + 60000,
    webhook: { origin: "https://receiver.example.org", subscriptions: [subscription] } };
  const client = { get: async () => ({ grants: [grant] }) };
  const { lines, json } = await runConnectors(client, { words: ["events", "list"], flags: {} });
  assert.deepEqual(json.grants, [grant]);
  for (const word of ["https://receiver.example.org", "turn.settled", "abcd1234", "timeout", "2 abandoned", subscription.refreshBefore]) {
    assert.ok(lines.join("\n").includes(word), word);
  }
});
