// @ts-check
// The person's own session hooks and the language server's errors reach Claude as the loop's reach its own model (k8):
// their prompt-submit and session-start hooks before its turn, their pre-tool and post-tool hooks on its calls — by the
// tool's and input's names Filament gives them —, their turn-end hooks as it would end, and the errors the chat's
// language server finds in a file it wrote, with the hook after its call or its next. Claude-shaped fake:
// fixtures/fake-acp-agent.mjs `~queue`, `~qedit` and `~editnative`, which run the hooks its session's settings give.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, parseSse, startApp } from "./helpers/app.js";
import { callsIn, hookedIn, queuedIn } from "./helpers/fake-calls.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const FIXTURES = join(import.meta.dirname, "fixtures");
const HOOK_JS = join(FIXTURES, "hook.mjs");
/** The test hook, its words after it. @param {string} args */
const hook = (args) => `node "${HOOK_JS}" ${args}`;
/** The chat's language server: the test's own, which finds an error on each line that says ERROR:. @param {...string} more  its arguments */
const lspOf = (...more) => ({ servers: [{ name: "fake", command: NODE, args: [join(FIXTURES, "fake-lsp.mjs"), ...more], extensionToLanguage: { ".js": "javascript" } }] });
const BAD = "bad(); // ERROR: bad is not defined\n";

describe("the person's hooks and the language server's errors reach Claude (k8)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-own-hooks-"));
  const folder = join(root, "project");
  const calls = join(root, "calls.jsonl");
  const prompts = join(root, "prompts.jsonl");
  const gates = join(root, "gates");
  /** Where a cycle of Claude's own waits for its turn (`~hookopen`, the fake's FAKE_ACP_WAKE_GATE). */
  const wakeGates = join(root, "wake-gates");
  before(async () => {
    mkdirSync(folder);
    mkdirSync(gates);
    mkdirSync(wakeGates);
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CLAUDE: "1", FAKE_ACP_CALLS: calls, FAKE_ACP_LOG: prompts, FAKE_ACP_QUEUE_GATE: gates };
        const acp = (/** @type {Record<string, string>} */ more) => ({ command: NODE, args: [FAKE_ACP_AGENT], env: { ...env, ...more }, cwdDefault: folder, permissions: "allow-all", hints: false });
        cfg.upstreams = [
          { id: "cc", name: "cc", type: "acp", acp: acp({}) },
          // A Claude whose calls go first to its hook before them, as Claude Code's do where its session gives one.
          { id: "cp", name: "cp", type: "acp", acp: acp({ FAKE_ACP_PRE_HOOK: "1" }) },
          // So, its cycles of its own waiting where the test says.
          { id: "cw", name: "cw", type: "acp", acp: acp({ FAKE_ACP_PRE_HOOK: "1", FAKE_ACP_WAKE_GATE: wakeGates }) },
        ];
        cfg.routes = [
          { match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true },
          { match: "cp/*", upstream: "cp", upstreamModel: "{1}", enabled: true },
          { match: "cw/*", upstream: "cw", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** A harness session on Claude with these settings. @param {any} settings @param {string} [model] */
  const session = async (settings, model = "cc/fake-a") => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model, preset: "plain", settings } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** `~queue`'s gates shut: each test's steps wait for their own. */
  const fresh = () => {
    removeTreeSync(gates);
    mkdirSync(gates);
  };
  /** Lets a `~queue` turn's step (`q1`, `q2`) or its result (`end`) come. @param {string[]} g */
  const open = (...g) => g.forEach((x) => writeFileSync(join(gates, x), ""));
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
  /** The prompts the fake was sent, their words. @returns {string[]} */
  const promptsSent = () => (existsSync(prompts) ? readFileSync(prompts, "utf8").trim().split("\n").filter(Boolean).map((l) => String(JSON.parse(l).text)) : []);
  /** The hooks Claude ran, as the fake logged them. @param {number} from */
  const hooksRan = (from) => callsIn(calls).slice(from).filter((c) => c.method === "hook");
  /** Where the fake's logs stand now. */
  const mark = () => ({ h: hookedIn(calls).length, c: callsIn(calls).length, q: queuedIn(calls).length, p: promptsSent().length });

  // (fails before: yes — no person's hook ran for a coding agent's turn: dispatch goes to acp-turn.js, never turn.js)
  test("a prompt-submit hook's words go in Claude's prompt after the person's, that prompt alone; one that blocks refuses the message, Claude not called", async () => {
    const said = hook("exit 0 the build is green");
    const id = await session({ hooks: [{ on: "prompt-submit", command: said }] });
    const from = mark();
    const t = await turn(id, "hello there");
    await words(t.res);
    const sent = promptsSent().slice(from.p);
    assert.equal(sent.length, 1);
    const at = sent[0].indexOf("hello there");
    assert.ok(at >= 0 && sent[0].indexOf(`[prompt-submit hook \`${said}\`]\nthe build is green`) > at, sent[0]);
    // Its next turn hears what the hook says then, not again what it said before.
    const t2 = await turn(id, "and again");
    await words(t2.res);
    assert.equal(promptsSent().slice(from.p)[1].split("[prompt-submit hook ").length, 2, "said once in that prompt");

    const refusing = hook("block not on a Friday");
    const no = await session({ hooks: [{ on: "prompt-submit", command: refusing }] });
    const before = mark();
    const r = await turn(no, "deploy it");
    assert.equal(await words(r.res), `The prompt-submit hook \`${refusing}\` refused this message: not on a Friday. Nothing ran.`);
    assert.deepEqual(promptsSent().slice(before.p), [], "Claude was not called");
    // (fails before: yes — the review of k8, sa_34d56a19: the hook's run event opened a run no end closed, listed as
    // running for ever)
    const listed = (await (await shim.api("/api/runs")).json()).runs.filter((/** @type {any} */ x) => x.id === r.runId);
    assert.ok(listed.every((/** @type {any} */ x) => x.status !== "running"), JSON.stringify(listed));
    // A turn Filament answered by itself runs no agent: its record holds the note, and no run of the agent's.
    const note = "acp: refused — a prompt-submit hook refused the message; cc was not called";
    await until(async () => {
      const x = await shim.record(r.runId);
      return [...(x?.changes || []), ...(x?.priorChanges || [])].includes(note) || null;
    }, "the refusal's note on the record");
  });

  // (fails before: yes — no session-start hook ran for a coding agent's chat)
  test("a session-start hook that blocks refuses the chat's first turn in the loop's words, Claude not called", async () => {
    const refusing = hook("block this folder is archived");
    const id = await session({ hooks: [{ on: "session-start", command: refusing }] });
    const from = mark();
    const r = await turn(id, "hello");
    assert.equal(await words(r.res), `The session-start hook \`${refusing}\` blocked this session: this folder is archived. Nothing ran.`);
    assert.deepEqual(promptsSent().slice(from.p), []);
  });

  // (fails before: yes — MT-17: the person's post-tool hooks never ran on a coding agent's calls)
  test("a post-tool hook sees Claude's call by Filament's names for its tool and input, and what it says goes with the hook after that call", async () => {
    fresh();
    const seen = join(root, "post-seen.jsonl");
    const cmd = hook(`record "${seen}" note`);
    const id = await session({ hooks: [{ on: "post-tool", tool: "bash", command: cmd }] });
    const from = mark();
    const t = await turn(id, "~queue");
    open("q1", "q2", "end");
    await words(t.res);
    assert.deepEqual(hookedIn(calls).slice(from.h), [`[hook ${cmd}: saw post-tool of bash]`, `[hook ${cmd}: saw post-tool of bash]`]);
    const ran = readFileSync(seen, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(ran.map((e) => [e.event, e.tool, e.input?.command, e.ok]), [["post-tool", "bash", "q1", true], ["post-tool", "bash", "q2", true]]);
    assert.deepEqual(queuedIn(calls).slice(from.q), [], "nothing queued");
    const evs = await runEvents(t.runId);
    assert.equal(evs.filter((e) => e.type === "hook" && e.on === "post-tool").length, 2, "drawn on the run as the loop's");
  });

  // (fails before: yes — MT-17: a call with no hook of its own after it — a Read here — ran no post-tool hook at all; then,
  // the parity stage's: Claude's next hooks came before the hook had run, and its words came after the turn had ended)
  test("a call whose end came with no hook after it has its post-tool hooks run at its end, Claude's next hook waiting for what they say", async () => {
    fresh();
    writeFileSync(join(folder, "seed.txt"), "seed\n");
    // Claude's next steps come at once: its hook after q1, and its Stop, before the hook's program has started.
    const cmd = hook("note");
    const id = await session({ hooks: [{ on: "post-tool", tool: "read", command: cmd }] });
    const from = mark();
    open("q1", "q2", "end");
    const t = await turn(id, "~readslashed seed.txt ~queue");
    await words(t.res);
    assert.deepEqual(hookedIn(calls).slice(from.h), [`[hook ${cmd}: saw post-tool of read]`], "with q1's hook, once");
    assert.ok((await notesOf(t.runId)).includes("acp: what the post-tool hooks said of cc's Read call went with its next hook — the call had none after it"));
  });

  // (fails before: yes — no pre-tool hook of the person's ran before a coding agent's call)
  test("a pre-tool hook that blocks refuses Claude's call in the loop's words", async () => {
    fresh();
    const cmd = hook("block not on main");
    const id = await session({ hooks: [{ on: "pre-tool", tool: "bash", command: cmd }] }, "cp/fake-a");
    const from = mark();
    const t = await turn(id, "~queue");
    open("end");
    await words(t.res);
    const pre = hooksRan(from.c).filter((c) => c.event === "PreToolUse").map((c) => JSON.parse(c.answer).hookSpecificOutput);
    const refusal = `Not run: the pre-tool hook \`${cmd}\` blocked Bash — not on main. Take that into account before proposing it again.`;
    assert.deepEqual(pre, [
      { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: refusal },
      { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: refusal },
    ]);
  });

  /** The chat's turns as the page reads them. @param {string} id */
  const transcript = async (id) => (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
  /**
   * A cycle of Claude's own after the chat's `~wake-perm ~hookopen` turn, its call held until its turn runs: `live`, that
   * turn running; `open`, its call let come; `ended`, the chat once that turn is over. @param {string} id
   */
  const cycle = (id) => ({
    live: () => until(async () => (await transcript(id)).live?.own ? (await transcript(id)).live : null, "the cycle's own turn running"),
    open: () => {
      const conv = [.../** @type {any} */ (shim.app).acp.convs.values()].find((/** @type {any} */ c) => c.chain === id);
      writeFileSync(join(wakeGates, String(conv.sessionId)), "");
    },
    ended: () =>
      until(async () => {
        const x = await transcript(id);
        return x.turns.length >= 2 && x.turns.every((/** @type {any} */ u) => u.final) && !x.live ? x : null;
      }, "the cycle's turn ended", { timeoutMs: 30_000 }),
  });

  // (fails before: yes — a cycle of Claude's own steered with no hooks of the person's: its turn ran none on its call)
  test("a cycle of Claude's own runs the person's hooks on its call once, as a turn of theirs does", async () => {
    const seen = join(root, "cycle-seen.jsonl");
    const cmd = hook(`record "${seen}" note`);
    const id = await session({ hooks: [{ on: "pre-tool", tool: "bash", command: cmd }, { on: "post-tool", tool: "bash", command: cmd }] }, "cw/fake-a");
    await words((await turn(id, "~wake-perm ~hookopen please")).res);
    const own = cycle(id);
    await own.live();
    own.open();
    const tr = await own.ended();
    const ran = readFileSync(seen, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(ran.map((e) => [e.event, e.tool, e.input?.command]), [["pre-tool", "bash", "npm test"], ["post-tool", "bash", "npm test"]]);
    // (fails before: yes — the post-tool hooks run at the end of a call with no hook after it ran on past the turn's end,
    // their event after the run's end)
    const evs = (await runEvents(String(tr.turns[1].requestIds.at(-1)))).map((e) => (e.type === "hook" ? `hook ${e.on}` : e.type)).filter((t) => t.startsWith("hook") || t === "run-end");
    assert.deepEqual(evs, ["hook pre-tool", "hook post-tool", "run-end"], "drawn on the cycle's run, before its end");
  });

  // (fails before: yes — a cycle of Claude's own steered with no veto: the objection was refused at the mailbox, and its
  // call ran)
  test("the person's objection refuses a call of a cycle of Claude's own in their words, as in a turn of theirs", async () => {
    const id = await session({}, "cw/fake-a");
    await words((await turn(id, "~wake-perm ~hookopen please")).res);
    const own = cycle(id);
    const live = await own.live();
    const from = mark();
    const r = await shim.api(`/api/runs/${encodeURIComponent(live.requestId)}/steer`, { method: "POST", body: { kind: "veto", text: "not the tests now", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    own.open();
    const tr = await own.ended();
    const pre = hooksRan(from.c).filter((c) => c.event === "PreToolUse").map((c) => JSON.parse(c.answer).hookSpecificOutput);
    assert.deepEqual(pre, [{ hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: 'Not run: the developer objected before it ran — "not the tests now". Weigh that before proposing it again.' }]);
    const said = (tr.turns[1].final?.content || []).map((/** @type {any} */ b) => b.text || "").join("");
    assert.equal(said, "The tests pass. Told: hook-deny.");
  });

  // (fails before: yes — the review of k8, sa_34d56a19: a call the pre-tool hook refused ended failed with no hook after
  // it, and its post-tool hooks ran at its end on a command that never ran)
  test("a call the turn refused runs no post-tool hook, as the loop's refusal runs none", async () => {
    fresh();
    const ran = join(root, "post-refused.jsonl");
    const id = await session({ hooks: [{ on: "pre-tool", tool: "bash", command: hook("block not on main") }, { on: "post-tool", tool: "bash", command: hook(`record "${ran}" note`) }] }, "cp/fake-a");
    const from = mark();
    open("end");
    const t = await turn(id, "~queue");
    await words(t.res);
    await notesOf(t.runId);
    assert.ok(!existsSync(ran), "no post-tool hook ran");
    assert.deepEqual(hookedIn(calls).slice(from.h), [], "nothing said after the refusals");
  });

  // (fails before: yes — TE-06: the person's turn-end hooks never ran as a coding agent's turn would end)
  test("a turn-end hook that blocks keeps Claude's turn going with its words, by its Stop hook, once a turn", async () => {
    fresh();
    const cmd = hook("block run the tests first");
    const id = await session({ hooks: [{ on: "turn-end", command: cmd }] });
    const from = mark();
    const t = await turn(id, "~queue");
    open("q1", "q2", "end");
    assert.match(await words(t.res), /done noted $/, "its model went on with them, then ended");
    const stops = hooksRan(from.c).filter((c) => c.event === "Stop").map((c) => JSON.parse(c.answer));
    assert.deepEqual(stops, [{ decision: "block", reason: `[Filament turn-end hook \`${cmd}\` → block, exit 0]\nrun the tests first` }, {}], "once a turn: a hook that never passes cannot spin it");
    assert.deepEqual(queuedIn(calls).slice(from.q), [], "never a prompt of its own");
    assert.ok((await notesOf(t.runId)).includes("acp: cc's turn went on with its Stop hook (1 turn-end hook block)"));
  });

  // (fails before: yes — MT-05: no language server was asked of a file a coding agent wrote)
  test("the errors the chat's language server finds in a file Claude edited go with the hook after that edit, and their end with a later one", async () => {
    fresh();
    writeFileSync(join(folder, "bad.js"), BAD);
    const id = await session({ lsp: lspOf() });
    const from = mark();
    const t = await turn(id, "~qedit bad.js ~queue");
    open("q1", "q2", "end");
    await words(t.res);
    const said = hookedIn(calls).slice(from.h);
    assert.equal(said.length, 1, JSON.stringify(said));
    assert.match(said[0], new RegExp(`^The language server finds an error in ${join(folder, "bad.js").replace(/[\\.]/g, "\\$&")}:\n.*bad\\.js:1:\\d+: error: bad is not defined \\(fake E1\\)$`));
    const evs = await runEvents(t.runId);
    assert.deepEqual(evs.filter((e) => e.type === "tool-errors").map((e) => [e.id, e.lsp.errors]), [["q1", 1]], "on q1's card");
    assert.ok((await notesOf(t.runId)).includes(`acp: the language server found 1 error in ${join(folder, "bad.js")} after cc's edit — said with its hook after the call`));
  });

  // (fails before: yes — the review of k8, sa_34d56a19: the server was asked with the lsp tool switched off)
  test("with the chat's lsp tool switched off, no language server is asked of Claude's edits", async () => {
    fresh();
    writeFileSync(join(folder, "off.js"), BAD);
    const id = await session({ lsp: lspOf(), loop: { tools: { lsp: false } } });
    const from = mark();
    open("q1", "q2", "end");
    const t = await turn(id, "~qedit off.js ~queue");
    await words(t.res);
    assert.deepEqual(hookedIn(calls).slice(from.h), []);
    assert.deepEqual((await runEvents(t.runId)).filter((e) => e.type === "tool-errors"), []);
  });

  // (fails before: yes — MT-05: an edit with no hook of its own after it said nothing; then, the parity stage's: Claude's
  // next hooks came before the server had spoken, and the turn ended without its errors)
  test("an edit with no hook of its own after it: Claude's next hook waits for the server, as the loop's result waits for its write's errors", async () => {
    fresh();
    writeFileSync(join(folder, "soon.js"), BAD);
    // A server that speaks 1.5 s after each change, and Claude's next steps at once.
    const id = await session({ lsp: lspOf("--diag-ms=1500") });
    const from = mark();
    open("q1", "q2", "end");
    const t = await turn(id, "~editnative soon.js ~queue");
    await words(t.res);
    const after = hooksRan(from.c).filter((c) => c.event === "PostToolUse").map((c) => String(JSON.parse(c.answer)?.hookSpecificOutput?.additionalContext || ""));
    assert.ok(after[0].startsWith(`The language server found an error in ${join(folder, "soon.js")} after your edit's result was written:\n`), JSON.stringify(after));
    assert.equal(hookedIn(calls).slice(from.h).length, 1, "said once, with q1's hook");
    assert.deepEqual(queuedIn(calls).slice(from.q), []);
  });

  // (fails before: yes — MT-05: a server that speaks past the wait said nothing to Claude)
  test("what the server finds past that wait goes with Claude's next hook after it spoke", async () => {
    fresh();
    writeFileSync(join(folder, "late.js"), BAD);
    // A server that speaks 4.5 s after each change: past the 3 s Claude's next hook waits for it.
    const id = await session({ lsp: lspOf("--diag-ms=4500") });
    const from = mark();
    const t = await turn(id, "~editnative late.js ~queue");
    await reached(t.runId, "q1", "tool-start");
    await until(async () => (await runEvents(t.runId)).some((e) => e.type === "tool-errors" && e.id === "en1") || null, "the server's word on late.js", { timeoutMs: 20_000 });
    open("q1", "q2", "end");
    await words(t.res);
    const said = hookedIn(calls).slice(from.h);
    assert.equal(said.length, 1, JSON.stringify(said));
    assert.ok(said[0].startsWith(`The language server found an error in ${join(folder, "late.js")} after your edit's result was written:\n`), said[0]);
    assert.ok(String(JSON.parse(hooksRan(from.c).filter((c) => c.event === "PostToolUse")[0].answer)?.hookSpecificOutput?.additionalContext).startsWith("The language server found an error"), "with q1's hook, the next after it");
    assert.deepEqual(queuedIn(calls).slice(from.q), []);
  });
});
