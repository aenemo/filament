// @ts-check
// BUG-21 (FILAMENT Bug Tracker, 2026-09-30): the harness's Compact during a running agent turn was refused — "a turn
// is running in this session; compact when it ends" — while the loop already compacts its own rounds mid-turn at
// the compaction line. The owner expected it at the loop's next step. Compact now posts a `compact` steer to the
// run; the loop takes it off the mailbox (never a note to the model) and folds the turn's older rounds at the top
// of the next round, by the line's own machinery, the newest rounds whole.
import { roundCompactionWords } from "../src/ui/harness/lib/labels.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, fakeUpstream, anthropicReply, parseSse } from "./helpers/app.js";
import { until, gate, removeDirs } from "./helpers/wait.js";
import { createEventBus } from "../src/services/events.js";
import { estimateBodyTokens } from "../src/core/tokens.js";
import { createRunLog } from "../src/services/runs.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });
const sysOf = (b) => (Array.isArray(b.system) ? b.system.map((x) => x?.text ?? "").join("\n") : String(b.system || ""));
const lastText = (m) => (typeof m?.content === "string" ? m.content : (m?.content || []).filter((c) => c?.type === "text").map((c) => c.text).join("\n"));
const SUMMARY = "SUMMARY-OF-EARLIER-ROUNDS: read a.txt and b.txt, both hold markers.";
// The writer thinks in notes first (HarnessV3-AtHome AH-D9 a); only the summary reaches the next round.
const REPLY = `<analysis>\nNOTES-ON-ROUNDS: a.txt, then b.txt\n</analysis>\n<summary>\n${SUMMARY}\n</summary>`;

describe("the compact steer", () => {
  test("an agent run takes it without text and it never fires the stop signal; a team run refuses it", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-compact-steer-"));
    const runs = createRunLog({ events: createEventBus(), dataDir: dir, config: () => ({ observability: { runEvents: { persist: false } } }), ops: { record: () => {} } });
    try {
      runs.startRun({ id: "a1", kind: "agent-turn" });
      const box = runs.mailbox("a1");
      assert.equal(runs.steer("a1", { kind: "compact", text: "", from: "harness" }).ok, true);
      assert.equal(box.stopSignal.aborted, false, "a compact is no stop");
      assert.deepEqual(box.read().map((m) => m.kind), ["compact"]);
      runs.startRun({ id: "rc1", kind: "replay-compare" });
      const refused = runs.steer("rc1", { kind: "compact", text: "", from: "harness" });
      assert.equal(refused.ok, false);
      assert.match(String(refused.error), /agent turn/);
    } finally {
      runs.close();
      removeTreeSync(dir);
    }
  });
});

// Cold, the session's writer summarizes the transcript; warm, the loop's own model forks its conversation from the
// provider's cache — and that fork is told the developer asked, never that the turn "reached the compaction line". A
// fork its provider declines to write (the harness article audit of 12-10) is no summary: the same request must not be sent again.
for (const [warm, declines, side] of /** @type {const} */ ([[false, false, false], [true, false, false], [true, true, false], [false, true, false], [true, true, true], [false, true, true]]))
describe(`Compact during a running agent turn (${(warm ? "warm fork" : "cold transcript") + (declines ? side ? " with a second writer" : " declined" : "")})`, () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** @type {any[]} */
  const rounds = [];
  let summarized = 0;
  /** @type {string[]} the instruction each fork of the loop's own conversation was given */
  const forkAsks = [];
  const hold = gate();
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-compact-mid-"));
    for (const f of ["a", "b", "c"]) writeFileSync(join(root, `${f}.txt`), `MARKER-${f.toUpperCase()} ${"words ".repeat(800)}`);
    up = await fakeUpstream(async (call) => {
      const b = call.body || {};
      /** @param {any[]} blocks @param {string} [stop] */
      const answer = (blocks, stop = "end_turn") =>
        anthropicReply("", { model: "brain-model", stop, blocks, usage: { input_tokens: estimateBodyTokens(b, "request") - (warm ? 6 : 0), output_tokens: 7, ...(warm ? { cache_read_input_tokens: 4, cache_creation_input_tokens: 2 } : {}) } });
      // The summarizer: the session's writer (a transcript) or a fork of the loop's own conversation.
      const newest = lastText(b.messages?.at(-1));
      const fork = /^\[Filament: (this turn has reached the compaction line|the developer asked to compact this turn now)\./.test(newest);
      if (sysOf(b).includes("compaction summaries") || fork) {
        summarized++;
        if (fork) forkAsks.push(newest);
        if (side) assert.equal(b.model, summarized === 1 ? "brain-model" : "brain-side");
        if (declines && summarized === 1) {
          const response = answer([{ type: "text", text: "DECLINED-STUB" }], "refusal");
          return { ...response, json: { ...response.json, stop_details: { category: "reasoning_extraction" } } };
        }
        return answer([{ type: "text", text: REPLY }]);
      }
      rounds.push(b);
      const n = rounds.length;
      if (n === 1) return answer([{ type: "text", text: "Reading." }, toolUse("r1", "read", { path: "a.txt" })], "tool_use");
      if (n === 2) return answer([toolUse("r2", "read", { path: "b.txt" })], "tool_use");
      if (n === 3) {
        await hold.promise; // the developer presses Compact while round 3 is being decided
        return answer([toolUse("r3", "read", { path: "c.txt" })], "tool_use");
      }
      return answer([{ type: "text", text: "Done." }]);
    });
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 } } }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        if (side) cfg.memory.models = { summarizer: "brain-side" };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    hold.open();
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  // (fails before: the steer was refused — "kind must be one of note, veto, stop" — and nothing was folded)
  test("the loop folds the older rounds at its next step; the newest round and the turn go on", async () => {
    const res = await shim.house(
      "/v1/messages",
      { model: "agent/brain-model", max_tokens: 400, stream: true, messages: [{ role: "user", content: "read a, b and c" }] },
      { "x-filament-cwd": root, "x-session-id": `compact-mid-${warm ? "warm" : "cold"}${declines ? "-declined" : ""}` },
    );
    assert.equal(res.status, 200);
    const runId = String(res.headers.get("x-filament-request-id"));
    const body = res.text();
    await until(() => rounds.length === 3, "round 3's model call to be in flight");
    const s = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "compact", text: "", from: "harness" } });
    assert.equal(s.status, 200, await s.text());
    hold.open();
    const raw = await body;
    const text = parseSse(raw).map((f) => f.data).filter((d) => d?.delta?.type === "text_delta").map((d) => d.delta.text).join("");
    assert.match(text, /Done\./, "the turn went on to its end");
    assert.equal(summarized, side ? 2 : 1, "a refusal can only go to a different writer");
    assert.equal(rounds.length, 4);
    for (const b of rounds) {
      assert.ok(b.messages[0].content.at(-1).cache_control, "the turn's message carries its own marker on every request");
      assert.deepEqual(b.messages[0], rounds[0].messages[0]);
      assert.ok((JSON.stringify(b).match(/"cache_control"/g) || []).length <= 4);
    }
    const r4 = JSON.stringify(rounds[3].messages);
    const evts = (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=500`)).json()).events;
    const comp = evts.find((e) => e.type === "compaction");
    assert.ok(comp?.manual, JSON.stringify(comp));
    if (side) {
      assert.equal(comp.by, "brain-side");
      assert.equal(comp.refusal.model, "brain-model");
      assert.ok(comp.refusal.cost > 0);
      assert.match(roundCompactionWords(comp), /brain-side.*brain-model declined.*reasoning_extraction.*billed/);
    } else if (declines) {
      assert.equal(forkAsks.length, warm ? 1 : 0);
      assert.doesNotMatch(r4, /DECLINED-STUB|SUMMARY-OF-EARLIER-ROUNDS/);
      for (const marker of ["MARKER-A", "MARKER-B", "MARKER-C"]) assert.ok(r4.includes(marker));
      assert.equal(comp.result, "refused");
      assert.match(comp.error, /brain-model declined the summary \(reasoning_extraction\)/);
      const billed = await shim.record(comp.refusal.requestId);
      assert.ok(billed.cost > 0);
      assert.equal(comp.refusal.cost, billed.cost);
      return;
    }
    assert.ok(r4.includes("SUMMARY-OF-EARLIER-ROUNDS"), "round 4 carries the summary");
    // (fails before: yes — the writer's notes and tags rode into round 4 with the summary)
    assert.ok(!r4.includes("NOTES-ON-ROUNDS") && !r4.includes("<summary>"), "and not the notes the writer thought in");
    assert.ok(!r4.includes("DECLINED-STUB"), "nor what a declined fork wrote");
    const results = rounds[3].messages.flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : [])).filter((/** @type {any} */ b) => b?.type === "tool_result");
    assert.deepEqual(results.map((/** @type {any} */ b) => b.tool_use_id), ["r3"], "rounds 1–2's results were folded into it");
    assert.ok(r4.includes("MARKER-C"), "the newest round stays whole");
    // The files rounds 1–2 read come back after the summary, as they are on disk, the newest first; round 3's own call
    // shows c.txt (HarnessV3-AtHome AH-D9 b).
    // (fails before: yes — the files went with their results, to be read again)
    // They take at most half of what the fold freed: two reads were folded, so the newer file comes back and the older
    // is named. (fails before: yes — both came back whole, and the Compact the developer asked for freed nothing)
    const head = rounds[3].messages.find((/** @type {any} */ m) => m.role === "user" && /^\[Filament compacted rounds 1–2 of this turn/.test(String(m.content?.[0]?.text || "")));
    const block = String(head?.content?.[1]?.text || "");
    assert.match(block, /^\[Filament brought these back after the summary: the files the work used most recently, as they are on disk now\. A file only named was not brought back; read it again if you need it\.\]/);
    const [b, a] = [block.indexOf('<file path="b.txt">\n     1\tMARKER-B words'), block.indexOf('<file path="a.txt" shown="no">no room left after the files above</file>')];
    assert.ok(b > 0 && a > b, block.slice(0, 200));
    assert.ok(!block.includes("MARKER-A"), "the older file is named, not read back");
    assert.ok(!block.includes("c.txt"), "round 3 shows c.txt itself");
    assert.ok(!rounds.some((b) => JSON.stringify(b.messages).includes('"kind":"compact"')), "the request never reached the model as a note");
    assert.equal(comp.fromRound, 1);
    assert.equal(comp.toRound, 2);
    // (fails before: yes — the event said nothing of what came back, so the run's row could not say it)
    assert.deepEqual(comp.attached, { shown: 1, named: 1, plan: false });
    const fixed = estimateBodyTokens({ system: rounds[2].system, tools: rounds[2].tools }, "request");
    assert.equal(comp.tokensAfter, evts.find(e => e.type === "round-start" && e.round === 4).context);
    assert.ok(comp.tokensBefore > fixed && comp.tokensBefore - comp.tokensAfter > 0.3 * (comp.tokensBefore - fixed), `the Compact made room over ${fixed}: ${comp.tokensBefore} → ${comp.tokensAfter}`);
    const rec = await shim.record(runId);
    assert.ok((rec.changes || []).some((c) => /compacted rounds 1–2 of this turn on the developer's request/.test(c)), JSON.stringify(rec.changes));
    // (fails before: yes — the fork was told "this turn has reached the compaction line"; HarnessV3-FixRound F1 item 9)
    assert.equal(forkAsks.length, warm ? 1 : 0, warm ? "the loop's own model wrote it from its warm cache" : "cold: the transcript");
    if (warm) {
      assert.match(forkAsks[0], /^\[Filament: the developer asked to compact this turn now\. /);
      assert.doesNotMatch(forkAsks[0], /compaction line/);
      if (!side) assert.ok((rec.changes || []).some((c) => /on the developer's request, summarized by brain-model, from its warm cache/.test(c)), JSON.stringify(rec.changes));
    }
    // (fails before: yes — the fork's record read as the developer's sub-agent; HarnessV3-FixRound decision 27)
    const forks = (await (await shim.api("/api/requests?limit=50&source=compaction")).json()).requests;
    assert.deepEqual(forks.map((/** @type {any} */ r) => [r.source, r.parentRequest, r.subagentOf]), warm ? [["compaction", runId, "owner"]] : [], "the fork is a Compaction fork, caused by the turn it compacted");
  });
});
