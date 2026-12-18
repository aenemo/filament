// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { KNOBS, resolveChainSettings, flatten, unflatten, validateLayer } from "../src/services/session-settings.js";
import { promptChoice, warmPrefix } from "../src/app/agent/warm-prefix.js";
import { promptEdit, writePromptSettings } from "../src/services/memory/prompt-settings.js";
import { Archive } from "../src/services/memory/archive.js";
import { invalidAt, ticks, wireChat } from "./helpers/loop-wire.js";
import { sha256 } from "../src/core/hash.js";

function choice(path, knob, root) {
  const sample = {
    "model.name": "brain-model", "model.thinking.keepInHistory": false, "model.meta": "reviewer", "model.window": 150000, "model.maxTokens": 8000, "model.thinking.budget": 4000,
    "loop.tools": { bash: false }, "loop.rules": [{ tool: "write", pattern: "*", verdict: "deny" }], "loop.addedFolders": [root], "loop.readerModel": "brain-reader",
    "subagents.pool": [{ model: "brain-reader" }], "subagents.byCard": { reviewer: [{ model: "brain-reader" }] }, "subagents.ask": ["product"],
    "context.compaction.thresholdPercent": 80, "context.compaction.model": "brain-model", "memory.loads": ["README.md"], "instructions.files": ["GUIDE.md"],
    "instructions.userFiles": [join(root, "AGENTS.md")], "skills.on": [{ name: "filament-skill", enabled: false }],
    "hooks": [{ on: "pre-tool", command: "unavailable", enabled: false }], "plugins.mcp": [{ name: "sample", enabled: false }],
    "plugins.on": [{ id: "docs@local", enabled: false }], "lsp.servers": [{ name: "sample", command: "unavailable", extensionToLanguage: { ".example": "example" } }],
    "worktree.copy": ["tmp"], "privacy.redact": ["example"], "privacy.bashDeny": ["example"],
  };
  if (path in sample) return sample[path];
  if (knob.type === "bool") return !knob.default;
  if (knob.type === "enum") return knob.options.find(v => v !== knob.default);
  if (knob.type === "string") return "sample";
  if (knob.type === "number" || knob.type === "int") return knob.default === knob.min ? knob.min + 1 : knob.min;
  throw Error(path);
}

test("the schema names every setting that can change the tools or standing instructions", () => wireChat({}, async chat => {
  const { archive, id, root } = chat;
  const base = flatten(archive.chainSettings(id));
  const changed = [];
  await chat.send("start");
  const pin = () => archive.getChain(id).meta.loopPrefix;
  const before = pin().sent;
  for (const [path, k] of Object.entries(KNOBS)) {
    if (path === "model.accountPriority") continue; // Only coding agents can take an automatic account order.
    archive.setChainSettings(id, unflatten({ ...base, [path]: choice(path, k, root) }));
    // An update uses the candidate regardless of the flag. Compare the bytes it actually saved.
    archive.mergeMeta(id, { loopPrefix: { ...pin(), build: "before this build" } });
    await chat.send("continue", { sendAsIs: true });
    if (pin().sent !== before) changed.push(path);
  }
  const conditional = {
    "model.window": "This fixture offers a single context window.",
    "memory.enabled": "The session writer also mirrors this into the chat's mute state.",
    "instructions.files": "The sample project has no GUIDE.md.",
    "instructions.userFiles": "The sample project has no AGENTS.md.",
    "plugins.mcp": "The sample connector is off. Both live connector loads run in loop-warm-prefix.",
    "plugins.on": "The sample plugin is off. A plugin can supply tools, instructions and skills.",
  };
  // A setting a rewrite sends, whose change in a chat is held and said in a note until the next rewrite: no prompt
  // setting (session-settings.js `prompt`). Each proves itself below — no setting stands here without both.
  const held = {
    "subagents.ask": "held: the launches note says it until the next rewrite",
  };
  assert.deepEqual(Object.keys(KNOBS).filter(path => KNOBS[path].prompt).sort(), [...changed.filter(path => !(path in held)), ...Object.keys(conditional)].sort());
  archive.setChainSettings(id, unflatten(base));
  archive.mergeMeta(id, { loopPrefix: { ...pin(), build: "before this build" } });
  const settled = await chat.send("settle", { sendAsIs: true });
  for (const path of Object.keys(held)) {
    assert.ok(changed.includes(path) && !KNOBS[path].prompt, path + ": a rewrite sends it");
    const r = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch: unflatten({ [path]: choice(path, KNOBS[path], root) }) } });
    assert.equal(r.status, 200, path);
    const after = await chat.send("continue", { sendAsIs: true });
    const check = ticks(chat).at(-1).promptChecks[0];
    assert.deepEqual([check.changes.filter(c => c.event).map(c => c.event), check.unexplained], [[], 0], path + ": no event");
    assert.equal(JSON.stringify([after.system, after.tools]), JSON.stringify([settled.system, settled.tools]), path + ": held as sent");
    assert.match(JSON.stringify(after.messages.at(-1)), /Who Filament's agent tool launches now \(subagent_type\)[^"]*Saved agents you may ask, by tag: `product` \(Product\)/, path + ": the note says the list");
    archive.setChainSettings(id, unflatten(base));
  }
}));

// (a18b, the lead's condition 4) A chat edit of the saved agents beside a real prompt setting rewrites by that setting,
// and the rewrite carries the list as it is: no note on it follows.
test("an edit of whom the agent may ask beside a prompt setting rewrites once, with no launches note after", () => wireChat({ strict: true }, async chat => {
  await chat.send("start");
  const patch = async (/** @type {any} */ p) => assert.equal((await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch: p } })).status, 200);
  await patch({ subagents: { ask: ["product"] }, instructions: { session: "Use the parser in the example project." } });
  const rewritten = await chat.send("continue", { sendAsIs: true });
  const rows = chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites || [];
  assert.deepEqual(rows.map(r => r.event), ["settings"]);
  assert.match(JSON.stringify(rewritten.system), /Saved agents you may ask, by tag: `product` \(Product\)/, "the rewrite sends the list as it is");
  assert.doesNotMatch(JSON.stringify(rewritten.messages.at(-1)), /Who Filament's agent tool launches now/);
  const quiet = await chat.send("again", { sendAsIs: true });
  assert.doesNotMatch(JSON.stringify(quiet.messages), /The descriptions above stay as sent/);
  assert.deepEqual(chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites || [], []);
}));

// (a18b, the lead's condition 5) subagents.ask left the prompt settings' digest, which so moves at the update for every
// chat whose own settings name saved agents: that alone is no settings edit. The first turn after the update is the
// update's one rewrite, or nothing where the bytes held; the turn after is quiet.
test("the update that takes the saved agents out of the settings digest raises no settings rewrite", () => wireChat({ strict: true, settings: { subagents: { ask: ["product"] } } }, async chat => {
  const { archive, id } = chat;
  await chat.send("start");
  const pin = () => archive.getChain(id).meta.loopPrefix;
  // The digest as the build before took it: subagents.ask among the prompt settings (prompt-settings.js `promptChoice`).
  const flat = flatten(archive.chainSettings(id));
  const before = [...Object.keys(KNOBS).filter(path => KNOBS[path].prompt && path !== "loop.tools"), "subagents.ask"].sort().filter(path => path !== "model.window" && Object.hasOwn(flat, path));
  const old = sha256(JSON.stringify(before.map(path => [path, flat[path]])));
  assert.notEqual(old, pin().choice.settings, "the digest moved");
  for (const bytes of ["held", "moved"]) {
    archive.mergeMeta(id, { loopPrefix: { ...pin(), build: "before this build", choice: { ...pin().choice, settings: old }, ...(bytes === "moved" ? { sent: "before this build" } : {}) } });
    await chat.send("after the update", { sendAsIs: true });
    const rows = (chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites || []).map(r => r.event);
    assert.deepEqual(rows, bytes === "held" ? [] : ["update"], bytes);
    await chat.send("quiet", { sendAsIs: true });
    assert.deepEqual(chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites || [], [], bytes + ": the turn after is quiet");
    assert.equal(pin().choice.settings, promptChoice(archive.chainSettings(id)).settings);
  }
}));

function pendingSettings(t, fork = false) {
  const archive = new Archive({ file: ":memory:" });
  t.after(() => archive.close());
  let chain = archive.chainForKey("settings", { client: "harness", model: "test" }).id;
  const { turnId } = archive.beginTurn(chain, { userMessage: { role: "user", content: "start" } });
  archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: "ready" } });
  const pin = () => archive.getChain(chain).meta?.loopPrefix;
  const write = (flat, reset = false) => writePromptSettings(archive, {}, chain, unflatten(flat), reset);
  const select = (standing, parallel = false) => {
    const own = archive.chainSettings(chain);
    const settings = resolveChainSettings(archive, {}, chain);
    assert.ok(settings);
    const { flat } = settings;
    return warmPrefix({
      archive, chain, prior: pin(), root: process.cwd(), model: "test", head: 0, destination: "test",
      choice: promptChoice(own, flat), memory: [], connectors: [], names: {}, tell: false,
      tools: flat["plugins.browser"] ? [{ name: "browser" }] : [],
      system: /** @type {any} */ ({ standing, request: "", overlay: "", parallel, trailer: false }),
    });
  };
  assert.ok(select("original").keep());
  if (fork) {
    const child = archive.forkChain(chain, { key: "fork", atTurn: 1 });
    if ("error" in child) assert.fail(child.error);
    chain = child.id;
    assert.ok(pin());
  }
  return { write, pin, select, parallel: () => archive.mergeMeta(chain, { metaParallel: { head: 0, on: true } }) };
}

for (const fork of [false, true]) for (const two of [false, true])
for (const when of ["before", "during", "after"]) for (const kind of ["change", "same", "back"])
test("pending settings " + [when, kind, two ? "two" : "one", fork ? "fork" : "chat"].join(" "), t => {
  const { write, pin, select } = pendingSettings(t, fork);
  const edit = () => {
    const browser = { "plugins.browser": kind === "same" };
    assert.ok(write(browser));
    if (two) assert.ok(write({ ...browser, "memory.tools": true }));
    if (kind === "back") assert.ok(write({}));
  };
  const changed = kind === "change";
  const accepted = request => {
    assert.equal(request.event, changed ? "settings" : "");
    assert.equal(request.held, !changed);
    assert.equal(request.system, changed ? "new default" : "original");
    assert.equal(request.tools.some(tool => tool.name === "browser"), !changed);
    assert.ok(request.keep());
    assert.equal(pin().written, undefined);
  };
  if (when === "before") edit();
  const pending = select("new default");
  if (when === "during") edit();
  if (when === "before") accepted(pending);
  else {
    assert.ok(pending.held);
    assert.equal(pending.event, "");
    assert.ok(pending.keep());
    if (when === "after") edit();
    assert.ok(pin().written);
    accepted(select("new default"));
  }
  assert.equal(select("new default").event, "");
});

test("pending settings clear a return on the unchanged prefix and leave other choices alone", t => {
  const { write, select, pin } = pendingSettings(t);
  assert.ok(write({ "plugins.browser": false }));
  assert.ok(write({}));
  assert.ok(pin().written);
  assert.ok(select("original").keep());
  assert.equal(pin().written, undefined);
  assert.ok(write({ "model.maxTokens": 2048 }));
  assert.equal(pin().written, undefined);
});

test("pending settings reject stale records for another selection or window", t => {
  const { write, pin } = pendingSettings(t);
  assert.ok(write({ "plugins.browser": true }));
  assert.equal(promptEdit(pin(), promptChoice({ plugins: { browser: true } })), "");
  assert.equal(promptEdit(pin(), promptChoice({ plugins: { browser: false } })), "settings");
  assert.equal(promptEdit(pin(), promptChoice({ plugins: { browser: true }, model: { window: 100_000 } })), "settings");
  assert.equal(promptEdit(pin(), promptChoice({ loop: { tools: { write: false } } }), () => null), "prefix missing");
});

// (fails before: yes — as a prompt setting, its write released a held prefix, and drift held behind it went out mid-chat)
test("the instruction files' switch moved mid-chat releases no held prefix: it holds from the chat's next compaction", t => {
  const { write, select } = pendingSettings(t);
  const pending = select("drifted");
  assert.ok(pending.held);
  assert.ok(pending.keep());
  assert.ok(write({ "instructions.load": false }));
  const after = select("drifted");
  assert.deepEqual([after.event, after.held, after.system], ["", true, "original"]);
});

test("pending settings preserve a real edit beside the fork's Parallelize reset", t => {
  const { write, select } = pendingSettings(t, true);
  assert.ok(write({ "plugins.browser": false }));
  assert.ok(write({ "plugins.browser": false, "subagents.parallelize": true }, true));
  assert.equal(select("changed", true).event, "settings");
});

test("pending settings take the current card's Parallelize choice from the accepted request", t => {
  const { write, pin, parallel, select } = pendingSettings(t);
  parallel();
  assert.ok(write({ "plugins.browser": false }));
  assert.ok(select("parallel", true).keep());
  assert.ok(write({ "plugins.browser": false, "subagents.parallelize": true }));
  const again = select("held", true);
  assert.equal(again.event, "");
  assert.ok(again.held);
  assert.ok(again.keep());
  assert.ok(write({ "plugins.browser": false }));
  const unset = select("held", true);
  assert.equal(unset.event, "");
  assert.ok(unset.held);
  assert.ok(unset.keep());
  assert.equal(pin().written, undefined);
});

test("a missing accepted setting cannot prove that an edit left the request unchanged", () => {
  const choice = promptChoice({ loop: { tools: {} }, model: { window: 150000 } });
  const edit = { from: "same", to: "same", event: "settings" };
  const pin = { choice: promptChoice({}), written: { choice, edits: { "model.window": edit } } };
  assert.equal(promptEdit(pin, choice), "settings");
  assert.equal(promptEdit({ ...pin, values: { "model.window": "same" } }, choice), "");
});

test("each prompt setting can adopt a held default explicitly, once, even if it already resolved to that value", () => {
  for (const [path, knob] of Object.entries(KNOBS)) {
    if (!knob.prompt) continue;
    const root = process.cwd();
    let pin, stored;
    const archive = {
      transaction: run => run(),
      keepLoopPrefix: (id, hash, value) => { stored = value; return true; },
      readLoopPrefix: () => stored,
      mergeMeta: (id, { loopPrefix }) => { pin = loopPrefix; },
    };
    const select = (standing, layer) => warmPrefix({
      archive, chain: "chat", choice: promptChoice(layer), prior: pin, root, model: "test", head: 0, destination: "test",
      tools: path === "loop.tools" && standing === "old" ? [{ name: "bash" }] : [], memory: [], connectors: [], names: {}, tell: false,
      system: /** @type {any} */ ({ standing, request: "", overlay: "", parallel: false, trailer: false }),
    });
    const value = unflatten({ [path]: choice(path, knob, root) });
    assert.ok(select("old", {}).keep(), path);
    const pending = select("new", {});
    assert.equal(pending.system, "old", path);
    assert.ok(pending.keep(), path);
    const explicit = select("new", value);
    assert.deepEqual([explicit.event, explicit.system], ["settings", "new"], path);
    assert.equal(select("new", value).event, "settings", "an unaccepted request consumed " + path);
    assert.ok(explicit.keep(), path);
    assert.equal(select("new", value).event, "", path);
    assert.equal(select("new", {}).event, "", "unchanged prompt after unsetting " + path);
  }
});

test("a compaction takes precedence over a simultaneous change of build", () => {
  const pin = warmPrefix({
    archive: {}, chain: "example", choice: promptChoice({}), prior: { head: 1, build: "before" },
    root: process.cwd(), model: "test", head: 2, destination: "test", tools: [], memory: [], connectors: [], names: {}, tell: false,
    system: /** @type {any} */ ({ standing: "old", request: "", overlay: "", parallel: false, trailer: false }),
  });
  assert.equal(pin.event, "compaction");
});

test("every chat setting rewrites the accepted prefix only when its bytes change", () => wireChat({ strict: true }, async chat => {
  const { archive, id, root } = chat;
  const base = flatten(archive.chainSettings(id));
  const prefix = b => JSON.stringify([b.system, b.tools]);
  let before = await chat.send("start");
  for (const [path, k] of Object.entries(KNOBS)) {
    const value = choice(path, k, root);
    assert.notDeepEqual(value, base[path], path);
    const changed = unflatten({ ...base, [path]: value });
    assert.deepEqual(validateLayer(changed, { at: "session" }).errors, [], path);
    for (const settings of [changed, unflatten(base)]) {
      assert.ok(archive.setChainSettings(id, settings));
      // An automatic account order requires a coding agent. No native model request can carry one.
      if (path === "model.accountPriority" && settings === changed) {
        const count = chat.rounds.length;
        await assert.rejects(chat.send("continue"), /Pick a local coding agent for automatic accounts/);
        assert.equal(chat.rounds.length, count);
        continue;
      }
      const after = await chat.send("continue", { sendAsIs: true });
      const check = ticks(chat).at(-1).promptChecks[0];
      const pin = archive.getChain(id).meta.loopPrefix;
      const event = check.changes.some(c => /^(system|tools)\./.test(c.at) && c.event === "settings");
      assert.equal(event, prefix(after) !== prefix(before), path);
      assert.ok(!check.unexplained && !pin.seen, path);
      assert.equal(invalidAt(after), -1, path);
      before = after;
    }
  }
}));
