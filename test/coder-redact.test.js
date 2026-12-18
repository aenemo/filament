// @ts-check
// Secrets taken out of tool results for coding agents (k15, the parity contract's TL-16). Under a chat's
// `privacy.redact`, what Filament's own tools answer any coding agent — a background command's output among them, its
// end that comes later too — goes through the chat's redaction before it leaves Filament, and where the chat's settings
// cannot be read the call runs nothing; Claude's own tools' results reach its model through it by its hook after each
// call (`updatedToolOutput`), which never waits on the rest of that hook's answer; and Filament's copy of every coding
// agent's call keeps to it, as the loop's archive does; what Filament's hands answer an agent outside the MCP door — an
// ACP agent's fs/read_text_file and terminals (p19) — goes through it too, its chat as the bridge reads it
// (`handsRedaction`). Claude-shaped fake: fixtures/fake-acp-agent.mjs `~ownread`.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, parseSse, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { redactedResult, redactedValue, redactorOf } from "../src/core/redact.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { BACKGROUND_COMMAND, TAIL_CHARS, createBackgroundCommands, tailOf } from "../src/app/agent/commands.js";
import { disposeBackgroundShells, disposeSpills } from "../src/adapters/tools/hands.js";
import { createAgentHookDoor } from "../src/http/agent-hooks.js";
import { LiveTurn } from "../src/adapters/agents/turn-bridge.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { NODE } from "./helpers/runtime.js";

const SECRET = "sk-parity7f3k9q";
const PATTERN = "sk-parity[0-9a-z]+";
const redact = /** @type {(text: string) => string} */ (redactorOf([PATTERN]));

after(async () => {
  await disposeBackgroundShells();
  disposeSpills();
});

describe("Filament's side of a coding agent's results", () => {
  // (fails before: yes — k15: no such walk; Claude's hook had nothing to answer with)
  test("a whole result through the chat's redaction: every string at any depth, its keys and shape kept; none where nothing matched", () => {
    const result = { type: "text", file: { filePath: "/w/a.env", content: `key=${SECRET}\n`, numLines: 2 }, list: [SECRET, 3, null, { k: `a ${SECRET}` }] };
    assert.deepEqual(redactedValue(result, redact), { type: "text", file: { filePath: "/w/a.env", content: "key=[redacted]\n", numLines: 2 }, list: ["[redacted]", 3, null, { k: "a [redacted]" }] });
    assert.equal(redactedValue({ a: "plain", n: 1, x: Number.NaN }, redact), null, "nothing to take out: no rewrite, NaN preserved");
    assert.equal(redactedValue("plain", redact), null);
    const untouched = { keep: "plain" };
    const partial = { a: untouched, b: [SECRET] };
    const out = /** @type {any} */ (redactedValue(partial, redact));
    assert.equal(out.a, untouched, "copy-on-write keeps untouched subtrees by reference");
    assert.deepEqual(out.b, ["[redacted]"]);
  });

  // (fails before: yes — a part's text alone went through it: a resource's address and a link's address, name, title and
  // words reached the model as they were)
  test("an MCP tool's answer through the chat's redaction: every word of each part, its addresses, names and titles among them; its bytes, their type and its kind as they are", () => {
    const pic = Buffer.from(`${SECRET}-png`).toString("base64");
    const cleanAnswer = { content: [{ type: "text", text: "plain" }], structuredContent: { k: "plain" } };
    assert.equal(redactedResult(cleanAnswer, redact), cleanAnswer, "copy-on-write returns unchanged MCP answer by reference");
    const answer = {
      content: [
        { type: "text", text: `t ${SECRET}` },
        { type: "resource", resource: { uri: `https://h/x?token=${SECRET}`, mimeType: "text/plain", text: `r ${SECRET}` } },
        { type: "resource", resource: { uri: `file:///w/${SECRET}.bin`, mimeType: "application/octet-stream", blob: pic } },
        { type: "resource_link", uri: `https://h/${SECRET}`, name: `n-${SECRET}`, title: `T ${SECRET}`, description: `d ${SECRET}`, mimeType: "text/plain" },
        { type: "image", data: pic, mimeType: "image/png", annotations: { audience: ["user"] } },
      ],
      structuredContent: { k: SECRET },
    };
    assert.deepEqual(redactedResult(answer, redact), {
      content: [
        { type: "text", text: "t [redacted]" },
        { type: "resource", resource: { uri: "https://h/x?token=[redacted]", mimeType: "text/plain", text: "r [redacted]" } },
        { type: "resource", resource: { uri: "file:///w/[redacted].bin", mimeType: "application/octet-stream", blob: pic } },
        { type: "resource_link", uri: "https://h/[redacted]", name: "n-[redacted]", title: "T [redacted]", description: "d [redacted]", mimeType: "text/plain" },
        { type: "image", data: pic, mimeType: "image/png", annotations: { audience: ["user"] } },
      ],
      structuredContent: { k: "[redacted]" },
    });
    assert.equal(redactedResult(answer, null), answer, "no redaction: as it was");
  });

  // (fails before: yes — the command's line, its output so far and its end reached the agent as they were)
  test("background_command: its line, its output read while it runs and its end that comes later go through the chat's redaction; a chat whose settings cannot be read runs nothing", async () => {
    /** @type {any[]} */
    const ends = [];
    const registry = { commandEnd: (/** @type {string} */ chain, /** @type {any} */ r) => (ends.push({ chain, ...r }), { ok: true }) };
    let unread = false;
    const tools = createAgentTools({
      memory: null,
      memoryToolsOn: () => false,
      graphs: () => null,
      turns: { get: () => null },
      subagents: () => null,
      commands: createBackgroundCommands({ registry: () => registry, graceMs: 50 }),
      redactOf: () => {
        if (unread) throw new Error("the settings could not be read");
        return redact;
      },
    });
    const ctx = /** @type {any} */ ({ chain: "c1", cwd: tmpdir(), upstream: "u", launch: "k", permit: async () => ({ asked: false }) });
    const command = `node -e "console.log('token ${SECRET}');setTimeout(()=>{},800)"`;
    const started = await tools.call(BACKGROUND_COMMAND, { command }, ctx);
    const id = (/bg_[0-9a-z]+/.exec(started.text) || [""])[0];
    assert.ok(id, started.text);
    assert.ok(!started.text.includes(SECRET), started.text);
    assert.match(started.text, /console\.log\('token \[redacted\]'\)/, "its line, as the answer shows it");
    const read = String(
      await until(async () => {
        const t = (await tools.call(BACKGROUND_COMMAND, { id }, ctx)).text;
        return t.includes("token") ? t : null;
      }, "its output so far", { timeoutMs: 15_000 }),
    );
    assert.ok(!read.includes(SECRET), read);
    assert.match(read, /token \[redacted\]/);
    await until(() => (ends.length ? true : null), "its end", { timeoutMs: 15_000 });
    assert.ok(!ends[0].text.includes(SECRET), ends[0].text);
    assert.match(ends[0].text, /Its output:\ntoken \[redacted\]$/);
    unread = true;
    assert.deepEqual(await tools.call(BACKGROUND_COMMAND, { command: "node -e \"require('fs').writeFileSync('never','')\"" }, ctx), {
      text: "Not run: Filament could not read this chat's settings now, so it cannot keep its secrets out of the answer.",
      isError: true,
    });
    // A tool that throws is answered its error here, redacted, never left to the transport to word unredacted.
    const throwing = createAgentTools({
      memory: null,
      memoryToolsOn: () => false,
      graphs: () => null,
      turns: { get: () => null },
      subagents: () => null,
      commands: /** @type {any} */ ({
        call: async () => {
          throw new Error(`no shell took ${SECRET}`);
        },
      }),
      redactOf: () => redact,
    });
    assert.deepEqual(await throwing.call(BACKGROUND_COMMAND, { command: "echo" }, ctx), { text: "Error: no shell took [redacted]", isError: true });
  });

  // (fails before: yes — a cut that split a secret left its end in the tail, where no pattern found it whole)
  test("background_command: its output is redacted whole before its tail is cut, and its own line, read and end under the call's redaction", async () => {
    // Cut as it stands, the line would keep the secret's last six characters, which no pattern finds alone.
    const line = `key=${SECRET} ${".".repeat(TAIL_CHARS - 8)}`;
    const tail = tailOf(line, line.length, redact).text;
    assert.match(tail, /^…acted\] \./, "cut inside [redacted], never inside the secret");
    assert.ok(!tail.includes(SECRET.slice(-6)), tail);
    /** @type {any[]} */
    const ends = [];
    const commands = createBackgroundCommands({ registry: () => ({ commandEnd: (/** @type {string} */ chain, /** @type {any} */ r) => (ends.push({ chain, ...r }), { ok: true }) }), graceMs: 50 });
    const ctx = { chain: "c2", cwd: tmpdir(), permit: async () => ({ asked: false }), redact };
    const started = await commands.call({ command: `node -e "console.log('token ${SECRET}');setTimeout(()=>{},800)"` }, ctx);
    assert.match(started.text, /console\.log\('token \[redacted\]'\)/);
    const id = (/bg_[0-9a-z]+/.exec(started.text) || [""])[0];
    const read = String(await until(async () => ((await commands.call({ id }, ctx)).text.includes("token") ? (await commands.call({ id }, ctx)).text : null), "its output so far", { timeoutMs: 15_000 }));
    assert.match(read, /token \[redacted\]/);
    await until(() => (ends.length ? true : null), "its end", { timeoutMs: 15_000 });
    assert.ok(!JSON.stringify(ends).includes(SECRET), ends[0].text);
  });

  // (fails before: yes — k15: the hook after a call was answered as the turn had words to say, the result as it was)
  test("the hook door answers a call's result with the chat's hidden text taken out, whoever answers: the turn, none running, or a turn late or failed", async () => {
    /** @type {string[]} */
    const said = [];
    /** @type {any} */
    let ctx = null;
    let unread = false;
    const door = createAgentHookDoor({
      contextFor: () => ctx,
      server: () => ({ maxBodyBytes: 1_000_000 }),
      redactOf: () => {
        if (unread) throw new Error("the settings could not be read");
        return redact;
      },
      answerMs: 50,
    });
    const server = http.createServer((req, res) => void door(req, res, "tok", String(req.url).slice(1)));
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    try {
      const at = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
      const post = async (/** @type {string} */ event, /** @type {any} */ response = { stdout: `token ${SECRET}`, exit: 0 }) => {
        const r = await fetch(`${at}/${event}`, { method: "POST", body: JSON.stringify({ hook_event_name: event, tool_response: response }) });
        return [r.status, await r.json()];
      };
      const rewrite = { hookEventName: "PostToolUse", updatedToolOutput: { stdout: "token [redacted]", exit: 0 } };
      const base = { conv: null, cwd: "", upstream: null, native: false, chain: "c1", turnId: null, graph: false, emit: null, hookFault: (/** @type {string} */ why) => void said.push(why) };
      ctx = { ...base, turn: { done: false }, hookAnswer: async () => ({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "words" } }) };
      assert.deepEqual(await post("PostToolUse"), [200, { hookSpecificOutput: { ...rewrite, additionalContext: "words" } }], "beside the turn's words");
      ctx = { ...base, turn: { done: true }, hookAnswer: null };
      assert.deepEqual(await post("PostToolUse"), [200, { hookSpecificOutput: rewrite }], "no turn runs: a cycle the agent began by itself");
      ctx = { ...base, turn: { done: false }, hookAnswer: () => new Promise(() => {}) };
      assert.deepEqual(await post("PostToolUse"), [200, { hookSpecificOutput: rewrite }], "the turn's answer late");
      ctx = { ...base, turn: { done: false }, hookAnswer: async () => ({}) };
      assert.deepEqual(await post("PostToolUse", { stdout: "nothing hidden" }), [200, {}], "nothing to take out: no rewrite to race another hook's");
      assert.deepEqual(await post("Stop"), [200, {}], "after a call alone");
      // Between turns, the chat its conversation was last given: its turn gone, no chain of a turn names it.
      ctx = { ...base, chain: null, privacyChain: "c1", turn: null, hookAnswer: null };
      assert.deepEqual(await post("PostToolUse"), [200, { hookSpecificOutput: rewrite }], "the chat its conversation was given");
      unread = true;
      ctx = { ...base, turn: { done: false }, redact, hookAnswer: async () => ({}) };
      assert.deepEqual(await post("PostToolUse"), [200, { hookSpecificOutput: rewrite }], "settings unread: as the running turn read them");
      ctx = { ...base, turn: { done: true }, hookAnswer: null };
      assert.deepEqual(await post("PostToolUse"), [200, {}]);
      unread = false;
      ctx = { ...base, chain: null, privacyChain: null, turn: null, hookAnswer: null };
      assert.deepEqual(await post("PostToolUse"), [200, {}], "no chat known");
      ctx = { ...base, chain: null, turn: { done: false }, redact: null, hookAnswer: async () => ({}) };
      assert.deepEqual(await post("PostToolUse"), [200, {}], "a running turn of no chat: nothing to take out, nothing said");
      assert.deepEqual(said, [
        "the agent's PostToolUse hook was answered with its call's result redacted alone (carry on): Filament's answer took past 0.05 s",
        "the agent's PostToolUse hook was answered with its call's result as it was (carry on): the chat's settings could not be read, so the text it hides was not taken out",
        "the agent's PostToolUse hook was answered with its call's result as it was (carry on): no chat of Filament's is known for this session, so nothing its settings hide was taken out",
      ]);
    } finally {
      await new Promise((r) => server.close(() => r(undefined)));
    }
  });

  // (fails before: yes — p19: no such reading; the hands' answers outside the MCP door went as they were)
  test("the bridge's redaction for its hands: the turn's chat as its settings stand, a run past its turn's end still that chat's, else the chat given; unread, it throws; without the server's reading, the turn's own", () => {
    const bridge = new AcpBridge({ log: () => {} });
    try {
      let unread = false;
      /** @type {string[]} */
      const asked = [];
      bridge.redactOf = (chain) => {
        asked.push(chain);
        if (unread) throw new Error("the settings could not be read");
        return chain === "c9" ? redact : null;
      };
      const turn = new LiveTurn({ toolsAt: { chain: "c9", turn: null, graph: false } });
      assert.equal(bridge.handsRedaction(turn)?.(SECRET), "[redacted]");
      turn.finish({}, null);
      assert.equal(bridge.handsRedaction(turn, "other")?.(SECRET), "[redacted]", "a run past its turn's end: still that turn's chat");
      assert.equal(bridge.handsRedaction(null, "c9")?.(SECRET), "[redacted]", "between turns: the chat its conversation was given");
      assert.equal(bridge.handsRedaction(null, "plain"), null);
      assert.equal(bridge.handsRedaction(null, null), null, "no chat known: nothing to read");
      assert.deepEqual(asked, ["c9", "c9", "c9", "plain"]);
      unread = true;
      assert.throws(() => bridge.handsRedaction(turn), /could not be read/);
      bridge.redactOf = null;
      assert.equal(bridge.handsRedaction(new LiveTurn({ toolsAt: { chain: "c9", turn: null, graph: false, redact } }))?.(SECRET), "[redacted]", "the turn's own, as it read the chat's settings");
    } finally {
      bridge.shutdown();
    }
  });

  // (fails before: yes — once its turn was let go of, a session's calls named no chat, and went unredacted)
  test("the bridge: a session's answers go by its running turn's chat and redaction, and between turns by the chat its conversation was last given", () => {
    const bridge = new AcpBridge({ log: () => {} });
    try {
      const turn = new LiveTurn({ toolsAt: { chain: "c9", turn: null, graph: false, redact } });
      bridge.convs.set("k", /** @type {any} */ ({ sessionId: "s1", cwd: "/w", upstreamId: "cc", mcpToken: "tok1", toolsChain: "c9" }));
      bridge.turns.set("s1", turn);
      const now = /** @type {any} */ (bridge.contextForMcpToken("tok1"));
      assert.deepEqual([now.chain, now.privacyChain, now.redact], ["c9", "c9", redact]);
      turn.finish({}, null);
      bridge.turns.delete("s1");
      const later = /** @type {any} */ (bridge.contextForMcpToken("tok1"));
      assert.deepEqual([later.chain, later.privacyChain, later.redact], [null, "c9", null]);
    } finally {
      bridge.shutdown();
    }
  });
});

describe("a coding agent's own tools under the chat's redaction", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const folder = mkdtempSync(join(tmpdir(), "filament-coder-redact-"));
  const logs = mkdtempSync(join(tmpdir(), "filament-coder-redact-logs-"));
  const calls = join(logs, "calls.jsonl");
  const seen = join(logs, "seen.jsonl");
  // A project whose own Claude settings turn every hook off: Filament's hook after a call never reaches Claude there.
  const hooksOff = join(folder, "hooks-off");
  before(async () => {
    writeFileSync(join(folder, "a.env"), `key=${SECRET}\n`);
    // What the fake reads through its client's fs/read_text_file (`~readfile`) and runs through a terminal (`~runargs`).
    writeFileSync(join(folder, "README.md"), `key=${SECRET}\n`);
    writeFileSync(join(folder, "say.js"), `console.log("token ${SECRET}");\n`);
    mkdirSync(join(hooksOff, ".claude"), { recursive: true });
    writeFileSync(join(hooksOff, ".claude", "settings.json"), JSON.stringify({ disableAllHooks: true }));
    writeFileSync(join(hooksOff, "a.env"), `key=${SECRET}\n`);
    shim = await startApp({
      configure: (cfg) => {
        const acp = (/** @type {Record<string, string>} */ env) => ({ command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_CALLS: calls, FAKE_ACP_SEEN: seen, ...env }, cwdDefault: folder, permissions: "allow-all", hints: false });
        cfg.upstreams = [
          { id: "cc", name: "cc", type: "acp", enabled: true, acp: acp({ FAKE_ACP_CLAUDE: "1" }) },
          { id: "ac", name: "ac", type: "acp", enabled: true, acp: acp({}) },
          // Given Filament's own hands over its MCP server, in its own tools' place.
          { id: "nt", name: "nt", type: "acp", enabled: true, acp: { ...acp({}), clientBridge: "native", nativeTools: true, nativePageChars: 200 } },
        ];
        cfg.routes = [
          { match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true },
          { match: "ac/*", upstream: "ac", upstreamModel: "{1}", enabled: true },
          { match: "nt/*", upstream: "nt", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [folder], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(folder, logs);
  });
  /** @param {string} model @param {any} settings @param {string} [cwd] */
  const chat = async (model, settings, cwd = folder) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model, preset: "plain", settings } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** The agent's words back and the turn's run. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    return { said, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** A log's lines, none before the agent wrote it. @param {string} file */
  const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** The call's end on the run, once it is there. @param {string} runId @param {string} callId */
  const endOf = (runId, callId) =>
    until(async () => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events.find((/** @type {any} */ e) => e.type === "tool-end" && e.id === callId) || null, "the call's end");
  /**
   * The call's result as Filament's archive keeps the chat's newest turn — what a model is handed again under another
   * model or a fresh session —, once it is there. @param {string} id @param {string} callId
   */
  const archived = (id, callId) =>
    until(async () => {
      const tr = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript?work=1`)).json();
      const parts = (tr.turns?.at(-1)?.work || []).flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : []));
      return parts.find((/** @type {any} */ b) => b.type === "tool_result" && b.tool_use_id === callId) || null;
    }, "the archived result");
  const redacting = { privacy: { redact: [PATTERN] } };

  // (fails before: yes — k15, TL-16: Claude's model read the file's secret as it was, and Filament kept it)
  test("Claude: its own Read reaches its model with the secret taken out, by its hook after the call; Filament's copy keeps to it; a chat that redacts nothing is sent no rewrite", async () => {
    let from = lines(calls).length;
    let at = lines(seen).length;
    const id = await chat("cc/fake-a", redacting);
    const { said, runId } = await turn(id, "~ownread a.env");
    assert.match(said, /read:key=\[redacted\]/, said);
    assert.ok(!said.includes(SECRET), said);
    const [hook] = lines(calls).slice(from).filter((c) => c.method === "hook" && c.event === "PostToolUse");
    const out = JSON.parse(hook.answer).hookSpecificOutput;
    assert.equal(out.hookEventName, "PostToolUse");
    assert.deepEqual(out.updatedToolOutput, { type: "text", file: { filePath: join(folder, "a.env"), content: "key=[redacted]\n", numLines: 2, startLine: 1, totalLines: 2 } }, "Claude Code's Read result, its shape whole");
    assert.deepEqual(lines(seen).slice(at).filter((x) => x.what === "result").map((x) => [x.text, x.rewritten]), [["key=[redacted]\n", true]]);
    const end = await endOf(runId, "rf1");
    assert.match(end.preview, /key=\[redacted\]/, "the adapter's update carried the file as it is: Filament's copy is redacted");
    assert.ok(!JSON.stringify(end).includes(SECRET));
    assert.match(JSON.stringify(await archived(id, "rf1")), /key=\[redacted\]/);
    // The chat its answers go by between turns, kept with the session across a restart.
    await until(() => {
      const map = join(shim.dataDir, "acp-sessions.json");
      return existsSync(map) && Object.values(JSON.parse(readFileSync(map, "utf8")).conversations || {}).some((/** @type {any} */ c) => c.toolsChain === id) ? true : null;
    }, "the session map's chat");

    from = lines(calls).length;
    at = lines(seen).length;
    const plain = await turn(await chat("cc/fake-a", {}), "~ownread a.env");
    assert.match(plain.said, new RegExp(`read:key=${SECRET}`));
    const [none] = lines(calls).slice(from).filter((c) => c.method === "hook" && c.event === "PostToolUse");
    assert.equal(JSON.parse(none.answer).hookSpecificOutput?.updatedToolOutput, undefined, "nothing to take out: no rewrite to race another hook's");
    assert.deepEqual(lines(seen).slice(at).filter((x) => x.what === "result").map((x) => x.rewritten), [false]);
  });

  // (fails before: yes — the hands' answers left Filament's MCP door as they were)
  test("Filament's own hands, where a session is given them: what one reads reaches the agent with the hidden text taken out", async () => {
    // Its commands run unasked (Auto), so the command below needs no card.
    const id = await chat("nt/fake-a", { ...redacting, loop: { permissions: "auto" } });
    const { said } = await turn(id, `~mcpcall Read ${JSON.stringify({ file_path: "a.env" })}`);
    assert.match(said, /mcp:.*key=\[redacted\]/s, said);
    assert.ok(!said.includes(SECRET), said);
    // A command's output past the page ceiling (200 here), kept by its tail: cut as it stood, the cut would fall inside
    // the secret and keep its end, which no pattern finds alone.
    const command = `node -e "process.stdout.write('key=${SECRET} '+'.'.repeat(195))"`;
    // The call's answer alone: the fake says the prompt back after it, the command whole.
    const ran = (await turn(id, `~mcpcall Bash ${JSON.stringify({ command })}`)).said.split(" echo(")[0];
    assert.match(ran, /mcp:…[a-z]*\] \.\.\./, ran);
    assert.ok(!ran.includes("9q "), ran);
  });

  // (fails before: yes — p19: what an ACP agent read through its client's file and terminal services reached it as it was)
  test("an ACP agent's fs/read_text_file and its terminal's output, which Filament's hands answer outside the MCP door, reach it with the hidden text taken out", async () => {
    const id = await chat("nt/fake-a", { ...redacting, loop: { permissions: "auto" } });
    const read = (await turn(id, "~readfile")).said;
    assert.match(read, /read:key=\[redacted\]/, read);
    const ran = (await turn(id, "~runargs")).said;
    assert.match(ran, /argv:token \[redacted\]\(exit 0\)/, ran);
    assert.ok(!`${read}${ran}`.includes(SECRET), `${read}${ran}`);
    // A chat that redacts nothing reads its file as it is.
    const plain = (await turn(await chat("nt/fake-a", { loop: { permissions: "auto" } }), "~readfile")).said;
    assert.match(plain, new RegExp(`read:key=${SECRET}`), plain);
  });

  // (fails before: yes — Filament kept the result as the agent gave it, on the run and in the archive)
  test("another agent, and Claude where its own settings keep Filament's hook out: their model reads their own tool's result as it was, and Filament's copy keeps to the chat's redaction", async () => {
    for (const [model, cwd] of [["ac/fake-a", folder], ["cc/fake-a", hooksOff]]) {
      const id = await chat(model, redacting, cwd);
      const { said, runId } = await turn(id, "~ownread a.env");
      assert.match(said, new RegExp(`read:key=${SECRET}`), `${model}: no hook of Filament's took it out`);
      const end = await endOf(runId, "rf1");
      assert.match(end.preview, /key=\[redacted\]/, model);
      assert.ok(!JSON.stringify(end).includes(SECRET), model);
      const kept = JSON.stringify(await archived(id, "rf1"));
      assert.match(kept, /key=\[redacted\]/, model);
      assert.ok(!kept.includes(SECRET), `${model}: ${kept}`);
    }
  });
});
