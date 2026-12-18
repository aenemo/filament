// @ts-check
// The server's census of its own memory (the owner's of 11-17: its floor climbed to 1.9 GB and nothing in the installed
// app could say what held it): Node's figures, what the run store holds, and the sub-agent registry's conversations,
// counted from their blocks' lengths without serialising them, posted to the desktop app over its port each minute —
// nothing where there is no port, an error posted as one, and the timer holding no process open.
// (fails before: yes — the server said nothing of its memory)
import { describe, test, after } from "node:test";
import assert from "node:assert/strict";
import { CENSUS_EVERY_MS, censusOf, convoChars, postCensus, registryCensus } from "../src/services/memory-log.js";
import { BODIES_GONE, LOG_GENERATIONS, UsageStore, rotateLog } from "../src/services/records.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp } from "./helpers/app.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

describe("the server's memory census", () => {
  test("a conversation's characters: words, thinking, a call's input strings, results and pictures, never serialised", () => {
    const big = "x".repeat(50_000);
    const convo = [
      { role: "user", content: "brief of 20 chars...".slice(0, 20) },
      { role: "assistant", content: [{ type: "thinking", thinking: "abc" }, { type: "text", text: "hello" }, { type: "tool_use", id: "t1", name: "Write", input: { file_path: "a.txt", content: big, opts: { mode: "w" } } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "done" }, { type: "image", source: { type: "base64", data: "QUJD" } }] }, { type: "tool_result", tool_use_id: "t2", content: "plain" }] },
    ];
    assert.equal(convoChars(convo), 20 + 3 + 5 + (5 + 50_000 + 1) + 4 + 4 + 5);
    assert.equal(convoChars(null), 0);
    assert.equal(convoChars([{ role: "user" }, null, { content: [null, 7] }]), 0);
    const before = JSON.stringify;
    let serialised = 0;
    JSON.stringify = /** @type {any} */ ((/** @type {any[]} */ ...a) => (serialised++, before.apply(JSON, /** @type {any} */ (a))));
    try {
      convoChars(convo);
    } finally {
      JSON.stringify = before;
    }
    assert.equal(serialised, 0);
  });

  // (fails before: yes — the review of step 1: a document's data and an edit list's texts were not counted)
  test("a document's data and an input's strings four levels down count too; data that is no string counts its bytes", () => {
    const convo = [
      { role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: "P".repeat(900) } }] },
      { role: "assistant", content: [{ type: "tool_use", id: "e", name: "MultiEdit", input: { file_path: "f.js", edits: [{ old_string: "aaaa", new_string: "bbbbbb" }] } }] },
      { role: "user", content: [{ type: "image", source: { type: "base64", data: new Uint8Array(64) } }] },
    ];
    assert.equal(convoChars(convo), 900 + 4 + 4 + 6 + 64);
  });

  // (fails before: yes — the review of step 1: the registry's count was untested and missed a running follow-up's kept conversation)
  test("the registry's census: a kept conversation counted once by its array, a new one counted anew, a live one read each time", () => {
    /** @type {WeakMap<object, number>} */
    const cache = new WeakMap();
    const text = (/** @type {string} */ s) => [{ role: "user", content: s }];
    const keptOne = text("12345");
    const live = text("abc");
    const followUp = { status: "running", convo: text("kept!!"), run: { convo: live } };
    const loopOwn = text("same array");
    const entries = [{ status: "done", convo: keptOne }, followUp, { status: "running", convo: loopOwn, run: { convo: loopOwn } }, { status: "failed" }];
    assert.deepEqual(registryCensus(entries, cache), { kept: 2, keptChars: 5 + 6, running: 2, runningChars: 3 + 10 });
    keptOne.push({ role: "assistant", content: "not read again" });
    /** @type {any} */ (live[0]).content = "abcdefg";
    /** @type {any} */ (loopOwn[0]).content = "the same array grew";
    assert.deepEqual(registryCensus(entries, cache), { kept: 2, keptChars: 5 + 6, running: 2, runningChars: 7 + 19 }, "a kept array is read once; the live ones each time");
    /** @type {any} */ (entries[0]).convo = text("1234567");
    assert.equal(registryCensus(entries, cache).keptChars, 7 + 6, "an exchange's new conversation is counted anew");
  });

  test("the census: Node's figures in MB, the run store's and the registry's in millions of characters; a part that throws says so", () => {
    const c = /** @type {any} */ (censusOf({ runs: { memory: () => ({ runs: 3, events: 1200, chars: 4_250_000, waiting: 2, indexes: 1 }) }, subagents: { census: () => ({ kept: 12, keptChars: 135_400_000, running: 2, runningChars: 9_000_000 }) } }));
    for (const k of ["rssMB", "heapUsedMB", "heapTotalMB", "heapLimitMB", "externalMB", "arrayBuffersMB"]) assert.ok(Number.isInteger(c[k]) && c[k] >= 0, k);
    assert.deepEqual(c.runs, { runs: 3, events: 1200, charsM: 4.3, waiting: 2, indexes: 1 });
    assert.deepEqual(c.subagents, { kept: 12, keptCharsM: 135.4, running: 2, runningCharsM: 9 });
    const broken = /** @type {any} */ (censusOf({ runs: { memory: () => { throw new Error("ring"); } }, subagents: { census: () => { throw new Error("reg"); } } }));
    assert.deepEqual([broken.runs, broken.subagents], ["unread: ring", "unread: reg"]);
    assert.ok(broken.heapUsedMB >= 0, "the rest stands");
  });

  test("posted at once and each minute over the port, on a timer that holds no process open; none without a port", () => {
    /** @type {any[]} */
    const posted = [];
    const timer = { fn: () => {}, ms: 0, unref: false };
    let cleared = false;
    let n = 0;
    const stop = postCensus({ postMessage: (m) => posted.push(m) }, () => ({ n: ++n }), {
      setInterval: (fn, ms) => (Object.assign(timer, { fn, ms }), { unref: () => void (timer.unref = true) }),
      clearInterval: () => void (cleared = true),
    });
    assert.deepEqual(posted, [{ census: { n: 1 } }]);
    assert.equal(timer.ms, CENSUS_EVERY_MS);
    assert.equal(timer.unref, true);
    timer.fn();
    assert.deepEqual(posted[1], { census: { n: 2 } });
    stop();
    assert.equal(cleared, true);
    /** @type {any[]} */
    const failing = [];
    postCensus({ postMessage: (m) => failing.push(m) }, () => { throw new Error("boom"); }, { setInterval: () => ({}), clearInterval: () => {} });
    assert.deepEqual(failing, [{ census: { error: "the census could not be read: boom" } }]);
    assert.doesNotThrow(() => postCensus(undefined, () => ({}))());
    assert.doesNotThrow(() => postCensus({ postMessage: () => { throw new Error("port closed"); } }, () => ({}), { setInterval: () => ({}), clearInterval: () => {} }));
  });
});

describe("the registry's census on a real server", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  after(async () => shim?.stop());
  test("the registry's census and the run store's figures are read on a real server: an empty registry counts nothing", async () => {
    shim = await startApp({});
    const app = /** @type {any} */ (shim.app);
    assert.deepEqual(app.subagents.census(), { kept: 0, keptChars: 0, running: 0, runningChars: 0 });
    const c = /** @type {any} */ (censusOf({ runs: app.runs, subagents: app.subagents }));
    assert.deepEqual(c.subagents, { kept: 0, keptCharsM: 0, running: 0, runningCharsM: 0 });
    assert.ok(c.runs && typeof c.runs === "object", "the run store's figures are read");
  });

  test("UsageStore offloads persisted bodies to disk and re-hydrates detail() before and after rotation; censusOf reports extra caches", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-offload-"));
    try {
      const store = new UsageStore({ dataDir: dir, options: { logFile: "requests.jsonl", keepLastRequests: 50, broadcast: false } });
      const rec = store.start({ model: "m", upstream: "u", api: "anthropic" });
      rec.inboundBody = JSON.stringify({ prompt: "x".repeat(4096) });
      rec.shapedBody = JSON.stringify({ shaped: "y".repeat(4096) });
      rec.shapedHeaders = { "x-test": "1" };
      rec.translation = { from: "anthropic", to: "openai" };
      store.finish(rec, { status: "ok", tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, thinking: 0 } });
      await store.flush();
      assert.equal(rec.inboundBody, undefined, "inboundBody stripped from RAM once on disk");
      assert.equal(rec.shapedBody, undefined, "shapedBody stripped from RAM once on disk");
      assert.equal(rec.shapedHeaders, undefined, "shapedHeaders stripped from RAM once on disk");
      assert.equal(rec.translation, undefined, "translation stripped from RAM once on disk");
      assert.deepEqual(store.memory(), { records: 1, offloaded: 1 });
      const pub = store.publicRecord(rec);
      assert.equal(pub.hasBodies, true);
      assert.equal(pub.hasTranslation, true);
      const det = store.detail(rec.id);
      assert.equal(det?.inboundBody, JSON.stringify({ prompt: "x".repeat(4096) }));
      assert.equal(det?.shapedBody, JSON.stringify({ shaped: "y".repeat(4096) }));
      assert.deepEqual(det?.shapedHeaders, { "x-test": "1" });
      assert.deepEqual(det?.translation, { from: "anthropic", to: "openai" });
      // After rotation, detail() still finds the record at the same offset in .1.
      assert.equal(await rotateLog(join(dir, "requests.jsonl")), true);
      const afterRotate = store.detail(rec.id);
      assert.equal(afterRotate?.shapedBody, JSON.stringify({ shaped: "y".repeat(4096) }));
      // Restart restores the record offloaded from the start.
      const reloaded = new UsageStore({ dataDir: dir, options: { logFile: "requests.jsonl", keepLastRequests: 50, broadcast: false } });
      assert.deepEqual(reloaded.memory(), { records: 1, offloaded: 1 });
      assert.equal(reloaded.detail(rec.id)?.inboundBody, JSON.stringify({ prompt: "x".repeat(4096) }));
      // censusOf includes optional caches when supplied.
      const c = /** @type {any} */ (censusOf({
        usage: store,
        sessions: { keptTextLists: () => 4 },
        results: { memory: () => ({ folders: 2, bytes: 2 * 1048576, lastReadBytes: 1048576 }) },
        archive: { memory: () => ({ stmts: 12, chainLayers: 3, projectLayers: 1, chainFacts: 3, shown: 2 }) },
        staticFiles: () => ({ files: 10, aliases: 10, bytes: 3 * 1048576 }),
      }));
      assert.deepEqual(c.usage, { records: 1, offloaded: 1 });
      assert.deepEqual(c.sessions, { keptTexts: 4 });
      assert.deepEqual(c.results, { folders: 2, diskMB: 2, lastReadMB: 1 });
      assert.deepEqual(c.archive, { stmts: 12, chainLayers: 3, projectLayers: 1, chainFacts: 3, shown: 2 });
      assert.deepEqual(c.static, { files: 10, aliases: 10, mb: 3 });
    } finally {
      removeTreeSync(dir);
    }
  });

  /** A finished record with bodies in `store`, its line written; the log's current file moved on `times` (`rotateLog`, a new line before each). @param {any} store @param {string} path */
  const loggedThenRotated = async (store, path, times = 0) => {
    const rec = store.start({ model: "m", upstream: "u", api: "anthropic" });
    rec.inboundBody = JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }] });
    rec.translation = { from: "anthropic", to: "openai" };
    store.finish(rec, { status: "ok", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, thinking: 0 } });
    await store.flush();
    for (let i = 0; i < times; i++) {
      writeFileSync(path, "{}\n", { flag: "a" });
      assert.equal(await rotateLog(path), true);
    }
    return rec;
  };

  // (fails before: yes — a record kept in memory whose line the log let go of read back no bodies and said nothing of
  // it: it still said it had them, the drawer blamed observability.storeBodies, and replay asked to set it to full)
  test("a record kept in memory whose line the log let go of says so: no bodies claimed, the drawer told why", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-offload-gone-"));
    const path = join(dir, "requests.jsonl");
    try {
      const store = new UsageStore({ dataDir: dir, options: { logFile: "requests.jsonl", keepLastRequests: 50, broadcast: false } });
      const rec = await loggedThenRotated(store, path, LOG_GENERATIONS);
      assert.ok(store.detail(rec.id)?.inboundBody, "in the oldest file the log keeps");
      writeFileSync(path, "{}\n", { flag: "a" });
      assert.equal(await rotateLog(path), true);
      const d = store.detail(rec.id);
      assert.deepEqual([d?.inboundBody, d?.translation, d?.bodyWithheld], [undefined, undefined, BODIES_GONE]);
      assert.match(BODIES_GONE, /newest 6 files of 50 MB each/);
      const pub = store.publicRecord(rec);
      assert.deepEqual([pub.hasBodies, pub.hasTranslation, pub.bodyWithheld], [false, false, BODIES_GONE]);
    } finally {
      removeTreeSync(dir);
    }
  });

  // (fails before: yes — replay of such a record asked for observability.storeBodies = full, already set)
  test("replay of a record whose line the log let go of is refused with why", async () => {
    const shim = await startApp({ configure: (cfg) => Object.assign(cfg.observability, { logFile: "requests.jsonl", storeBodies: "full" }) });
    try {
      const store = /** @type {any} */ (shim.app).usage;
      const rec = await loggedThenRotated(store, join(shim.dataDir, "requests.jsonl"), LOG_GENERATIONS + 1);
      const res = await shim.api(`/api/requests/${rec.id}/replay`, { method: "POST", body: { model: "other" }, headers: { "x-filament-ui": "1" } });
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error, `this request cannot be replayed. ${BODIES_GONE}`);
    } finally {
      await shim.stop();
    }
  });
});
