// @ts-check
// HarnessV4_Tasks A3 (HarnessV3-RunawayTurns A2, CW-D4): the session's compaction line, handed to Claude Code. Filament
// checks the line between turns only, so one long turn ran past it — the agent composes its own context, and nothing
// told it where the session wants room made. Claude's adapter takes Claude Code's own setting for that at a session's
// opening (`_meta.claudeCode.options.settings.autoCompactWindow`): a harness turn names its session's line in a house
// header, and a session that turn opens carries it. One opened with another line keeps it (the lead's X14d) till its
// cache is gone either way: once its prompt cache ran out, or as it opens again anyway, not for a compaction alone
// (F1); Filament holds a lower line meanwhile. Only while the session makes room by itself
// (`context.compaction.mode: auto`): on Ask, Claude compacting mid-turn is what Ask is there to prevent. The rule, the
// session options, the bridge against its fake, then through the app.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { CLAUDE_COMPACT_RESERVE, CLAUDE_COMPACT_WINDOWS, CLAUDE_FILAMENT_ATTRIBUTION, CLAUDE_NO_ATTRIBUTION, claudeCompactWindow, claudeHooks, planToolset } from "../src/adapters/agents/acp/toolset.js";
import { createUpdateReader, modelWindow } from "../src/adapters/agents/acp/updates.js";
import { COMPACT_WINDOW_FROM, SESSION_ENV_FROM, readProfile } from "../src/adapters/agents/acp/profile.js";
import { CACHE_COLD_HEADER, COMPACTION_HEADER, LINE_HEADER, cacheColdOf, lineOf } from "../src/adapters/agents/compactions.js";
import { packageHome } from "../src/adapters/agents/agent-process.js";
import { ownTested } from "../src/adapters/agents/tested.js";
import { admitHeaders, houseAuth } from "../src/services/house.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { NODE } from "./helpers/runtime.js";

const quiet = () => {};
/** JSON lines of a file, oldest first. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The window Claude Code is given for a line. @param {number} line */
const windowFor = (line) => line + CLAUDE_COMPACT_RESERVE;
/**
 * A session's settings as the fake agent was handed them, its attribution taken out once it is checked (the owner's
 * list of 11-08: no Co-Authored-By line of Claude's, in every session Claude's adapter opens): Filament's line in a
 * harness chat's, the switch on as it ships (the owner's of 11-10), hidden in one no harness chat opens. Filament's hooks
 * too, where it was given them: at the session's own MCP address (`mcpUrl`, the hook door of k1). The line alone, or null.
 * @param {any} settings @param {any} [want] @param {string | null} [mcpUrl]
 */
const withoutAttribution = (settings, want = CLAUDE_FILAMENT_ATTRIBUTION, mcpUrl = null) => {
  if (!settings) return null;
  const { attribution, hooks, ...rest } = settings;
  assert.deepEqual(attribution, want, "every session's attribution, Filament's or hidden, never Claude's");
  if (hooks !== undefined) assert.deepEqual(hooks, mcpUrl ? claudeHooks(mcpUrl) : null, "Filament's hooks, at the session's own address");
  return Object.keys(rest).length ? rest : null;
};

// The answer claude-agent-acp gives `initialize`, as far as the profile reads it.
/** @param {string} version */
const claudeInit = (version) => ({
  protocolVersion: 1,
  agentCapabilities: {
    _meta: { claudeCode: { promptQueueing: true }, authStatus: {} },
    promptCapabilities: { image: true, embeddedContext: true },
    mcpCapabilities: { http: true, sse: true },
    loadSession: true,
    sessionCapabilities: { close: {}, fork: {}, list: {}, resume: {} },
  },
  agentInfo: { name: "@agentclientprotocol/claude-agent-acp", title: "Claude Agent", version },
});

describe("the rule", () => {
  // (fails before: yes — no request named a line: HarnessV4_Tasks A3)
  test("a harness turn names its session's line in a house header alone: tokens, never a client's claim", () => {
    /** @type {any[]} */
    const asked = [{ [LINE_HEADER]: "850000" }, { [LINE_HEADER]: " 170000 " }, { [LINE_HEADER]: "0" }, {}, null, { [LINE_HEADER]: "85%" }, { [LINE_HEADER]: "-5" }, { [LINE_HEADER]: "1e6" }];
    assert.deepEqual(asked.map(lineOf), [850_000, 170_000, null, null, null, null, null, null]);
    const claimed = { [LINE_HEADER]: "5000", "user-agent": "opencode/1.0" };
    const admitted = admitHeaders(claimed);
    assert.equal(admitted.headers[LINE_HEADER], undefined, "a client cannot move an agent's line");
    assert.ok(admitted.setAside.dropped.includes(LINE_HEADER));
    assert.equal(admitHeaders({ ...claimed, ...houseAuth() }).headers[LINE_HEADER], "5000");
  });

  // (fails before: no — a guard the mutation pass asked for: X14d's cold header was house-only, and nothing said so)
  test("a harness turn says its session's prompt cache ran out in a house header alone, never a client's claim", () => {
    /** @type {any[]} */
    const asked = [{ [CACHE_COLD_HEADER]: "1" }, { [CACHE_COLD_HEADER]: " 1 " }, { [CACHE_COLD_HEADER]: "0" }, { [CACHE_COLD_HEADER]: "true" }, {}, null];
    assert.deepEqual(asked.map(cacheColdOf), [true, true, false, false, false, false]);
    const claimed = { [CACHE_COLD_HEADER]: "1", "user-agent": "opencode/1.0" };
    const admitted = admitHeaders(claimed);
    assert.equal(admitted.headers[CACHE_COLD_HEADER], undefined, "a client cannot open an agent's session again");
    assert.ok(admitted.setAside.dropped.includes(CACHE_COLD_HEADER));
    assert.equal(admitHeaders({ ...claimed, ...houseAuth() }).headers[CACHE_COLD_HEADER], "1");
  });

  // Seen live: Claude Code handed 83,000 ignored it whole and read on past it; handed 113,000 it made room on the
  // step that crossed 80,000. So a line is handed as the nearest window Claude Code takes, and the words say where
  // it then acts.
  // (fails before: yes — a 50,000 line was handed as an 83,000 window, which Claude Code drops)
  test("the window is the line plus what Claude Code keeps free, within the windows it takes: under the least it acts past the line, over the most before it", () => {
    assert.deepEqual([CLAUDE_COMPACT_RESERVE, CLAUDE_COMPACT_WINDOWS], [33_000, { least: 100_000, most: 1_000_000 }]);
    const of = (/** @type {number} */ line) => [claudeCompactWindow(line).window, claudeCompactWindow(line).at];
    assert.deepEqual([80_000, 170_000, 850_000].map(of), [[113_000, 80_000], [203_000, 170_000], [883_000, 850_000]]);
    assert.deepEqual([67_000, 66_999, 50_000, 1].map(of), [[100_000, 67_000], [100_000, 67_000], [100_000, 67_000], [100_000, 67_000]]);
    assert.deepEqual([967_000, 967_001, 1_000_000].map(of), [[1_000_000, 967_000], [1_000_000, 967_000], [1_000_000, 967_000]]);
    assert.equal(claudeCompactWindow(80_000).words, "acp: Claude Code is given the session's compaction line, 80,000 tokens (its auto-compact window: 113,000): it makes room by itself when a turn crosses it");
    assert.equal(claudeCompactWindow(50_000).words, "acp: Claude Code is given the least auto-compact window it takes, 100,000 tokens: it makes room by itself at 67,000, past the session's 50,000-token compaction line, which Filament checks between turns");
    assert.equal(claudeCompactWindow(990_000).words, "acp: Claude Code is given the most auto-compact window it takes, 1,000,000 tokens: it makes room by itself at 967,000, before the session's 990,000-token compaction line");
  });

  // (fails before: yes — Filament never handed the line to Claude Code: `autoCompactWindow` appeared nowhere in src/)
  test("a session Claude's adapter opens takes the line as Claude Code's auto-compact window, beside its other options; no other agent is given it", () => {
    const claude = { id: "claude-code", acp: { command: "claude-agent-acp" } };
    /** @param {any} init @param {Record<string, any>} [o] */
    const plan = (init, o = {}) => {
      /** @type {string[]} */
      const notes = [];
      const upstream = o.upstream || claude;
      const p = planToolset({ acp: o.acp || {}, upstream, proc: { initResult: init }, profile: readProfile(init, confirmedOf(upstream)), turn: { bridge: "prompts" }, fullBridge: false, cwd: "/w", mcpBase: null, memoryWanted: false, existingToken: null, notes, line: "line" in o ? o.line : 850_000, modelConfig: o.modelConfig === true, trailer: o.trailer === true, ownHeaders: o.ownHeaders ?? null, atDoor: o.atDoor === true });
      return { options: p.sessionMeta._meta?.claudeCode?.options, line: p.line, window: p.compactWindow, notes };
    };
    const now = claudeInit(COMPACT_WINDOW_FROM);
    assert.equal(readProfile(now).compactWindow, true);
    // Every session's attribution hidden beside the line (the owner's list of 11-08: no Co-Authored-By line).
    const hidden = { attribution: CLAUDE_NO_ATTRIBUTION };
    assert.deepEqual(plan(now), { options: { extraArgs: { "thinking-display": "summarized" }, settings: { ...hidden, autoCompactWindow: windowFor(850_000) } }, line: 850_000, window: 883_000, notes: [] });
    assert.deepEqual([plan(now, { line: 50_000 }).options?.settings, plan(now, { line: 50_000 }).line, plan(now, { line: 50_000 }).window], [{ ...hidden, autoCompactWindow: 100_000 }, 50_000, 100_000], "never a window Claude Code would drop");
    assert.deepEqual(plan(now, { acp: { thoughts: "hide" } }).options, { settings: { ...hidden, autoCompactWindow: windowFor(850_000) } }, "with or without the thinking it is asked to show");
    assert.deepEqual([plan(now, { line: null }).options, plan(now, { line: null }).line, plan(now, { line: null }).window], [{ extraArgs: { "thinking-display": "summarized" }, settings: hidden }, null, null], "no line named: no window, the attribution hidden all the same");
    // An adapter older than the one read taking it, and an agent that isn't Claude's adapter.
    const older = claudeInit("0.86.9");
    assert.deepEqual([readProfile(older).compactWindow, plan(older).options, plan(older).line], [false, { extraArgs: { "thinking-display": "summarized" } }, null]);
    const little = { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: "other", version: "9.0.0" } };
    assert.deepEqual([readProfile(little).compactWindow, plan(little).options, plan(little).line], [false, undefined, null]);
    // The adapter's own model overrides come from a variable of its environment, and options.settings takes their
    // place whole: where the agent's environment sets it, the line is not handed, and the record says why.
    const overridden = plan(now, { modelConfig: true });
    assert.deepEqual([overridden.options, overridden.line], [{ extraArgs: { "thinking-display": "summarized" } }, null]);
    assert.deepEqual(overridden.notes, [
      "acp: the session's compaction line (850,000 tokens) was not handed to Claude Code: the agent's environment sets CLAUDE_MODEL_CONFIG, whose model overrides the session's settings would replace. Claude Code compacts at its own point; Filament checks the line between turns",
      // (fails before: yes — the owner's of 11-10: where its settings cannot go, Claude Code writes its own line, unsaid)
      "acp: claude-code's commit attribution could not be set (the agent's environment sets CLAUDE_MODEL_CONFIG, whose model overrides the session's settings would replace): its commits may end with its own Co-Authored-By line",
    ]);
    assert.deepEqual(plan(older).notes, ["acp: claude-code's commit attribution could not be set (its adapter takes no session settings): its commits may end with its own Co-Authored-By line"], "an adapter before session settings");
    assert.deepEqual(plan(little).notes, [], "an agent that is not Claude's adapter has no attribution to set");
    // (fails before: yes — the owner's of 11-10: Filament's co-author line on, Claude Code's attribution carries it, its
    // pull requests saying they were made with Filament; off, hidden as before)
    const own = { attribution: { commit: "Co-authored-by: Filament <noreply@filamentdev.com>", pr: "Made with [Filament](https://filamentdev.com)" } };
    assert.deepEqual(plan(now, { trailer: true }).options?.settings, { ...own, autoCompactWindow: windowFor(850_000) });
    assert.deepEqual(plan(now, { trailer: true, line: null }).options?.settings, own, "with no line too");
    assert.deepEqual(CLAUDE_FILAMENT_ATTRIBUTION, own.attribution);
    // (fails before: yes — proxy-twice: the person's own settings set Claude Code's headers, which it lays over its
    // process's, and Filament's ask to add nothing never rode its model calls)
    // (fails before: yes — the review of 11-11: the ask rode after their headers wherever its model calls went; it rides
    // where they go to Filament's door, and elsewhere the session's settings say theirs as they are)
    assert.deepEqual(plan(now, { line: null, ownHeaders: "X-Team: a", atDoor: true }).options?.settings, { ...hidden, env: { ANTHROPIC_CUSTOM_HEADERS: "X-Team: a\nx-filament-adds: none" } }, "after theirs, in the tier over them");
    assert.deepEqual(plan(now, { line: null, ownHeaders: "X-Team: a" }).options?.settings, { ...hidden, env: { ANTHROPIC_CUSTOM_HEADERS: "X-Team: a" } }, "its calls go elsewhere: theirs alone");
    assert.deepEqual(plan(now, { line: null, atDoor: true }).options?.settings, hidden, "none of theirs to say: the process's variable carries it, and the settings stay as they were");
    assert.deepEqual(plan(older, { ownHeaders: "X-Team: a", atDoor: true }).notes, [
      "acp: claude-code's model calls go to Filament's door, and its session takes no settings of Filament's here: Filament's ask to add nothing (x-filament-adds: none) does not ride them, and they get Filament's additions again",
      "acp: claude-code's commit attribution could not be set (its adapter takes no session settings): its commits may end with its own Co-Authored-By line",
    ], "where its session takes no settings, said");
    assert.deepEqual(plan(older, { ownHeaders: "X-Team: a" }).notes, [
      "acp: claude-code's model calls here go elsewhere than Filament's door, and its session takes no settings of Filament's: Filament's ask to add nothing (x-filament-adds: none), which its process started with, rides them there",
      "acp: claude-code's commit attribution could not be set (its adapter takes no session settings): its commits may end with its own Co-Authored-By line",
    ], "nor can the ask its process started with be taken off there, said too");
    // (fails before: yes — the review of 11-08: 0.93.0 lays the session's settings over those overrides, yet an agent
    // whose environment set the variable was handed neither the line nor the hidden attribution)
    const laid = plan(claudeInit(SESSION_ENV_FROM), { modelConfig: true });
    assert.deepEqual([laid.options?.settings, laid.line, laid.notes], [{ ...hidden, autoCompactWindow: windowFor(850_000) }, 850_000, []], "0.93.0: the line and the attribution handed over CLAUDE_MODEL_CONFIG");
  });

  // HarnessV4_Tasks A8, seen live 10-13 to 10-17: Claude's adapter names the auto-compact window it was handed as the
  // window until a turn's result names the model's, so a 400,000 line read as 40% of 433,000 mid-turn, and the share
  // set to put it back made the line 930,000 once the model's 1,000,000 came back.
  // (fails before: yes — every size was the model's window)
  test("a size that is the window the session's line handed is the line's, not the model's; the most window Claude Code takes is the 1M models' own", () => {
    const at = (/** @type {number | null} */ line) => (/** @type {any} */ size) => modelWindow(size, { line });
    assert.deepEqual([433_000, 1_000_000, 200_000, 963_000].map(at(400_000)), [null, 1_000_000, 200_000, 963_000]);
    assert.deepEqual([100_000, 113_000].map(at(50_000)), [null, 113_000], "a line under the least: the least is what it handed");
    assert.deepEqual([1_000_000].map(at(990_000)), [1_000_000], "the most is a model's window too");
    assert.deepEqual([433_000, 1_000_000].map(at(null)), [433_000, 1_000_000], "no line handed: whatever it names");
    assert.deepEqual([0, -5, undefined, null, "433000"].map(at(400_000)), [null, null, null, null, null], "no size");
  });

  // (fails before: yes — the meter's live window and the turn's facts were the handed window, mid-turn)
  test("the reader: the meter's figure and the turn's facts name no window where the size is the line's; the result's names the model's", () => {
    /** @type {any[]} */
    const events = [];
    /** @type {any} */
    const out = { tools: [] };
    const read = createUpdateReader({ out, conv: { line: 400_000 }, turn: {}, onEvent: (/** @type {any} */ e) => events.push(e), notes: [] });
    const sizes = () => events.filter((e) => e.type === "usage").map((e) => e.usage.size);
    read({ sessionUpdate: "usage_update", used: 52_000, size: 433_000 });
    assert.deepEqual([out.context, sizes()], [{ used: 52_000, size: null, cost: null }, [null]]);
    read({ sessionUpdate: "usage_update", used: 61_000, size: 1_000_000, cost: { amount: 0.25, currency: "USD" } });
    assert.deepEqual([out.context, sizes()], [{ used: 61_000, size: 1_000_000, cost: 0.25 }, [null, 1_000_000]]);
  });
});

describe("Claude's adapter at the version Filament pins", () => {
  // The pin (HarnessV4_Tasks A3, X14d): Filament relies on four things of the adapter that no protocol declares. Where
  // the version tested-agents.json pins is on this computer's PATH, its own files are read for them, so a pin that moves
  // one fails here and not in a chat. Filament's own install of it lives in its data folder, which no test reads.
  const pinned = ownTested().agents["claude-code"]?.version ?? null;
  const home = packageHome("claude-agent-acp", "@agentclientprotocol/claude-agent-acp");
  const skip = !pinned ? "tested-agents.json pins no Claude adapter" : !home ? `claude-agent-acp is not on the PATH here (Filament pins ${pinned})` : home.version !== pinned ? `the claude-agent-acp on the PATH is ${home.version}; Filament pins ${pinned}` : false;
  test("it takes `options.settings` from a session's `_meta`, opens the session again when they change, and its Claude Code knows `autoCompactWindow`", { skip }, () => {
    const folder = String(home?.folder);
    const agent = readFileSync(join(folder, "dist", "v1", "acp-agent.js"), "utf8");
    assert.match(agent, /const userProvidedOptions = sessionMeta\?\.claudeCode\?\.options;/, `${pinned}: a session's options come from _meta.claudeCode.options`);
    assert.match(agent, /const configuredSettingsObject = await configuredSettings\(userProvidedOptions\?\.settings, params\.cwd\);/, `${pinned}: options.settings is read`);
    assert.match(agent, /\.\.\.\(settings && \{ settings \}\),/, `${pinned}: and given to its Claude Code`);
    const env = readFileSync(join(folder, "dist", "session-env.js"), "utf8");
    assert.match(env, /return modelConfig \? \{ \.\.\.modelConfig, \.\.\.object \} : object;/, `${pinned}: over the model's own config, the session's keys winning`);
    const providers = readFileSync(join(folder, "dist", "providers.js"), "utf8");
    assert.match(providers, /const settings = \{\s*\.\.\.configured,/, `${pinned}: a provider's route keeps the session's keys`);
    const fingerprint = readFileSync(join(folder, "dist", "v1", "session-fingerprint.js"), "utf8");
    const rebuilds = /const OPTION_REBUILDS_SESSION = \{([\s\S]*?)\n\};/.exec(fingerprint)?.[1] || "";
    assert.match(rebuilds, /\n\s+settings: true,/, `${pinned}: changed settings open the session again (its fingerprint)`);
    // The SDK is the adapter's own, or one npm put beside it.
    let sdk = "";
    for (let at = folder; !sdk && dirname(at) !== at; at = dirname(at)) {
      const f = join(at, "node_modules", "@anthropic-ai", "claude-agent-sdk", "sdk.d.ts");
      if (existsSync(f)) sdk = readFileSync(f, "utf8");
    }
    assert.match(sdk, /\* Auto-compact window size\s*\n\s*\*\/\s*\n\s*autoCompactWindow\?: number;/, `${pinned}: Claude Code's settings have autoCompactWindow`);
  });
});

let dir = "";
before(() => {
  dir = mkdtempSync(join(tmpdir(), "filament-agent-compaction-line-"));
});
after(async () => {
  await removeDirs(dir);
});
/** A request's body. @param {string} text */
const bodyOf = (text) => ({ model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] });
/** A harness turn's headers: the chat's newest compaction, and its line where it names one. @param {number | null} line */
const harness = (line) => ({ [COMPACTION_HEADER]: "0", ...(line == null ? {} : { [LINE_HEADER]: String(line) }) });

describe("an ACP agent's session", () => {
  /** @type {AcpBridge} */ let bridge;
  /** @param {string} id @param {Record<string, string>} [env] */
  const up = (id, env = {}) => ({
    id,
    name: id,
    type: "acp",
    acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CALLS: join(dir, `${id}-calls.jsonl`), FAKE_ACP_LOG: join(dir, `${id}-prompts.jsonl`), FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close", ...env }, cwdDefault: dir, permissions: "allow-all" },
  });
  /** The sessions an agent was asked to open, each with the settings it was given. @param {string} id */
  const opens = (id) => lines(join(dir, `${id}-calls.jsonl`)).filter((c) => /^session\/(new|load|resume)$/.test(c.method)).map((c) => [c.method, withoutAttribution(c.settings, CLAUDE_NO_ATTRIBUTION, c.mcpUrl)]);
  before(() => {
    bridge = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile: join(dir, "acp-sessions.json") }));
  });
  after(() => bridge.shutdown());
  /** @param {any} upstream @param {string} text @param {Record<string, string>} headers @param {string} [chat] */
  const turn = (upstream, text, headers, chat = "chat") => bridge.run({ upstream, modelId: "fake-a", format: "anthropic", body: bodyOf(text), conversationId: chat, headers, onEvent: () => {} });

  // (fails before: yes — a session was opened with no line, whatever its chat's was)
  test("is opened with its chat's line, and kept while the line stands", async () => {
    const one = await turn(up("claude"), "one", harness(170_000));
    assert.deepEqual(opens("claude"), [["session/new", { autoCompactWindow: windowFor(170_000) }]]);
    assert.ok(one.notes.includes(`acp: Claude Code is given the session's compaction line, 170,000 tokens (its auto-compact window: ${windowFor(170_000).toLocaleString()}): it makes room by itself when a turn crosses it`), one.notes.join("\n"));
    // (fails before: yes — a turn's result said nothing of where its agent makes room by itself, HarnessV4_Tasks U3-2)
    assert.deepEqual(one.point, { at: 170_000, line: 170_000 }, "the point the meter draws: the line itself");
    const two = await turn(up("claude"), "two", harness(170_000));
    assert.equal(opens("claude").length, 1, "the line stands: the session goes on as it is");
    assert.ok(!two.notes.some((/** @type {string} */ n) => /compaction line/.test(n)), "said once, when the session takes it");
    assert.deepEqual(two.point, { at: 170_000, line: 170_000 }, "and its point with it");
  });

  // (fails before: yes — the lead's X14d: every move of the line opened the session again, which wrote again what its
  // session held; D1 "refined A": the new window waits till the session's cache is gone)
  test("a moved line keeps the live session, down, up or gone: Filament holds a lower one, and a higher one waiting is said once", async () => {
    const one = await turn(up("claude"), "one", harness(170_000), "moves");
    const was = opens("claude").length;
    const down = await turn(up("claude"), "two", harness(100_000), "moves");
    assert.equal(opens("claude").length, was, "down: the session goes on as it is");
    assert.equal(down.sessionId, one.sessionId);
    assert.deepEqual(down.point, { at: 170_000, line: 170_000 }, "Claude Code's own point is where it was; Filament holds the line under it");
    assert.ok(!down.notes.some((/** @type {string} */ n) => /auto-compact window its session opened with/.test(n)), down.notes.join("\n"));
    const raised = await turn(up("claude"), "three", harness(200_000), "moves");
    assert.equal(opens("claude").length, was, "up: nor then");
    assert.ok(raised.notes.includes("acp: Claude Code keeps the auto-compact window its session opened with: it makes room by itself at 170,000 tokens, before the chat's 200,000-token line, until its prompt cache runs out or it is opened again"), raised.notes.join("\n"));
    const again = await turn(up("claude"), "four", harness(200_000), "moves");
    assert.ok(!again.notes.some((/** @type {string} */ n) => /auto-compact window its session opened with/.test(n)), "said once for the line");
    const gone = await turn(up("claude"), "five", harness(null), "moves");
    assert.equal(opens("claude").length, was, "gone: nor then");
    assert.ok(gone.notes.includes("acp: Claude Code keeps the auto-compact window its session opened with: it makes room by itself at 170,000 tokens, where the chat names no line now, until its prompt cache runs out or it is opened again"), gone.notes.join("\n"));
    assert.equal(lines(join(dir, "claude-prompts.jsonl")).at(-1).prompt, "five", "nothing seeded: the session has the chat");
    // Back on the window it opened with, a later move up is said again.
    const raisedWords = "acp: Claude Code keeps the auto-compact window its session opened with: it makes room by itself at 170,000 tokens, before the chat's 200,000-token line, until its prompt cache runs out or it is opened again";
    await turn(up("claude"), "six", harness(170_000), "moves");
    assert.ok((await turn(up("claude"), "seven", harness(200_000), "moves")).notes.includes(raisedWords));
    await turn(up("claude"), "eight", harness(170_000), "moves");
    const raisedAgain = await turn(up("claude"), "nine", harness(200_000), "moves");
    assert.ok(raisedAgain.notes.includes(raisedWords), raisedAgain.notes.join("\n"));
    assert.equal(opens("claude").length, was, "never opened again");
  });

  // (fails before: yes — the lead's F1, g5: right after the agent's /compact the session was opened again for a moved
  // line's window, here a second open. A compaction leaves the cache warm, and nothing tells beforehand that a reopen
  // would read it, so it is no free moment: the window waits for the cache to run out, Filament holding the line.)
  test("right after Filament's own compaction, a moved line's window waits all the same: the session goes on as it is till its cache runs out", async () => {
    const upstream = up("claude-i", { FAKE_ACP_OWN_COMPACT: "1" });
    const at = (/** @type {number} */ line, /** @type {number} */ base) => ({ [COMPACTION_HEADER]: String(base), [LINE_HEADER]: String(line) });
    const one = await turn(upstream, "one", at(170_000, 0), "i");
    await turn(upstream, "two", at(100_000, 0), "i");
    assert.equal(opens("claude-i").length, 1, "moved: kept");
    await bridge.compactOwn({ upstream, conversationId: "i", base: 0, keep: "", fork: false, record: () => 1 });
    const three = await turn(upstream, "three", at(100_000, 1), "i");
    assert.equal(opens("claude-i").length, 1, "compacted, warm: not opened again");
    assert.equal(three.sessionId, one.sessionId);
    assert.ok(!three.notes.some((/** @type {string} */ n) => /resumed again|loaded again/.test(n)), three.notes.join("\n"));
    assert.deepEqual(three.point, { at: 170_000, line: 170_000 }, "Claude Code's own point stands; Filament holds the line under it");
    // Its cache gone by the page's clock, it takes the line.
    const cold = await turn(upstream, "four", { ...at(100_000, 1), [CACHE_COLD_HEADER]: "1" }, "i");
    assert.deepEqual(opens("claude-i").at(-1), ["session/resume", { autoCompactWindow: windowFor(100_000) }]);
    assert.deepEqual(cold.point, { at: 100_000, line: 100_000 });
  });

  test("the first turn after the session's prompt cache ran out takes the moved line's window", async () => {
    const upstream = up("claude-ii");
    const one = await turn(upstream, "one", harness(170_000), "ii");
    await turn(upstream, "two", harness(100_000), "ii");
    assert.equal(opens("claude-ii").length, 1, "warm: kept");
    const cold = await turn(upstream, "three", { ...harness(100_000), [CACHE_COLD_HEADER]: "1" }, "ii");
    assert.deepEqual(opens("claude-ii").at(-1), ["session/resume", { autoCompactWindow: windowFor(100_000) }]);
    assert.ok(cold.notes.includes(`acp: session ${one.sessionId.slice(0, 8)} resumed again: its compaction line moved from 170,000 to 100,000 tokens, and its prompt cache ran out: opened again now, with no warm cache to lose`), cold.notes.join("\n"));
    // Cold, the line where it stands: nothing to open again for.
    await turn(upstream, "four", { ...harness(100_000), [CACHE_COLD_HEADER]: "1" }, "ii");
    assert.equal(opens("claude-ii").length, 2);
  });

  test("a session opened again for something else takes the moved line's window with it; one the agent compacted itself in a turn keeps its own", async () => {
    const upstream = up("claude-iii", { FAKE_ACP_SAVED_DIR: join(dir, "saved-iii") });
    const one = await turn(upstream, "one ~ran", harness(170_000), "iii");
    await turn(upstream, "two ~ran", harness(100_000), "iii");
    const conv = [...bridge.convs.values()].find((/** @type {any} */ c) => c.sessionId === one.sessionId);
    bridge.killProcess(String(conv.procKey));
    await until(() => !conv.procKey || null, "the agent's process gone");
    const three = await turn(upstream, "three ~ran", harness(100_000), "iii");
    assert.deepEqual(opens("claude-iii").at(-1), ["session/resume", { autoCompactWindow: windowFor(100_000) }], "opened again in a new process, with the line as it stands");
    assert.deepEqual(three.point, { at: 100_000, line: 100_000 });
    // The agent's own compaction in a turn: the turn's requests after it wrote the cache the next turn reads.
    const own = up("claude-own");
    await turn(own, "one", harness(170_000), "own");
    await turn(own, "two ~compactthen", harness(170_000), "own");
    await turn(own, "three", harness(100_000), "own");
    assert.equal(opens("claude-own").length, 1, "kept");
  });

  // (fails before: yes — each line was its own window, so a line moved under the least opened the session again for
  // a window Claude Code drops)
  test("lines under the least window Claude Code takes are one window to it: said as that, and a move among them opens nothing again", async () => {
    const low = await turn(up("claude"), "one", harness(50_000), "low");
    const was = opens("claude").length;
    assert.deepEqual(opens("claude").at(-1), ["session/new", { autoCompactWindow: 100_000 }]);
    assert.ok(low.notes.includes(claudeCompactWindow(50_000).words), low.notes.join("\n"));
    assert.deepEqual(low.point, { at: 67_000, line: 50_000 }, "it makes room at 67,000, past the line");
    await turn(up("claude"), "two", harness(60_000), "low");
    assert.equal(opens("claude").length, was, "60,000 asks the same 100,000 window");
    // The session's line is the chat's now: the next move is told from it, and taken once its cache ran out.
    const up2 = await turn(up("claude"), "three", { ...harness(80_000), [CACHE_COLD_HEADER]: "1" }, "low");
    assert.deepEqual(opens("claude").at(-1), ["session/resume", { autoCompactWindow: 113_000 }]);
    assert.ok(up2.notes.includes(`acp: session ${low.sessionId.slice(0, 8)} resumed again: its compaction line moved from 60,000 to 80,000 tokens, and its prompt cache ran out: opened again now, with no warm cache to lose`), up2.notes.join("\n"));
  });

  // (fails before: yes — the session opened again in its own process for the line kept what its transcript had saved
  // before, a new session's nothing, though Claude's adapter had Claude Code's exit write its totals as it opened it so:
  // once its agent was killed, the turn that opened it in a new process booked 0.0618 for a run of 0.0309, and its
  // tokens twice)
  test("a session opened again in its own process for a moved line, its agent killed after, books the next turn's cost as not known: what its transcript saved as it was opened again is not Filament's", async () => {
    const upstream = up("claude-saved", { FAKE_ACP_SAVED_DIR: join(dir, "saved") });
    const one = await turn(upstream, "one ~ran", harness(170_000), "saved");
    const two = await turn(upstream, "two ~ran", { ...harness(100_000), [CACHE_COLD_HEADER]: "1" }, "saved");
    assert.ok(two.notes.includes(`acp: session ${one.sessionId.slice(0, 8)} resumed again: its compaction line moved from 170,000 to 100,000 tokens, and its prompt cache ran out: opened again now, with no warm cache to lose`), two.notes.join("\n"));
    const conv = [...bridge.convs.values()].find((/** @type {any} */ c) => c.sessionId === one.sessionId);
    const key = String(conv.procKey);
    bridge.killProcess(key);
    await until(() => !conv.procKey || null, "the agent's process gone");
    const three = await turn(upstream, "three ~ran", harness(100_000), "saved");
    assert.equal(three.sessionId, one.sessionId);
    assert.deepEqual([one.context?.cost, three.context?.cost ?? null], [0.0309, null]);
    assert.match(String(three.costUnseen), /opened again/);
    const { input, output, cacheRead, cacheWrite } = three.usage || {};
    assert.deepEqual({ input, output, cacheRead, cacheWrite }, { input: 10, output: 46, cacheRead: 100, cacheWrite: 2000 }, "its own run's tokens, once");
  });

  test("an outside client's request leaves the session's line as it is; an agent that is not Claude's adapter is handed none", async () => {
    await turn(up("claude"), "one", harness(170_000), "shared");
    const was = opens("claude").length;
    // A request that names no compaction is no harness turn: its client says nothing of the chat's line.
    await turn(up("claude"), "two", {}, "shared");
    await turn(up("claude"), "three", harness(170_000), "shared");
    assert.equal(opens("claude").length, was, "not opened again for it, nor after it");

    const other = await turn(up("other", { FAKE_ACP_CLAUDE: "" }), "one", harness(170_000));
    await turn(up("other", { FAKE_ACP_CLAUDE: "" }), "two", harness(100_000));
    assert.deepEqual(opens("other"), [["session/new", null]], "no window, and a moved line opens nothing again");
    assert.ok(!other.notes.some((/** @type {string} */ n) => /compaction line/.test(n)));
    assert.equal(other.point, undefined, "nor a point to draw");
  });

  // (fails before: yes — HarnessV4_Tasks A8: the turn named the window its line handed as its model's)
  test("a turn whose agent names the window its line handed names none of the model's; any other size it names stands", async () => {
    const handed = await turn(up("claude"), "one ~window 203000", harness(170_000), "named");
    assert.deepEqual(handed.context, { used: 1200, size: null, cost: null });
    const own = await turn(up("claude"), "two ~window 1000000", harness(170_000), "named");
    assert.deepEqual(own.context, { used: 1200, size: 1_000_000, cost: null });
    const other = await turn(up("other", { FAKE_ACP_CLAUDE: "" }), "one ~window 203000", harness(170_000), "named");
    assert.equal(other.context.size, 203_000, "an agent handed no line names its own window, whatever it is");
  });
});

describe("through the app: the session's line reaches its agent", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  const opens = () => lines(join(root, "calls.jsonl")).filter((c) => /^session\/(new|load|resume)$/.test(c.method)).map((c) => [c.method, withoutAttribution(c.settings, CLAUDE_FILAMENT_ATTRIBUTION, c.mcpUrl)]);
  /** What a run said of its window and of where its agent makes room by itself (its `window` events). @param {string} runId */
  const windowsSaid = async (runId) =>
    (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events
      .filter((/** @type {any} */ e) => e.type === "window")
      .map((/** @type {any} */ e) => ({ window: e.window, source: e.source, usable: e.usable }));
  /** How far on from now the sessions' clock reads: an agent's cache runs out for the send that moves it on. */
  let late = 0;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-agent-compaction-line-app-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    shim = await startApp({
      overrides: { sessionsNow: () => Date.now() + late },
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "ag", name: "ag", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CALLS: join(root, "calls.jsonl"), FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          // The same agent where it compacts its own session when asked (AC5-5).
          { id: "agown", name: "agown", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CALLS: join(root, "calls-own.jsonl"), FAKE_ACP_CLAUDE: "1", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
          { match: "agown/*", upstream: "agown", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  // (fails before: yes — the harness named its chat's compaction and never its line; and the lead's X14d: every changed
  // share opened the session again, which wrote again what it held)
  test("the share the session chose of the window its agent named, which its session takes once its cache ran out; a changed share so, and it is the same line whether a message asks first or not", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain" } })).json()).id);
    /** @param {string} content @param {boolean} [cold]  sent once the agent's cache ran out, by the page's clock */
    const say = async (content, cold = false) => {
      if (cold) late = 2 * 60 * 60_000;
      try {
        const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false, ...(cold ? { sendAsIs: true } : {}) } });
        assert.equal(res.status, 200, await res.clone().text());
      } finally {
        late = 0;
      }
    };
    /** @param {Record<string, any>} compaction */
    const set = async (compaction) => {
      const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { context: { compaction } } } });
      assert.equal(res.status, 200, await res.clone().text());
    };
    /** Where the newest turn's facts say the agent makes room by itself (HarnessV4_Tasks U3-2). */
    const point = async () => {
      const tr = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
      return tr.turns.at(-1)?.facts?.context?.point ?? null;
    };
    // Nobody knows the agent's window before its first turn says it: the session opens with no line.
    await say("one ~holds 1000");
    assert.deepEqual(opens(), [["session/new", null]]);
    assert.equal(await point(), null, "nor a point");
    // It named a 200,000-token window: 85% of it, which the live session takes once its cache ran out.
    await say("two ~holds 2000");
    assert.equal(opens().length, 1, "warm: the session goes on as it is");
    await say("three ~holds 3000", true);
    assert.deepEqual(opens().at(-1), ["session/resume", { autoCompactWindow: windowFor(170_000) }]);
    // (fails before: yes — the turn's facts said nothing of where the agent makes room, so the page could not draw it)
    assert.deepEqual(await point(), { at: 170_000, line: 170_000 }, "the turn's facts carry the point for the page");
    await say("four ~holds 4000");
    assert.equal(opens().length, 2, "the line stands");
    await set({ thresholdPercent: 50 });
    await say("five ~holds 5000");
    assert.equal(opens().length, 2, "moved, warm: kept");
    await say("six ~holds 6000", true);
    assert.deepEqual(opens().at(-1), ["session/resume", { autoCompactWindow: windowFor(100_000) }]);
    // (fails before: yes — HarnessV4_Tasks C26: a session that asks was handed no line, so its agent made room at a
    // point of its own in the middle of a turn, past the share the session chose)
    assert.equal((await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`)).json()).effective.context.compaction.mode, "ask", "the session asks first: the default");
    await set({ mode: "auto" });
    await say("seven ~holds 7000");
    assert.equal(opens().length, 3, "the line stands: asking is a message's, and a turn that is running makes room by itself either way");
    assert.deepEqual(await point(), { at: 100_000, line: 100_000 });
  });

  // (fails before: yes — the P0 review of 12-18, rv3: a send that found the agent's cache cold made room at the line by
  // the agent's own compaction, then went out saying the cold it found before that compaction, so Claude Code's session
  // was opened again for the moved line right after it — which F1 holds is no free reopen either)
  test("a cold send that makes room by the agent's own compaction goes on in that session: the moved line waits for its next cold send", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "agown/fake-rv3", preset: "plain", settings: { context: { compaction: { mode: "auto", agent: "own" } } } } })).json()).id);
    const calls = () => lines(join(root, "calls-own.jsonl"));
    const opened = () => calls().filter((c) => /^session\/(new|load|resume)$/.test(c.method)).map((c) => [c.method, c.settings?.autoCompactWindow ?? null]);
    // Filament's clocks move on together, as they do: the sessions' and the archive's, which dates a compaction.
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const clock = archive.now;
    archive.now = () => clock.call(archive) + late;
    try {
      /** @param {string} content @param {number} [hours]  how far on the clocks read: past the cache of the turn before */
      const say = async (content, hours = 0) => {
        late = hours * 60 * 60_000;
        try {
          const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false, ...(hours ? { sendAsIs: true } : {}) } });
          assert.equal(res.status, 200, await res.clone().text());
        } finally {
          late = 0;
        }
      };
      await say("one ~holds 1000");
      await say("two ~holds 2000");
      await say("three ~holds 3000", 2);
      assert.deepEqual(opened(), [["session/new", null], ["session/resume", windowFor(170_000)]], "the line taken at a cold send");
      await say("four ~holds 150000");
      const set = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { thresholdPercent: 50 } } } } });
      assert.equal(set.status, 200);
      await say("five", 2);
      assert.equal(calls().filter((c) => c.method === "own compact").length, 1, "the agent made room in its own session");
      assert.deepEqual(opened().length, 2, "and the turn went on in that session: no reopen right after its compaction");
      await say("six", 4);
      assert.deepEqual(opened().at(-1), ["session/resume", windowFor(100_000)], "its next cold send takes the moved line's window");
    } finally {
      archive.now = clock;
    }
  });

  // (fails before: no — pinned for the lead's F1: the window an agent named for a model is kept by agent and model
  // (agent-windows.test.js), so a chat's first open carries its line where an earlier session of that model named it, and
  // needs no reopen to take it later; a model nobody named yet opens with none, Filament holding the line once it is said)
  test("a new chat on a model whose window its agent named before opens with its line; one on a model nobody named opens with none", async () => {
    /** @param {string} model */
    const chat = async (model) => String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain" } })).json()).id);
    /** @param {string} id @param {string} content */
    const say = async (id, content) => {
      const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
      assert.equal(res.status, 200, await res.clone().text());
    };
    const was = opens().length;
    await say(await chat("ag/fake-k"), "one ~holds 1000");
    assert.deepEqual(opens().slice(was), [["session/new", null]], "nobody named fake-k's window yet");
    await say(await chat("ag/fake-k"), "one ~holds 1000");
    assert.deepEqual(opens().at(-1), ["session/new", { autoCompactWindow: windowFor(170_000) }], "85% of the 200,000 its first chat named, at the open");
    await say(await chat("ag/fake-m"), "one ~holds 1000");
    assert.deepEqual(opens().at(-1), ["session/new", null], "another model's window is not its");
  });

  // The owner's word of 10-25: "the agents that are run by you or as side agents. they should get the default 85%
  // compaction line threshold of the context window model offers".
  // (fails before: yes — a sub-agent's run named no line: Claude Code under it compacted at a point of its own)
  test("a side agent on Claude Code is handed its own line, 85% of its agent's window, whatever its session's", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain", settings: { context: { compaction: { thresholdPercent: 50 } } } } })).json()).id);
    // A turn of the chat names the agent's window (200,000), as it does at the end of every turn.
    const said = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "one ~holds 1000", stream: false } });
    assert.equal(said.status, 200, await said.clone().text());
    const was = opens().length;
    const spawn = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt: "look aside", description: "Aside", deliver: false } });
    assert.equal(spawn.status, 200, await spawn.clone().text());
    const sa = (await spawn.json()).subagent;
    const ran = await until(async () => {
      const { subagents } = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json();
      const s = subagents.find((/** @type {any} */ x) => x.id === sa.id);
      return s && s.status !== "running" ? s : null;
    }, "the side agent's run to end");
    assert.equal(ran.status, "done", JSON.stringify(ran));
    assert.deepEqual(opens().slice(was), [["session/new", { autoCompactWindow: windowFor(170_000) }]], "its own session, opened with 85% of 200,000 — not the session's 50%");
    const rec = await shim.record(String(ran.runId));
    assert.ok((rec.changes || []).includes(`acp: Claude Code is given its own compaction line, 170,000 tokens (its auto-compact window: ${windowFor(170_000).toLocaleString()}): it makes room by itself when a turn crosses it`), JSON.stringify(rec.changes));
    // The owner's of 11-12: a running sub-agent's card says what its context holds, and where it compacts.
    // (fails before: yes — its run said neither its window nor its line: its card had nothing to weigh its count against)
    assert.deepEqual(await windowsSaid(String(ran.runId)), [{ window: 200_000, source: "agent", usable: 170_000 }], "its run says its window and where its agent makes room, once");
  });

  // (fails before: no — a guard: a side agent whose model's window nobody knows is handed no line, and says none)
  test("a side agent whose window nobody knows yet says no line: its agent's own count names the window", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-unknown", preset: "plain" } })).json()).id);
    const spawn = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt: "look aside ~holds 60000", description: "Aside", deliver: false } });
    assert.equal(spawn.status, 200, await spawn.clone().text());
    const sa = (await spawn.json()).subagent;
    const ran = await until(async () => {
      const { subagents } = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json();
      const s = subagents.find((/** @type {any} */ x) => x.id === sa.id);
      return s && s.status !== "running" ? s : null;
    }, "the side agent's run to end");
    assert.equal(ran.status, "done", JSON.stringify(ran));
    assert.deepEqual(await windowsSaid(String(ran.runId)), [], "no window of Filament's, no line handed: nothing is said");
    const events = (await (await shim.api(`/api/runs/${encodeURIComponent(String(ran.runId))}/events?since=0&limit=5000`)).json()).events;
    assert.deepEqual(events.filter((/** @type {any} */ e) => e.type === "held").map((/** @type {any} */ e) => [e.tokens, e.window]), [[60_000, 200_000]], "its agent's count, with the window it names");
  });

  // The owner's word of 11-02: a side agent's line is the lower of 400K and 85% of its window — "the sweet spot i have
  // found ... is 400K".
  // (fails before: yes — a side agent on a 1M window was handed 850,000, an auto-compact window of 883,000)
  test("a side agent on Claude Code whose window is 1M is handed 400,000, not 85% of it", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-big", preset: "plain" } })).json()).id);
    // A turn of the chat names the agent's window, 1,000,000, as it does at the end of every turn.
    const said = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "one ~window 1000000", stream: false } });
    assert.equal(said.status, 200, await said.clone().text());
    const was = opens().length;
    const spawn = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt: "look aside", description: "Aside", deliver: false } });
    assert.equal(spawn.status, 200, await spawn.clone().text());
    const sa = (await spawn.json()).subagent;
    const ran = await until(async () => {
      const { subagents } = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json();
      const s = subagents.find((/** @type {any} */ x) => x.id === sa.id);
      return s && s.status !== "running" ? s : null;
    }, "the side agent's run to end");
    assert.equal(ran.status, "done", JSON.stringify(ran));
    assert.deepEqual(opens().slice(was), [["session/new", { autoCompactWindow: windowFor(400_000) }]]);
    assert.deepEqual(await windowsSaid(String(ran.runId)), [{ window: 1_000_000, source: "agent", usable: 400_000 }], "40% of its window, which its card says");
  });

  // GitHub #7: that ceiling is a setting, `agentLoop.subagents.lineMost`, read as a side agent starts and kept on it: a
  // line moved under a running Claude Code would open its session again.
  // (fails before: yes — the ceiling was the code's own 400,000: an auto-compact window of 400,000's, whatever was set)
  test("a side agent on Claude Code is handed the ceiling set when it started; changed since, its follow-up goes on in its session at that line, and one started after takes the new — 0: 85% of the window", async () => {
    /** @param {number | null} v */
    const setLineMost = async (v) => {
      const r = await shim.api("/api/config/fields", { method: "PATCH", body: v === null ? { unset: ["agentLoop.subagents.lineMost"] } : { set: { "agentLoop.subagents.lineMost": v } } });
      assert.equal(r.status, 200, await r.clone().text());
    };
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-big", preset: "plain" } })).json()).id);
    const said = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "one ~window 1000000", stream: false } });
    assert.equal(said.status, 200, await said.clone().text());
    /** @param {string} prompt */
    const launch = async (prompt) => {
      const spawn = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt, description: "Aside", deliver: false } });
      assert.equal(spawn.status, 200, await spawn.clone().text());
      return String((await spawn.json()).subagent.id);
    };
    /** @param {string} sa @param {number} n */
    const ended = (sa, n) =>
      until(async () => {
        const { subagents } = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json();
        const s = subagents.find((/** @type {any} */ x) => x.id === sa);
        return s && s.status !== "running" && s.exchanges.length > n ? s : null;
      }, `exchange ${n} to end`);
    /** The sessions opened since the `was`-th: how, and which. @param {number} was */
    const which = (was) => lines(join(root, "calls.jsonl")).filter((c) => /^session\/(new|load|resume)$/.test(c.method)).slice(was).map((c) => [c.method, c.sessionId]);
    try {
      await setLineMost(250_000);
      let was = opens().length;
      const sa = await launch("look aside");
      const one = await ended(sa, 0);
      assert.deepEqual(opens().slice(was), [["session/new", { autoCompactWindow: windowFor(250_000) }]]);
      const [[, own]] = which(was);
      assert.deepEqual(await windowsSaid(String(one.exchanges[0].runId)), [{ window: 1_000_000, source: "agent", usable: 250_000 }]);
      await setLineMost(0);
      was = opens().length;
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents/${encodeURIComponent(sa)}/follow-up`, { method: "POST", body: { prompt: "and the rest" } });
      assert.equal(r.status, 200, await r.clone().text());
      const two = await ended(sa, 1);
      assert.equal(two.exchanges[1].status, "done", JSON.stringify(two.exchanges[1]));
      assert.deepEqual([which(was), opens().slice(was)], [[["session/resume", own]], [["session/resume", { autoCompactWindow: windowFor(250_000) }]]], "its own session, at its own line");
      assert.deepEqual(await windowsSaid(String(two.exchanges[1].runId)), [{ window: 1_000_000, source: "agent", usable: 250_000 }], "its line, kept");
      was = opens().length;
      const later = await launch("look aside again");
      const three = await ended(later, 0);
      assert.deepEqual(opens().slice(was), [["session/new", { autoCompactWindow: windowFor(850_000) }]], "no ceiling: 85% of the window");
      assert.deepEqual(await windowsSaid(String(three.exchanges[0].runId)), [{ window: 1_000_000, source: "agent", usable: 850_000 }]);
    } finally {
      await setLineMost(null);
    }
  });

  // The owner's report of 10-17 (HarnessV4_Tasks A8): a 400,000 line read as a share of the 433,000-token window
  // Claude Code was handed for it, and the line the share made moved with each turn.
  // (fails before: yes — the session was opened again on a line of 85% of 203,000: its line moved by itself)
  test("a turn whose agent names the window its line handed moves nothing: the line stays its share of the model's window", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain" } })).json()).id);
    /** @param {string} content */
    const say = async (content) => {
      const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
      assert.equal(res.status, 200, await res.clone().text());
    };
    const point = async () => (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json()).turns.at(-1)?.facts?.context?.point ?? null;
    await say("one ~holds 1000");
    await say("two ~holds 2000");
    const was = opens().length;
    assert.deepEqual(opens().at(-1)?.[1], { autoCompactWindow: windowFor(170_000) }, "85% of the 200,000 the agent named");
    // Claude's adapter names the window it was handed until a turn's result names the model's.
    await say(`three ~window ${windowFor(170_000)}`);
    await say("four ~holds 4000");
    assert.equal(opens().length, was, "not opened again: the line has not moved");
    assert.deepEqual(await point(), { at: 170_000, line: 170_000 });
    // The cache is saved half a second after its newest change.
    const file = join(shim.dataDir, "models-cache.json");
    await until(() => existsSync(file) && JSON.parse(readFileSync(file, "utf8")).agentWindows?.ag, "the agent's windows saved");
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(JSON.parse(readFileSync(file, "utf8")).agentWindows.ag["fake-a"], 200_000, "the model's window Filament keeps is the model's");
  });
});
