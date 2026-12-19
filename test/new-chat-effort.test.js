// @ts-check
// A new chat's effort follows your defaults until one is picked in it, as its mode follows New chats start in (x84):
// the composer's chip showed this browser's last pick, and the first send carried it always, so `filament set
// model.effort high --defaults` and the welcome tour's "How hard it thinks" never reached a new chat. Now the chip shows
// your defaults' `model.effort` with a note saying whose it is, an untouched chat's first send carries no effort (the
// server's layers decide, now and after they change), and one picked in the chat goes, Auto as an explicit null.
import { test, describe, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { stubDocument } from "./helpers/dom-stub.js";
import { sessionStartBody } from "../src/ui/harness/session-start.js";

const g = /** @type {any} */ (globalThis);
const hadStorage = g.localStorage;
/** @type {Map<string, string>} */
const kept = new Map();
g.localStorage = { getItem: (/** @type {string} */ k) => kept.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => void kept.set(k, String(v)), removeItem: (/** @type {string} */ k) => void kept.delete(k) };
const doc = stubDocument();
if (typeof g.window.setTimeout !== "function") g.window.setTimeout = () => 0;
const { createComposer } = await import("../src/ui/harness/composer/composer.js");
const { h } = await import("../src/ui/lib/dom.js");

after(() => {
  doc.restore();
  if (hadStorage === undefined) delete g.localStorage;
  else g.localStorage = hadStorage;
});
beforeEach(() => {
  doc.document.body.replaceChildren();
  kept.clear();
});

const FAMILIES = [{ id: "a/opus", upstream: "a", effort: { levels: ["low", "medium", "high", "max"], via: "setting" }, members: [{ id: "a/opus" }] }];

/**
 * The composer on the stub page with an unborn chat, its defaults' effort `defaults.effort`, on a model that takes one.
 * @param {{ effort: string | null, codexSpeed?: string }} defaults
 */
const box = (defaults) => {
  const host = /** @type {any} */ (h("div"));
  doc.document.body.append(host);
  /** @type {any} */
  const chat = { id: "new-1", turns: [] };
  const c = createComposer(host, { onSend: () => true, onStop: () => {}, getChat: () => chat, newChatEffort: () => defaults.effort, newChatCodexSpeed: () => defaults.codexSpeed });
  c.setFamilies(FAMILIES);
  c.setModel("a/opus");
  c.setSessionView(null, false);
  const chip = host.querySelector(".tune-chip");
  /** The chip's level, its title, and what the first send would carry. */
  const now = () => ({ label: chip.querySelector(".tune-label").textContent, title: chip.title, value: c.effortValue(), body: sessionStartBody(chat, "C:\\x", "a/opus", "", "", c.effortValue(), c.heldSettings()) });
  return { c, chat, now };
};

// (fails before: yes — the owner's of 12-19, one Fallback order for every chat: a new chat started on one account
// alone, and a model picked ended Automatic)
test("a new chat starts on the Fallback order, keeps it through a model pick, and can run on one account alone", async (t) => {
  const element = g.HTMLElement;
  const fetch = g.fetch;
  g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ chosen: { upstream: "a" }, rows: [{ upstream: "a", billing: "plan" }] }) });
  t.after(() => { g.fetch = fetch; });
  g.HTMLElement = doc.document.body.constructor;
  t.after(() => { if (element === undefined) delete g.HTMLElement; else g.HTMLElement = element; });
  const b = box({ effort: "high" });
  const page = /** @type {any} */ (doc.document.body);
  b.c.setFamilies([{ ...FAMILIES[0], codingAgent: true }]);
  const row = { upstream: "a", agent: "claude-code", agentName: "Claude Code", label: "Home", account: null };
  const priority = { policy: { order: ["a", "b"] }, askHandoff: false };
  b.c.setAccounts(/** @type {any} */ ([{ ...row, priority }, { ...row, upstream: "b", label: "Office", priority }]));
  assert.equal(b.now().body.settings, undefined, "untouched: the server puts it on the order");
  b.c.openModel();
  const pick = page.querySelector(".mp-account");
  assert.ok(pick);
  assert.match(pick.textContent, /Automatic/);
  pick.dispatch("click");
  const sheet = page.querySelector(".zc-dialog");
  assert.deepEqual(sheet.querySelectorAll(".acl-name").map((r) => r.textContent), ["1. Home", "2. Office"]);
  const recovery = sheet.querySelector(".mp-recovery");
  assert.equal(recovery.checked, false);
  recovery.checked = true;
  sheet.querySelectorAll(".zc-dialog-foot button").at(-1).dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(b.now().body.settings?.model, { fallbackOrder: true, accountRecovery: true });
  assert.match(page.querySelector(".model-name").textContent, /Automatic/);
  b.chat.meta = "orchestrator";
  b.chat.metaPinsModel = true;
  assert.equal(b.now().body.model, "", "an orchestrator's chat keeps its card's list");
  delete b.chat.meta;
  delete b.chat.metaPinsModel;
  b.c.openModel();
  page.querySelector(".mp-row").dispatch("click");
  assert.deepEqual(b.now().body.settings?.model, { fallbackOrder: true, accountRecovery: true }, "a model picked keeps the order");
  b.c.openModel();
  page.querySelector(".mp-account").dispatch("click");
  const buttons = page.querySelectorAll(".zc-dialog-foot button");
  buttons.find((/** @type {any} */ button) => button.textContent === "Use manual").dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(b.now().body.settings?.model, { fallbackOrder: false });
  assert.doesNotMatch(page.querySelector(".model-name").textContent, /Automatic/);
  b.c.openModel();
  page.querySelector(".mp-row").dispatch("click");
  assert.deepEqual(b.now().body.settings?.model, { fallbackOrder: false }, "and one account alone likewise");
  b.chat.runOn = "other";
  b.c.openModel();
  assert.equal(page.querySelector(".mp-account"), null);
});

test("an exhausted order can be saved for later, but a stale preview cannot change the chat", async (t) => {
  const element = g.HTMLElement;
  const fetch = g.fetch;
  const page = /** @type {any} */ (doc.document.body);
  g.HTMLElement = page.constructor;
  t.after(() => { g.fetch = fetch; if (element === undefined) delete g.HTMLElement; else g.HTMLElement = element; });
  let stale = true;
  let checks = 0;
  g.fetch = async () => {
    checks++;
    return { ok: true, status: 200, json: async () => stale
      ? { rows: [], error: "The account settings changed." }
      : { rows: [{ upstream: "a", reason: "Plan exhausted" }], chosen: null } };
  };
  const b = box({ effort: "high" });
  b.c.setFamilies([{ ...FAMILIES[0], codingAgent: true }]);
  b.c.setAccounts(/** @type {any} */ ([{ upstream: "a", agent: "claude-code", agentName: "Claude Code", label: "Home",
    priority: { policy: { order: ["a"] }, askHandoff: false } }]));
  b.c.openModel();
  page.querySelector(".mp-account").dispatch("click");
  const sheet = page.querySelector(".zc-dialog");
  sheet.querySelector(".mp-recovery").checked = true;
  const use = sheet.querySelectorAll(".zc-dialog-foot button").at(-1);
  use.dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.match(sheet.textContent, /settings changed/);
  assert.equal(b.now().body.settings, undefined, "as it starts");
  stale = false;
  const again = sheet.querySelectorAll("button").find((/** @type {any} */ btn) => btn.textContent === "Check again");
  again.dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.match(sheet.textContent, /Plan exhausted/);
  const before = checks;
  use.dispatch("click");
  again.dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.equal(checks, before + 1);
  assert.deepEqual(b.now().body.settings?.model, { fallbackOrder: true, accountRecovery: true });
});

test("restoring a draft keeps its Fallback order choice through a backing model picked", () => {
  const b = box({ effort: "high" });
  for (const order of [true, false]) {
    const held = { "model.fallbackOrder": order, "model.accountRecovery": true, "loop.permissions": "ask" };
    b.chat.held = { ...held };
    b.c.setModel("a/opus");
    b.c.setModel("b/opus");
    assert.deepEqual(b.chat.held, held);
  }
});

test("a saved chat can preview the order, end Automatic or reject an edit opened for a different chat", async (t) => {
  const element = g.HTMLElement;
  const fetch = g.fetch;
  const page = /** @type {any} */ (doc.document.body);
  g.HTMLElement = page.constructor;
  t.after(() => { g.fetch = fetch; if (element === undefined) delete g.HTMLElement; else g.HTMLElement = element; });
  /** @type {any[]} */
  const writes = [], reads = [];
  g.fetch = async (url, init) => {
    reads.push([url, JSON.parse(init.body)]);
    return { ok: true, status: 200, json: async () => ({ active: true, chosen: { upstream: "b" }, rows: [
      { upstream: "a", reason: "Plan spent" }, { upstream: "b", billing: "plan" },
    ] }) };
  };
  const chat = { chainId: "saved", turns: [] };
  const c = createComposer(page, { getChat: () => chat, onStop() {}, onSend: () => true, onSettingsWrite: (change) => { writes.push(change); } });
  c.setFamilies([{ ...FAMILIES[0], codingAgent: true }]);
  const priority = { policy: { order: ["a", "b"] }, askHandoff: false };
  const accounts = ["a", "b"].map((upstream, i) => ({ upstream, label: i ? "Office" : "Home", agent: "claude-code", agentName: "Claude Code", priority }));
  c.setAccounts(/** @type {any} */ (accounts));
  const model = { name: "a/opus", fallbackOrder: true, accountRecovery: true };
  c.setSessionView({ settings: { effective: { model }, orderAgent: "claude-code" } }, true);
  const open = () => {
    c.openModel();
    page.querySelector(".mp-account").dispatch("click");
    return page.querySelector(".zc-dialog");
  };
  const sheet = open();
  assert.ok(sheet.querySelector(".mp-recovery").checked);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(reads, [["/api/account-priorities/claude-code/preview", { session: "saved", model: "a/opus", was: priority.policy }]]);
  assert.match(sheet.textContent, /Next turn · Office/);
  assert.match(sheet.textContent, /Plan spent/);
  assert.equal(writes.length, 0);
  sheet.querySelectorAll(".zc-dialog-foot button")[1].dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(writes, [{ patch: { model: { fallbackOrder: false } }, unset: ["model.accountRecovery"] }]);
  const next = open();
  chat.chainId = "another";
  next.querySelectorAll(".zc-dialog-foot button").at(-1).dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.equal(writes.length, 1);
  assert.match(next.textContent, /wasn’t saved/);
  next.querySelector(".zc-dialog-x").dispatch("click");
  const stale = open();
  c.setAccounts(/** @type {any} */ (accounts.map((a) => ({ ...a, priority: { ...priority, policy: { order: ["b"] } } }))));
  stale.querySelectorAll(".zc-dialog-foot button").at(-1).dispatch("click");
  await new Promise((done) => setImmediate(done));
  assert.equal(writes.length, 1, "an order changed while the picker was open needs review");
  assert.match(stale.textContent, /wasn’t saved/);
});

describe("a new chat's effort (x84)", () => {
  // (fails before: yes — Inherit was marked even when only the paired machine knew the default)
  test("an untouched paired chat says the machine decides until an explicit Codex speed is picked", () => {
    const b = box({ effort: "high", codexSpeed: "fast" });
    b.chat.runOn = "box";
    b.c.setFamilies([{ ...FAMILIES[0], codexSpeed: { supported: true, fast: true, default: null } }]);
    assert.match(b.now().title, /machine.s default/i);
    const page = /** @type {any} */ (doc.document.body);
    page.querySelector(".tune-chip").onclick({ stopPropagation() {} });
    const buttons = page.querySelector(".tp-seg").querySelectorAll(".inst-seg-btn");
    assert.ok(buttons.every((/** @type {any} */ b) => b.getAttribute("aria-checked") === "false"));
    buttons[0].dispatch("click");
    assert.deepEqual(b.c.heldSettings(), { "model.codexSpeed": "inherit" });
  });

  // (fails before: yes — Codex speed could neither follow the defaults nor be held for just this chat)
  test("Codex speed follows defaults until picked, even Inherit, without carrying to a new chat", () => {
    const families = [{ ...FAMILIES[0], codexSpeed: { supported: true, fast: true, default: null } }];
    const b = box({ effort: "high", codexSpeed: "fast" });
    b.c.setFamilies(families);
    assert.match(b.now().title, /Fast/);
    assert.equal(b.now().body.settings, undefined);
    const page = /** @type {any} */ (doc.document.body);
    page.querySelector(".tune-chip").onclick( { stopPropagation() {} });
    page.querySelectorAll(".tp-seg")[0].querySelectorAll(".inst-seg-btn")[0].dispatch("click");
    assert.deepEqual(b.now().body.settings, { model: { codexSpeed: "inherit" } });
    assert.equal(b.now().value, "high");
    page.querySelector(".tp-reset").dispatch("click");
    assert.equal(b.now().body.settings, undefined);
    assert.match(b.now().title, /Fast/);
    const next = box({ effort: "low" });
    next.c.setFamilies(families);
    assert.doesNotMatch(next.now().title, /Fast/);
    assert.equal(next.now().body.settings, undefined);
  });

  // (fails before: yes — the chip showed this browser's last pick, Low here, and every first send carried it)
  test("defaults' model.effort high: an untouched new chat's chip says High from your defaults, and its first send carries no model.effort", () => {
    kept.set("harness.lastEffort", "low");
    const b = box({ effort: "high" });
    const n = b.now();
    assert.equal(n.label, "High");
    assert.match(n.title, /\(from your defaults until you change it\)/);
    assert.equal(n.value, "high");
    assert.equal(n.body.settings?.model?.effort, undefined, JSON.stringify(n.body));
    assert.equal(b.chat.effortTouched, undefined);
  });

  test("an effort picked in the chat is sent and kept when your defaults change; Auto picked is an explicit null over your defaults'", () => {
    const defaults = { effort: /** @type {string | null} */ ("high") };
    const b = box(defaults);
    assert.equal(b.c.tune("effort", "low"), true);
    let n = b.now();
    assert.deepEqual([n.label, b.chat.effortTouched, n.body.settings?.model?.effort], ["Low", true, "low"]);
    assert.match(n.title, /\(the new chat\)/);
    // Your defaults change after the pick: the chat keeps its own.
    defaults.effort = "max";
    b.c.newChatDefaultsRead();
    assert.equal(b.now().label, "Low");
    b.c.tune("effort", null);
    n = b.now();
    assert.equal(n.body.settings?.model?.effort, null, "Auto, picked, overrules your defaults' level");
    assert.equal("effort" in (n.body.settings?.model || {}), true);
  });

  test("your defaults read anew reach an untouched chat's chip; with none, the chip stands on the model's own and says nothing of defaults", () => {
    const defaults = { effort: /** @type {string | null} */ (null) };
    const b = box(defaults);
    let n = b.now();
    assert.equal(n.value, "", "Auto: the model's own");
    assert.doesNotMatch(n.title, /from your defaults/);
    assert.equal("settings" in n.body, false, JSON.stringify(n.body));
    defaults.effort = "medium";
    b.c.newChatDefaultsRead();
    n = b.now();
    assert.equal(n.label, "Medium");
    assert.match(n.title, /from your defaults/);
    assert.equal("settings" in n.body, false, "still untouched: the server's layers decide");
  });

  // (fails before: yes — the second read of x84: defaults' Max on a model that tops at High said "from your defaults"
  // over High, and a model whose ids spell the level said it too, though its level is its id's)
  test("the note says the level shown where it is not your defaults'; a model whose ids spell the level says nothing of them, and its create neutralizes the effort", () => {
    const capped = box({ effort: "max" });
    capped.c.setFamilies([{ id: "a/opus", upstream: "a", effort: { levels: ["low", "medium", "high"], via: "setting" }, members: [{ id: "a/opus" }] }]);
    capped.c.setModel("a/opus");
    capped.c.setSessionView(null, false);
    assert.match(capped.now().title, /\(your defaults say Max: High on this model until you change it\)/);
    assert.equal(capped.c.effortInName(), false);
    const named = box({ effort: "high" });
    named.c.setFamilies([{ id: "c/opus", upstream: "c", kind: "variants", effort: { levels: ["low", "high"], via: "name", plain: false }, members: [{ id: "c/opus-low", effort: "low" }, { id: "c/opus-high", effort: "high" }] }]);
    named.c.setModel("c/opus-low");
    named.c.setSessionView(null, false);
    assert.doesNotMatch(named.now().title, /defaults/);
    assert.equal(named.c.effortInName(), true, "app.js says such a chat's effort (effortSaid): none, as null");
    assert.deepEqual(sessionStartBody({ effortTouched: true }, "C:\\x", "c/opus-low", "", "", named.c.effortValue()).settings, { model: { effort: null } });
  });

  test("sessionStartBody: model.effort only where the chat's effort was picked, never over the board's own", () => {
    assert.equal("settings" in sessionStartBody({}, "C:\\x", "a/m", "", "", "high"), false);
    assert.deepEqual(sessionStartBody({ effortTouched: true }, "C:\\x", "a/m", "", "", "high").settings, { model: { effort: "high" } });
    assert.deepEqual(sessionStartBody({ effortTouched: true }, "C:\\x", "a/m", "", "", "").settings, { model: { effort: null } });
    assert.deepEqual(sessionStartBody({ effortTouched: true, held: { "model.effort": "max" } }, "C:\\x", "a/m", "", "", "low").settings, { model: { effort: "max" } });
  });
});
