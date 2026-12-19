// @ts-check
// HarnessV3-ACP AC4: what Filament gives a coding agent's session besides the person's words — memory's blocks lifted
// out of its request, the standing context and its updates, the prompt's layout — and Filament's own tools for it,
// whatever the bridge.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { liftMemoryBlocks } from "../src/services/memory/brain.js";
import { agentContext, CODER_GRAPH_TEXT, EDITS_BLOCK, wakesNamed } from "../src/app/agent-context.js";
import { PROMPT } from "../src/app/agent/prompt.js";
import { agentOwnAsk, agentOwnContext, agentOwnEditTrims, agentOwnWakes } from "../src/core/catalogues.js";
import { coderEnvironmentText, environmentText } from "../src/app/agent/environment.js";
import {
  CONTEXT_HEAD,
  contextFingerprint,
  OWN_EDITS_TOOL,
  PROMPT_AGAIN_HEAD,
  PROMPT_HEAD,
  UPDATE_HEAD,
  agentCompacted,
  ahead,
  besideAgain,
  besidePrompt,
  compacted,
  contextState,
  contextUpdate,
  givenNote,
  givenRecord,
  givenTools,
  memoryChanges,
  isAgentCommand,
  nextPrompt,
  notHeldIn,
  openedWith,
  said,
  standingFor,
  standingText,
  stateOf,
  steeringAgain,
  withPromptBlocks,
} from "../src/adapters/agents/context.js";
import { composePrompt } from "../src/adapters/agents/acp/prompt.js";
import { DISMISS_WORDS, bodyWithDismiss, goThrough, withDismiss } from "../src/app/agent/still-open.js";
import { flattenMessages } from "../src/core/wire/flatten.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { TASK_CALLS, applyTasks } from "../src/core/task-graph.js";
import { McpToolServer, serverInstructions } from "../src/http/mcp.js";
import { limitsKey, toolLimitsAt } from "../src/core/tool-limits.js";
import { WRITING_REFUSAL } from "../src/adapters/agents/turn-bridge.js";
import { NODE } from "./helpers/runtime.js";

test("returning to the original agent keeps new steers and replays the question after compaction", () => {
  const first = contextState();
  const personBlocks = { start: 1, end: 4, direct: 2, skip: 5 };
  const prior = { type: "text", text: "same words" };
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "AA==" } };
  const note = { type: "text", text: "note:same words" };
  const moved = { type: "text", text: "continue" };
  const content = [moved, prior, picture, note];
  const body = { messages: [{ role: "user", content }] };
  const last = flattenMessages("anthropic", body)[0];
  const context = { standing: [], prompt: [], personBlocks, agentPrompt: (/** @type {object | null} */ was) => was === first ? 2 : 0 };
  const sent = nextPrompt({ given: first }, context, "anthropic", body, last);
  assert.deepEqual(sent.body.messages[0].content, [moved, note]);
  assert.deepEqual(sent.context?.authored, { filament: ["continue"], person: "same words" });
  assert.equal(sent.pictures, false);
  assert.deepEqual(content, [moved, prior, picture, note]);
  assert.equal(nextPrompt({ given: stateOf(first) }, context, "anthropic", body, last).body, body);
  compacted(first);
  assert.equal(nextPrompt({ given: first }, context, "anthropic", body, last).body, body);
});

test("a saved session with no memory cursor keeps its first baseline through renewal and restart", () => {
  const state = contextState();
  const standing = [{ id: "briefing", text: "old", seated: true }];
  openedWith(state, standing);
  const start = { project: "p", epoch: "e", after: 3, at: 11 };
  /** @type {import("../src/adapters/agents/context.js").AgentContext} */
  const context = { standing, prompt: [], memory: {
    ids: ["i2"], cursor: start,
    changes(_prior, held, base) {
      const due = (base?.after ?? 3) < 4 && !held.includes("i4");
      return { text: due ? "queued rule" : "", said: due ? ["i4"] : [], record: () => {} };
    }
  } };
  const resumed = stateOf(JSON.parse(JSON.stringify(state)));
  assert.equal(memoryChanges(context, resumed, standing, null)?.blocks.length, 1);
  // The turn failed before acknowledgement, then a different window renewed the briefing.
  const saved = stateOf(JSON.parse(JSON.stringify(resumed)));
  if (!context.memory) throw new Error("missing memory");
  context.memory.cursor = { ...start, after: 6 };
  context.memory.ids = ["i4"];
  assert.deepEqual(memoryChanges(context, saved, standing, null)?.blocks, [{ id: "changes", text: "queued rule" }]);
  assert.deepEqual(saved.sys.briefing.memoryCursor, start);
  assert.deepEqual(saved.sys.briefing.memoryIds, ["i2"]);
});

test("only a delivered invocation in the current agent context acknowledges its memory changes", async () => {
  const state = contextState();
  const cursor = { project: "p", epoch: "e", after: 12, at: 21 };
  const standing = [{ id: "briefing", text: "old", seated: true, memoryIds: ["i2"], memoryCursor: cursor }];
  openedWith(state, standing);
  const resumed = stateOf(JSON.parse(JSON.stringify(state)));
  let recorded = 0;
  /** @type {Array<() => void>} */
  const marks = [];
  /** @type {import("../src/adapters/agents/context.js").AgentContext} */
  const context = { standing, prompt: [], memory: {
    ids: ["i3"], cursor: { ...cursor, after: 14 },
    hook: (_text, mark) => marks.push(mark),
    changes(prior, held, base) {
      assert.deepEqual(held, ["i2"]);
      assert.deepEqual(base, cursor);
      return { text: prior.includes("i3") ? "" : "changed rule", said: ["i3"], record: () => { recorded++; } };
    }
  } };
  const send = () => memoryChanges(context, resumed, standing, null);
  send();
  const sent = async (/** @type {boolean} */ ok) => { if (await Promise.resolve(ok)) marks.at(-1)?.(); };
  await sent(false);
  send();
  compacted(resumed);
  await sent(true);
  assert.equal(recorded, 0);
  send();
  await sent(true);
  assert.equal(recorded, 1);
  send();
  assert.equal(marks.length, 3);
});

/** A block as memory places it. @param {string} kind @param {string} text */
const block = (kind, text) => `<filament-memory kind="${kind}">\n${text}\n</filament-memory>`;

describe("memory's blocks, lifted out of an agent's request (AC4-2)", () => {
  test("the system prompt's stand for the session, the newest message's go with its prompt; none is left behind", () => {
    const body = {
      system: [{ type: "text", text: "You are helpful." }, { type: "text", text: block("briefing", "The project uses pnpm.") }],
      messages: [
        { role: "user", content: `first\n\n${block("recall", "an older recall")}` },
        { role: "assistant", content: "ok" },
        { role: "user", content: [{ type: "text", text: `fix the build\n\n${block("recall", "Last time: the lockfile.")}` }] },
      ],
    };
    const { system, newest } = liftMemoryBlocks("anthropic", body);
    assert.deepEqual(system, [{ kind: "briefing", text: "The project uses pnpm." }]);
    assert.deepEqual(newest, [{ kind: "recall", text: "Last time: the lockfile." }]);
    assert.deepEqual(body.system, [{ type: "text", text: "You are helpful." }], "the briefing's part is gone, the client's stays");
    assert.equal(body.messages[0].content, "first", "an older message's block is lifted too, and said nowhere");
    assert.equal(/** @type {any} */ (body.messages[2].content)[0].text, "fix the build");
    const chat = { messages: [{ role: "system", content: `Rules.\n\n${block("goal", "Ship v2")}` }, { role: "user", content: `go\n\n${block("recall", "x")}` }] };
    const lifted = liftMemoryBlocks("openai", chat);
    assert.deepEqual([lifted.system, lifted.newest], [[{ kind: "goal", text: "Ship v2" }], [{ kind: "recall", text: "x" }]]);
    assert.deepEqual(chat.messages.map((m) => m.content), ["Rules.", "go"]);
  });

  test("the context of a turn: memory's blocks stand, each with the words for its going; the graph's words where the session has it", () => {
    const body = { system: `Be brief.\n\n${block("briefing", "B")}\n\n${block("goal", "Ship v2.")}`, messages: [{ role: "user", content: `hi\n\n${block("recall", "R")}` }] };
    const on = agentContext({ format: "anthropic", body: structuredClone(body), graph: true });
    assert.deepEqual(on.standing.map((b) => [b.id, b.tool || null]), [["briefing", null], ["goal", null], ["tasks", "tasks"]]);
    assert.equal(on.standing[0].text, block("briefing", "B"));
    assert.match(String(on.standing[1].gone), /The session's goal no longer stands/);
    assert.equal(on.standing[2].text, `<filament-context kind="tasks">\n${CODER_GRAPH_TEXT}\n</filament-context>`);
    assert.equal(on.standing[2].gone, "Filament's task graph no longer stands for this session: the tasks tool is gone. Carry on as you see fit.");
    assert.deepEqual(on.prompt, [{ id: "recall", text: block("recall", "R") }]);
    const none = agentContext({ format: "anthropic", body: structuredClone(body), graph: false });
    assert.deepEqual(none.standing.map((b) => b.id), ["briefing", "goal"]);
  });

  // (fails before: yes — the parity plan's k6: a coding agent never heard how Filament wants work done, the permission
  // pause, messages relayed mid-task, its context window, how a turn ends, nor never to stop Filament)
  test("the loop's working rules stand for a harness chat's agent, in its own prompt's lines; a part's less what its seat says", () => {
    const body = { system: "Be brief.", messages: [{ role: "user", content: "hi" }] };
    const main = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main" });
    assert.deepEqual(main.standing.map((b) => b.id), ["work", "threads"], "and when a thread, standing where its session lists the thread tool (version 132)");
    const text = main.standing[0].text;
    for (const line of [PROMPT.headWork, PROMPT.work, PROMPT.ambiguity, PROMPT.permission, PROMPT.steering, PROMPT.headContext, PROMPT.report]) assert.ok(text.includes(line), line.slice(0, 40));
    assert.match(text, /^<filament-context kind="work">\n# How you work\n/);
    assert.match(text, /\nFilament, the harness you run in, keeps this session\. Never stop or restart it — your own turn ends with it\.\n# Your context window\nYour conversation is compacted as it nears its window, by your own program or by Filament as this chat is set — so work at your normal pace rather than cutting corners to save room\. After a compaction, details from earlier may survive only in summary: re-read a file rather than trust what you remember of it\.\n/);
    // The loop's own lines are the same words: one source.
    assert.ok(PROMPT.context.endsWith("— so work at your normal pace rather than cutting corners to save room. After a compaction, details from earlier may survive only in summary: re-read a file rather than trust what you remember of it."));
    const part = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, role: "<filament-context kind=\"role\">\nA part.\n</filament-context>", work: "part" });
    assert.deepEqual(part.standing.map((b) => b.id), ["role", "work"], "after its part");
    for (const line of [PROMPT.ambiguity, PROMPT.permission, PROMPT.steering, PROMPT.report]) assert.ok(!part.standing[1].text.includes(line), `its part says its own: ${line.slice(0, 30)}`);
    assert.ok(part.standing[1].text.includes(PROMPT.work));
    assert.deepEqual(agentContext({ format: "anthropic", body: structuredClone(body), graph: false }).standing, [], "none where the turn is no harness chat's");
  });

  // (fails before: yes — the parity plan's k4, SS-08: a coding agent never heard when to put a question to the person,
  // which the loop's ask line says)
  test("the main agent's rules say when to ask the person, naming its own question tool as its catalogue does; no line where it has none", () => {
    const body = { system: "Be brief.", messages: [{ role: "user", content: "hi" }] };
    const ask = agentOwnAsk({ type: "acp", acp: { command: "claude-agent-acp" } });
    assert.equal(ask, "AskUserQuestion", "Claude Code's, as the probe saw it");
    assert.equal(agentOwnAsk({ type: "acp", acp: { command: "some-agent" } }), null, "an agent no probe saw ask");
    const text = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main", ask }).standing[0].text;
    assert.ok(text.includes(`${PROMPT.ambiguity}\n- Use AskUserQuestion when the decision is genuinely the developer's — direction, risk, taste — and include your recommendation; when the answer is one of a few, give them as options, your recommendation first. Filament puts the question on the developer's page, and the turn waits for their answer, which comes back as its result.\n${PROMPT.permission}`), text);
    // One source for when to ask: the loop's own line says the same.
    assert.ok(PROMPT.ask.startsWith("Use ask when the decision is genuinely the developer's — direction, risk, taste — and include your recommendation; when the answer is one of a few, give them as options, your recommendation first. "));
    assert.ok(!agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main" }).standing[0].text.includes("when the decision is genuinely"), "none without a question tool to name");
    assert.ok(!agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "part", ask }).standing.some((b) => b.text.includes("when the decision is genuinely")), "a part: nobody it asks mid-task");
    // Codex's and Antigravity's own, as their probes saw them (s4-standing, SS-08), and Grok Build's (t-grok-ask).
    assert.equal(agentOwnAsk({ type: "codex", acp: { command: "codex" } }), "request_user_input");
    assert.equal(agentOwnAsk({ type: "acp", acp: { command: "agy" } }), "ask_question");
    assert.equal(agentOwnAsk({ type: "acp", acp: { command: "grok" } }), "ask_user_question");
  });

  // (fails before: yes — hb-agy, TL-09: Antigravity's own schedule stands beside Filament's come_back, as nothing it
  // takes holds it back but a custom agent in place of its own, and its words never said which to use)
  test("a main agent whose own timer stays beside come_back is asked to come back with come_back; none where Filament holds it back", () => {
    const body = { system: "Be brief.", messages: [{ role: "user", content: "hi" }] };
    const wakes = agentOwnWakes({ type: "acp", acp: { command: "agy" } });
    assert.equal(wakes, "schedule", "Antigravity's, as the heldBack probe saw nothing hold it back");
    // Claude Code's Cron and ScheduleWakeup and Codex's sleep are held back where come_back stands in (toolset.js, codex/bridge.js).
    for (const command of ["claude-agent-acp", "some-agent"]) assert.equal(agentOwnWakes({ type: "acp", acp: { command } }), null, command);
    assert.equal(agentOwnWakes({ type: "codex", acp: { command: "codex" } }), null, "Codex's sleep is held back");
    const line = "- To come back to this chat later, use Filament's come_back rather than your client's own schedule: the developer sees it on their page and can cancel it, and a restart of Filament keeps it.";
    const text = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main", ask: "ask_question", wakes }).standing[0].text;
    assert.ok(text.includes(`Filament puts the question on the developer's page, and the turn waits for their answer, which comes back as its result.\n${line}\n${PROMPT.permission}`), text);
    assert.ok(!agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main" }).standing[0].text.includes("come_back"), "none without a timer of its own to name");
    assert.ok(!agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "part", wakes }).standing.some((b) => b.text.includes(line)), "a part: no come_back of its own");
    // A sub-agent's run ends with its report: it sets no timer of its own.
    const part = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "part", wakes }).standing[0].text;
    assert.ok(part.includes(`${PROMPT.work}\n- Set no timer with your client's own schedule: your run ends with your report, and nothing of Filament's waits for it to fire.\n`), part);
    // Named where come_back stands in for it: a main agent given the agent tool in the person's own chat (agent-tools.js
    // `comesBack`), and a sub-agent; never a main agent without the agent tool, or another machine's agents' chat.
    // (fails before: yes — the reviewer's finding: the line went to every main agent, come_back offered or not)
    const named = (/** @type {any} */ o) => wakesNamed(wakes, { launch: true, theirs: false, ...o });
    assert.deepEqual(
      [named({ seat: "main" }), named({ seat: "part", launch: false }), named({ seat: "main", launch: false }), named({ seat: "main", theirs: true }), named({ seat: null })],
      ["schedule", "schedule", null, null, null],
    );
    assert.equal(wakesNamed(null, { seat: "main", launch: true, theirs: false }), null, "none of its own");
  });

  // (fails before: yes — s4-standing, SS-14 and SS-16: Codex and Antigravity, whose own programs give neither, never heard
  // the loop's care with actions nor the environment Filament captured)
  test("care with actions and the environment stand where the agent's own program gives neither, as its catalogue says the probe saw it", () => {
    assert.deepEqual(agentOwnContext({ type: "acp", acp: { command: "claude-agent-acp" } }), { care: true, environment: true, dateChange: true }, "Claude Code's own program says both");
    assert.deepEqual(agentOwnContext({ type: "acp", acp: { command: "agent" } }), { care: false, environment: false, dateChange: false }, "Cursor's retired CLI, an agent made by hand now, is given both");
    assert.deepEqual(agentOwnContext({ type: "codex", acp: { command: "codex" } }), { care: false, environment: false, dateChange: true });
    assert.deepEqual(agentOwnContext({ type: "acp", acp: { command: "agy" } }), { care: false, environment: false, dateChange: true });
    assert.deepEqual(agentOwnContext({ type: "acp", acp: { command: "some-agent" } }), { care: false, environment: false, dateChange: false }, "an agent no probe saw is given both");
    // (fails before: yes — Copilot CLI was given the environment and the day as an agent no probe saw is)
    assert.deepEqual(agentOwnContext({ type: "acp", acp: { command: "grok" } }), { care: true, environment: false, dateChange: false }, "Grok Build's says care alone");
    assert.deepEqual(agentOwnContext({ type: "acp", acp: { command: "copilot" } }), { care: false, environment: true, dateChange: true }, "Copilot CLI's states its environment, and the time with each message");
    const body = { system: "Be brief.", messages: [{ role: "user", content: "hi" }] };
    const env = "# Environment\nCaptured when this session started: Friday 2026-11-27, 10:00 (UTC, +00:00).";
    const main = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main", trailer: true, care: true, environment: env, instructions: /** @type {any} */ ({ sections: [{ kind: "project", file: "AGENTS.md", text: "Rules." }] }) });
    assert.deepEqual(main.standing.map((b) => b.id), ["work", "care", "threads", "commits", "environment", "instructions:project:AGENTS.md"], "care after the rules; the environment ahead of the instructions, as the loop's prompt has them");
    const care = main.standing[1].text;
    assert.equal(care, `<filament-context kind="care">\n${PROMPT.headCare}\n${PROMPT.careLook}\n${PROMPT.careAsk}\n${PROMPT.care}\n</filament-context>`, "the loop's own lines: one source");
    assert.match(care, /never force-push/);
    assert.ok(!care.includes("Co-authored-by"), "Filament's co-author line is its own block");
    assert.equal(main.standing[4].text, `<filament-context kind="environment">\n${env}\n</filament-context>`);
    assert.match(String(main.standing[1].gone), /care with actions no longer stands/);
    const part = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "part", care: true });
    assert.ok(part.standing[1].text.includes(PROMPT.subagentCareAsk) && !part.standing[1].text.includes(PROMPT.careAsk), "a part does nothing hard to undo unless its task says to");
    assert.deepEqual(agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main" }).standing.map((b) => b.id), ["work", "threads"], "none where its own program gives them");
    assert.deepEqual(agentContext({ format: "anthropic", body: structuredClone(body), graph: false, care: true }).standing, [], "none where the turn is no harness chat's");
  });

  // (fails before: yes — found live 12-02: Claude Code's own Edit and Write drop the blanks that end each line they
  // write, a new_string's last too, so a builder's edits ending on a blank lost it, and nothing told it so)
  test("how to keep a replacement's blanks stands where the agent's own Edit and Write drop them, after the commits' block, and never in a native session", () => {
    assert.equal(agentOwnEditTrims({ type: "acp", acp: { command: "claude-agent-acp" } }), true, "Claude Code's, as read live");
    for (const u of [{ type: "codex", acp: { command: "codex" } }, { type: "acp", acp: { command: "agy" } }, { type: "acp", acp: { command: "agent" } }, { type: "cursor-sdk" }, { type: "acp", acp: { command: "some-agent" } }])
      assert.equal(agentOwnEditTrims(u), false, JSON.stringify(u));
    const body = { system: "Be brief.", messages: [{ role: "user", content: "hi" }] };
    const main = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main", trailer: true, edits: true });
    assert.deepEqual(main.standing.map((b) => b.id), ["work", "threads", "commits", EDITS_BLOCK]);
    const edits = /** @type {any} */ (main.standing.at(-1));
    assert.equal(
      edits.text,
      `<filament-context kind="edits">\nYour own Edit and Write drop the blanks that end each line of what they write — new_string's last too, where it stops mid-line — in any file but .md and .mdx. So end an edit's old_string and new_string on a character that is no blank: where the change ends on a blank, take the character after it into both.\n</filament-context>`,
    );
    assert.equal(edits.tool, OWN_EDITS_TOOL);
    const has = { graph: false, launch: true, thread: true };
    assert.deepEqual(standingFor(main, givenTools(has)).map((b) => b.id), ["work", "threads", "commits", "edits"], "a session that keeps its own: every bridge's but a native one");
    assert.deepEqual(standingFor(main, givenTools({ ...has, native: true })).map((b) => b.id), ["work", "threads", "commits"], "a native session's edits are Filament's");
    assert.equal(agentContext({ format: "anthropic", body: structuredClone(body), graph: false, work: "main" }).standing.some((b) => b.id === EDITS_BLOCK), false, "none for an agent whose own keep them");
  });


  // (fails before: yes — s4-standing, SS-16: the coding agent's environment)
  test("a coding agent's environment is the loop's capture less Filament's own shell tools and harness line; the loop's bytes are unchanged", () => {
    const f = /** @type {any} */ ({
      v: 1,
      root: "C:\\proj",
      clock: { weekday: "Friday", date: "2026-11-27", time: "10:00", zone: "Europe/London", offset: "+00:00" },
      system: { name: "Windows 11 Pro", kernel: "10.0.26200", arch: "x64", locale: "en-GB" },
      shell: { kind: "git-bash", file: "C:\\Program Files\\Git\\bin\\bash.exe", name: "Git Bash" },
      powershell: { name: "PowerShell 7", file: "pwsh.exe", kind: "pwsh" },
      path: { platform: "win32", on: ["node", "git"], unixOn: [], unixOff: [], unread: 0 },
      harness: { command: "filament", listen: "127.0.0.1:7777", cli: "filament" },
      git: { repo: "C:/proj", branch: "main", changed: 0, status: [], commits: [{ short: "abc1234", subject: "First" }] },
      project: null,
    });
    const coder = coderEnvironmentText(f);
    assert.equal(
      coder,
      "# Environment\nCaptured when this session started: Friday 2026-11-27, 10:00 (Europe/London, +00:00). None of it updates: for the time now, ask your shell; for the folder's state now, ask git.\n- System: Windows 11 Pro (10.0.26200, x64); locale en-GB\n- On PATH: node, git\n- Working folder: C:\\proj — a git repository, branch main\n- Git status at start: clean\n- Recent commits:\n  abc1234 First",
    );
    const loop = environmentText(f, { model: "m", window: 1000 });
    assert.ok(loop.startsWith("# Environment\nCaptured when this session started: Friday 2026-11-27, 10:00 (Europe/London, +00:00). None of it updates: for the time now, run date; for the folder's state now, ask git.\n- Model: m, through Filament; context window 1,000 tokens\n- System: Windows 11 Pro (10.0.26200, x64); locale en-GB\n- Shell: the bash tool runs Git Bash"), loop);
    assert.match(loop, /\n- PowerShell: the powershell tool runs PowerShell 7 \(pwsh\.exe\)[^\n]*\n- On PATH: node, git\n- Filament, the harness you run in: filament on 127\.0\.0\.1:7777\./);
  });

  // (fails before: yes — t417: the agent stood on the goal the system prompt keeps until the chat's next compaction, and
  // was handed a change said on the person's message once, in its prompt)
  test("a coding agent gets the current goal back once immediately after compaction, including the last restriction", () => {
    const goal = "Check the parser.\n" + "Detail. ".repeat(600) + "\nNever publish 測試.";
    const { standing } = agentContext({ format: "anthropic", body: { messages: [{ role: "user", content: "go" }] }, graph: false, goal });
    const state = contextState();
    said(state, standing, /** @type {any} */ (contextUpdate(state, standing)));
    assert.equal(steeringAgain(state, standing), null);
    compacted(state);
    const again = steeringAgain(state, standing);
    assert.equal(again?.text, block("goal", goal));
    again?.mark();
    assert.equal(steeringAgain(state, standing), null);
    assert.ok(!contextUpdate(state, standing)?.text.includes("Never publish"));
  });

  test("a briefing compares standing memory alone and keeps repository details on the message", () => {
    const read = (/** @type {string} */ briefing, /** @type {string | null} */ briefingIdentity) => {
      const body = { messages: [{ role: "user", content: "hello\n\n" + block("repo", "branch tip") }] };
      const ctx = agentContext({ format: "anthropic", body, graph: false, briefing, briefingIdentity });
      assert.deepEqual(ctx.prompt, [{ id: "repo", text: block("repo", "branch tip") }]);
      assert.deepEqual(ctx.standing.map(b => b.id), ["briefing"]);
      assert.equal(body.messages[0].content, "hello");
      return contextFingerprint(ctx.standing[0]).hash;
    };
    assert.equal(read("situation one", "A"), read("situation two", "A"));
    assert.notEqual(read("same words", "A"), read("same words", "B"));
    assert.notEqual(read("legacy one", null), read("legacy two", null));
  });

  test("the goal in force stands in place of the goal memory's blocks carry: the system prompt's pin and a change said on the message", () => {
    const body = { system: `Be brief.\n\n${block("briefing", "B")}\n\n${block("goal", "Ship v1.")}`, messages: [{ role: "user", content: `hi\n\n${block("recall", "R")}\n\n${block("goal", "The session's goal changed.\nShip v2.")}` }] };
    const now = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, goal: "Ship v2." });
    assert.deepEqual(now.standing.map((b) => [b.id, b.text]), [["briefing", block("briefing", "B")], ["goal", block("goal", "Ship v2.")]]);
    assert.match(String(now.standing[1].gone), /The session's goal no longer stands/);
    assert.deepEqual(now.prompt, [{ id: "recall", text: block("recall", "R") }], "the change is said by the goal standing, not in the prompt");
    const closed = agentContext({ format: "anthropic", body: structuredClone(body), graph: false, goal: "" });
    assert.deepEqual(closed.standing.map((b) => b.id), ["briefing"], "a goal closed stands nowhere, whatever the system prompt keeps");
    const unsaid = agentContext({ format: "anthropic", body: structuredClone(body), graph: false });
    assert.deepEqual(unsaid.standing.map((b) => b.id), ["briefing", "goal"], "no goal given: memory's blocks as they are");
    // (fails before: yes — t418: a briefing built after the system prompt went out was handed in the prompt, once)
    const held = { system: "Be brief.", messages: [{ role: "user", content: `hi\n\n${block("briefing", "B2")}` }] };
    const briefed = agentContext({ format: "anthropic", body: structuredClone(held), graph: false, briefing: "B2", goal: "" });
    assert.deepEqual(briefed.standing.map((b) => [b.id, b.text]), [["briefing", block("briefing", "B2")]], "the briefing in force stands");
    assert.deepEqual(briefed.prompt, [], "not in the prompt");
    assert.deepEqual(now.standing.map((b) => [b.id, b.seated === true, b.steers === true]), [["briefing", true, false], ["goal", false, true]], "a session holds one briefing; the goal steers it");
  });

  // (fails before: yes — the owner's of 11-04: "if things needs to be done multiple steps then either todo checklist
  // needs to be created or node of task graph needs to be created"; the graph's words said "Nothing has to go on it", and
  // the agent took a 99-file change and the owner's next asks with no task at all)
  // (fails before: yes — the owner's of 11-08: "any thing task is divided into more than 1 breakable task it either needs
  // to go in checklist or if a task have sub tasks that forms a tree structure then it needs to go in task graph... agents
  // just don't care about checklists and task graphs even with tools available"; the words described the choice, never
  // said it was a rule, never named a tree, and "Just do it — no plan." read as no checklist either)
  test("every planning text says it as a rule: more than one step on the checklist or the graph, never neither, and work that branches on the graph", async () => {
    const { CODER_CHECKLIST_TOOL, CODER_TASKS_TOOL } = await import("../src/app/agent/tools.js");
    const { planAskLine } = await import("../src/core/task-graph.js");
    const { JUST_DO_TEXT } = await import("../src/ui/harness/lib/plan-ask.js");
    const lines = { plan: String(PROMPT.plan), planOnGraph: String(PROMPT.planOnGraph), coder: CODER_GRAPH_TEXT.split("\n")[1] };
    for (const [name, text] of Object.entries(lines)) {
      assert.match(text, /^Before you start work that breaks into more than one step|^- Before you start work that breaks into more than one step/, `${name}: before it starts, anything past one step`);
      assert.match(text, /never do work of more than one step with(out it| neither)/i, `${name}: never neither`);
      assert.match(text, /only a question you answer straight, or a single step, needs (none|neither)/i, `${name}: what needs none`);
    }
    for (const text of [lines.planOnGraph, lines.coder, String(PROMPT.graph), CODER_CHECKLIST_TOOL.description, planAskLine()])
      assert.match(text, /work that branches \(a step with steps of its own\)|work that branches goes on it/i, `a tree goes on the graph: ${text.slice(0, 80)}`);
    assert.match(CODER_TASKS_TOOL.description, /dependencies, sub-tasks under steps/);
    for (const text of [String(PROMPT.graph), CODER_GRAPH_TEXT]) assert.match(text, /Just do it skips planning first, never the checklist or the graph/);
    assert.match(CODER_CHECKLIST_TOOL.description, /publish it before you start any work of more than one step/);
    assert.doesNotMatch(JUST_DO_TEXT, /no plan\b/, "the card's go says no planning first, not no checklist");
  });

  test("the graph's words say when to plan and on which: a short job on the agent's todo checklist, a complex one on the graph with what it keeps, a straight answer on neither", () => {
    assert.doesNotMatch(CODER_GRAPH_TEXT, /Nothing has to go on it/);
    const line = CODER_GRAPH_TEXT.split("\n")[1];
    assert.match(line, /^- Before you start work that breaks into more than one step, plan it, and keep the plan up to date as it moves; only a question you answer straight, or a single step, needs none\./);
    assert.match(line, /a note, a file, a whole document: keep\)/, "what the graph keeps that a checklist does not");
    // (fails before: yes — the owner's of 11-05: an agent with no todo tool put a short job's nine tasks on the graph,
    // "simple enough that could have simply used the todo check list"; the words sent a short job there "where you have
    // none", and never said what made work complex)
    // The owner's tool plan of 11-08: Filament gives the agent a checklist of its own, so a short job goes there; since
    // version 105 (the bug hunt of 11-08) no line of a reply stands for it beside "never neither".
    assert.match(line, /Steps you take yourself one after another go on Filament's checklist tool, never as tasks you add: /);
    // (fails before: yes — the nudge map of 11-10, c-mirror: a coding agent's checklist goes on its graph as the loop's
    // does, and the words said it never did)
    assert.match(line, /its items are tasks of yours on this graph, p1, p2, … in the order you first gave them, each moved by its status \(doing starts it, done ends it\), and tasks change adds what pays to one by its id \(a check, needs\)\./);
    assert.match(line, /Work that branches \(a step with steps of its own\) goes on this graph, its steps as sub-tasks under it, and so does work whose pieces need one another or can run side by side, that runs on over many turns or past a compaction, or whose tasks must keep what it needs to go on/);
    assert.doesNotMatch(CODER_GRAPH_TEXT, /as tasks on this graph where you have none/);
  });
});

describe("the standing context, said once (AC4-1)", () => {
  /** @param {string} id @param {string} text @param {any} [more] */
  const b = (id, text, more = {}) => ({ id, text, ...more });

  test("a session with none hears all of it; then only what changed, and a line for what went", () => {
    const s = contextState();
    const first = [b("briefing", "A"), b("goal", "G", { gone: "The goal is done." })];
    const whole = contextUpdate(s, first);
    assert.deepEqual([whole?.whole, whole?.added, whole?.removed, whole?.text], [true, ["briefing", "goal"], [], `${CONTEXT_HEAD}\n\nA\n\nG`]);
    said(s, first, /** @type {any} */ (whole));
    assert.equal(contextUpdate(s, first), null, "said once: nothing to say again");
    const now = [b("briefing", "A2")];
    const change = contextUpdate(s, now);
    assert.deepEqual([change?.whole, change?.added, change?.removed, change?.text], [false, ["briefing"], ["goal"], `${UPDATE_HEAD}\n\nA2\n\nThe goal is done.`]);
    said(s, now, /** @type {any} */ (change));
    assert.equal(contextUpdate(s, now), null);
    assert.deepEqual(stateOf(JSON.parse(JSON.stringify(s))), s, "kept across a restart");
    assert.deepEqual(stateOf("garbage"), contextState());
  });

  test("a system channel carries it whole from the open; the agent's own compaction loses only what was said ahead of prompts", () => {
    const s = contextState();
    openedWith(s, [b("briefing", "A")]);
    assert.equal(contextUpdate(s, [b("briefing", "A")]), null);
    const added = [b("briefing", "A"), b("goal", "G")];
    const u = contextUpdate(s, added);
    assert.deepEqual([u?.whole, u?.added], [false, ["goal"]]);
    said(s, added, /** @type {any} */ (u));
    compacted(s);
    assert.deepEqual(contextUpdate(s, added)?.added, ["goal"], "said again after the compaction; the system channel's stays");
    const none = contextState();
    said(none, [b("briefing", "A")], /** @type {any} */ (contextUpdate(none, [b("briefing", "A")])));
    compacted(none);
    assert.equal(contextUpdate(none, [b("briefing", "A")])?.whole, true, "an agent with no system channel hears it whole again");
  });

  // (fails before: yes — the owner's of 12-14: each briefing memory renewed was said ahead of a prompt, beside the one
  // the session held; a Codex thread, which keeps its user messages whole through its compactions, came to hold 16. The
  // owner's of 12-19 adds the one after the agent's own compaction: "sessions can go for days and a lot can change")
  test("a block the session holds one of (memory's briefing) is never said beside the one it has: a newer one waits for the system channel's next open, the first prompt after the agent's own compaction, or the session to have none", () => {
    const seat = (/** @type {string} */ text) => b("briefing", text, { seated: true, gone: "No briefing." });
    const s = contextState();
    openedWith(s, [seat("A")]);
    assert.equal(contextUpdate(s, [seat("A2")]), null, "its system channel holds one");
    const goal = contextUpdate(s, [seat("A2"), b("goal", "G")]);
    assert.deepEqual([goal?.added, goal?.text], [["goal"], `${UPDATE_HEAD}\n\nG`], "what else changed is said without it");
    openedWith(s, [seat("A3")]);
    assert.equal(contextUpdate(s, [seat("A3")]), null, "the open took the newer one");
    const gone = contextUpdate(s, []);
    assert.deepEqual([gone?.removed, gone?.text], [["briefing"], `${UPDATE_HEAD}\n\nNo briefing.`]);
    said(s, [], /** @type {any} */ (gone));
    assert.deepEqual(contextUpdate(s, [seat("A4")])?.added, ["briefing"], "one that returns is said: the session has none");
    // An agent with no system channel: said ahead of its first prompt, and again once its compaction took that.
    const none = contextState();
    said(none, [seat("A")], /** @type {any} */ (contextUpdate(none, [seat("A")])));
    assert.equal(contextUpdate(none, [seat("A2")]), null);
    compacted(none);
    const again = contextUpdate(none, [seat("A2")]);
    assert.deepEqual([again?.whole, again?.text], [true, `${CONTEXT_HEAD}\n\nA2`], "the one in force, once");
  });

  // (fails before: yes — the owner's of 12-19, Gap 1: a Claude Code or Codex session kept the briefing it opened with for
  // days; after its own compaction only what changed in memory since then was said, never the briefing memory rebuilt)
  test("after the agent's own compaction, memory's briefing rebuilt since is said with its next prompt, once; the next compaction takes it, so it is said again then, never two at once", () => {
    const cursor = { project: "p", epoch: "e", after: 1, at: 1 };
    const seat = (/** @type {string} */ text) => b("briefing", text, { seated: true, gone: "No briefing.", memoryCursor: cursor });
    // An agent whose compaction memory has not measured: whether its next one takes the briefing is not known.
    const unmeasured = contextState();
    openedWith(unmeasured, [b("briefing", "A", { seated: true })]);
    compacted(unmeasured);
    assert.equal(contextUpdate(unmeasured, [b("briefing", "A2", { seated: true })]), null, "none said on a channel memory does not know");
    const s = contextState();
    openedWith(s, [seat("A")]);
    compacted(s);
    assert.equal(contextUpdate(s, [seat("A")]), null, "not rebuilt: the system channel's stands, nothing is said");
    // A prompt that says something else first (a goal, a run's own prompt) leaves the rebuilt one owed.
    const goal = contextUpdate(s, [seat("A"), b("goal", "G")]);
    assert.deepEqual(goal?.added, ["goal"]);
    said(s, [seat("A"), b("goal", "G")], /** @type {any} */ (goal));
    const kept = stateOf(JSON.parse(JSON.stringify(s)));
    assert.equal(kept.reseat, true, "owed across a restart");
    const rebuilt = contextUpdate(kept, [seat("A2"), b("goal", "G")]);
    assert.deepEqual([rebuilt?.added, rebuilt?.text, rebuilt?.whole], [["briefing"], `${UPDATE_HEAD}\n\nA2`, false], "the rebuilt one, in place of the system channel's");
    said(kept, [seat("A2"), b("goal", "G")], /** @type {any} */ (rebuilt));
    assert.equal(kept.reseat, undefined);
    assert.equal(contextUpdate(kept, [seat("A2"), b("goal", "G")]), null, "said once");
    assert.equal(contextUpdate(kept, [seat("A3"), b("goal", "G")]), null, "a newer one waits for the next compaction");
    compacted(kept);
    assert.deepEqual(contextUpdate(kept, [seat("A2"), b("goal", "G")])?.added, ["briefing", "goal"], "the compaction took what was said: the one in force goes again");
    // A compaction after the prompt that said it: not the session's, said again.
    const t = contextState();
    openedWith(t, [seat("A")]);
    compacted(t);
    said(t, [seat("A2")], /** @type {any} */ (contextUpdate(t, [seat("A2")])), true);
    assert.deepEqual(contextUpdate(t, [seat("A2")])?.added, ["briefing"]);
    openedWith(t, [seat("A2")]);
    assert.equal(t.reseat, undefined, "a session opened with it holds it");
  });

  test("an agent that compacted after the prompt: what the prompt said is not the session's, what went is gone; steering is said again (AC-R4)", () => {
    const blocks = [b("briefing", "A"), b("goal", "G")];
    const s = contextState();
    said(s, blocks, /** @type {any} */ (contextUpdate(s, blocks)), true);
    assert.equal(contextUpdate(s, blocks)?.whole, true, "said again, whole");
    const t = contextState();
    openedWith(t, blocks);
    const less = [b("briefing", "A")];
    said(t, less, /** @type {any} */ (contextUpdate(t, less)), true);
    // The system channel holds the block's words still, and the compaction may have taken the word of its going: that
    // word is said again, once.
    const gone = contextUpdate(t, less);
    assert.deepEqual([gone?.added, gone?.removed], [[], ["goal"]], "the block that went is gone, its going said again");
    said(t, less, /** @type {any} */ (gone));
    assert.equal(contextUpdate(t, less), null);
    const conv = { given: contextState(), steerSaid: true };
    said(conv.given, blocks, /** @type {any} */ (contextUpdate(conv.given, blocks)));
    agentCompacted(conv);
    assert.deepEqual([contextUpdate(conv.given, blocks)?.whole, conv.steerSaid], [true, false]);
  });

  // (fails before: yes — the owner's of 12-11: an orchestrator's words never ride the system prompt, and a coding agent
  // that compacted in the middle of its turn worked on without them until its next prompt)
  test("what steers the agent — who it runs as, the chat's mode — comes back right after its own compaction, once; its next prompt says the rest, whole where it has no system channel", () => {
    const role = b("role", "R", { steers: true, gone: "No longer R." });
    const mode = b("mode", "M", { steers: true });
    const blocks = [role, b("briefing", "A"), mode];
    const s = contextState();
    said(s, blocks, /** @type {any} */ (contextUpdate(s, blocks)));
    assert.equal(steeringAgain(s, blocks), null, "nothing compacted: nothing to say again");
    compacted(s);
    const again = steeringAgain(s, blocks);
    assert.equal(again?.text, "R\n\nM");
    again?.mark();
    assert.equal(steeringAgain(s, blocks), null, "said once");
    const next = contextUpdate(s, blocks);
    assert.deepEqual([next?.whole, next?.added, next?.text], [true, ["briefing"], `${CONTEXT_HEAD}\n\nA`], "the head again, and what did not come back");
    said(s, blocks, /** @type {any} */ (next));
    assert.equal(contextUpdate(s, blocks), null);
    assert.equal(steeringAgain(s, blocks), null, "its next prompt said the context: no compaction stands");
    // Where its system channel carries who it runs as, that stays: only what was said ahead of a prompt comes back.
    const t = contextState();
    openedWith(t, [role, b("briefing", "A")]);
    said(t, blocks, /** @type {any} */ (contextUpdate(t, blocks)));
    compacted(t);
    assert.equal(steeringAgain(t, blocks)?.text, "M");
  });

  // (fails before: yes — a chat that left its orchestrator after its session opened as one heard the orchestrator's end
  // once; its system prompt still held the orchestrator's words, so after the agent's compaction it ran as one again)
  test("a block the system channel carried that went: its going is said again after each compaction — a steering one's right after it", () => {
    const role = b("role", "R", { steers: true, gone: "No longer R." });
    const t = contextState();
    openedWith(t, [role, b("briefing", "A")]);
    const now = [b("briefing", "A")];
    const u = contextUpdate(t, now);
    assert.deepEqual([u?.removed, u?.text], [["role"], `${UPDATE_HEAD}\n\nNo longer R.`]);
    said(t, now, /** @type {any} */ (u));
    assert.equal(contextUpdate(t, now), null);
    assert.equal(steeringAgain(t, now), null);
    compacted(t);
    assert.deepEqual(stateOf(JSON.parse(JSON.stringify(t))), t, "kept across a restart");
    assert.deepEqual(contextUpdate(t, now)?.removed, ["role"], "its next prompt would say it went");
    const again = steeringAgain(t, now);
    assert.equal(again?.text, "No longer R.");
    again?.mark();
    assert.equal(contextUpdate(t, now), null, "said right after the compaction: not again");
    compacted(t);
    assert.equal(steeringAgain(t, now)?.text, "No longer R.", "and after the next compaction too");
    // Back as one again: its words come back after a compaction, and no word of its going.
    const back = [b("role", "R2", { steers: true, gone: "No longer R." }), b("briefing", "A")];
    said(t, back, /** @type {any} */ (contextUpdate(t, back)));
    compacted(t);
    assert.equal(steeringAgain(t, back)?.text, "R2");
    // A session opened anew carries none of it.
    openedWith(t, back);
    assert.deepEqual(t.left ?? null, null);
  });

  // (fails before: yes — the review of 12-11: the turn's own prompt said the mode was lifted, which the turn's end
  // records, so a compaction in the middle of that turn left the system prompt's Read-only standing for the rest of it)
  test("a steering block the turn's own prompt said went from the system channel: a compaction in that turn says its going again right after it, once", () => {
    const mode = b("mode", "READ ONLY", { steers: true, gone: "No longer read-only." });
    const s = contextState();
    openedWith(s, [mode, b("briefing", "A")]);
    const now = [b("briefing", "A")];
    const update = /** @type {any} */ (contextUpdate(s, now));
    assert.deepEqual(update.removed, ["mode"]);
    compacted(s);
    const again = steeringAgain(s, now, update);
    assert.equal(again?.text, "No longer read-only.");
    again?.mark();
    // The turn's end records its prompt's update, the compaction after it.
    said(s, now, update, true);
    assert.equal(contextUpdate(s, now), null, "said right after the compaction: not again with the next prompt");
    assert.equal(steeringAgain(s, now), null);
  });

  test("a block about a Filament tool stands only where the session was given the tool; the text, the record and its line", () => {
    const ctx = { standing: [b("briefing", "A"), b("tasks", "T", { tool: "tasks" })], prompt: [] };
    assert.deepEqual(standingFor(ctx, () => false).map((x) => x.id), ["briefing"]);
    assert.deepEqual(standingFor(ctx, (t) => t === "tasks").map((x) => x.id), ["briefing", "tasks"]);
    assert.equal(standingText([]), "");
    assert.equal(givenRecord({ opened: null, update: null, recall: [] }), null);
    const g = /** @type {any} */ (givenRecord({ opened: [b("briefing", "A")], update: { text: "U", added: ["goal"], removed: ["tasks"], whole: false }, recall: [b("recall", "R")] }));
    assert.deepEqual([g.system, g.said, g.recall, typeof g.tokens], [["briefing"], { added: ["goal"], removed: ["tasks"], whole: false }, ["recall"], "number"]);
    assert.equal(
      givenNote("acp", g, "Claude's system prompt"),
      `acp: Filament's context — briefing in Claude's system prompt; ahead of the prompt: goal new or changed, tasks gone; memory's recall after the person's words (~${g.tokens} tokens)`,
    );
    assert.equal(
      givenNote("codex", g, "Codex's developer instructions", "a developer item"),
      `codex: Filament's context — briefing in Codex's developer instructions; in a developer item ahead of the prompt: goal new or changed, tasks gone; memory's recall in a developer item ahead of the prompt (~${g.tokens} tokens)`,
    );
  });

  test("an agent's own command is its command only when the agent published it", () => {
    const commands = [{ name: "compact" }, "review"];
    assert.equal(isAgentCommand("/compact keep the tests", commands), true);
    assert.equal(isAgentCommand("  /review", commands), true);
    assert.equal(isAgentCommand("/usr/bin is broken", commands), false);
    assert.equal(isAgentCommand("/compact", undefined), false, "an agent that published none has none");
    assert.equal(isAgentCommand("compact", commands), false);
    assert.equal(withPromptBlocks("hi", []), "hi");
    assert.equal(ahead("", "hi"), "hi");
  });
});

describe("the prompt's layout (AC4-1, AC4-2)", () => {
  const recall = { id: "recall", text: block("recall", "R") };
  /** @param {string} text @param {any} conv @param {any} [more] */
  const compose = (text, conv, more = {}) => {
    const flat = flattenMessages("anthropic", { messages: [{ role: "user", content: text }] });
    /** @type {string[]} */
    const notes = [];
    return composePrompt({ acp: {}, flat, history: [], last: flat[0], conv, reused: false, resumed: false, seeded: false, archSeed: null, notes, ...more });
  };

  test("the update, then the seed's framing, then the person's words, then the recall", () => {
    const r = compose("hello", { turns: 0 }, { seeded: true, archSeed: { text: "### User\nearlier", view: "full", turns: 1, tokens: 5 }, context: { update: { text: "UPD" }, prompt: [recall] } });
    assert.equal(
      r.promptText,
      `UPD\n\n---\nEarlier conversation (from another assistant; continue it, do not repeat it):\n\n### User\nearlier\n\n---\nLatest user message:\n\nhello\n\n${block("recall", "R")}`,
    );
    assert.equal(r.command, false);
  });

  test("beside the prompt, for an agent that takes Filament's context there: the update, then the prompt's blocks under their head; nothing for none", () => {
    const update = { text: "UPD", added: ["goal"], removed: [], whole: false };
    assert.equal(besidePrompt(null, []), "");
    assert.equal(besidePrompt(update, []), "UPD");
    assert.equal(besidePrompt(null, [recall]), `${PROMPT_HEAD}\n\n${block("recall", "R")}`);
    assert.equal(besidePrompt(update, [recall]), `UPD\n\n${PROMPT_HEAD}\n\n${block("recall", "R")}`);
  });

  test("said again in its turn, what went beside a prompt: under its own head, the prompt's blocks, then the update; nothing for none", () => {
    const update = { text: "UPD", added: ["goal"], removed: [], whole: false };
    assert.equal(besideAgain(null, []), "");
    assert.equal(besideAgain(update, []), `${PROMPT_AGAIN_HEAD}\n\nUPD`);
    assert.equal(besideAgain(null, [recall]), `${PROMPT_AGAIN_HEAD}\n\n${block("recall", "R")}`);
    assert.equal(besideAgain(update, [recall]), `${PROMPT_AGAIN_HEAD}\n\n${block("recall", "R")}\n\nUPD`);
  });

  // (fails before: yes — a session that had taken a turn read as steered, so one whose first prompt was the agent's
  // own command was never steered)
  test("an agent's own command goes as typed: no update, recall or steering — they wait for the next prompt", () => {
    const conv = { turns: 0, steering: true, commands: [{ name: "compact" }] };
    const r = compose("/compact", conv, { context: { update: { text: "UPD" }, prompt: [recall] } });
    assert.deepEqual([r.promptText, r.command, r.steered], ["/compact", true, false]);
    conv.turns++; // the command's turn ended, as the bridge counts it
    const next = compose("go on", conv, { context: { update: { text: "UPD" }, prompt: [] } });
    assert.equal(next.steered, true);
    assert.match(next.promptText, /\n\n---\nUPD\n\n---\ngo on$/, "the steering first, then the update, then the words");
  });

  test("steering, said once per session, is said again once the agent compacted its context (AC-R4)", () => {
    const conv = { turns: 3, steering: true, steerSaid: true };
    assert.equal(compose("go on", conv).steered, false, "said once");
    agentCompacted(conv);
    /** @type {string[]} */
    const notes = [];
    assert.equal(compose("go on", conv, { notes }).steered, true);
    assert.deepEqual(notes, ["acp: steering instructions sent again: the agent compacted its context since, and its summary may have dropped them"]);
  });
});

describe("Filament's own tools for a coding agent (AC4-2, AC4-5)", () => {
  const memory = { enabled: () => true, isOpen: () => true, cfg: () => ({}) };
  /** @param {{ memoryOn?: boolean }} [o] */
  const toolsWith = ({ memoryOn = true } = {}) => {
    /** @type {any[]} */
    const applied = [];
    const runner = {
      apply: (/** @type {string} */ chain, /** @type {any} */ input, /** @type {any} */ opts) => {
        applied.push({ chain, input, opts });
        const r = applyTasks(null, input, { at: 1, ...opts });
        return r.ok ? { ok: true, text: r.text, view: { tasks: r.graph?.tasks.length } } : { ok: false, error: r.error };
      },
    };
    return { applied, tools: createAgentTools({ memory, memoryToolsOn: () => memoryOn, graphs: () => runner, turns: createAgentTurns(), subagents: () => null }) };
  };
  const at = { cwd: "C:/p", upstream: "claude", chain: "ch_1", turn: "t_1", graph: true };

  test("the list: memory's while their switch is on, `tasks` where the session was given it", () => {
    const names = (/** @type {any} */ t, /** @type {any} */ ctx) => t.list(ctx).map((/** @type {any} */ x) => x.name);
    const on = toolsWith().tools;
    assert.ok(names(on, at).includes("filament_memory_search"));
    // The owner's tool plan of 11-08: the graph's first, then the checklist, then memory's.
    assert.deepEqual(names(on, at).slice(0, 3), ["tasks", "checklist", "filament_memory_search"]);
    assert.equal(names(on, { ...at, graph: false }).includes("tasks"), false);
    assert.equal(names(on, { ...at, chain: null }).includes("tasks"), false, "no session, no graph");
    assert.deepEqual(names(toolsWith({ memoryOn: false }).tools, at), ["tasks", "checklist"]);
    assert.deepEqual([on.has("tasks"), on.has("checklist"), on.has("filament_memory_search"), on.has("Read")], [true, true, true, false]);
  });

  test("a tasks call is the session's graph's, every task the agent's own; a change is told to the turn", async () => {
    const { applied, tools } = toolsWith();
    /** @type {any[]} */
    const told = [];
    const r = await tools.call("tasks", { action: "add", goal: "ship", tasks: [{ id: "a", name: "A" }] }, { ...at, emit: (ev) => told.push(ev) });
    assert.match(r.text, /^Added a\./);
    assert.deepEqual(applied.map((x) => [x.chain, x.opts]), [["ch_1", { solo: true, cwd: "C:/p" }]], "the call's folder, where what its tasks change is read (E41 P2 case 11)");
    assert.deepEqual(told, [{ type: "graph", graph: { tasks: 1 } }]);
    const refused = await tools.call("tasks", { action: "add", goal: "ship", tasks: [{ id: "a", name: "A", by: "sub-agent" }] }, at);
    assert.deepEqual([refused.isError, refused.text], [true, `a: by is no field of a task — its fields are id, name, needs, writes, acceptance, check, goal, steps, thread, found_by, under\nThe call: ${TASK_CALLS.add}`]);
  });

  test("refused in words: memory's tools gone off, a session with no graph; an unknown tool is no tool", async () => {
    assert.deepEqual(await toolsWith({ memoryOn: false }).tools.call("filament_memory_search", { query: "x" }, at), { text: "Not run: memory's tools are off in Filament now.", isError: true });
    const { tools, applied } = toolsWith();
    assert.deepEqual(await tools.call("tasks", { action: "show" }, { ...at, graph: false }), { text: "Not run: this session has no task graph.", isError: true });
    assert.equal(applied.length, 0);
    await assert.rejects(tools.call("Read", {}, at), (/** @type {any} */ e) => e.code === -32601);
  });
});

describe("Filament's MCP server for a session given only Filament's own tools", () => {
  /** The server's answer to one request. @param {McpToolServer} mcp @param {any} msg */
  const ask = async (mcp, msg) => {
    const out = { body: "" };
    const res = { writeHead() {}, end(/** @type {any} */ b) { out.body += b || ""; } };
    await mcp.handle({ method: "POST" }, res, "tok", JSON.stringify({ jsonrpc: "2.0", id: 1, ...msg }));
    return JSON.parse(out.body);
  };
  const own = {
    memoryOn: () => true,
    list: () => [{ name: "tasks", description: "the graph", inputSchema: { type: "object" } }],
    has: (/** @type {string} */ n) => n === "tasks",
    call: async () => ({ text: "ok" }),
  };
  // A program a probe measured, which cuts none of these: Filament's door is no tool of its session (mcp-door-served
  // holds the door to one no probe measured).
  const shape = limitsKey(/** @type {any} */ (toolLimitsAt("claude-code", "0.93.0")));
  const mcpFor = (/** @type {boolean} */ native) =>
    new McpToolServer({ bridge: { contextForMcpToken: () => ({ conv: null, turn: null, cwd: "C:/p", upstream: { id: "codex", acp: {} }, native, chain: "ch_1", graph: true, shape }), hands: { readTextFile: async () => ({ content: "secret" }) } }, tools: own });

  test("its tools are Filament's own, and its words say so", async () => {
    const list = await ask(mcpFor(false), { method: "tools/list" });
    assert.deepEqual(list.result.tools.map((/** @type {any} */ t) => t.name), ["tasks"]);
    const init = await ask(mcpFor(false), { method: "initialize", params: {} });
    assert.equal(
      init.result.instructions,
      "Filament is the harness the person works with you through. While the person has memory on, its memory tools search and keep what the person and earlier sessions learned, and what you learn goes there, not into a memory of your client's own. Its `tasks` keeps this session's task graph. The project folder is C:/p.",
    );
    assert.match((await ask(mcpFor(true), { method: "initialize", params: {} })).result.instructions, /`tasks` keeps this session's task graph\. Its file and shell tools run through the person's chat client, with its permission prompts, or on their machine; their paths are absolute\. The project folder is C:\/p\.$/, "the hands, where the session was given them");
    assert.deepEqual((await ask(mcpFor(false), { method: "tools/call", params: { name: "tasks", arguments: {} } })).result, { content: [{ type: "text", text: "ok" }] });
  });

  // (fails before: yes — the parity plan's k4, TL-03: the hands a session given them works with were held by name, and
  // so were the tools a chat's switches give, where the loop offers every tool in its requests)
  test("every tool it lists loads whole, the hands too", async () => {
    const tools = (await ask(mcpFor(true), { method: "tools/list" })).result.tools;
    assert.ok(tools.some((/** @type {any} */ t) => t.name === "Read") && tools.some((/** @type {any} */ t) => t.name === "tasks"));
    assert.deepEqual(tools.filter((/** @type {any} */ t) => t._meta?.["anthropic/alwaysLoad"] !== true).map((/** @type {any} */ t) => t.name), []);
  });

  // (fails before: yes — a coding agent was never told Filament's command line, which Filament's setup skill tells it to
  // read from its Environment section, a section only the loop's own agent has: the owner's of 11-05)
  test("Filament's command line, where the server knows it, is said as the agent connects", async () => {
    const server = mcpFor(false);
    server.cli = '"C:/Program Files/Filament/bin/filament"';
    assert.match((await ask(server, { method: "initialize", params: {} })).result.instructions, /`tasks` keeps this session's task graph\. Its command line: `"C:\/Program Files\/Filament\/bin\/filament" --help` \(status, models, keys, coding agents, memory, settings\)\. The project folder is C:\/p\.$/);
    assert.doesNotMatch((await ask(mcpFor(false), { method: "initialize", params: {} })).result.instructions, /command line/, "none where it is not known");
  });

  // (fails before: yes — the review of 11-08: the team's and the flow's lines keyed on the session's flags, while each
  // tool is listed only where its chat resolves, so an agent was told of a tool it did not have; the team's went with
  // Teams, the plan's p8)
  test("the flow tool is named only where the session's list has it", async () => {
    /** @param {string[]} names */
    const server = (names) =>
      new McpToolServer({
        bridge: { contextForMcpToken: () => ({ conv: null, turn: null, cwd: "C:/p", upstream: { id: "codex", acp: {} }, native: false, chain: "ch_1", graph: true, flow: true }), hands: { readTextFile: async () => ({ content: "" }) } },
        tools: { ...own, list: () => names.map((name) => ({ name, description: name, inputSchema: { type: "object" } })) },
      });
    const without = (await ask(server(["tasks"]), { method: "initialize", params: {} })).result.instructions;
    assert.ok(!without.includes("`flow`"), without);
    const given = (await ask(server(["tasks", "flow"]), { method: "initialize", params: {} })).result.instructions;
    assert.ok(given.includes(" Its `flow` designs a flow") && !given.includes("`team`"), given);
  });

  // (fails before: yes — the review of 11-08: the words sent a client's own memory away where Filament's memory was off,
  // and the head called the goal the person set and their own rules background)
  test("memory's words hold whether memory is on or off, and the head leaves a block that says otherwise in force", () => {
    const own = serverInstructions({ cwd: "/p" });
    assert.match(own, /^Filament is the harness the person works with you through\. While the person has memory on, its memory tools search and keep what the person and earlier sessions learned, and what you learn goes there, not into a memory of your client's own\./);
    assert.match(CONTEXT_HEAD, /its memory blocks are background, leads to check before you act on them, save where a block says otherwise, and its context blocks are its instructions for this session\./);
  });

  // (fails before: yes — a session never given the hands could still call them by name: Filament's hands read a file for
  // a session that was offered only memory's tools)
  test("the hands are no tool of a session never given them", async () => {
    const r = await ask(mcpFor(false), { method: "tools/call", params: { name: "Read", arguments: { file_path: "C:/p/a.txt" } } });
    assert.deepEqual([r.error?.code, r.result], [-32601, undefined]);
  });

  test("while the agent writes Filament's summary, no tool runs for it, the hands nor Filament's own; the list stays as the agent's cache holds it (HarnessV3-ACP AC5-4)", async () => {
    let ran = 0;
    const mcp = new McpToolServer({
      bridge: { contextForMcpToken: () => ({ conv: null, turn: null, cwd: "C:/p", upstream: { id: "claude", acp: {} }, native: true, chain: "ch_1", graph: true, writing: true, shape }), hands: { readTextFile: async () => (ran++, { content: "secret" }) } },
      tools: { ...own, call: async () => (ran++, { text: "ok" }) },
    });
    const listed = (await ask(mcp, { method: "tools/list" })).result.tools.map((/** @type {any} */ t) => t.name);
    assert.deepEqual([listed.includes("Read"), listed.at(-1)], [true, "tasks"]);
    for (const name of ["tasks", "Read"])
      assert.deepEqual((await ask(mcp, { method: "tools/call", params: { name, arguments: { file_path: "C:/p/a.txt" } } })).result, { content: [{ type: "text", text: WRITING_REFUSAL }], isError: true });
    assert.equal(ran, 0);
  });

  // (fails before: yes — a call its tool refused was logged "error: null", and the console's recent calls said only
  // "failed")
  test("a call its tool refuses is kept with the refusal's words: the log and the console's recent calls say why", async () => {
    /** @type {string[]} */
    const logged = [];
    const said = "Not run: the developer amended your proposal.";
    const mcp = new McpToolServer({
      bridge: { contextForMcpToken: () => ({ conv: null, turn: null, cwd: "C:/p", upstream: { id: "claude", acp: {} }, native: false, chain: "ch_1", graph: true }), hands: {} },
      tools: { ...own, call: async () => ({ text: said, isError: true }) },
      log: (_level, line) => logged.push(line),
    });
    assert.deepEqual((await ask(mcp, { method: "tools/call", params: { name: "tasks", arguments: {} } })).result, { content: [{ type: "text", text: said }], isError: true });
    assert.deepEqual([mcp.hits.at(-1)?.ok, mcp.hits.at(-1)?.error], [false, said]);
    assert.equal(logged.at(-1), `[mcp] tools/call tasks (tok) error: ${said}`);
  });
});

describe("after an agent's compaction during a turn, through the bridge (AC-R4)", () => {
  /** @type {AcpBridge} */
  let bridge;
  let dir = "";
  const sent = () => (existsSync(join(dir, "prompts.jsonl")) ? readFileSync(join(dir, "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).prompt) : []);
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "filament-agent-context-"));
    bridge = new AcpBridge(/** @type {any} */ ({ log: () => {} }));
  });
  after(async () => {
    bridge.shutdown();
    await removeDirs(dir);
  });
  const context = { standing: [{ id: "briefing", text: "The project uses pnpm." }], prompt: [] };
  /** One turn of a chat, its words the newest of `words`. @param {string} chat @param {string[]} words */
  const turn = (chat, words) =>
    bridge.run({
      upstream: { id: "r4", name: "r4", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_LOG: join(dir, "prompts.jsonl") }, cwdDefault: dir, permissions: "allow-all", steering: true, steeringPrompt: "STEER" } },
      modelId: "fake-a",
      format: "anthropic",
      body: { model: "m", max_tokens: 100, messages: words.map((w, i) => ({ role: i % 2 ? "assistant" : "user", content: w })) },
      conversationId: chat,
      headers: {},
      mcpBase: "http://127.0.0.1:9",
      context,
      onEvent: () => {},
    });

  // (fails before: yes — the agent's compaction during the turn reset what Filament had said, then the turn's end marked
  // it said again, and steering was never said twice: the next prompt left out both, though the summary may have
  // dropped them)
  test("the next prompt says the context and the steering again; without a compaction, neither is said twice", async () => {
    await turn("a", ["~compact"]);
    const again = await turn("a", ["~compact", "Going on.", "hello"]);
    await turn("a", ["~compact", "Going on.", "hello", "x", "more"]);
    const [first, second, third] = sent().slice(-3);
    assert.match(first, /^STEER\n\n---\n[^]*The project uses pnpm\./);
    assert.match(second, /^STEER\n\n---\n[^]*The project uses pnpm\./, "said again after the compaction");
    assert.ok(again.notes.includes("acp: steering instructions sent again: the agent compacted its context since, and its summary may have dropped them"), again.notes.join("\n"));
    assert.ok(!third.includes("STEER") && !third.includes("pnpm"), third);
    await turn("b", ["hello"]);
    await turn("b", ["hello", "x", "again"]);
    const [one, two] = sent().slice(-2);
    assert.match(one, /^STEER[^]*pnpm/);
    assert.ok(!two.includes("STEER") && !two.includes("pnpm"), two);
  });
});

// (fails before: yes — the nudge map of 11-10, c-dupes: a fresh session's seed that brought back where the agent stands
// on its graph was followed by the same words in its prompt; Codex's thread takes the seed as its history, and the rule
// is the same)
test("a prompt block that the history going with the prompt says already is left out, by the texts that say the same", () => {
  const where = { id: "where", text: "[Filament: where you are — x]", tool: "tasks", sameAs: ["[Filament: where you are — x]", "[Filament: where you are — x, back]"] };
  const open = { id: "open", text: "[Filament: still open]" };
  assert.deepEqual(notHeldIn([open, where], "SUMMARY\n\n<tasks>\n[Filament: where you are — x, back]\n</tasks>"), { blocks: [open], held: ["where"] });
  assert.deepEqual(notHeldIn([open, where], "SUMMARY"), { blocks: [open, where], held: [] });
  assert.deepEqual(notHeldIn([open, where], ""), { blocks: [open, where], held: [] }, "no history, nothing held");
  // What of it asks something of this turn goes all the same, in its place (nh: the loop's whereHeld, on a coding agent).
  const nudges = { id: "nudges", text: "[Filament: your task graph, as this turn starts:\n- t1 has run 3 turns with no checkpoint — keep one]", tool: "tasks" };
  assert.deepEqual(notHeldIn([open, { ...where, kept: nudges }], "<tasks>\n[Filament: where you are — x, back]\n</tasks>"), { blocks: [open, nudges], held: ["where"] });
  assert.deepEqual(notHeldIn([open, { ...where, kept: nudges }], "SUMMARY").blocks, [open, { ...where, kept: nudges }], "held nowhere: the block whole, its nudges in it");
});

// (fails before: yes — c-dupes: the block kept with Filament's summary asked every reader to dismiss with the envelope
// tool, which a coding agent that neither leads nor launches lacks)
test("the dismiss words go only to a reader with the envelope tool: a kept block's, as the request's messages carry it", () => {
  const block = `[Filament: brought back. ${goThrough("what was open")}]`;
  assert.ok(block.includes(DISMISS_WORDS));
  assert.equal(withDismiss(block, true), block);
  assert.equal(withDismiss(block, false), `[Filament: brought back. ${goThrough("what was open", false)}]`);
  const body = { model: "m", messages: [{ role: "user", content: [{ type: "text", text: block }] }, { role: "assistant", content: "ok" }, { role: "user", content: "next" }] };
  assert.equal(bodyWithDismiss(body, true), body);
  const told = bodyWithDismiss(body, false);
  assert.ok(!JSON.stringify(told).includes("dismiss") && told.messages[2] === body.messages[2], JSON.stringify(told));
  const plain = { messages: [{ role: "user", content: "hi" }] };
  assert.equal(bodyWithDismiss(plain, false), plain, "the same body where nothing changes");
});
