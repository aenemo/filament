// @ts-check
// When what a chat sends ahead of its history changed — Filament updated, an MCP server connected, a tool switched —
// the person's next message stops on the card that asks before a message goes (the owner's of 11-06: "a card should be
// shown about it that do you wanna update the session with latest stuff that is added or want to continue with current
// one"). In the loop every request sends them as they stand, so a warm cache would be written whole again; a coding
// agent's session that goes on can keep what it already loaded in its old form. Send as it is goes on, and the chat keeps the new print.
import { countedUpstream } from "./helpers/counted-upstream.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, copyFakeAcp, startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { NODE } from "./helpers/runtime.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { removeDirs } from "./helpers/wait.js";
import { resumeWords } from "../src/app/sessions/cache-clock.js";
import { predictNextRead } from "../src/ui/harness/widgets/cache.js";

const UPDATED = "Filament was updated: what it tells the agent, or its tools, changed";

describe("the words of the question", () => {
  test("what changed, and what going on costs: the loop's cache write, an agent's old tools; a cold question says it too", () => {
    const model = { kind: /** @type {const} */ ("model"), name: "brain-model", from: /** @type {const} */ ("copy") };
    const base = { idleMs: 60_000, held: 40_000, estimated: true, window: 200_000, usable: 170_000, cache: null };
    assert.equal(resumeWords({ ...base, why: "changed", changes: ["tools switched off: bash"], reads: model }), "What this chat sends ahead of its history changed (tools switched off: bash), so going on writes all ≈40,000 tokens of its 200,000-token window to brain-model's cache again, at a write's price — making room first leaves less to write. Send it as it is, or make room first?");
    assert.match(resumeWords({ ...base, why: "changed", changes: [UPDATED], reads: { kind: "agent", name: "Claude Code", from: "session" } }), /^What Claude Code is given ahead of this chat changed \(Filament was updated.+\): its session goes on, and what it already loaded there can keep its old form .+ Making room first starts a fresh session from the compaction, which reads it all anew/);
    const cold = resumeWords({ ...base, why: "cold", changes: ["MCP server linear connected"], reads: model, cache: { state: "cold", idleMs: 3_700_000, ttlMs: 300_000, leftMs: 0, seen: false } });
    assert.match(cold, /the cache has gone cold.+ What it sends ahead of its history changed too: MCP server linear connected\. Send it as it is/);
  });
});

describe("the Cache widget's next turn", () => {
  // (fails before: yes — a warm cache predicted the whole history read, though the next request writes it again)
  test("what the chat sends ahead changed: the loop's next turn writes it all again, asked while warm; an agent's asks first, its cache carried where it goes on", () => {
    const loop = predictNextRead({ carried: 0.95, changed: ["tools switched off: bash"] });
    assert.deepEqual(loop, { share: 0, words: "What this chat sends ahead of its history changed (tools switched off: bash), so the next turn writes the whole prompt again, warm as the cache is. Your next message asks first: compacting before it leaves less to write." });
    const coldLoop = predictNextRead({ carried: 0.95, cold: true, changed: ["tools switched off: bash"] });
    assert.equal(coldLoop.share, 0);
    assert.doesNotMatch(coldLoop.words, /asks first/, "a cold cache is written whole anyway, and nothing asks");
    const agent = predictNextRead({ carried: 0.9, agent: true, changed: [UPDATED] });
    assert.equal(agent.share, 0.9);
    assert.match(agent.words, /^What the agent is given changed \(Filament was updated.+\)\. Your next message asks first: going on keeps its session and cache, though what it already loaded can keep its old form/);
    assert.equal(predictNextRead({ carried: 0.9, agent: true, cold: true, changed: [UPDATED] }).share, 0, "an expired cache is expired whatever changed");
    assert.equal(predictNextRead({ carried: 0.95, changed: [] }).share, 0.95, "nothing changed: the history carries over");
    assert.equal(predictNextRead({ carried: 0.95, wouldCompact: true, changed: ["tools switched off: bash"] }).share, 0.03, "a compaction restarts it anyway");
  });
});

describe("a chat of the loop", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-prefix-changed-"));
    // Its replies read the cache: a warm one, for five minutes after a turn.
    up = await countedUpstream(async (c) => (c.kind === "anthropic" ? anthropicReply((c.body?.tools || []).length ? "ok" : "A title", { model: "brain-model" }) : undefined));
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await up?.close();
    await removeDirs(shim?.dataDir, root);
  });
  /** @returns {any} */
  const archive = () => shim.app.memory.archive;
  const chat = async () => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { loop: { permissions: "auto" } } } });
    assert.equal(created.status, 200, await created.clone().text());
    return String((await created.json()).id);
  };
  /** @param {string} id @param {string} content @param {boolean} [sendAsIs] */
  const send = async (id, content, sendAsIs = false) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content, ...(sendAsIs ? { sendAsIs: true } : {}) } });
    return { status: r.status, body: /** @type {any} */ (await r.json().catch(() => null)) };
  };
  /** @param {string} id @param {any} patch */
  const patch = async (id, patch) => assert.equal((await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch } })).status, 200);

  // (fails before: yes — the message went, and the warm cache was written whole again unasked)
  test("a tool switched off while the cache is warm: the next message asks, Send as it is goes, and the one after goes unasked", async () => {
    const id = await chat();
    // Long enough that a summary makes room: a chat nothing can make smaller is not asked (X11, below).
    assert.equal((await send(id, `one ${"words ".repeat(800)}`)).status, 200);
    const kept = archive().getChain(id).meta.prefixSent;
    assert.equal(kept?.v, 1, "the turn kept the print it sent");
    assert.equal(kept.head, 0, "standing on no compaction");
    assert.deepEqual((await shim.app.sessions.preview(id, {})).current.printChanged, [], "nothing changed yet");
    await patch(id, { loop: { tools: { bash: false } } });
    // The Cache widget's preview says it, before any message.
    assert.deepEqual((await shim.app.sessions.preview(id, {})).current.printChanged, ["tools switched off: bash"]);
    const asked = await send(id, "two");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.equal(q?.why, "changed", JSON.stringify(asked.body));
    assert.deepEqual(q.changes, ["tools switched off: bash"]);
    assert.equal(q.cache?.state, "warm");
    assert.match(String(asked.body.error), /^What this chat sends ahead of its history changed \(tools switched off: bash\)/);
    assert.equal((await send(id, "two", true)).status, 200, "Send as it is goes");
    assert.deepEqual(archive().getChain(id).meta.prefixSent.off, ["bash"], "and the chat keeps the print it sent");
    assert.equal((await send(id, "three")).status, 200, "nothing changed since: no question");
  });

  // (fails before: yes — nothing was weighed against what the chat last sent)
  test("Filament updated: the print the chat kept is no longer the build's — asked while warm, never once switched off", async () => {
    const id = await chat();
    assert.equal((await send(id, `one ${"words ".repeat(800)}`)).status, 200);
    const old = () => archive().mergeMeta(id, { prefixSent: { ...archive().getChain(id).meta.prefixSent, build: "0000000000000000" } });
    old();
    const warm = await send(id, "two");
    assert.equal(warm.status, 409);
    assert.deepEqual((warm.body?.errorBody?.resumeQuestion ?? warm.body?.resumeQuestion)?.changes, [UPDATED]);
    // Switched off, it asks nothing for this.
    await patch(id, { context: { compaction: { changeQuestion: false } } });
    assert.equal((await send(id, "two")).status, 200);
  });

  // (fails before: no — nothing was asked then; it guards the skip, and fails where a compaction since is not weighed)
  test("a compaction since the chat's last print: the history it writes again is small, and nothing is asked", async () => {
    const id = await chat();
    // Long enough that a summary makes room.
    assert.equal((await send(id, `one ${"words ".repeat(800)}`)).status, 200);
    assert.equal((await send(id, `two ${"words ".repeat(800)}`)).status, 200);
    archive().mergeMeta(id, { prefixSent: { ...archive().getChain(id).meta.prefixSent, build: "0000000000000000" } });
    const made = await shim.api(`/api/sessions/${encodeURIComponent(id)}/compact`, { method: "POST", body: { method: "summary" } });
    assert.equal(made.status, 200, await made.clone().text());
    assert.equal((await send(id, "three")).status, 200);
  });
});

/**
 * A program of an agent's name: the fake beside a shim of npm's kind on Windows, whose script Filament runs with its
 * own Node; elsewhere a script. @param {string} root @param {string} name
 */
const programNamed = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};

describe("a coding agent's session", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-prefix-changed-agent-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    const agy = programNamed(root, "agy");
    // A variable of Filament's own that one agent's processes are started without: said once of each.
    process.env.FILAMENT_TEST_WITHHELD = "1";
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CALLS: join(root, "calls.jsonl"), FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_SESSION_CAPS: "resume,close" };
        // An agent that compacts its own context and hands Filament no summary of it (`/compact`), its session forked
        // for a summary of Filament's: once as it writes one, once as it fails to.
        const bare = { ...env, FAKE_ACP_CLAUDE: "1", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_COMPACT_FORM: "tool", FAKE_ACP_SESSION_CAPS: "resume,close,fork" };
        cfg.upstreams = [
          { id: "ag", name: "ag", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "bare", name: "bare", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env: bare, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "barefail", name: "barefail", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env: { ...bare, FAKE_ACP_SUMMARY_FAIL: "1" }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          // One the catalogue reads as Antigravity, which reads its tools anew as its session opens again.
          { id: "agy", name: "agy", type: "acp", acp: { command: agy, args: [], env: { ...env, FAKE_ACP_AGY: "1" }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "held", name: "held", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, envRemove: ["FILAMENT_TEST_WITHHELD"], cwdDefault: projDir, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = ["ag", "bare", "barefail", "agy", "held"].map((u) => ({ match: `${u}/*`, upstream: u, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    delete process.env.FILAMENT_TEST_WITHHELD;
    await removeDirs(root);
  });
  /** @returns {any} */
  const archive = () => shim.app.memory.archive;
  /** A print kept before Filament updated. */
  const OLD = "0000000000000000";
  /** A chat of the agent's: `model` names it. @param {string} [model] */
  const open = async (model = "ag/fake-a") => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain" } });
    assert.equal(created.status, 200, await created.clone().text());
    return String((await created.json()).id);
  };
  /** A message as the page sends it: its answer, and what its turn noted. @param {string} id @param {string} content @param {boolean} [sendAsIs] */
  const send = async (id, content, sendAsIs = false) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content, ...(sendAsIs ? { sendAsIs: true } : {}) } });
    const body = /** @type {any} */ (await r.json().catch(() => null));
    const rid = r.headers.get("x-filament-request-id");
    const rec = r.status === 200 && rid ? await shim.record(rid) : null;
    return { status: r.status, body, notes: /** @type {string[]} */ ([...(rec?.priorChanges || []), ...(rec?.changes || [])]).join("\n") };
  };
  /** @param {string} id @param {any} patch */
  const patch = async (id, patch) => {
    const set = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch } });
    assert.equal(set.status, 200, await set.clone().text());
  };
  /** The session methods the agents were sent that open one: new, load, resume. */
  const opened = () =>
    readFileSync(join(root, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((c) => String(c.method || c.kind || "")).filter((m) => /^session\/(new|load|resume)$/.test(m));
  /** The bridge's record of the chat's live session. @param {string} id @returns {any} */
  const convOf = (id) => [.../** @type {any} */ (shim.app).acp.convs.values()].find((x) => x.sessionId && x.toolsChain === id) || null;
  /**
   * The session as if it had first read Filament's tools otherwise, as one opened under another build would have: `as`
   * makes that read from what it read. @param {string} id @param {(own: Record<string, any>) => Record<string, any>} as
   */
  const readAs = (id, as) => {
    const c = convOf(id);
    assert.ok(c?.toolsRead?.filament, `what the session first read: ${JSON.stringify(Object.keys(c?.toolsRead || {}))}`);
    c.toolsRead = { ...c.toolsRead, filament: as(c.toolsRead.filament) };
  };
  /** A tool of Filament's the session read, gone since. @param {Record<string, any>} own */
  const retired = (own) => ({ ...own, retired_tool: { k: { t: "object" }, p: { what: { t: "string" } }, r: ["what"] } });
  /** The session as if a tool it first read had taken its input otherwise, which the print sees nothing of: its name. @param {string} id */
  const inputMoved = (id) => {
    let name = "";
    readAs(id, (own) => {
      name = Object.keys(own).sort()[0];
      return { ...own, [name]: { ...own[name], p: { ...own[name].p, retired_field: { t: "string" } } } };
    });
    return name;
  };
  const LET_GO = (/** @type {string} */ title, /** @type {string} */ what) => new RegExp(`acp: ${title} keeps the tool definitions session \\w{8} first read, and ${what} since: the session was let go, and this turn starts a fresh one from Filament's copy of the conversation`);

  // (fails before: yes — the agent's resumed session went on with the tools it first loaded, unsaid)
  test("Filament updated, a tool the session holds defined anew: asked, in its own session; Send as it is goes on in it, and keeps the print", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    // The chat grew past what the agent brings of its own (its first count, the share no way removes): making room first
    // would leave less, so the next message asks (X11).
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    const kept = archive().getChain(id).meta.agentPrintSent;
    assert.equal(kept?.v, 1, "its fresh session's print is kept");
    assert.equal(typeof kept.tools, "string", "with Filament's tool definitions as the build gives them");
    assert.equal(archive().getChain(id).meta.prefixSent, undefined, "the loop's is not an agent's");
    archive().mergeMeta(id, { agentPrintSent: { ...kept, build: OLD, tools: OLD } });
    const asked = await send(id, "two");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.deepEqual([q?.why, q?.changes, q?.reads?.from], ["changed", [UPDATED], "session"]);
    assert.equal((await send(id, "two", true)).status, 200);
    assert.equal(archive().getChain(id).meta.agentPrintSent.build, kept.build, "Send as it is keeps the print as it stands");
    assert.equal((await send(id, "three")).status, 200, "nothing changed since: no question");
  });

  // (fails before: yes — a18: an update that moved none of Filament's tool definitions asked all the same, though the
  // session that goes on reads the build's words as they stand)
  test("Filament updated, its tool definitions as they were: the session goes on unasked, and the chat keeps the new print", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    const kept = archive().getChain(id).meta.agentPrintSent;
    archive().mergeMeta(id, { agentPrintSent: { ...kept, build: OLD } });
    const before = opened().length;
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.equal(archive().getChain(id).meta.agentPrintSent.build, kept.build, "the new print is kept");
    assert.deepEqual(opened().slice(before), [], "in its own session");
  });

  // (fails before: yes — a flow's line into its team box's chat went as Send as it is: on a team led by a coding agent the
  // print was kept as sent, though the session that went on kept what it had loaded, so the person's next message asked
  // nothing; and the line counted as the person's own for the chat's letters)
  test("Filament's own turn (a flow's line into its team box's chat): past the question, as a wake goes — never the person's Send as it is, nor their message", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    const kept = archive().getChain(id).meta.agentPrintSent;
    archive().mergeMeta(id, { agentPrintSent: { ...kept, build: OLD, tools: OLD }, letters: { tagged: [], wrote: [], alone: 3, asks: {} } });
    const own = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content: "go on ~holds 40000", byFilament: true } });
    assert.equal(own.status, 200, await own.clone().text());
    assert.equal(archive().getChain(id).meta.agentPrintSent.build, OLD, "the session went on with what it had loaded: no new print is kept");
    assert.equal(archive().getChain(id).meta.letters?.alone, 3, "no message of the person's: its letters since they wrote count on");
    const asked = await send(id, "two");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    assert.deepEqual((asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion)?.changes, [UPDATED], "the person's next message asks");
    assert.equal((await send(id, "two", true)).status, 200);
    assert.equal(archive().getChain(id).meta.letters?.alone, 0, "the person's own message: from none again");
  });

  /**
   * A chat whose newest turn a restart cut off, after Filament updated under its session: its row still running from
   * before this Filament started, the print its session kept no longer the build's (`was`). `first`: the messages
   * before it. @param {string[]} first @param {any} was
   */
  const cutAfterUpdate = async (first, was) => {
    const id = await open();
    for (const m of first) assert.equal((await send(id, m)).status, 200);
    const kept = archive().getChain(id).meta.agentPrintSent;
    archive().mergeMeta(id, { agentPrintSent: { ...kept, ...was } });
    const cut = archive().beginTurn(id, { requestId: `cut-${id}`, model: "ag/fake-a", upstream: "ag", client: "harness", window: "harness", running: true, userMessage: { role: "user", content: [{ type: "text", text: "the cut one" }] } });
    archive().mergeTurnMeta(cut.turnId, { running: 1 });
    return { id, kept };
  };
  /** The turn Filament sends to go on with the cut one: what it noted. @param {string} id */
  const resume = async (id) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { by: "resume", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const rec = await shim.record(String(r.headers.get("x-filament-request-id")));
    return /** @type {string[]} */ ([...(rec.priorChanges || []), ...(rec.changes || [])]).join("\n");
  };

  // (fails before: yes — a18: the turn Filament sent after a restart went on in the agent's session, which called its
  // tools as it first read them, one of them now taking its input otherwise)
  test("a turn a restart cut off, a tool its session first read taking its input otherwise since: a fresh session reads them as they stand, unasked, and the person's next message asks nothing", async () => {
    const { id, kept } = await cutAfterUpdate(["one ~holds 5000", "two"], { build: OLD, tools: OLD });
    const name = inputMoved(id);
    const before = opened().length;
    const notes = await resume(id);
    assert.deepEqual(opened().slice(before), ["session/new"], notes);
    assert.match(notes, LET_GO("ag", `Filament's ${name} takes its input otherwise`));
    assert.deepEqual(archive().getCompactions(id), [], "nothing folded or summarised");
    assert.equal(archive().getChain(id).meta.agentPrintSent.build, kept.build, "the print its fresh session read is kept");
    assert.equal(convOf(id)?.toolsRead?.filament?.[name]?.p?.retired_field, undefined, "the fresh session's own first read");
    const next = await send(id, "four");
    assert.equal(next.status, 200, "the person's next message asks nothing");
    assert.doesNotMatch(next.notes, /keeps the tool definitions/);
  });

  // (fails before: yes — as above, with nothing moved: the next message asked)
  test("a turn a restart cut off, its tool definitions as they were: it goes on in its session, and keeps the print", async () => {
    const { id, kept } = await cutAfterUpdate(["one ~holds 5000", "two"], { build: OLD });
    const before = opened().length;
    const notes = await resume(id);
    assert.ok(!opened().slice(before).includes("session/new"), `it went on in its session: ${JSON.stringify(opened().slice(before))}`);
    assert.doesNotMatch(notes, /keeps the tool definitions/);
    assert.equal(archive().getChain(id).meta.agentPrintSent.build, kept.build);
    assert.equal((await send(id, "four")).status, 200, "the person's next message asks nothing");
  });

  /** What the chat's session holds of what its print weighs, as its bridge keeps it. @param {string} id */
  const holds = (id) => ["browser", "skill"].filter((n) => (n === "browser" ? convOf(id)?.toolsBrowser : convOf(id)?.toolsSkills) === true);

  // (fails before: yes — k19: a switch of Filament's tools opened the agent's session again, its prompt cache written
  // anew, and nobody was asked; then a18: the session it opened again kept the browser's tools as it first read them)
  test("the browser switched off in a chat a way makes smaller: asked first; Send as it is goes on in its session, not opened again, and the message after goes unasked", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    const first = archive().getChain(id).meta.agentPrintSent?.gives;
    assert.ok(first.includes("browser"), "the browser is on");
    assert.deepEqual(first, holds(id), "the print says what the session holds");
    await patch(id, { plugins: { browser: false } });
    const asked = await send(id, "two");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    assert.deepEqual((asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion)?.changes, ["the browser switched off"]);
    const before = opened().length;
    const went = await send(id, "two", true);
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.match(went.notes, /acp: ag keeps the tool definitions session \w{8} first read, and Filament's .+ (is|are) gone since: it goes on in it as it is, as you chose Send as it is/);
    assert.equal(archive().getChain(id).meta.agentPrintSent.gives.includes("browser"), false, "the chat keeps the print it sent");
    const served = await /** @type {any} */ (shim.app).mcp.readFor(convOf(id).mcpToken);
    assert.equal("browser" in served.read.filament, false, "its address serves the browser no more: the agent holds its definition, and a call of it is refused");
    const next = await send(id, "three");
    assert.equal(next.status, 200, "nothing changed since: no question");
    assert.doesNotMatch(next.notes, /keeps the tool definitions/);
    assert.deepEqual(opened().slice(before), [], "neither opened again nor fresh: it keeps what it first read, and no tool came");
  });

  // (fails before: yes — a18: a session that keeps the tools it first read went on calling the browser's, gone)
  test("the browser switched off in a short chat no way makes smaller: unasked, a fresh session reads its tools as they stand; on again, its session opens again to take them in; off and on before a message moves nothing", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    await patch(id, { plugins: { browser: false } });
    let before = opened().length;
    const off = await send(id, "two");
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.deepEqual(opened().slice(before), ["session/new"], off.notes);
    assert.match(off.notes, LET_GO("ag", "Filament's .+ (is|are) gone"));
    assert.equal(archive().getChain(id).meta.agentPrintSent.gives.includes("browser"), false, "the print its fresh session read");
    await patch(id, { plugins: { browser: true } });
    before = opened().length;
    const on = await send(id, "three");
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.deepEqual(opened().slice(before), ["session/resume"], "opened again for the tools that came, not fresh");
    assert.doesNotMatch(on.notes, /keeps the tool definitions/);
    await patch(id, { plugins: { browser: false } });
    await patch(id, { plugins: { browser: true } });
    before = opened().length;
    const back = await send(id, "four");
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual(opened().slice(before), [], "switched back before a message: nothing moved");
  });

  // (fails before: yes — a18: there was no record of what a session first read; then the review of a18: a session that
  // went on was recorded holding a tool it never listed, which its agent reads only as the session opens again)
  test("a tool new since the session first read its tools: it goes on in its session, which holds what it first read until it opens again", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    let name = "";
    readAs(id, (own) => {
      name = Object.keys(own).sort()[0];
      return Object.fromEntries(Object.entries(own).filter(([n]) => n !== name));
    });
    const before = opened().length;
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.deepEqual(opened().slice(before), []);
    assert.doesNotMatch(went.notes, /keeps the tool definitions/);
    assert.equal(convOf(id).toolsRead.filament[name], undefined, "not listed to it until its session opens again");
  });

  // (fails before: yes — the lead's reply to lt_a9458d1c: a saved agent's edit moved the agent tool's word, which opened
  // Claude Code's session again for nothing it takes from a reopen: a new process and a cold prefix)
  test("the agent tool's word moved, its input only taking more (a saved agent added): the session neither opens again nor goes fresh, and the same word is weighed once", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    // As the session opened before the agent was saved: another word, and one value fewer where the input names them.
    const word = convOf(id).toolsLaunch;
    convOf(id).toolsLaunch = "an earlier word";
    readAs(id, (own) => {
      const found = Object.entries(own).flatMap(([tool, s]) => Object.entries(s.p).filter(([, k]) => (k.v?.length ?? 0) > 1).map(([path, k]) => ({ tool, path, k })))[0];
      assert.ok(found, "a tool whose input names its values");
      return { ...own, [found.tool]: { ...own[found.tool], p: { ...own[found.tool].p, [found.path]: { ...found.k, v: found.k.v.slice(1) } } } };
    });
    const before = opened().length;
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.match(went.notes, /acp: Filament's agent tool changed since session \w{8} opened, and ag keeps the tool definitions it first read: none it holds went stale and no tool came, so it goes on as it is, not opened again/);
    assert.equal(convOf(id).toolsLaunch, word, "its address serves the agent tool as the word stands now");
    const next = await send(id, "three");
    assert.equal(next.status, 200);
    assert.doesNotMatch(next.notes, /changed since session/, "weighed once");
    assert.deepEqual(opened().slice(before), []);
  });

  // (fails before: yes — the review of a18: an input that moved where the chat's print sees nothing — a server at
  // Filament's door upgraded, a value the chat's state names — let the session go unasked, though a way made the chat
  // smaller)
  test("a tool's input moved where the print sees nothing, in a chat a way makes smaller: asked first, naming it; Send as it is goes on, and the same change asks nothing again", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    const name = inputMoved(id);
    const asked = await send(id, "two");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    assert.deepEqual((asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion)?.changes, [`ag keeps the tool definitions its session first read, and Filament's ${name} takes its input otherwise since`]);
    const before = opened().length;
    const went = await send(id, "two", true);
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.match(went.notes, /it goes on in it as it is, as you chose Send as it is/);
    const next = await send(id, "three");
    assert.equal(next.status, 200, "the person chose: no question");
    assert.doesNotMatch(next.notes, /keeps the tool definitions/);
    assert.deepEqual(opened().slice(before), [], "in its own session");
  });

  // (fails before: yes — the covering run of a18: 30 minutes on, the sweep let go of the plan the chat's last turn made,
  // and the card read the session's address as no chat's: most of Filament's tools read as gone, and it asked for that)
  test("a chat idle past the 30 minutes its last turn's plan is kept: its tools are read as the chat lists them, no card for nothing; an input moved is still named", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    const acp = /** @type {any} */ (shim.app).acp;
    acp.sweep(Date.now() + 31 * 60_000);
    // The chat as large as it was, so a way still makes it smaller and the card asks where something went stale.
    const went = await send(id, "two ~holds 40000");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.doesNotMatch(went.notes, /keeps the tool definitions/);
    acp.sweep(Date.now() + 31 * 60_000);
    const name = inputMoved(id);
    const asked = await send(id, "three");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    assert.deepEqual((asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion)?.changes, [`ag keeps the tool definitions its session first read, and Filament's ${name} takes its input otherwise since`]);
  });

  // (fails before: yes — the review of a18: Filament's own answer to the card, in the person's place, went as Send as it
  // is, and was taken for their choice to keep what the session first read)
  test("the card Filament answers in the person's place (Ask before compacting off): none of the person's Send as it is, so a fresh session reads the tools as they stand", async () => {
    const st = await (await shim.api("/api/state")).json();
    const put = async (/** @type {any} */ cfg) => assert.equal((await shim.api("/api/config", { method: "PUT", body: cfg })).status, 200);
    await put({ ...st.config, experimental: { ...st.config.experimental, askCompaction: false } });
    try {
      const id = await open();
      assert.equal((await send(id, "one ~holds 5000")).status, 200);
      // (changed in the open: what the agent holds now decides a cold card's answer — past the instant line, and more
      // than a fresh session would write, Filament makes room and starts fresh itself; within it, its answer is still
      // Send as it is, which this test is about)
      assert.equal((await send(id, "grew ~holds 15000")).status, 200);
      const name = inputMoved(id);
      // Its turns ended over an hour ago: the card asks after a break, which Filament answers Send as it is.
      /** @type {any} */ (archive()).db.prepare("UPDATE turns SET started_at = started_at - ?, ended_at = ended_at - ? WHERE chain_id = ?").run(61 * 60_000, 61 * 60_000, id);
      const before = opened().length;
      const went = await send(id, "two");
      assert.equal(went.status, 200, JSON.stringify(went.body));
      assert.doesNotMatch(went.notes, /as you chose Send as it is/);
      assert.match(went.notes, LET_GO("ag", `Filament's ${name} takes its input otherwise`));
      assert.deepEqual(opened().slice(before), ["session/new"]);
    } finally {
      await put(st.config);
    }
  });

  // (fails before: yes — the mutation pass of a18: a message sent as it is where no card named the change (After an
  // update set to Just send; the CLI's send) was taken for the person's choice to keep what the session first read)
  test("After an update set to Just send, a message sent as it is (the CLI's): no card named the change, so a fresh session reads the tools as they stand", async () => {
    const id = await open();
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    await patch(id, { context: { compaction: { changeQuestion: false } } });
    const name = inputMoved(id);
    const before = opened().length;
    const went = await send(id, "two", true);
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.doesNotMatch(went.notes, /as you chose Send as it is/);
    assert.match(went.notes, LET_GO("ag", `Filament's ${name} takes its input otherwise`));
    assert.deepEqual(opened().slice(before), ["session/new"]);
  });

  // (fails before: yes — the lead's reply to lt_d54ddc90: Antigravity reads its tools anew as its session opens again)
  test("an agent that reads its tools anew: an update that moved Filament's tool definitions, or the browser switched off, asks nothing, and no session goes fresh", async () => {
    const id = await open("agy/fake-a");
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    assert.equal(convOf(id)?.toolsRead, undefined, "no first read kept: it reads them anew");
    const kept = archive().getChain(id).meta.agentPrintSent;
    archive().mergeMeta(id, { agentPrintSent: { ...kept, build: OLD, tools: OLD } });
    await patch(id, { plugins: { browser: false } });
    const before = opened().length;
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.ok(!opened().slice(before).includes("session/new"), JSON.stringify(opened().slice(before)));
    assert.doesNotMatch(went.notes, /keeps the tool definitions/);
  });

  /** The agent compacts its own way between turns, handing no summary over: its pointer row, which names its session. @param {string} id */
  const ownCompact = async (id) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/compact`, { method: "POST", body: { way: "own" } });
    assert.equal(res.status, 200, await res.clone().text());
    const head = archive().getCompactions(id).at(-1);
    assert.ok(head?.detail?.pointer && head.detail.session, JSON.stringify(head?.detail));
    return head;
  };

  // (fails before: yes — the lead's reply to lt_d54ddc90: a fresh session would read the pointer alone, the turns only
  // the session it lets go holds lost to it)
  test("a head only the session holds (its own compaction handed no summary over), a tool gone since: the session writes its summary first, and the fresh one starts from it", async () => {
    const id = await open("bare/fake-a");
    for (const w of ["one ~holds 5000", "two"]) assert.equal((await send(id, w)).status, 200);
    const pointer = await ownCompact(id);
    readAs(id, retired);
    const before = opened().length;
    const went = await send(id, "three");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.deepEqual(archive().getCompactions(id).map((/** @type {any} */ c) => [c.id, c.method, c.from_turn, c.to_turn]).slice(0, 1), [[pointer.id, "own", 1, 2]]);
    assert.deepEqual(archive().getCompactions(id).slice(1).map((/** @type {any} */ c) => [c.method, c.from_turn, c.to_turn]), [["summary", 1, 2]]);
    assert.match(went.notes, /agent: bare keeps the tool definitions it first read, and some moved since, so a fresh session reads them as they stand: its session alone holds turns 1–2, which bare's own compaction left out of Filament's copy, so it wrote their summary first, which the fresh session starts from/);
    assert.match(went.notes, LET_GO("bare", "Filament's retired_tool is gone"));
    assert.match(went.notes, /composed again from the summary that session wrote of what only it held/);
    assert.ok(opened().slice(before).includes("session/new"), JSON.stringify(opened().slice(before)));
  });

  // (fails before: no — a guard the mutation pass asked for: no message took the fresh session's room)
  test("a message that leaves a fresh session no room under its line for that summary: the turn goes on in the session, and says why", async () => {
    const id = await open("bare/fake-a");
    for (const w of ["one ~holds 5000", "two"]) assert.equal((await send(id, w)).status, 200);
    await ownCompact(id);
    await patch(id, { context: { compaction: { thresholdPercent: 20 } } });
    readAs(id, retired);
    const before = opened().length;
    const went = await send(id, `three ${"word ".repeat(50000)}`);
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.match(went.notes, /its session alone holds turns 1–2, which bare's own compaction left out of Filament's copy, and a fresh session has no room under its line for their summary/);
    assert.deepEqual(archive().getCompactions(id).map((/** @type {any} */ c) => c.method), ["own"]);
    assert.ok(!opened().slice(before).includes("session/new"), JSON.stringify(opened().slice(before)));
    // No summary was tried for it: with its line raised, the next message leaves the room, has it written, and the
    // fresh session starts from it (asked nothing first, as the chat is set).
    await patch(id, { context: { compaction: { thresholdPercent: 80, changeQuestion: false } } });
    const four = await send(id, "four");
    assert.equal(four.status, 200, JSON.stringify(four.body));
    assert.match(four.notes, /so it wrote their summary first, which the fresh session starts from/);
    assert.ok(opened().slice(before).includes("session/new"), JSON.stringify(opened().slice(before)));
  });

  /** How many summaries of Filament's the agents were asked to write so far. */
  const summaries = () =>
    readFileSync(join(root, "prompts.jsonl"), "utf8").trim().split("\n").filter((l) => String(JSON.parse(l).text || "").startsWith("[Filament: this conversation has reached its compaction line.")).length;

  // (fails before: yes — as above, where the summary could not be written: nothing said why the session went on; and the
  // lead's ruling on review #6: it was tried again, paid, at every message while the same change stood)
  test("where the session cannot write that summary, the turn goes on in it and says why, once: no message after tries it again until the chat is compacted", async () => {
    const id = await open("barefail/fake-a");
    for (const w of ["one ~holds 5000", "two"]) assert.equal((await send(id, w)).status, 200);
    await ownCompact(id);
    readAs(id, retired);
    const before = opened().length;
    const tries = summaries();
    const went = await send(id, "three");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.match(went.notes, /acp: barefail keeps the tool definitions session \w{8} first read, and Filament's retired_tool is gone since: it goes on in it as it is, as its session alone holds turns 1–2, which barefail's own compaction left out of Filament's copy, and its summary of them was not written \(.+\)/);
    assert.deepEqual(archive().getCompactions(id).map((/** @type {any} */ c) => c.method), ["own"]);
    assert.ok(!opened().slice(before).includes("session/new"), JSON.stringify(opened().slice(before)));
    // Nobody chose it: one paid try for the change, said once — the messages after try none and say nothing of it.
    for (const w of ["four", "five"]) assert.doesNotMatch((await send(id, w)).notes, /it goes on in it as it is/);
    assert.equal(summaries() - tries, 1);
    // Compacted again, the session holds another head of the chat's: that one's summary is tried.
    await ownCompact(id);
    const again = summaries();
    assert.match((await send(id, "six")).notes, /and Filament's retired_tool is gone since: it goes on in it as it is, as its session alone holds turns 1–5, .* and its summary of them was not written/);
    assert.equal(summaries() - again, 1);
  });

  // (fails before: yes — the review of a18: a turn begun again in a fresh session lost what it had said once of its
  // agent's new process)
  test("a fresh session on the first turn of its agent's new process: the turn still says what it said once of that process", async () => {
    const id = await open("held/fake-a");
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    /** @type {any} */ (shim.app).acp.letGo("held");
    readAs(id, retired);
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.match(went.notes, LET_GO("held", "Filament's retired_tool is gone"));
    assert.match(went.notes, /acp: \d+ inherited environment variable\(s\) withheld from the agent \([^)]*FILAMENT_TEST_WITHHELD/);
  });
});
