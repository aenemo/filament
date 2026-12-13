// @ts-check
// HarnessV4_Settings_Plan HS-1, the page half: the words a row and the sheet say (pure answers), one place's list and
// its sheet on the fake DOM — every control a call to the MCP servers rows, every change said in a toast — the
// settings section's "Applies to", a chat's own list in place of the JSON row, and the New Task board's way there. The
// server half is in mcp-servers.test.js.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLOCKS_HINT, DEFAULT_LOAD, FOOT_WORDS, KEY_IN_ARGS, LOAD_FOR, LOAD_WORDS, NOT_JSON, OLD_SSE, PASTE_MANY, SECRET_MARK, SIGN_IN_AFTER_SAVE, TEST_SAYS,
  agoWords, chipOf, clocksWords, countWords, createMcpList, kindLine, statusOf, joinArgs, keyInArgs, loadChipOf, loadOf, namesAccount, nameFrom, needsWords, parseServersJson, reachLine, reachWords, rowLines, runsWords, signInLine, signInOf, splitArgs,
} from "../src/ui/harness/lib/mcp-list.js";
import { createMcpRecovery } from "../src/ui/harness/conversation/mcp-recovery.js";
import { changesWords, renderMcpServers } from "../src/ui/harness/settings/mcp-servers.js";
import { connectorTile, tileLetters } from "../src/ui/harness/lib/connector-pick.js";
import { settingChangeWords } from "../src/ui/harness/lib/labels.js";
import { knobRow } from "../src/ui/lib/settings/editor.js";
import { KNOBS } from "../src/services/session-settings.js";
import { fakeH, fakeDrawIn, textOf, buttonsOf, writesOf } from "./helpers/fake-dom.js";
import { mockTimers } from "./helpers/clock.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// Before, a sign-in warning was text alone. Only a fresh answer for this chat can offer a button.
describe("connector recovery over the composer", () => {
  const item = { name: "issues", account: "work", host: "example.test", state: "asks", id: "first" };
  const scope = "chat:one";
  const page = "https://example.test/authorize";
  /** @param {(p: string, b: any) => any} [reply] */
  function setup(reply = () => undefined) {
    /** @type {any[]} */
    const calls = [], opened = [], toasts = [], dialogs = [], timers = [];
    let notices = [item];
    let can = true;
    const chat = createMcpRecovery({
      allowed: () => can, onManage: (target) => opened.push(target), onToast: (s) => toasts.push(s),
    }, {
      h: fakeH, open: (url) => opened.push(url), later: (fn) => timers.push(fn),
      dialog: /** @type {any} */ ((/** @type {any} */ d) => {
        const rec = { ...d, close() { rec.closed = true; d.onClose?.(); } };
        dialogs.push(rec);
        return rec;
      }),
      api: async (path, o = {}) => {
        calls.push([path, o.method || "GET", o.body]);
        const answer = await reply(path, o.body);
        if (answer) return answer;
        if (path === "/mcp-servers/sign-in") return { id: "wait", url: page };
        if (path === "/mcp-servers/sign-in/wait") return o.method === "DELETE" ? { cancelled: true } : { status: "waiting" };
        return { scope, notices };
      },
    });
    return { ...chat, calls, opened, toasts, dialogs, timers, allow: (/** @type {boolean} */ yes) => { can = yes; },
      show: (/** @type {typeof item[]} */ rows) => { notices = rows; return chat.refresh(); },
      tick: async () => { for (const fn of timers.splice(0)) fn(); await flush(); } };
  }

  test("a double press starts once, the browser can reopen and only Test follows success", async () => {
    let done = false;
    const t = setup((p) => {
      if (p === "/mcp-servers/sign-in/wait" && done) return { status: "done", name: item.name, account: "work" };
      if (p === "/mcp-servers/test") return { ok: true, tools: [{ name: "list" }] };
    });
    t.setChain("one");
    t.setChain("one");
    await flush();
    assert.deepEqual(t.calls, [["/mcp-servers?scope=chat%3Aone&recovery=1", "GET", undefined]]);
    assert.match(textOf(t.el), /issues.*work.*example\.test/);
    const sign = button(t.el, "Sign in");
    assert.ok(sign.hasAttribute("data-writes"));
    sign.dispatch("click");
    sign.dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter((c) => c[1] === "POST"), [["/mcp-servers/sign-in", "POST", { scope, name: "issues", recovery: "first" }]]);
    button(t.el, "Open it again").dispatch("click");
    assert.deepEqual(t.opened, [page, page]);
    await t.tick();
    done = true;
    await t.show([]);
    await t.tick();
    assert.deepEqual(t.calls.filter((c) => c[1] !== "GET").slice(1), [["/mcp-servers/test", "POST", { scope, server: { name: "issues", recovery: "first" } }]]);
    assert.match(t.toasts.at(-1), /issues.*1 tool.*next message/);
    assert.equal(textOf(t.el), "");
    assert.equal(t.timers.length, 0);
  });

  test("approval before Cancel still tests the grant and never reports cancellation", async () => {
    let asked = false;
    const t = setup((p) => {
      if (p === "/mcp-servers/sign-in/wait") {
        if (asked) return { status: "done" };
        asked = true;
        return { cancelled: false };
      }
      if (p === "/mcp-servers/test") return { ok: true, tools: [{ name: "list" }] };
    });
    t.setChain("one");
    await flush();
    button(t.el, "Sign in").dispatch("click");
    await flush();
    button(t.el, "Cancel").dispatch("click");
    await flush();
    await t.tick();
    assert.deepEqual(t.toasts, ["issues signed in as work. 1 tool available from your next message."]);
    assert.equal(t.calls.filter(([p]) => p === "/mcp-servers/test").length, 1);
  });

  // (fails before: #31 — Connectors opened the list with no way to distinguish the plugin)
  test("Connectors on a plugin sign-in warning names the same plugin", async () => {
    const t = setup();
    t.setChain("one");
    const fromPlugin = { ...item, plugin: "issues@m" };
    await t.show([fromPlugin]);
    button(t.el, "Connectors").dispatch("click");
    assert.deepEqual(t.opened, [{ server: "issues", plugin: "issues@m" }]);
  });

  test("cancel frees the account, dismiss hides only this warning and view-only drops actions", async () => {
    const t = setup();
    t.setChain("one");
    await flush();
    button(t.el, "Sign in").dispatch("click");
    await flush();
    button(t.el, "Cancel").dispatch("click");
    await flush();
    assert.equal(t.calls.filter(([p, m]) => p === "/mcp-servers/sign-in/wait" && m === "DELETE").length, 1);
    await t.tick();
    button(t.el, "Connectors").dispatch("click");
    assert.deepEqual(t.opened.at(-1), { server: "issues" });
    button(t.el, "Dismiss").dispatch("click");
    await t.refresh();
    assert.equal(textOf(t.el), "");
    await t.show([{ ...item, id: "second", state: "ended" }]);
    const again = button(t.el, "Sign in");
    t.allow(false);
    again.dispatch("click");
    t.setChain("one");
    await flush();
    assert.equal(textOf(t.el), "");
    assert.equal(t.calls.filter(([, m]) => m === "POST").length, 1);
  });

  test("a late read and a late browser start cannot put a card or open a page over another chat", async () => {
    const read = Promise.withResolvers();
    const post = Promise.withResolvers();
    let delay = true;
    const t = setup((p) => p === "/mcp-servers/sign-in" ? post.promise : delay ? read.promise : undefined);
    t.setChain("one");
    t.setChain(null);
    read.resolve({ scope, notices: [item] });
    await flush();
    assert.equal(textOf(t.el), "");
    delay = false;
    t.setChain("one");
    await flush();
    button(t.el, "Sign in").dispatch("click");
    t.setChain("two");
    post.resolve({ id: "wait", url: page });
    await flush();
    assert.deepEqual(t.opened, []);
    assert.equal(textOf(t.el), "");
  });

  test("a transient notice failure keeps the other browser's wait until a retry is possible", async () => {
    let polls = 0;
    const t = setup(() => {
      if (++polls === 2) throw new Error("offline");
      return { scope, notices: [polls === 1 ? { ...item, state: "waiting" } : item] };
    });
    t.setChain("one");
    await flush();
    await t.tick();
    assert.match(textOf(t.el), /Waiting/);
    await t.tick();
    assert.ok(button(t.el, "Sign in"));
    assert.equal(t.timers.length, 0);
  });

  test("a warning waiting on another browser clears on its own after that browser signs in", async () => {
    let waiting = true;
    const t = setup(() => ({ scope, notices: waiting ? [{ ...item, state: "waiting" }] : [] }));
    t.setChain("one");
    await flush();
    assert.match(textOf(t.el), /Waiting/);
    waiting = false;
    await t.tick();
    assert.equal(textOf(t.el), "");
    assert.equal(t.timers.length, 0);
    assert.equal(t.calls.every(([p]) => p.includes("recovery=1")), true);
  });

  test("remote paste and a provider refusal use the same scoped request through every sheet", async () => {
    const t = setup((p, b) => {
      if (p !== "/mcp-servers/sign-in" || b.pasted) return;
      if (!b.paste) throw Object.assign(new Error("Elsewhere"), { body: { elsewhere: true, machine: "Desk" } });
      if (!b.clientId) throw Object.assign(new Error("Register"), { body: { needsClient: true, turnedDown: { said: "Register first" } } });
    });
    t.setChain("one");
    await flush();
    button(t.el, "Sign in").dispatch("click");
    await flush();
    button(t.dialogs.at(-1).body, "Sign in here").dispatch("click");
    await flush();
    const refusal = t.dialogs.at(-1).body;
    assert.match(textOf(refusal), /Register first/);
    labelled(refusal, "Client ID")[0].value = "fake";
    button(refusal, "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter(([, m]) => m === "POST").map(([, , b]) => [b.scope, b.recovery, b.paste]), [
      [scope, "first", undefined], [scope, "first", true], [scope, "first", true],
    ]);
    const paste = t.dialogs.at(-1);
    labelled(paste.body, "The address it came back to")[0].value = "mock return";
    button(paste.body, "Finish").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.at(-1), ["/mcp-servers/sign-in", "POST", { pasted: "mock return", pending: "wait" }]);
    assert.ok(paste.closed);
    assert.doesNotMatch(textOf(t.el), /mock return/);
  });
});
const read = (/** @type {string} */ f) => readFileSync(join(ROOT, f), "utf8");
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

/** Every node under `el` whose class list holds `cls`. @param {any} el @param {string} cls @returns {any[]} */
const allWith = (el, cls) => {
  /** @type {any[]} */
  const out = [];
  const walk = (/** @type {any} */ n) => {
    if (!n || typeof n !== "object") return;
    if (String(n.attrs?.class || "").split(/\s+/).includes(cls)) out.push(n);
    for (const k of n.kids || []) walk(k);
  };
  walk(el);
  return out;
};
/** The controls under `el` named `label` for a screen reader, in order. @param {any} el @param {string} label */
const labelled = (el, label) => {
  /** @type {any[]} */
  const out = [];
  const walk = (/** @type {any} */ n) => {
    if (!n || typeof n !== "object") return;
    if (n.attrs?.["aria-label"] === label) out.push(n);
    for (const k of n.kids || []) walk(k);
  };
  walk(el);
  return out;
};
const button = (/** @type {any} */ el, /** @type {string} */ words) => {
  const b = buttonsOf(el).find((x) => textOf(x) === words);
  assert.ok(b, `a button "${words}" in: ${textOf(el)}`);
  return b;
};

/** One row of a list answer. @param {Record<string, any>} [o] */
const row = (o = {}) => ({
  name: "github",
  kind: "stdio",
  spec: { name: "github", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_TOKEN: SECRET_MARK, LOG_LEVEL: "info" } },
  sse: false,
  from: "global",
  on: true,
  switchedAt: null,
  replaces: null,
  orphan: false,
  own: true,
  switchedHere: false,
  test: null,
  ...o,
});
/** A remote server's row, signed in or not as `o` says. @param {Record<string, any>} [o] */
const linearRow = (o = {}) => row({ name: "linear", kind: "http", spec: { name: "linear", url: "https://mcp.linear.app/mcp" }, signIn: null, ...o });
/** A list answer. @param {Record<string, any>} [o] */
const listOf = (o = {}) => ({ scope: "all", at: "global", label: "all chats", projectId: null, held: false, unread: [], servers: [], ...o });

/**
 * The list on the fake DOM with a recording server, dialog, menu and confirm.
 * @param {{ scope?: string, at?: string, answer?: any, reply?: (path: string, method: string, body: any) => any, confirm?: boolean, imports?: boolean,
 *   more?: (row: any) => { text: string }[], openPlugin?: (id: string) => void, welcome?: boolean, adding?: { q: string },
 *   focus?: { server: string, plugin?: string }, finish?: { plugin: string, title: string }, movePlace?: (scope: string, q: string) => void, setUp?: (place: string, plugin: string, title: string) => void }} [o]
 */
const listWith = (o = {}) => {
  /** @type {{ path: string, method: string, body: any }[]} */
  const calls = [];
  /** @type {[string, string | undefined][]} */
  const toasts = [];
  /** @type {any[]} */
  const menus = [];
  /** @type {any[]} */
  const dialogs = [];
  /** @type {any[]} */
  const asks = [];
  /** The pages opened, and the looks waiting for their turn (`later`). @type {string[]} */
  const opened = [];
  /** @type {(() => void)[]} */
  const timers = [];
  /** Add connector's sheets opened (lib/connector-pick.js), each with what the list handed it. @type {any[]} */
  const picks = [];
  /** The first visit's blocks made, each with what the list handed it (lib/connector-pick.js `connectorWelcome`). @type {any[]} */
  const welcomes = [];
  /** A connector's Details opened (lib/mcp-details.js), each with its head, body and foot, and whether it closed. @type {any[]} */
  const sheets = [];
  let answer = o.answer || listOf();
  const api = async (/** @type {string} */ path, /** @type {any} */ opts = {}) => {
    const method = opts.method || "GET";
    calls.push({ path, method, body: opts.body });
    const r = o.reply ? await o.reply(path, method, opts.body) : undefined;
    if (r instanceof Error) throw r;
    if (r !== undefined) return r;
    return answer;
  };
  const dialog = (/** @type {any} */ d) => {
    const rec = { ...d, closed: false, close() { if (rec.closed) return; rec.closed = true; d.onClose?.(); } };
    dialogs.push(rec);
    return rec;
  };
  const list = createMcpList(
    { scope: o.scope || "all", at: o.at, onToast: (msg, kind) => toasts.push([msg, kind]), now: () => 1_758_000_100_000, imports: o.imports, more: o.more, openPlugin: o.openPlugin, welcome: o.welcome,
      adding: o.adding, focus: o.focus, finish: o.finish, movePlace: o.movePlace, setUp: o.setUp },
    /** @type {any} */ ({ h: fakeH, drawIn: fakeDrawIn, api, dialog, menu: (/** @type {any[]} */ items, /** @type {any} */ mo) => menus.push({ items, o: mo }), confirm: async (/** @type {any} */ q) => { asks.push(q); return o.confirm ?? true; },
      open: (/** @type {string} */ u) => opened.push(u), later: (/** @type {() => void} */ fn) => timers.push(fn), pick: (/** @type {any} */ p) => picks.push(p),
      welcome: (/** @type {any} */ wo, /** @type {any} */ wio) => (welcomes.push({ o: wo, io: wio }), fakeH("div", { class: "cwel", "data-key": "welcome" }, "Connect your first service")),
      sheet: (/** @type {any} */ s) => {
        const rec = { ...s, closed: false, close() { if (rec.closed) return; rec.closed = true; s.onClose?.(); } };
        sheets.push(rec);
        return rec;
      } }),
  );
  /** Let the waiting looks run, once each. */
  const tick = async () => {
    for (const fn of timers.splice(0)) fn();
    await flush();
  };
  return { list, el: /** @type {any} */ (list.el), calls, toasts, menus, dialogs, asks, opened, timers, picks, welcomes, sheets, tick, setAnswer: (/** @type {any} */ a) => { answer = a; } };
};

/**
 * A row's Details (lib/mcp-details.js), opened from its name, its where read done: the sheet as the list handed it.
 * @param {ReturnType<typeof listWith>} t @param {string} [name]
 */
const detailsOf = async (t, name) => {
  const names = buttonsOf(t.el).filter((b) => b.attrs.class === "mcps-name");
  const b = name ? names.find((x) => textOf(x) === name) : names[0];
  assert.ok(b, `a row named ${name || "first"} in: ${textOf(t.el)}`);
  b.dispatch("click");
  await flush();
  return t.sheets.at(-1);
};
/** A part of a Details sheet, by its key: problem, sign, where, settings, tools, reach, runs. @param {any} sheet @param {string} key */
const partOf = (sheet, key) => {
  /** @type {any} */
  let found = null;
  const walk = (/** @type {any} */ n) => {
    if (found || !n || typeof n !== "object") return;
    if (n.attrs?.["data-key"] === key) found = n;
    for (const k of n.kids || []) walk(k);
  };
  walk(sheet.body);
  assert.ok(found, `a part "${key}" in: ${textOf(sheet.body)}`);
  return found;
};

// (fails before: #31 — a selected server whose launcher was missing looked switched off)
test("a connector notice opens only that plugin's row and offers Test and Disable for this chat", async () => {
  const scope = "chat:c1";
  const focus = { server: "github", plugin: "tools@m" };
  const target = row({ from: "plugin", plugin: focus.plugin, own: false, on: false, selected: true, individual: true,
    readiness: { blocked: true, kind: "launcher", words: "runner was not found on PATH." } });
  const answer = listOf({ scope, at: "session", label: "this chat", servers: [linearRow(), target] });
  const t = listWith({ scope, at: "session", answer, focus });
  await flush();
  assert.equal(t.sheets.length, 1);
  assert.equal(t.calls.filter((c) => c.method !== "GET").length, 0);
  const sheet = t.sheets[0];
  const problem = partOf(sheet, "problem");
  assert.match(textOf(problem), /runner was not found/);
  assert.equal(statusOf(target, "session", 0, "this chat").cls, "bad");
  const off = statusOf({ ...target, selected: false, switchedAt: "plugin" }, "session", 0, "this chat");
  assert.equal(off.cls, "idle");
  assert.equal(off.lead, "Off by default");
  assert.match(off.rest, /runner was not found/, "visible before enabling it");
  assert.equal(buttonsOf(t.el).find((b) => b.attrs["aria-label"] === "Use github")?.attrs["aria-checked"], "true");
  button(sheet.foot, "Test").dispatch("click");
  await flush();
  const post = t.calls.filter((c) => c.method === "POST");
  assert.deepEqual(post.map((c) => c.body), [{ scope, server: { name: "github", plugin: true, owner: focus.plugin } }]);
  button(partOf(sheet, "problem"), "Disable for this chat").dispatch("click");
  await flush();
  const writes = t.calls.filter((c) => c.method === "PUT");
  assert.deepEqual(writes.map((c) => c.path), ["/mcp-servers/chat%3Ac1/github"]);
  assert.deepEqual(writes[0].body, { enabled: false, owner: focus.plugin });
  const other = listWith({ scope, at: "session", answer, focus: { ...focus, plugin: "another@m" } });
  await flush();
  assert.equal(other.sheets.length, 0);
  t.setAnswer(listOf({ ...answer, servers: [row()] }));
  await t.list.refresh();
  assert.equal(sheet.closed, true, "a namesake must not take over an open sheet");
});

describe("the words (pure)", () => {
  test("arguments typed as one line: quoted parts kept whole, and written back so they read the same", () => {
    assert.deepEqual(splitArgs(`-y "@scope/a b" 'c d' plain`), ["-y", "@scope/a b", "c d", "plain"]);
    const args = ["-y", "a b", 'say "hi"', ""];
    assert.equal(joinArgs(args), `-y "a b" "say \\"hi\\"" ""`);
    assert.deepEqual(splitArgs(joinArgs(args)), args);
    assert.equal(joinArgs(undefined), "");
  });

  // (fails before: yes — inside quotes every backslash was dropped: "C:Program Filessrvindex.js")
  test("a quoted Windows path keeps its backslashes; only \\\" and \\\\ stand for one character, and the line reads back the same", () => {
    assert.deepEqual(splitArgs(`"C:\\Program Files\\srv\\index.js" --x`), ["C:\\Program Files\\srv\\index.js", "--x"]);
    assert.deepEqual(splitArgs(`H:\\tools\\srv.mjs "say \\"hi\\"" "a\\\\b"`), ["H:\\tools\\srv.mjs", 'say "hi"', "a\\b"]);
    const args = ["C:\\Program Files\\srv\\index.js", "\\\\host\\share dir", 'q"\\'];
    assert.deepEqual(splitArgs(joinArgs(args)), args);
  });

  // (fails before: yes — the chat's row read `mcp: [{"name":"fx","enabled":false}]`)
  test("a chat's change row says what its own list gained, lost or switched, in words", () => {
    const fx = { name: "fx", command: "node", args: ["fx.mjs"], env: { FX_TOKEN: SECRET_MARK } };
    const w = (/** @type {any} */ to, /** @type {any} */ from) => settingChangeWords("plugins.mcp", to, from);
    assert.equal(w([{ name: "fx", enabled: false }], undefined), "Connector fx off");
    assert.equal(w([{ name: "fx", enabled: true }], [{ name: "fx", enabled: false }]), "Connector fx on");
    assert.equal(w([], [{ name: "fx", enabled: false }]), "Connector fx: inherits again");
    assert.equal(w([fx], []), "Connector fx added");
    assert.equal(w([{ ...fx, enabled: false }], [fx]), "Connector fx off");
    assert.equal(w([{ ...fx, env: { FX_TOKEN: "new" } }], [fx]), "Connector fx changed");
    const gh = { name: "gh", url: "https://x.dev/mcp" };
    assert.equal(w([gh], [fx]), "Connector gh added · Connector fx removed");
    assert.equal(w([fx, gh], [gh, fx]), "Connectors changed", "only the order moved");
    assert.equal(w(undefined, [fx]), "Connectors inherit again");
  });

  test("HC-13: a key in the arguments is noticed — a known prefix, or a key flag with a value", () => {
    assert.equal(keyInArgs(["--api-key", "abc123"]), true);
    assert.equal(keyInArgs(["--token=abc"]), true);
    assert.equal(keyInArgs(["ghp_abcdef1234"]), true);
    assert.equal(keyInArgs(["--token"]), false, "a flag with nothing after it");
    assert.equal(keyInArgs(["-y", "@modelcontextprotocol/server-github"]), false);
  });

  test("HC-4 to HC-6: Paste JSON reads the blocks servers' pages give; anything else is said in words", () => {
    const claude = parseServersJson(JSON.stringify({ mcpServers: { GitHub: { command: "npx", args: ["-y", "x"], env: { GITHUB_TOKEN: "t" } }, remote: { type: "sse", url: "https://x.dev/sse" } } }));
    assert.deepEqual(claude, [{ name: "github", command: "npx", args: ["-y", "x"], env: { GITHUB_TOKEN: "t" } }, { name: "remote", url: "https://x.dev/sse", type: "sse" }]);
    assert.deepEqual(parseServersJson(JSON.stringify({ servers: { time: { type: "stdio", command: "uvx", args: ["mcp-server-time"] } } })), [{ name: "time", command: "uvx", args: ["mcp-server-time"] }]);
    assert.deepEqual(parseServersJson(JSON.stringify({ mcp: { servers: { api: { type: "http", url: "https://a.dev/mcp", headers: { Authorization: "Bearer k" } } } } })), [{ name: "api", url: "https://a.dev/mcp", headers: { Authorization: "Bearer k" } }]);
    assert.deepEqual(parseServersJson(JSON.stringify({ linear: { serverUrl: "https://mcp.linear.app/mcp", http_headers: { "X-Key": "1" } } })), [{ name: "linear", url: "https://mcp.linear.app/mcp", headers: { "X-Key": "1" } }]);
    assert.deepEqual(parseServersJson(`{ "command": "uvx", "args": ["mcp-server-time"] }`), [{ name: "", command: "uvx", args: ["mcp-server-time"] }], "one server's own block: named by hand");
    for (const text of ["[mcp_servers.github]\ncommand = \"npx\"", "", "[1]"]) assert.throws(() => parseServersJson(text), { message: NOT_JSON }, text);
    assert.throws(() => parseServersJson(`{ "a": 1 }`), { message: "No MCP server in this JSON: it needs a command, or a url, for each server" });
    assert.equal(nameFrom("My Server_2"), "my-server-2");
    assert.equal(nameFrom("42-tools"), "tools");
  });

  test("a row's chip and lines: where it comes from, who switched it, whose it replaces, its last test", () => {
    const now = 1_758_000_100_000;
    assert.deepEqual(chipOf(row(), "global"), { words: "all chats", here: true });
    assert.deepEqual(rowLines(row(), "global", now), [{ text: "Not tested since Filament started" }]);
    const offHere = row({ own: false, on: false, switchedAt: "session", switchedHere: true });
    assert.deepEqual(chipOf(offHere, "session"), { words: "off for this chat", here: true });
    assert.equal(rowLines(offHere, "session", now)[0].text, "On for all chats; this chat switched it off");
    const onHere = row({ own: false, on: true, switchedAt: "session", switchedHere: true });
    assert.deepEqual([chipOf(onHere, "session").words, rowLines(onHere, "session", now)[0].text], ["on for this chat", "Off beneath; this chat switched it on"]);
    const offForProject = row({ own: false, on: false, switchedAt: "project" });
    assert.deepEqual([chipOf(offForProject, "session"), rowLines(offForProject, "session", now)[0].text], [{ words: "off", here: false }, "Switched off for this project"]);
    assert.equal(rowLines(row({ from: "project", replaces: "global" }), "project", now)[0].text, "Replaces the server of this name from all chats");
    const orphan = row({ spec: undefined, orphan: true, on: false, switchedAt: "session" });
    assert.deepEqual(chipOf(orphan, "session"), { words: "removed", here: true });
    assert.match(rowLines(orphan, "session", now)[0].text, /^Switched off for this chat, but no server of this name is set beneath any more: Clear/);
    assert.deepEqual(rowLines(row({ test: { ok: true, at: now - 90_000, words: "2 tools: 1 only read" } }), "global", now), [{ text: "2 tools: 1 only read · tested 2 min ago" }]);
    assert.deepEqual(rowLines(row({ test: { ok: false, at: now, words: "npx was not found on this computer's PATH" } }), "global", now), [{ text: "npx was not found on this computer's PATH", bad: true }]);
    assert.equal(rowLines(row({ sse: true }), "global", now)[0].text, OLD_SSE);
    assert.deepEqual([agoWords(now - 5000, now), agoWords(now - 7_200_000, now)], ["just now", "2 h ago"]);
    assert.deepEqual(["global", "project", "session"].map((at) => reachWords(at)), ["each chat has it from its next message", "each chat in it has it from its next message", "this chat has it from its next message"]);
    // (fails before: yes — HC-141, found in HS-6's drive: five servers added, and the toast said each chat "has it")
    assert.deepEqual(["global", "project", "session"].map((at) => reachWords(at, true)), ["each chat has them from its next message", "each chat in it has them from its next message", "this chat has them from its next message"]);
  });

  // (fails before: yes — s6 g-ui: a chat's row said nothing of how its agent was given the server, only its last test)
  test("a chat's row says how its agent was last given the server: reached or why not, and its tools each way", () => {
    const now = 1_758_000_100_000;
    const given = (/** @type {Record<string, any>} */ r) => row({ reach: { agent: "Antigravity", tools: 64, direct: 64, door: 0, left: 0, problem: null, stale: false, at: now - 90_000, ...r } });
    assert.deepEqual(reachLine(given({}), now), { text: "Antigravity: all 64 tools in its own list · 2 min ago" });
    assert.deepEqual(reachLine(given({ direct: 20, door: 44 }), now), { text: "Antigravity: 64 tools — 20 in its own list, 44 through Filament's lookup · 2 min ago" });
    assert.equal(reachLine(given({ direct: 0, door: 64 }), now)?.text, "Antigravity: all 64 tools through Filament's lookup · 2 min ago");
    assert.deepEqual(reachLine(given({ direct: 0, door: 62, left: 2 }), now), { text: "Antigravity: 64 tools — 62 through Filament's lookup, 2 it cannot reach · 2 min ago", bad: true, title: "The chat's record names each and why" });
    assert.equal(reachLine(given({ tools: 0, direct: 0 }), now)?.text, "Antigravity: it lists no tools · 2 min ago");
    assert.equal(reachLine(given({ tools: null }), now)?.text, "Antigravity: reached · 2 min ago");
    assert.deepEqual(reachLine(given({ tools: null, problem: "npx was not found" }), now), { text: "Antigravity could not reach it · 2 min ago: npx was not found", bad: true });
    assert.deepEqual(reachLine(given({ problem: "connection refused", stale: true }), now), { text: "Antigravity has the tools it last listed: it did not answer · 2 min ago: connection refused", bad: true });
    assert.equal(reachLine(row(), now), null, "no turn of the chat met it");
    assert.deepEqual(rowLines(given({}), "session", now), [{ text: "Antigravity: all 64 tools in its own list · 2 min ago" }], "in place of “Not tested since Filament started”");
    assert.deepEqual(rowLines({ ...given({}), test: { ok: true, at: now, words: "64 tools" } }, "session", now).map((l) => l.text), ["Antigravity: all 64 tools in its own list · 2 min ago", "64 tools · tested just now"]);
  });

  // (changed with the owner's of 12-10: Library redesign — a row's dot is its one status line's, led by its state)
  test("a row's status line goes by the newer of its test and its chat's agent's reach of it", async () => {
    const now = Date.now();
    const reach = (/** @type {Record<string, any>} */ r) => ({ agent: "Codex", tools: 2, direct: 2, door: 0, left: 0, problem: null, stale: false, at: now, ...r });
    const { el } = listWith({ answer: listOf({ servers: [
      row({ name: "a", reach: reach({}) }),
      row({ name: "b", reach: reach({ problem: "exited (code 3)" }) }),
      row({ name: "c", reach: reach({ at: now - 60_000 }), test: { ok: false, at: now, words: "refused" } }),
      row({ name: "d", reach: reach({ problem: "refused", at: now - 60_000 }), test: { ok: true, at: now, words: "2 tools" } }),
    ] }) });
    await flush();
    assert.deepEqual(allWith(el, "mcps-st").map((d) => d.attrs.class), ["mcps-st is-ok", "mcps-st is-bad", "mcps-st is-bad", "mcps-st is-ok"]);
  });
});

describe("the row's words (Product's redesign of 12-10)", () => {
  const now = 1_758_000_100_000;
  /** @param {ReturnType<typeof statusOf>} s */
  const said = (s) => [s.cls, `${s.lead}${s.rest ? ` ${s.rest}` : ""}`, !!s.test];
  test("one status line, its state first: working, failed, needs you, signed out, waiting, off, untested", () => {
    assert.deepEqual(said(statusOf(row({ test: { ok: true, at: now - 7_200_000, words: "41 tools: 12 only read" } }), "global", now, "All chats")), ["ok", "Working · 41 tools: 12 only read · tested 2 h ago", false]);
    assert.deepEqual(said(statusOf(row({ test: { ok: false, at: now, words: "npx could not start: exited with code 1" } }), "global", now, "All chats")), ["bad", "Failed · npx could not start: exited with code 1", false]);
    assert.deepEqual(said(statusOf(row(), "global", now, "All chats")), ["idle", "Not tested since Filament started", true]);
    assert.deepEqual(said(statusOf(row({ on: false, switchedAt: "global" }), "global", now, "All chats")), ["idle", "Off for All chats", false]);
    assert.deepEqual(said(statusOf(row({ own: false, on: false, switchedAt: "project", switchedHere: true }), "project", now, "Northwind Shop")), ["idle", "Off for Northwind Shop", false]);
    assert.deepEqual(said(statusOf(row({ own: false, on: false, switchedAt: "space", spaceName: "Work" }), "project", now, "Northwind Shop")), ["idle", "Off for Work", false]);
    const signIn = (/** @type {Record<string, any>} */ s) => linearRow({ signIn: { host: "mcp.linear.app", state: "in", account: "main", accounts: ["main"], ...s } });
    assert.deepEqual(said(statusOf(signIn({ state: "asks" }), "global", now, "All chats")), ["warn", "Needs you to sign in", false]);
    assert.deepEqual(said(statusOf(signIn({ state: "ended" }), "global", now, "All chats")), ["bad", "Signed out by mcp.linear.app: sign in again", false]);
    assert.deepEqual(said(statusOf(signIn({ state: "refused", at: now - 7_200_000 }), "global", now, "All chats")), ["bad", "Sign-in refused by mcp.linear.app · 2 h ago", false]);
    assert.deepEqual(said(statusOf(signIn({ state: "waiting" }), "global", now, "All chats")), ["wait", "Signing in on mcp.linear.app's page: this waits until you do, or press Cancel", false]);
    assert.deepEqual(said(statusOf(signIn({}), "global", now, "All chats")), ["idle", "Not tested since Filament started · signed in on mcp.linear.app", true]);
    const work = { ...signIn({ account: "work", accounts: ["main", "work"] }), test: { ok: true, at: now, words: "23 tools" } };
    assert.deepEqual(said(statusOf(work, "global", now, "All chats")), ["ok", "Working · 23 tools · tested just now · signed in as work", false]);
    const waits = row({ plugin: "stripe@m", pluginTitle: "Stripe", on: false, waits: ["Secret key"] });
    assert.deepEqual(said(statusOf(waits, "project", now, "Northwind Shop")), ["warn", "Needs its secret key before it works here", false]);
  });

  test("what it is, with its icon: an online service, a program on this computer, or a plugin's beside more", () => {
    assert.deepEqual(kindLine(row()), { icon: "terminal", text: "Program on this computer · npx -y @modelcontextprotocol/server-github" });
    assert.deepEqual(kindLine(linearRow()), { icon: "globe", text: "Online service · mcp.linear.app/mcp" });
    assert.deepEqual(kindLine(linearRow({ plugin: "sentry@m", pluginTitle: "Sentry tools", spec: { name: "sentry", url: "https://mcp.sentry.dev/" } })), { icon: "puzzle", text: "Comes with the Sentry tools plugin · mcp.sentry.dev" });
    assert.deepEqual(kindLine(linearRow({ plugin: "linear@m", pluginTitle: "Linear", pluginOnly: true })), { icon: "globe", text: "Online service · mcp.linear.app/mcp" }, "a plugin that brings it alone reads as the connector");
  });

  test("a letter tile; the count line at All chats and at a place; what a place changed, for its strip", () => {
    assert.deepEqual(["GitHub", "staging-db", "linear", "x", "Context7"].map(tileLetters), ["GH", "SD", "Li", "X", "Co"]);
    // (fails before: yes — the owner's of 12-10: GitHub's row said Gi, from its name, where Add connector and its setup
    // said GH, from its plugin's title)
    assert.deepEqual([
      connectorTile({ name: "github", plugin: "github@official", pluginTitle: "GitHub" }),
      connectorTile({ name: "sentry", plugin: "sentry@m", pluginTitle: "Sentry tools" }),
      connectorTile({ name: "fixture-notes", plugin: "fixture@acme", pluginTitle: "fixture" }),
      connectorTile({ name: "github" }),
    ], ["GH", "ST", "FN", "Gi"], "a plugin's own connector wears its title; another of a plugin, and one of yours, their names");
    const rows = [
      row({ name: "a", test: { ok: true, at: now, words: "2 tools" } }),
      linearRow({ signIn: { host: "mcp.linear.app", state: "asks", account: "main", accounts: [] } }),
      row({ name: "c", test: { ok: false, at: now, words: "refused" } }),
      row({ name: "d", on: false }),
      row({ name: "gone", spec: undefined, orphan: true, own: false, on: false }),
    ];
    assert.deepEqual(countWords(rows, null, now), [{ text: "4 connectors" }, { text: "1 needs you", cls: "warn" }, { text: "1 not working", cls: "bad" }]);
    assert.deepEqual(countWords(rows, "Northwind Shop", now), [{ text: "3 of 4 on in Northwind Shop" }]);
    assert.deepEqual(countWords([], null, now), []);
    assert.equal(changesWords([row({ own: true }), row({ name: "x", own: true }), row({ name: "y", own: false, switchedHere: true, on: false })], "project"), "2 connectors added for it and 1 switched off.");
    assert.equal(changesWords([row({ own: false, noteAt: "project" }), rows[4]], "project"), "1 with settings of its own and 1 switch left from a connector removed beneath.");
    assert.equal(changesWords([row({ own: false })], "project"), "Nothing changed for it yet.");
  });
});

describe("one place's list on the fake DOM", () => {
  // (fails before: yes — no list of MCP servers was drawn anywhere in the harness)
  test("empty for all chats: says so, offers Add connector, and says who gets these in its foot", async () => {
    const { el, calls } = listWith();
    assert.match(textOf(el), /Reading the connectors…/);
    await flush();
    assert.deepEqual(calls.map((c) => c.path), ["/mcp-servers?scope=all"]);
    assert.equal(textOf(allWith(el, "mcps-empty")[0]), "No connectors yet. Add connector finds services like GitHub and Linear, or sets one up by hand.");
    assert.ok(buttonsOf(el).some((b) => textOf(b) === "Add connector"));
    assert.equal(textOf(allWith(el, "mcps-foot")[0]), FOOT_WORDS);
  });

  // (fails before: yes — Product's redesign of 12-10: All chats with no connector said only that none was there)
  test("Library's first visit: All chats with no connector shows its block in place of the empty words, made once; its ways open Add connector on a service, Browse, Import and the form; a connector, or a place, shows none", async () => {
    const v = listWith({ welcome: true, reply: (p) => (p.startsWith("/mcp-servers/import") ? { sources: [] } : undefined) });
    await flush();
    const block = allWith(v.el, "cwel")[0];
    assert.ok(block, "the first visit's block");
    assert.deepEqual([allWith(v.el, "mcps-empty").length, v.welcomes.length, v.welcomes[0].o.scope], [0, 1, "all"], "in place of the empty words");
    await v.list.refresh();
    assert.deepEqual([allWith(v.el, "cwel")[0], v.welcomes.length], [block, 1], "the block that stood, made once");
    // Its ways: Add on a service opens Add connector started on it, Browse opens it on the whole list, then Import and the form.
    const linear = { name: "linear", title: "Linear" };
    v.welcomes[0].o.onAdd(linear);
    assert.deepEqual([v.picks.at(-1).scope, v.picks.at(-1).start], ["all", linear]);
    v.welcomes[0].o.onBrowse();
    assert.deepEqual([v.picks.length, "start" in v.picks.at(-1)], [2, false]);
    v.welcomes[0].o.onImport();
    v.welcomes[0].o.onManual();
    await flush();
    // (changed with the owner's of 12-10: Library redesign — mock 17: the hand-made form is "Set up a connector by hand")
    assert.deepEqual(v.dialogs.map((d) => d.title), ["Import from other apps", "Set up a connector by hand"]);
    // A connector added: its row, no block; none again, the block that stood.
    v.setAnswer(listOf({ servers: [row()] }));
    await v.list.refresh();
    assert.deepEqual([allWith(v.el, "cwel").length, allWith(v.el, "mcps-row").length], [0, 1]);
    v.setAnswer(listOf());
    await v.list.refresh();
    assert.equal(allWith(v.el, "cwel")[0], block);
    // A project with none: its empty words, no block.
    const at = listWith({ welcome: true, scope: "project:p1", answer: listOf({ scope: "project:p1", at: "project", label: "Lumen" }) });
    await flush();
    assert.deepEqual([at.welcomes.length, allWith(at.el, "cwel").length, textOf(allWith(at.el, "mcps-empty")[0])], [0, 0, "No connectors reach Lumen."]);
  });

  // (changed with the owner's of 12-10: Library redesign — a row is its letter tile, its name, one status line and
  // what it is, in the person's words; what it runs and its other lines are its details'; its name opens them, and a
  // row that does not work offers Details)
  test("a row: its tile, its name, one status line and what it is, a switch and ⋯; a failed one offers Details; a failed read offers Try again", async () => {
    const now = 1_758_000_100_000;
    const t = listWith({ answer: listOf({ servers: [row({ test: { ok: true, at: now, words: "2 tools: 1 only read" } }), row({ name: "fs", spec: { name: "fs", url: "https://fs.dev/mcp" }, kind: "http", test: { ok: false, at: now, words: "The server refused: 401. Check the Authorization header." } })] }) });
    const { el } = t;
    await flush();
    const rows = allWith(el, "mcps-row");
    assert.deepEqual(rows.map((r) => r.attrs["data-name"]), ["github", "fs"]);
    assert.deepEqual(rows.map((r) => allWith(r, "mcps-st")[0].attrs.class), ["mcps-st is-ok", "mcps-st is-bad"]);
    assert.equal(textOf(rows[0]), "Gi|github|Working| · 2 tools: 1 only read · tested just now|Program on this computer · npx -y @modelcontextprotocol/server-github");
    assert.equal(textOf(rows[1]), "Fs|fs|Failed| · The server refused: 401. Check the Authorization header.|Online service · fs.dev/mcp|Details");
    assert.equal(allWith(rows[0], "set-switch").length, 1);
    button(rows[1], "Details").dispatch("click");
    assert.deepEqual([t.sheets.length, t.sheets[0].label], [1, "fs details"]);
    assert.equal((await detailsOf(t, "github")).label, "github details", "its name opens them too");
    const failed = listWith({ reply: () => new Error("no archive: …") });
    await flush();
    assert.match(textOf(failed.el), /no archive: …\|Try again/);
  });

  // (fails before: yes, the name half — the switch was named "github on" whether it was on or off)
  test("the switch writes { enabled } to this place and says so; a refusal is said in its words", async () => {
    const { el, calls, toasts } = listWith({ answer: listOf({ servers: [row()] }) });
    await flush();
    const [sw] = allWith(el, "set-switch");
    assert.deepEqual([sw.attrs.role, sw.attrs["aria-label"], sw.attrs["aria-checked"]], ["switch", "Use github", "true"], "named for the server; on or off is its state");
    sw.dispatch("click");
    await flush();
    assert.deepEqual(calls.at(-1), { path: "/mcp-servers/all/github", method: "PUT", body: { enabled: false } });
    assert.deepEqual(toasts.at(-1), ["github off for all chats; from the next message", undefined]);
    const refusing = listWith({ answer: listOf({ servers: [row()] }), reply: (p, m) => (m === "PUT" ? new Error("this session is open for writing in another tab") : undefined) });
    await flush();
    allWith(refusing.el, "set-switch")[0].dispatch("click");
    await flush();
    assert.deepEqual(refusing.toasts.at(-1), ["this session is open for writing in another tab", "err"]);
  });

  // (changed with the owner's of 12-10: Library redesign — ⋯ keeps the everyday few: Test now, Details…, Edit…,
  // Remove…; how its tools load is its Details')
  test("⋯ on your own server: Test now, Details…, Edit…, Remove… — Remove asks first; on an inherited one: Test now, Details… and Edit for this place…, no Remove", async () => {
    const own = listWith({ answer: listOf({ servers: [row()] }) });
    await flush();
    allWith(own.el, "mcps-more")[0].dispatch("click");
    assert.deepEqual(own.menus[0].items.map((/** @type {any} */ i) => i.label || i.type), ["Test now", "Details…", "Edit…", "separator", "Remove…"]);
    own.menus[0].items.find((/** @type {any} */ i) => i.label === "Details…").onClick();
    assert.equal(own.sheets.at(-1)?.label, "github details");
    own.menus[0].items.find((/** @type {any} */ i) => i.label === "Remove…").onClick();
    await flush();
    assert.deepEqual([own.asks[0].title, own.asks[0].confirmLabel, own.asks[0].destructive], ["Remove github?", "Remove", true]);
    assert.match(own.asks[0].description, /^Chats lose its tools from their next message\. A project's or a chat's switch for it stays/);
    assert.deepEqual(own.calls.at(-1), { path: "/mcp-servers/all/github", method: "DELETE", body: undefined });
    assert.deepEqual(own.toasts.at(-1), ["github removed from all chats", undefined]);
    const kept = listWith({ answer: listOf({ servers: [row()] }), confirm: false });
    await flush();
    allWith(kept.el, "mcps-more")[0].dispatch("click");
    kept.menus[0].items.find((/** @type {any} */ i) => i.label === "Remove…").onClick();
    await flush();
    assert.equal(kept.calls.some((c) => c.method === "DELETE"), false, "No writes nothing");
    const chat = listWith({ scope: "chat:c1", at: "session", answer: listOf({ scope: "chat:c1", at: "session", label: "this chat", servers: [row({ own: false })] }) });
    await flush();
    allWith(chat.el, "mcps-more")[0].dispatch("click");
    assert.deepEqual(chat.menus[0].items.map((/** @type {any} */ i) => i.label), ["Test now", "Details…", "Edit for this chat…"]);
  });

  test("Test from ⋯ sends the row as listed, credentials as the placeholder, says what it found, and reads the list again", async () => {
    const { el, calls, toasts, menus } = listWith({ answer: listOf({ servers: [row()] }), reply: (p) => (p === "/mcp-servers/test" ? { ok: true, words: "2 tools: 1 only read" } : undefined) });
    await flush();
    allWith(el, "mcps-more")[0].dispatch("click");
    menus[0].items[0].onClick();
    await flush();
    assert.deepEqual(calls.at(-2), { path: "/mcp-servers/test", method: "POST", body: { scope: "all", server: row().spec } });
    assert.equal(calls.at(-1)?.path, "/mcp-servers?scope=all");
    assert.deepEqual(toasts.at(-1), ["github: 2 tools: 1 only read", ""]);
    // The untested row's own line offers it too.
    const line = listWith({ answer: listOf({ servers: [row()] }), reply: (p) => (p === "/mcp-servers/test" ? { ok: true, words: "2 tools" } : undefined) });
    await flush();
    button(allWith(line.el, "mcps-st")[0], "Test now").dispatch("click");
    await flush();
    assert.equal(line.calls.at(-2)?.path, "/mcp-servers/test");
  });

  // (changed with the owner's of 12-10: Library redesign — ↺ is ⋯'s Undo <place>'s changes to it; a removed server's
  // switch stands apart, under the rows; ⋯ says Details… where it said Always loaded)
  test("a chat's list: Add for this chat only, Undo this chat's changes to it in ⋯, Clear on an orphan, Back to what it inherits — each one call", async () => {
    const enc = encodeURIComponent("chat:c1");
    const { el, calls, toasts, asks, menus } = listWith({
      scope: "chat:c1",
      at: "session",
      answer: listOf({
        scope: "chat:c1",
        at: "session",
        label: "this chat",
        held: true,
        unread: [{ at: "project", errors: ['"plugins.mcp" names the server fs twice'] }],
        servers: [row({ own: false, on: false, switchedAt: "session", switchedHere: true }), row({ name: "gone", spec: undefined, orphan: true, on: false, switchedAt: "session", own: false })],
      }),
    });
    await flush();
    assert.match(textOf(el), /The list for this project is not read, so chats run without it: "plugins\.mcp" names the server fs twice/);
    assert.ok(buttonsOf(el).some((b) => textOf(b) === "Add for this chat only"));
    assert.deepEqual([allWith(el, "mcps-rows")[0].kids.length, allWith(el, "is-orphan").length], [1, 1], "the removed one's switch apart");
    allWith(el, "mcps-more")[0].dispatch("click");
    assert.deepEqual(menus[0].items.map((/** @type {any} */ i) => i.label || i.type), ["Test now", "Details…", "Edit for this chat…", "separator", "Undo this chat's changes to it"]);
    menus[0].items.at(-1).onClick();
    await flush();
    assert.deepEqual([calls.at(-1)?.path, calls.at(-1)?.method, toasts.at(-1)?.[0]], [`/mcp-servers/${enc}/github`, "DELETE", "github is back to what this chat inherits"]);
    button(el, "Clear").dispatch("click");
    await flush();
    assert.deepEqual([calls.at(-1)?.path, toasts.at(-1)?.[0]], [`/mcp-servers/${enc}/gone`, "The switch for gone is cleared"]);
    button(el, "Back to what this chat inherits").dispatch("click");
    await flush();
    assert.equal(asks.at(-1).title, "Back to what this chat inherits?");
    assert.deepEqual([calls.at(-1)?.path, calls.at(-1)?.method, toasts.at(-1)?.[0]], [`/mcp-servers/${enc}`, "DELETE", "This chat is back to what it inherits"]);
  });

  // (fails before: yes — the bug hunt of 12-10: a list the chats could not read said so and offered nothing but Back to
  // what it inherits, which lost the whole list)
  test("a list the chats cannot read: Take out what it cannot read… asks, takes it out where it is held, says what went, and reads again", async () => {
    const unread = [{ at: "space", errors: ['"plugins.mcp" names the server fs twice'], scope: "project:w1" }];
    const t = listWith({ scope: "project:p1", at: "project", answer: listOf({ scope: "project:p1", at: "project", label: "api", space: { id: "w1", name: "Work" }, unread }),
      reply: (p, m) => (m === "POST" && p.endsWith("/tidy") ? { dropped: [{ name: "fs", why: "named again later in the list, whose word is kept" }], unread: [], servers: [] } : undefined) });
    await flush();
    button(t.el, "Take out what it cannot read…").dispatch("click");
    await flush();
    assert.equal(t.asks.at(-1).title, "Take out what chats cannot read in the list for Work?");
    assert.deepEqual(t.calls.slice(-2).map((c) => [c.method, c.path]), [["POST", "/mcp-servers/project%3Aw1/tidy"], ["GET", "/mcp-servers?scope=project%3Ap1"]]);
    assert.deepEqual(t.toasts.at(-1), ["Taken out of the list for Work: fs; the rest runs from the next message", undefined]);
    const no = listWith({ scope: "project:p1", at: "project", answer: listOf({ scope: "project:p1", at: "project", label: "api", unread: [{ ...unread[0], at: "project", scope: "project:p1" }] }), confirm: false });
    await flush();
    button(no.el, "Take out what it cannot read…").dispatch("click");
    await flush();
    assert.equal(no.calls.some((c) => c.method === "POST"), false, "No writes nothing");
  });
});

/**
 * The list, its sheet opened by `words` — Add, or ⋯'s Edit… (changed with the owner's of 12-10: Library redesign — ⋯ says
 * Edit… and Edit for <place>…) —, and the sheet's parts. @param {Parameters<typeof listWith>[0]} o @param {string} words
 */
const sheetWith = async (o, words) => {
  const t = listWith(o);
  await flush();
  if (words === "Add") {
    button(t.el, (o?.at || "global") === "global" ? "Add connector" : `Add for ${o?.answer?.label} only`).dispatch("click");
    // For all chats or a project, Add opens the marketplaces' connectors first: the form is its "Not listed?" way.
    t.picks.at(-1)?.onManual();
  } else {
    allWith(t.el, "mcps-more")[0].dispatch("click");
    t.menus.at(-1).items.find((/** @type {any} */ i) => i.label === words).onClick();
  }
  const d = t.dialogs.at(-1);
  const body = d.body;
  const field = (/** @type {string} */ label) => labelled(body, label)[0];
  return { ...t, d, body, field, error: () => textOf(allWith(body, "mcps-error").find((e) => e.attrs.role === "alert")) };
};

describe("the sheet", () => {
  // (fails before: yes — a server was added by hand-written JSON in the dashboard only)
  test("HC-1: Add — a name and a command; Save waits for both in words, then writes one entry and says where it reaches", async () => {
    const s = await sheetWith({}, "Add");
    // (changed with the owner's of 12-10: Library redesign — mock 17: the form says what it takes, and For which place)
    assert.deepEqual([s.d.title, s.d.description, textOf(s.d.aside)], ["Set up a connector by hand", "Any MCP server: a program on this computer, or an online address.", "For|All chats"]);
    // Paste JSON first, the fields under it, what most servers need none of folded under More options, the foot last.
    assert.deepEqual(s.body.kids.map((/** @type {any} */ k) => k.attrs.class), ["mcps-callout", "mcps-paste-area", "mcps-fields", "mcps-fields", "mcps-fields", "mcps-warn", "mcps-options", "mcps-result", "mcps-error", "mcps-sheet-foot"]);
    assert.match(textOf(s.body), /^Has the server's page a JSON block for Claude Desktop, Cursor or VS Code\? Paste it and the form fills itself\.\|Paste JSON…\|/);
    assert.match(textOf(s.body), /\|Name\|How chats name it: a-z, 0-9 and -, up to 32 characters\.\|It's reached as\|A program on this computer\|An online address\|Command\|Arguments\|Keys and settings\|Add one\|Passed to the program as its environment\./);
    assert.equal(textOf(s.body.kids.at(-1)), `${TEST_SAYS.stdio}|Cancel|Test|Save`);
    // (fails before: yes — found in HS-7's drive: the sheet opened on its × button)
    assert.equal(s.field("Name").focused, true, "the name is where typing goes");
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.equal(s.error(), "Name it: a-z, 0-9 and -, up to 32 characters");
    s.field("Name").value = "Time";
    button(s.body, "Save").dispatch("click");
    assert.equal(s.error(), "A name is a-z, 0-9 and -, starting with a letter, up to 32 characters");
    s.field("Name").value = "time";
    button(s.body, "Save").dispatch("click");
    assert.equal(s.error(), "Say the command that starts it");
    s.field("Command").value = "uvx";
    s.field("Arguments").value = `mcp-server-time --local-timezone "Europe/London"`;
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual(s.calls.at(-1), { path: "/mcp-servers/all/time", method: "PUT", body: { name: "time", command: "uvx", args: ["mcp-server-time", "--local-timezone", "Europe/London"], load: "on-demand" } });
    assert.deepEqual(s.toasts.at(-1), ["time added for all chats; each chat has it from its next message", undefined]);
    assert.equal(s.d.closed, true);
  });

  test("HC-13: a key typed into the arguments asks to move it; saving anyway is allowed", async () => {
    const s = await sheetWith({}, "Add");
    s.field("Arguments").value = "--api-key sk-1234567890";
    s.field("Arguments").dispatch("input");
    // The sheet's last warning is the arguments' (the address's SSE note is the other).
    assert.equal(textOf(allWith(s.body, "mcps-warn").at(-1)), KEY_IN_ARGS);
    s.field("Arguments").value = "-y server";
    s.field("Arguments").dispatch("input");
    assert.equal(textOf(allWith(s.body, "mcps-warn").at(-1)), "");
  });

  test("HC-12: Edit — a kept credential shows as set; Save sends the placeholder for it, Replace sends the new value; a rename writes under the old name", async () => {
    const s = await sheetWith({ answer: listOf({ servers: [row()] }) }, "Edit…");
    assert.equal(s.d.title, "Edit github");
    const pairs = allWith(s.body, "mcps-pairs")[0];
    assert.match(textOf(pairs), /••••••••••\|Replace/);
    assert.equal(labelled(pairs, "Value of LOG_LEVEL")[0].value, "info");
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual(s.calls.at(-1)?.body.env, { GITHUB_TOKEN: SECRET_MARK, LOG_LEVEL: "info" });
    assert.deepEqual(s.toasts.at(-1), ["github changed for all chats; from the next message", undefined]);
    const r = await sheetWith({ answer: listOf({ servers: [row()] }) }, "Edit…");
    button(allWith(r.body, "mcps-pairs")[0], "Replace").dispatch("click");
    labelled(r.body, "New value")[0].value = "ghp_new";
    r.field("Name").value = "gh";
    button(r.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual([r.calls.at(-1)?.path, r.calls.at(-1)?.body.name, r.calls.at(-1)?.body.env.GITHUB_TOKEN], ["/mcp-servers/all/github", "gh", "ghp_new"]);
  });

  test("an inherited server edited for a chat: its name is fixed, the title says for whom, Test sends its kept name", async () => {
    const answer = listOf({ scope: "chat:c1", at: "session", label: "this chat", servers: [row({ own: false })] });
    const s = await sheetWith({ scope: "chat:c1", at: "session", answer, reply: (p) => (p === "/mcp-servers/test" ? { ok: true, words: "2 tools: 1 only read", tools: [{ name: "read_issue", readOnly: true }, { name: "create_issue", readOnly: false }] } : undefined) }, "Edit for this chat…");
    assert.equal(s.d.title, "Edit github for this chat");
    assert.equal("disabled" in s.field("Name").attrs, true);
    assert.match(textOf(s.body), /Inherited from all chats: Save keeps this as this chat's own server of the same name/);
    button(s.body, "Test").dispatch("click");
    await flush();
    assert.deepEqual([s.calls.at(-1)?.path, s.calls.at(-1)?.body.scope, s.calls.at(-1)?.body.server.name], ["/mcp-servers/test", "chat:c1", "github"]);
    const result = allWith(s.body, "mcps-result")[0];
    // (changed with the owner's of 12-10: Library redesign — mock 17: what the tools' look says, under them)
    assert.equal(textOf(result), "Connected · 2 tools: 1 only read|read_issue|create_issue|Dashed: only reads. Solid: may change things.");
    assert.deepEqual(allWith(result, "mcps-tool").map((t) => t.attrs.class), ["mcps-tool is-read", "mcps-tool"]);
  });

  // (fails before: yes — the result handed replaceChildren a null, which a page draws as the word "null")
  test("HC-8: a failed Test shows its words and the program's last lines", async () => {
    const s = await sheetWith({ answer: listOf({ servers: [row()] }), reply: (p) => (p === "/mcp-servers/test" ? { ok: false, words: "It started and ended (code 1) before it answered. Its last lines:", output: "Error: GITHUB_TOKEN is not set" } : undefined) }, "Edit…");
    button(s.body, "Test").dispatch("click");
    await flush();
    const result = allWith(s.body, "mcps-result")[0];
    assert.equal(result.classList.contains("is-bad"), true);
    assert.equal(textOf(result), "It started and ended (code 1) before it answered. Its last lines:|Error: GITHUB_TOKEN is not set");
  });

  // (fails before: yes — HC-142: the sheet said "The server refused: 401. Check the Authorization header.")
  test("HC-142: a Test that meets a sign-in says so, and where to sign in once it is saved", async () => {
    const s = await sheetWith({ answer: listOf({ servers: [linearRow()] }), reply: (p) => (p === "/mcp-servers/test" ? { ok: false, words: "It needs you to sign in", signIn: true } : undefined) }, "Edit…");
    button(s.body, "Test").dispatch("click");
    await flush();
    assert.equal(textOf(allWith(s.body, "mcps-result")[0]), `It needs you to sign in|${SIGN_IN_AFTER_SAVE}`);
  });

  test("HC-4, HC-5: Paste JSON with two servers fills the first, saves each on its own, and closes after the last; an SSE one is marked", async () => {
    const s = await sheetWith({}, "Add");
    const area = allWith(s.body, "mcps-paste-area")[0];
    assert.equal("hidden" in area.attrs, true);
    // (changed with the owner's of 12-10: Library redesign — mock 17: Paste JSON… is a button in the note on top)
    button(s.body, "Paste JSON…").dispatch("click");
    assert.equal("hidden" in area.attrs, false);
    assert.ok(textOf(area).includes(PASTE_MANY));
    allWith(s.body, "mcps-paste")[0].value = "not json";
    button(s.body, "Fill from JSON").dispatch("click");
    assert.match(textOf(allWith(s.body, "mcps-error")[0]), new RegExp(NOT_JSON));
    allWith(s.body, "mcps-paste")[0].value = JSON.stringify({ mcpServers: { time: { command: "uvx", args: ["mcp-server-time"] }, events: { type: "sse", url: "https://ev.dev/sse" } } });
    button(s.body, "Fill from JSON").dispatch("click");
    assert.deepEqual([s.field("Name").value, s.field("Command").value, s.field("Arguments").value], ["time", "uvx", "mcp-server-time"]);
    assert.match(textOf(allWith(s.body, "mcps-pick")[0]), /^2 servers in this JSON: each is tested and saved on its own\.\|time\|events$/);
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual([s.calls.at(-1)?.path, s.d.closed], ["/mcp-servers/all/time", false]);
    assert.deepEqual([s.field("Name").value, s.field("Address").value], ["events", "https://ev.dev/sse"], "the next one is in the sheet");
    assert.ok(textOf(s.body).includes(OLD_SSE), "the sheet says it is reached the SSE way");
    assert.match(textOf(allWith(s.body, "mcps-pick")[0]), /\|✓ time\|events$/);
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual([s.calls.at(-1)?.body, s.d.closed], [{ name: "events", url: "https://ev.dev/sse", type: "sse", load: "on-demand" }, true]);
  });

  test("an address: the command's fields hide, Save waits for http(s), headers are sent", async () => {
    const s = await sheetWith({}, "Add");
    // (changed with the owner's of 12-10: Library redesign — mock 17: "An online address"; Folder, which a program alone
    // takes, hides with the program's fields)
    button(s.body, "An online address").dispatch("click");
    assert.equal(allWith(s.body, "mcps-field").filter((/** @type {any} */ f) => "hidden" in f.attrs).map((/** @type {any} */ f) => textOf(f).split("|")[0]).join(), "Folder");
    const [stdio, http] = allWith(s.body, "mcps-fields").slice(1, 3);
    assert.deepEqual(["hidden" in stdio.attrs, "hidden" in http.attrs], [true, false]);
    s.field("Name").value = "api";
    s.field("Address").value = "mcp.dev";
    button(s.body, "Save").dispatch("click");
    assert.equal(s.error(), "Say its address: http:// or https://");
    s.field("Address").value = "https://mcp.dev/mcp";
    button(allWith(s.body, "mcps-pairs")[1], "Add header").dispatch("click");
    const headers = allWith(s.body, "mcps-pairs")[1];
    labelled(headers, "Header name")[0].value = "Authorization";
    labelled(headers, "Value of the new header")[0].value = "Bearer k";
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual(s.calls.at(-1)?.body, { name: "api", url: "https://mcp.dev/mcp", headers: { Authorization: "Bearer k" }, load: "on-demand" });
  });

  // (fails before: yes — every row's name box was "Name", the sheet's own name box's word, and a new row's value
  // stayed "Value of the new one")
  test("a screen reader tells an env row from a header row and from the sheet's Name; a new row's value takes the name typed", async () => {
    const s = await sheetWith({}, "Add");
    const [env] = allWith(s.body, "mcps-pairs");
    // (changed with the owner's of 12-10: Library redesign — mock 17: Keys and settings' Add one)
    button(env, "Add one").dispatch("click");
    assert.equal(labelled(s.body, "Name").length, 1, "the server's own name alone");
    const key = labelled(env, "Variable name")[0];
    assert.ok(labelled(env, "Value of the new variable")[0]);
    key.value = "LOG_LEVEL";
    key.dispatch("input");
    assert.ok(labelled(env, "Value of LOG_LEVEL")[0]);
  });
});

// The owner's 10-26 decision: a server's tools load on demand for Filament's own agent — each request carries their
// names, one is loaded when the agent needs it — unless it is marked to load always, in the sheet or from ⋯.
describe("how a server's tools load (load: on-demand | core)", () => {
  const word = (/** @type {"on-demand" | "core"} */ id) => LOAD_WORDS[id].name.toLowerCase();
  const project = (/** @type {any[]} */ servers) => listOf({ scope: "project:p1", at: "project", label: "this project", servers });
  const enc = encodeURIComponent("project:p1");
  /** The sheet's Tools choice: its group and its two buttons, On demand first. @param {any} body */
  const toolsIn = (body) => {
    const group = labelled(body, "Tools")[0];
    return { group, onDemand: buttonsOf(group)[0], always: buttonsOf(group)[1], checked: () => buttonsOf(group).map((b) => b.attrs["aria-checked"]) };
  };

  // (fails before: yes — every server's tools rode every request whole, and nothing said or chose otherwise)
  // (changed with the owner's of 12-10: Library redesign — the chip names whom it reaches)
  test("the words: on demand where a row says nothing; always loaded a chip, blue where this place picked it; a pick here a line", () => {
    const now = 1_758_000_100_000;
    const always = "Always loaded for Filament's agent";
    assert.deepEqual([loadOf(row()), loadOf(row({ load: "core" })), loadOf(), DEFAULT_LOAD], ["on-demand", "core", "on-demand", "on-demand"]);
    assert.equal(loadChipOf(row()), null, "on demand, most servers, says nothing");
    assert.deepEqual(loadChipOf(row({ load: "core", loadHere: true })), { words: always, here: false }, "a server this place holds: its own blue chip says whose");
    assert.deepEqual(loadChipOf(row({ own: false, load: "core" })), { words: always, here: false }, "as it inherits");
    assert.deepEqual(loadChipOf(row({ own: false, load: "core", loadHere: true })), { words: always, here: true });
    assert.equal(loadChipOf(row({ spec: undefined, orphan: true, load: "core" })), null);
    const picked = (/** @type {"on-demand" | "core"} */ load) => rowLines(row({ own: false, load, loadHere: true }), "project", now).map((l) => l.text);
    assert.deepEqual(picked("core"), ["Always loaded: picked for this project", "Not tested since Filament started"]);
    assert.deepEqual(picked("on-demand"), ["On demand: picked for this project", "Not tested since Filament started"]);
    assert.deepEqual(rowLines(row({ load: "core", loadHere: true }), "global", now).map((l) => l.text), ["Not tested since Filament started"], "a server this place holds carries its load on itself");
    // Each choice says its trade in plain words, and the sheet says whom it reaches.
    assert.match(LOAD_WORDS["on-demand"].line, /only the tools' names.*fewer tokens/);
    assert.match(LOAD_WORDS.core.line, /every tool in full.*thousands of tokens/);
    // Two sentences: after a colon, the engines would read as Filament's own agent's name.
    assert.equal(LOAD_FOR, "For Filament's own agent. Claude Code, Codex and Cursor load tools their own way.");
  });

  // (fails before: yes — a load picked read "MCP server fx on", and a load changed on a server "MCP server fx changed")
  test("a chat's change row says how its tools load, in the list's own words", () => {
    const w = (/** @type {any} */ to, /** @type {any} */ from) => settingChangeWords("plugins.mcp", to, from);
    const fx = { name: "fx", command: "node", args: ["fx.mjs"] };
    assert.equal(w([{ name: "fx", load: "core" }], []), `Connector fx ${word("core")}`);
    assert.equal(w([{ name: "fx", enabled: false, load: "core" }], []), `Connector fx off, ${word("core")}`);
    assert.equal(w([{ name: "fx", account: "work", load: "on-demand" }], []), `Connector fx signs in as work, ${word("on-demand")}`);
    assert.equal(w([{ ...fx, load: "core" }], [fx]), `Connector fx ${word("core")}`);
    assert.equal(w([fx], [{ ...fx, load: "core" }]), `Connector fx ${word("on-demand")}`, "a server that names none loads on demand");
    assert.equal(w([{ ...fx, load: "core" }], []), `Connector fx added, ${word("core")}`);
    assert.equal(w([{ name: "fx", enabled: false }], [{ name: "fx", enabled: false, load: "core" }]), "Connector fx loads as it inherits");
    assert.equal(w([], [{ name: "fx", load: "core" }]), "Connector fx: inherits again");
    assert.equal(w([{ name: "fx" }], []), "Connector fx on", "a pick that names nothing, as before");
  });

  // (fails before: yes — a row said nothing of how its tools load, and ↺ stood for a switch or an account alone)
  // (changed with the owner's of 12-10: Library redesign — the chip after the name, whom it reaches in its words; ↺ is
  // ⋯'s Undo <place>'s changes to it)
  test("a row: the chip after its name, only where its tools are always loaded; a pick here is blue, and ⋯'s Undo takes it back", async () => {
    const t = listWith({ answer: listOf({ servers: [row({ load: "core", loadHere: true }), row({ name: "time", spec: { name: "time", command: "uvx", args: ["mcp-server-time"] } })] }) });
    await flush();
    const [gh, time] = allWith(t.el, "mcps-row");
    assert.equal(textOf(gh), "Gi|github|Always loaded for Filament's agent|Not tested since Filament started| · |Test now|Program on this computer · npx -y @modelcontextprotocol/server-github");
    assert.equal(textOf(time), "Ti|time|Not tested since Filament started| · |Test now|Program on this computer · uvx mcp-server-time", "on demand says nothing");
    const [chip] = allWith(gh, "mcps-chip");
    assert.deepEqual([chip.attrs.class, chip.attrs.title], ["mcps-chip", LOAD_WORDS.core.line], "grey, the trade in its title");
    allWith(gh, "mcps-more")[0].dispatch("click");
    assert.equal(t.menus.at(-1).items.some((/** @type {any} */ i) => /^Undo/.test(i.label || "")), false, "no Undo on a server this place holds: the call would remove it");
    const p = listWith({ scope: "project:p1", at: "project", answer: project([row({ own: false, load: "core", loadHere: true })]), reply: (path, m) => (m === "DELETE" ? project([row({ own: false })]) : undefined) });
    await flush();
    const [inherited] = allWith(p.el, "mcps-row");
    assert.equal(allWith(inherited, "mcps-chip")[0].attrs.class, "mcps-chip is-here");
    allWith(p.el, "mcps-more")[0].dispatch("click");
    p.menus.at(-1).items.find((/** @type {any} */ i) => i.label === "Undo this project's changes to it").onClick();
    await flush();
    assert.deepEqual([p.calls.at(-1)?.path, p.calls.at(-1)?.method, p.toasts.at(-1)?.[0]], [`/mcp-servers/${enc}/github`, "DELETE", "github is back to what this project inherits"]);
    assert.equal(allWith(p.el, "mcps-chip").length, 0, "the list is the answer's: on demand, as it inherits");
  });

  // (fails before: yes — ⋯ had no word on how a server's tools load)
  // (changed with the owner's of 12-10: Library redesign — ⋯'s Always loaded is the Details' Tools for Filament's agent,
  // On demand or Always loaded, with this place's pick marked and its Reset; the row's chip after its tile and name)
  test("Details' Tools for Filament's agent: the row's load chosen; pressed, it writes { load } at this place and says so; an inherited one's is this place's pick, with Reset", async () => {
    /** The load your defaults keep, as the last write left it. @type {string | undefined} */
    let kept;
    const t = listWith({ reply: (path, m, b) => {
      if (m === "PUT") kept = b.load;
      return listOf({ servers: [row(kept ? { load: kept } : {})] });
    } });
    await flush();
    const s = await detailsOf(t);
    const choice = () => {
      const group = labelled(s.body, "Tools for Filament's agent")[0];
      return { group, onDemand: buttonsOf(group)[0], always: buttonsOf(group)[1], checked: () => buttonsOf(group).map((b) => b.attrs["aria-checked"]) };
    };
    assert.deepEqual([choice().group.attrs.role, choice().checked(), textOf(choice().always)], ["radiogroup", ["true", "false"], LOAD_WORDS.core.name]);
    assert.ok(textOf(partOf(s, "settings")).includes(LOAD_FOR), "whom it reaches said under it");
    choice().onDemand.dispatch("click");
    await flush();
    assert.equal(t.calls.some((c) => c.method === "PUT"), false, "the one chosen writes nothing");
    choice().always.dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.method === "PUT").at(-1), { path: "/mcp-servers/all/github", method: "PUT", body: { load: "core" } });
    assert.deepEqual(t.toasts.at(-1), ["github: always loaded for all chats; from the next message", undefined]);
    assert.match(textOf(t.el), /^Gi\|github\|Always loaded for Filament's agent\|/, "the list read again");
    assert.deepEqual(choice().checked(), ["false", "true"]);
    assert.equal(allWith(partOf(s, "settings"), "mcps-chip").length, 0, "a server this place holds carries its load on itself: no pick to mark");
    choice().onDemand.dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.method === "PUT").at(-1)?.body, { load: "on-demand" });
    assert.deepEqual(t.toasts.at(-1), ["github: on demand for all chats; from the next message", undefined]);
    // An inherited one: this place's pick, marked, and its Reset takes it back alone.
    let picked = true;
    const p = listWith({ scope: "project:p1", at: "project", reply: (path, m, b) => {
      if (m === "PUT" && b.load === "on-demand") return new Error("this project is open for writing in another tab");
      if (m === "PUT") picked = false;
      return project([row({ own: false, ...(picked ? { load: "core", loadHere: true } : {}) })]);
    } });
    await flush();
    const ps = await detailsOf(p);
    const settings = partOf(ps, "settings");
    assert.match(textOf(settings), /Tools for Filament's agent\|On demand\|Always loaded\|picked for this project\|Reset/);
    buttonsOf(labelled(ps.body, "Tools for Filament's agent")[0])[0].dispatch("click");
    await flush();
    assert.deepEqual(p.calls.at(-1), { path: `/mcp-servers/${enc}/github`, method: "PUT", body: { load: "on-demand" } });
    assert.deepEqual(p.toasts.at(-1), ["this project is open for writing in another tab", "err"], "a refusal, in its words");
    button(partOf(ps, "settings"), "Reset").dispatch("click");
    await flush();
    assert.deepEqual(p.calls.filter((c) => c.method === "PUT").at(-1), { path: `/mcp-servers/${enc}/github`, method: "PUT", body: { load: null } });
    assert.deepEqual(p.toasts.at(-1), ["github's tools load for this project as it inherits; from the next message", undefined]);
    assert.doesNotMatch(textOf(partOf(ps, "settings")), /picked for|Reset/, "drawn from the answer: as it inherits");
  });

  // (fails before: yes — the sheet had no word on how the tools load)
  test("the sheet: Tools after how it is reached — On demand first and chosen, its line and whom it reaches under it; Save sends the choice, Test none", async () => {
    const s = await sheetWith({ reply: (p) => (p === "/mcp-servers/test" ? { ok: true, words: "1 tool: 1 only read" } : undefined) }, "Add");
    const { group, onDemand, always, checked } = toolsIn(s.body);
    assert.equal(group.attrs.role, "radiogroup");
    assert.deepEqual([onDemand, always].map((b) => [textOf(b), b.attrs.role, b.attrs["aria-checked"], b.attrs.tabindex, b.attrs.title]), [
      ["On demand", "radio", "true", "0", LOAD_WORDS["on-demand"].line],
      ["Always loaded", "radio", "false", "-1", LOAD_WORDS.core.line],
    ], "each button's title is its own line, to compare without choosing");
    const field = allWith(s.body, "mcps-load-field")[0];
    // (changed with the owner's of 12-10: Library redesign — mock 17: under More options, after the folder and the time
    // limits, named for whom it is; folded where nothing there is set)
    assert.equal(textOf(field), `Tools for Filament's agent|On demand|Always loaded|${LOAD_WORDS["on-demand"].line} ${LOAD_FOR}`);
    const options = allWith(s.body, "mcps-options")[0];
    assert.deepEqual([options.tag, options.kids.map((/** @type {any} */ k) => k.attrs.class), textOf(options.kids[1]).split("|")[0], "open" in options.attrs],
      ["details", ["mcps-options-head", "mcps-fields", "mcps-fields mcps-load-field"], "Folder", false]);
    always.dispatch("click");
    assert.deepEqual([checked(), always.classList.contains("on"), onDemand.classList.contains("on")], [["false", "true"], true, false]);
    assert.equal(textOf(field), `Tools for Filament's agent|On demand|Always loaded|${LOAD_WORDS.core.line} ${LOAD_FOR}`, "the chosen one's line");
    // One Tab stop: the arrows move the choice, and the focus with it.
    group.dispatch("keydown", { key: "ArrowLeft" });
    assert.deepEqual([checked(), onDemand.attrs.tabindex, always.attrs.tabindex, onDemand.focused], [["true", "false"], "0", "-1", true]);
    group.dispatch("keydown", { key: "ArrowDown" });
    assert.deepEqual([checked(), always.focused], [["false", "true"], true]);
    group.dispatch("keydown", { key: "Tab" });
    assert.deepEqual(checked(), ["false", "true"], "any other key leaves it");
    s.field("Name").value = "time";
    s.field("Command").value = "uvx";
    button(s.body, "Test").dispatch("click");
    await flush();
    assert.deepEqual([s.calls.at(-1)?.path, "load" in s.calls.at(-1)?.body.server], ["/mcp-servers/test", false], "Test only connects");
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual(s.calls.at(-1), { path: "/mcp-servers/all/time", method: "PUT", body: { name: "time", command: "uvx", load: "core" } });
  });

  test("Edit opens on the row's load and Save keeps what it shows; an inherited one edited for a chat opens on what it loads there", async () => {
    const s = await sheetWith({ answer: listOf({ servers: [row({ load: "core" })] }) }, "Edit…");
    assert.deepEqual(toolsIn(s.body).checked(), ["false", "true"]);
    // (fails before: yes — the Library redesign folds More options: one with a pick there opens on it, not hidden)
    assert.equal("open" in allWith(s.body, "mcps-options")[0].attrs, true, "its pick under More options, shown");
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.equal(s.calls.at(-1)?.body.load, "core");
    const c = await sheetWith({ scope: "chat:c1", at: "session", answer: listOf({ scope: "chat:c1", at: "session", label: "this chat", servers: [row({ own: false, load: "core", loadHere: true })] }) }, "Edit for this chat…");
    const tools = toolsIn(c.body);
    assert.deepEqual(tools.checked(), ["false", "true"]);
    tools.onDemand.dispatch("click");
    button(c.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual([c.calls.at(-1)?.path, c.calls.at(-1)?.body.load], [`/mcp-servers/${encodeURIComponent("chat:c1")}/github`, "on-demand"]);
  });

  test("Paste JSON keeps the choice made; after a Save, the next pasted server starts on demand however the last was saved", async () => {
    const s = await sheetWith({}, "Add");
    toolsIn(s.body).always.dispatch("click");
    button(s.body, "Paste JSON…").dispatch("click");
    allWith(s.body, "mcps-paste")[0].value = JSON.stringify({ mcpServers: { github: { command: "npx", args: ["-y", "gh"] }, time: { command: "uvx", args: ["mcp-server-time"] } } });
    button(s.body, "Fill from JSON").dispatch("click");
    assert.deepEqual([s.field("Name").value, toolsIn(s.body).checked()], ["github", ["false", "true"]], "the JSON says nothing of it");
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual([s.calls.at(-1)?.body.name, s.calls.at(-1)?.body.load], ["github", "core"]);
    assert.deepEqual([s.field("Name").value, toolsIn(s.body).checked()], ["time", ["true", "false"]]);
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual([s.calls.at(-1)?.body.name, s.calls.at(-1)?.body.load, s.d.closed], ["time", "on-demand", true]);
  });

  // (fails before: yes — s6 g-client: a server had no time limits of its own, and a sheet had no place to say one)
  test("Time limits: empty is Filament's own and sends nothing; a typed one is sent; one emptied is taken away; one that is no time waits in words", async () => {
    const s = await sheetWith({}, "Add");
    s.field("Name").value = "slow";
    s.field("Command").value = "slow-server";
    assert.deepEqual([s.field("Seconds it may take to start").attrs.placeholder, s.field("Seconds a call may take").attrs.placeholder], ["15", "none"]);
    assert.ok(textOf(s.body).includes(CLOCKS_HINT));
    s.field("Seconds a call may take").value = "abc";
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.equal(s.error(), "A call: a number of seconds above 0, 86,400 at most, or empty for Filament's own");
    s.field("Seconds a call may take").value = "600";
    button(s.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual(s.calls.at(-1)?.body, { name: "slow", command: "slow-server", toolTimeoutSec: 600, load: "on-demand" });
    const e = await sheetWith({ answer: listOf({ servers: [row({ spec: { name: "github", command: "npx", startupTimeoutSec: 45, toolTimeoutSec: 600 } })] }) }, "Edit…");
    assert.deepEqual([e.field("Seconds it may take to start").value, e.field("Seconds a call may take").value], ["45", "600"]);
    assert.deepEqual(["open" in allWith(s.body, "mcps-options")[0].attrs, "open" in allWith(e.body, "mcps-options")[0].attrs], [false, true], "More options open on what is set there");
    e.field("Seconds a call may take").value = "";
    button(e.body, "Save").dispatch("click");
    await flush();
    assert.deepEqual(e.calls.at(-1)?.body, { name: "github", command: "npx", startupTimeoutSec: 45, toolTimeoutSec: null, load: "on-demand" });
    assert.equal(clocksWords({ startupTimeoutSec: 45, toolTimeoutSec: 600 }), "Time limits: 45 s to start, 600 s a call");
    assert.ok(rowLines(row({ spec: { name: "github", command: "npx", toolTimeoutSec: 600 } }), "global", Date.now()).some((l) => l.text === "Time limits: 600 s a call"));
    assert.ok(!rowLines(row(), "global", Date.now()).some((l) => /Time limits/.test(l.text)), "a server on Filament's own says nothing of them");
  });
});

describe("Import from other apps (HS-6, HS-D75)", () => {
  /** What the server's scan answers: Claude Desktop's file with four servers, Cursor's not read, Codex's not there. */
  const scan = () => ({
    scope: "all",
    label: "all chats",
    sources: [
      { id: "claude-desktop", label: "Claude Desktop", path: "C:\\Users\\me\\AppData\\Roaming\\Claude\\claude_desktop_config.json", state: "found", servers: [
        { from: "Brave Search", name: "brave-search", kind: "stdio", spec: { name: "brave-search", command: "npx", args: ["-y", "brave"], env: { BRAVE_API_KEY: SECRET_MARK } }, mark: "new", notes: ["Off in its app: it comes in off"] },
        { from: "notes", name: "notes", kind: "stdio", spec: { name: "notes", command: "node", args: ["notes.js"] }, mark: "taken", yours: "notes", notes: [] },
        { from: "gh", name: "gh", kind: "stdio", spec: { name: "gh", command: "npx" }, mark: "same", yours: "github", notes: ["Off in its app: it comes in off"] },
        { from: "filament", name: "filament", kind: "stdio", spec: { name: "filament", command: "npx" }, mark: "own", notes: [] },
      ] },
      { id: "cursor", label: "Cursor", path: "C:\\Users\\me\\.cursor\\mcp.json", state: "unreadable", why: "it is not JSON (Unexpected token)", servers: [] },
      { id: "codex", label: "Codex", path: "C:\\Users\\me\\.codex\\config.toml", state: "missing", servers: [] },
    ],
  });

  // (fails before: yes — HC-79: there was no import)
  test("only where the page asks for it; the sheet lists each app's file and its servers, ticks where one can be added", async () => {
    const plain = listWith();
    await flush();
    assert.ok(!buttonsOf(plain.el).some((b) => textOf(b) === "Import from other apps…"), "a chat's own list has none");
    const t = listWith({ imports: true, reply: (path) => (path.startsWith("/mcp-servers/import") ? scan() : undefined) });
    await flush();
    button(t.el, "Import from other apps…").dispatch("click");
    await flush();
    assert.equal(t.calls.at(-1)?.path, "/mcp-servers/import?scope=all");
    const d = t.dialogs[0];
    assert.deepEqual([d.title, d.description], ["Import from other apps", "Into all chats · each chat has them from its next message"]);
    // (changed with the owner's of 12-10: Library redesign — mock 18: each app's name, what it holds and its file on one
    // line; a row says what it is as the list's rows do, New marks one that would come in, and Add counts what it adds)
    assert.equal(textOf(d.body.kids[0]), "Read just now from each app's settings file, and read again when you add, so a key in them never passes through this page.");
    const apps = allWith(d.body, "mcps-imp-head").map(textOf);
    assert.deepEqual(apps, [
      "Claude Desktop|4 connectors|C:\\Users\\me\\AppData\\Roaming\\Claude\\claude_desktop_config.json",
      "Cursor|Not read: it is not JSON (Unexpected token)|C:\\Users\\me\\.cursor\\mcp.json",
      "Codex|Not on this computer|C:\\Users\\me\\.codex\\config.toml",
    ]);
    const rows = allWith(d.body, "mcps-row").map(textOf);
    // A note says how a server comes in, so one that does not come in has none (HC-141, found in HS-6's drive).
    assert.deepEqual(rows, [
      "brave-search|New|Program · npx -y brave|Named Brave Search in Claude Desktop|Off in its app: it comes in off",
      "notes|Program · node notes.js|Would replace your notes for all chats",
      "gh|Program · npx|Already yours, as github",
      "filament|Program · npx|Filament's own server: every chat has it",
    ]);
    assert.equal(runsWords({ spec: { url: "https://mcp.notion.com/mcp" } }), "Online · mcp.notion.com");
    assert.deepEqual([labelled(d.body, "Add brave-search")[0].attrs.checked, labelled(d.body, "Add notes")[0].attrs.checked], ["", undefined], "a new one ticked, one replacing yours not");
    assert.equal(labelled(d.body, "Add gh").length + labelled(d.body, "Add Filament").length, 0, "nothing to add for the same or Filament's own");
    assert.ok(!textOf(d.body).includes("BRAVE_API_KEY"), "no environment shown, no value");
    assert.match(textOf(d.body), /\|1 to add\|Cancel\|Add 1$/);
  });

  // (fails before: yes — HC-129, HC-132, HC-134)
  test("Add sends the picks alone; the list takes the answer; a pick gone from its file is said", async () => {
    const t = listWith({
      imports: true,
      reply: (path, method) => (path.startsWith("/mcp-servers/import") ? (method === "POST" ? { ...listOf({ servers: [row({ name: "brave-search" })] }), added: ["brave-search"], gone: ["Claude Desktop's notes"], failed: [] } : scan()) : undefined),
    });
    await flush();
    button(t.el, "Import from other apps…").dispatch("click");
    await flush();
    const d = t.dialogs[0];
    labelled(d.body, "Add notes")[0].dispatch("change", { target: { checked: true } });
    assert.match(textOf(d.body), /2 to add/);
    button(d.body, "Add 2").dispatch("click");
    await flush();
    const post = t.calls.find((c) => c.method === "POST");
    assert.deepEqual(post, { path: "/mcp-servers/import", method: "POST", body: { scope: "all", picks: [{ source: "claude-desktop", name: "brave-search" }, { source: "claude-desktop", name: "notes" }] } });
    assert.equal(d.closed, true);
    assert.deepEqual(t.toasts, [["Added brave-search for all chats; each chat has it from its next message", undefined], ["Not added: Claude Desktop's notes left its file", "err"]]);
    assert.deepEqual(allWith(t.el, "mcps-name").map(textOf), ["brave-search"], "the list is the answer's");
  });

  // (fails before: yes — HC-141, found in HS-6's drive: five servers added, and the toast said each chat "has it")
  test("several added: the toast says each chat has them", async () => {
    const t = listWith({
      imports: true,
      reply: (path, method) => (path.startsWith("/mcp-servers/import") ? (method === "POST" ? { ...listOf({ servers: [row({ name: "brave-search" }), row({ name: "notes" })] }), added: ["brave-search", "notes"], gone: [], failed: [] } : scan()) : undefined),
    });
    await flush();
    button(t.el, "Import from other apps…").dispatch("click");
    await flush();
    const d = t.dialogs[0];
    labelled(d.body, "Add notes")[0].dispatch("change", { target: { checked: true } });
    button(d.body, "Add 2").dispatch("click");
    await flush();
    assert.deepEqual(t.toasts, [["Added brave-search, notes for all chats; each chat has them from its next message", undefined]]);
  });
});

describe("signing in to a remote server (HS-7)", () => {
  const HOST = "mcp.linear.app";
  const PAGE = "https://mcp.linear.app/authorize?client_id=c&state=s";

  // (fails before: yes — a row said nothing of a sign-in)
  test("HS-D83, HS-D91: what a row says of its sign-in, and when it offers one — never for a server with its own Authorization", () => {
    const now = 1_758_000_100_000;
    assert.deepEqual(signInLine(linearRow({ signIn: { state: "in", host: HOST } })), { text: "Signed in on mcp.linear.app" });
    assert.deepEqual(signInLine(linearRow({ signIn: { state: "ended", host: HOST, why: "invalid_grant" } })), { text: "Signed out by mcp.linear.app: sign in again", bad: true, title: "invalid_grant" });
    assert.deepEqual(signInLine(linearRow({ signIn: { state: "waiting", host: HOST, id: "i", page: PAGE } })), { text: "Sign in on mcp.linear.app's page… This waits until you do, or press Cancel" });
    assert.deepEqual(signInLine(linearRow({ signIn: { state: "asks", host: HOST } })), { text: "Needs you to sign in", bad: true });
    const tested = linearRow({ signIn: { state: "asks", host: HOST }, test: { ok: false, at: now, words: "It needs you to sign in", signIn: true } });
    assert.equal(signInLine(tested), null, "the test's line says it once");
    assert.deepEqual(rowLines(tested, "global", now), [{ text: "It needs you to sign in", bad: true }]);
    assert.deepEqual(rowLines(linearRow({ signIn: { state: "in", host: HOST } }), "global", now).map((l) => l.text), ["Signed in on mcp.linear.app", "Not tested since Filament started"]);
    // (fails before: yes — found in HS-7's drive: the waiting row said "It needs you to sign in" under its wait, in red)
    const waits = linearRow({ signIn: { state: "waiting", host: HOST, id: "i", page: PAGE }, test: { ok: false, at: now, words: "It needs you to sign in", signIn: true } });
    assert.deepEqual(rowLines(waits, "global", now).map((l) => l.text), ["Sign in on mcp.linear.app's page… This waits until you do, or press Cancel"]);
    assert.deepEqual(signInOf(tested), { can: true, st: "asks", asks: true, refused: false });
    assert.deepEqual(signInOf(linearRow()), { can: true, st: "", asks: false, refused: false });
    assert.deepEqual(signInOf(linearRow({ signIn: { state: "ended", host: HOST } })).asks, true);
    assert.deepEqual(signInOf(linearRow({ spec: { name: "linear", url: "https://x.dev/mcp", headers: { authorization: SECRET_MARK } }, test: { ok: false, signIn: true } })), { can: false, st: "", asks: false, refused: false });
    assert.equal(signInOf(row()).can, false, "a command is never signed in");
  });

  // (fails before: yes — no Sign in anywhere)
  // (changed with the owner's of 12-10: Library redesign — the wait is the row's one status line, its dot that line's)
  test("a shared wait cannot test a namesake at another address, even on the same host", async () => {
    const other = linearRow({ spec: { name: "linear", url: "https://mcp.linear.app/elsewhere" } });
    const t = listWith({
      answer: listOf({ servers: [linearRow({ name: "alias", signIn: { state: "waiting", id: "shared", page: PAGE, host: HOST } }), other] }),
      reply: (p) => p.endsWith("/shared") ? { status: "done", name: "linear", host: HOST } : undefined,
    });
    await flush();
    t.setAnswer(listOf({ servers: [other] }));
    await t.tick();
    assert.equal(t.calls.some((c) => c.path.endsWith("/test")), false);
  });

  test("a shared wait names the connector that started a failed sign-in", async () => {
    const t = listWith({
      answer: listOf({ servers: ["alias", "linear"].map((name) => linearRow({ name, signIn: { state: "waiting", id: "shared", page: PAGE, host: HOST } })) }),
      reply: (p) => p.endsWith("/shared") ? { status: "failed", name: "linear", words: "cancelled" } : undefined,
    });
    await flush();
    await t.tick();
    assert.deepEqual(t.toasts, [["linear's sign-in did not finish: cancelled", "err"]]);
  });

  test("a shared wait tests the connector named by the browser result, not the first alias drawn", async () => {
    const rows = (/** @type {any} */ signIn) => listOf({ servers: ["alias", "linear"].map((name) => linearRow({ name, spec: { name, url: "https://mcp.linear.app/mcp" }, signIn })) });
    const t = listWith({ answer: rows({ state: "waiting", id: "shared", page: PAGE, host: HOST }),
      reply: (p) => p.endsWith("/shared") ? { status: "done", name: "linear", host: HOST } : p.endsWith("/test") ? { ok: true, words: "tested" } : undefined });
    await flush();
    t.setAnswer(rows({ state: "in", host: HOST }));
    await t.tick();
    assert.deepEqual(t.calls.filter((c) => c.path.endsWith("/test")).map((c) => c.body.server.name), ["linear"]);
  });

  test("HC-143: Sign in on the row opens the server's page, the row waits with Open it again and Cancel, and is looked at until it ends; done says so and tests it", async () => {
    let status = "waiting";
    const t = listWith({
      answer: listOf({ servers: [linearRow({ signIn: { state: "asks", host: HOST } })] }),
      reply: (p, m) => {
        if (p === "/mcp-servers/sign-in" && m === "POST") return { id: "id1", url: PAGE, host: HOST };
        if (p === "/mcp-servers/sign-in/id1") return { status, words: status === "done" ? `Signed in on ${HOST}` : "", name: "linear", host: HOST };
        if (p === "/mcp-servers/test") return { ok: true, words: "1 tool: 1 only read" };
        return undefined;
      },
    });
    await flush();
    t.setAnswer(listOf({ servers: [linearRow({ signIn: { state: "waiting", host: HOST, id: "id1", page: PAGE } })] }));
    button(t.el, "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.find((c) => c.path === "/mcp-servers/sign-in"), { path: "/mcp-servers/sign-in", method: "POST", body: { scope: "all", name: "linear" } });
    assert.deepEqual(t.opened, [PAGE]);
    assert.match(textOf(t.el), /Signing in\| on mcp\.linear\.app's page: this waits until you do, or press Cancel/);
    assert.equal(allWith(t.el, "mcps-st")[0].attrs.class, "mcps-st is-wait", "the line says it is under way");
    assert.equal(t.timers.length, 1, "one look waits, however many paints there were");
    await t.tick();
    assert.equal(t.timers.length, 1, "still waiting: looked at again");
    button(t.el, "Open it again").dispatch("click");
    assert.deepEqual(t.opened, [PAGE, PAGE]);
    status = "done";
    t.setAnswer(listOf({ servers: [linearRow({ signIn: { state: "in", host: HOST } })] }));
    await t.tick();
    assert.deepEqual(t.toasts.slice(-2), [[`Signed in to linear on ${HOST}; each chat has it from its next message`, undefined], ["linear: 1 tool: 1 only read", ""]]);
    assert.deepEqual(t.calls.find((c) => c.path === "/mcp-servers/test")?.body, { scope: "all", server: linearRow().spec });
    assert.equal(t.timers.length, 0, "the looking ended");
    assert.match(textOf(t.el), /signed in on mcp\.linear\.app/);
  });

  // (fails before: yes — no Sign in anywhere)
  test("HC-144, HC-145: a failed sign-in is said in a toast; Cancel ends the wait in one call", async () => {
    const t = listWith({
      answer: listOf({ servers: [linearRow({ signIn: { state: "waiting", host: HOST, id: "id2", page: PAGE } })] }),
      reply: (p, m) => (p === "/mcp-servers/sign-in/id2" ? (m === "DELETE" ? { cancelled: true } : { status: "failed", words: "you said no on its page", name: "linear", host: HOST }) : undefined),
    });
    await flush();
    assert.equal(t.timers.length, 1, "a row found waiting is looked at too");
    await t.tick();
    assert.deepEqual(t.toasts.at(-1), ["linear's sign-in did not finish: you said no on its page", "err"]);
    button(t.el, "Cancel").dispatch("click");
    await flush();
    assert.ok(t.calls.some((c) => c.path === "/mcp-servers/sign-in/id2" && c.method === "DELETE"));
    assert.deepEqual(t.toasts.at(-1), ["The sign-in to linear is cancelled", undefined]);
  });

  // (fails before: yes — no Sign in anywhere)
  test("HC-153: a server that lets no app register asks for the client in a sheet, with the address to make it with; Sign in sends it", async () => {
    const BACK = "http://127.0.0.1:20300/api/mcp-servers/sign-in/back";
    const refusal = Object.assign(new Error("linear: mcp.linear.app lets no app register itself: give the client ID you made on its site"), { status: 409, body: { needsClient: true, host: HOST, redirectUri: BACK } });
    const t = listWith({
      answer: listOf({ servers: [linearRow({ signIn: { state: "asks", host: HOST } })] }),
      reply: (p, m, b) => (p === "/mcp-servers/sign-in" && m === "POST" ? (b.clientId ? { id: "id3", url: PAGE, host: HOST } : refusal) : undefined),
    });
    await flush();
    button(t.el, "Sign in").dispatch("click");
    await flush();
    const d = t.dialogs.at(-1);
    assert.deepEqual([d.title, d.description], ["Sign in to linear", HOST]);
    assert.match(textOf(d.body), /mcp\.linear\.app lets no app register itself\. Make an app on its site \(an OAuth app\), with this address to come back to/);
    assert.equal(textOf(allWith(d.body, "mcps-back-at")[0]), BACK);
    // (fails before: yes — found in HS-7's drive: the sheet opened on its × button, as the Add sheet did)
    assert.equal(labelled(d.body, "Client ID")[0].focused, true, "the client ID is where typing goes");
    button(d.body, "Sign in").dispatch("click");
    await flush();
    assert.equal(textOf(allWith(d.body, "mcps-error")[0]), "Give the client ID its site showed");
    labelled(d.body, "Client ID")[0].value = "  made-1 ";
    labelled(d.body, "Client secret")[0].value = "sec";
    button(d.body, "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.path === "/mcp-servers/sign-in").at(-1)?.body, { scope: "all", name: "linear", clientId: "made-1", clientSecret: "sec" });
    assert.deepEqual([d.closed, t.opened], [true, [PAGE]]);
  });

  // (fails before: yes — the owner's of 12-10, Product's mock 16: a setup's sign-in had no client to give, and a refusal
  // opened a sheet of the list's over it)
  test("a setup's sign-in: the return address the list was told; a client given goes with it; every refusal is handed back for its fold, one turned down after the row is read again", async () => {
    const BACK = "http://127.0.0.1:20300/api/mcp-servers/sign-in/back";
    const turned = Object.assign(new Error("linear: mcp.linear.app turned Filament down"), { status: 409, body: { needsClient: true, host: HOST, redirectUri: BACK, turnedDown: { said: "no", status: 403 } } });
    const t = listWith({
      answer: { ...listOf({ servers: [linearRow({ signIn: { state: "asks", host: HOST } })] }), signInBack: BACK },
      reply: (p, m, b) => (p === "/mcp-servers/sign-in" && m === "POST" ? (b.clientId ? { id: "id4", url: PAGE, host: HOST } : turned) : undefined),
    });
    await flush();
    button(t.el, "Add connector").dispatch("click");
    const pick = t.picks.at(-1);
    assert.equal(pick.backAt(), BACK);
    const row = pick.rows()[0];
    const reads = t.calls.filter((c) => c.path.startsWith("/mcp-servers?")).length;
    await assert.rejects(pick.signIn(row, {}), (e) => /** @type {any} */ (e).body.turnedDown.said === "no");
    assert.equal(t.dialogs.length, 0, "no sheet of the list's over the setup");
    assert.equal(t.calls.filter((c) => c.path.startsWith("/mcp-servers?")).length, reads + 1, "the row read again: it says it was refused");
    await pick.signIn(row, { clientId: "made", clientSecret: "s" });
    assert.deepEqual(t.calls.filter((c) => c.path === "/mcp-servers/sign-in").at(-1)?.body, { scope: "all", name: "linear", clientId: "made", clientSecret: "s" });
    assert.deepEqual(t.opened, [PAGE]);
  });

  // (fails before: yes — the review of 12-10: from a page elsewhere, a setup's sign-in ended as its far sheet opened, and
  // Sign in here, refused, opened the client's sheet of the list's over the setup, its fold never told)
  test("a setup's sign-in from a page elsewhere waits on the far sheet: a refusal there that asks for the client closes it and is handed back for the fold; closed with nothing started, it ends", async () => {
    const turned = Object.assign(new Error("linear: mcp.linear.app turned Filament down"), { status: 409, body: { needsClient: true, host: HOST, turnedDown: { said: "no", status: 403 } } });
    const far = Object.assign(new Error("Sign in from a browser on Filament's computer (studio), or paste…"), { status: 400, body: { elsewhere: true, machine: "studio" } });
    const t = listWith({
      answer: listOf({ servers: [linearRow({ signIn: { state: "asks", host: HOST } })] }),
      reply: (p, m, b) => (p === "/mcp-servers/sign-in" && m === "POST" ? (b.paste ? turned : far) : undefined),
    });
    await flush();
    button(t.el, "Add connector").dispatch("click");
    const pick = t.picks.at(-1);
    let settled = "";
    const signing = pick.signIn(pick.rows()[0], {}).then(() => { settled = "ended"; }, (/** @type {any} */ e) => { settled = e.body.turnedDown ? "refused" : "other"; });
    await flush();
    const sheet = t.dialogs.at(-1);
    assert.deepEqual([t.dialogs.length, sheet.title, settled], [1, "Sign in to linear", ""], "it waits on the far sheet");
    button(sheet.body, "Sign in here").dispatch("click");
    await signing;
    assert.deepEqual([settled, sheet.closed, t.dialogs.length], ["refused", true, 1], "no sheet of the list's over the setup: its fold says it");
    assert.deepEqual(t.calls.filter((c) => c.path === "/mcp-servers/sign-in").at(-1)?.body, { scope: "all", name: "linear", paste: true });
    // The far sheet closed by the person, nothing started: the setup's sign-in ends.
    const u = listWith({ answer: listOf({ servers: [linearRow({ signIn: { state: "asks", host: HOST } })] }), reply: (p, m) => (p === "/mcp-servers/sign-in" && m === "POST" ? far : undefined) });
    await flush();
    button(u.el, "Add connector").dispatch("click");
    const upick = u.picks.at(-1);
    let ended = false;
    const waits = upick.signIn(upick.rows()[0], {}).then(() => { ended = true; });
    await flush();
    assert.equal(ended, false);
    button(u.dialogs.at(-1).body, "Close").dispatch("click");
    await waits;
    assert.equal(ended, true);
  });

  // (fails before: yes — no Sign in or Sign out anywhere)
  // (changed with the owner's of 12-10: Library redesign — ⋯'s Sign in and Sign out are the Details' Sign-in part, the
  // account with its state and the places that use it)
  test("HC-151, HC-154, HC-155: Details' Sign-in says the account and offers Sign out… or Sign in; Sign out asks first and says it; none for a server with its own header; a server with no sign-in is said", async () => {
    const answer = listOf({ servers: [linearRow({ account: "main", signIn: { state: "in", host: HOST, account: "main", accounts: ["main"], states: { main: "in" } } }), linearRow({ name: "plain" }), linearRow({ name: "keyed", spec: { name: "keyed", url: "https://k.dev/mcp", headers: { Authorization: SECRET_MARK } } })] });
    const t = listWith({
      answer,
      reply: (p, m, b) => {
        if (p === "/mcp-servers/sign-out") return { ...answer, signedOut: true, told: true };
        if (p === "/mcp-servers/sign-in" && b.name === "plain") return Object.assign(new Error("plain: x.dev offers no sign-in: give it a key in Edit, as its Authorization header"), { status: 400, body: { none: true } });
        return undefined;
      },
    });
    await flush();
    const signed = await detailsOf(t, "linear");
    // (fails before: yes — the review of 12-10: opened from a list in a sheet, Details closed that sheet and its list)
    assert.equal(signed.over, true, "it stands over the sheet the list stands in, which stays");
    assert.equal(textOf(partOf(signed, "sign")), "Sign-in|on mcp.linear.app|main|Signed in|used by All chats|Sign out…|Sign in with another account…");
    assert.equal(allWith(partOf(signed, "sign"), "mcps-chip")[0].attrs.class, "mcps-chip is-ok");
    button(partOf(signed, "sign"), "Sign out…").dispatch("click");
    await flush();
    assert.deepEqual([t.asks[0].title, t.asks[0].confirmLabel], ["Sign out of mcp.linear.app?", "Sign out"], "one account, main: the address's sign-in, never named");
    assert.match(t.asks[0].description, /^Every chat with a server at this address loses its tools from its next message\. mcp\.linear\.app is told where it offers that/);
    assert.deepEqual(t.calls.at(-1), { path: "/mcp-servers/sign-out", method: "POST", body: { scope: "all", name: "linear", account: "main" } });
    assert.deepEqual(t.toasts.at(-1), ["Signed out of mcp.linear.app; mcp.linear.app is told", undefined]);
    // A server that has not asked: Sign in all the same; refused, its words in a toast.
    const plain = await detailsOf(t, "plain");
    assert.equal(textOf(partOf(plain, "sign")), "Sign-in|on mcp.linear.app|It has not asked for one.|Sign in");
    button(partOf(plain, "sign"), "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.at(-1)?.body, { scope: "all", name: "plain" }, "this place's own account: no name, no pick");
    assert.deepEqual(t.toasts.at(-1), ["plain: x.dev offers no sign-in: give it a key in Edit, as its Authorization header", "err"]);
    assert.equal(t.opened.length, 0, "nothing opened");
    const keyed = await detailsOf(t, "keyed");
    assert.doesNotMatch(textOf(keyed.body), /Sign-in/, "its own Authorization header: no sign-in");
  });

  // (fails before: yes — found in HS-7's drive: a row its server had signed out kept the green dot of its last test)
  // (changed with the owner's of 12-10: Library redesign — the dot is the row's one status line's)
  test("HC-148: a row its server signed out is red, with Sign in, whatever its last test said", async () => {
    const t = listWith({ answer: listOf({ servers: [linearRow({ signIn: { state: "ended", host: HOST, why: "invalid_grant" }, test: { ok: true, at: 1_758_000_000_000, words: "1 tool: 1 only read" } })] }) });
    await flush();
    const [st] = allWith(t.el, "mcps-st");
    assert.deepEqual([st.attrs.class, st.attrs.title], ["mcps-st is-bad", "invalid_grant"], "the service's words on hover");
    assert.match(textOf(t.el), /Signed out\| by mcp\.linear\.app: sign in again/);
    button(t.el, "Sign in");
  });

  // (fails before: yes — found in HS-7's drive: after Sign out the row kept its green test and offered no Sign in)
  // (changed with the owner's of 12-10: Library redesign — a row that needs you is orange, as the count line's "needs
  // you"; red is for one that does not work)
  test("HC-151: a row signed out of asks again: it needs you, with Sign in, over the test it had while signed in", async () => {
    const t = listWith({ answer: listOf({ servers: [linearRow({ signIn: { state: "asks", host: HOST }, test: { ok: true, at: 1_758_000_000_000, words: "1 tool: 1 only read" } })] }) });
    await flush();
    assert.equal(allWith(t.el, "mcps-st")[0].attrs.class, "mcps-st is-warn");
    assert.match(textOf(t.el), /Needs you to sign in/);
    button(t.el, "Sign in");
  });

  // (fails before: yes — Remove said nothing of a sign-in)
  // (changed with the owner's of 12-10: Library redesign — ⋯ says Remove…)
  test("HC-152: Remove of a signed-in server says its sign-in ends, and the toast says it did", async () => {
    const t = listWith({ answer: listOf({ servers: [linearRow({ signIn: { state: "in", host: HOST } })] }), reply: (p, m) => (m === "DELETE" ? { ...listOf(), signedOut: true } : undefined) });
    await flush();
    allWith(t.el, "mcps-more")[0].dispatch("click");
    t.menus[0].items.find((/** @type {any} */ i) => i.label === "Remove…").onClick();
    await flush();
    assert.match(t.asks[0].description, /Its sign-in on mcp\.linear\.app ends too, unless your list for all chats or a project's names the address\./);
    assert.deepEqual(t.toasts.at(-1), ["linear removed from all chats; signed out of mcp.linear.app too", undefined]);
  });

  // HarnessV4_Space_Plan S4b: the account a row signs in with. One account per server never reads the word.
  // (fails before: yes — a sign-in was the address's, one account)
  test("S4b: a row names its account only where the address keeps more than one, or it uses one other than main; a pick here is said", () => {
    const signed = (/** @type {Record<string, any>} */ s, /** @type {Record<string, any>} */ o = {}) => linearRow({ signIn: { host: HOST, account: "main", accounts: ["main"], ...s }, ...o });
    assert.deepEqual(signInLine(signed({ state: "in" })), { text: "Signed in on mcp.linear.app" });
    assert.equal(namesAccount(signed({ state: "in" })), false);
    assert.deepEqual(signInLine(signed({ state: "in", accounts: ["main", "work"] })), { text: "Signed in on mcp.linear.app as main" });
    assert.deepEqual(signInLine(signed({ state: "in", account: "work", accounts: ["main", "work"] })), { text: "Signed in on mcp.linear.app as work" });
    assert.deepEqual(signInLine(signed({ state: "asks", account: "work" })), { text: "work is not signed in on mcp.linear.app", bad: true });
    assert.deepEqual(signInLine(signed({ state: "ended", account: "work", accounts: ["work"], why: "invalid_grant" })), { text: "Signed out by mcp.linear.app (work): sign in again", bad: true, title: "invalid_grant" });
    assert.deepEqual(signInLine(signed({ state: "waiting", account: "work", accounts: ["main"], id: "i", page: PAGE })), { text: "Sign in on mcp.linear.app's page as work… This waits until you do, or press Cancel" });
    const picked = signed({ state: "in", account: "work", accounts: ["main", "work"] }, { own: false, account: "work", pickedHere: true });
    assert.deepEqual(rowLines(picked, "project", 1_758_000_100_000).map((l) => l.text), ["Signs in as work: picked for this project", "Signed in on mcp.linear.app as work", "Not tested since Filament started"]);
  });

  // (fails before: yes — a sign-in was the address's, one account)
  // (changed with the owner's of 12-10: Library redesign — ⋯'s Use <account> is the Details' Settings for Account, this
  // place's pick marked, with a Reset that takes the pick back alone; Sign in with another account… is under the Sign-in
  // part's accounts; the account on the row's status line)
  test("S4b: Details' Settings for picks the account: it writes { account }, its Reset { account: null }; Sign in with another account… asks its name, and the account, named, is picked once done", async () => {
    const enc = encodeURIComponent("project:p1");
    const both = { state: "in", host: HOST, accounts: ["main", "work"], states: { main: "in", work: "in" } };
    const inherited = linearRow({ own: false, account: "main", signIn: { ...both, account: "main" } });
    const project = (/** @type {any[]} */ servers) => listOf({ scope: "project:p1", at: "project", label: "this project", servers });
    let st = "waiting";
    /** The row the project's list holds, as the last write left it. */
    let held = inherited;
    const t = listWith({
      scope: "project:p1",
      at: "project",
      reply: (p, m, b) => {
        if (p === `/mcp-servers/${enc}/linear` && m === "PUT") held = b.account === null ? inherited : linearRow({ own: false, account: b.account, pickedHere: true, signIn: { ...both, account: b.account } });
        if (p === "/mcp-servers/sign-in" && m === "POST")
          return b.account === "bad/x" ? Object.assign(new Error("An account's name is letters, digits, space, . _ -, 32 at most (\"main\" is the first's), not \"bad/x\""), { status: 400, body: {} }) : { id: "id9", url: PAGE, host: HOST };
        if (p === "/mcp-servers/sign-in/id9") return { status: st, words: "", name: "linear", host: HOST, account: "personal" };
        if (p === "/mcp-servers/test") return { ok: true, words: "1 tool: 1 only read" };
        return project([held]);
      },
    });
    await flush();
    const s = await detailsOf(t);
    // (changed with the review of 12-10: the account is a menu, as Settings for's place: a select wrote each account its
    // arrow keys passed)
    const account = () => allWith(partOf(s, "settings"), "mcpd-account")[0];
    /** The account menu's picks, the one checked marked. */
    const picks = () => { account().dispatch("click"); return t.menus.at(-1).items; };
    assert.deepEqual([account().attrs["aria-label"], picks().map((/** @type {any} */ i) => `${i.checked ? "*" : ""}${i.label}`)], ["The account this project signs in as: main", ["*main", "work"]]);
    assert.doesNotMatch(textOf(partOf(s, "settings")), /picked for/, "as it inherits");
    picks().find((/** @type {any} */ i) => i.label === "work").onClick();
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.method === "PUT").at(-1), { path: `/mcp-servers/${enc}/linear`, method: "PUT", body: { account: "work" } });
    assert.deepEqual(t.toasts.at(-1), ["linear signs in as work for this project; from the next message", undefined]);
    assert.match(textOf(t.el), /signed in on mcp\.linear\.app as work/);
    assert.match(textOf(partOf(s, "settings")), /Account\|work\|picked for this project\|Reset/);
    assert.equal(account().attrs["aria-label"], "The account this project signs in as: work");
    button(partOf(s, "settings"), "Reset").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.method === "PUT").at(-1)?.body, { account: null }, "the pick alone: its switch, load and note stay");
    assert.deepEqual(t.toasts.at(-1), ["linear's account for this project is back to the one it inherits; from the next message", undefined]);
    assert.equal(account().attrs["aria-label"], "The account this project signs in as: main");
    // Another account: its name asked; a name refused is said in the sheet; then its page, and the pick once it is done.
    button(partOf(s, "sign"), "Sign in with another account…").dispatch("click");
    const d = t.dialogs.at(-1);
    assert.deepEqual([d.title, d.description], ["Sign in to linear with another account", HOST]);
    assert.match(textOf(d.body), /A name for the account, to tell it from the others on mcp\.linear\.app \(main, work\)\. This project signs in as it once you are signed in\./);
    const name = labelled(d.body, "The account's name")[0];
    assert.equal(name.focused, true);
    button(d.body, "Sign in").dispatch("click");
    await flush();
    assert.equal(textOf(allWith(d.body, "mcps-error")[0]), "Give the account a name");
    name.value = "bad/x";
    button(d.body, "Sign in").dispatch("click");
    await flush();
    assert.match(textOf(allWith(d.body, "mcps-error")[0]), /^An account's name is letters, digits/);
    assert.deepEqual([d.closed, t.opened], [false, []]);
    name.value = " personal ";
    button(d.body, "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.path === "/mcp-servers/sign-in").at(-1)?.body, { scope: "project:p1", name: "linear", account: "personal" });
    assert.deepEqual([d.closed, t.opened], [true, [PAGE]]);
    // Done: the place now uses personal, and the row tested is the one that signs in as it.
    // (fails before: yes — found at the live look: the row was tested as it was before, on main, and read "Not tested")
    held = linearRow({ own: false, account: "personal", pickedHere: true, spec: { name: "linear", url: "https://mcp.linear.app/mcp", account: "personal" }, signIn: { state: "in", host: HOST, account: "personal", accounts: ["main", "personal", "work"], states: { main: "in", personal: "in", work: "in" } } });
    st = "done";
    await t.tick();
    assert.deepEqual(t.toasts.find(([m]) => m.startsWith("Signed in to linear")), ["Signed in to linear on mcp.linear.app as personal; each chat in it has it from its next message", undefined]);
    assert.equal(t.calls.filter((c) => c.path === "/mcp-servers/test").at(-1)?.body.server.account, "personal");
  });

  // (fails before: yes — found by the Hunter on S4b: while another account's sign-in waited, the menu offered Use of the
  // account the place already signs in with, and left out the one it does not)
  // (changed with the owner's of 12-10: Library redesign — ⋯'s Use is the Details' Settings for Account; the wait is
  // the Sign-in part's)
  test("S4b: while another account's sign-in waits, Details say the wait, and the account this place signs in with stays its own", async () => {
    const t = listWith({
      answer: listOf({ servers: [linearRow({ account: "work", signIn: { state: "waiting", host: HOST, account: "personal", accounts: ["main", "work"], states: { main: "in", work: "in" }, id: "id7", page: PAGE } })] }),
      reply: (p, m) => (p === "/mcp-servers/sign-in/id7" ? (m === "DELETE" ? { cancelled: true } : { status: "waiting", words: "", name: "linear", host: HOST, account: "personal" }) : undefined),
    });
    await flush();
    const s = await detailsOf(t);
    const sign = partOf(s, "sign");
    assert.equal(textOf(sign), "Sign-in|on mcp.linear.app|Waiting for you on mcp.linear.app's page as personal…|Open the page again|Cancel|main|Signed in|used by no place|Sign out…|work|Signed in|used by All chats|Sign out…");
    assert.equal(allWith(partOf(s, "settings"), "mcpd-account")[0].attrs["aria-label"], "The account All chats signs in as: work", "the one it signs in with, not the one whose page waits");
    button(sign, "Open the page again").dispatch("click");
    assert.deepEqual(t.opened, [PAGE]);
    button(sign, "Cancel").dispatch("click");
    await flush();
    assert.ok(t.calls.some((c) => c.path === "/mcp-servers/sign-in/id7" && c.method === "DELETE"));
  });

  // (fails before: yes — a sign-in was the address's, one account)
  // (changed with the owner's of 12-10: Library redesign — ⋯'s Sign out of <account> is the Details' Sign-in part, each
  // account kept at the address with its own Sign out…, and Sign in and Forget… for one its server signed out)
  test("S4b: Details' Sign out of a named account says the others stay; one signed out by its server signs in again unpicked, or is forgotten; the caller's lines go under each row", async () => {
    const t = listWith({
      answer: listOf({ servers: [linearRow({ account: "work", signIn: { state: "in", host: HOST, account: "work", accounts: ["main", "old", "work"], states: { main: "in", old: "ended", work: "in" } } }), linearRow({ name: "gone", spec: undefined, orphan: true, on: false, own: false })] }),
      reply: (p) => {
        if (p === "/mcp-servers/sign-out") return { ...listOf(), signedOut: true, told: true };
        if (p === "/mcp-servers/sign-in") return { id: "id8", url: PAGE, host: HOST };
        if (p === "/mcp-servers/sign-in/id8") return { status: "done", words: "", name: "linear", host: HOST, account: "old" };
        return undefined;
      },
      more: (r) => [{ text: `Used by ${r.name}'s dashboard` }],
    });
    await flush();
    assert.match(textOf(t.el), /Used by linear's dashboard/);
    assert.doesNotMatch(textOf(t.el), /Used by gone's/, "none under a switch with no server");
    const s = await detailsOf(t);
    const acct = (/** @type {string} */ name) => allWith(partOf(s, "sign"), "mcpd-acct").find((a) => a.attrs["data-key"] === `acct:${name}`);
    assert.deepEqual(["main", "old", "work"].map((n) => textOf(acct(n))), ["main|Signed in|used by no place|Sign out…", "old|Signed out|used by no place|Sign in|Forget…", "work|Signed in|used by All chats|Sign out…"]);
    assert.equal(allWith(acct("old"), "mcps-chip")[0].attrs.class, "mcps-chip is-warn");
    button(acct("work"), "Sign out…").dispatch("click");
    await flush();
    assert.equal(t.asks[0].title, "Sign out of mcp.linear.app as work?");
    assert.match(t.asks[0].description, /^Every chat with a server at this address that signs in as this account loses its tools from its next message\. Its other accounts stay signed in\./);
    assert.deepEqual(t.calls.at(-1), { path: "/mcp-servers/sign-out", method: "POST", body: { scope: "all", name: "linear", account: "work" } });
    assert.deepEqual(t.toasts.at(-1), ["Signed out of mcp.linear.app as work; mcp.linear.app is told", undefined]);
    // An account another place uses, signed in again: its page opens, and this place keeps its own.
    button(acct("old"), "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.find((c) => c.path === "/mcp-servers/sign-in")?.body, { scope: "all", name: "linear", account: "old", pick: false });
    assert.deepEqual(t.opened, [PAGE]);
    await t.tick();
    assert.deepEqual(t.toasts.at(-1), ["Signed in to linear on mcp.linear.app as old; the places that sign in as it have it from their next message", undefined], "not this place's: it signs in as work");
    assert.equal(t.calls.some((c) => c.path === "/mcp-servers/test"), false, "this place's own is not what changed: nothing to test");
    button(acct("old"), "Forget…").dispatch("click");
    await flush();
    assert.deepEqual([t.asks.at(-1).title, t.asks.at(-1).confirmLabel], ["Forget old on mcp.linear.app?", "Forget"]);
    assert.deepEqual(t.calls.at(-1), { path: "/mcp-servers/sign-out", method: "POST", body: { scope: "all", name: "linear", account: "old" } });
    assert.deepEqual(t.toasts.at(-1), ["Forgot old on mcp.linear.app", undefined]);
  });

  // (fails before: yes — the review of 12-10: the client's sheet and the refusal's signed in with the account alone, so
  // the place picked an account another place uses; main, which a sign-in names by no name, was taken for this place's)
  test("S4b: an account another place uses, signed in again from Details, stays unpicked through the client's sheet and the refusal's; main done for the others names it and tests nothing", async () => {
    const BACK = "http://127.0.0.1:20300/api/mcp-servers/sign-in/back";
    const asks = Object.assign(new Error("linear: mcp.linear.app lets no app register itself"), { status: 409, body: { needsClient: true, host: HOST, redirectUri: BACK } });
    const turned = Object.assign(new Error("linear: mcp.linear.app turned Filament down"), { status: 409, body: { needsClient: true, host: HOST, redirectUri: BACK, turnedDown: { said: "no", status: 403 } } });
    let refusal = asks;
    const t = listWith({
      answer: listOf({ servers: [linearRow({ account: "work", signIn: { state: "in", host: HOST, account: "work", accounts: ["main", "work"], states: { main: "ended", work: "in" } } })] }),
      reply: (p, m, b) => {
        if (p === "/mcp-servers/sign-in" && m === "POST") return b.clientId ? { id: "id9", url: PAGE, host: HOST } : refusal;
        if (p === "/mcp-servers/sign-in/id9") return { status: "done", words: "", name: "linear", host: HOST };
        return undefined;
      },
    });
    await flush();
    const s = await detailsOf(t);
    const main = () => allWith(partOf(s, "sign"), "mcpd-acct").find((a) => a.attrs["data-key"] === "acct:main");
    const signIns = () => t.calls.filter((c) => c.path === "/mcp-servers/sign-in").map((c) => c.body);
    button(main(), "Sign in").dispatch("click");
    await flush();
    const client = t.dialogs.at(-1);
    assert.equal(client.title, "Sign in to linear");
    labelled(client.body, "Client ID")[0].value = "made-1";
    button(client.body, "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(signIns(), [{ scope: "all", name: "linear", account: "main", pick: false }, { scope: "all", name: "linear", clientId: "made-1", clientSecret: "", account: "main", pick: false }]);
    assert.equal(client.closed, true);
    await t.tick();
    assert.deepEqual(t.toasts.at(-1), ["Signed in to linear on mcp.linear.app as main; the places that sign in as it have it from their next message", undefined], "not this place's: it signs in as work");
    assert.equal(t.calls.some((c) => c.path === "/mcp-servers/test"), false, "this place's own is not what changed: nothing to test");
    refusal = turned;
    button(main(), "Sign in").dispatch("click");
    await flush();
    const down = t.dialogs.at(-1);
    assert.equal(down.title, "Linear does not let Filament sign in");
    labelled(down.body, "Client ID")[0].value = "made-2";
    button(down.body, "Sign in").dispatch("click");
    await flush();
    assert.deepEqual(signIns().at(-1), { scope: "all", name: "linear", clientId: "made-2", clientSecret: "", account: "main", pick: false });
  });

  // (fails before: yes — the review of 12-10: a setup's sign-in was told done by the row's test after it, found by the
  // page's clock against Filament's, which never came where the two differ; the setup now tests it itself)
  test("a setup's sign-in, done: the list's own test stands aside while the setup tests it itself — its row drawn waiting first too —, and runs where the setup is gone", async () => {
    for (const setupTests of [true, false]) {
      let st = "waiting";
      const t = listWith({
        answer: listOf({ servers: [linearRow({ signIn: { state: "asks", host: HOST } })] }),
        reply: (p, m) => {
          if (p === "/mcp-servers/sign-in" && m === "POST") return { id: "id9", url: PAGE, host: HOST };
          if (p === "/mcp-servers/sign-in/id9") return { status: st, words: "", name: "linear", host: HOST, account: "" };
          if (p === "/mcp-servers/test") return { ok: true, words: "1 tool: 1 only read" };
          return undefined;
        },
      });
      await flush();
      button(t.el, "Add connector").dispatch("click");
      const pick = t.picks.at(-1);
      const before = t.list.data().servers[0];
      // Its row is drawn waiting as the sign-in starts: the list looks at it before the sign-in hands it the setup.
      t.setAnswer(listOf({ servers: [linearRow({ signIn: { state: "waiting", id: "id9", page: PAGE, host: HOST } })] }));
      await pick.signIn(before, {}, () => setupTests);
      t.setAnswer(listOf({ servers: [linearRow({ signIn: { state: "in", host: HOST, account: "main", accounts: ["main"], states: { main: "in" } } })] }));
      st = "done";
      await t.tick();
      assert.ok(t.toasts.some(([m]) => m.startsWith("Signed in to linear on mcp.linear.app")), JSON.stringify(t.toasts));
      assert.equal(t.calls.filter((c) => c.path === "/mcp-servers/test").length, setupTests ? 0 : 1, setupTests ? "the setup's own test alone" : "the setup gone: the list tests it");
    }
  });
});

describe("where the list is mounted", () => {
  // (changed with the owner's of 12-10: Library redesign — Show for picks the place the list shows, a view; the count
  // line beside it; for a place, the strip says what it changed, with Undo <place>'s changes…; each row's Where button)
  test("Library › Plugins & Connectors: Show for All chats first, with the count line and Where buttons; a project picked shows its list, what it changed and Undo; a project's door opens on it", async () => {
    /** @type {any[]} */
    const menus = [];
    /** @type {string[]} */
    const paths = [];
    /** @type {any[]} */
    const asks = [];
    const now = Date.now();
    const project = listOf({ scope: "project:p1", at: "project", label: "filament", held: true, servers: [row({ name: "mine", own: true }), row({ own: false, on: false, switchedAt: "project", switchedHere: true })] });
    const body = /** @type {any} */ (fakeH("div", {}));
    const api = async (/** @type {string} */ path, /** @type {any} */ o = {}) => {
      paths.push(`${o.method || "GET"} ${path}`);
      if (path === "/memory/projects") return { projects: [{ id: "p1", name: "filament", cwd: "H:/filament" }, { id: "p2", name: "old", archived: true }] };
      if (path === "/mcp-servers/where") return { places: [], states: {}, plugins: {} };
      if (path.includes("p1")) return project;
      return listOf({ servers: [row({ test: { ok: true, at: now, words: "2 tools" } }), linearRow({ signIn: { host: "mcp.linear.app", state: "asks", account: "main", accounts: [] } })] });
    };
    renderMcpServers(body, {}, /** @type {any} */ ({ h: fakeH, api, menu: (/** @type {any[]} */ items) => menus.push(items), list: { h: fakeH, drawIn: fakeDrawIn, api, confirm: async (/** @type {any} */ q) => { asks.push(q); return true; } } }));
    await flush();
    assert.match(textOf(body), /^Show for\|All chats\|2 connectors\| · \|1 needs you\|/);
    assert.equal(allWith(body, "mcps")[0].attrs["data-scope"], "all");
    assert.deepEqual([allWith(body, "lib-where").length, allWith(body, "set-switch").length], [2, 0], "a Where button on each row, no switch");
    assert.equal(paths.filter((p) => p === "GET /mcp-servers/where").length, 1, "every place's state read with the list");
    assert.equal(allWith(body, "lib-strip")[0].attrs.hidden, "", "no strip for All chats");
    allWith(body, "lib-lens-btn")[0].dispatch("click");
    await flush();
    assert.deepEqual(menus[0].map((/** @type {any} */ i) => i.label || i.type), ["What chats get in", "All chats", "separator", "Projects", "filament"]);
    menus[0].find((/** @type {any} */ i) => i.label === "filament").onClick();
    await flush();
    assert.equal(allWith(body, "mcps")[0].attrs["data-scope"], "project:p1");
    assert.match(textOf(body), /^Show for\|filament\|1 of 2 on in filament\|Event access…\|filament\| gets your connectors for All chats, plus the changes made for it\.\| \|1 connector added for it and 1 switched off\.\|Undo filament's changes…\|Back to All chats\|/);
    assert.equal(paths.filter((p) => p === "GET /mcp-servers/where").length, 1, "a place's buttons need no read of every place");
    button(body, "Undo filament's changes…").dispatch("click");
    await flush();
    assert.equal(asks.at(-1).title, "Back to what filament inherits?");
    assert.equal(paths.at(-1), "DELETE /mcp-servers/project%3Ap1");
    // Opened from a project's door (a Space's Connections, Project settings): that project's list.
    // (fails before: yes — found at S4b's live look: the Connections sheet's door opened on All chats)
    const door = /** @type {any} */ (fakeH("div", {}));
    renderMcpServers(door, { start: "project:p1" }, /** @type {any} */ ({ h: fakeH, api, menu: () => {}, list: { h: fakeH, drawIn: fakeDrawIn, api } }));
    await flush();
    assert.equal(allWith(door, "mcps")[0].attrs["data-scope"], "project:p1");
    assert.match(textOf(door), /^Show for\|filament\|/);
  });

  // (fails before: yes — the owner's word of 10-26: a Space of yours was one more project under A project ▾)
  // (changed with the owner's of 12-10: Library redesign — Show for's one menu: your Spaces, then the projects)
  test("Show for: each Space of yours with how many projects it shows, then the projects with their Space; a Space picked shows its list", async () => {
    /** @type {any[]} */
    const menus = [];
    const own = [{ project: "w1", name: "Work", shows: ["p1", "gone"] }, { project: "w2", name: "Personal" }];
    const api = async (/** @type {string} */ path) =>
      path === "/memory/projects" ? { projects: [{ id: "p1", name: "filament" }, ...own.map((s) => ({ id: s.project, name: `${s.name}-folder` }))] }
        : path === "/spaces/own" ? { spaces: own }
          : listOf();
    const body = /** @type {any} */ (fakeH("div", {}));
    renderMcpServers(body, {}, /** @type {any} */ ({ h: fakeH, api, menu: (/** @type {any[]} */ items) => menus.push(items), list: { h: fakeH, drawIn: fakeDrawIn, api } }));
    await flush();
    allWith(body, "lib-lens-btn")[0].dispatch("click");
    await flush();
    assert.deepEqual(menus[0].filter((/** @type {any} */ i) => i.type === "radio").map((/** @type {any} */ i) => [i.label, i.note]), [["All chats", "every chat"], ["Work", "1 project"], ["Personal", "0 projects"], ["filament", "in Work"]]);
    menus[0].find((/** @type {any} */ i) => i.label === "Work").onClick();
    await flush();
    assert.equal(allWith(body, "mcps")[0].attrs["data-scope"], "project:w1");
    assert.match(textOf(body), /\|Work\| gets your connectors for All chats, plus the changes made for it; its 1 project starts from what it gets\./);
  });

  // (fails before: yes — the row showed the merged list, and Apply wrote every layer's servers into the chat's own)
  test("HS-D7 in the shared editor: plugins.mcp's JSON row edits the layer's own list, not the merged one", () => {
    const k = { type: KNOBS["plugins.mcp"].type, default: KNOBS["plugins.mcp"].default, phase: 1, live: true, doc: "" };
    const yours = { name: "github", command: "npx" };
    const own = { name: "notes", command: "node" };
    const view = /** @type {any} */ ({ mode: "session", flat: { "plugins.mcp": [yours, own] }, sources: { "plugins.mcp": "session" }, own: "session" });
    const chatRow = textOf(knobRow("plugins.mcp", k, { layers: { session: { plugins: { mcp: [own] } } } }, { change() {} }, view, /** @type {any} */ (fakeH)));
    assert.match(chatRow, /"notes"/);
    assert.doesNotMatch(chatRow, /"github"/);
    const projectRow = textOf(knobRow("plugins.mcp", k, { layer: { "plugins.mcp": [own] } }, { change() {} }, { ...view, mode: "project" }, /** @type {any} */ (fakeH)));
    assert.doesNotMatch(projectRow, /"github"/);
  });

  // (proposal_ux R1: the inspector's Rules tab became Overview's sheets — the list sits on What it may do, and the rules
  // sheet's row points there)
  test("a chat's What it may do sheet draws the shared list, the rules sheet points to it; the editor takes a page's part by path", () => {
    const sheet = read("src/ui/harness/setup-sheet.js");
    assert.match(sheet, /mcp \|\|= spec\.mcp \? createMcpList\(\{ scope: `chat:\$\{chainId\}`, at: "session", focus: o\.connector, onToast: o\.onToast, title: "Connectors for this chat", openPlugin: [^\n]*\}\) : null;/);
    assert.match(sheet, /may: \{ title: "What it may do", [^\n]*mcp: true \}/);
    assert.match(sheet, /const parts = id === "rules" \? \{ "plugins\.mcp": mcpElsewhere\(\) \} : \{\};/);
    assert.match(read("src/ui/lib/settings/editor.js"), /paths\.map\(\(p\) => parts\[p\] \|\| knobRow\(p, knobs\[p\], doc, cb, view\)\)/);
  });

  // (fails before: yes — the board's "manage" for agents that start by themselves opened Coding agents, not Agents)
  test("the page's ways out: connectors from the board to the Library, saved agents from their cards to the Library, accounts to Coding agents", () => {
    const app = read("src/ui/harness/app.js");
    assert.match(app, /manageMcp: \(\) => \{ location\.hash = routeFor\("library", \{ page: "connectors" \}\); \}/);
    assert.match(app, /manageAgents: \(\) => \{ location\.hash = routeFor\("library", \{ page: "agents" \}\); \}/);
    assert.match(app, /switchTo: [^\n]*\n\s*manage: \(\) => \{ location\.hash = routeFor\("settings", \{ section: "agents" \}\); \}/);
  });
});

describe("a plugin's connectors (the Designer's of 10-26)", () => {
  /** A plugin's server's row as the list answers it. @param {Record<string, any>} [o] */
  const theirs = (o = {}) => row({ name: "guard-notes", spec: { name: "guard-notes", command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"] }, from: "plugin", own: false, plugin: "guard@e50", pluginTitle: "guard", load: "on-demand", ...o });

  // (fails before: yes — a plugin's servers were in no list)
  test("a row says the plugin it comes with and where it is on; one waiting for a value says what and where; one of yours of its name says what it keeps out", () => {
    const now = 1_758_000_100_000;
    assert.deepEqual(chipOf(theirs(), "global"), { words: "from guard", here: false });
    assert.deepEqual(rowLines(theirs(), "global", now).map((l) => l.text), ["On where guard is on (Library › Plugins & Connectors)", "Not tested since Filament started"]);
    const off = theirs({ on: false, switchedAt: "project", switchedHere: true });
    assert.deepEqual([chipOf(off, "project").words, rowLines(off, "project", now)[0].text], ["off for this project", "On where guard is on; this project switched it off"]);
    const waits = theirs({ on: false, waits: ["Token", "Team"] });
    assert.deepEqual(chipOf(waits, "global"), { words: "from guard", here: false });
    assert.deepEqual(rowLines(waits, "global", now), [{ text: "Needs its token and team", bad: true }]);
    assert.deepEqual(rowLines(waits, "session", now), [{ text: "Needs its token and team", bad: true }], "the same in a chat's own list: its Finish setup… sets it");
    assert.deepEqual([needsWords(["Personal access token"]), needsWords(["API key", "Workspace"]), needsWords(["A", "B", "C"])], ["Needs its personal access token", "Needs its API key and workspace", "Needs 3 values"]);
    assert.equal(signInOf(theirs({ spec: { name: "guard-notes", url: "https://x.test/mcp" }, waits: ["Token"] })).can, false, "nothing to sign in to before its value");
    const mine = row({ name: "guard-notes", hides: { plugin: "guard@e50", title: "guard" } });
    assert.deepEqual(rowLines(mine, "global", now).map((l) => l.text), ["Keeps out guard's connector of this name", "Not tested since Filament started"]);
  });

  // (fails before: yes — the owner's of 11-09: on Library › Plugins & Connectors a plugin's connector said "On where guard
  // is on (Library › Plugins & Connectors)", pointing at the page it was on)
  // (changed with the owner's of 12-10: Library redesign — every list says the plugin it comes with on its kind line,
  // and names no page; on the Library page its Where button follows its plugin, one a plugin brings alone reads as the
  // connector it is)
  test("a plugin's server says the plugin it comes with; on Library › Plugins & Connectors its Where button is its plugin's: On with guard, or a connector's own words where the plugin brings it alone", async () => {
    const body = /** @type {any} */ (fakeH("div", {}));
    /** @type {string[]} */
    const paths = [];
    const only = theirs({ name: "github", plugin: "github@official", pluginTitle: "GitHub", pluginOnly: true, spec: { name: "github", url: "https://api.githubcopilot.com/mcp/" } });
    const api = async (/** @type {string} */ path) => {
      paths.push(path);
      if (path === "/memory/projects") return { projects: [] };
      if (path === "/mcp-servers/where") return { places: [{ place: "all", label: "all chats", kind: "all" }, { place: "project:l", label: "Lumen", kind: "project" }], states: {}, plugins: { "github@official": [{ place: "project:l", label: "Lumen", kind: "project", on: false, hooks: false }] } };
      if (path.endsWith("/where")) return { places: [{ place: "all", label: "all chats", kind: "all" }], at: { all: { on: true, set: true, from: null } }, chats: { on: 0, off: 0 } };
      return listOf({ servers: [theirs(), only] });
    };
    renderMcpServers(body, {}, /** @type {any} */ ({ h: fakeH, api, menu: () => {}, list: { h: fakeH, drawIn: fakeDrawIn, api, popover: () => ({ place() {}, close() {} }) } }));
    await flush();
    const [guard, gh] = allWith(body, "mcps-row");
    assert.match(textOf(guard), /\|Comes with the guard plugin · node \$\{CLAUDE_PLUGIN_ROOT\}\/server\.mjs\|On with guard$/);
    assert.match(textOf(gh), /\|Online service · api\.githubcopilot\.com\/mcp\|On · not in Lumen$/, "the plugin's own word at Lumen, from the one read");
    assert.doesNotMatch(textOf(body), /Library › Plugins & Connectors/);
    allWith(guard, "lib-where")[0].dispatch("click");
    await flush();
    assert.equal(paths.at(-1), "/plugins/installed/guard%40e50/where", "its places are its plugin's");
    const chat = listWith({ scope: "chat:c1", at: "session", answer: listOf({ scope: "chat:c1", at: "session", label: "this chat", servers: [theirs()] }) });
    await flush();
    assert.match(textOf(chat.el), /\|Comes with the guard plugin · /);
    assert.deepEqual([allWith(chat.el, "lib-where").length, allWith(chat.el, "set-switch").length], [0, 0], "in a chat's list no switch of its own: it is on where its plugin is");
  });

  // (changed with the owner's of 12-10: Library redesign — ⋯'s words: Test now, Details…; Open <plugin>, or Plugin
  // details… for a plugin that brings this connector alone; how its tools load is its Details')
  test("its ⋯: Test now by its name, Details… and Open guard — no Edit, Remove or switch; waiting, Details… and Open; its Details: the plugin's places, its load, Finish setup… where it waits", async () => {
    /** @type {string[]} */
    const opened = [];
    const t = listWith({ answer: listOf({ servers: [theirs(), theirs({ name: "guard-remote", on: false, waits: ["Token"] })] }), openPlugin: (id) => opened.push(id), reply: (p) => (p === "/mcp-servers/test" ? { ok: true, words: "1 tool: 1 only read" } : undefined) });
    await flush();
    assert.equal(allWith(t.el, "set-switch").length, 0, "no switch of its own");
    const [ready, waiting] = allWith(t.el, "mcps-more");
    ready.dispatch("click");
    assert.deepEqual(t.menus[0].items.map((/** @type {any} */ i) => i.label || i.type), ["Test now", "Details…", "Open guard"]);
    t.menus[0].items[0].onClick();
    await flush();
    assert.deepEqual(t.calls.at(-2), { path: "/mcp-servers/test", method: "POST", body: { scope: "all", server: { name: "guard-notes", plugin: true, owner: "guard@e50" } } }, "by its name: the page holds no value of it");
    t.menus[0].items[2].onClick();
    assert.deepEqual(opened, ["guard@e50"]);
    waiting.dispatch("click");
    assert.deepEqual(t.menus[1].items.map((/** @type {any} */ i) => i.label || i.type), ["Details…", "Open guard"]);
    // Its Details: where it is on is its plugin's, the accounts' places read apart; its load is this place's to pick.
    const before = t.calls.length;
    const s = await detailsOf(t, "guard-notes");
    assert.deepEqual(t.calls.slice(before).map((c) => c.path).sort(), ["/mcp-servers/where?name=guard-notes", "/plugins/installed/guard%40e50/where"]);
    assert.equal(labelled(s.body, "Tools for Filament's agent").length, 1);
    assert.match(textOf(partOf(s, "runs")), /Comes with\|the guard plugin\| · \|Plugin details…/);
    button(partOf(s, "runs"), "Plugin details…").dispatch("click");
    assert.deepEqual(opened, ["guard@e50", "guard@e50"]);
    assert.deepEqual(buttonsOf(s.foot).map((b) => textOf(b)), ["Test", "Close"], "no Edit or Remove: its plugin's");
    const w = await detailsOf(t, "guard-remote");
    assert.equal(textOf(partOf(w, "problem")), "Needs its token before it works.|Disable for All chats|Finish setup…");
    button(partOf(w, "problem"), "Finish setup…").dispatch("click");
    assert.deepEqual([t.picks.at(-1).finish, t.picks.at(-1).scope], ["guard@e50", "all"]);
  });

  // (fails before: yes — Add opened the hand-made form alone, a waiting row sent you to the plugin's sheet, and a
  // connector added from a marketplace could not be removed from its row)
  // (changed with the owner's of 12-10: Library redesign — ⋯'s Details…, Plugin details… and Remove…; its Details' foot
  // says Remove the same way)
  // (changed with the owner's of 12-10: a plugin that brings connectors alone is listed at every place, off where it is
  // off, so Remove uninstalls it, and its switch or Where button turns it off at one place)
  test("Add connector opens the marketplaces' connectors for all chats and a project, the form for a chat; Finish setup… opens its second step for the place its plugin is on, a chat's list too; Remove uninstalls a connector-only plugin", async () => {
    /** @type {string[]} */
    const opened = [];
    const t = listWith({ answer: listOf({ servers: [theirs({ name: "github", plugin: "github@official", pluginTitle: "GitHub", pluginOnly: true, on: false, waits: ["Personal access token"] })] }), openPlugin: (id) => opened.push(id) });
    await flush();
    button(t.el, "Add connector").dispatch("click");
    assert.deepEqual([t.picks.length, t.picks[0].scope, t.picks[0].at, t.picks[0].label, t.picks[0].finish], [1, "all", "global", "all chats", undefined]);
    assert.equal(t.dialogs.length, 0, "the form waits behind Not listed?");
    t.picks[0].onManual();
    // (changed with the owner's of 12-10: Library redesign — mock 17: the form is "Set up a connector by hand")
    assert.equal(t.dialogs.at(-1).title, "Set up a connector by hand");
    const [r] = allWith(t.el, "mcps-row");
    assert.match(textOf(r), /Needs its personal access token\| before it works here/);
    assert.equal(allWith(r, "mcps-st")[0].attrs.class, "mcps-st is-warn");
    button(r, "Finish setup…").dispatch("click");
    assert.deepEqual([t.picks.length, t.picks[1].finish, t.picks[1].finishTitle, t.picks[1].scope], [2, "github@official", "GitHub", "all"]);
    allWith(t.el, "mcps-more")[0].dispatch("click");
    assert.deepEqual(t.menus[0].items.map((/** @type {any} */ i) => i.label || i.type), ["Details…", "Plugin details…", "separator", "Remove…"]);
    t.menus[0].items.find((/** @type {any} */ i) => i.label === "Plugin details…").onClick();
    assert.deepEqual(opened, ["github@official"]);
    t.menus[0].items.find((/** @type {any} */ i) => i.label === "Remove…").onClick();
    await flush();
    assert.deepEqual([t.asks[0].title, t.asks[0].description], ["Remove GitHub?", "It's uninstalled: every chat and project loses its tools from their next message, and the values kept for it go. To turn it off only for some places, use its switch instead. Add it again from Add connector at any time."]);
    assert.deepEqual(t.calls.find((c) => c.method === "DELETE"), { path: "/plugins/installed/github%40official", method: "DELETE", body: undefined }, "uninstalled");
    assert.deepEqual(t.toasts.at(-1), ["GitHub removed", undefined]);
    const p = listWith({ scope: "project:p1", at: "project", answer: listOf({ scope: "project:p1", at: "project", label: "api", servers: [theirs({ pluginOnly: true })] }) });
    await flush();
    allWith(p.el, "mcps-more")[0].dispatch("click");
    assert.equal(p.menus[0].items.at(-1).label, "Remove…");
    const ps = await detailsOf(p);
    button(ps.foot, "Remove…").dispatch("click");
    await flush();
    assert.deepEqual([p.asks.at(-1).title, /To turn it off only for api, use its switch instead\./.test(p.asks.at(-1).description)], ["Remove guard?", true], "the Details' foot as ⋯ says it");
    const chat = listWith({ scope: "chat:c1", at: "session", answer: listOf({ scope: "chat:c1", at: "session", label: "this chat", servers: [theirs({ pluginOnly: true, waits: ["Token"], pluginPlace: "project:p1" })] }) });
    await flush();
    button(chat.el, "Add for this chat only").dispatch("click");
    assert.deepEqual([chat.picks.length, chat.dialogs.at(-1)?.title], [0, "Set up a connector by hand"], "a chat's own Add is the form: the marketplaces' are added for a place");
    // (fails before: yes, found by the Designer — a chat's waiting row sent you to Library › Connectors, which opens on
    // all chats, where a plugin on for one project is not listed)
    button(chat.el, "Finish setup…").dispatch("click");
    assert.deepEqual([chat.picks[0].finish, chat.picks[0].scope, chat.picks[0].at, chat.picks[0].label], ["guard@e50", "project:p1", "project", ""], "for the place its plugin is on: the sheet's own line names it");
  });

  // (fails before: yes — the owner's of 12-10: a plugin that brings connectors alone, switched off for a project, left
  // that project's list; in a list with no Where buttons its row had no switch at all)
  test("Finish setup for an individual switch uses the place where the connector is on", async () => {
    const pending = theirs({ individual: true, pluginPlace: "all", switchedHere: true, on: false, waits: ["Token"] });
    const t = listWith({ scope: "project:p1", at: "project", answer: listOf({ scope: "project:p1", at: "project", servers: [pending] }) });
    await flush();
    button(t.el, "Finish setup…").dispatch("click");
    assert.equal(t.picks[0].scope, "project:p1");
    assert.equal(t.picks[0].server, "guard-notes");
  });

  // (fails before: yes — #31, a project switch disappeared at All chats after a plugin update)
  test("All chats shows individual project overrides even after a change to the plugin default", async () => {
    const body = /** @type {any} */ (fakeH("div", {}));
    const plugin = "guard@e50";
    const row = theirs({ plugin, name: "guard-notes" });
    const off = theirs({ plugin, name: "guard-extra", individual: true, on: false, switchedAt: "plugin" });
    const paths = /** @type {string[]} */ ([]);
    const api = async (/** @type {string} */ path) => {
      paths.push(path);
      if (path === "/memory/projects") return { projects: [] };
      if (path === "/mcp-servers/where") return {
        places: [{ place: "project:l", label: "Lumen", kind: "project" }], states: {}, plugins: {},
        pluginStates: { "guard-notes": { "project:l": { plugin, on: false, set: false } }, "guard-extra": { "project:l": { plugin, on: true, set: true } } },
      };
      if (path.includes("/where?")) return { places: [], at: {}, chats: { on: 0, off: 0 } };
      return listOf({ servers: [row, off] });
    };
    renderMcpServers(body, {}, /** @type {any} */ ({ h: fakeH, api, menu: () => {}, list: { h: fakeH, drawIn: fakeDrawIn, api, popover: () => ({ place() {}, close() {} }) } } ));
    await flush();
    const [a, b] = allWith(body, "mcps-row");
    assert.match(textOf(a), /On · not in Lumen$/);
    assert.match(textOf(b), /On in Lumen$/);
    allWith(a, "lib-where")[0].dispatch("click");
    await flush();
    assert.equal(paths.at(-1), "/mcp-servers/where?name=guard-notes");
  });

  // (fails before: yes — #31, a connector with its own default only had its plugin's switch)
  test("a connector off by default has its own chat switch and says why it is off", async () => {
    const off = theirs({ individual: true, on: false, switchedAt: "plugin" });
    const t = listWith({ scope: "chat:c1", at: "session", answer: listOf({ scope: "chat:c1", at: "session", label: "this chat", servers: [off] }) });
    await flush();
    assert.match(textOf(t.el), /Off by default/);
    allWith(t.el, "set-switch")[0].dispatch("click");
    await flush();
    assert.deepEqual(t.calls.find((c) => c.method === "PUT"), { path: "/mcp-servers/chat%3Ac1/guard-notes", method: "PUT", body: { enabled: true } });
    assert.equal(t.calls.some((c) => c.path.includes("/plugins/installed/")), false);
  });

  test("a connector-only plugin off at the place stands off: Off for it, nothing to test, its switch turns its plugin on here; on, its switch turns it off here; waiting, its switch reads on", async () => {
    const gh = { name: "github", plugin: "github@official", pluginTitle: "GitHub", pluginOnly: true, spec: { name: "github", url: "https://api.githubcopilot.com/mcp/" } };
    const servers = [theirs({ ...gh, on: false, pluginOff: true, offHere: true, waits: [] }), theirs({ name: "notes", pluginOnly: true }), theirs({ name: "wait", pluginOnly: true, on: false, waits: ["Token"] }), theirs({ name: "more" })];
    const t = listWith({ scope: "project:p1", at: "project", answer: listOf({ scope: "project:p1", at: "project", label: "api", servers }), reply: (path) => (path.includes("/plugins/installed/") ? { place: "project:p1", on: true } : undefined) });
    await flush();
    const [off, notes, wait, more] = allWith(t.el, "mcps-row");
    assert.deepEqual([allWith(off, "mcps-st")[0].attrs.class, textOf(allWith(off, "mcps-st")[0])], ["mcps-st is-idle", "Off for api"]);
    assert.equal(textOf(allWith(off, "mcps-letter")[0]), "GH", "its plugin's own connector: its plugin's title, as Add connector shows it");
    assert.match(off.attrs.class, /is-off/);
    allWith(off, "mcps-more")[0].dispatch("click");
    assert.deepEqual(t.menus[0].items.map((/** @type {any} */ i) => i.label || i.type), ["Details…", "Plugin details…", "separator", "Remove…"], "nothing of it reaches the place to test");
    const switches = [off, notes, wait, more].map((r) => allWith(r, "set-switch")[0] || null);
    assert.deepEqual(switches.map((s) => s?.attrs["aria-checked"] ?? null), ["false", "true", "true", null], "a plugin that brings more has none: it is on where its plugin is");
    switches[0].dispatch("click");
    await flush();
    assert.deepEqual(t.calls.find((c) => c.method === "POST"), { path: "/plugins/installed/github%40official/on", method: "POST", body: { place: "project:p1", on: true } }, "its plugin on here");
    assert.deepEqual(t.toasts.at(-1), ["GitHub on for api; from the next message", undefined]);
    switches[1].dispatch("click");
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.method === "POST").at(-1)?.body, { place: "project:p1", on: false }, "its plugin off here");
    // Its Details: Off for the place, nothing to test.
    const s = await detailsOf(t, "github");
    assert.deepEqual(buttonsOf(s.foot).map((b) => textOf(b)), ["Remove…", "Close"]);
  });

  // (fails before: yes — the owner's of 12-10: Add connector named its place only in its quiet description, led nowhere
  // near Import, could not move to another place, and a plugin's Add… stopped at its install)
  test("Add connector is handed its place's name, Import where the list has it, a sign-in's paste and the page's ways; a list made adding opens it once drawn, on that search", async () => {
    /** @type {any[]} */
    const moves = [];
    /** @type {any[]} */
    const setUps = [];
    const waiting = linearRow({ signIn: { state: "waiting", id: "si1", page: "https://mcp.linear.app/authorize?x=1", host: "mcp.linear.app" } });
    const t = listWith({ scope: "project:p1", at: "project", imports: true, movePlace: (s, q) => void moves.push([s, q]), setUp: (...a) => void setUps.push(a), answer: listOf({ scope: "project:p1", at: "project", label: "Work", servers: [waiting] }), adding: { q: "lin" } });
    await flush();
    assert.equal(t.picks.length, 1, "opened once the list was drawn");
    const pick = t.picks[0];
    assert.deepEqual([pick.scope, pick.label, pick.place, pick.q], ["project:p1", "Work", "Work", "lin"]);
    pick.movePlace("all", "gi");
    pick.setUp("all", "github@official", "GitHub");
    assert.deepEqual([moves, setUps], [[["all", "gi"]], [["all", "github@official", "GitHub"]]], "the page's own ways, handed on");
    pick.onImport();
    await flush();
    assert.equal(t.dialogs.at(-1).title, "Import from other apps");
    pick.paste(waiting);
    assert.deepEqual([t.dialogs.at(-1).title, t.dialogs.at(-1).description], ["Sign in to linear", "mcp.linear.app"], "the row's own paste sheet");
    const plain = listWith({ answer: listOf() });
    await flush();
    button(plain.el, "Add connector").dispatch("click");
    assert.deepEqual(["onImport" in plain.picks[0], "movePlace" in plain.picks[0], "q" in plain.picks[0], plain.picks[0].place], [false, false, false, "All chats"], "a list with no Import, and no page to move: none handed");
  });

  // (fails before: yes — the review of 12-10: a list drawn over before its first read answered — another place shown,
  // the page left — still opened Add connector, or its plugin's setup, over the page)
  test("a list made adding, or to finish a plugin's setup, drawn over before its first read answers: it opens nothing, and asks no server", async () => {
    // A remote server on, untested, with no sign-in held: a list shown asks it whether it wants one.
    const answer = listOf({ servers: [linearRow({ signIn: undefined })] });
    const looks = (/** @type {any} */ t) => t.calls.filter((/** @type {any} */ c) => c.path === "/mcp-servers/look").length;
    for (const way of [{ adding: { q: "lin" } }, { finish: { plugin: "linear@official", title: "Linear" } }]) {
      let land = (/** @type {any} */ _v) => {};
      let first = true;
      const t = listWith({ ...way, answer, reply: (p) => {
        if (!first || !p.startsWith("/mcp-servers?scope=")) return undefined;
        first = false;
        return new Promise((r) => { land = r; });
      } });
      await flush();
      assert.equal(first, false, "its first read waits");
      t.el.isConnected = false;
      land(answer);
      await flush();
      assert.deepEqual([t.picks.length, looks(t)], [0, 0], JSON.stringify(way));
      const shown = listWith({ ...way, answer });
      await flush();
      assert.deepEqual([shown.picks.length, looks(shown)], [1, 1], "a list still shown opens it, and asks");
    }
  });
});

// (fails before: yes — the review of 12-10: no press of the Connectors list carried the mark, so a page whose device was
// made view-only while it was open kept its switches, Sign in, Add, Remove and the sheets' Save, each refused by the server)
describe("on a view-only device's page", () => {
  /** A menu's items as a view-only page lists them: its label, and whether it writes. @param {any[]} items */
  const menuMarks = (items) => items.filter((i) => i.label).map((i) => [i.label, !!i.writes]);

  test("the list: its switches, Sign in, Clear, Test now, Add, Import, Back to what it inherits and Take out… are hidden, ⋯'s and the sheets' writes too; the names, ⋯ and its Details… are offered", async () => {
    const scan = { scope: "project:p1", label: "api", sources: [{ id: "claude-desktop", label: "Claude Desktop", path: "C:\\c.json", state: "found", servers: [{ from: "notes", name: "notes", kind: "stdio", spec: { name: "notes", command: "node" }, mark: "new", notes: [] }] }] };
    const t = listWith({
      scope: "project:p1", at: "project", imports: true,
      reply: (path) => (path.startsWith("/mcp-servers/import") ? scan : undefined),
      answer: listOf({
        scope: "project:p1", at: "project", label: "api", held: true,
        unread: [{ at: "project", scope: "project:p1", errors: ['"plugins.mcp" names the server fs twice'] }],
        servers: [row(), row({ name: "inh", own: false, switchedHere: true, on: false }), linearRow({ signIn: { host: "mcp.linear.app", state: "asks", account: "main", accounts: [] } }), row({ name: "gone", spec: undefined, orphan: true, on: false, own: false })],
      }),
    });
    await flush();
    assert.deepEqual(writesOf(t.el), {
      hidden: ["Take out what it cannot read…", "Test now", "Use github", "Use inh", "Sign in", "Use linear", "Clear", "Add for api only", "Import from other apps…", "Back to what api inherits"],
      offered: ["github", "More for github", "inh", "More for inh", "linear", "More for linear"],
    });
    labelled(t.el, "More for github")[0].dispatch("click");
    assert.deepEqual(menuMarks(t.menus.at(-1).items), [["Test now", true], ["Details…", false], ["Edit…", true], ["Remove…", true]]);
    labelled(t.el, "More for inh")[0].dispatch("click");
    assert.deepEqual(menuMarks(t.menus.at(-1).items), [["Test now", true], ["Details…", false], ["Edit for api…", true], ["Undo api's changes to it", true]]);
    t.menus.at(-1).items.find((/** @type {any} */ i) => i.label === "Edit for api…").onClick();
    await flush();
    assert.deepEqual(writesOf(t.dialogs.at(-1).body).hidden, ["Test", "Save"], "the sheet's Test and Save");
    button(t.el, "Import from other apps…").dispatch("click");
    await flush();
    assert.deepEqual(writesOf(t.dialogs.at(-1).body).hidden, ["Add 1"], "the import's Add, with its count");
  });

  test("the page: the strip's Undo <place>'s changes… is hidden; Show for and Back to All chats, which only pick what it shows, are offered", async () => {
    const project = listOf({ scope: "project:p1", at: "project", label: "filament", held: true, servers: [row({ name: "mine", own: true })] });
    const api = async (/** @type {string} */ path) => {
      if (path === "/memory/projects") return { projects: [{ id: "p1", name: "filament", cwd: "H:/filament" }] };
      if (path === "/mcp-servers/where") return { places: [], states: {}, plugins: {} };
      return project;
    };
    const body = /** @type {any} */ (fakeH("div", {}));
    renderMcpServers(body, { start: "project:p1" }, /** @type {any} */ ({ h: fakeH, api, menu: () => {}, list: { h: fakeH, drawIn: fakeDrawIn, api } }));
    await flush();
    const { hidden, offered } = writesOf(body);
    assert.ok(hidden.includes("Undo filament's changes…"), hidden.join(", "));
    assert.ok(["filament", "Back to All chats"].every((p) => offered.includes(p)), offered.join(", "));
  });
});

describe("MCP event access in Library", () => {
  /** @param {string | null} start @param {{copyFails?: boolean, lostReply?: boolean, removed?: boolean, webhook?: boolean, delay?: Promise<unknown>}} [options] */
  async function page(start, options = {}) {
    /** @type {any} */
    let grant;
    let activated = false;
    const host = fakeH("div");
    /** @type {any[]} */
    const requests = [], dialogs = [], copies = [];
    const types = [{ name: "turn.settled", description: "A turn ended." }, { name: "input.needed", description: "A chat needs input." }];
    const api = async (/** @type {string} */ path, /** @type {any} */ o = {}) => {
      if (path === "/memory/projects") return { projects: [{ id: "p1", name: "Demo" }] };
      if (!path.startsWith("/mcp-events")) return listOf({});
      requests.push([path, o.method || "GET", o.body]);
      if (path.endsWith("/activate")) {
        activated = true;
        if (options.lostReply) {
          options.lostReply = false;
          throw new Error("Network interrupted");
        }
        return { grant };
      }
      if (o.method === "POST") {
        const { callbackUrl, ...body } = o.body;
        grant = { ...body, id: "new-id", expiresAt: Date.now() + 3600000,
          ...(callbackUrl ? { webhook: { origin: new URL(callbackUrl).origin } } : {}) };
        return { grant, token: "copy-only", activateBy: Date.now() + 300000 };
      }
      if (o.method === "DELETE" && options.removed) throw Object.assign(new Error("already gone"), { status: 404 });
      if (o.method === "DELETE") return { revoked: path.split("/").at(-1) };
      const webhook = options.webhook ? {
        origin: "https://receiver.example.org",
        subscriptions: [{ name: "turn.settled", arguments: {}, abandoned: 2,
          refreshBefore: new Date(Date.now() + 60000).toISOString(), deliveryStatus: { lastError: "timeout" } }],
      } : undefined;
      if (requests.length > 1 && options.delay) await options.delay;
      return { types, grants: [{ projectId: "p2", chatId: null, id: "old-id", events: ["turn.settled"], expiresAt: Date.now() + 3600000, webhook },
        ...(activated ? [grant] : [])] };
    };
    renderMcpServers(host, { start }, /** @type {any} */ ({
      h: fakeH, api, list: { api, h: fakeH, drawIn: fakeDrawIn },
      events: { dialog: (/** @type {any} */ d) => dialogs.push(d), confirm: async () => true,
        copy: async (/** @type {string} */ s) => { copies.push(s); return !options.copyFails || copies.length > 1; } },
    }));
    await flush();
    assert.equal(requests.length, 0);
    assert.ok(writesOf(host).hidden.includes("Event access…"));
    button(host, "Event access…").dispatch("click");
    await flush();
    return { body: dialogs[0].body, requests, copies, dialogs };
  }

  test("All chats can revoke an old grant without offering project-wide creation", async () => {
    const { body, requests, dialogs } = await page(null);
    assert.doesNotMatch(textOf(body), /Grant access/);
    assert.match(dialogs[0].description, /Show for/);
    assert.match(textOf(body), /old-id/);
    button(body, "Revoke").dispatch("click");
    await flush();
    assert.deepEqual(requests.at(-1), ["/mcp-events/old-id", "DELETE", undefined]);
    assert.doesNotMatch(textOf(body), /old-id/);
  });

  test("a blank chat cannot widen access, the credential is never drawn, and copy is one-time", async () => {
    const { body, requests, copies, dialogs } = await page("project:p1");
    assert.doesNotMatch(textOf(body), /old-id/);
    const go = button(body, "Grant access");
    labelled(body, "Chat ID")[0].value = "";
    labelled(body, "turn.settled")[0].checked = true;
    go.dispatch("click");
    await flush();
    assert.equal(requests.length, 1);
    labelled(body, "Chat ID")[0].value = "abcd1234";
    go.dispatch("click");
    go.dispatch("click");
    assert.equal(dialogs[0].guard(), false);
    await flush();
    assert.equal(dialogs[0].guard(), true);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests.at(-1), ["/mcp-events", "POST", { projectId: "p1", chatId: "abcd1234", events: ["turn.settled"], hours: 1 }]);
    assert.doesNotMatch(textOf(body), /copy-only/);
    assert.doesNotMatch(textOf(body), /new-id|Access granted/);
    assert.deepEqual(copies, []);
    const copy = button(body, "Copy token");
    copy.dispatch("click");
    await flush();
    copy.dispatch("click");
    assert.deepEqual(copies, ["copy-only"]);
    assert.deepEqual(requests.slice(2), [["/mcp-events/new-id/activate", "POST", {}]]);
    assert.doesNotMatch(textOf(body), /Copy token/);
    assert.match(textOf(body), /new-id/);
  });

  /** @param {any} body */
  function prepare(body) {
    labelled(body, "Chat ID")[0].value = "abcd1234";
    labelled(body, "turn.settled")[0].checked = true;
    button(body, "Grant access").dispatch("click");
  }

  test("only explicit consent adds the exact HTTPS callback, and refresh keeps the pending token", async () => {
    const { body, requests, copies } = await page("project:p1");
    const allow = labelled(body, "Allow webhooks")[0];
    const address = labelled(body, "Webhook URL")[0];
    assert.ok(!allow.checked && address.hidden);
    allow.checked = true;
    allow.dispatch("change");
    assert.equal(address.hidden, false);
    for (const invalid of ["", "http://receiver.example.org", "https://user@receiver.example.org", "https://receiver.example.org/#channel"]) {
      address.value = invalid;
      prepare(body);
      await flush();
      assert.equal(requests.length, 1);
      assert.match(textOf(body), /HTTPS/);
    }
    address.value = "https://receiver.example.org/events?project=one";
    prepare(body);
    await flush();
    assert.equal(requests[1][2].callbackUrl, "https://receiver.example.org/events?project=one");
    assert.match(textOf(body), /receiver\.example\.org/);
    assert.doesNotMatch(textOf(body), /project=one/);
    button(body, "Refresh").dispatch("click");
    await flush();
    assert.equal(requests[2][1], "GET");
    button(body, "Copy token").dispatch("click");
    await flush();
    assert.deepEqual(copies, ["copy-only"]);
    assert.match(textOf(body), /receiver\.example\.org/);
    assert.doesNotMatch(textOf(body), /project=one/);
  });

  test("a webhook grant shows delivery failure and abandoned count and can still be revoked", async () => {
    const { body, requests } = await page(null, { webhook: true });
    assert.match(textOf(body), /receiver\.example\.org/);
    assert.match(textOf(body), /timed out/i);
    assert.match(textOf(body), /2 abandoned/);
    button(body, "Revoke").dispatch("click");
    await flush();
    assert.deepEqual(requests.at(-1), ["/mcp-events/old-id", "DELETE", undefined]);
    assert.doesNotMatch(textOf(body), /receiver\.example\.org/);
  });

  test("the lease deadline checks for a renewal before reporting an inactive subscription", async (t) => {
    mockTimers(t.mock.timers, { apis: ["setTimeout", "Date"], now: Date.now() });
    const { body, requests } = await page(null, { webhook: true });
    t.mock.timers.tick(60000);
    assert.doesNotMatch(textOf(body), /No active subscriptions/);
    await flush();
    assert.equal(requests.length, 2);
    assert.match(textOf(body), /timed out/i);
  });

  test("refresh recovers a successful activation with a lost response exactly once", async () => {
    const { body, requests } = await page("project:p1", { lostReply: true });
    prepare(body);
    await flush();
    button(body, "Copy token").dispatch("click");
    await flush();
    const retry = button(body, "Retry activation");
    button(body, "Refresh").dispatch("click");
    await flush();
    assert.doesNotMatch(textOf(body), /Retry activation/);
    retry.dispatch("click");
    await flush();
    assert.equal(requests.length, 4);
    assert.equal(textOf(body).split("new-id").length, 2);
  });

  test("a slow refresh cannot restore a revoked grant or block revocation", async () => {
    let resume = () => {};
    const delay = new Promise((resolve) => { resume = () => resolve(null); });
    const { body, requests } = await page(null, { delay });
    button(body, "Refresh").dispatch("click");
    button(body, "Revoke").dispatch("click");
    await flush();
    resume();
    await flush();
    assert.equal(requests.filter((r) => r[1] === "DELETE").length, 1);
    assert.doesNotMatch(textOf(body), /old-id/);
  });

  test("navigation before or after preparation cancels the unused token", async () => {
    for (const after of [false, true]) {
      const { body, requests, dialogs, copies } = await page("project:p1");
      prepare(body);
      if (after) await flush();
      dialogs[0].onClose();
      await flush();
      assert.deepEqual(requests.slice(2), [["/mcp-events/new-id", "DELETE", undefined]]);
      assert.deepEqual(copies, []);
      assert.equal(textOf(body), "");
    }
  });

  test("failed copy grants nothing and retrying confirmation never copies the token again", async () => {
    const { body, requests, copies, dialogs } = await page("project:p1", { copyFails: true, lostReply: true });
    prepare(body);
    await flush();
    button(body, "Copy token").dispatch("click");
    await flush();
    assert.equal(requests.length, 2);
    assert.doesNotMatch(textOf(body), /new-id/);
    button(body, "Copy token").dispatch("click");
    await flush();
    assert.doesNotMatch(textOf(body), /Copy token/);
    button(body, "Retry activation").dispatch("click");
    await flush();
    assert.deepEqual(requests.slice(2), Array(2).fill(["/mcp-events/new-id/activate", "POST", {}]));
    assert.equal(copies.length, 2);
    assert.match(textOf(body), /new-id/);
    dialogs[0].onClose();
    assert.equal(requests.length, 4);
  });

  test("expired preparations and active grants disappear while the window stays open", async (t) => {
    mockTimers(t.mock.timers, { apis: ["setTimeout", "Date"], now: Date.now() });
    const { body, copies, requests } = await page("project:p1");
    prepare(body);
    await flush();
    const copy = button(body, "Copy token");
    t.mock.timers.tick(300000);
    assert.doesNotMatch(textOf(body), /Copy token/);
    copy.dispatch("click");
    assert.deepEqual(copies, []);
    assert.equal(requests.length, 2);
    const all = await page(null);
    assert.match(textOf(all.body), /old-id/);
    t.mock.timers.tick(3600000);
    assert.doesNotMatch(textOf(all.body), /old-id/);
  });

  test("a copy that completes after the deadline warns that the clipboard token is unusable", async (t) => {
    mockTimers(t.mock.timers, { apis: ["setTimeout", "Date"], now: Date.now() });
    const { body, copies, requests } = await page("project:p1");
    prepare(body);
    await flush();
    t.mock.timers.tick(299999);
    button(body, "Copy token").dispatch("click");
    t.mock.timers.tick(1);
    await flush();
    assert.equal(copies.length, 1);
    assert.equal(requests.length, 2);
    assert.match(textOf(body), /discard the copied token/i);
  });

  test("revoking a grant removed elsewhere clears the stale row", async () => {
    const { body } = await page(null, { removed: true });
    button(body, "Revoke").dispatch("click");
    await flush();
    assert.doesNotMatch(textOf(body), /old-id|already gone/);
  });

  test("project-wide access requires an explicit choice and at least one event", async () => {
    const { body, requests } = await page("project:p1");
    const select = labelled(body, "Audience")[0];
    select.value = "project";
    select.dispatch("change");
    labelled(body, "Expires after")[0].value = "24";
    button(body, "Grant access").dispatch("click");
    await flush();
    assert.equal(requests.length, 1);
    labelled(body, "input.needed")[0].checked = true;
    button(body, "Grant access").dispatch("click");
    await flush();
    assert.deepEqual(requests.at(-1)?.[2], { projectId: "p1", chatId: null, events: ["input.needed"], hours: 24 });
  });
});
