// @ts-check
// The re-read of 11-11 of Cursor through its SDK under the chat's permission switch. The SDK runs inside Filament's
// process and approves Cursor's own tools itself, so what the switch can judge is only what Filament's hands do:
// - the tool lists hold the SDK's own names (1.0.31 knows no `write`: every strict turn failed as its agent opened);
// - a chat stricter than Auto keeps Cursor to the tools that read and plan, with no sub-agents of its own and none of
//   the person's MCP servers whose calls nothing could judge: those Filament's door gives it, which judges each call;
// - every turn with a switch runs on Filament's hands, so a switch moved mid-turn is the one that judges the next call,
//   and a run that goes on past its turn has nothing done for it;
// - Filament's Bash runs a line in the shell that read it;
// - what Filament's hands answer goes through the chat's redaction (p19).
import "./helpers/clean-env.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CursorSdkBridge } from "../src/adapters/agents/cursor-sdk.js";
import { CONNECTOR_PATH } from "../src/adapters/agents/turn-bridge.js";
import { SHELL } from "../src/adapters/tools/shell.js";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { redactorOf } from "../src/core/redact.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE = pathToFileURL(join(HERE, "fixtures", "fake-cursor-sdk.mjs")).href;
const top = mkdtempSync(join(tmpdir(), "filament-sdk-strict-"));
const log = join(top, "sdk.jsonl");
/** @returns {any[]} */
const lines = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

before(() => {
  process.env.FAKE_SDK_LOG = log;
});
after(async () => {
  delete process.env.FAKE_SDK_LOG;
  delete process.env.FAKE_SDK_LATE;
  delete process.env.FAKE_SDK_NO_TOOLS;
  await removeDirs(top);
});

/** Cursor's own tools a chat stricter than Auto keeps: the ones that read and plan, and the MCP family Filament's ride in. */
const KEPT = ["grep", "glob", "ls", "semSearch", "readLints", "webSearch", "webFetch", "updateTodos", "readTodos", "createPlan", "mcp"];
const HANDS = ["shell", "read", "edit", "delete"];

/**
 * A chat on Cursor's SDK with a permission switch (`mode`, moved by `set`), in a folder of its own.
 * @param {string} name @param {{ acp?: any, stateFile?: string, dir?: string }} [o]
 */
const chatOn = (name, { acp = {}, stateFile = undefined, dir = mkdtempSync(join(top, `${name}-`)) } = {}) => {
  const bridge = new CursorSdkBridge(/** @type {any} */ ({ log: () => {}, loader: () => import(FAKE), ...(stateFile ? { stateFile } : {}) }));
  const upstream = { id: name, name, type: "cursor-sdk", apiKey: "ck-test", acp: { cwdDefault: dir, clientBridge: "prompts", hints: false, ...acp } };
  /** @type {import("../src/app/agent/prompt.js").PermissionMode} */
  let mode = "read-only";
  /** @param {string} text @param {string} conv @param {any} [more] */
  const run = (text, conv, more = {}) =>
    bridge.run({
      upstream,
      modelId: "grok-4.6",
      format: "anthropic",
      body: { model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] },
      conversationId: conv,
      onEvent: () => {},
      permits: createAgentPermits({ rules: [], modeNow: () => mode, learned: null }),
      ...more,
    });
  /** What the agent of a turn was last opened with, and its newest message. @param {string} agentId */
  const opened = (agentId) => lines().filter((e) => (e.event === "create" || e.event === "resume") && e.agentId === agentId).at(-1);
  return { bridge, upstream, dir, run, opened, set: (/** @type {typeof mode} */ m) => void (mode = m) };
};

// (fails before: yes — `disallowedTools` named `write`, which @cursor/sdk 1.0.31 does not know: Agent.create threw
// "Unknown tool name(s) in `disallowedTools`: write", and so did Agent.resume, which dropped the chat's agent first)
test("a chat stricter than Auto opens its agent on names the SDK takes, and comes back to the same agent after a restart", async () => {
  const stateFile = join(top, "restart.json");
  const dir = mkdtempSync(join(top, "restart-"));
  const first = chatOn("strict-open", { stateFile, dir });
  /** @type {string} */
  let agentId;
  try {
    for (const mode of /** @type {const} */ (["read-only", "edit", "ask"])) {
      first.set(mode);
      const r = await first.run("hello", `open-${mode}`);
      assert.match(r.text, /^echo\(1\): hello/, `${mode}: the turn ran`);
      assert.deepEqual(first.opened(r.sessionId)?.disallowedTools, [...HANDS, "task", "askQuestion"], `${mode}: Cursor's own hands and sub-agents off, by the SDK's names`);
    }
    first.set("read-only");
    agentId = (await first.run("one", "kept")).sessionId;
  } finally {
    await first.bridge.shutdown();
  }
  // Filament restarted: the chat's agent is resumed by its id, with the same lists.
  const second = chatOn("strict-open", { stateFile, dir });
  try {
    second.set("read-only");
    const r = await second.run("two", "kept");
    assert.equal(r.sessionId, agentId, r.notes.join("\n"));
    assert.match(r.text, /^echo\(2\): two/);
    assert.ok(!r.notes.some((/** @type {string} */ n) => n.includes("could not resume")), r.notes.join("\n"));
    const resumed = lines().filter((e) => e.event === "resume" && e.agentId === agentId).at(-1);
    assert.deepEqual([resumed?.disallowedTools, resumed?.tools], [[...HANDS, "task", "askQuestion"], KEPT]);
  } finally {
    second.bridge.shutdown();
  }
});

// (fails before: yes — nothing read the SDK's refusal: the turn failed with it)
test("a name the loaded SDK does not know is left out, said on the turn's record, and the agent is opened once more", async () => {
  process.env.FAKE_SDK_NO_TOOLS = "semSearch,delete";
  const c = chatOn("other-sdk");
  try {
    c.set("read-only");
    const before = lines().filter((e) => e.event === "refused").length;
    const r = await c.run("hello", "one");
    assert.match(r.text, /^echo\(1\): hello/);
    const o = c.opened(r.sessionId);
    assert.deepEqual([o.tools, o.disallowedTools], [KEPT.filter((n) => n !== "semSearch"), ["shell", "read", "edit", "task", "askQuestion"]]);
    assert.equal(lines().filter((e) => e.event === "refused").length - before, 1, "one refusal, then the open that held");
    assert.ok(
      r.notes.includes("sdk: this @cursor/sdk (fake-1.0) knows no tool named semSearch, delete: Cursor is neither given nor kept from a tool by a name it does not know, and the agent was opened once more without them"),
      r.notes.join("\n"),
    );
    // The next chat's agent opens at once: what the SDK said holds for as long as it is loaded.
    const next = await c.run("hello", "two");
    assert.match(next.text, /^echo\(1\): hello/);
    assert.equal(lines().filter((e) => e.event === "refused").length - before, 1, "no second refusal");
    assert.ok(next.notes.includes("sdk: this @cursor/sdk (fake-1.0) knows no tool named semSearch, delete: Cursor is neither given nor kept from a tool by a name it does not know"), next.notes.join("\n"));
  } finally {
    delete process.env.FAKE_SDK_NO_TOOLS;
    c.bridge.shutdown();
  }
});

// (fails before: yes — `task` was off only where Filament's agent tool stood in, the person's MCP servers went to the
// agent whatever the switch said, and a list of what is off left on every tool it did not name: generateImage,
// applyAgentDiff, whatever the SDK adds)
test("a chat stricter than Auto keeps Cursor to its tools that read and plan, no sub-agents of its own, none of the person's MCP servers; Auto gives them", async () => {
  const servers = { acp: { mcpServers: [{ name: "notes", command: NODE, args: ["notes.js"] }] } };
  const board = [{ name: "board", url: "http://127.0.0.1:9/mcp" }];
  const c = chatOn("strict-tools", servers);
  try {
    for (const mode of /** @type {const} */ (["read-only", "edit", "ask"])) {
      c.set(mode);
      const r = await c.run("hello", `tools-${mode}`, { toolsAt: { mcp: board } });
      const o = c.opened(r.sessionId);
      assert.deepEqual(o.tools, KEPT, `${mode}: only what reads and plans, and the MCP family Filament's own tools ride in`);
      assert.deepEqual(o.disallowedTools, [...HANDS, "task", "askQuestion"], `${mode}: its sub-agents keep tools of their own, so it starts none`);
      assert.equal(o.mcpServers, undefined, `${mode}: none of the person's MCP servers`);
      assert.ok(
        r.notes.includes(`sdk: the MCP servers notes, board are not given to Cursor while the chat's permission is ${mode}: its SDK calls a server's tools unasked, and nothing of theirs could be judged. In Auto it is given them`),
        r.notes.join("\n"),
      );
      assert.ok(
        r.notes.includes(`sdk: the chat's permission is ${mode}: of its own tools Cursor keeps the ones that read and plan (${KEPT.filter((n) => n !== "mcp").join(", ")}); its sub-agents (task), which keep tools of their own, and every other are off`),
        r.notes.join("\n"),
      );
      assert.ok(!r.notes.some((/** @type {string} */ n) => /MCP servers? given to Cursor/.test(n)), r.notes.join("\n"));
      // Filament's hands reach it all the same: they ride in the MCP family.
      const sent = lines().filter((e) => e.event === "send" && e.agentId === r.sessionId).at(-1);
      assert.deepEqual(sent.customTools.slice(0, 5), ["Read", "Write", "Edit", "Bash", "Delete"]);
    }
    c.set("auto");
    const auto = await c.run("hello", "tools-auto", { toolsAt: { mcp: board } });
    const o = c.opened(auto.sessionId);
    assert.deepEqual([o.tools, o.disallowedTools, o.mcpServers], [null, [...HANDS, "askQuestion"], ["notes", "board"]], "Auto: its sub-agents, its other tools and the person's servers");
    assert.ok(auto.notes.includes("mcp: the chat's MCP server given to Cursor: board (http)"), auto.notes.join("\n"));
    // The switch moved between two turns of one chat: the agent is opened again with what the new mode takes.
    c.set("read-only");
    const strict = await c.run("again", "tools-auto", { toolsAt: { mcp: board } });
    assert.equal(strict.sessionId, auto.sessionId);
    assert.deepEqual([c.opened(strict.sessionId).event, c.opened(strict.sessionId).tools, c.opened(strict.sessionId).mcpServers], ["resume", KEPT, undefined]);
  } finally {
    c.bridge.shutdown();
  }
});

// (fails before: yes — a chat stricter than Auto gave Cursor none of the person's servers, though Filament's door could
// judge each call of theirs: s6 g-others)
test("where Filament's MCP door gives the chat's servers, a chat stricter than Auto gives them too, each call judged there; one not at the door is still held", async () => {
  const servers = { acp: { mcpServers: [{ name: "notes", command: NODE, args: ["notes.js"] }] } };
  const base = "http://127.0.0.1:9";
  const board = [{ name: "board", url: `${base}${CONNECTOR_PATH}door-chat/board/sig` }];
  const c = chatOn("strict-door", servers);
  try {
    c.set("read-only");
    const r = await c.run("hello", "door-read-only", { toolsAt: { mcp: board, door: "door-chat" }, mcpBase: base });
    const o = c.opened(r.sessionId);
    assert.deepEqual([o.tools, o.mcpServers], [KEPT, ["board", "filament"]], "what reads and plans, the server at the door, and Filament's own holding the door alone");
    assert.equal(o.mcpUrls.board, `${board[0].url}?door=1&judged=1`, "at an address the door refuses its calls at where nothing judges them, and hands a long one back at");
    assert.match(o.mcpUrls.filament, /^http:\/\/127\.0\.0\.1:9\/mcp\/[0-9a-f]{24}$/);
    assert.equal(c.bridge.contextForMcpToken(o.mcpUrls.filament.split("/").at(-1))?.doorAlone, true);
    assert.ok(r.notes.includes("sdk: a call of board's tools that runs past the SDK's 60 s clock, a card on it still up, is handed back to Cursor running, and Filament's door (its mcp tool, Filament's server holding it alone) waits for its answer"), r.notes.join("\n"));
    assert.ok(r.notes.includes("sdk: the MCP server notes is not given to Cursor while the chat's permission is read-only: its SDK calls a server's tools unasked, and nothing of theirs could be judged. In Auto it is given it"), r.notes.join("\n"));
    assert.ok(r.notes.includes(`sdk: the chat's permission is read-only: of its own tools Cursor keeps the ones that read and plan (${KEPT.filter((n) => n !== "mcp").join(", ")}), and its MCP servers'; its sub-agents (task), which keep tools of their own, and every other are off`), r.notes.join("\n"));
    assert.ok(r.notes.includes("sdk: each call Cursor makes of board's tools is judged by the chat's permission at Filament's MCP door before the server is called: its SDK calls them asking nobody"), r.notes.join("\n"));
    // Auto gives every server, as before, and says which the door judges.
    c.set("auto");
    const auto = await c.run("hello", "door-auto", { toolsAt: { mcp: board, door: "door-chat" }, mcpBase: base });
    assert.deepEqual([c.opened(auto.sessionId).mcpServers, c.opened(auto.sessionId).mcpUrls.board], [["notes", "board", "filament"], `${board[0].url}?door=1&judged=1`]);
    assert.ok(auto.notes.includes("sdk: each call Cursor makes of board's tools is judged by the chat's permission at Filament's MCP door before the server is called: its SDK calls them asking nobody"), auto.notes.join("\n"));
    assert.equal(c.bridge.judgesAtDoor, true);
  } finally {
    c.bridge.shutdown();
  }
});

// (fails before: yes — the switch was read as the turn began: under Auto the agent kept Cursor's own shell and edit,
// which no switch moved since could judge, and was given none of Filament's hands)
test("a turn with a switch runs on Filament's hands whatever the switch says as it begins: moved to Read only mid-turn, it refuses the next write", async () => {
  const c = chatOn("mid-turn");
  const go = join(c.dir, "go");
  process.env.FAKE_SDK_LATE = go;
  /** @type {Promise<any> | null} */
  let turn = null;
  try {
    c.set("auto");
    let sent = false;
    turn = c.run("~late then say so", "switch", { onEvent: (/** @type {any} */ ev) => void (ev.type === "step" && ev.step === "sent" && (sent = true)) });
    await until(() => sent, "the message to go out");
    const agentId = lines().filter((e) => e.event === "send").at(-1).agentId;
    assert.deepEqual([c.opened(agentId).disallowedTools, c.opened(agentId).tools], [[...HANDS, "askQuestion"], null], "Cursor's own shell, read, edit and delete off under Auto too");
    assert.deepEqual(lines().filter((e) => e.event === "send").at(-1).customTools.slice(0, 5), ["Read", "Write", "Edit", "Bash", "Delete"]);
    // The person moves the switch while the agent works; its next write is judged by the switch as it stands now.
    c.set("read-only");
    writeFileSync(go, "");
    const r = await turn;
    const late = lines().find((e) => e.event === "late" && e.agentId === agentId);
    assert.match(late.result, /^Error: refused: .*read-only/i, late.result);
    assert.equal(existsSync(join(c.dir, "late.txt")), false, "nothing written");
    assert.ok(
      r.notes.includes("sdk: Cursor's own shell, read, edit and delete are off in a chat with a permission switch: Filament's hands do that work, each call judged by the switch as it stands then (auto as the turn began)"),
      r.notes.join("\n"),
    );
  } finally {
    // The run is let through whatever was found, so none is left waiting.
    writeFileSync(go, "");
    await turn?.catch(() => {});
    delete process.env.FAKE_SDK_LATE;
    c.bridge.shutdown();
  }
});

// (fails before: yes — a call that came once its turn had ended went by the upstream's policy, allow-all by default:
// in a Read-only chat, a run its stop could not cancel wrote the file)
test("a run that goes on past its turn has nothing judged for it: Filament's hands do nothing, and say why", async () => {
  const c = chatOn("past-turn");
  const go = join(c.dir, "go");
  process.env.FAKE_SDK_LATE = go;
  const stop = new AbortController();
  try {
    c.set("read-only");
    let sent = false;
    const turn = c.run("~nocancel ~late", "late", { signal: stop.signal, onEvent: (/** @type {any} */ ev) => void (ev.type === "step" && ev.step === "sent" && (sent = true)) });
    await until(() => sent, "the message to go out");
    stop.abort();
    const out = await turn;
    assert.equal(out.stopReason, "cancelled", "the turn ended at its stop; the run takes no cancel and goes on");
    writeFileSync(go, "");
    await until(() => lines().some((e) => e.event === "late" && e.agentId === out.sessionId), "the run's late write");
    const late = lines().find((e) => e.event === "late" && e.agentId === out.sessionId);
    assert.equal(late.result, `Error: refused: no turn of the harness chat runs to judge it, so Filament did not edit ${join(c.dir, "late.txt")}`);
    assert.equal(existsSync(join(c.dir, "late.txt")), false, "nothing written");
  } finally {
    delete process.env.FAKE_SDK_LATE;
    c.bridge.shutdown();
  }
});

// (fails before: yes — p19: the custom tools' answers reached Cursor as they were, outside the MCP door's redaction)
test("Filament's hands as Cursor's custom tools answer through the chat's redaction, read as each call begins: unread, nothing is run", async () => {
  const c = chatOn("redact");
  const SECRET = "sk-parity7f3k9q";
  const redact = /** @type {(text: string) => string} */ (redactorOf(["sk-parity[0-9a-z]+"]));
  let unread = false;
  c.bridge.redactOf = (chain) => {
    if (unread) throw new Error("the settings could not be read");
    return chain === "c1" ? redact : null;
  };
  try {
    c.set("auto");
    writeFileSync(join(c.dir, "README.md"), `key=${SECRET}\n`);
    const read = await c.run("~custom read", "redact", { toolsAt: { chain: "c1" } });
    assert.match(read.text, /custom-read:key=\[redacted\]/, read.text);
    const ran = await c.run(`~bash:node -e "console.log('token ${SECRET}')"~ then say so`, "redact", { toolsAt: { chain: "c1" } });
    const said = lines().filter((e) => e.event === "bash" && e.agentId === ran.sessionId).at(-1);
    assert.match(said.result, /^token \[redacted\]/, said.result);
    assert.ok(!`${read.text}${said.result}`.includes(SECRET), "nothing of the secret in what the hands answered");
    // Another chat's redacts nothing: its file reads as it is.
    const plain = await c.run("~custom read", "plain", { toolsAt: { chain: "c2" } });
    assert.match(plain.text, new RegExp(`custom-read:key=${SECRET}`), plain.text);
    unread = true;
    const refused = await c.run(`~bash:node -e "require('fs').writeFileSync('made.txt','')"~ then say so`, "redact", { toolsAt: { chain: "c1" } });
    const none = lines().filter((e) => e.event === "bash" && e.agentId === refused.sessionId).at(-1);
    assert.equal(none.result, "Not run: Filament could not read this chat's settings now, so it cannot keep its secrets out of the answer.");
    assert.equal(existsSync(join(c.dir, "made.txt")), false, "nothing was run");
  } finally {
    c.bridge.shutdown();
  }
});

/** A link at `at` to the folder `to`, a junction on Windows. @param {string} to @param {string} at */
const linkTo = (to, at) => symlinkSync(to, at, process.platform === "win32" ? "junction" : "dir");

// (fails before: yes — Cursor's Write and Edit on Filament's hands went where the path led, through a link in the
// chat's folder to a folder outside it, where the loop's own write and edit are refused)
test("Cursor's Write and Edit on Filament's hands keep to the chat's folder as the loop's own do: through a link in it that leads out, refused in Edit, the folder outside untouched", async () => {
  const c = chatOn("link-out");
  const away = mkdtempSync(join(top, "away-"));
  writeFileSync(join(away, "kept.txt"), "as it was\n");
  linkTo(away, join(c.dir, "out"));
  let n = 0;
  /** What the agent's call of Filament's `name` answered, in a conversation of its own. @param {string} name @param {any} input */
  const call = async (name, input) => (await c.run(`~ctool ${name} ${JSON.stringify(input)}`, `link-out-${++n}`)).text;
  try {
    c.set("edit");
    assert.match(await call("Write", { path: "out/leak.txt", content: "leaked\n" }), /ctool:Error: cannot write .*out[\\/]leak\.txt: ".*out[\\/]leak\.txt" reaches outside the allowed task folder through a link/);
    assert.match(await call("Edit", { path: "out/kept.txt", old_string: "as it was", new_string: "changed" }), /ctool:Error: ".*out[\\/]kept\.txt" reaches outside the allowed task folder through a link/);
    assert.deepEqual([existsSync(join(away, "leak.txt")), readFileSync(join(away, "kept.txt"), "utf8")], [false, "as it was\n"]);
    assert.match(await call("Write", { path: "own.txt", content: "made\n" }), /ctool:Wrote /);
    assert.equal(readFileSync(join(c.dir, "own.txt"), "utf8"), "made\n", "a write inside goes as before");
  } finally {
    c.bridge.shutdown();
  }
});

/**
 * What the agent's call of Filament's Delete answered, in a conversation of its own.
 * @param {ReturnType<typeof chatOn>} c @param {string} path @param {string} conv @param {any} [more]
 */
const deleted = async (c, path, conv, more = {}) => (await c.run(`~ctool Delete ${JSON.stringify({ path })}`, conv, more)).text;

// (fails before: yes — Cursor's Delete on Filament's hands unlinked where the path led: through a link in the chat's
// folder, the file outside it went)
test("Cursor's Delete on Filament's hands keeps to the chat's folder as a write does: through a link in it that leads out, refused in Edit, the file outside kept; the link itself, or a file inside, goes", async () => {
  const c = chatOn("delete-out");
  const away = mkdtempSync(join(top, "away-"));
  writeFileSync(join(away, "kept.txt"), "as it was\n");
  writeFileSync(join(c.dir, "own.txt"), "mine\n");
  linkTo(away, join(c.dir, "out"));
  try {
    c.set("edit");
    assert.match(await deleted(c, "out/kept.txt", "delete-out-1"), /ctool:Error: ".*out[\\/]kept\.txt" reaches outside the allowed task folder through a link/);
    assert.equal(readFileSync(join(away, "kept.txt"), "utf8"), "as it was\n", "the file outside kept");
    assert.match(await deleted(c, "own.txt", "delete-out-2"), /ctool:Deleted /);
    assert.match(await deleted(c, "out", "delete-out-3"), /ctool:Deleted /);
    assert.deepEqual([existsSync(join(c.dir, "own.txt")), existsSync(join(c.dir, "out")), readFileSync(join(away, "kept.txt"), "utf8")], [false, false, "as it was\n"], "the link went, and what it led to stayed");
  } finally {
    c.bridge.shutdown();
  }
});

// (fails before: no — a guard: a fence that held every delete refused both, where a write there is made)
test("Cursor's Delete in Full access, or on the person's yes to a file outside the chat's folder, takes the file away as a write there is made", async () => {
  const c = chatOn("delete-free");
  const away = mkdtempSync(join(top, "away-"));
  writeFileSync(join(away, "free.txt"), "x\n");
  writeFileSync(join(away, "asked.txt"), "x\n");
  linkTo(away, join(c.dir, "out"));
  /** @type {string[]} */
  const asked = [];
  const allow = async (/** @type {any} */ form) => (asked.push(JSON.stringify(form)), { outcome: "answered", answers: { permission: { chosen: ["allow"] } } });
  try {
    c.set("auto");
    assert.match(await deleted(c, "out/free.txt", "delete-free-1"), /ctool:Deleted /);
    c.set("edit");
    assert.match(await deleted(c, join(away, "asked.txt"), "delete-free-2", { asker: allow }), /ctool:Deleted /);
    assert.deepEqual([existsSync(join(away, "free.txt")), existsSync(join(away, "asked.txt"))], [false, false]);
    assert.deepEqual([asked.length, /outside this chat's folder/.test(asked[0])], [1, true], "the outside one was asked, and only it");
  } finally {
    c.bridge.shutdown();
  }
});

// (fails before: yes on Windows — the line was read as bash's and run by cmd.exe, to which a single quote is no quote:
// `cat 'a.txt&echo INJECTED>made.txt'` read as one file to print, and wrote a file)
test("a command the chat's switch read as only reading does only that: Filament's Bash runs it in the shell that read it", async () => {
  const c = chatOn("bash-shell");
  try {
    c.set("read-only");
    writeFileSync(join(c.dir, "a.txt"), "hello\n");
    const r = await c.run("~bash:cat 'a.txt&echo INJECTED>made.txt'~ then say so", "bash");
    const said = lines().find((e) => e.event === "bash" && e.agentId === r.sessionId);
    assert.ok(said, "the command was answered");
    assert.deepEqual(readdirSync(c.dir).sort(), ["a.txt"], `the folder as it was: ${said.result}`);
    // Read only ran it unasked where the switch's reader reads the shell (a bash): it prints one file, of that name or none.
    if (SHELL.kind !== "cmd") assert.match(said.result, /No such file or directory/, said.result);
  } finally {
    c.bridge.shutdown();
  }
});
