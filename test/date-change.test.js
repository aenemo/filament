// @ts-check
// The date changed since the session began (core/date-words.js, n3; the parity contract's TS-13): the loop's Environment
// section states the day its session began and never moves, so a session that runs past midnight is told the new day
// once — at a turn's start where the turn keeps what its start says, else on a step's results —, on the newest message
// only, never in the system prompt, as Claude Code tells its own model.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATE_MARK, dateHeardIn, dateToSay, dateWords } from "../src/core/date-words.js";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { PROMPT } from "../src/app/agent/prompt.js";
import { UPDATE_HEAD } from "../src/adapters/agents/context.js";
import { agentOwnContext } from "../src/core/catalogues.js";
import { clockOf } from "../src/app/agent/environment.js";
import { startApp, fakeUpstream, anthropicReply, FIXTURES } from "./helpers/app.js";
import { NODE } from "./helpers/runtime.js";

const FAKE_ACP = join(FIXTURES, "fake-acp-agent.mjs");

const MONDAY = { weekday: "Monday", date: "2026-01-05" };
const TUESDAY = { weekday: "Tuesday", date: "2026-01-06" };
const WEDNESDAY = { weekday: "Wednesday", date: "2026-01-07" };
/** How many times the note stands in `v`. @param {any} v */
const notes = (v) => JSON.stringify(v).split(DATE_MARK).length - 1;
/** Messages without their cache marks, which move from request to request. @param {any} v */
const bare = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x)));

test("the words: the newest note's day, only a note whole; owed where today is another day than the one last told", () => {
  const note = dateWords(TUESDAY);
  assert.ok(note.includes(DATE_MARK) && note.includes("Tuesday 2026-01-06"));
  const said = [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "text", text: note }] }, { role: "assistant", content: [{ type: "text", text: "Hello." }] }];
  assert.equal(dateHeardIn(said), "2026-01-06");
  // The newest of two.
  assert.equal(dateHeardIn([...said, { role: "user", content: [{ type: "tool_result", tool_use_id: "r1", content: "ok" }, { type: "text", text: dateWords(WEDNESDAY) }] }]), "2026-01-07");
  // Quoted inside other words, pasted as a string, or said by the assistant: not Filament's note.
  assert.equal(dateHeardIn([{ role: "user", content: [{ type: "text", text: `he said ${note}` }] }]), "");
  assert.equal(dateHeardIn([{ role: "user", content: note }]), "");
  assert.equal(dateHeardIn([{ role: "assistant", content: [{ type: "text", text: note }] }]), "");
  // Owed: today against the newest note, else the day the prompt states.
  assert.equal(dateToSay([], "2026-01-05", MONDAY), "");
  assert.equal(dateToSay([], "2026-01-05", TUESDAY), note);
  assert.equal(dateToSay(said, "2026-01-05", TUESDAY), "", "told already");
  assert.equal(dateToSay(said, "2026-01-05", WEDNESDAY), dateWords(WEDNESDAY), "another day since");
  // (fails before: yes — the review of n3: an older note outweighed a capture taken again since, which states today)
  assert.equal(dateToSay(said, "2026-01-07", WEDNESDAY), "", "the later of the note and the prompt's own day");
  // A prompt that states no day: never.
  assert.equal(dateToSay([], "", TUESDAY), "");
});

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const answer = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 10, output_tokens: 5 } }, id: null });
const sink = { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } };

/**
 * A turn whose model reads a file each step for `steps` steps, then ends: the requests it sent, and what its start said
 * on its message (`saidAt`). `dayAt(n)`: today as the nth request goes out.
 * @param {{ steps: number, dayAt: (n: number) => { weekday: string, date: string }, keeps?: boolean, startedOn?: string, messages?: any[] }} o
 */
const scripted = async ({ steps, dayAt, keeps = false, startedOn = MONDAY.date, messages = [{ role: "user", content: "look around" }] }) => {
  /** @type {any[]} */
  const bodies = [];
  /** @type {string[]} */
  const kept = [];
  let n = 0;
  const out = await runAgentTurn(/** @type {import("../src/app/agent/loop.js").LoopArgs} */ ({
    model: "m",
    messages,
    system: "s",
    tools: toolSetFor({ delegateRead: false }),
    modeNow: () => "edit",
    startedOn,
    today: () => dayAt(n + 1),
    root: tmpdir(),
    readerModel: "",
    maxTokens: 100,
    call: async ({ body }) => {
      bodies.push(structuredClone(body));
      n++;
      return n <= steps ? answer([toolUse(`r${n}`, "read", { path: "a.txt" })]) : answer([{ type: "text", text: "Done." }]);
    },
    costOf: () => 0,
    runHand: async (/** @type {string} */ name) => `${name} ran`,
    delegateRead: null,
    mailbox: { read: () => [] },
    permissions: null,
    tree: null,
    onEvent: () => {},
    previewChars: 0,
    sink,
    signal: null,
    resume: null,
    saidAt: keeps ? (/** @type {string} */ _where, /** @type {string} */ text) => void kept.push(text) : null,
  }));
  assert.equal(out.status, "done");
  return { bodies, kept, notes: out.notes, said: (/** @type {any} */ body) => notes(body.messages.at(-1)) };
};

// (fails before: yes — n3: the native loop's prompt said the day its session began and nothing told it another had come;
// Claude Code tells its own model)
test("a day that turns mid-turn is told once, on that step's results; a day that stays is told nothing", async () => {
  // The day turns while the 2nd step runs: its results, on the 3rd request, say it.
  const turned = await scripted({ steps: 4, dayAt: (n) => (n >= 3 ? TUESDAY : MONDAY) });
  assert.deepEqual(turned.bodies.map(turned.said), [0, 0, 1, 0, 0]);
  assert.ok(JSON.stringify(turned.bodies[2].messages.at(-1)).includes(dateWords(TUESDAY)));
  assert.equal(notes(turned.bodies.at(-1).messages), 1, "said once in the turn");
  assert.ok(turned.notes.some((x) => /the date changed since the agent was last told it — told on round 2's results/.test(x)), turned.notes.join("\n"));
  // Never in the system prompt, and everything before the newest message as the request before sent it.
  assert.equal(notes(turned.bodies.map((b) => b.system)), 0);
  assert.deepEqual(bare(turned.bodies[3].messages.slice(0, turned.bodies[2].messages.length)), bare(turned.bodies[2].messages));
  const same = await scripted({ steps: 4, dayAt: () => MONDAY });
  assert.deepEqual(same.bodies.map(same.said), [0, 0, 0, 0, 0]);
  // A prompt that states no day: never told.
  const none = await scripted({ steps: 2, dayAt: () => TUESDAY, startedOn: "" });
  assert.deepEqual(none.bodies.map(none.said), [0, 0, 0]);
});

test("a turn that begins on a later day says it at its start where it keeps what its start says, else on its first step's results", async () => {
  const kept = await scripted({ steps: 2, dayAt: () => TUESDAY, keeps: true });
  assert.deepEqual(kept.bodies.map(kept.said), [1, 0, 0], "on the person's message");
  assert.deepEqual(kept.bodies.map((b) => notes(b.messages)), [1, 1, 1], "which every request carries as sent, and not again at a step's end");
  assert.deepEqual(kept.kept, [dateWords(TUESDAY)], "kept with the turn");
  assert.ok(kept.notes.includes("agent: the date changed since the agent was last told it — told with the turn's first request"), kept.notes.join("\n"));
  const unkept = await scripted({ steps: 2, dayAt: () => TUESDAY });
  assert.deepEqual(unkept.bodies.map(unkept.said), [0, 1, 0]);
  // A request whose history told the day already says nothing.
  const told = await scripted({
    steps: 1,
    dayAt: () => TUESDAY,
    keeps: true,
    messages: [{ role: "user", content: [{ type: "text", text: "one" }, { type: "text", text: dateWords(TUESDAY) }] }, { role: "assistant", content: [{ type: "text", text: "Ok." }] }, { role: "user", content: "two" }],
  });
  assert.deepEqual(told.bodies.map((b) => notes(b.messages)), [1, 1]);
  assert.deepEqual(told.kept, []);
});

describe("the date changed, end to end on a native session", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  /** Today, as the test's clock states it: the fixed environment's day to begin with. */
  let day = MONDAY;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-date-change-"));
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      keep: true,
      overrides: { today: () => day },
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    for (const dir of [shim.dataDir, root]) {
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
  const create = async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
    if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
    return shim.record(r.headers.get("x-filament-request-id"));
  };
  const reply = (/** @type {any[]} */ blocks, stop = "end_turn") => anthropicReply("", { model: "brain-model", stop, blocks, usage: { input_tokens: 30, output_tokens: 7 } });
  /** The main requests' bodies, in order. */
  const bodies = () => up.received.map((c) => /** @type {any} */ (c.body)).filter((b) => !JSON.stringify(b?.system ?? "").includes(PROMPT.subagentRole));

  // (fails before: yes — the session's prompt said the day it began, and no turn after midnight was told another)
  test("a turn on a later day is told it once, kept as sent; the next turn is not told again; never in the system prompt", async () => {
    day = MONDAY;
    const id = await create();
    brain = () => reply([{ type: "text", text: "Noted." }]);
    up.reset();
    await turn(id, "one");
    const first = bodies().at(-1);
    assert.equal(notes(first.messages), 0, "the day the prompt states");
    assert.match(JSON.stringify(first.system), /2026-01-05/);
    day = TUESDAY;
    up.reset();
    const rec = await turn(id, "two");
    assert.ok(rec.changes.includes("agent: the date changed since the agent was last told it — told with the turn's first request"), rec.changes.join("\n"));
    const second = bodies().at(-1);
    assert.equal(notes(second.messages), 1);
    assert.ok(JSON.stringify(second.messages.at(-1)).includes(dateWords(TUESDAY)), "on the newest message");
    assert.deepEqual(second.system, first.system, "the system prompt as the provider cached it");
    up.reset();
    await turn(id, "three");
    const third = bodies().at(-1);
    assert.equal(notes(third.messages), 1, "not said again");
    assert.deepEqual(bare(third.messages.slice(0, second.messages.length)), bare(second.messages), "the history as it was sent (its cache marks aside)");
  });

  // (fails before: yes — the same, for a day that turns while a turn works)
  test("a day that turns while a turn works is told on that step's results, and the next turn finds it there", async () => {
    day = MONDAY;
    const id = await create();
    let round = 0;
    brain = () => {
      round++;
      if (round === 1) {
        day = TUESDAY;
        return reply([toolUse("b1", "bash", { command: "echo hi" })], "tool_use");
      }
      return reply([{ type: "text", text: "Done." }]);
    };
    up.reset();
    const rec = await turn(id, "work past midnight");
    assert.ok(rec.changes.some((c) => /the date changed since the agent was last told it — told on round 1's results/.test(c)), rec.changes.join("\n"));
    const mid = bodies().at(-1);
    assert.equal(notes(mid.messages.at(-1)), 1, "on the step's results");
    brain = () => reply([{ type: "text", text: "Ok." }]);
    up.reset();
    const after = await turn(id, "next");
    const next = bodies().at(-1);
    assert.equal(notes(next.messages), 1, "the next turn's history holds it");
    assert.equal(notes(next.messages.at(-1)), 0, "not said again at its start");
    assert.ok(!after.changes.some((/** @type {string} */ c) => /the date changed/.test(c)), after.changes.join("\n"));
  });
});

// (fails before: yes — s4r-ts13: a coding agent whose own program never tells its model the day changed heard the day its
// chat's environment was captured, turn after turn, past midnight)
describe("the date changed, on a coding agent whose own program never says it", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** The prompts the plain agent was sent, each its text. */
  let log = "";
  let day = MONDAY;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-date-coder-"));
    log = join(root, "prompts.jsonl");
    shim = await startApp({
      memory: true,
      overrides: { today: () => day },
      configure: (cfg) => {
        cfg.upstreams = [{ id: "plainacp", name: "plainacp", type: "acp", acp: { command: NODE, args: [FAKE_ACP], env: { FAKE_ACP_LOG: log }, cwdDefault: root, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "plainacp/*", upstream: "plainacp", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  });
  /** The prompt the agent was sent with the person's `words`, whole. @param {string} words */
  const sentWith = (words) => {
    const all = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    const hit = all.filter((p) => p.text === words);
    assert.equal(hit.length, 1, all.map((p) => p.prompt).join("\n----\n"));
    return String(hit[0].prompt);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
    return shim.record(r.headers.get("x-filament-request-id"));
  };

  test("the first turn on a later day says it ahead of the prompt, after the environment its capture states; the next turn not again; another day again", async () => {
    day = MONDAY;
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "plainacp/fake", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    await turn(id, "one");
    const one = sentWith("one");
    assert.match(one, /# Environment\n[^]*2026-01-05/, "the environment as captured");
    assert.equal(notes(one), 0, "its day is the capture's");
    day = TUESDAY;
    const rec = await turn(id, "two");
    const two = sentWith("two");
    assert.ok(two.startsWith(`${UPDATE_HEAD}\n\n${dateWords(TUESDAY)}\n\n`), two);
    assert.equal(notes(two), 1);
    assert.ok(rec.changes.some((/** @type {string} */ c) => /Filament's context — ahead of the prompt: date new or changed/.test(c)), rec.changes.join("\n"));
    await turn(id, "three");
    assert.equal(notes(sentWith("three")), 0, "said once");
    day = WEDNESDAY;
    await turn(id, "four");
    assert.ok(sentWith("four").startsWith(`${UPDATE_HEAD}\n\n${dateWords(WEDNESDAY)}\n\n`), "another day: said again");
  });

  // (fails before: yes — Copilot CLI, whose own program puts the time beside each of the person's messages, was told
  // the day by Filament too, as an agent no probe saw)
  test("the catalogue: Claude Code, Codex, Antigravity and Copilot CLI tell their own models the day; Cursor's CLI, its SDK, Grok Build, GLM Agent and any other agent are told it by Filament", () => {
    const of = (/** @type {string} */ command, type = "acp") => agentOwnContext({ type, acp: { command } }).dateChange;
    assert.deepEqual(
      [of("claude-agent-acp"), of("codex", "codex"), of("agy"), of("copilot"), of("agent"), of("agent", "cursor-sdk"), of("grok"), of("glm-acp-agent"), of("my-agent")],
      [true, true, true, true, false, false, false, false, false],
    );
  });
});

// (fails before: yes — server.js's name for a test's call clock shadowed environment.js `clockOf`, which today's day is
// read by: every turn of a coding agent Filament tells the day failed "clockOf is not a function" where no test fixed it)
describe("the day by this machine's clock, where no test fixes it", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  let log = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-date-machine-"));
    log = join(root, "prompts.jsonl");
    shim = await startApp({
      memory: true,
      environment: null,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "plainacp", name: "plainacp", type: "acp", acp: { command: NODE, args: [FAKE_ACP], env: { FAKE_ACP_LOG: log }, cwdDefault: root, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "plainacp/*", upstream: "plainacp", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  });

  test("a coding agent's turns run, its prompt's environment stating today by this machine's clock, and no note of another day", async () => {
    const days = [clockOf(new Date()).date];
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "plainacp/fake", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    for (const content of ["one", "two"]) {
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
      assert.equal(r.status, 200, await r.text());
    }
    days.push(clockOf(new Date()).date);
    const sent = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const one = String(sent.find((p) => p.text === "one")?.prompt);
    assert.ok(days.some((d) => one.includes(d)), `today, ${days.join(" or ")}, in its environment: ${one.slice(0, 400)}`);
    if (days[0] === days[1]) assert.equal(notes(sent.find((p) => p.text === "two")?.prompt), 0, "the day its environment states is today's");
  });
});

// (fails before: no — a guard the review of n3 asked for: a chat whose turns memory does not keep must still be told the
// day once, not at every turn after it, nor never)
describe("the date changed, on a chat with memory off", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  let day = MONDAY;
  let round = 0;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-date-client-"));
    // Each turn: one command, then its answer.
    up = await fakeUpstream(async () =>
      ++round % 2 ? anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [toolUse(`b${round}`, "bash", { command: "echo hi" })] }) : anthropicReply("Done.", { model: "brain-model" }),
    );
    shim = await startApp({
      overrides: { today: () => day },
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    for (const dir of [shim.dataDir, root]) {
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  test("told once, with the first turn on the later day, kept; the turns after are told nothing until another day", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    /** One turn: the requests it sent, and its record's notes. @param {string} words */
    const send = async (words) => {
      up.reset();
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: words, stream: false } });
      assert.equal(r.status, 200, await r.clone().text());
      return up.received.map((c) => /** @type {any} */ (c.body));
    };
    /** The note in each request's newest message, and in its whole history. @param {any[]} sent */
    const counts = (sent) => sent.map((b) => [notes(b.messages.at(-1)), notes(b.messages)]);
    assert.deepEqual(counts(await send("one")), [[0, 0], [0, 0]]);
    day = TUESDAY;
    assert.deepEqual(counts(await send("two")), [[1, 1], [0, 1]], "with the turn's first request, and kept");
    assert.deepEqual(counts(await send("three")), [[0, 1], [0, 1]], "the history holds it: not told again");
    day = WEDNESDAY;
    assert.deepEqual(counts(await send("four")), [[1, 2], [0, 2]], "another day: told again, once");
  });
});
