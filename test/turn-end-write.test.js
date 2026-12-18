// @ts-check
// A turn's end writes it to the archive without holding the server (the owner's log of 12-11: a coding agent's turn of
// 4,550 messages held it 8.2 s in one transaction, and every turn's answer read the whole search index to delete a row
// no first answer has). Its work is stored first, a slice at a time, the server answering between slices; the index
// row of an earlier answer is looked for only where the turn had one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Archive } from "../src/services/memory/archive.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @param {(a: any) => void | Promise<void>} fn */
async function withArchive(fn) {
  const dir = mkdtempSync(join(tmpdir(), "filament-turn-end-"));
  const a = /** @type {any} */ (new Archive({ file: join(dir, "archive.db") }));
  try {
    await fn(a);
  } finally {
    a.close();
    removeTreeSync(dir);
  }
}
/** @param {string} text */
const user = (text) => ({ role: "user", content: [{ type: "text", text }] });
/** @param {string} text */
const said = (text) => ({ role: "assistant", content: [{ type: "text", text }] });

// (fails before: yes — there was no putMessages: the turn's whole work was written in the one transaction of its end)
test("a long turn's work is stored a slice at a time, the server answering between slices; its end then finds each stored", async () => {
  await withArchive(async (a) => {
    const c = a.chainForKey("h:long-turn", { cwd: "C:\\proj", client: "test", model: "m" });
    const { turnId } = a.beginTurn(c.id, { userMessage: user("go") });
    const big = "y".repeat(4000);
    const work = Array.from({ length: 3000 }, (_, i) => [
      { role: "assistant", content: [{ type: "tool_use", id: `c${i}`, name: "bash", input: { cmd: `step ${i}` } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: `c${i}`, content: `${big} ${i}` }] },
    ]).flat();
    let ticks = 0;
    const tick = setInterval(() => ticks++, 1);
    let fresh = 0;
    try {
      fresh = await a.putMessages(work);
    } finally {
      clearInterval(tick);
    }
    assert.equal(fresh, work.length, "each one new");
    assert.ok(ticks >= 2, `the server answered between slices (${ticks} ticks)`);
    assert.equal(await a.putMessages(work), 0, "stored already: none new");
    assert.equal(a.addWork(turnId, work).length, work.length, "the turn's end names them all");
    assert.equal(a.getMessage(a.getTurns(c.id)[0].work[5]).message.content[0].content, `${big} 2`);
  });
});

// (fails before: yes — every turn's end deleted its answer's index row by `turn_id`, which the index cannot look up)
test("a turn's first answer looks for no earlier one in the search index; one answered again leaves one row, the newest", async () => {
  await withArchive(async (a) => {
    const c = a.chainForKey("h:answers", { cwd: "C:\\proj", client: "test", model: "m" });
    const { turnId } = a.beginTurn(c.id, { userMessage: user("which port?") });
    /** @type {string[]} */
    const ran = [];
    const prepare = a.db.prepare.bind(a.db);
    a.db.prepare = (/** @type {string} */ sql) => {
      ran.push(sql);
      return prepare(sql);
    };
    a.finishTurn(turnId, { finalMessage: said("Port 20300, the first answer.") });
    assert.equal(ran.filter((s) => /DELETE FROM fts_(text|tri) WHERE turn_id/.test(s)).length, 0, "a first answer: no delete");
    a.finishTurn(turnId, { finalMessage: said("Port 20301, answered again.") });
    assert.equal(ran.filter((s) => /DELETE FROM fts_text WHERE turn_id/.test(s)).length, 1, "answered again: the earlier row goes");
    const rows = a.db.prepare("SELECT text FROM fts_text WHERE turn_id = ? AND role = 'assistant'").all(turnId).map((/** @type {any} */ r) => r.text);
    assert.deepEqual(rows, ["Port 20301, answered again."]);
  });
});
