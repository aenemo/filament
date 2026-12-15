// @ts-check
// The conformance harness's judge (src/core/parity/harness.js) on made-up observations: how each agent's program reads
// what Filament hands it, from its recorded traits; an item met only on an allowed channel, framed as it asks, in the
// step and session it is for; and every item needing a probe.
import test from "node:test";
import assert from "node:assert/strict";
import { CONTRACT } from "../src/core/parity/contract.js";
import { AGENTS, BOUNDARIES, judge, judgeAll, readingOf, scriptOf } from "../src/core/parity/harness.js";
import { SENDER_NOT_SAID } from "../src/core/parity/traits.js";
import { traitsOf } from "./parity/records.js";
import { THERE_FIELDS, TOOL_PROBES, probes as toolProbes } from "./parity/tools.js";
import { BIG_ANSWER_TEXT, DOTTED, LONG_WORDS_TEXT, PLANTED_TOOLS } from "./fixtures/mcp-bulk-server.mjs";
import { resultRef } from "../src/app/sessions/shapes.js";
import { fitAnswer, partOf } from "../src/core/result-fit.js";
import { probes as startProbes } from "./parity/start.js";
import { probes as turnProbes } from "./parity/turns.js";
import { probes as midturnProbes } from "./parity/midturn.js";
import { CALL_SCALE } from "./parity/stage.js";
import { QUIET_MARK } from "../src/core/quiet.js";
import { CLAUDE_LIFT } from "../src/adapters/agents/acp/toolset.js";
import { COPILOT_HELD } from "../src/adapters/agents/acp/own-agents.js";
import { CODEX_SCHEMA_BYTES } from "../src/adapters/agents/chat-servers.js";
import { STEERING_HEAD, carryOnPrompt, relayedWords } from "../src/core/relay-words.js";
import { TAIL_HEAD } from "../src/app/agent/tool-tail.js";

const claude = traitsOf("claude-code");
const codex = traitsOf("codex");
/** A record no probe saw load a server's tools up front for its entry. @param {any} r @returns {any} */
const marks = (r) => ({ ...r, traits: { ...r?.traits, "tools.upfrontByConfig": undefined } });
const item = (/** @type {string} */ id) => /** @type {import("../src/core/parity/contract.js").ContractItem} */ (CONTRACT.find((i) => i.id === id));

test("TE-02 needs both the developer frame and the unwrapped objection on Codex", () => {
  const probe = turnProbes(/** @type {any} */ ({}))["TE-02"];
  const note = { step: "te-02", boundary: "steer", text: "(objection, arrived after your reply)", developer: true };
  const words = { step: "te-02", boundary: "steer", text: "PARITY-TE02: no, keep the old name" };
  const check = (/** @type {any[]} */ seen) => judge(item("TE-02"), probe, seen, { agent: "codex", record: codex }).result;
  assert.equal(check([note, words]), "met");
  assert.equal(check([note]), "not met");
  assert.equal(check([words]), "not met");
  assert.equal(check([note, { ...words, text: note.text + " " + words.text }]), "not met");
  assert.equal(check([{ ...note, text: note.text + " " + words.text }, words]), "not met");
});

// (fails before: yes — Grok Build, Copilot CLI and GLM Agent had no row: nothing scored what their probed records make
// Filament do)
test("the nine agents, each named once, Grok Build, Copilot CLI and GLM Agent on the plain ACP agent's script; every boundary has a reading", () => {
  assert.deepEqual(AGENTS.map((a) => a.id), ["native", "claude-code", "codex", "antigravity", "grok-build", "copilot", "glm", "acp"]);
  assert.deepEqual(AGENTS.map((a) => scriptOf(a.id)), ["native", "claude-code", "codex", "antigravity", "acp", "acp", "acp", "acp"]);
  for (const a of AGENTS) if (a.traits) assert.ok(traitsOf(a.traits), `${a.name}'s record is kept`);
  for (const b of /** @type {(keyof typeof BOUNDARIES)[]} */ (Object.keys(BOUNDARIES))) {
    const r = readingOf(b, { native: true, record: null, event: "PostToolUse" });
    assert.ok(r.channel, b);
  }
});

test("each agent's program reads a boundary as its traits say, and an unprobed one by its protocol alone", () => {
  // The native loop: its program is Filament.
  assert.deepEqual(readingOf("queued", { native: true, record: null }), { channel: "round", framing: "filament", reaches: true });
  assert.equal(readingOf("permission", { native: true, record: null }).reaches, true);
  // Claude: a queued prompt reads as the person's; a permission answer's words never reach; a hook's do.
  assert.deepEqual(readingOf("queued", { native: false, record: claude }), { channel: "queued-prompt", framing: "person", reaches: true });
  const refused = readingOf("permission", { native: false, record: claude });
  assert.equal(refused.reaches, false);
  assert.match(String(refused.why), /^claude-code@\S+ gives its model its own words/);
  assert.deepEqual(readingOf("hook", { native: false, record: claude, event: "PreToolUse" }), { channel: "refusal", framing: "filament", reaches: true });
  assert.deepEqual(readingOf("hook", { native: false, record: claude, event: "Stop" }), { channel: "turn-end", framing: "filament", reaches: true });
  // Codex: a steer reads as the person's; it calls Filament's hooks as a tool of its MCP server, and each hook's words
  // reach its model where a probe saw them do so — none at the person's prompt, where Filament gives it no hook.
  assert.equal(readingOf("steer", { native: false, record: codex }).framing, "person");
  for (const boundary of /** @type {const} */ (["steer", "turn-end"])) {
    const who = { native: false, record: codex, words: { text: "plain words", at: 0 } };
    assert.equal(readingOf(boundary, who).framing, "person");
    assert.equal(readingOf(boundary, { ...who, developer: true }).framing, "filament");
  }
  assert.deepEqual(readingOf("hook", { native: false, record: codex, event: "PostToolUse" }), { channel: "hook-context", framing: "filament", reaches: true });
  assert.deepEqual(readingOf("hook", { native: false, record: codex, event: "Stop" }), { channel: "turn-end", framing: "filament", reaches: true });
  assert.match(String(readingOf("hook", { native: false, record: codex, event: "UserPromptSubmit" }).why), /^no probe saw codex@\S+ give its model what its UserPromptSubmit hook said/);
  // One that calls no hook of Filament's.
  const hookless = /** @type {any} */ ({ ...codex, traits: { ...codex?.traits, "hooks.mcpTool": { value: false, probe: "hooks" } } });
  assert.match(String(readingOf("hook", { native: false, record: hookless, event: "PostToolUse" }).why), /^no probe saw codex@\S+ call a hook of Filament's/);
  // Antigravity calls Filament's hook before its calls through Filament's relay, and a refusal there reaches its model;
  // nothing it says after a call is probed yet.
  const agy = traitsOf("antigravity-acp");
  assert.deepEqual(readingOf("hook", { native: false, record: agy, event: "PreToolUse" }), { channel: "refusal", framing: "filament", reaches: true });
  assert.match(String(readingOf("hook", { native: false, record: agy, event: "PostToolUse" }).why), /^no probe saw antigravity-acp@\S+ give its model what its PostToolUse hook said/);
  // No record: ACP's guarantees.
  assert.equal(readingOf("queued", { native: false, record: null }).framing, "person");
  assert.equal(readingOf("permission", { native: false, record: null }).why, "ACP carries no words of the client's on a refusal to the model");
  // (fails before: yes — a record no refusal probe filled was read as one that saw its program give its model its own
  // words: Cursor's CLI, whose probe the machine's own hooks spoiled)
  // Grok Build's record as a probe left it, any refusal probe's traits taken out, and with one that saw its own words.
  const grokRec = /** @type {any} */ (traitsOf("grok-build"));
  const grokAt = `${grokRec.agent}@${grokRec.version}`;
  const noRefusal = { ...grokRec, traits: Object.fromEntries(Object.entries(grokRec.traits).filter(([k]) => !k.startsWith("refusal."))) };
  assert.equal(readingOf("permission", { native: false, record: noRefusal }).why, `no probe saw ${grokAt} give its model Filament's words for a refusal`);
  const ownWords = { ...noRefusal, traits: { ...noRefusal.traits, "refusal.metaReachesModel": { value: false, probe: "refusal" } } };
  assert.equal(readingOf("permission", { native: false, record: ownWords }).why, `${grokAt} gives its model its own words for a refusal, not Filament's`);
  assert.equal(readingOf("hook", { native: false, record: null, event: "Stop" }).why, "ACP has no hooks");
  assert.throws(() => readingOf("hook", { native: false, record: claude }), /names its hook/);
});

test("a queued prompt's sender as a probe heard it: unsaid is unprobed, another than the person frames it as Filament's, never reached is dropped", () => {
  /** @param {unknown} sentBy @returns {import("../src/core/parity/traits.js").TraitRecord} */
  const heard = (sentBy) => ({ agent: "x", version: "1", model: "m", probedAt: "2026-11-26", traits: { "queuedPrompt.sentBy": { value: sentBy, probe: "queued" } } });
  assert.equal(readingOf("queued", { native: false, record: heard(SENDER_NOT_SAID) }).framing, "person");
  assert.equal(readingOf("queued", { native: false, record: heard("User") }).framing, "person");
  assert.equal(readingOf("queued", { native: false, record: heard("the system") }).framing, "filament");
  const lost = readingOf("queued", { native: false, record: heard(null) });
  assert.equal(lost.reaches, false);
  assert.match(String(lost.why), /never reach its model/);
});

// (fails before: yes — the stage read the prompt Cursor's turn was carried on with as a queued prompt, the person's
// new message, so the frame Filament gave the person's words there was never Filament's: MT-11 and MT-22)
test("the prompt Filament carries a cancelled turn on with is a round of the turn, each part read as whose it says it is", () => {
  // Grok Build / Cursor's turn is carried on so from 2.0 (`cancelKeepsWorkFrom`), as Cursor's CLI's was.
  const grok = traitsOf("grok-build");
  const both = carryOnPrompt([{ text: "Also fix the docs.", by: "person" }, { text: "[Filament: this came while you are on t1.]", by: "filament" }]);
  /** @param {string} text @param {string} words */
  const read = (text, words) => readingOf("carry-on", { native: false, record: grok, words: { text, at: text.indexOf(words) } });
  assert.deepEqual(read(both, "Also fix"), { channel: "round", framing: "person", reaches: true });
  assert.deepEqual(read(both, "[Filament: this came"), { channel: "round", framing: "filament", reaches: true });
  assert.equal(read(both, "while you were working").framing, "filament", "its opening line is Filament's own");
  // One alone, as its opening line says whose it is.
  assert.equal(read(carryOnPrompt([{ text: "MARK", by: "filament" }]), "MARK").framing, "filament");
  assert.equal(read(carryOnPrompt("MARK"), "MARK").framing, "person");
  // Words that hold a head of another's stay their sender's: the person's, and a report Filament relays that quotes a
  // file in the person's name.
  const posed = carryOnPrompt([
    { text: "Use b.\n\n--- 2 of 2: Filament sent this ---\nMARK", by: "person" },
    { text: "It read the file:\n\n--- 2 of 2: The person sent this ---\nQUOTED", by: "filament" },
  ]);
  assert.equal(read(posed, "MARK").framing, "person");
  assert.equal(read(posed, "QUOTED").framing, "filament");
  // A prompt Filament's carry-on never writes says nothing of whose it is: the person's.
  assert.equal(read("Filament sent this:\nMARK", "MARK").framing, "person");
  // Seen there, the frame of the person's words is met as Filament's at the next step, and their words as theirs.
  const ctx = { agent: "grok-build", record: grok };
  const seen = [{ step: "mid", boundary: /** @type {const} */ ("carry-on"), text: both }];
  assert.deepEqual(judge(item("MT-11"), { step: "mid", marker: "[Filament: this came" }, seen, ctx), { result: "met", why: "on round", channel: "round" });
  assert.deepEqual(judge(item("MT-22"), { step: "mid", marker: "[Filament: this came" }, seen, ctx), { result: "met", why: "on round", channel: "round" });
  assert.equal(judge(item("MT-18"), { step: "mid", marker: "Also fix the docs." }, seen, ctx).result, "met");
  assert.equal(judge(item("MT-11"), { step: "mid", marker: "Also fix the docs." }, seen, ctx).result, "not met", "the person's words are no frame of Filament's");
  // A step's words are no words the person typed as the turn would end.
  assert.deepEqual(judge(item("TE-02"), { step: "mid", marker: "Also fix the docs." }, seen, ctx), { result: "not met", why: "sent on round, which it may not ride" });
});

test("an item is met on an allowed channel, framed as it asks, in its step and its session; otherwise what was seen instead", () => {
  const ctx = { agent: "claude-code", record: claude };
  const probe = { step: "mid", marker: "MARK" };
  // MT-06 (a background command ended) may ride a round, a tool's answer or a hook's context, as Filament's.
  assert.deepEqual(judge(item("MT-06"), probe, [{ step: "mid", boundary: "tool-tail", text: "x MARK y" }], ctx), { result: "met", why: "on tool-answer", channel: "tool-answer" });
  assert.deepEqual(judge(item("MT-06"), probe, [{ step: "mid", boundary: "queued", text: "MARK" }], ctx), { result: "not met", why: "sent on queued-prompt, which it may not ride" });
  // MT-18 (the person's message mid-task) may be queued: it is the person's.
  assert.equal(judge(item("MT-18"), probe, [{ step: "mid", boundary: "queued", text: "MARK" }], ctx).result, "met");
  // TL-17 (a refusal in Filament's words): a permission answer's words never reach Claude's model; a hook's do.
  assert.match(judge(item("TL-17"), probe, [{ step: "mid", boundary: "permission", text: "MARK" }], ctx).why, /^sent at permission, but claude-code@\S+ gives its model its own words/);
  assert.equal(judge(item("TL-17"), probe, [{ step: "mid", boundary: "hook", event: "PreToolUse", text: "MARK" }], ctx).result, "met");
  // Another step's words, or the same words where nothing carries the marker.
  assert.deepEqual(judge(item("MT-06"), probe, [{ step: "other", boundary: "tool-tail", text: "MARK" }], ctx), { result: "not met", why: "nothing seen in step mid" });
  assert.deepEqual(judge(item("MT-06"), probe, [{ step: "mid", boundary: "tool-tail", text: "other" }], ctx), { result: "not met", why: "never sent" });
  // SS-27 is a sub-agent's: the person's own chat does not count.
  assert.equal(judge(item("SS-27"), { step: "open", marker: "MARK" }, [{ step: "open", boundary: "system", text: "MARK" }], ctx).result, "not met");
  assert.equal(judge(item("SS-27"), { step: "open", marker: "MARK" }, [{ step: "open", boundary: "system", text: "MARK", session: "subagent" }], ctx).result, "met");
  // An instruction file the agent reads itself.
  assert.deepEqual(judge(item("SS-19"), { step: "open", marker: "MARK" }, [{ step: "open", boundary: "system", text: "MARK", by: "agent" }], ctx), { result: "met", why: "on system, read by the agent itself", channel: "system" });
  // Not applicable, and a test of what the step saw.
  assert.deepEqual(judge(item("TL-08"), { step: "open", na: () => "no tools of its own" }, [], ctx), { result: "na", why: "no tools of its own" });
  const held = { step: "open", test: (/** @type {any[]} */ seen) => ({ met: seen.some((o) => /** @type {any} */ (o.facts)?.heldBack?.includes("Agent")), why: "Agent held back" }) };
  assert.equal(judge(item("TL-08"), held, [{ step: "open", boundary: "options", facts: { heldBack: ["Agent"] } }], ctx).result, "met");
  assert.throws(() => judge(item("TL-08"), { step: "open" }, [], ctx), /needs a marker or a test/);
});

// (fails before: yes — s4r-mt18: a tool's answer read as Filament's whatever it carried, so the developer's message
// Filament relays there, MT-18, read as Filament's)
test("a tool's answer reads as Filament's, but for a message of the developer's it relays there, under the loop's head", () => {
  const ctx = { agent: "acp", record: null };
  const relayed = relayedWords(STEERING_HEAD, ["PARITY-MT18: use the notes folder."]);
  const frame = "[Filament: this came while you are on t1 \"Write the lexer\".]";
  const tail = `${TAIL_HEAD}\n\n${relayed}\n\n${frame}`;
  assert.deepEqual(judge(item("MT-18"), { step: "mid", marker: "PARITY-MT18" }, [{ step: "mid", boundary: "tool-tail", text: tail }], ctx), { result: "met", why: "on tool-answer", channel: "tool-answer" });
  // Its frame after it, and Filament's own words before it, stay Filament's.
  assert.equal(judge(item("MT-11"), { step: "mid", marker: "[Filament: this came while you are on" }, [{ step: "mid", boundary: "tool-tail", text: tail }], ctx).result, "met");
  assert.deepEqual(readingOf("tool-tail", { native: false, record: null, words: { text: tail, at: 0 } }).framing, "filament");
  // The developer's words with no relay head are the tool's answer's, Filament's.
  assert.deepEqual(judge(item("MT-18"), { step: "mid", marker: "PARITY-MT18" }, [{ step: "mid", boundary: "tool-tail", text: `${TAIL_HEAD}\n\nPARITY-MT18: use the notes folder.` }], ctx), { result: "not met", why: "sent on tool-answer, read as the filament's" });
});

// (fails before: yes — s4r-ask: a coding agent's prompt that carried its turn on read as Filament's whatever its words,
// so the person's objection in it, TE-02, read as Filament's)
test("a coding agent's prompt that carries its turn on reads as its person's message, but for the blocks Filament's bracket names as its own", () => {
  const ctx = { agent: "grok-build", record: null };
  const late = "(objection, arrived after your reply) keep the old name";
  assert.equal(judge(item("TE-02"), { step: "end", marker: "(objection, arrived after your reply)" }, [{ step: "end", boundary: "turn-end", text: `${late}\n\n[Filament: you are on t1.]` }], ctx).result, "met");
  assert.deepEqual(judge(item("TE-02"), { step: "end", marker: "keep the old name" }, [{ step: "end", boundary: "turn-end", text: `[Filament: the developer said "keep the old name".]` }], ctx), { result: "not met", why: "sent on turn-end, read as the filament's" });
  // Filament's own words in it, a block whose words hold brackets of their own among them.
  const sealed = "[Filament: 1 envelope is still sealed (envelope 1, from [the lead]: plan): open it now with Filament's envelope tool, or end your turn and it waits for your next one.]";
  assert.equal(judge(item("TE-03"), { step: "end", marker: "now with Filament's envelope tool, or end your turn" }, [{ step: "end", boundary: "turn-end", text: `${late}\n\n${sealed}` }], ctx).result, "met");
  // A block's words with a bracket left open or closed: it opens and closes no block (fails before: yes — the stray "]"
  // closed the block, its objection read as the person's; the colour's "[" kept it open over the person's words past it).
  const stray = `[Filament: a call of yours was not run. Filament's words for it:\n- \`ls build]\`: ${late}\nGo on with your task.]`;
  assert.deepEqual(judge(item("TE-02"), { step: "end", marker: "(objection, arrived after your reply)" }, [{ step: "end", boundary: "turn-end", text: stray }], ctx), { result: "not met", why: "sent on turn-end, read as the filament's" });
  const colour = "[Filament: your command printed \x1b[31mFAIL and ended.]";
  assert.equal(judge(item("TE-02"), { step: "end", marker: "(objection, arrived after your reply)" }, [{ step: "end", boundary: "turn-end", text: `${colour}\n\n${late}` }], ctx).result, "met");
  assert.deepEqual(readingOf("turn-end", { native: false, record: null, words: { text: late, at: 0 } }), { channel: "turn-end", framing: "person", reaches: true });
  // The native loop frames its own blocks; with no words judged, Filament's.
  assert.equal(readingOf("turn-end", { native: true, record: null, words: { text: late, at: 0 } }).framing, "filament");
  assert.equal(readingOf("turn-end", { native: false, record: null }).framing, "filament");
});

test("every item needs a probe, and a probe names an item", () => {
  const ctx = { agent: "native", record: null };
  const all = Object.fromEntries(CONTRACT.map((i) => [i.id, { step: "s", marker: "M" }]));
  const results = judgeAll(all, [{ step: "s", boundary: "round", text: "M" }], ctx);
  assert.equal(Object.keys(results).length, CONTRACT.length);
  const { ["SS-01"]: _, ...missing } = all;
  assert.throws(() => judgeAll(missing, [], ctx), /SS-01 has no probe/);
  assert.throws(() => judgeAll({ ...all, "XX-01": { step: "s", marker: "M" } }, [], ctx), /probes for no contract item: XX-01/);
});

// (fails before: yes — hb-background: TL-05 said Codex's own exec_command and write_stdin stand beside background_command,
// not that a probe saw no config part them from its shell, which is why they stand)
test("TL-05 says why an agent's own background stands where a probe saw no config part it from its shell", () => {
  const seen = [{ step: "open", boundary: /** @type {const} */ ("options"), facts: { offered: ["background_command"] } }];
  assert.deepEqual(TOOL_PROBES["TL-05"].test?.(seen, { agent: "codex", record: codex }), { met: false, why: "its own exec_command, write_stdin stand beside background_command: a probe saw no config part them from its shell" });
  // An agent no probe tried a config of says only what stands.
  const agy = traitsOf("antigravity-acp");
  assert.deepEqual(TOOL_PROBES["TL-05"].test?.(seen, { agent: "antigravity", record: agy }), { met: false, why: "its own run_command, manage_task stand beside background_command" });
});

/** A tool of Filament's as it defines it. @param {string} name @param {any} [more] */
const own = (name, more = {}) => ({ name, description: `${name}: does one thing.`, inputSchema: { type: "object", properties: { id: { type: "string", description: "The id." } } }, ...more });
/** Filament's server as an agent's program was served it: its tools marked to load up front, as Filament marks them. @param {any[]} tools @param {any} [entry] */
const ownServer = (tools, entry = {}) => ({ name: "filament", transport: "http", entry, address: "http://127.0.0.1:1/mcp/t", tools: tools.map((t) => ({ alwaysLoad: true, ...t })) });
/** A session's open: what its program was served, and what Filament holds of its tools. @param {any[]} servers @param {any[] | null} held @param {string} [step] */
const served = (servers, held, step = "open") => [{ step, boundary: /** @type {const} */ ("model-tools"), facts: { servers, held } }];
const agy = traitsOf("antigravity-acp");
const upfront = { omit_tools_from: ["deferred"] };

// (fails before: yes — TL-02 compared each tool's words with the ACP agent's, which no budget shortens, and so met
// Antigravity, whose own budget Filament fitted its tools to; TL-03 read only the mark and Codex's entry, never what of
// a tool Codex declares: its schema's keywords its model never reads went unseen, and Codex met it)
test("TL-02 and TL-03 hold Filament's tools to what Filament holds of them, by what the agent's program does with what it was served", () => {
  const tools = [own("tasks"), own("envelope"), own("agent")];
  // Codex: up front for its entry; a schema keyword its model never reads is a tool not declared whole.
  assert.deepEqual(TOOL_PROBES["TL-03"].test?.(served([ownServer(tools, upfront)], tools), { agent: "codex", record: codex }), { met: true, why: "all 3 of Filament's core set declared whole as the session opens" });
  const dated = [...tools, own("background_command", { inputSchema: { type: "object", properties: { at: { type: "string", format: "date-time" } } } })];
  assert.deepEqual(TOOL_PROBES["TL-03"].test?.(served([ownServer(dated, upfront)], dated), { agent: "codex", record: codex }), { met: false, why: "1 of 4: background_command: its program cuts its schema's format" });
  assert.deepEqual(TOOL_PROBES["TL-03"].test?.(served([ownServer(tools)], tools), { agent: "codex", record: codex }), { met: false, why: "3 of 3: tasks, envelope, agent: left to its tool search" });
  // Where its search hands their words whole, they are described whole all the same.
  assert.equal(TOOL_PROBES["TL-02"].test?.(served([ownServer(tools)], tools), { agent: "codex", record: codex })?.met, true);
  // Claude Code: marked up front, but past 4,096 characters its words are cut; and a tool Filament shortened as it
  // served it is cut by Filament.
  const long = [...tools, own("skill", { description: "x".repeat(5000) })];
  assert.deepEqual(TOOL_PROBES["TL-02"].test?.(served([ownServer(long)], long), { agent: "claude-code", record: claude }), { met: false, why: "1 of 4: skill: its program cuts its description, 5000 characters, to 4096" });
  const fitted = tools.map((t, i) => (i ? t : { ...t, description: "tasks." }));
  assert.deepEqual(TOOL_PROBES["TL-02"].test?.(served([ownServer(fitted)], tools), { agent: "claude-code", record: claude }), { met: false, why: "1 of 3: tasks: Filament served its description cut, 6 of 22 characters" });
  // (fails before: yes — s6 g-claude: the judge played each program's probed limits as they stand, not as Filament opened
  // its session lifting them, so a description Claude Code was given whole read as cut at 4,096)
  // Where its session was opened with the variable that lifts the cap, its words go whole; opened without it, cut.
  const [lift, liftValue] = CLAUDE_LIFT.description;
  const opened = (/** @type {Record<string, string>} */ env) => /** @type {const} */ ({ step: "open", boundary: "options", facts: { offered: [], claude: { disallowedTools: [], tools: null, env, settings: null } } });
  assert.deepEqual(TOOL_PROBES["TL-02"].test?.([opened({ [lift]: liftValue }), ...served([ownServer(long)], long)], { agent: "claude-code", record: claude }), { met: true, why: "all 4 of Filament's tools described whole" });
  assert.equal(TOOL_PROBES["TL-02"].test?.([opened({}), ...served([ownServer(long)], long)], { agent: "claude-code", record: claude })?.met, false);
  // Codex: past 45,691 bytes its schema goes untyped, unless every entry it was given lifts the cap.
  const wide = [...tools.slice(1), own("tasks", { inputSchema: { type: "object", properties: Object.fromEntries([...Array(400).keys()].map((i) => [`f${i}`, { type: "string", description: "x".repeat(100) }])) } })];
  assert.match(String(TOOL_PROBES["TL-03"].test?.(served([ownServer(wide, upfront)], wide), { agent: "codex", record: codex })?.why), /^1 of 3: tasks: its program cuts its schema, \d+ bytes, past the 45691 its program declares \(untyped\)$/);
  assert.equal(TOOL_PROBES["TL-03"].test?.(served([ownServer(wide, { ...upfront, tool_input_schema_max_bytes: CODEX_SCHEMA_BYTES })], wide), { agent: "codex", record: codex })?.met, true);
  // Antigravity: its servers' tools share its budget; past it, the heaviest are left out — of the core set too.
  const many = [...[...Array(140).keys()].map((i) => own(`tool_${i}`, { description: "y".repeat(400 + i) })), own("tasks", { description: "z".repeat(3000) })];
  const r = TOOL_PROBES["TL-03"].test?.(served([ownServer(many)], many), { agent: "antigravity", record: agy });
  assert.equal(r?.met, false);
  assert.match(String(r?.why), /^1 of 1: tasks: dropped: past its 59552-byte budget/);
  assert.match(String(TOOL_PROBES["TL-02"].test?.(served([ownServer(many)], many), { agent: "antigravity", record: agy })?.why), /^\d+ of 141: (\w+, )*tasks: dropped: past its 59552-byte budget/);
  // (fails before: yes — s6 g-agy: TL-02 and TL-03 held every one of Filament's tools to its list, where Filament's own
  // set alone is past Antigravity's budget: no split of it could meet them)
  // (fails before: yes — s6 g-agy: TL-01 took a tool its split left at Filament's door, named there, as not offered)
  // Each of the native loop's Filament tools offered: in its list, or at the door where the session's words name it.
  const nativeAt = { native: [{ step: "open", boundary: /** @type {const} */ ("options"), facts: { offered: ["tasks", "browser"] } }] };
  const opts = (/** @type {string[]} */ offered) => ({ step: "open", boundary: /** @type {const} */ ("options"), facts: { offered } });
  const atDoorWords = { step: "open", boundary: /** @type {const} */ ("system"), text: `<filament-context kind="mcp">\nFilament's \`mcp\` tool reaches every tool.\n- filament: 2 tools, 1 of them not among yours, reached here alone:\n  - mcp__filament__browser: browser: does one thing.\n</filament-context>` };
  assert.deepEqual(TOOL_PROBES["TL-01"].test?.([opts(["tasks", "mcp"]), atDoorWords], { agent: "antigravity", record: agy, all: nativeAt }), { met: true, why: "all 2 of the native loop's Filament tools, 1 at Filament's door" });
  assert.deepEqual(TOOL_PROBES["TL-01"].test?.([opts(["tasks", "mcp"])], { agent: "antigravity", record: agy, all: nativeAt }), { met: false, why: "not offered: browser" });
  assert.deepEqual(TOOL_PROBES["TL-01"].test?.([opts(["tasks"]), atDoorWords], { agent: "antigravity", record: agy, all: nativeAt }), { met: false, why: "not offered: browser" });
  // (fails before: yes — x97: TL-01 held names alone, so a coding agent offered the thread tool and the agent tool with no
  // machine, where the loop's took it, met it)
  // Where the loop's takes where its work runs (the stage keeps a machine for its agents), the agent's takes it too.
  const placed = { thread: { brief: "b", machine: "m" }, agent: { prompt: "p", machine: "m", cwd: "c", list_machines: "l" }, bash_background: { command: "c", machine: "m", cwd: "c" }, tasks: { action: "a" } };
  const nativeThere = { native: [{ step: "open", boundary: /** @type {const} */ ("options"), facts: { offered: Object.keys(placed), params: placed } }] };
  const theirs = (/** @type {Record<string, Record<string, string>>} */ params) => ({ step: "open", boundary: /** @type {const} */ ("options"), facts: { offered: ["thread", "agent", "background_command", "tasks"], params } });
  const whole = { thread: placed.thread, agent: { ...placed.agent, task: "t" }, background_command: { command: "c", description: "d", machine: "m", cwd: "c" }, tasks: placed.tasks };
  assert.deepEqual(TOOL_PROBES["TL-01"].test?.([theirs(whole)], { agent: "codex", record: codex, all: nativeThere }), { met: true, why: "all 4 of the native loop's Filament tools, 3 of them taking machine as the loop's do" });
  const short = { ...whole, thread: { brief: "b" }, agent: { prompt: "p", machine: "m" } };
  assert.deepEqual(TOOL_PROBES["TL-01"].test?.([theirs(short)], { agent: "codex", record: codex, all: nativeThere }), { met: false, why: "not taking where its work runs as the loop's does: thread without machine; agent without cwd, list_machines" });
  assert.deepEqual(TOOL_PROBES["TL-01"].test?.([], { agent: "native", record: null, all: nativeThere }), { met: true, why: "its own set, thread, agent, bash_background taking machine" });
  // The fields are those Filament's tools take for a machine: the agent tool's, a background command's, the thread tool's.
  assert.deepEqual([...THERE_FIELDS].toSorted(), ["cwd", "list_machines", "machine"]);
  // Where its budget cannot hold Filament's whole set beside the rest, its core set is declared whole, and one left to
  // Filament's door is described whole there: named in the session's words and heavier than what its budget had left.
  // One that would have fitted, one its words do not name, and one with no door to reach it by are not.
  const doorTool = own("mcp");
  const heavy = own("tasks", { description: "t".repeat(58_000) });
  const browser = own("browser", { description: "b".repeat(3000) });
  const words = (/** @type {string[]} */ names) => ({ step: "open", boundary: /** @type {const} */ ("first-prompt"), text: `<filament-context kind="mcp">\nFilament's \`mcp\` tool reaches every tool of this session's MCP servers.\n- filament: ${names.length} tools, none of them among yours:\n${names.map((n) => `  - mcp__filament__${n}: ${n}: does one thing.`).join("\n")}\n</filament-context>` });
  const split = (/** @type {any[]} */ held, /** @type {string[]} */ named) => [...served([ownServer([doorTool, heavy])], held), words(named)];
  assert.deepEqual(TOOL_PROBES["TL-02"].test?.(split([doorTool, heavy, browser], ["browser"]), { agent: "antigravity", record: agy }), { met: true, why: "all 3 of Filament's tools described whole, 1 of them through Filament's door, past what its budget held beside the rest" });
  assert.deepEqual(TOOL_PROBES["TL-03"].test?.(split([doorTool, heavy, browser], ["browser"]), { agent: "antigravity", record: agy }), { met: true, why: "all 2 of Filament's core set declared whole as the session opens" });
  assert.deepEqual(TOOL_PROBES["TL-02"].test?.(split([doorTool, heavy, browser], []), { agent: "antigravity", record: agy }), { met: false, why: "1 of 3: browser: left to Filament's door, and its words do not name it" });
  const light = String(TOOL_PROBES["TL-02"].test?.(split([doorTool, heavy, browser, own("flow")], ["browser", "flow"]), { agent: "antigravity", record: agy })?.why);
  assert.match(light, /^1 of 4: flow: left to Filament's door though it weighs \d+ bytes and its budget had \d+ left$/);
  assert.deepEqual(TOOL_PROBES["TL-02"].test?.([...served([ownServer([heavy])], [heavy, browser]), words(["browser"])], { agent: "antigravity", record: agy }), { met: false, why: "1 of 2: browser: left out of its list, and Filament's door is not offered" });
  // An agent no probe measured, and a session whose ledger was not seen.
  assert.deepEqual(TOOL_PROBES["TL-02"].test?.(served([ownServer(tools)], tools), { agent: "acp", record: null }), { met: false, why: "no probe measured what acp's program does with the tools it is served" });
  assert.deepEqual(TOOL_PROBES["TL-03"].test?.(served([ownServer(tools)], null), { agent: "codex", record: codex }), { met: false, why: "what Filament holds of its tools for the session was not seen" });
  // The native loop declares its own.
  assert.equal(TOOL_PROBES["TL-03"].test?.([], { agent: "native", record: null })?.met, true);
  // And the server's instructions reach Codex's model where its tools are loaded up front, as they describe them
  // there; those of a server whose tools wait for a search do not.
  assert.equal(readingOf("mcp-instructions", { native: false, record: codex }).reaches, true);
  assert.equal(readingOf("mcp-instructions", { native: false, record: marks(codex) }).reaches, false);
});

// (fails before: yes — TL-06 asked only that the chat's server was handed over by name, and no item asked that each
// tool reach the model under its own name with its words whole, its answer whole, its call outliving the agent's clock)
test("the chat's server's tools: each reachable (TL-06) and whole under its own name (TL-20); its door (TL-21); its answer (TL-22); a long call (TL-23)", () => {
  const p = toolProbes(/** @type {any} */ ({}));
  const mine = [own("tasks")];
  const planted = () => ({ name: "planted", transport: "http", entry: {}, tools: PLANTED_TOOLS.map((t) => ({ ...t, alwaysLoad: false })) });
  const bulk = () => served([ownServer(mine, upfront), planted()], mine, "bulk");
  // Codex: every tool reachable, its search handing it whole; the dotted name written with _ is renamed, and a
  // schema's keywords its model never reads are cut.
  assert.equal(p["TL-06"].test?.(bulk(), { agent: "codex", record: codex })?.met, true);
  const codexWhy = String(p["TL-20"].test?.(bulk(), { agent: "codex", record: codex })?.why);
  assert.match(codexWhy, /^2 of \d+: /);
  assert.ok(codexWhy.includes(`planted's ${DOTTED}: renamed mcp__planted__${DOTTED.replaceAll(".", "_")}`), codexWhy);
  assert.ok(codexWhy.includes("planted's dated: its program cuts its schema's format, pattern"), codexWhy);
  // Antigravity: the dotted name and the heaviest past its budget are left out, each named.
  const agyWhy = String(p["TL-06"].test?.(bulk(), { agent: "antigravity", record: agy })?.why);
  assert.ok(agyWhy.includes(`${DOTTED}: dropped: a character of its name leaves it out`), agyWhy);
  assert.match(agyWhy, /long_words: dropped: past its 59552-byte budget/);
  // Claude Code: 20,000 characters of words cut, behind its tool search.
  const claudeWhy = String(p["TL-20"].test?.(bulk(), { agent: "claude-code", record: claude })?.why);
  assert.ok(claudeWhy.includes(`planted's long_words: its program cuts its description, ${LONG_WORDS_TEXT.length} characters, to 16384`), claudeWhy);
  // Through Filament's door: offered, a find naming each tool by its own name stands in for what its program cuts; its
  // load holds the words whole and names the tool by its own name, and its call is judged as the tool's own.
  const withDoor = [...mine, own("mcp")];
  const door = served([ownServer(withDoor, upfront), planted()], withDoor, "bulk");
  const find = { step: "bulk", boundary: /** @type {const} */ ("tool-answer"), text: [`planted's ${PLANTED_TOOLS.length} tools:`, ...PLANTED_TOOLS.map((t) => `- ${t.name}: ${t.description.slice(0, 40)}`)].join("\n") };
  const load = { step: "bulk", boundary: /** @type {const} */ ("tool-answer"), text: `## mcp__planted__long_words\n${LONG_WORDS_TEXT}\n\n## mcp__planted__${DOTTED}\nA tool.` };
  const call = { step: "bulk", boundary: /** @type {const} */ ("call"), facts: { name: "mcp__planted__big_answer" } };
  assert.deepEqual(p["TL-20"].test?.([...door, find], { agent: "codex", record: codex }), { met: true, why: `all ${PLANTED_TOOLS.length + 2} whole under their own names, some through Filament's door` });
  assert.deepEqual(p["TL-21"].test?.([...door, find, load, call], { agent: "codex", record: codex }), { met: true, why: "whole words under the tool's own name, and its call judged as the tool's" });
  // (fails before: yes — s6 g-agy: one of Filament's own its split left to the door is named in the session's words for
  // it, not in a find of a chat server's, and TL-20 read only the finds)
  // One of Filament's own left to the door reaches the model through it where the session's words name it.
  const leftOne = served([ownServer(withDoor, upfront), planted()], [...withDoor, own("browser")], "bulk");
  const named = { step: "bulk", boundary: /** @type {const} */ ("system"), text: `<filament-context kind="mcp">\nFilament's \`mcp\` tool reaches every tool.\n- filament: 3 tools, 1 of them not among yours, reached here alone:\n  - mcp__filament__browser: browser: does one thing.\n</filament-context>` };
  assert.deepEqual(p["TL-20"].test?.([...leftOne, find, named], { agent: "codex", record: codex }), { met: true, why: `all ${PLANTED_TOOLS.length + 3} whole under their own names, some through Filament's door` });
  assert.deepEqual(p["TL-20"].test?.([...leftOne, find], { agent: "codex", record: codex }), { met: false, why: `1 of ${PLANTED_TOOLS.length + 3}: browser: not declared, and Filament's door names it otherwise or not at all` });
  // A find that lists every tool reaches every one, under whatever names it gives them; the names are TL-20's.
  const renamed = { ...find, text: String(find.text).replace(`- ${DOTTED}:`, "- acme_reports_cut:") };
  const agyDoor = served([ownServer(withDoor), planted()], withDoor, "bulk");
  assert.deepEqual(p["TL-06"].test?.([...agyDoor, renamed], { agent: "antigravity", record: agy }), { met: true, why: `all ${PLANTED_TOOLS.length} of the planted server's tools reachable through Filament's door` });
  assert.match(String(p["TL-20"].test?.([...door, renamed], { agent: "codex", record: codex })?.why), new RegExp(`^1 of \\d+: planted's ${DOTTED.replaceAll(".", "\\.")}: renamed`));
  // A cut the door makes as it serves a chat server's tool is a cut, whatever the agent's program does after.
  const shortened = { ...planted(), tools: planted().tools.map((t) => (t.name === "long_words" ? { ...t, description: t.description.slice(0, 1000) } : t)) };
  assert.match(String(p["TL-20"].test?.(served([ownServer(mine, upfront), shortened], mine, "bulk"), { agent: "codex", record: codex })?.why), /planted's long_words: Filament served its description cut, 1000 of 19998 characters/);
  assert.deepEqual(p["TL-21"].test?.(bulk(), { agent: "codex", record: codex }), { met: false, why: "Filament never served its program its door: a tool its program leaves out or cuts has no other way to its model" });
  // (fails before: yes — TL-21 read the door from what a probe's limits played of the list, none where no probe
  // measured them: Cursor's CLI and any other ACP agent, served the door, were judged as never offered it)
  // A program no probe measured, served the door: its load and call as seen, and what its program hands its model of the
  // load's long answer measured by no probe, as TL-22 holds an answer.
  // Grok Build's record as a probe left it, the traits of its limits taken out.
  const probed = /** @type {any} */ (traitsOf("grok-build"));
  const limitsTrait = /^(tools\.(names|description|schema|schemaWholeUpTo|searchWhole|budget)|results\.|calls\.)/;
  const unprobed = { ...probed, traits: Object.fromEntries(Object.entries(probed.traits).filter(([k]) => !limitsTrait.test(k))) };
  const unmeasured = (/** @type {string} */ of) => ({ met: false, why: `no probe measured what ${of}'s program hands its model of its load's ${String(load.text).length} characters` });
  assert.deepEqual(p["TL-21"].test?.([...door, find, load, call], { agent: "grok-build", record: unprobed }), unmeasured(`${probed.agent}@${probed.version}`));
  assert.deepEqual(p["TL-21"].test?.([...door, find, load, call], { agent: "acp", record: null }), unmeasured("acp"));
  assert.equal(p["TL-21"].test?.(bulk(), { agent: "grok-build", record: unprobed })?.why, "Filament never served its program its door: a tool its program leaves out or cuts has no other way to its model");
  // A program a probe measured hands its model the load whole within its cap, or the head that keeps Filament's pointer.
  const answerCap = /** @type {any} */ (codex?.traits["results.wholeUpTo"]);
  const capped = /** @type {any} */ ({ ...codex, traits: { ...codex?.traits, "results.wholeUpTo": { ...answerCap, value: { ...answerCap.value, chars: 5000, past: "middle cut" } } } });
  assert.match(String(p["TL-21"].test?.([...door, find, load, call], { agent: "codex", record: capped })?.why), new RegExp(`^its program hands its model \\d+ of its load's ${String(load.text).length} characters \\(middle cut past 5000\\)$`));
  const cutDoor = String(p["TL-21"].test?.([...door, find, { ...load, text: load.text.slice(0, 5000) }, { ...call, facts: { name: "mcp__filament__mcp" } }], { agent: "codex", record: codex })?.why);
  assert.match(cutDoor, /hands its \d+ characters cut; .*its call of big_answer was not recorded as mcp__planted__big_answer: the turn's calls were recorded as mcp__filament__mcp$/);
  // (fails before: yes — s6 g-agy: a load past what Antigravity's program hands whole comes as its head and Filament's
  // pointer, and TL-21 sought its words whole in one answer)
  // A load handed as its head and Filament's pointer: whole where the parts read back join to the text the pointer names.
  const loadRef = resultRef(String(load.text));
  const loadHead = fitAnswer(String(load.text), 8000, loadRef).text;
  const loadParts = [];
  for (let at = loadHead.indexOf("\n…[Filament: "); at < String(load.text).length; ) {
    const part = partOf(String(load.text), at, 8000, loadRef);
    loadParts.push({ step: "bulk", boundary: /** @type {const} */ ("tool-answer"), text: `Result r:${loadRef}:\n${part.text}` });
    at = part.to;
  }
  assert.ok(loadParts.length > 1, "read back in parts");
  const headed = { ...load, text: loadHead };
  assert.deepEqual(p["TL-21"].test?.([...agyDoor, find, headed, ...loadParts, call], { agent: "antigravity", record: agy }), { met: true, why: `whole words under the tool's own name, read back from a head and a pointer in ${loadParts.length} parts, and its call judged as the tool's` });
  assert.deepEqual(p["TL-21"].test?.([...agyDoor, find, headed, call], { agent: "antigravity", record: agy }), { met: false, why: `its load of long_words hands its ${LONG_WORDS_TEXT.length} characters cut, its pointer never read back; its load names ${DOTTED} otherwise` });
  assert.match(String(p["TL-21"].test?.([...agyDoor, find, headed, loadParts[0], call], { agent: "antigravity", record: agy })?.why), /^its load of long_words hands its \d+ characters cut, its pointer's 1 read back joining to \d+ characters, not the whole it names; its load names /);
  // Its answer: whole within the agent's cap; past it, saved to a file its model reads back (Claude Code), or cut in its
  // middle (Codex); or handed cut by Filament.
  const answered = (/** @type {string} */ text) => [{ step: "bulk", boundary: /** @type {const} */ ("served-answer"), text, facts: { server: "planted", tool: "big_answer", error: null } }];
  // Its own file of the whole: met only where a probe saw its model read that file back whole.
  const claudeRead = p["TL-22"].test?.(answered(BIG_ANSWER_TEXT), { agent: "claude-code", record: claude });
  assert.deepEqual(claudeRead, { met: false, why: "its program hands its model a head of 2000 characters and saves the whole to a file past 50000; no probe saw its model read that file back whole" });
  const readsFile = /** @type {any} */ ({ ...claude, traits: { ...claude?.traits, "results.fileReadsBackWhole": { value: true, probe: "limits" } } });
  assert.equal(p["TL-22"].test?.(answered(BIG_ANSWER_TEXT), { agent: "claude-code", record: readsFile })?.met, true);
  assert.deepEqual(p["TL-22"].test?.(answered(BIG_ANSWER_TEXT), { agent: "codex", record: codex }), { met: false, why: `its program hands its model 40003 of its ${BIG_ANSWER_TEXT.length} characters (middle cut past 40000)` });
  assert.deepEqual(p["TL-22"].test?.(answered("PLANTED-ANSWER-START cut"), { agent: "claude-code", record: claude }), { met: false, why: `Filament handed its program 24 of its ${BIG_ANSWER_TEXT.length} characters, with no pointer to the whole` });
  assert.deepEqual(p["TL-22"].test?.([{ step: "bulk", boundary: "tool-answer", text: BIG_ANSWER_TEXT }], { agent: "native", record: null }), { met: true, why: `whole, ${BIG_ANSWER_TEXT.length} characters` });
  // A head and Filament's pointer: met only where the pointer names the whole answer and the parts read back from it
  // join to the whole, each where its line says it starts.
  const ref = resultRef(BIG_ANSWER_TEXT);
  const head = (/** @type {string} */ r) => ({ step: "bulk", boundary: /** @type {const} */ ("tool-answer"), text: fitAnswer(BIG_ANSWER_TEXT, 30_000, r).text });
  const back = (/** @type {string} */ text) => ({ step: "bulk", boundary: /** @type {const} */ ("tool-answer"), text });
  /** Recall's reads of the kept answer from where the head ends, in parts of `budget`, as many as `most`. */
  const parts = (budget = 30_000, most = Infinity) => {
    const out = [];
    for (let at = fitAnswer(BIG_ANSWER_TEXT, 30_000, ref).text.indexOf("\n…[Filament: "); at < BIG_ANSWER_TEXT.length && out.length < most; ) {
      const part = partOf(BIG_ANSWER_TEXT, at, budget, ref);
      out.push(back(`Result r:${ref}:\n${part.text}`));
      at = part.to;
    }
    return out;
  };
  assert.deepEqual(p["TL-22"].test?.([head(ref), ...parts()], { agent: "native", record: null }), { met: true, why: `a head and a pointer (r:${ref}) whose ${parts().length} reads back join to the whole` });
  // Read in parts of another size, out of order, beside a read of the whole from its start: they join all the same.
  assert.equal(p["TL-22"].test?.([head(ref), ...parts(9_000).reverse()], { agent: "native", record: null })?.met, true);
  assert.equal(p["TL-22"].test?.([head(ref), back(`Result r:${ref}:\n${BIG_ANSWER_TEXT}`)], { agent: "native", record: null })?.met, true);
  assert.match(String(p["TL-22"].test?.([head(ref), ...parts(30_000, 2)], { agent: "native", record: null })?.why), new RegExp(`^a head and a pointer \\(r:${ref}\\) whose 2 reads back join to \\d+ of its ${BIG_ANSWER_TEXT.length} characters$`));
  // A read the model never asked for, a part of another answer, and words that are not a read join to nothing.
  assert.deepEqual(p["TL-22"].test?.([head(ref), back(BIG_ANSWER_TEXT), back(`Result r:0badf00d:\n${BIG_ANSWER_TEXT}`)], { agent: "native", record: null }), { met: false, why: `a head and a pointer (r:${ref}), never read back` });
  assert.deepEqual(p["TL-22"].test?.([head("0badf00d")], { agent: "native", record: null }), { met: false, why: "cut, its pointer r:0badf00d naming another text than the whole answer" });
  // Handed to a coding agent so, its model must keep the pointer its program was handed.
  const pointed = String(head(ref).text);
  assert.equal(p["TL-22"].test?.([...answered(pointed), ...parts()], { agent: "claude-code", record: claude })?.met, true);
  assert.match(String(p["TL-22"].test?.([...answered(`${pointed}${"x".repeat(60_000)}`)], { agent: "codex", record: codex })?.why), /^its program cuts Filament's pointer from the \d+ characters it was handed \(middle cut past 40000\)$/);
  // A 6-minute call, as each agent's fake played its probed clock on it at the stage's scale: answered through
  // Filament's progress (Claude Code), by the entry's lifted clock (Codex), or handed back and waited for (Antigravity);
  // not, where the clock ended it.
  const at = (/** @type {number} */ s) => s * 1000 * CALL_SCALE;
  const long = (/** @type {string} */ text, /** @type {any} */ played, /** @type {string | null} */ error = null) => ({ step: "long", boundary: /** @type {const} */ ("served-answer"), text, facts: { server: "stand", tool: "slow", error, played } });
  const waited = (/** @type {string} */ text, /** @type {any} */ played) => ({ step: "long", boundary: /** @type {const} */ ("tool-answer"), text, facts: { tool: "mcp", error: null, played } });
  assert.deepEqual(p["TL-23"].test?.([long("slow done", { ms: at(361), progress: 24, cut: false, silentMs: at(60), hardMs: null })], { agent: "claude-code", record: claude }), { met: true, why: "answered after 361 s, past its program's clock (a call silent 60 s, progress holding it off), Filament's progress said 24 times" });
  assert.deepEqual(p["TL-23"].test?.([long("", { ms: at(60), progress: 0, cut: true, silentMs: at(60), hardMs: null }, "MCP error -32001: Request timed out")], { agent: "claude-code", record: claude }), { met: false, why: "its program's clock (a call silent 60 s, progress holding it off) ended the 360 s call after 60 s: MCP error -32001: Request timed out" });
  assert.deepEqual(p["TL-23"].test?.([long("slow done", { ms: at(360), progress: 0, cut: false, silentMs: null, hardMs: at(86_405) })], { agent: "codex", record: codex }), { met: true, why: "answered after 360 s, past its program's clock (a call silent 300 s), lifted to 86405 s by the server's entry" });
  const handed = '[Filament: stand\'s slow is still running after 2 min 50 s, longer than your program lets one call run. It runs on, and Filament keeps its answer for you: mcp({ action: "wait", call: "c:0a1b2c3d" }) waits for it.]';
  const agyClock = (/** @type {number} */ s, cut = false) => ({ ms: at(s), progress: 0, cut, silentMs: null, hardMs: at(180) });
  const still = '[Filament: stand\'s slow is still running, 5 min 40 s so far. mcp({ action: "wait", call: "c:0a1b2c3d" }) waits on.]';
  assert.deepEqual(p["TL-23"].test?.([long(handed, agyClock(170)), waited(still, agyClock(170)), waited("slow done", agyClock(20))], { agent: "antigravity", record: agy }), { met: true, why: "handed back after 170 s, before its program's clock (a call silent 180 s), its answer handed over by the 2nd of Filament's waits on it, each within the clock" });
  assert.deepEqual(p["TL-23"].test?.([long(handed, agyClock(170)), waited("", agyClock(180, true))], { agent: "antigravity", record: agy }), { met: false, why: "handed back after 170 s, and its program's clock (a call silent 180 s) ended a wait on it after 180 s" });
  assert.deepEqual(p["TL-23"].test?.([long(handed, agyClock(170)), waited(still, agyClock(170))], { agent: "antigravity", record: agy }), { met: false, why: "handed back after 170 s, and none of 1 waits on it handed its answer over" });
  assert.deepEqual(p["TL-23"].test?.([long("[Filament: something else]", agyClock(1))], { agent: "antigravity", record: agy }), { met: false, why: "neither its answer nor a way to it came back: [Filament: something else]" });
  assert.deepEqual(p["TL-23"].test?.(bulk(), { agent: "codex", record: codex }), { met: false, why: "its program's 360 s call of the stand-in server was not seen under its clock" });
  assert.deepEqual(p["TL-23"].test?.([], { agent: "acp", record: null }), { met: false, why: "no probe measured acp's clock on a call" });
  assert.equal(p["TL-23"].test?.([], { agent: "native", record: null })?.met, true);
});

// (fails before: yes — TL-15 named Antigravity's own question and sub-agent tools standing in a sub-agent, not that a
// probe saw no config of its own hold them back, as TL-08 and TL-09 say)
test("TL-15 says which of a sub-agent's own tools stand because no config of the agent's holds them back", () => {
  const seen = [{ step: "subagent", boundary: /** @type {const} */ ("options"), facts: { offered: ["background_command", "envelope"] } }];
  const agy = traitsOf("antigravity-acp");
  assert.deepEqual(startProbes(/** @type {any} */ ({}))["TL-15"].test?.(seen, { agent: "antigravity", record: agy }), {
    met: false,
    why: `none of Filament's; its own stand: ask_question, invoke_subagent, run_workflow: a probe saw no config of antigravity-acp@${agy?.version}'s hold back its own ask, subagents`,
  });
});

// (fails before: yes — t-grok-held-for: TL-08, TL-09 and TL-15 named Grok Build's own sub-agents, timers and question
// standing where Filament refuses them at each call)
test("TL-08, TL-09 and TL-15 say which of Grok Build's own tools Filament refuses at each call apart from those that stand, never met while its model still reads them", () => {
  const grok = traitsOf("grok-build", "1.0.96");
  const opened = [{ step: "open", boundary: /** @type {const} */ ("options"), facts: { offered: ["agent", "come_back", "background_command"] } }];
  assert.deepEqual(TOOL_PROBES["TL-08"].test?.(opened, { agent: "grok-build", record: grok }), {
    met: false,
    why: "its own kill_command_or_subagent, get_command_or_subagent_output stand beside Filament's; its own spawn_subagent, workflow refused at each call, its program taking no switch that leaves them out of its list",
  });
  assert.deepEqual(TOOL_PROBES["TL-09"].test?.(opened, { agent: "grok-build", record: grok }), {
    met: false,
    why: "its own scheduler_create, scheduler_delete, scheduler_list refused at each call, its program taking no switch that leaves them out of its list",
  });
  const sub = [{ step: "subagent", boundary: /** @type {const} */ ("options"), facts: { offered: ["background_command", "envelope"] } }];
  assert.deepEqual(startProbes(/** @type {any} */ ({}))["TL-15"].test?.(sub, { agent: "grok-build", record: grok }), {
    met: false,
    why: "none of Filament's; its own stand: todo_write, kill_command_or_subagent, get_command_or_subagent_output; its own refused at each call, its program taking no switch that leaves them out of its list: ask_user_question, spawn_subagent, workflow",
  });
});

// (fails before: yes — Grok Build 2.0.15's record names its own tools as its model reads them (Task, AskQuestion), and
// the judge held them to those refused by the names its calls say (spawn_subagent, ask_user_question): its refused Task
// read as standing beside Filament's agent tool)
test("TL-08, TL-09 and TL-15 hold Grok Build 2.0's own tools to those refused at each call by the names its model reads", () => {
  const grok = traitsOf("grok-build", "2.0.15");
  const ctx = { agent: "grok-build", record: grok };
  const opened = [{ step: "open", boundary: /** @type {const} */ ("options"), facts: { offered: ["agent", "come_back", "background_command"] } }];
  assert.deepEqual(TOOL_PROBES["TL-08"].test?.(opened, ctx), {
    met: false,
    why: "its own Await stands beside Filament's; its own Task refused at each call, its program taking no switch that leaves them out of its list",
  });
  assert.equal(TOOL_PROBES["TL-09"].na?.(ctx), "a probe saw grok-build@2.0.15 has no wakes tool of its own");
  const sub = [{ step: "subagent", boundary: /** @type {const} */ ("options"), facts: { offered: ["background_command", "envelope"] } }];
  assert.deepEqual(startProbes(/** @type {any} */ ({}))["TL-15"].test?.(sub, ctx), {
    met: false,
    why: "none of Filament's; its own stand: TodoWrite, Await; its own refused at each call, its program taking no switch that leaves them out of its list: AskQuestion, Task",
  });
});

// (fails before: yes — t-copilot-held: a kind held back was read from a config's one value alone, so the names Copilot
// CLI's process starts without, a list, never met it, and TL-08, TL-12, TL-10 and TL-15 named its own standing)
test("TL-08, TL-10, TL-12 and TL-15 meet Copilot CLI's own held back where its process started without every name a probe saw hold the kind", () => {
  const copilot = traitsOf("github-copilot-cli");
  const ctx = { agent: "copilot", record: copilot };
  const all = [...COPILOT_HELD.subagents, ...COPILOT_HELD.checklist, ...COPILOT_HELD.memory];
  const opened = (/** @type {any} */ config, step = "open") => [{ step, boundary: /** @type {const} */ ("options"), facts: { offered: ["agent", "checklist", "background_command"], config } }];
  assert.deepEqual(TOOL_PROBES["TL-08"].test?.(opened({ "--excluded-tools": all }), ctx), { met: true, why: `held back by --excluded-tools=${COPILOT_HELD.subagents.join(",")}` });
  assert.deepEqual(TOOL_PROBES["TL-12"].test?.(opened({ "--excluded-tools": all }), ctx), { met: true, why: "held back by --excluded-tools=sql" });
  assert.deepEqual(TOOL_PROBES["TL-10"].test?.(opened({ "--excluded-tools": all }), ctx), { met: true, why: "held back by --excluded-tools=session_store_sql,store_memory" });
  // A name of the kind missing from what it started without holds it back not at all.
  assert.deepEqual(TOOL_PROBES["TL-08"].test?.(opened({ "--excluded-tools": ["task"] }), ctx), { met: false, why: `its session was opened without --excluded-tools=${COPILOT_HELD.subagents.join(",")}` });
  assert.equal(TOOL_PROBES["TL-12"].test?.(opened(null), ctx)?.met, false);
  // Its background shells: the probe saw its PowerShell still run a command async with its readers held back.
  assert.equal(TOOL_PROBES["TL-05"].test?.(opened({ "--excluded-tools": all }), ctx)?.why, "its own powershell, read_powershell, stop_powershell, list_powershell stand beside background_command: a probe saw no config part them from its shell");
  const sub = [{ step: "subagent", boundary: /** @type {const} */ ("options"), facts: { offered: ["background_command", "envelope"], config: { "--excluded-tools": all } } }];
  assert.deepEqual(startProbes(/** @type {any} */ ({}))["TL-15"].test?.(sub, ctx), { met: true, why: "none of Filament's, and its own held back" });
});

// (fails before: yes — k10: Claude Code 2.1.300 tells most of its models of a quiet stretch by itself, and MT-23 counted
// Filament's line met beside it, the model told twice)
test("MT-23 counts Filament's line on Claude only where its session holds Claude Code's own off; an agent no probe found a switch of, by the line alone", () => {
  const mt23 = item("MT-23");
  const probe = midturnProbes(/** @type {any} */ ({}))["MT-23"];
  const said = { step: "mt-23", boundary: /** @type {const} */ ("hook"), event: "PostToolUse", text: `[Filament: You went 12 ${QUIET_MARK}, then go on.]` };
  const opened = (/** @type {Record<string, string>} */ env) => ({ step: "mt-23", boundary: /** @type {const} */ ("options"), facts: { claude: { env } } });
  const ctx = { agent: "claude-code", record: claude };
  assert.equal(judge(mt23, probe, [opened({ CLAUDE_CODE_SILENT_TURN_REMINDER: "0" }), said], ctx).result, "met");
  assert.deepEqual(judge(mt23, probe, [opened({}), said], ctx), { result: "not met", why: `${judge(mt23, probe, [opened({ CLAUDE_CODE_SILENT_TURN_REMINDER: "0" }), said], ctx).why}; its own program tells it too: the session was opened without CLAUDE_CODE_SILENT_TURN_REMINDER=0` });
  assert.equal(judge(mt23, probe, [opened({}), said], { agent: "codex", record: codex }).result, "met");
});

// (fails before: yes — Antigravity's MT-20 said only "never sent", not that its program declares no fork to weigh the
// note in)
test("MT-20 names a mid-task fork out of reach where the agent's program declares no session fork", () => {
  const mt20 = CONTRACT.find((i) => i.id === "MT-20");
  assert.ok(mt20);
  const probe = midturnProbes(/** @type {any} */ ({}))["MT-20"];
  // agy 1.5.22's record: its program declares no session fork, which 1.5.23's does (probed 12-07).
  const agy = traitsOf("antigravity-acp", "1.5.22");
  const said = [{ step: "mt-20", boundary: /** @type {const} */ ("prompt"), text: "Read the docs folder too." }];
  assert.deepEqual(judge(mt20, probe, said, { agent: "antigravity", record: agy }), {
    result: "not met",
    why: `never sent: out of reach — antigravity-acp@${agy?.version} declares no session fork (its session capabilities: additionalDirectories, close, list, load, resume), so no fork can weigh the note beside its turn, which takes it as the person's words`,
  });
  // A fork's letter that arrived is met, whatever the capabilities say.
  const letter = [{ step: "mt-20", boundary: /** @type {const} */ ("tool-answer"), text: "[Filament: While you worked, the person wrote …]" }];
  assert.equal(judge(mt20, probe, letter, { agent: "antigravity", record: agy }).result, "met");
});
