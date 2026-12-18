// @ts-check
// The archive's reads that a turn and the sidebar make over and over are served by an index, its connection keeps a
// cache that fits them, and a list of ids is bound as one parameter, so its statements are prepared once whatever
// the list's length (pf-archive, the perf audit of 11-29: a chat's compactions, a turn's claims, a thread's links and
// the claims a newer one replaced were each a scan of the whole table; 1,600 statements were kept, one per length of
// list). A quote's check reads the claims of the turn it quotes, not the chat's fifty newest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Archive } from "../src/services/memory/archive.js";
import { world } from "./fixtures/memory-world.mjs";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @param {(a: any) => void | Promise<void>} fn */
async function withArchive(fn) {
  const dir = mkdtempSync(join(tmpdir(), "filament-reads-"));
  const a = /** @type {any} */ (new Archive({ file: join(dir, "archive.db") }));
  try {
    await fn(a);
  } finally {
    a.close();
    removeTreeSync(dir);
  }
}
/** How SQLite reads `sql`: its plan's lines. @param {any} a @param {string} sql @param {any[]} args */
const plan = (a, sql, ...args) => a.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((/** @type {any} */ r) => String(r.detail)).join("\n");

// (fails before: yes — no index named any of these; each read was `SCAN` of its table)
test("a chat's compactions, a turn's claims, a thread's links and a claim's replacements are read by an index", async () => {
  await withArchive((a) => {
    assert.match(plan(a, "SELECT * FROM compactions WHERE chain_id = ? ORDER BY id", "c"), /USING (?:COVERING )?INDEX compactions_chain/);
    assert.match(plan(a, "SELECT * FROM items WHERE chain_id = ? AND turn_id = ? ORDER BY id", "c", 1), /USING (?:COVERING )?INDEX items_chain/);
    assert.match(plan(a, "SELECT src FROM links WHERE dst = ? AND type = 'thread' ORDER BY created_at DESC, rowid DESC", "c"), /USING (?:COVERING )?INDEX links_dst/);
    assert.match(plan(a, "SELECT id FROM items WHERE superseded_by = ? ORDER BY id", 1), /USING (?:COVERING )?INDEX items_superseded/);
    assert.match(plan(a, "SELECT chain_id, COUNT(*) AS n FROM items WHERE status NOT IN ('dismissed', 'superseded') AND chain_id IN (SELECT value FROM json_each(?)) GROUP BY chain_id", "[]"), /USING (?:COVERING )?INDEX items_chain/);
  });
});

// (fails before: yes — the page cache was SQLite's 2 MB, and its sorts were written to a file)
test("the connection keeps 64 MB of pages, and its sorts in memory", async () => {
  await withArchive((a) => {
    assert.equal(Number(a.db.prepare("PRAGMA cache_size").get().cache_size), -65536);
    assert.equal(Number(a.db.prepare("PRAGMA temp_store").get().temp_store), 2, "MEMORY");
  });
});

// (fails before: yes — one statement prepared, and kept, for each length of list, for each read)
test("a read of a list of ids prepares one statement whatever the list's length, and answers as before", async () => {
  await withArchive((a) => {
    const ch = a.chainForKey("k", { project: null, client: "harness", model: "m" });
    const ids = Array.from({ length: 30 }, (_, i) => a.items.add({ chainId: ch.id, turnId: 1, kind: "fact", text: `claim ${i} of the parser` }).id);
    a.injections.add({ requestId: "r1", chainId: ch.id, turnId: 1, kind: "turn", ids: ["i1", "i2", "i3"], tokens: 3 });
    a.injections.add({ requestId: "r2", chainId: ch.id, turnId: 1, kind: "briefing", ids: ["i2"], tokens: 3 });
    const refs = Array.from({ length: 30 }, (_, i) => `i${i}`);
    /** Each read, of the first `n` ids. @param {number} n */
    const reads = (n) => {
      a.curator.nearLooked(ids.slice(0, n));
      a.injections.useCounts(refs.slice(0, n), 0);
      a.injections.recentUse(refs.slice(0, n), "turn", 20);
      a.injections.judged(refs.slice(0, n));
      a.injections.briefedSinceUse(refs.slice(0, n));
      a.injections.chainsShown(refs.slice(0, n), 0);
    };
    // Each read once, so the statements it prepares are kept; then lists of every other length.
    reads(1);
    let prepared = 0;
    const prepare = a.db.prepare.bind(a.db);
    a.db.prepare = (/** @type {string} */ sql) => (prepared++, prepare(sql));
    try {
      for (let n = 2; n <= 30; n++) reads(n);
    } finally {
      a.db.prepare = prepare;
    }
    assert.equal(prepared, 0, "no statement prepared again for another length");
    assert.deepEqual([...a.injections.useCounts(["i1", "i2", "i9"], 0)].sort(), [["i1", { shown: 1, judged: 0, used: 0 }], ["i2", { shown: 2, judged: 0, used: 0 }]]);
    assert.deepEqual(a.injections.chainsShown(["i2", "i9"], 0), [ch.id]);
    assert.deepEqual([...a.curator.nearLooked(ids)], []);
    assert.deepEqual([...a.injections.useCounts([], 0)], [], "an empty list reads nothing");
  });
});

// (fails before: yes — the check read the chat's fifty newest claims, and a turn's claim behind them was not found)
test("a quote of a turn whose claim was retired is found withdrawn, however many claims the chat filed since", async () => {
  await world({}, async (w) => {
    const svc = /** @type {any} */ (w.svc);
    const s = w.session("withdrawn");
    const { prep } = await s.send("where does the parser live");
    const a = svc.archive;
    const turnId = a.getTurns(prep.chain).at(-1).id;
    const old = a.items.add({ chainId: prep.chain, turnId, kind: "fact", text: "the parser lives in lib/parse.js" });
    a.items.setStatus(old.id, "dismissed", { by: "the user" });
    for (let i = 0; i < 60; i++) a.items.add({ chainId: prep.chain, turnId: turnId + 1000 + i, kind: "fact", text: `a later claim ${i}` });
    assert.equal(svc.brain.withdrawnWords(prep.chain, turnId, "the parser lives in lib/parse.js", null, null), true);
    assert.equal(svc.brain.withdrawnWords(prep.chain, turnId, "nothing like it at all", null, null), false);
  });
});
