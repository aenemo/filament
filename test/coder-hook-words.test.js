// @ts-check
// Filament's words arrive as Filament's (k3): where Claude's session runs Filament's hooks, what Filament says while it
// works — a note of Filament's own, its words at a call, its frame on the person's words — goes with the hook after its
// next call (PostToolUse's `additionalContext`), or, as its turn would end, with its Stop hook's block, whose reason its
// model reads before it goes on. Queued as a prompt, Claude's model reads words as the person's message; the person's
// own words still go so. Claude-shaped fake: fixtures/fake-acp-agent.mjs `~queue`, which runs the hooks its session's
// settings give after each step and as its turn would end.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { peekShellExits, tellLater } from "../src/adapters/tools/hands.js";
import { FAKE_ACP_AGENT, parseSse, startApp } from "./helpers/app.js";
import { callsIn, hookedIn, queuedIn } from "./helpers/fake-calls.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

describe("Filament's words reach Claude with its hooks (k3)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-hook-words-"));
  const folder = join(root, "project");
  /** A folder whose Claude settings keep its hooks out (`disableAllHooks`). */
  const held = join(root, "held");
  const calls = join(root, "calls.jsonl");
  const gates = join(root, "gates");
  before(async () => {
    mkdirSync(folder);
    mkdirSync(gates);
    mkdirSync(join(held, ".claude"), { recursive: true });
    writeFileSync(join(held, ".claude", "settings.json"), JSON.stringify({ disableAllHooks: true }));
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CLAUDE: "1", FAKE_ACP_CALLS: calls, FAKE_ACP_QUEUE_GATE: gates };
        cfg.upstreams = [{ id: "cc", name: "cc", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env, cwdDefault: folder, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** A harness session on Claude, in `cwd`. */
  const session = async (cwd = folder) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model: "cc/fake-a", preset: "plain" } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** `~queue`'s gates shut: each test's steps wait for their own. */
  const fresh = () => {
    removeTreeSync(gates);
    mkdirSync(gates);
  };
  /** Lets a `~queue` turn's step (`q1`, `q2`), its result (`end`) or its failure (`fail`) come. @param {string} g */
  const open = (g) => writeFileSync(join(gates, g), "");
  /** A harness turn, as the page sends one. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** Until the run's call `id` has begun, or ended. @param {string} runId @param {string} id @param {"tool-start" | "tool-end"} type */
  const reached = (runId, id, type) => until(async () => (await runEvents(runId)).some((e) => e.type === type && e.id === id) || null, `${id}'s ${type}`);
  /** Filament's note into the run, as Filament sends one: its id. @param {string} runId @param {string} text */
  const filamentSays = async (runId, text) => {
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text, from: "filament" } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).message.id);
  };
  /** The reply's words. @param {Response} res */
  const words = async (res) => {
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    return said;
  };
  /** The turn's record's notes, once written. @param {string} runId */
  const notesOf = async (runId) => {
    const rec = await until(async () => {
      const x = await shim.record(runId);
      return x?.acp?.run ? x : null;
    }, "the turn's record");
    return [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  };
  /** The chat's newest turn as Filament's copy of the conversation keeps it. @param {string} id */
  const lastTurn = async (id) => /** @type {any} */ (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript?work=1`)).json()).turns.at(-1);
  /** A message's blocks of a type. @param {any} m @param {string} type @returns {any[]} */
  const blocks = (m, type) => (Array.isArray(m?.content) ? m.content.filter((/** @type {any} */ b) => b?.type === type) : []);
  /** Where the fake's logs stand now. */
  const mark = () => ({ q: queuedIn(calls).length, h: hookedIn(calls).length, c: callsIn(calls).length });
  /** Whether the run says `type` of the note. @param {any[]} evs @param {string} type @param {string} id */
  const says = (evs, type, id) => evs.some((e) => e.type === type && e.ids?.includes(id));

  // (fails before: yes — Filament's note went queued, as a prompt, which Claude's model reads as the person's message)
  test("Filament's note while Claude works goes with its hook after its next call, never queued as the person's words, and is read once that answer reached it", async () => {
    fresh();
    const id = await session();
    const from = mark();
    const t = await turn(id, "~queue");
    await reached(t.runId, "q1", "tool-start");
    const note = await filamentSays(t.runId, "The build on main went red.");
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    for (const g of ["q1", "q2", "end"]) open(g);
    await words(t.res);
    assert.deepEqual(hookedIn(calls).slice(from.h), ["The build on main went red."]);
    assert.deepEqual(queuedIn(calls).slice(from.q), [], "nothing queued");
    const posted = callsIn(calls).slice(from.c).filter((c) => c.method === "hook");
    assert.deepEqual(posted.map((c) => c.event), ["PostToolUse", "PostToolUse", "Stop"], "a hook after each step and as its turn would end");
    assert.equal(posted[1].answer, "{}", "said once");
    const evs = await runEvents(t.runId);
    assert.ok(says(evs, "steer-read", note), JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
    assert.ok(!says(evs, "steer-unread", note));
    assert.ok((await notesOf(t.runId)).includes("acp: a note of Filament's went to cc with its next hook"));
    // Its stream never says what a hook gave it: Filament's copy keeps the words beside q1's result, where its model read
    // them, once.
    const work = (await lastTurn(id)).work;
    const q1 = work.find((/** @type {any} */ m) => m.role === "user" && blocks(m, "tool_result").some((b) => b.tool_use_id === "q1"));
    assert.deepEqual(blocks(q1, "text").map((b) => b.text), ["The build on main went red."], JSON.stringify(work));
    assert.equal(work.flatMap((/** @type {any} */ m) => blocks(m, "text")).filter((b) => b.text === "The build on main went red.").length, 1);
  });

  // (fails before: yes — t-hook-cap: Claude Code shows past 10,000 characters of a hook's added context only its first
  // 2 KB, the whole in a file under its own config folder)
  test("Filament's words past what one answer of Claude's hook after a call carries whole go in pieces, each whole, with its next hooks: every word once", async () => {
    fresh();
    const id = await session();
    const from = mark();
    const t = await turn(id, "~queue");
    await reached(t.runId, "q1", "tool-start");
    const long = Array.from({ length: 300 }, (_, i) => `R${String(i).padStart(3, "0")} a line of the report — ${"w".repeat(50)}`).join("\n");
    const note = await filamentSays(t.runId, long);
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    for (const g of ["q1", "q2", "end"]) open(g);
    await words(t.res);
    const posted = callsIn(calls).slice(from.c).filter((c) => c.method === "hook");
    /** What each hook's answer said. */
    const said = posted.map((c) => {
      const a = JSON.parse(c.answer);
      return { event: c.event, text: String(a?.hookSpecificOutput?.additionalContext ?? a?.reason ?? "") };
    });
    const after = said.filter((s) => s.event === "PostToolUse");
    assert.deepEqual(after.map((s) => !!s.text), [true, true], "both of its hooks after a call carry a piece");
    for (const s of after) assert.ok(Buffer.byteLength(s.text, "utf8") <= 9000, `${Buffer.byteLength(s.text, "utf8")} bytes`);
    const stops = said.filter((s) => s.event === "Stop" && s.text);
    assert.equal(stops.length, 1, "the rest whole as its turn would end: Claude takes a stop's reason whole");
    const lines = said.map((s) => s.text).join("\n").match(/^R\d{3} /gm) || [];
    assert.equal(lines.length, 300, "every line");
    assert.equal(new Set(lines).size, 300, "once");
    assert.match(after[0].text, /\[Filament: the rest of these words comes with your next step\.\]$/);
    assert.match(after[1].text, /^\[Filament: the rest of the words from your last step\.\]/);
    // Filament's copy keeps what its model read, every line once.
    const kept = (await lastTurn(id)).work.flatMap((/** @type {any} */ m) => blocks(m, "text").map((b) => b.text)).join("\n").match(/^R\d{3} /gm) || [];
    assert.deepEqual([kept.length, new Set(kept).size], [300, 300]);
    assert.ok((await notesOf(t.runId)).some((n) => /^acp: Filament's words to cc ran past what one answer of its PostToolUse hook carries whole \(\d+ bytes, 9000 at most\): the rest went with its next hook$/.test(n)));
  });

  // (fails before: yes — words that came after Claude's last call went queued, and ran as a prompt of their own after its
  // turn's answer: a cycle of its own, read as the person's)
  test("what is still owed as Claude would end its turn keeps it going: its Stop hook blocks with Filament's words, and the turn ends at the next", async () => {
    fresh();
    const id = await session();
    const from = mark();
    const t = await turn(id, "~queue");
    open("q1");
    open("q2");
    await reached(t.runId, "q2", "tool-end");
    const note = await filamentSays(t.runId, "A sub-agent's report came in.");
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    open("end");
    assert.match(await words(t.res), /done noted $/, "its model went on with them, then ended");
    const stops = callsIn(calls).slice(from.c).filter((c) => c.method === "hook" && c.event === "Stop");
    assert.deepEqual(stops.map((c) => JSON.parse(c.answer)), [{ decision: "block", reason: "A sub-agent's report came in." }, {}]);
    assert.deepEqual(queuedIn(calls).slice(from.q), [], "nothing queued");
    assert.ok(says(await runEvents(t.runId), "steer-read", note));
    // Filament's copy keeps the block's words after what its model had said as it would end, as their own message.
    const all = (await lastTurn(id)).work;
    const at = all.findIndex((/** @type {any} */ m) => m.role === "user" && blocks(m, "text").some((b) => b.text === "A sub-agent's report came in."));
    assert.ok(at > 0 && all[at - 1].role === "assistant" && blocks(all[at - 1], "text").some((b) => /done/.test(b.text)), JSON.stringify(all));
  });

  // (fails before: yes — k3's TE-02: the person's objection that came as Claude wrote its last reply waited for a call
  // that never came, and went as the next message once the turn had ended — a turn of its own, nothing saying it came late)
  test("the person's objection as Claude writes its last reply goes queued as theirs, marked as come after that reply, as its turn would end: its turn goes on with it", async () => {
    fresh();
    const id = await session();
    const from = mark();
    const t = await turn(id, "~queue");
    open("q1");
    open("q2");
    await reached(t.runId, "q2", "tool-end");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "veto", text: "no, keep the old name" } });
    assert.equal(r.status, 200, await r.clone().text());
    const veto = String((await r.json()).message.id);
    open("end");
    assert.match(await words(t.res), /done next:\(objection, arrived after your reply\) no, keep the old name $/, "its turn went on with them, as its next prompt");
    assert.deepEqual(queuedIn(calls).slice(from.q), ["(objection, arrived after your reply) no, keep the old name"], "queued as the person's, never in Filament's block");
    const stops = callsIn(calls).slice(from.c).filter((c) => c.method === "hook" && c.event === "Stop");
    assert.deepEqual(stops.map((c) => JSON.parse(c.answer)), [{}, {}], "its turn's, and the one its next prompt's cycle ends with");
    const evs = await runEvents(t.runId);
    assert.ok(evs.some((e) => e.type === "steer-read" && e.ids?.includes(veto) && e.after === true), JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
    assert.ok(!says(evs, "steer-unread", veto), "nothing left for the next message");
    const notes = await notesOf(t.runId);
    assert.ok(notes.includes("acp: the developer objected as cc wrote its last reply — queued as their words, which its turn goes on with"), notes.join("\n"));
    assert.ok(notes.includes("acp: a message sent while cc worked was queued and ran as its next prompt: its turn had ended first"), notes.join("\n"));
  });

  // (fails before: yes — the review of TE-02, sa_0b27351a: the objection went queued, into the turn, ahead of the note
  // typed before it, which waited for a call that never came and went as the next message after it)
  test("an objection as Claude writes its last reply never goes ahead of words of theirs that still wait: both go as the next message, in the order sent", async () => {
    fresh();
    const id = await session();
    const from = mark();
    const t = await turn(id, "~queue");
    open("q1");
    open("q2");
    await reached(t.runId, "q2", "tool-end");
    /** @param {"note" | "veto"} kind @param {string} text */
    const sends = async (kind, text) => {
      const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind, text } });
      assert.equal(r.status, 200, await r.clone().text());
      return String((await r.json()).message.id);
    };
    const note = await sends("note", "Also fix the docs.");
    const veto = await sends("veto", "no, keep the old name");
    open("end");
    await words(t.res);
    assert.deepEqual(queuedIn(calls).slice(from.q), [], "nothing queued: the note waits for a call that never came");
    const unread = (await runEvents(t.runId)).filter((e) => e.type === "steer-unread");
    assert.deepEqual(unread.flatMap((e) => e.ids), [note, veto], "both for the next message, in the order sent");
    assert.ok(!(await notesOf(t.runId)).some((n) => n.startsWith("acp: the developer objected as cc wrote its last reply")));
  });

  // (fails before: yes — the review of TE-02, sa_0b27351a: the objection's frame, which task of its own it came during,
  // was never said; queued with its words, its model would read Filament's line as the person's)
  test("the late objection's frame goes with the Stop hook its next prompt's cycle ends with, once: queued, its words are the person's alone", async () => {
    fresh();
    const id = await session();
    const graphs = /** @type {any} */ (shim.app).graphs;
    graphs.apply(id, { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer" }] }, { crew: "agent" });
    graphs.apply(id, { action: "start", ids: ["t1"] }, { crew: "agent" });
    // Told already that t1 runs with nothing at work on it (TE-07, coder-nudges.test.js): its Stop hook says the frame alone.
    graphs.idleAtEndSaid(id, ["t1"]);
    const from = mark();
    const t = await turn(id, "~queue");
    open("q1");
    open("q2");
    await reached(t.runId, "q2", "tool-end");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "veto", text: "no, keep the old name" } });
    assert.equal(r.status, 200, await r.clone().text());
    open("end");
    assert.match(await words(t.res), /done next:\(objection, arrived after your reply\) no, keep the old name noted $/, "its model went on with the frame, then ended");
    assert.deepEqual(queuedIn(calls).slice(from.q), ["(objection, arrived after your reply) no, keep the old name"]);
    const stops = callsIn(calls).slice(from.c).filter((c) => c.method === "hook" && c.event === "Stop").map((c) => JSON.parse(c.answer));
    assert.equal(stops.length, 3, JSON.stringify(stops));
    assert.deepEqual([stops[0], stops[2]], [{}, {}], "its turn's Stop takes nothing; the frame is said once");
    assert.equal(stops[1].decision, "block");
    assert.ok(stops[1].reason.startsWith('[Filament: this came while you are on t1 "Write the lexer".'), stops[1].reason);
  });

  // (fails before: yes — Filament's frame on the person's words rode them in one queued prompt, so Claude's model read
  // Filament's words as the person's)
  test("the person's words go queued, as theirs; Filament's frame on them goes after, with the hook after its next call", async () => {
    fresh();
    const id = await session();
    const graphs = /** @type {any} */ (shim.app).graphs;
    graphs.apply(id, { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer" }] }, { crew: "agent" });
    graphs.apply(id, { action: "start", ids: ["t1"] }, { crew: "agent" });
    // Told already that t1 runs with nothing at work on it (TE-07, coder-nudges.test.js): its hooks say the frame alone.
    graphs.idleAtEndSaid(id, ["t1"]);
    const from = mark();
    const t = await turn(id, "~queue");
    await reached(t.runId, "q1", "tool-start");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "note", text: "Also fix the docs.", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    open("q1");
    await until(() => queuedIn(calls).slice(from.q).length || null, "the person's words, queued");
    open("q2");
    open("end");
    await words(t.res);
    assert.deepEqual(queuedIn(calls).slice(from.q), ["Also fix the docs."], "the person's words alone");
    const hooked = hookedIn(calls).slice(from.h);
    assert.equal(hooked.length, 1, hooked.join("\n----\n"));
    assert.ok(hooked[0].startsWith('[Filament: this came while you are on t1 "Write the lexer".'), hooked[0]);
    // The frame goes once the words went in: never with the hook of the step they were queued during.
    const posted = callsIn(calls).slice(from.c).filter((c) => c.method === "hook");
    assert.equal(posted[0].answer, "{}", "q1's hook: the words were not yet taken");
    // (fails before: yes — Filament's copy kept only what Claude's stream says, and a hook's words it never says) The
    // copy keeps the frame where its model read it, once, after the person's words.
    const said = (await lastTurn(id)).work.flatMap((/** @type {any} */ m) => (m.role === "user" ? blocks(m, "text").map((b) => b.text) : []));
    assert.deepEqual(said, ["Also fix the docs.", hooked[0]]);
  });

  // (fails before: no — held: a turn that fails before any hook takes Filament's note hands it back, unread)
  test("a turn that fails before a hook took Filament's note leaves it unread, for the next message", async () => {
    fresh();
    const id = await session();
    const t = await turn(id, "~queue");
    await reached(t.runId, "q1", "tool-start");
    const note = await filamentSays(t.runId, "The deploy finished.");
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    open("fail");
    await words(t.res);
    const evs = await runEvents(t.runId);
    assert.ok(says(evs, "steer-unread", note) && !says(evs, "steer-read", note), JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
    assert.ok((await notesOf(t.runId)).includes("acp: cc's turn ended before a hook of its took a note of Filament's; it goes as the next message"));
  });

  // (fails before: yes — k3's MT-06: a background command's end reached a coding agent only once its turn had ended, as
  // a turn of its own)
  test("the chat's own background news goes with the hook after its next call, told once; what comes after its last call takes no Stop: it wakes the chat once the turn has ended, as the loop's does", async () => {
    fresh();
    const id = await session();
    const owner = { session: id, agent: null };
    const from = mark();
    const t = await turn(id, "~queue");
    await reached(t.runId, "q1", "tool-start");
    const line = "[Filament: background shell bg_h1 (npm run build) exited with code 0 — all of its output was read.]";
    tellLater(owner, { id: "bg_h1", command: "npm run build", code: 0, text: line });
    open("q1");
    open("q2");
    await reached(t.runId, "q2", "tool-end");
    tellLater(owner, { id: "bg_h2", command: "npm test", code: 1, text: "[Filament: background shell bg_h2 (npm test) exited with code 1 — all of its output was read.]" });
    open("end");
    await words(t.res);
    assert.deepEqual(hookedIn(calls).slice(from.h), [line]);
    const posted = callsIn(calls).slice(from.c).filter((c) => c.method === "hook");
    assert.deepEqual(posted.map((c) => [c.event, c.answer === "{}"]), [["PostToolUse", false], ["PostToolUse", true], ["Stop", true]], "q1's hook alone carried it");
    assert.deepEqual(queuedIn(calls).slice(from.q), [], "nothing queued");
    const evs = await runEvents(t.runId);
    assert.deepEqual(evs.filter((e) => e.type === "shell-exit").map((e) => e.shells.map((/** @type {any} */ s) => s.id)), [["bg_h1"]], "drawn on the run");
    assert.ok((await notesOf(t.runId)).includes("acp: 1 background shell exit told to cc with its next hook"));
    // The end that came after its last call wakes the chat, with a turn of its own.
    const woke = await until(async () => {
      const turns = /** @type {any[]} */ ((await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json()).turns || []);
      return turns.length >= 2 && turns[1].final ? turns[1] : null;
    }, "the chat woken for the end", { timeoutMs: 20_000 });
    assert.ok(JSON.stringify(woke.user).includes("background shell bg_h2 (npm test) exited with code 1"), JSON.stringify(woke.user));
    assert.ok(!JSON.stringify(woke.user).includes("bg_h1"), "what its hook told is not told again");
  });

  // (fails before: yes — the review of MT-06: a Stop that kept the turn going with Filament's words left the news behind,
  // to wake the chat for a turn of its own after)
  test("where its Stop keeps it going with Filament's words anyway, the chat's background news rides that block too, as the loop's boundary tells it", async () => {
    fresh();
    const id = await session();
    const owner = { session: id, agent: null };
    const from = mark();
    const t = await turn(id, "~queue");
    open("q1");
    open("q2");
    await reached(t.runId, "q2", "tool-end");
    const note = await filamentSays(t.runId, "A sub-agent's report came in.");
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    const line = "[Filament: background shell bg_h3 (npm run lint) exited with code 0 — all of its output was read.]";
    tellLater(owner, { id: "bg_h3", command: "npm run lint", code: 0, text: line });
    open("end");
    await words(t.res);
    const stops = callsIn(calls).slice(from.c).filter((c) => c.method === "hook" && c.event === "Stop");
    assert.deepEqual(stops.map((c) => JSON.parse(c.answer)), [{ decision: "block", reason: `${line}\n\nA sub-agent's report came in.` }, {}]);
    assert.deepEqual(peekShellExits(owner), [], "told");
    await new Promise((r) => setTimeout(r, 500));
    const turns = /** @type {any[]} */ ((await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json()).turns || []);
    assert.equal(turns.length, 1, "no turn of its own after");
  });

  // (fails before: yes — k3's MT-08: a subfolder's instruction files never reached a coding agent)
  test("a subfolder's instruction files go with the hook after its next call as its work first reaches there, once while its session holds them; its compaction lets go of them", async () => {
    fresh();
    mkdirSync(join(folder, "ui"), { recursive: true });
    writeFileSync(join(folder, "ui", "AGENTS.md"), "UI-RULES: use the kit's buttons.\n");
    writeFileSync(join(folder, "ui", "CLAUDE.md"), "UI-CLAUDE: Claude reads this one itself.\n");
    writeFileSync(join(folder, "ui", "app.js"), "export const app = 1;\n");
    writeFileSync(join(folder, "ui", "nav.js"), "export const nav = 1;\n");
    // A rule of Claude Code's kind for the UI's files alone (n5): told as its work first reaches one.
    mkdirSync(join(folder, ".claude", "rules"), { recursive: true });
    writeFileSync(join(folder, ".claude", "rules", "ui.md"), "---\npaths: ui/*.js\n---\nUI-RULE: no inline styles.\n");
    const id = await session();
    /** A turn that reads `file`, then takes its two steps. @param {string} prompt */
    const step = async (prompt) => {
      fresh();
      const from = mark();
      const t = await turn(id, `${prompt} ~queue`);
      for (const g of ["q1", "q2", "end"]) open(g);
      await words(t.res);
      return { from, runId: t.runId };
    };
    const first = await step("~readslashed ui/app.js");
    const hooked = hookedIn(calls).slice(first.from.h);
    assert.equal(hooked.length, 1, hooked.join("\n----\n"));
    assert.ok(hooked[0].startsWith('<folder-instructions file="ui/AGENTS.md">\nTold as you read ui/app.js: these hold for your work in ui and the folders below it, beside the project\'s instructions.\n\nUI-RULES: use the kit\'s buttons.\n</folder-instructions>'), hooked[0]);
    // This fake is no program the catalogue knows, so none of the files is its own: it is given the CLAUDE.md there too,
    // which Claude Code reads itself (instructions.js `ownReads` `below`, agent-instructions.test.js).
    assert.ok(hooked[0].includes('<folder-instructions file="ui/CLAUDE.md">'), hooked[0]);
    assert.ok(hooked[0].includes('<folder-instructions file=".claude/rules/ui.md">\nTold as you read ui/app.js: this rule holds for your work on the files that match ui/*.js, beside the project\'s instructions.\n\nUI-RULE: no inline styles.\n</folder-instructions>'), hooked[0]);
    assert.deepEqual(queuedIn(calls).slice(first.from.q), [], "nothing queued");
    assert.ok((await notesOf(first.runId)).includes("acp: ui/AGENTS.md (as it read ui/app.js), ui/CLAUDE.md (as it read ui/app.js), .claude/rules/ui.md (as it read ui/app.js) told to cc with its next hook"));
    const told = (await runEvents(first.runId)).filter((e) => e.type === "instructions-told");
    assert.deepEqual(told.map((e) => e.files.map((/** @type {any} */ f) => [f.file, f.as, f.how])), [[["ui/AGENTS.md", "ui/app.js", "read"], ["ui/CLAUDE.md", "ui/app.js", "read"], [".claude/rules/ui.md", "ui/app.js", "read"]]], "drawn on the run, as the loop's");
    // Its session holds it: another file there tells it nothing.
    const again = await step("~readslashed ui/nav.js");
    assert.deepEqual(hookedIn(calls).slice(again.from.h), [], "told once while its session holds it");
    // Its own compaction may have taken it: told again as its work reaches there.
    const after = await step("~compactthen ~readslashed ui/nav.js");
    assert.ok(hookedIn(calls).slice(after.from.h).some((w) => w.startsWith('<folder-instructions file="ui/AGENTS.md">\nTold as you read ui/nav.js')), hookedIn(calls).slice(after.from.h).join("\n----\n"));
    removeTreeSync(join(folder, ".claude"));
  });

  // (fails before: yes — k3's MT-07: a file it read that the person changed was named only at its next turn's start)
  test("a file it read that someone else changed goes with the hook after its next call, by its name, once", async () => {
    fresh();
    writeFileSync(join(folder, "notes.txt"), "one\n");
    const id = await session();
    const from = mark();
    const t = await turn(id, "~readslashed notes.txt ~queue");
    await reached(t.runId, "q1", "tool-start");
    // Filament has the file as it read it (its read's end, taken without blocking), then the person edits it.
    await /** @type {any} */ (shim.app).sightingsTaken(id);
    writeFileSync(join(folder, "notes.txt"), "one\ntwo, the person's\n");
    for (const g of ["q1", "q2", "end"]) open(g);
    await words(t.res);
    const note = "Note: a file you read changed since — the developer, a formatter or a command made the change. It was made on purpose: take it into account, and don't undo it unless asked. Read it again before you rely on what you read of it:\n- notes.txt: 1 line added.";
    assert.deepEqual(hookedIn(calls).slice(from.h), [note]);
    const posted = callsIn(calls).slice(from.c).filter((c) => c.method === "hook");
    assert.deepEqual(posted.map((c) => [c.event, c.answer === "{}"]), [["PostToolUse", false], ["PostToolUse", true], ["Stop", true]], "q1's hook alone carried it");
    assert.deepEqual(queuedIn(calls).slice(from.q), [], "nothing queued");
    assert.ok((await notesOf(t.runId)).includes("acp: files cc read changed since — told with its next hook"));
  });

  // (fails before: yes — Filament looked at the file again at the read's end, after its hook had, and took the person's
  // change made between them for what the agent read: the change was never told)
  test("a file it read that someone changed between its read's hook and its end goes with the hook after its next call", async () => {
    fresh();
    writeFileSync(join(folder, "between.txt"), "one\n");
    const id = await session();
    const from = mark();
    const t = await turn(id, "~ownread between.txt ~theirchange ~queue");
    for (const g of ["q1", "q2", "end"]) open(g);
    await words(t.res);
    const note = "Note: a file you read changed since — the developer, a formatter or a command made the change. It was made on purpose: take it into account, and don't undo it unless asked. Read it again before you rely on what you read of it:\n- between.txt: 1 line added.";
    assert.deepEqual(hookedIn(calls).slice(from.h), [note]);
    const posted = callsIn(calls).slice(from.c).filter((c) => c.method === "hook");
    assert.deepEqual(posted.map((c) => [c.event, c.answer === "{}"]), [["PostToolUse", true], ["PostToolUse", false], ["PostToolUse", true], ["Stop", true]], "q1's hook alone carried it");
  });

  // (fails before: yes — its own edit's hook comes ahead of the edit's end, so the file it wrote looked changed by someone else)
  test("a file it read and then wrote itself is no one else's change: the hook after its own edit names nothing", async () => {
    fresh();
    writeFileSync(join(folder, "mine.txt"), "one\n");
    const id = await session();
    const from = mark();
    const t = await turn(id, "~readslashed mine.txt ~qedit mine.txt ~queue");
    await reached(t.runId, "q1", "tool-start");
    await /** @type {any} */ (shim.app).sightingsTaken(id);
    for (const g of ["q1", "q2", "end"]) open(g);
    await words(t.res);
    assert.equal(readFileSync(join(folder, "mine.txt"), "utf8"), "one\na line of its own\n", "its edit wrote it");
    assert.deepEqual(hookedIn(calls).slice(from.h), [], "nothing said of its own write");
  });

  // (fails before: no — held: a file it wrote is seen again at the call's end, so what a hook of Claude Code's own
  // made of the write beside Filament's is the call's, as it was)
  test("a formatter's rewrite of the file it edited, beside Filament's hook, is the call's own: nothing said", async () => {
    fresh();
    writeFileSync(join(folder, "formatted.txt"), "one\n");
    const id = await session();
    const from = mark();
    const t = await turn(id, "~readslashed formatted.txt ~qedit formatted.txt ~theirchange ~queue");
    for (const g of ["q1", "q2", "end"]) open(g);
    await words(t.res);
    assert.equal(readFileSync(join(folder, "formatted.txt"), "utf8"), "one\na line of its own\na line of its formatter's\n", "its edit, then its formatter, wrote it");
    assert.deepEqual(hookedIn(calls).slice(from.h), [], "nothing said of its own write");
  });

  // (fails before: no — held: where the person's own Claude settings keep its hooks out, Filament's words go as before)
  test("where the person's Claude settings keep its hooks out, Filament's note goes queued", async () => {
    fresh();
    const id = await session(held);
    const from = mark();
    const t = await turn(id, "~queue");
    await reached(t.runId, "q1", "tool-start");
    await filamentSays(t.runId, "The build on main went red.");
    open("q1");
    await until(() => queuedIn(calls).slice(from.q).length || null, "the note, queued");
    open("q2");
    open("end");
    await words(t.res);
    assert.deepEqual(queuedIn(calls).slice(from.q), ["The build on main went red."]);
    assert.deepEqual(hookedIn(calls).slice(from.h), []);
    assert.equal(callsIn(calls).slice(from.c).filter((c) => c.method === "hook").length, 0, "no hook runs");
  });
});
