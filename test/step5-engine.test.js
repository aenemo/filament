// @ts-check
// HarnessV3 Step 5 (the engine, end to end): who answers a session's turns — an outside client's go to the model it
// names, whatever orchestrator its session names — digests for every session, and the widgets that show them. The pure half runs the owners; the live
// half runs the app against a scripted provider, the way an outside client's chat reaches it; the widget half runs without a
// DOM.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { filamentRuns } from "../src/app/engine.js";
import { MemoryService } from "../src/services/memory/index.js";
import { KNOBS, flatten } from "../src/services/session-settings.js";
import { replyTextOf } from "../src/ui/harness/lib/labels.js";
import { fakeUpstream, startApp } from "./helpers/app.js";
import { chainKeyForConversationId } from "../src/services/memory/brain.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @param {any} content */
const textOfContent = (content) => (typeof content === "string" ? content : (content || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => b.text).join(""));

// ---------------------------------------------------------------------------------------------------
// The owners, pure
// ---------------------------------------------------------------------------------------------------

describe("Step 5: the owners", () => {
  // (fails before: yes — the owner's rule of 10-31: engine.mode had an `agent` mode, which sent an outside client's turns
  // to the loop, and the engine's knobs reached every client)
  test("filamentRuns: the harness composes, or the name is the loop's — never an outside client's session, whatever it names (D1)", () => {
    // The chat commands ask the same question: a setting of reach Filament is read when Filament runs the turn.
    assert.equal(filamentRuns({ composed: false, settings: { model: { meta: "orchestrator" } } }, { agent: null }), false, "an outside client's session: its orchestrator is never read");
    assert.equal(filamentRuns({ composed: false, settings: {} }, { agent: { model: "m-1" } }), true, "a call of Filament's own that names the loop");
    assert.equal(filamentRuns({ composed: true, settings: {} }, { agent: null }), true, "the harness composes: Filament runs it");
    for (const k of ["model.meta", "subagents.pool"]) assert.equal(KNOBS[k].reach, "filament", k);
  });

  test("sessionChainOf: a loop's tick and what hangs under it book on the session that started the work; a broken or looping ancestry books nowhere (D6)", () => {
    const byId = new Map(
      /** @type {[string, any][]} */ ([
        ["root", { id: "root", memory: { chain: "c-session" } }],
        ["tick", { id: "tick", agentOf: "root", memory: { chain: "c-tick-internal" } }],
        ["a", { id: "a", agentOf: "b" }],
        ["b", { id: "b", agentOf: "a" }],
      ]),
    );
    const svc = /** @type {any} */ ({ records: { byId } });
    const chainOf = (/** @type {any} */ rec) => MemoryService.prototype.sessionChainOf.call(svc, rec);
    assert.equal(chainOf(byId.get("root")), "c-session", "a client's own request: its chain");
    assert.equal(chainOf(byId.get("tick")), "c-session", "a loop's tick: the session, not the internal chain it rode");
    assert.equal(chainOf({ id: "deep", agentOf: "tick" }), "c-session", "two steps down: the walk goes on to the root");
    assert.equal(chainOf({ id: "orphan", agentOf: "gone" }), null, "the parent is gone: nowhere");
    assert.equal(chainOf(byId.get("a")), null, "a loop in the ancestry: nowhere");
    assert.equal(chainOf({ id: "slice", parentRequest: "root", memory: { chain: "c-memory" } }), "c-memory", "parentRequest is not followed (a compaction's slice is compaction, which booksOnSession declines)");
  });
});

// ---------------------------------------------------------------------------------------------------
// The live app: an outside client's chat and the harness, against a scripted provider
// ---------------------------------------------------------------------------------------------------

describe("Step 5 on the live app: an outside client's session", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** A test's own answers, ahead of the defaults. @type {(call: any) => any} */
  let script = () => undefined;
  const SYS = "You help with code.";
  const person = (/** @type {string} */ text) => ({ role: "user", content: [{ type: "text", text }] });
  const said = (/** @type {string} */ text) => ({ role: "assistant", content: [{ type: "text", text }] });
  /**
   * An outside client's request of session `sid`.
   * @param {string} sid @param {any[]} messages @param {any} [extra]  body fields @param {Record<string, string>} [headers]  on top of the chat's own
   */
  const zc = async (sid, messages, extra = {}, headers = {}) => {
    const r = await shim.post("/v1/messages", { model: "m-1", max_tokens: 300, system: SYS, messages, ...extra }, { "x-session-id": sid, "x-filament-cwd": root, "user-agent": "opencode/1.2", ...headers });
    const raw = await r.text();
    /** @type {any} */
    let json = null;
    try {
      json = JSON.parse(raw);
    } catch {}
    return { status: r.status, raw, json, text: textOfContent(json?.content), id: String(r.headers.get("x-filament-request-id")), headers: r.headers };
  };
  /** @param {string} sid */
  const chainOf = (sid) => /** @type {any} */ (shim.app.memory.archive).chainIdForKey(chainKeyForConversationId(sid));
  /** @param {string} sid @param {{ patch?: any, unset?: string[] }} change */
  const setFor = async (sid, change) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(chainOf(sid))}/settings`, { method: "PATCH", body: change });
    assert.equal(r.status, 200, await r.clone().text());
    const j = await r.json();
    assert.deepEqual(j.errors || [], [], "the write was accepted");
    return j;
  };
  /** @param {string} chainId */
  const settingsOf = async (chainId) => (await shim.api(`/api/sessions/${encodeURIComponent(chainId)}/settings`)).json();
  /** @param {string} id */
  const recordOf = async (id) => (await shim.api(`/api/requests/${encodeURIComponent(id)}`)).json();
  const since = (/** @type {number} */ mark) => up.received.slice(mark).filter((c) => c.kind === "anthropic");

  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-s5-"));
    up = await fakeUpstream(async (call) => script(call));
    shim = await startApp({
      memory: true,
      summarizer: "sum-1",
      keep: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, models: ["m-1"], pricing: { "m-": { input: 100, output: 100 } } }];
        cfg.routes = ["m-*", "sum-*"].map((match) => ({ match, upstream: "m", upstreamModel: "{model}", enabled: true }));
        cfg.agentLoop = { permissions: "edit", roots: [root], readerModel: "" };
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    for (const dir of [shim.dataDir, root]) {
      try {
        removeTreeSync(dir);
      } catch {}
    }
  });

  // (fails before: yes — the owner's rule of 10-31, an outside client gets a plain proxy plus memory: a team its session
  // named answered its turns, its lead on the agent loop; an orchestrator is held to the same rule)
  test("an outside client's session goes to the model it names: an orchestrator its session names leads nothing", async () => {
    const sid = "s5-engine";
    const history = [person("warm up"), said("MODEL ANSWER")];
    assert.equal((await zc(sid, [person("warm up")])).text, "MODEL ANSWER", "the default: the model the client names");
    await setFor(sid, { patch: { model: { meta: "orchestrator" } } });
    const mark = up.received.length;
    const turn = await zc(sid, [...history, person("read the notes")]);
    assert.equal(turn.status, 200, turn.raw);
    assert.equal(turn.text, "MODEL ANSWER");
    const rec = await recordOf(turn.id);
    assert.equal(rec.upstream, "m", "the model the client names");
    assert.equal(rec.agent ?? null, null);
    assert.ok(!(rec.changes || []).some((/** @type {string} */ c) => c.startsWith("engine:")), rec.changes.join("\n"));
    assert.ok(since(mark).every((c) => !(c.body?.tools || []).some((/** @type {any} */ t) => t.name === "read")), "no loop's hands");
  });

  // (fails before: yes — the owner's rule of 10-31: a client's `agent/m-1` drove the agent loop, with hands on this
  // machine's folders, and /v1/models offered the name)
  test("`agent/<model>` is Filament's own name: an outside client's is no model", async () => {
    const named = await zc("s5-agent-name", [person("read the notes")], { model: "agent/m-1" });
    assert.equal(named.status, 404, named.raw);
  });

  // (fails before: yes — the same rule: /v1/models offered every API model again as `agent/<model>`)
  test("/v1/models offers an outside client no `agent/` name", async () => {
    const listed = await (await shim.api("/v1/models")).json();
    const ids = (listed.data || []).map((/** @type {any} */ m) => String(m.id));
    assert.ok(ids.includes("m-1"), JSON.stringify(listed).slice(0, 300));
    assert.deepEqual(ids.filter((id) => id.startsWith("agent/")), []);
  });

  // (fails before: yes — the dashboard's list offered every API model again as `agent/<model>`, which the Lab sent from
  // the browser as a client and a picker could name)
  test("/api/models, the dashboard's, offers no `agent/` name either: the loop's name is Filament's own", async () => {
    const listed = await (await shim.api("/api/models")).json();
    const ids = (listed.models || []).map((/** @type {any} */ m) => String(m.id));
    assert.ok(ids.includes("m-1"), JSON.stringify(listed).slice(0, 300));
    assert.deepEqual(ids.filter((id) => id.startsWith("agent/")), []);
  });

  // (fails before: yes — the write's answer left the price card out, and the page's view read null after every write)
  test("the price card rides the full read and every write's answer, so Spend's split and Cache's price line survive a settings change", async () => {
    const sid = "s5-price";
    await zc(sid, [person("warm up")]);
    const full = await settingsOf(chainOf(sid));
    assert.equal(full.price?.input, 100, "the model's own card, through its route");
    const written = await setFor(sid, { patch: { context: { compaction: { thresholdPercent: 70 } } } });
    assert.deepEqual(written.price, full.price, "the write answers with the same card a read does");
  });

  // (fails before: n/a — pins a premise: the session's layer is the only one that holds the orchestrator, so unsetting it
  // there hands the turns back to the plain model)
  test("the orchestrator is the session's alone: a project's layer refuses it (D2)", async () => {
    const sid = "s5-off-layers";
    await zc(sid, [person("warm up")]);
    const projectId = /** @type {any} */ (shim.app.memory.archive).getChain(chainOf(sid)).project_id;
    const refused = await shim.api(`/api/projects/${encodeURIComponent(projectId)}/settings`, { method: "POST", body: { patch: { model: { meta: "orchestrator" } } } });
    assert.equal(refused.status, 400);
    assert.match(await refused.text(), /\\"model\.meta\\" belongs to one session: the project layer holds repo facts only/);
  });

  // (fails before: yes — the owner's rules of 10-31: an outside client's chat is a plain proxy with memory, but its
  // `/set` was answered by Filament, writing the session's setting)
  test("/set in an outside client's chat, whatever orchestrator its session names, goes to its model as typed (D1)", async () => {
    const sid = "s5-set";
    await zc(sid, [person("warm up")]);
    const set = (/** @type {string} */ text) => zc(sid, [person("warm up"), said("MODEL ANSWER"), person(text)]);
    const mark = up.received.length;
    assert.equal((await set("/set context.compaction.instantTokens 3")).text, "MODEL ANSWER");
    await setFor(sid, { patch: { model: { meta: "orchestrator" } } });
    assert.equal((await set("/set context.compaction.instantTokens 2")).text, "MODEL ANSWER", "an orchestrator its session names leads nothing here");
    assert.deepEqual(since(mark).map((c) => JSON.stringify(c.body.messages.at(-1)).includes("/set context.compaction.instantTokens")), [true, true], "each went to the model as typed");
    assert.equal(flatten(/** @type {any} */ (shim.app.memory.archive).chainSettings(chainOf(sid)))["context.compaction.instantTokens"], undefined, "and wrote nothing");
  });
});

// ---------------------------------------------------------------------------------------------------
// The widgets, without a DOM (D5, D8, D9)
// ---------------------------------------------------------------------------------------------------

describe("Step 5: the widgets", () => {
  test("replyTextOf: a reply's words are its text blocks joined — thinking and empty blocks left out", () => {
    const blocks = [{ type: "thinking", thinking: "x" }, { type: "text", text: "Both parts" }, { type: "text", text: "" }, { type: "text", text: "are done." }];
    assert.equal(replyTextOf(blocks), "Both parts\nare done.");
    assert.equal(replyTextOf(blocks, " "), "Both parts are done.");
    assert.equal(replyTextOf(null), "");
  });
});
