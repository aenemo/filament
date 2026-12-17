// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { messageHash } from "../src/services/memory/brain.js";
import { LETTER_WAKE_LINE } from "../src/app/sessions/wake.js";
import { estimateTokens } from "../src/core/tokens.js";
import { estimateCost } from "../src/core/pricing.js";
import { invalidAt, plain, reply, signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";
import { promptCache } from "./helpers/prompt-cache.js";

const wakeKey = messageHash({ role: "user", content: [text(LETTER_WAKE_LINE)] });
const card = { sample: { input: 10, cacheRead: 1, cacheWrite: 12.5 } };

const weigh = ({ cache_control: _, ...block }) => estimateTokens(JSON.stringify(block));
const isMemory = block => /^\s*<filament-memory\b/.test(block?.text || "");
/** A request part by part, in the replay's weight: the tools, the standing prompt and memory's part of the system. */
function partsOf(body) {
  const system = typeof body.system === "string" ? [text(body.system)] : body.system || [];
  const sum = list => list.reduce((n, b) => n + weigh(b), 0);
  return { tools: sum(body.tools || []), standing: sum(system.filter(b => !isMemory(b))), memory: sum(system.filter(isMemory)),
    memoryText: system.filter(isMemory).map(b => b.text).join("") };
}
const seed = (chat, words) => chat.archive.items.add({ projectId: chat.archive.getChain(chat.id).project_id, kind: "rule", origin: "person", status: "confirmed", text: words });
const big = (root, name) => writeFileSync(join(root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));

test("the request after a compaction reads the tools and the standing prompt, the renewed briefing written after them", async t => {
  const cache = promptCache(weigh);
  const rows = [];
  let file = "";
  let step = 0;
  await wireChat({
    strict: true,
    settings: { context: { compaction: { method: "summary", instantTokens: 0, writer: "session", mode: "auto", thresholdPercent: 50 } } },
    configure: cfg => { cfg.upstreams[0].pricing["brain-model"].contextTokens = 81_000; },
    answer: (body, n) => {
      const last = body.messages.at(-1).content?.find?.(b => b.type === "tool_result");
      step++;
      const summary = file === "three" && step > 1 && !last;
      rows.push({ file, summary, ...partsOf(body), ...cache(body, n) });
      if (summary) return reply([text("<summary>\nThese are earlier turns.\n</summary>")]);
      if (file === "three" && last?.tool_use_id === "r-three") return signed(body, use("post"));
      return last ? signed(body, text()) : signed(body, use("r-" + file, "read", { path: file + ".txt" }));
    },
  }, async chat => {
    seed(chat, "When reading files use cyan mode for all exports.");
    for (const name of ["one", "two", "three", "four"]) {
      if (name === "three") seed(chat, "When reading files use post-fold-omega mode for all exports.");
      file = name;
      step = 0;
      big(chat.root, name);
      await chat.send("read " + name + ".txt");
    }
    assert.equal(chat.archive.getCompactions(chat.id).at(-1).method, "summary");
    // Between turns: a compaction the next turn finds, its briefing seated afresh.
    seed(chat, "When reading files use between-turns-zeta mode for all exports.");
    chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 4, summaryText: "Earlier work complete", kind: "autofit", method: "summary", window: "harness" });
    file = "five";
    step = 0;
    big(chat.root, "five");
    const cold = rows.length;
    await chat.send("read five.txt", { sendAsIs: true });
    const s = rows.findIndex(r => r.summary);
    const after = [rows[s + 1], rows[cold]];
    t.diagnostic(JSON.stringify(rows.map(({ memoryText: _, ...r }) => r)));
    assert.ok(s > 0 && rows[s].read > 0, "the summary request read the conversation it summarizes");
    assert.doesNotMatch(rows[s - 1].memoryText, /post-fold-omega/);
    assert.match(after[0].memoryText, /post-fold-omega/, "the compaction renewed the briefing");
    for (const r of after) {
      assert.ok(r.tools > 0 && r.standing > 0 && r.memory > 0, JSON.stringify(r));
      assert.equal(r.hit, -1, "the read ends at the system's mark");
      assert.equal(r.read, r.tools + r.standing, "the tools and the standing prompt come from cache");
    }
  });
});

test("two compactions further apart than the cache entry's life: what the second reads hangs on the provider", async t => {
  const out = {};
  for (const path of [false, true]) {
    const cache = promptCache(weigh, { path });
    const rows = [];
    let clock = 0;
    await wireChat({
      settings: { model: { cacheTtl: "5m" } },
      answer: body => {
        const r = { ...partsOf(body), ...cache(body, clock++) };
        rows.push(r);
        return body.messages.at(-1).content?.some?.(b => b.type === "tool_result") ? signed(body, text()) : signed(body, use("r" + rows.length));
      },
    }, async chat => {
      const firsts = [];
      const turn = async (words, extra) => {
        firsts.push(rows.length);
        await chat.send(words, extra);
      };
      seed(chat, "When reading files use cyan mode for all exports.");
      for (let i = 0; i < 3; i++) await turn("go on");
      for (const [n, words] of [[3, "first-fold-omega"], [7, "second-fold-zeta"]]) {
        seed(chat, `When reading files use ${words} mode for all exports.`);
        chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: n, summaryText: "Earlier work " + n, kind: "autofit", method: "summary", window: "harness" });
        await turn("go on", { sendAsIs: true });
        // Turns a third of the entry's life apart: the chat stays warm, the standing prompt is read only inside longer reads.
        for (let i = 0; i < 3; i++) {
          clock += 100;
          await turn("go on");
        }
      }
      out[path ? "path" : "hit"] = { rows, compactions: [rows[firsts[3]], rows[firsts[7]]] };
    });
  }
  t.diagnostic(JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.compactions.map(({ memoryText: _, ...r }) => r)]))));
  for (const { compactions: [first, second] } of Object.values(out)) {
    assert.equal(first.read, first.tools + first.standing);
    assert.ok(second.memory > 0 && second.standing === first.standing && second.tools === first.tools);
  }
  // A provider that keeps alive what a longer read holds: the second compaction reads them as the first did.
  assert.equal(out.path.compactions[1].read, out.path.compactions[1].tools + out.path.compactions[1].standing);
  // One that refreshes only the entry it read: the standing prompt's ran out, and the second writes it again, as every
  // compaction did before memory's part followed it. The live check (docs/GUIDE.md) says which.
  assert.equal(out.hit.compactions[1].read, 0);
});

test("three warm starts read the previous round after repeated wakes and a Reviewer edit", async t => {
  const cache = promptCache(block => estimateTokens(JSON.stringify(block)));
  const refused = [];
  const starts = [];
  const requests = [];
  let left = 0;
  await wireChat({
    answer: (body, n) => {
      const at = invalidAt(body);
      if (at >= 0) {
        refused.push(at);
        return { status: 400, json: { type: "error", error: { type: "invalid_request_error",
          message: "messages." + at + ".content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation." } } };
      }
      const { read, write, total } = cache(body, n);
      const cost = estimateCost("sample", { input: total - read - write, cacheRead: read, cacheWrite: write }, card);
      requests.push({ read, write, total, cost });
      return signed(body, --left > 0 ? use("r" + n) : text());
    },
  }, async chat => {
    const change = async may => {
      const r = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may } });
      assert.equal(r.status, 200, await r.text());
    };
    await change("copy");
    for (let i = 0; i < 8; i++) await chat.send(LETTER_WAKE_LINE);
    chat.archive.setBlock(chat.id, wakeKey, "older note", 8, "turn");
    chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 8, summaryText: "Earlier work complete", kind: "autofit", method: "summary", window: "harness" });
    left = 20;
    let before = await chat.send(LETTER_WAKE_LINE, { sendAsIs: true });
    await change("read");
    const pairs = [];
    for (const words of [LETTER_WAKE_LINE, LETTER_WAKE_LINE, "go on"]) {
      const previous = requests.at(-1);
      const index = requests.length;
      const start = chat.rounds.length;
      left = 20;
      const last = await chat.send(words);
      starts.push({ previous: previous.read + previous.write, ...requests[index] });
      pairs.push([before, chat.rounds[start]]);
      before = last;
    }
    t.diagnostic(JSON.stringify({ starts, refused }));
    assert.deepEqual(refused, []);
    assert.equal(starts.length, 3);
    for (const { previous, read, write, total, cost } of starts) {
      assert.ok(previous > 0);
      assert.equal(read, previous);
      assert.ok(cost > 0 && write > 0 && write <= total - read);
    }
    for (const [a, b] of pairs) {
      assert.deepEqual(a.tools, b.tools);
      assert.deepEqual(a.system, b.system);
      assert.deepEqual(b.messages.slice(0, a.messages.length).map(plain), a.messages.map(plain));
      assert.doesNotMatch(JSON.stringify(b.messages), /older note/);
    }
    assert.equal(requests.length, 88);
    assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
  });
});

test("earlier request bytes change only at recorded events through a fold, retry, stop, Undo and update", async () => {
  let phase = "start";
  let n = 0;
  const invalid = [];
  const stop = Promise.withResolvers();
  const released = Promise.withResolvers();
  await wireChat({
    strict: true,
    settings: {
      context: { compaction: { method: "summary", instantTokens: 0, writer: "session", mode: "auto", thresholdPercent: 50 } },
      model: { thinking: { keepInHistory: true } },
    },
    configure: cfg => { cfg.upstreams[0].pricing["brain-model"].contextTokens = 81_000; },
    answer: async (body) => {
      const { messages } = body;
      n++;
      const result = messages.at(-1).content?.some?.(b => b.type === "tool_result");
      if (phase === "three" && n > 1 && !result) return reply([text("No summary.")], "refusal");
      const at = invalidAt(body);
      if (at >= 0) invalid.push({ phase, n, at });
      if (phase === "stop") {
        stop.resolve(true);
        await released.promise;
      }
      if (phase === "picture" && n === 2) return { status: 400, json: { type: "error", error: {
        type: "invalid_request_error", message: "This model does not support image input.",
      } } };
      if (n === 1 && ["one", "two", "three", "picture"].includes(phase))
        return signed(body, use("read" + phase, "read", { path: phase === "picture" ? "shot.png" : phase + ".txt" }));
      return signed(body, phase === "three" && n === 2 || phase === "picture" && n === 3 ? use("more" + phase) : text());
    },
  }, async chat => {
    const { id, archive, root } = chat;
    const checks = [];
    const collect = () => checks.push(...ticks(chat).flatMap(r => r.promptChecks || []));
    const post = (path, body = {}) => chat.app.api(chat.api + path, { method: "POST", body });
    const send = (action, words, extra = {}) => {
      phase = action;
      n = 0;
      return chat.send(words, extra);
    };
    const original = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: "copy" } });
    assert.equal(original.status, 200, await original.text());
    for (let i = 0; i < 3; i++) await send("letter", LETTER_WAKE_LINE);
    await send("continue", "go on");
    archive.setBlock(id, wakeKey, "wrong wake", 8, "turn");
    archive.addCompaction(id, { fromTurn: 1, toTurn: 4, summaryText: "Work before fold", kind: "autofit", method: "summary", window: "harness" });
    for (const name of ["one", "two", "three"]) {
      writeFileSync(join(root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));
      await send(name, name === "three" ? LETTER_WAKE_LINE : "go on", { sendAsIs: true });
    }
    const fold = archive.getCompactions(id).at(-1);
    assert.ok(fold.method === "fold" && fold.detail?.refusal, "declined in-turn summary fell back to a fold");
    const boundary = chat.rounds.at(-1);
    collect();
    await chat.restart();
    const next = await send("cold", "go on", { sendAsIs: true });
    assert.deepEqual(next.messages.slice(0, boundary.messages.length).map(plain), boundary.messages.map(plain));
    writeFileSync(join(root, "shot.png"), Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.alloc(2048)]));
    const retry = await send("picture", "read image");
    assert.equal(n, 4);
    assert.match(JSON.stringify(retry.messages), /provider refused the request with it/);
    const before = chat.archive.lastPrompt(id, "harness");
    phase = "stop";
    const pending = post("/turns", { content: "interrupt here", stream: false });
    try {
      assert.ok(await Promise.race([stop.promise, pending.then(() => false)]), "turn reached the held request");
      const stopped = await post("/stop");
      assert.equal(stopped.status, 200, await stopped.text());
    } finally { released.resolve(true); }
    await pending;
    assert.equal(chat.archive.lastPrompt(id, "harness").id, before.id);
    const back = await post("/rewind", { turn: 9, what: "conversation" });
    assert.equal(back.status, 200, await back.text());
    const undo = await post("/rewind/undo");
    assert.equal(undo.status, 200, await undo.text());
    await send("after undo", "go on");
    const pin = chat.archive.getChain(id).meta.loopPrefix;
    chat.archive.mergeMeta(id, { loopPrefix: { ...pin, build: "old" } });
    const change = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: "read" } });
    assert.equal(change.status, 200, await change.text());
    await send("update", "go on", { sendAsIs: true });
    await send("stable", "go on");
    collect();
    assert.deepEqual(invalid, []);
    assert.ok(checks.length >= 18);
    assert.deepEqual(checks.filter(c => c.unexplained), []);
    assert.equal(checks.at(-1).changed, 0);
    const events = checks.flatMap(check => check.changes.map(c => c.event));
    assert.ok(events.includes("update"), JSON.stringify(events));
    for (const body of chat.rounds) assert.doesNotMatch(JSON.stringify(body.messages), /wrong wake/);
  });
});
