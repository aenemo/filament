// @ts-check
// Codex takes Filament's hooks (s4-midturn: k1–k3 as Claude Code takes them): the app-server's launch flags give them as
// calls of a tool of the thread's own Filament server (`mcp_tool`), and the config of each thread Filament opens trusts
// their hash as Codex lists it (`hooks.state`). Filament's words mid-turn then go with its next hook — after a call, or
// as its turn would end — as Filament's, never as the person's message; the person's objection refuses its next call. A
// Codex that lists no hooks runs as before. The hook tool is never listed to any model. Fake: fixtures/
// fake-codex-app-server.mjs, which runs the hooks its flags give where a thread's config trusts them, as Codex 0.163 does.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CODEX_HOOK_INPUTS, codexHookAnswer, codexHookFlags, hookTrustOf } from "../src/adapters/agents/codex/hooks.js";
import { HOOK_TOOL } from "../src/adapters/agents/turn-bridge.js";
import { SLEEP_REFUSAL, SLEEP_REFUSAL_REASON } from "../src/app/agent/tools.js";
import { parseSse, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const FAKE_CODEX = join(FIXTURES, "fake-codex-app-server.mjs");
/** The test's session hook, its words after it (fixtures/hook.mjs). @param {string} args */
const hook = (args) => `node "${join(FIXTURES, "hook.mjs")}" ${args}`;

describe("Codex's hooks as Filament gives them (codex/hooks.js)", () => {
  test("one launch flag an event, in single-quoted TOML, calling Filament's hook tool with the event's fields by name, naming no token", () => {
    const flags = codexHookFlags();
    assert.equal(flags.length, Object.keys(CODEX_HOOK_INPUTS).length * 2);
    assert.ok(flags.every((f, i) => (i % 2 ? !f.includes('"') : f === "-c")), "no double quote for a shell to read");
    const pre = flags[flags.indexOf("-c") + 1];
    assert.match(pre, /^hooks\.PreToolUse=\[\{matcher='\*',hooks=\[\{type='mcp_tool',server='filament',tool='hook',timeout=\d+,input=\{event='PreToolUse',tool_name='\$\{tool_name\}',/);
    const stop = flags.find((f) => f.startsWith("hooks.Stop="));
    assert.ok(stop && !stop.includes("matcher"), "an event with no calls matches none");
    assert.match(String(stop), /stop_hook_active='\$\{stop_hook_active\}'/);
    assert.ok(!flags.some((f) => /mcp\/|token|http/i.test(f)), "the server's address and token go in each thread's config alone");
  });

  test("the trust is read off Codex's list: Filament's own flags' hooks alone, by key and hash; none is a reason", () => {
    const ours = (/** @type {string} */ eventName, /** @type {Record<string, unknown>} */ o = {}) => ({ eventName, source: "sessionFlags", handlerType: "mcpTool", server: "filament", tool: HOOK_TOOL, key: `k:${eventName}`, currentHash: `h:${eventName}`, ...o });
    const listed = {
      data: [
        {
          hooks: [
            ours("preToolUse"),
            ours("stop"),
            ours("postToolUse", { source: "user" }),
            ours("preCompact", { server: "theirs" }),
            ours("postToolUse", { handlerType: "command", key: "k:cmd" }),
            ours("userPromptSubmit"),
            ours("postToolUse", { enabled: false, key: "k:off" }),
          ],
          errors: [],
        },
      ],
    };
    assert.deepEqual(hookTrustOf(listed), { state: { "k:preToolUse": { trusted_hash: "h:preToolUse" }, "k:stop": { trusted_hash: "h:stop" } }, events: ["PreToolUse", "Stop"] });
    assert.deepEqual(hookTrustOf({ data: [{ hooks: [], errors: [{ message: "bad toml" }] }] }), { why: "Codex's list of hooks holds none of Filament's (bad toml)" });
    assert.deepEqual(hookTrustOf(null), { why: "Codex's list of hooks holds none of Filament's" });
  });

  test("Filament's answer in the words Codex takes, nothing more: a refusal, words after a call, a result rewritten as a block, a block as it would end", () => {
    const deny = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Not run" } };
    assert.deepEqual(codexHookAnswer("PreToolUse", { continue: true, ...deny }), deny);
    // A rewrite, `allow` with the input to run, together alone: Codex fails the hook on `allow` without one, on one
    // without `allow`, and takes no `ask` (codex-rs hooks output_parser.rs, 0.163).
    assert.deepEqual(codexHookAnswer("PreToolUse", { continue: true, hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { command: "ls" } } }), {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { command: "ls" } },
    });
    for (const specific of [{ permissionDecision: "allow" }, { permissionDecision: "allow", updatedInput: ["ls"] }, { permissionDecision: "ask", updatedInput: { a: 1 } }, { updatedInput: { a: 1 } }])
      assert.deepEqual(codexHookAnswer("PreToolUse", { hookSpecificOutput: specific }), {}, JSON.stringify(specific));
    assert.deepEqual(codexHookAnswer("PostToolUse", { continue: true, hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "the build went red" } }), {
      hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "the build went red" },
    });
    assert.deepEqual(codexHookAnswer("PostToolUse", { hookSpecificOutput: { updatedToolOutput: { stdout: "[hidden]" }, additionalContext: "" } }), { decision: "block", reason: '{"stdout":"[hidden]"}' });
    assert.deepEqual(codexHookAnswer("PostToolUse", { continue: true }), {});
    assert.deepEqual(codexHookAnswer("Stop", { continue: true, decision: "block", reason: "A report came in." }), { decision: "block", reason: "A report came in." });
    assert.deepEqual(codexHookAnswer("Stop", { continue: true }), {});
    assert.deepEqual(codexHookAnswer("PreCompact", { continue: true, decision: "block", reason: "no" }), {});
  });
});

describe("a Codex turn with Filament's hooks (s4-midturn)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-codex-hooks-"));
  const folder = join(root, "project");
  const ticks = join(root, "ticks");
  const logs = { calls: join(root, "calls.jsonl"), seen: join(root, "seen.jsonl"), plainCalls: join(root, "plain-calls.jsonl") };
  const powershell = join(root, "powershell.exe");
  before(async () => {
    mkdirSync(folder);
    mkdirSync(ticks);
    writeFileSync(powershell, "");
    /** @param {Record<string, string>} env */
    const codex = (env) => ({ command: NODE, args: [FAKE_CODEX], env: { FAKE_CODEX_TICK_DIR: ticks, ...env }, cwdDefault: folder, permissions: "allow-all" });
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [
          // A PowerShell of Codex's own outside the working folder, as on Windows, for the scripts it wraps in one.
          { id: "codex", name: "Codex", type: "codex", acp: codex({ FAKE_CODEX_CALLS: logs.calls, FAKE_CODEX_SEEN: logs.seen, FAKE_CODEX_POWERSHELL: powershell }) },
          { id: "plain", name: "Codex", type: "codex", acp: codex({ FAKE_CODEX_CALLS: logs.plainCalls, FAKE_CODEX_HOOKS: "0" }) },
          { id: "refuser", name: "Codex", type: "codex", acp: codex({ FAKE_CODEX_HOOKS: "refuse" }) },
        ];
        cfg.routes = ["codex", "plain", "refuser"].map((u) => ({ match: `${u}/*`, upstream: u, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** A harness session on a model, with these settings. @param {string} [model] @param {any} [settings] */
  const session = async (model = "codex/gpt-6-astra", settings = undefined) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model, preset: "plain", ...(settings ? { settings } : {}) } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A harness turn, as the page sends one. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** `~hooked`'s ticks reset: its turn runs until the test writes `done`. */
  const fresh = () => {
    removeTreeSync(ticks);
    mkdirSync(ticks);
  };
  const done = () => writeFileSync(join(ticks, "done"), "");
  /** The agent's next call, its hooks around it; made once the file is gone. */
  const tick = async () => {
    writeFileSync(join(ticks, "tick"), "");
    await until(() => !existsSync(join(ticks, "tick")) || null, "Codex's next call");
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** @param {string} runId */
  const runOf = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}`)).json()).run;
  /** @param {string} runId @param {Record<string, unknown>} body */
  const steer = async (runId, body) => {
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).message.id);
  };
  /** The turn's record, once written. @param {string} runId */
  const recordOf = (runId) =>
    until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, "the turn's record");
  /** The record's notes. @param {any} rec */
  const notesOf = (rec) => [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  /** @param {string} file @returns {any[]} */
  const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** The reply's words. @param {Response} res */
  const words = async (res) => {
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    return said;
  };
  /** Whether the run says `type` of the note. @param {any[]} evs @param {string} type @param {string} id */
  const says = (evs, type, id) => evs.some((e) => e.type === type && e.ids?.includes(id));
  /** Until Codex's first command of a `~hooked` turn, its hooks around it, is over and said. @param {string} runId */
  const ran = (runId) => until(async () => (await runEvents(runId)).some((e) => e.type === "tool-end" && String(e.id).startsWith("hooked_")) || null, "its first command");
  /** The hooks the fake ran that said something, from a mark on. @param {number} from */
  const hooksSaid = (from) => lines(logs.seen).slice(from).filter((s) => s.what === "hook");
  /** The MCP server's address a thread was given, from the calls a fake heard. @param {string} file */
  const serverOf = (file) => lines(file).filter((c) => c.method === "thread/start").at(-1)?.params?.config?.["mcp_servers.filament"]?.url;
  /** @param {string} url @param {string} method @param {any} params */
  const rpc = async (url, method, params) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();

  // (fails before: yes — Codex was given no hooks: its record counted none, and the thread trusted nothing)
  test("each thread trusts Filament's hooks; they run before and after Codex's call and as its turn would end, each counted, and carry on where nothing is owed", async () => {
    fresh();
    done();
    const id = await session();
    const from = lines(logs.seen).length;
    const t = await turn(id, "~hooked echo hi");
    assert.equal(await words(t.res), "ran");
    const opened = lines(logs.seen).slice(from).find((s) => s.what === "open");
    assert.deepEqual([...opened.hooks].sort(), ["PostToolUse", "PreCompact", "PreToolUse", "Stop"], "the thread's config trusts each");
    const rec = await recordOf(t.runId);
    assert.deepEqual(rec.acp?.hooks, { PreToolUse: 1, PostToolUse: 1, Stop: 1 }, "each reached the turn");
    assert.ok(notesOf(rec).some((n) => n.startsWith("codex: Filament's hooks trusted in the thread")), notesOf(rec).join("\n"));
    assert.deepEqual(hooksSaid(from), [], "nothing said, and no answer Codex failed");
    const meta = (await runOf(t.runId)).meta;
    assert.deepEqual([meta.steer, meta.vetoes], ["live", true], "the composer offers an objection");
  });

  // (fails before: yes — Filament's note went into the running turn by turn/steer, which Codex's model reads as the
  // person's message)
  test("Filament's note while Codex works goes with the hook after its next call, never by turn/steer, and is read once that answer reached it", async () => {
    fresh();
    const id = await session();
    const from = { seen: lines(logs.seen).length, calls: lines(logs.calls).length };
    const t = await turn(id, "~hooked");
    await ran(t.runId);
    const note = await steer(t.runId, { kind: "note", text: "The build on main went red.", from: "filament" });
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    await tick();
    done();
    await words(t.res);
    assert.deepEqual(
      hooksSaid(from.seen).map((s) => [s.event, s.text]),
      [["PostToolUse", "The build on main went red."]],
    );
    assert.ok(!lines(logs.calls).slice(from.calls).some((c) => c.method === "turn/steer"), "nothing steered");
    const evs = await runEvents(t.runId);
    assert.ok(says(evs, "steer-read", note), JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
    assert.ok(!says(evs, "steer-unread", note));
    assert.ok(notesOf(await recordOf(t.runId)).some((n) => /a note of Filament's went to .+ with its next hook/.test(n)));
  });

  // (fails before: yes — Filament's words its hook carried were turns its thread never saw: the next message handed Codex
  // its own turn back as "another assistant's", from those words on)
  test("Filament's words Codex's hook after a call carried are its thread's: the next message goes alone, its own turn never handed back as missed", async () => {
    fresh();
    // Whole: the words ride Filament's copy as a message of their own, which the thread's count must not read as a turn
    // it missed.
    const id = await session(undefined, { context: { carry: "plain" } });
    const t = await turn(id, "~hooked");
    await ran(t.runId);
    const note = await steer(t.runId, { kind: "note", text: "The build on main went red.", from: "filament" });
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    await tick();
    done();
    await words(t.res);
    const from = lines(logs.calls).length;
    const next = await turn(id, "and now the docs");
    await words(next.res);
    const heard = lines(logs.calls).slice(from);
    const said = heard.filter((c) => c.method === "turn/start").map((c) => (c.params?.input || []).map((/** @type {any} */ i) => i.text || "").join(""));
    assert.equal(said.length, 1, JSON.stringify(said));
    assert.ok(said[0].includes("and now the docs") && !said[0].includes("Meanwhile"), said[0]);
    // A catch-up goes into the thread as its history, before the prompt.
    assert.deepEqual(heard.filter((c) => c.method === "thread/inject_items").map((c) => c.params?.items), [], "nothing handed over as its history");
    const notes = notesOf(await recordOf(next.runId));
    assert.ok(!notes.some((n) => n.includes("handled elsewhere")), notes.join("\n"));
  });

  // (fails before: yes — t-hook-cap: Codex keeps of a hook's words past about 10,000 bytes their head and tail alone, the
  // whole in a file under its temp folder; its post-tool words and its stop's reason alike)
  test("Filament's words past what one answer of Codex's hooks carries whole go in pieces, each whole, with its next hooks: every word once", async () => {
    fresh();
    const id = await session();
    const from = lines(logs.seen).length;
    const t = await turn(id, "~hooked");
    await ran(t.runId);
    const long = Array.from({ length: 300 }, (_, i) => `R${String(i).padStart(3, "0")} a line of the report — ${"w".repeat(50)}`).join("\n");
    const note = await steer(t.runId, { kind: "note", text: long, from: "filament" });
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    await tick();
    done();
    await words(t.res);
    const said = hooksSaid(from);
    assert.deepEqual(said.map((s) => s.event), ["PostToolUse", "Stop", "Stop"], "its hook after the call, then as its turn would end, until all of it went");
    for (const s of said) assert.ok(Buffer.byteLength(s.text, "utf8") <= 9000, `${s.event}: ${Buffer.byteLength(s.text, "utf8")} bytes`);
    const got = said.map((s) => s.text).join("\n").match(/^R\d{3} /gm) || [];
    assert.deepEqual([got.length, new Set(got).size], [300, 300], "every line, once");
    assert.ok(says(await runEvents(t.runId), "steer-read", note));
    assert.ok(notesOf(await recordOf(t.runId)).some((n) => /^acp: Filament's words to Codex ran past what one answer of its (PostToolUse|Stop) hook carries whole/.test(n)));
  });

  // (fails before: yes — words owed as Codex ended its turn went as the next message, a turn of their own)
  test("what is still owed as Codex would end its turn keeps it going: its Stop hook blocks with Filament's words, and the turn ends at the next", async () => {
    fresh();
    const id = await session();
    const from = lines(logs.seen).length;
    const t = await turn(id, "~hooked");
    await ran(t.runId);
    const note = await steer(t.runId, { kind: "note", text: "A sub-agent's report came in.", from: "filament" });
    await until(async () => says(await runEvents(t.runId), "steer-sent", note) || null, "the note handed over");
    done();
    assert.match(await words(t.res), /^ran.*went on:A sub-agent's report came in\.$/s);
    assert.deepEqual(
      hooksSaid(from).map((s) => [s.event, s.decision ?? null, s.text]),
      [["Stop", "block", "A sub-agent's report came in."]],
    );
    assert.ok(says(await runEvents(t.runId), "steer-read", note));
    assert.deepEqual((await recordOf(t.runId)).acp?.hooks, { PreToolUse: 1, PostToolUse: 1, Stop: 2 });
  });

  // (fails before: yes — an objection was no kind a Codex run took: the composer sent it as a note)
  test("the person's objection refuses Codex's next call in the loop's words, and is read once that refusal reached it", async () => {
    fresh();
    const id = await session();
    const from = lines(logs.seen).length;
    const t = await turn(id, "~hooked");
    await ran(t.runId);
    const veto = await steer(t.runId, { kind: "veto", text: "not on main", from: "harness" });
    await tick();
    done();
    await words(t.res);
    assert.deepEqual(
      hooksSaid(from).map((s) => [s.event, s.text]),
      [["PreToolUse", 'Not run: the developer objected before it ran — "not on main". Weigh that before proposing it again.']],
    );
    assert.ok(says(await runEvents(t.runId), "steer-read", veto));
  });

  // (fails before: yes — an objection that came after Codex's last call waited for a call that never came, and went as
  // the person's next message once its turn had ended)
  test("the person's objection after Codex's last call goes into its turn as its Stop hook lets it end: theirs, marked as come after its reply, and its turn goes on with it", async () => {
    fresh();
    const id = await session();
    const from = { seen: lines(logs.seen).length, calls: lines(logs.calls).length };
    const t = await turn(id, "~hooked");
    await ran(t.runId);
    const vetoes = [await steer(t.runId, { kind: "veto", text: "no, keep the old name", from: "harness" }), await steer(t.runId, { kind: "veto", text: "and leave the tests be", from: "harness" })];
    done();
    assert.match(await words(t.res), /^ran.*heard:no, keep the old name.*heard:and leave the tests be/s);
    const delivered = lines(logs.calls).slice(from.calls).filter(c => c.method === "turn/steer" || c.method === "thread/inject_items");
    const steered = delivered.filter(c => c.method === "turn/steer");
    assert.deepEqual(steered.map(c => c.params.input[0].text), ["no, keep the old name", "and leave the tests be"]);
    for (const c of steered) {
      const frame = delivered[delivered.indexOf(c) - 1];
      assert.equal(frame.method, "thread/inject_items");
      assert.equal(frame.params.threadId, c.params.threadId);
      assert.equal(frame.params.items[0].role, "developer");
      assert.match(frame.params.items[0].content[0].text, /\(objection, arrived after your reply\)/);
      assert.doesNotMatch(frame.params.items[0].content[0].text, /keep the old name|leave the tests be/);
    }
    assert.deepEqual(hooksSaid(from.seen).filter((s) => /keep the old name|leave the tests be/.test(s.text)), [], "never in a hook's words, which its model reads as Filament's");
    const evs = await runEvents(t.runId);
    for (const veto of vetoes) {
      assert.ok(says(evs, "steer-read", veto), JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
      assert.ok(!says(evs, "steer-unread", veto));
    }
    const rec = await recordOf(t.runId);
    assert.equal(rec.acp?.hooks?.Stop, 2, "its Stop hook ran again once its model answered them");
    assert.ok(notesOf(rec).some((n) => /objected as Codex wrote its last reply — their words went into its turn before its Stop hook let it end/.test(n)), notesOf(rec).join("\n"));
  });

  test("an objection Codex refuses as its Stop hook runs goes as the person's next message, and its turn ends as it would", async () => {
    fresh();
    const id = await session();
    const t = await turn(id, "~hooked ~stoprefuses");
    await ran(t.runId);
    const veto = await steer(t.runId, { kind: "veto", text: "no, keep the old name", from: "harness" });
    done();
    assert.equal(await words(t.res), "ran");
    const evs = await runEvents(t.runId);
    assert.ok(!says(evs, "steer-read", veto));
    assert.ok(says(evs, "steer-unread", veto), JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
    const notes = notesOf(await recordOf(t.runId));
    assert.ok(notes.some((n) => /Codex handed back a message sent while it ran; it goes as the next message/.test(n)), notes.join("\n"));
    assert.ok(!notes.some((n) => n.includes("wrote its last reply")), notes.join("\n"));
  });

  // (fails before: yes — TL-17: the switch refused a Read-only chat's command at Codex's approval alone, whose decline
  // its model reads as "Rejected by user", none of Filament's words)
  test("a Read-only chat's command that changes something is refused at Codex's hook in the loop's words: no approval is asked, and its card says why", async () => {
    const id = await session(undefined, { loop: { permissions: "read-only" } });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~approve");
    const said = await words(t.res);
    assert.match(said, /^refused:Not run: this session is read-only/);
    const seen = lines(logs.seen).slice(from);
    assert.deepEqual(seen.filter((s) => s.what === "permission"), [], "Codex asked no approval of it");
    assert.deepEqual(hooksSaid(from).map((s) => [s.event, s.text]), [["PreToolUse", said.slice("refused:".length)]]);
    const end = (await runEvents(t.runId)).find((e) => e.type === "tool-end" && e.id === "cmd_rm");
    assert.equal(end?.refused, true, JSON.stringify(end));
    assert.match(String(end?.reason), /read-only/);
    const rec = await recordOf(t.runId);
    assert.deepEqual((rec.changes || []).filter((/** @type {string} */ n) => n.startsWith("permission:")), ["permission: codex asked to run `rm -rf build` — refused (read-only mode)"], "judged once, at its hook");
  });

  // The hook is handed the command alone, not the shell Codex runs it in: what one of its ways would run stays the
  // approval's to judge, which names the shell.
  test("a Read-only chat's command that only reads as the PowerShell script Codex runs is left to Codex's approval, which runs it", async () => {
    const id = await session(undefined, { loop: { permissions: "read-only" } });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~ps-read-approve");
    assert.equal(await words(t.res), "decision: accept");
    assert.deepEqual(hooksSaid(from), [], "its hook let it by");
    assert.equal(lines(logs.seen).slice(from).filter((s) => s.what === "permission").length, 1, "its approval judged it");
  });

  // (fails before: yes — the owner's of 12-19: ZSwarm's /plan turn, read-only, had its read of the project it planned
  // for, in another folder, refused at this hook: "H:\UnityProjects\ZSwarm is outside the working folder")
  test("a Read-only chat's command that only reads a file in another folder passes Codex's hook, and its approval runs it", async () => {
    mkdirSync(join(root, "far"), { recursive: true });
    writeFileSync(join(root, "far", "a.txt"), "far\n");
    const id = await session(undefined, { loop: { permissions: "read-only" } });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~ps-far-read-approve");
    assert.equal(await words(t.res), "decision: accept");
    assert.deepEqual(hooksSaid(from), [], "its hook let it by");
  });

  // (fails before: yes — the person's pre-tool, post-tool and turn-end hooks never ran on Codex's calls)
  test("the person's own hooks run on Codex's commands by Filament's names: a pre-tool block refuses one in the loop's words", async () => {
    fresh();
    done();
    const cmd = hook("block not on main");
    const t = await turn(await session(undefined, { hooks: [{ on: "pre-tool", tool: "bash", command: cmd }] }), "~hooked echo hi");
    assert.equal(await words(t.res), `refused:Not run: the pre-tool hook \`${cmd}\` blocked Bash — not on main. Take that into account before proposing it again.`);
  });

  // (fails before: yes — t-codex-hook-cards: Codex starts no item for a call its hook refused, so a command the turn's
  // own rules refused there left no card on the page; the switch's alone drew one)
  test("a command the person's objection refuses at Codex's hook leaves its card, vetoed as the loop's, its result the words its model read", async () => {
    fresh();
    const id = await session();
    const t = await turn(id, "~hooked");
    await ran(t.runId);
    await steer(t.runId, { kind: "veto", text: "not on main", from: "harness" });
    await tick();
    done();
    await words(t.res);
    const evs = await runEvents(t.runId);
    const start = evs.find((e) => e.type === "tool-start" && e.id === "tick_1");
    assert.ok(start, JSON.stringify(evs.filter((e) => String(e.type).startsWith("tool"))));
    const end = evs.find((e) => e.type === "tool-end" && e.id === "tick_1");
    assert.deepEqual([end?.ok, end?.vetoed, end?.refused], [false, true, undefined], JSON.stringify(end));
    // Filament's copy of the turn answers the call in the words its model read.
    const work = (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript?work=1`)).json()).turns.at(-1).work;
    const result = work.flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : [])).find((/** @type {any} */ b) => b?.type === "tool_result" && b.tool_use_id === "tick_1");
    const text = typeof result?.content === "string" ? result.content : (result?.content || []).map((/** @type {any} */ c) => c.text || "").join("");
    assert.equal(text, 'Not run: the developer objected before it ran — "not on main". Weigh that before proposing it again.', JSON.stringify(work));
  });

  test("a command the person's pre-tool hook blocks at Codex's hook leaves its card, refused by that hook", async () => {
    fresh();
    done();
    const cmd = hook("block not on main");
    const t = await turn(await session(undefined, { hooks: [{ on: "pre-tool", tool: "bash", command: cmd }] }), "~hooked echo hi");
    await words(t.res);
    const evs = await runEvents(t.runId);
    const start = evs.find((e) => e.type === "tool-start" && String(e.id).startsWith("hooked_"));
    assert.ok(start, JSON.stringify(evs.filter((e) => String(e.type).startsWith("tool"))));
    const end = evs.find((e) => e.type === "tool-end" && e.id === start.id);
    // Named by its command, as the loop's card names the hook that blocked its call.
    assert.deepEqual([end?.ok, end?.refused, end?.hook], [false, true, cmd], JSON.stringify(end));
  });

  test("a post-tool hook sees Codex's command by Filament's names, and what it says goes with the hook after it", async () => {
    fresh();
    done();
    const seen = join(root, "post-seen.jsonl");
    const cmd = hook(`record "${seen}" note`);
    const t = await turn(await session(undefined, { hooks: [{ on: "post-tool", tool: "bash", command: cmd }] }), "~hooked echo hi");
    assert.equal(await words(t.res), `ran\ncontext:[hook ${cmd}: saw post-tool of bash]`);
    const ran = lines(seen);
    assert.deepEqual(ran.map((e) => [e.event, e.tool, e.input?.command, e.result, e.ok]), [["post-tool", "bash", "echo hi", "hooked\n", true]]);
  });

  // (fails before: yes — the language server was asked of Claude Code's edits alone: Codex's file changes, named as the
  // loop's edit and write, never were; s4-observed)
  // The hook after the edit waits 3 s for the server; one that speaks past them (a loaded machine) is owed to Codex's
  // next hook, which its next call brings, as a real turn's would — this turn makes none unless the test says so.
  for (const [server, args] of [["a server", []], ["a server that speaks 4.5 s after each change", ["--diag-ms=4500"]]])
  test(`the errors ${server} finds in a file Codex patched go with the hook after its edit, or its next where the server spoke later`, async () => {
    fresh();
    done();
    writeFileSync(join(folder, "bad.js"), "bad(); // ERROR: bad is not defined\n");
    const lsp = { servers: [{ name: "fake", command: NODE, args: [join(FIXTURES, "fake-lsp.mjs"), ...args], extensionToLanguage: { ".js": "javascript" } }] };
    const from = lines(logs.seen).length;
    const t = await turn(await session(undefined, { lsp }), "~steer ~editfile bad.js");
    const answered = await until(() => lines(logs.seen).slice(from).find((s) => s.what === "hook-answered" && s.event === "PostToolUse" && s.tool === "apply_patch") || null, "the hook after Codex's edit");
    if (!answered.said) {
      await until(async () => (await runEvents(t.runId)).some((e) => e.type === "tool-errors") || null, "the server's word on bad.js", { timeoutMs: 20_000 });
      await tick();
    }
    // Its turn ends at the first words a hook hands it.
    const said = await words(t.res);
    const told = hooksSaid(from).filter((s) => s.event === "PostToolUse");
    assert.equal(told.length, 1, JSON.stringify(hooksSaid(from)));
    assert.equal(told[0].tool, answered.said ? "apply_patch" : "Bash");
    // With the hook after the edit, as Claude Code's edits are told; with a later hook, as found after its result.
    assert.match(told[0].text, answered.said ? /^The language server finds an error in bad\.js:\nbad\.js:1:\d+: error: bad is not defined/ : /^The language server found an error in bad\.js after your edit's result was written:\nbad\.js:1:\d+: error: bad is not defined/);
    assert.match(said, /heard:The language server f(?:inds|ound) an error in bad\.js/);
  });

  // (fails before: no — it guards t-codex-post-race's wait: one keyed by the turn's card ids, as its first try was (the
  // review sa_9671303f), waited 2 s at every edit, a file change's cards being its files', `<id>#<n>`, never the id its
  // hook names)
  test("Codex's hook after its edit is answered at once: the end it waits for is the file change's, by Codex's id", async () => {
    fresh();
    done();
    const from = lines(logs.seen).length;
    const id = await session();
    const t = await turn(id, "~steer ~editfile a.txt");
    await until(() => lines(logs.seen).slice(from).find((s) => s.what === "hook-answered" && s.event === "PostToolUse" && s.tool === "apply_patch") || null, "the hook after Codex's edit");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    // A wait that ran out is said on the record (bridge.js `#hookReadUp`).
    const notes = notesOf(await recordOf(t.runId));
    assert.ok(!notes.some((n) => n.includes("before Codex's stream had said")), notes.join("\n"));
  });

  // (fails before: yes — t-codex-edit-hooks: Codex's apply_patch was no call the person's hooks see, so they never ran on
  // its edits)
  test("the person's pre-tool hook sees Codex's patch as the loop's edit of the file it changes, and its block refuses the patch in the loop's words", async () => {
    fresh();
    done();
    const recorded = join(root, "edit-pre.jsonl");
    const cmd = hook(`record "${recorded}" block not that file`);
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "edit", command: cmd }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~editfile a.txt");
    await until(() => hooksSaid(from).find((s) => s.event === "PreToolUse") || null, "the patch's refusal");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    assert.deepEqual(hooksSaid(from).map((s) => [s.event, s.text]), [["PreToolUse", `Not run: the pre-tool hook \`${cmd}\` blocked apply_patch's edit of a.txt — not that file. Take that into account before proposing it again.`]]);
    assert.deepEqual(lines(recorded).map((e) => [e.event, e.tool, e.input]), [["pre-tool", "edit", { path: join(folder, "a.txt"), edits: [{ oldText: "a", newText: "b" }] }]], "the loop's edit of the file, at its path in the folder");
    // Codex starts no item for it: its card is Filament's, refused by that hook (t-codex-hook-cards).
    const end = (await runEvents(t.runId)).find((e) => e.type === "tool-end" && e.id === "ef_a_txt#0");
    assert.deepEqual([end?.refused, end?.hook], [true, cmd], JSON.stringify(end));
  });

  // (fails before: yes — the review sa_bc509be0: the refusal named the patch alone, not the file the hook blocked)
  test("a pre-tool hook that blocks one file of Codex's patch refuses the patch whole, named by that file's change", async () => {
    fresh();
    done();
    const recorded = join(root, "write-pre.jsonl");
    const cmd = hook(`record "${recorded}" block no new files`);
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "write", command: cmd }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~patchtwo a.txt new.txt");
    await until(() => hooksSaid(from).find((s) => s.event === "PreToolUse") || null, "the patch's refusal");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    assert.deepEqual(hooksSaid(from).map((s) => [s.event, s.text]), [["PreToolUse", `Not run: the pre-tool hook \`${cmd}\` blocked apply_patch's write of new.txt — no new files. Take that into account before proposing it again.`]]);
    assert.deepEqual(lines(recorded).map((e) => [e.tool, e.input]), [["write", { path: join(folder, "new.txt"), content: "new\n" }]]);
    // Both files' cards, refused by that hook.
    const ends = (await runEvents(t.runId)).filter((e) => e.type === "tool-end" && String(e.id).startsWith("pt_a_txt#"));
    assert.deepEqual(ends.map((e) => [e.id, e.refused, e.hook]), [["pt_a_txt#0", true, cmd], ["pt_a_txt#1", true, cmd]]);
  });

  // (fails before: yes — the review sa_bc509be0: a patch Codex's model runs through its shell, which Codex applies
  // itself with its hooks seeing the command alone, was no edit the person's hooks saw)
  test("a patch Codex's model runs through its shell is seen by the person's hooks as its files' calls besides the command", async () => {
    fresh();
    done();
    const recorded = join(root, "shell-pre.jsonl");
    const cmd = hook(`record "${recorded}" block no new files`);
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "write", command: cmd }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~shellpatch new.txt");
    await until(() => hooksSaid(from).find((s) => s.event === "PreToolUse") || null, "the patch's refusal");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    assert.deepEqual(hooksSaid(from).map((s) => [s.event, s.text]), [["PreToolUse", `Not run: the pre-tool hook \`${cmd}\` blocked Bash's write of new.txt — no new files. Take that into account before proposing it again.`]]);
    assert.deepEqual(lines(recorded).map((e) => [e.tool, e.input]), [["write", { path: join(folder, "new.txt"), content: "new\n" }]]);
  });

  // (fails before: yes — the review sa_38418200: Codex runs no hook after a patch its shell ran, and the person's
  // post-tool hooks ran on Codex's patches only at its hook after one)
  test("the person's post-tool hooks see a patch Codex's shell ran as its command and its files' calls, once, and what they say goes with Codex's next hook", async () => {
    fresh();
    const recorded = join(root, "shell-post.jsonl");
    const cmd = hook(`record "${recorded}" note`);
    const id = await session(undefined, { hooks: [{ on: "post-tool", tool: "bash", command: cmd }, { on: "post-tool", tool: "write", command: cmd }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~shellpatch new.txt,other.txt");
    await until(() => (lines(recorded).length >= 3 ? true : null), "the hooks after the patch");
    await tick();
    const said = await words(t.res);
    assert.match(said, /heard:.*saw post-tool of bash.*saw post-tool of write/s);
    const patch = `apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: new.txt\n+new\n*** Add File: other.txt\n+new\n*** End Patch\nEOF`;
    // Then the tick's own command, which a hook on bash sees too.
    assert.deepEqual(lines(recorded).map((e) => [e.event, e.tool, e.input.command ?? e.input.path]), [
      ["post-tool", "bash", patch],
      ["post-tool", "write", join(folder, "new.txt")],
      ["post-tool", "write", join(folder, "other.txt")],
      ["post-tool", "bash", "true"],
    ]);
    // Said once, though each of its files' cards ended (the review sa_197fcce9).
    assert.equal(said.match(/saw post-tool of write/g)?.length, 2, said);
  });

  // (fails before: yes — the review sa_197fcce9: Codex runs no hook after a patch of its own that failed, whose files
  // before the one it failed at it may have written, and the person's post-tool hooks waited for that hook)
  test("the person's post-tool hooks see a patch of Codex's own that failed, each file once, as a call that failed, and what they say goes with Codex's next hook", async () => {
    fresh();
    const recorded = join(root, "fail-post.jsonl");
    const cmd = hook(`record "${recorded}" note`);
    const id = await session(undefined, { hooks: [{ on: "post-tool", tool: "edit", command: cmd }, { on: "post-tool", tool: "write", command: cmd }] });
    const t = await turn(id, "~steer ~patchfails a.txt new.txt");
    await until(() => (lines(recorded).length >= 2 ? true : null), "the hooks after the patch");
    await tick();
    const said = await words(t.res);
    assert.match(said, /heard:.*saw post-tool of edit.*saw post-tool of write/s);
    assert.deepEqual(lines(recorded).map((e) => [e.event, e.tool, e.input.path, e.ok]), [
      ["post-tool", "edit", join(folder, "a.txt"), false],
      ["post-tool", "write", join(folder, "new.txt"), false],
    ]);
    assert.equal(said.match(/saw post-tool of edit/g)?.length, 1, said);
  });

  /** What Codex's hooks before its calls were answered with, from a mark on: words, and the rewrite it runs. @param {number} from */
  const preSaid = (from) => hooksSaid(from).filter((s) => s.event === "PreToolUse").map((s) => [s.text, s.rewrite ?? null]);
  /** A run's card, once it ended: its start and its end. @param {string} runId @param {string} id */
  const cardOf = async (runId, id) => {
    const end = await until(async () => (await runEvents(runId)).find((e) => e.type === "tool-end" && e.id === id) || null, `the card ${id} to end`);
    return { start: (await runEvents(runId)).find((e) => e.type === "tool-start" && e.id === id), end };
  };

  // (fails before: yes — t-codex-rewrite: a rewrite refused Codex's patch, told back as the patch that makes it for its
  // model to propose again — the review sa_bc509be0's fix —, where Codex 0.163 runs a hook's `allow` with its
  // `updatedInput` as given: the parity probe's hooks.preToolRewriteRuns)
  test("a pre-tool hook's rewrite of the file Codex's patch changes runs as the patch that makes it, its card the rewritten file's", async () => {
    fresh();
    done();
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "edit", command: hook("rewrite moved.txt") }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~editfile a.txt");
    const { start, end } = await cardOf(t.runId, "ef_a_txt#0");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    const patch = `*** Begin Patch\n*** Update File: ${join(folder, "moved.txt")}\n@@\n-a\n+b\n*** End Patch\n`;
    assert.deepEqual(preSaid(from), [["", { command: patch }]], "Codex is handed the patch to run, in no words");
    assert.match(String(start?.args), /moved\.txt/, JSON.stringify(start));
    assert.ok(!end.refused, JSON.stringify(end));
    const notes = notesOf(await recordOf(t.runId));
    assert.ok(notes.some((n) => n.includes("which rewrote it: Codex's apply_patch call ef_a_txt went to it as rewritten")), notes.join("\n"));
  });

  // (fails before: yes — the rewrite went to Codex as decided, past the switch that judges a command at the hook)
  test("a Read-only chat's command a pre-tool hook rewrote into one that changes something is refused at Codex's hook as rewritten", async () => {
    fresh();
    done();
    const id = await session(undefined, { loop: { permissions: "read-only" }, hooks: [{ on: "pre-tool", tool: "bash", command: hook("command rm -rf build") }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~readfile a.txt");
    const { start, end } = await cardOf(t.runId, "rf_a_txt");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    const [[said, rewrite]] = preSaid(from);
    assert.match(said, /^Not run: this session is read-only/);
    assert.equal(rewrite, null, "no rewrite runs");
    assert.match(String(start?.args), /rm -rf build/, "its card the call as rewritten");
    assert.deepEqual([end.refused, /read-only/.test(String(end.reason))], [true, true], JSON.stringify(end));
  });

  // (fails before: yes — t-codex-rewrite: the rewrite refused the command, naming the input it would run)
  test("a pre-tool hook's rewrite of Codex's command runs as rewritten: its card and the hooks after it are the rewritten command's", async () => {
    fresh();
    done();
    const recorded = join(root, "command-rewrite.jsonl");
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "bash", command: hook("command echo rewritten") }, { on: "post-tool", tool: "bash", command: hook(`record "${recorded}" allow`) }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~readfile a.txt");
    const { start, end } = await cardOf(t.runId, "rf_a_txt");
    await until(() => (lines(recorded).length ? true : null), "the hook after it");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    assert.deepEqual(preSaid(from), [["", { command: "echo rewritten" }]]);
    assert.match(String(start?.args), /echo rewritten/, JSON.stringify(start));
    assert.ok(!end.refused, JSON.stringify(end));
    assert.deepEqual(lines(recorded).map((e) => [e.event, e.tool, e.input.command]), [["post-tool", "bash", "echo rewritten"]]);
  });

  // (fails before: yes — t-codex-rewrite: the rewrite refused the command whole)
  test("a pre-tool hook's rewrite of a file of a patch Codex's shell runs runs as the command that applies the patch that makes it", async () => {
    fresh();
    done();
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "write", command: hook("rewrite other.txt") }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~shellpatch new.txt");
    const { start, end } = await cardOf(t.runId, "sp_new_txt#0");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    const command = `apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: ${join(folder, "other.txt")}\n+new\n*** End Patch\nEOF`;
    assert.deepEqual(preSaid(from), [["", { command }]]);
    assert.match(String(start?.args), /other\.txt/, JSON.stringify(start));
    assert.ok(!end.refused, JSON.stringify(end));
  });

  // (fails before: yes — the review sa_e398a46d: each file's hooks saw the patch as proposed, so the second rewrite
  // undid the first)
  test("pre-tool hooks' rewrites of two files of Codex's patch run as the one patch that makes both", async () => {
    fresh();
    done();
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "edit", command: hook("rewrite moved.txt") }, { on: "pre-tool", tool: "write", command: hook("rewrite other.txt") }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~patchtwo a.txt new.txt");
    const first = await cardOf(t.runId, "pt_a_txt#0");
    const second = await cardOf(t.runId, "pt_a_txt#1");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    const patch = `*** Begin Patch\n*** Update File: ${join(folder, "moved.txt")}\n@@\n-a\n+b\n*** Add File: ${join(folder, "other.txt")}\n+new\n*** End Patch\n`;
    assert.deepEqual(preSaid(from), [["", { command: patch }]]);
    assert.match(String(first.start?.args), /moved\.txt/, JSON.stringify(first.start));
    assert.match(String(second.start?.args), /other\.txt/, JSON.stringify(second.start));
    assert.ok(!first.end.refused && !second.end.refused, JSON.stringify([first.end, second.end]));
  });

  // (fails before: yes — the review sa_e398a46d: the cards of a call refused after a rewrite were drawn as proposed)
  test("a pre-tool hook that blocks a file of a patch another's rewrite left refuses it, its cards the patch as rewritten", async () => {
    fresh();
    done();
    const block = hook("block no new files");
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "edit", command: hook("rewrite moved.txt") }, { on: "pre-tool", tool: "write", command: block }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~patchtwo a.txt new.txt");
    const { start, end } = await cardOf(t.runId, "pt_a_txt#0");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    assert.deepEqual(preSaid(from), [[`Not run: the pre-tool hook \`${block}\` blocked apply_patch's write of new.txt — no new files. Take that into account before proposing it again.`, null]]);
    assert.match(String(start?.args), /moved\.txt/, JSON.stringify(start));
    assert.deepEqual([end.refused, end.hook], [true, block], JSON.stringify(end));
  });

  // (fails before: yes — the review sa_e398a46d: told to propose the command with a timeout its input has no field for,
  // Codex's model was refused each time it proposed what it could)
  test("a pre-tool hook's rewrite Codex's own input cannot carry refuses its command as a block", async () => {
    fresh();
    done();
    const cmd = hook("timeout 60");
    const id = await session(undefined, { hooks: [{ on: "pre-tool", tool: "bash", command: cmd }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~readfile a.txt");
    const { end } = await cardOf(t.runId, "rf_a_txt");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    assert.deepEqual(preSaid(from), [[`Not run: the pre-tool hook \`${cmd}\` changed Bash into a call Codex's own input cannot carry. Take that into account before proposing it again.`, null]]);
    assert.deepEqual([end.refused, end.hook], [true, cmd], JSON.stringify(end));
  });

  // (fails before: yes — t-codex-edit-hooks: no hook ran on Codex's patch. It counts the hook's own runs: the review
  // sa_bc509be0 found a test that counted Codex's hook answers alone would pass a hook that ran twice)
  test("the person's post-tool hooks see each file of Codex's patch once, as the loop's edit and write, and what they say goes with Codex's hook after the patch", async () => {
    fresh();
    done();
    const recorded = join(root, "patch-post.jsonl");
    const cmd = hook(`record "${recorded}" note`);
    const id = await session(undefined, { hooks: [{ on: "post-tool", tool: "edit", command: cmd }, { on: "post-tool", tool: "write", command: cmd }] });
    const from = lines(logs.seen).length;
    const t = await turn(id, "~steer ~patchtwo a.txt new.txt");
    assert.match(await words(t.res), /heard:.*saw post-tool of edit.*saw post-tool of write/s);
    assert.deepEqual(lines(recorded).map((e) => [e.event, e.tool, e.input, e.ok]), [
      ["post-tool", "edit", { path: join(folder, "a.txt"), edits: [{ oldText: "a", newText: "b" }] }, true],
      ["post-tool", "write", { path: join(folder, "new.txt"), content: "new\n" }, true],
    ]);
    const said = hooksSaid(from).filter((s) => s.event === "PostToolUse");
    assert.equal(said.length, 1, JSON.stringify(hooksSaid(from)));
    assert.match(said[0].text, /saw post-tool of edit[\s\S]*saw post-tool of write/);
  });

  // (fails before: yes — the review sa_bc509be0: the server was asked of the file as its card ended, ahead of Codex's
  // hook after the patch, where the post-tool hooks that format it run)
  test("the language server is asked of a file Codex patched once the person's post-tool hooks ran on it, as they left it", async () => {
    fresh();
    done();
    writeFileSync(join(folder, "bad.js"), "bad(); // ERROR: bad is not defined\n");
    const lsp = { servers: [{ name: "fake", command: NODE, args: [join(FIXTURES, "fake-lsp.mjs")], extensionToLanguage: { ".js": "javascript" } }] };
    const fix = hook(`write "${join(folder, "bad.js")}" good();`);
    const from = lines(logs.seen).length;
    const id = await session(undefined, { lsp, hooks: [{ on: "post-tool", tool: "edit", command: fix }] });
    const t = await turn(id, "~steer ~editfile bad.js");
    await until(() => lines(logs.seen).slice(from).find((s) => s.what === "hook-answered" && s.event === "PostToolUse" && s.tool === "apply_patch") || null, "the hook after Codex's edit");
    await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    await t.res.text();
    assert.equal(readFileSync(join(folder, "bad.js"), "utf8"), "good();\n", "the hook fixed it");
    assert.deepEqual(hooksSaid(from).filter((s) => /language server/.test(s.text)), [], "no error in the file the hook left");
    assert.ok(!(await runEvents(t.runId)).some((e) => e.type === "tool-errors"), "none on its card");
  });

  test("a turn-end hook that blocks keeps Codex's turn going with its words, by its Stop hook, once a turn", async () => {
    fresh();
    done();
    const cmd = hook("block run the tests first");
    const t = await turn(await session(undefined, { hooks: [{ on: "turn-end", command: cmd }] }), "~hooked echo hi");
    assert.equal(await words(t.res), `ranwent on:[Filament turn-end hook \`${cmd}\` → block, exit 0]\nrun the tests first`);
    assert.deepEqual((await recordOf(t.runId)).acp?.hooks, { PreToolUse: 1, PostToolUse: 1, Stop: 2 });
  });

  // (fails before: yes — t-codex-post-race: Codex ends its last message before its hook as its turn would end, the trait
  // `hooks.stopAfterMessage`, but the two reach Filament by different ways; where the hook came first, the block's words
  // were kept ahead of the message they answer, and the hook was answered before what came ahead of it on the stream)
  test("a turn-end hook's block is kept after Codex's last message, though Codex's stream reaches Filament late", async () => {
    fresh();
    done();
    const cmd = hook("block run the tests first");
    const id = await session(undefined, { hooks: [{ on: "turn-end", command: cmd }] });
    const t = await turn(id, "~hooked echo hi ~lagged");
    const blocked = `[Filament turn-end hook \`${cmd}\` → block, exit 0]\nrun the tests first`;
    assert.equal(await words(t.res), `ranwent on:${blocked}`);
    const kept = (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript?work=1`)).json()).turns.at(-1);
    /** @param {any} m */
    const said = (m) => `${m.role}:${(Array.isArray(m.content) ? m.content : []).filter((/** @type {any} */ b) => b.type === "text").map((/** @type {any} */ b) => b.text).join("|")}`;
    const order = [...kept.work, kept.final].map(said).filter((s) => !s.endsWith(":"));
    assert.ok(order.indexOf("assistant:ran") >= 0 && order.indexOf("assistant:ran") < order.findIndex((s) => s.includes(blocked)), order.join("\n"));
    const notes = notesOf(await recordOf(t.runId));
    assert.ok(!notes.some((n) => n.includes("before Codex's stream had said")), notes.join("\n"));
  });

  // (fails before: no — it guards the bounds of t-codex-post-race's waits: what Codex's stream never says holds each kind
  // of hook up once a turn, said once, and is answered all the same)
  test("a hook whose call's end never reaches Filament is answered after its wait, and the turn's later ones of that tool wait for none, said once", async () => {
    fresh();
    const t = await turn(await session(), "~hooked echo hi ~noend");
    await tick();
    done();
    assert.match(await words(t.res), /^ran/);
    const late = notesOf(await recordOf(t.runId)).filter((n) => n.includes("before Codex's stream had said"));
    assert.deepEqual(late, ["codex: a hook after a Bash call came before Codex's stream had said the call ended (2 s waited): what its end brought up goes with a later hook, and the hooks after its later Bash calls this turn wait for none"]);
  });

  test("the hooks of a thread Codex's stream never names carry on after one wait, none of them the turn's, said once", async () => {
    fresh();
    done();
    const cmd = hook("block not on main");
    const t = await turn(await session(undefined, { hooks: [{ on: "pre-tool", tool: "bash", command: cmd }] }), "~hooked echo hi ~strangerhooks");
    assert.equal(await words(t.res), "ran");
    const rec = await recordOf(t.runId);
    const late = notesOf(rec).filter((n) => n.includes("before Codex's stream had said"));
    assert.deepEqual(late, ["codex: a hook of thread thr_stra came before Codex's stream had said whose it was (2 s waited): it and its thread's later hooks carry on, Filament's hooks answering the turn's own thread's calls alone"]);
    assert.equal(rec.acp?.hooks?.PreToolUse, undefined, "none reached the turn");
  });

  test("a Codex that lists no hooks runs as before: its thread trusts none, the record says why, and the composer offers no objection", async () => {
    fresh();
    done();
    const id = await session("plain/gpt-6-astra");
    const t = await turn(id, "~hooked");
    assert.equal(await words(t.res), "ran");
    const opened = lines(logs.plainCalls).filter((c) => c.method === "thread/start").at(-1);
    assert.equal(opened.params.config["hooks.state"], undefined);
    const rec = await recordOf(t.runId);
    assert.equal(rec.acp?.hooks, undefined);
    assert.ok(notesOf(rec).some((n) => n.startsWith("codex: Filament's hooks are not given to the thread — Codex did not list its hooks")), notesOf(rec).join("\n"));
    assert.notEqual((await runOf(t.runId)).meta.vetoes, true);
  });

  // (the lagged one fails before: yes — t-codex-post-race: a sub-agent thread's start comes on Codex's stream before its
  // first call, whose hook comes another way; where the hook came first, it was answered as the main thread's)
  for (const lag of ["", " ~lagged"])
    test(`the hooks of a sub-agent thread of Codex's own carry on: the turn's hooks are its main thread's, and the record says so${lag ? " — its thread's start reaching Filament after its hook" : ""}`, async () => {
      const cmd = hook("block not on main");
      const t = await turn(await session(undefined, { hooks: [{ on: "pre-tool", tool: "bash", command: cmd }] }), `~subagent${lag}`);
      assert.match(await words(t.res), /The sub-agent counted 2 files\.$/);
      const rec = await recordOf(t.runId);
      assert.ok(notesOf(rec).includes("codex: the hooks of a sub-agent thread of Codex's own carried on: Filament's hooks answer its main thread's calls alone"), notesOf(rec).join("\n"));
      assert.equal(rec.acp?.hooks?.PreToolUse, undefined, "none reached the turn");
    });

  test("a Codex that will not start with Filament's hooks among its flags starts again without them, and its turn runs as before", async () => {
    fresh();
    done();
    const t = await turn(await session("refuser/gpt-6-astra"), "~hooked");
    assert.equal(await words(t.res), "ran");
    const rec = await recordOf(t.runId);
    assert.equal(rec.acp?.hooks, undefined);
    assert.ok(notesOf(rec).some((n) => n.startsWith("codex: Filament's hooks are not given to the thread — Codex did not start with them (")), notesOf(rec).join("\n"));
  });

  test("the person's pre-compact hooks run before Codex compacts its context", async () => {
    fresh();
    const seen = join(root, "compact-seen.jsonl");
    const t = await turn(await session(undefined, { hooks: [{ on: "pre-compact", command: hook(`record "${seen}" allow`) }] }), "~compact");
    assert.equal(await words(t.res), "Compacted.");
    assert.deepEqual(lines(seen).map((e) => [e.event, e.trigger]), [["pre-compact", "auto"]]);
    assert.equal((await recordOf(t.runId)).acp?.hooks?.PreCompact, 1);
  });

  test("the hook tool is listed to no model, and a session whose agent takes no hooks this way has none", async () => {
    const hooked = serverOf(logs.calls);
    const plain = serverOf(logs.plainCalls);
    assert.ok(hooked && plain, "both threads were given Filament's server");
    for (const url of [hooked, plain]) {
      const listed = await rpc(url, "tools/list", {});
      assert.ok(Array.isArray(listed.result?.tools) && listed.result.tools.length, JSON.stringify(listed).slice(0, 300));
      assert.ok(!listed.result.tools.some((/** @type {any} */ x) => x.name === HOOK_TOOL), "never listed");
    }
    const refused = await rpc(plain, "tools/call", { name: HOOK_TOOL, arguments: { event: "Stop" } });
    assert.equal(refused.error?.code, -32601, JSON.stringify(refused));
    // Between turns, the hooked thread's hook carries on.
    const between = await rpc(hooked, "tools/call", { name: HOOK_TOOL, arguments: { event: "Stop", stop_hook_active: false } });
    assert.deepEqual(JSON.parse(between.result.content[0].text), {});
  });
});

describe("a Codex turn whose chat launches Filament's sub-agents, with Filament's hooks", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-codex-sleep-"));
  const folder = join(root, "project");
  /** The file the sub-agent's turn waits for (`~waitfor`). */
  const gate = join(root, "sub-gate");
  before(async () => {
    mkdirSync(folder);
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "codex", name: "Codex", type: "codex", acp: { command: NODE, args: [FAKE_CODEX], home: root, env: {}, cwdDefault: folder, permissions: "allow-all" } }];
        cfg.routes = [{ match: "codex/*", upstream: "codex", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  // (fails before: yes — t-codex-hook-cards: a command the sleep rule refused at Codex's hook left no card)
  test("a plain sleep while a sub-agent Codex launched runs is refused at its hook in the loop's words, and leaves its card, refused saying why", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "codex/gpt-6-astra", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const launch = { description: "Hold", prompt: `~waitfor ${gate}`, run_in_background: true };
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: `~mcpcall agent ${JSON.stringify(launch)}\n~thenshell sleep 30`, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const runId = String(res.headers.get("x-filament-request-id"));
    const runEvents = async () => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
    const end = await until(async () => (await runEvents()).find((/** @type {any} */ e) => e.type === "tool-end" && String(e.id).startsWith("then_")) || null, "the sleep's card to end");
    writeFileSync(gate, "");
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    assert.ok(said.includes(`refused:${SLEEP_REFUSAL}`), said);
    const evs = await runEvents();
    assert.ok(evs.some((/** @type {any} */ e) => e.type === "tool-start" && e.id === end.id), "its card started");
    assert.deepEqual([end.ok, end.refused, end.reason], [false, true, SLEEP_REFUSAL_REASON], JSON.stringify(end));
  });

  // (fails before: yes — t-codex-rewrite: the sleep rule judged the command as proposed, and the rewrite refused it)
  test("a command a pre-tool hook rewrote into a plain sleep while a sub-agent Codex launched runs is refused by the sleep rule, its card the sleep", async () => {
    const hooks = [{ on: "pre-tool", tool: "bash", command: hook("command sleep 30") }];
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "codex/gpt-6-astra", preset: "plain", settings: { hooks } } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const launch = { description: "Hold", prompt: `~waitfor ${gate}-rewrite`, run_in_background: true };
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: `~mcpcall agent ${JSON.stringify(launch)}\n~thenshell ls`, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const runId = String(res.headers.get("x-filament-request-id"));
    const runEvents = async () => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
    const end = await until(async () => (await runEvents()).find((/** @type {any} */ e) => e.type === "tool-end" && String(e.id).startsWith("then_")) || null, "the sleep's card to end");
    writeFileSync(`${gate}-rewrite`, "");
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    assert.ok(said.includes(`refused:${SLEEP_REFUSAL}`), said);
    const start = (await runEvents()).find((/** @type {any} */ e) => e.type === "tool-start" && e.id === end.id);
    assert.match(String(start?.args), /sleep 30/, JSON.stringify(start));
    assert.deepEqual([end.refused, end.reason], [true, SLEEP_REFUSAL_REASON], JSON.stringify(end));
  });
});
