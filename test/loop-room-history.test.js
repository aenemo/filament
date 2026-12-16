// @ts-check
// What goes on the newest message while a running turn makes room stays on it in every later request: the lines a
// watch caught while the summary was written, a steer, the mode said again, and the repository reading memory adds as
// the compaction renews the briefing (a copy of the request held it once, and the next round sent the message without
// it: an unexplained row and the round's reasoning stripped, live on 12-16).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { estimateBodyTokens, estimateTokens } from "../src/core/tokens.js";
import { READ_ONLY_TEXT } from "../src/core/mode-words.js";
import { untoldOf } from "../src/adapters/tools/hands.js";
import { EARLIER_FORK_INSTRUCTION, roundsForkInstruction } from "../src/app/sessions/compactor.js";
import { signed, text, use, wireChat } from "./helpers/loop-wire.js";
import { until } from "./helpers/wait.js";

const WINDOW = 200_000;
const unit = mark => `${mark} The parser reads each row to its end and keeps a comma inside quotes.`;
const wordsOf = (mark, tokens) => unit(mark).repeat(Math.ceil(tokens / (estimateTokens(unit(mark).repeat(200)) / 200)));
const WATCHED = "WATCHED-LINE fail=0";
const STEER = "STEER-WORDS check b too";
const REPO = 'kind="repo"';
// Prints once the summary is being written, and keeps running.
const shell = `node -e "const fs=require('fs');const t=setInterval(()=>{if(fs.existsSync('go.flag')){console.log('WATCHED-'+'LINE fail=0');clearInterval(t);setTimeout(()=>{},60000)}},20)"`;
const escaped = words => JSON.stringify(words).slice(1, -1);
const asks = [EARLIER_FORK_INSTRUCTION, roundsForkInstruction(1)].map(a => escaped(a.slice(0, 40)));
const summaryAsk = body => asks.some(a => JSON.stringify(body.messages.at(-1)).includes(a));
const blocksOf = m => Array.isArray(m.content) ? m.content : [text(m.content)];
const holds = (m, words) => blocksOf(m).some(b => JSON.stringify(b).includes(escaped(words)));

/**
 * A chat in a repository with a rule to brief. Its first turn answers with `early` tokens; the next turn runs `rounds`
 * rounds of four reads each, and the line is set after the first turn `over` tokens past where the next one starts.
 * @param {{ early: number, rounds: number, over: number, shell?: boolean, steer?: boolean, mode?: boolean }} v
 */
function replay(v) {
  const pages = Array.from({ length: v.rounds * 4 }, (_, i) => "p" + i + ".txt");
  const steps = [...(v.shell ? ["shell"] : []), ...pages.map((_, i) => i % 4 ? "" : "pages").filter(Boolean), "last"];
  let round = -1, root = "", id = "", runId = "", summaries = 0, start = 0;
  /** @type {any} */
  let app = null;
  /** @type {any} */
  let result = null;
  return wireChat({
    strict: true,
    settings: v.mode ? { loop: { permissions: "read-only" } } : undefined,
    answer: async (body, n) => {
      if (summaryAsk(body)) {
        if (v.shell && !summaries) {
          writeFileSync(join(root, "go.flag"), "");
          await until(() => untoldOf(id).some(x => x.kind === "lines"), "the watched line");
        }
        if (v.steer) assert.ok(app.app.runs.steer(runId, { kind: "note", text: STEER, from: "harness" }).ok);
        summaries++;
        return signed(body, text("<summary>Work so far " + n + ".</summary>"));
      }
      if (round < 0) {
        start = estimateBodyTokens(body, "request") + v.early;
        return signed(body, text(v.early ? wordsOf("EARLY", v.early) : "Answer " + n));
      }
      const r = round++;
      const step = steps[r];
      const read = steps.slice(0, r).filter(s => s === "pages").length * 4;
      if (step === "shell") return signed(body, use("bg", "bash_background", { command: shell, watch: "WATCHED-LINE" }));
      if (step === "pages") return signed(body, ...pages.slice(read, read + 4).map(path => use(path, "read", { path })));
      if (step === "last") return signed(body, use("last", "read", { path: "a.txt" }));
      round = -1;
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    ({ root, id, app } = chat);
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
    git("init", "-q");
    git("add", "a.txt");
    git("commit", "-q", "-m", "start");
    chat.archive.items.add({ projectId: chat.archive.getChain(id).project_id, kind: "rule", origin: "person", status: "confirmed", text: "Use parser mode when exporting." });
    for (const [i, page] of pages.entries()) writeFileSync(join(root, page), Array.from({ length: 290 }, (_, j) => unit("PAGE " + i + " " + j)).join("\n"));
    const compactions = [];
    const off = app.app.events.subscribe("*", (e, { topic }) => {
      if (!topic.startsWith("run:")) return;
      runId = topic.slice(4);
      if (e.type === "compaction") compactions.push(e.earlier ? e.toRound ? "both" : "earlier" : e.toRound ? "rounds" : e.result || "other");
    });
    await chat.send("first");
    const thresholdPercent = Math.ceil((start + v.over) * 100 / WINDOW);
    assert.equal((await app.api(chat.api + "/settings", { method: "PATCH", body: { patch: { context: { compaction: { thresholdPercent } } } } })).status, 200);
    round = 0;
    await chat.send("work on it");
    await chat.send("continue");
    off();
    const after = chat.rounds.findIndex(summaryAsk);
    assert.ok(after >= 0, "a summary was written");
    const rows = app.app.usage.records.filter(r => !r.agentOf && !r.forkFor).flatMap(r => r.promptRewrites || []);
    result = { rounds: chat.rounds.slice(after).filter(b => !summaryAsk(b)), summaries, rows, compactions };
  }).then(() => result);
}

/** The first request that carries `words` on a user message, and every later one, carry them on that message. */
function kept(rounds, words) {
  const first = rounds.findIndex(b => b.messages.some(m => m.role === "user" && holds(m, words)));
  assert.ok(first >= 0, words + " went out");
  const at = rounds[first].messages.findIndex(m => m.role === "user" && holds(m, words));
  for (const body of rounds.slice(first)) assert.ok(holds(body.messages[at], words), words + " stays at messages." + at);
  return at;
}

test("the earlier turns give way mid-turn: a watched line, a steer and memory's repository reading stay where they went", async () => {
  const { rounds, rows, summaries, compactions } = await replay({ early: 60_000, rounds: 1, over: 10_000, shell: true, steer: true });
  assert.deepEqual([summaries, compactions], [1, ["earlier"]]);
  assert.deepEqual(rows.map(r => r.event), ["compaction"]);
  const at = kept(rounds, REPO);
  assert.equal(kept(rounds, WATCHED), at, "both on the message the round after the summary sent");
  assert.ok(kept(rounds, STEER) > at, "the steer rides the next round's results");
});

test("the mode said again after the earlier turns gave way stays on the message it went on", async () => {
  const { rounds, rows, compactions } = await replay({ early: 60_000, rounds: 1, over: 10_000, mode: true });
  assert.deepEqual(compactions, ["earlier"]);
  assert.deepEqual(rows.map(r => r.event), ["compaction"]);
  assert.equal(kept(rounds, READ_ONLY_TEXT.slice(0, 60)), kept(rounds, REPO));
});

test("the turn's own rounds fold: what the summary's wait brought stays where it went", async () => {
  const { rounds, rows, summaries, compactions } = await replay({ early: 0, rounds: 5, over: 100_000, shell: true, steer: true });
  assert.deepEqual([summaries, compactions], [1, ["rounds"]]);
  assert.deepEqual(rows.map(r => r.event), ["rounds"]);
  assert.ok(kept(rounds, WATCHED) < kept(rounds, STEER));
});

test("the earlier turns and the turn's rounds give way together: one request carries what both summaries' wait brought", async () => {
  const { rounds, rows, summaries, compactions } = await replay({ early: 60_000, rounds: 3, over: 50_000, shell: true, steer: true });
  assert.deepEqual([summaries, compactions], [2, ["both"]]);
  // The fold took the rounds' reasoning first: the earlier turns' step finds none left to remove.
  assert.deepEqual(rows.map(r => r.event), ["rounds"]);
  assert.equal(kept(rounds, WATCHED), kept(rounds, REPO));
});
