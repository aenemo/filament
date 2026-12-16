// @ts-check
// What goes on the newest message while a running turn makes room stays on it in every later request: the lines a
// watch caught while the summary was written, a steer, the mode said again, and the repository reading memory adds as
// the compaction renews the briefing (a copy of the request held it once, and the next round sent the message without
// it: an unexplained row and the round's reasoning stripped, live on 12-16).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { estimateBodyTokens, estimateTokens } from "../src/core/tokens.js";
import { READ_ONLY_TEXT } from "../src/core/mode-words.js";
import { untoldOf } from "../src/adapters/tools/hands.js";
import { EARLIER_FORK_INSTRUCTION, roundsForkInstruction } from "../src/app/sessions/compactor.js";
import { signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";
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
    const marked = JSON.stringify(chat.archive.turnBodies(id).flatMap(t => t.work)).includes("cache_control");
    result = { rounds: chat.rounds.slice(after).filter(b => !summaryAsk(b)), summaries, rows, compactions, marked };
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
  const { rounds, rows, summaries, compactions, marked } = await replay({ early: 60_000, rounds: 1, over: 10_000, shell: true, steer: true });
  assert.deepEqual([summaries, compactions], [1, ["earlier"]]);
  assert.deepEqual(rows.map(r => r.event), ["compaction"]);
  const at = kept(rounds, REPO);
  // The loop holds memory's reading as its own block: no request's cache marker stays on it, nor on the work archived.
  assert.ok(!JSON.stringify(rounds.at(-1).messages[at]).includes("cache_control"), "no marker where the rules put none");
  assert.equal(marked, false);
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

// The turn's first request refused for size: room is made and the request goes again. Still the turn's opening, what
// memory places on its message there is kept with the opening, and every later request rebuilds it so.
const sizeRefused = [false, true].flatMap(tools => ["next turn", "fork", "rewind", "project move"].map(after => ({ tools, after, mode: false })));
for (const { tools, after, mode } of [...sizeRefused, { tools: false, after: "next turn", mode: true }, { tools: true, after: "rewind", mode: true }])
test("a first request sent again after a size refusal keeps memory's reading on its message (" + (tools ? "a tool round, " : "") + (mode ? "the mode said at its start, " : "") + after + ")", () => {
  let phase = 0, refused = 0, id = "";
  return wireChat({
    strict: true,
    answer: async (body, n) => {
      if (summaryAsk(body)) return signed(body, text("<summary>Work so far " + n + ".</summary>"));
      if (phase === 0) return signed(body, text(wordsOf("EARLY", 60_000)));
      if (phase === 1 && !refused) return refused = 1, { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 250000 tokens > 200000 maximum" } } };
      const results = JSON.stringify(body.messages.at(-1)).includes("tool_result");
      return phase === 1 && tools && !results ? signed(body, use("r1")) : signed(body, text("Done " + n));
    },
  }, async chat => {
    id = chat.id;
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: chat.root });
    git("init", "-q");
    git("add", "a.txt");
    git("commit", "-q", "-m", "start");
    const rule = () => chat.archive.items.add({ projectId: chat.archive.getChain(id).project_id, kind: "rule", origin: "person", status: "confirmed", text: "Use parser mode when exporting." });
    rule();
    await chat.send("first");
    phase = 1;
    // The turn's start says the mode after its message: memory's reading goes ahead of it.
    const retried = await chat.send("work on it", mode ? { settingsPatch: { loop: { permissions: "read-only" } }, sendAsIs: true } : {});
    phase = 2;
    assert.equal(refused, 1);
    const at = retried.messages.findIndex(m => holds(m, REPO));
    assert.equal(at, retried.messages.length - (tools ? 3 : 1), "on the turn's message");
    const blocks = retried.messages[at].content.map(b => holds({ content: [b] }, REPO) ? "repo" : JSON.stringify(b).includes(escaped(READ_ONLY_TEXT.slice(0, 60))) ? "mode" : b.type);
    assert.deepEqual(blocks.slice(-2), mode ? ["repo", "mode"] : ["text", "repo"]);
    const turn = chat.archive.getTurns(id)[1];
    const kept = chat.archive.getMessage(turn.meta.opening.memory).message.content;
    assert.deepEqual(kept.map(b => b.kind), ["repo"]);
    if (after === "fork") id = (await (await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 2 } })).json()).chainId;
    if (after === "rewind") {
      await chat.send("to rewind");
      assert.equal((await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 3, what: "conversation" } })).status, 200);
    }
    if (after === "project move") {
      const folder = join(chat.root, "moved");
      mkdirSync(folder);
      chat.archive.moveChain(id, chat.archive.ensureProject(folder).id);
      rule();
    }
    const r = await chat.app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { content: "continue", stream: false } });
    assert.equal(r.status, 200, await r.text());
    const next = chat.rounds.at(-1);
    assert.equal(holds(next.messages[at], REPO), after !== "project move", "the opening as the record says");
  });
});

// A turn that goes on after its failed try is no opening (agent/turn.js `anew`): its first request's newest message is
// the try's work, and what memory places there is kept with that work.
test("a turn that goes on after its failed try, its first request refused for size, keeps memory's reading once", () => {
  let phase = 0, refused = 0;
  return wireChat({
    strict: true,
    answer: async (body, n) => {
      if (summaryAsk(body)) return signed(body, text("<summary>Work so far " + n + ".</summary>"));
      if (phase === 0) return signed(body, text(wordsOf("EARLY", 60_000)));
      const results = JSON.stringify(body.messages.at(-1)).includes("tool_result");
      if (phase === 1) return results ? { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not finish" } } } : signed(body, use("r1"));
      if (phase === 2 && !refused) return refused = 1, { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 250000 tokens > 200000 maximum" } } };
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: chat.root });
    git("init", "-q");
    git("add", "a.txt");
    git("commit", "-q", "-m", "start");
    chat.archive.items.add({ projectId: chat.archive.getChain(chat.id).project_id, kind: "rule", origin: "person", status: "confirmed", text: "Use parser mode when exporting." });
    await chat.send("first");
    phase = 1;
    const failed = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "work on it", stream: false } });
    assert.equal(failed.status, 502);
    phase = 2;
    // The page's Retry names the turn it goes on with (sessions/service.js `goingOn`).
    const retried = await chat.send("work on it", { continues: 2 });
    assert.equal(refused, 1);
    assert.match(JSON.stringify(retried.messages.at(-1)), /tool_result/, "it went on from the try's work");
    phase = 3;
    const next = await chat.send("continue");
    assert.equal(JSON.stringify(next.messages).split(escaped(REPO)).length - 1, 1);
  });
});

test("what a request's pass changes on the newest message, other than adding text, shows on that request; the loop keeps its own", () => {
  let changed = 0;
  return wireChat({
    answer: async (body, n) => n === 1 ? signed(body, use("r1")) : signed(body, text("Done " + n)),
  }, async chat => {
    const memory = chat.app.app.memory;
    const prepare = memory.prepare.bind(memory);
    memory.prepare = async (/** @type {any} */ at, /** @type {any} */ o) => {
      const prep = await prepare(at, o);
      const m = at.body?.messages?.at(-1);
      if (!changed && Array.isArray(m?.content) && m.content.some(b => b?.type === "tool_result")) {
        changed++;
        m.content = m.content.map(b => b?.type === "tool_result" ? { ...b, content: "CHANGED" } : b);
      }
      return prep;
    };
    await chat.send("read it");
    await chat.send("next");
    assert.equal(changed, 1);
    const [, sent, next] = chat.rounds;
    assert.ok(holds(sent.messages[2], "CHANGED"));
    assert.ok(!holds(next.messages[2], "CHANGED"), "the loop's own message");
    const checks = ticks(chat).map(r => r.promptChecks[0]);
    assert.deepEqual([checks[1].changes, checks[1].unexplained], [[{ at: "messages.2" }], 1]);
    assert.deepEqual([checks[2].changes.map(c => [c.at, c.event]), checks[2].unexplained], [[["messages.2.content.0", undefined]], 1]);
  });
});
