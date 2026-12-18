// @ts-check
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { Archive } from "../src/services/memory/archive.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { callsOn, invalidAt, plain, signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";
import { forkPrompt } from "../src/services/memory/fork-prompt.js";

const thoughts = b => b.messages.flatMap((m, i) => m.content?.some?.(v => v.type === "thinking") ? [i] : []);
const rewrites = chat => chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites || [];
const exchange = (b, n) => signed(b, n % 2 ? use("read" + n) : text());
// Reviewer's level moved to its own copy: the tools hold, and the note says who the agent tool launches now (a18b).
const AGENT_CHANGE = "reviewer: your tools in its own copy of the project";

async function fork(chat, atTurn, id = chat.id) {
  const r = await chat.app.api("/api/sessions/" + id + "/fork", { method: "POST", body: { atTurn } });
  assert.equal(r.status, 200, await r.clone().text());
  return (await r.json()).chainId;
}

async function next(chat, id) {
  const start = chat.rounds.length;
  const r = await chat.app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: false, content: "continue" } });
  assert.equal(r.status, 200, await r.text());
  return chat.rounds[start];
}

for (const kind of ["ask", "permission"]) for (const prior of [0, 1]) for (const later of [false, true])
test("fork and rewind split a joined " + kind + " answer" + (prior ? " after a tool" : "") + (later ? " after another turn" : ""), () => wireChat({
  strict: true,
  settings: { loop: { permissions: "edit" }, model: { thinking: { keepInHistory: true } } },
  answer: (b, n) => signed(b, n <= prior ? use("before") : n === prior + 1
    ? kind === "ask" ? use("ask", "ask", { question: "Use this?" }) : use("check", "bash", { command: 'node -e "console.log(42)"' })
    : text()),
}, async chat => {
  await chat.send("check");
  assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, kind);
  await chat.send("no");
  if (later) await chat.send("more");
  const turns = chat.archive.turnBodies(chat.id);
  const at = 1 + prior * 2;
  const cuts = chat.archive.lastPrompt(chat.id, "harness").cuts;
  assert.deepEqual(cuts.slice(0, 2), [[turns[0].turnId, 0, 0, 0], [turns[1].turnId, at, at, 1]]);
  const child = await fork(chat, 1);
  const rewind = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(rewind.status, 200, await rewind.clone().text());
  if (later) await chat.restart();
  for (const [id, event] of [[child, "fork"], [chat.id, "rewind"]]) {
    const sent = await next(chat, id);
    assert.deepEqual(thoughts(sent), prior ? [1] : []);
    assert.equal(invalidAt(sent), -1);
    assert.ok(sent.messages[at - 1].content.some(b => b.cache_control));
    const changed = "messages." + at + ".content.0";
    const check = ticks(chat).at(-1).promptChecks[0];
    assert.deepEqual([check.changes[0]?.at, check.changes[0]?.event], [changed, event]);
    assert.ok(check.changes.every(c => c.event === event));
    assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [[event, 1, changed]]);
    await next(chat, id);
    assert.deepEqual(rewrites(chat), []);
  }
}));

for (const wire of ["anthropic", "openai", "responses"]) test(wire + " fork keeps the question's omission but drops the answer's", () => {
  const at = wire === "anthropic" ? 4 : 2;
  const parent = {
    head: 0, wire, tools: { blocks: [] }, system: { blocks: [] }, scope: { turn: 2 },
    messages: Array.from({ length: 6 }, () => []), cuts: [[1, 0, 0, 0], [2, 2, 4, 1]],
    omitted: [{ at }, { at: at + 1 }], gaps: [{ at: 2 }, { at: 3 }], media: [[2, "ask"], [3, "answer"]],
  };
  const forked = forkPrompt(parent, new Map([[1, 10]]), new Map());
  assert.equal(forked.splitAt, 4);
  assert.equal(forked.messages.length, 5);
  assert.deepEqual(forked.omitted, [{ at }]);
  assert.deepEqual(forked.gaps, [{ at: 2 }]);
  assert.deepEqual(forked.media, [[2, "ask"]]);
});

test("a fork requires a recorded join flag on every cut", () => {
  const parent = {
    head: 0, wire: "anthropic", tools: { blocks: [] }, system: { blocks: [] },
    scope: { turn: 1, turnUser: 0, sentUser: 0 }, messages: [[]],
  };
  const copy = p => forkPrompt(p, new Map([[1, 10]]), new Map());
  assert.equal(copy(parent), null);
  for (const cut of [[1, 0, 0], [1, 0, 0, 2], [1, 0, 0, -1]])
    assert.equal(copy({ ...parent, cuts: [cut] }), null);
  assert.deepEqual(copy({ ...parent, cuts: [[1, 0, 0, 0]] }).cuts, [[10, 0, 0, 0]]);
});

test("a nested fork keeps an unverified reply flag only at its original boundary", () => {
  const prompt = {
    head: 0, wire: "anthropic", tools: { blocks: [] }, system: { blocks: [] },
    scope: { turn: 3 }, messages: Array.from({ length: 7 }, () => []),
    cuts: [[1, 0, 0, 0], [2, 4, 4, 0], [3, 6, 6, 0]],
    answerNotes: [{ ask: 2, answer: 4, bound: false }],
  };
  const line = forkPrompt(prompt, new Map([[1, 10], [2, 20], [4, 40]]), new Map(), true);
  assert.equal(line.messages.length, 5);
  assert.equal(line.unverifiedAnswer, true);
  assert.deepEqual(line.answerNotes, [], "the note it rejoined stands at its end, so it goes no further");
  const same = forkPrompt(line, new Map([[10, 11], [20, 21], [40, 41]]), new Map());
  assert.equal(same.unverifiedAnswer, true);
  const earlier = forkPrompt(line, new Map([[10, 11]]), new Map());
  assert.equal(earlier.messages.length, 4);
  assert.ok(!earlier.unverifiedAnswer);
});

// (fails before: yes — a note's places were the request's before its rewind, and the first note of the line's turns was
// taken whichever turn the line ends on)
test("a line fork rejoins at the pause of the turn it ends on, read from the cuts, and carries the notes inside it", () => {
  // Turn 2 paused and turn 4's answer was rewound; turn 3 paused and turn 5's answer was rewound; turn 6 replaced it.
  const prompt = {
    head: 0, wire: "anthropic", tools: { blocks: [] }, system: { blocks: [] },
    scope: { turn: 6 }, messages: Array.from({ length: 11 }, () => []),
    cuts: [[1, 0, 0, 0], [2, 2, 3, 0], [3, 5, 7, 0], [6, 8, 10, 0]], gaps: [{ at: 6 }, { at: 7 }],
    answerNotes: [{ ask: 2, answer: 4, bound: true }, { ask: 3, answer: 5, bound: true }],
  };
  const turns = new Map([[1, 10], [2, 20], [3, 30], [4, 40], [5, 50]]);
  const line = forkPrompt(prompt, turns, new Map(), true);
  assert.deepEqual([line.messages.length, line.unverifiedAnswer], [9, false], "up to turn 3's note, one message before turn 6");
  assert.deepEqual(line.gaps, [{ at: 6 }], "in the draft too: the note's place is the line's end");
  assert.deepEqual(line.answerNotes, [{ ask: 20, answer: 40, bound: true }], "turn 2's pause stands inside it; turn 3's was rejoined");
  // Where the next turn answers the pause again, the fork keeps the call that asked, as any fork of a join does.
  const joined = forkPrompt({ ...prompt, cuts: [[1, 0, 0, 0], [2, 2, 3, 0], [3, 5, 7, 0], [6, 6, 8, 1]] }, turns, new Map(), true);
  assert.deepEqual([joined.messages.length, joined.splitAt], [9, 8]);
});

for (const [last, rewind] of [[2, 2], [3, 2], [3, 3]]) test("rewind to turn " + rewind + " before the first send in a fork at turn " + last, () => wireChat({
  strict: true,
  answer: (body, n) => signed(body, n === 1 ? use("first") : n === 3 ? use("ask", "ask", { question: "Proceed?" }) : text()),
}, async chat => {
  await chat.send("check");
  await chat.send("ask");
  assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, "ask");
  const answered = await chat.send("yes");
  assert.deepEqual(thoughts(answered), [1, 5]);
  const child = await fork(chat, last);
  const back = await chat.app.api("/api/sessions/" + child + "/rewind", { method: "POST", body: { turn: rewind, what: "conversation" } });
  assert.equal(back.status, 200, await back.clone().text());
  await chat.restart();
  const sent = await next(chat, child);
  assert.deepEqual(thoughts(sent), [1]);
  assert.equal(invalidAt(sent), -1);
  const split = rewind === 3;
  assert.equal(sent.messages.length, split ? 7 : 5);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), split ? [["rewind", 1, "messages.5.content.0"]] : []);
  assert.equal(chat.archive.lastPrompt(child, "harness").answerNotes?.length ?? 0, Number(split));
  await next(chat, child);
  assert.deepEqual(rewrites(chat), []);
}));

test("a line fork restores the signed question that the live line replaced with its note", () => wireChat({
  strict: true,
  answer: (body, n) => signed(body, n === 1 ? use("ask", "ask", { question: "Continue?" }) : text()),
}, async chat => {
  await chat.send("ask");
  const answered = await chat.send("yes");
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(back.status, 200);
  const line = chat.archive.getTurns(chat.id).find(t => t.meta?.rewound)?.meta.rewound.line;
  await chat.send("replacement");
  await chat.send("more");
  await chat.restart();
  const r = await chat.app.api(chat.api + "/lines/" + encodeURIComponent(line) + "/fork", { method: "POST", body: {} });
  assert.equal(r.status, 200);
  const child = (await r.json()).id;
  const sent = await next(chat, child);
  assert.deepEqual(thoughts(sent), [1]);
  assert.deepEqual(plain(sent.messages[1]), plain(answered.messages[1]));
  assert.equal(invalidAt(sent), -1);
  assert.deepEqual(rewrites(chat), []);
  await next(chat, child);
  assert.deepEqual(rewrites(chat), []);
}));

// (fails before: yes — the note kept the place the answer had in the request before the rewind, one past the note once
// the effort entry left, so the reopened line kept the note where the question goes: S2 stripped as "unexplained")
test("a line fork rejoins the question where the note stood after an effort entry left the asking turn", () => wireChat({
  strict: true,
  configure(cfg) { cfg.rules = { ...cfg.rules, effort: { ...cfg.rules?.effort, inPlaceModels: "^brain-model$" } }; },
  answer: (body, n) => signed(body, n === 2 ? use("q1", "ask", { question: "Go?" }) : text("Done " + n)),
}, async chat => {
  await chat.send("setup");
  const effort = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch: { model: { effort: "high" } } } });
  assert.equal(effort.status, 200, await effort.clone().text());
  const asked = await chat.send("ask me");
  assert.ok(asked.messages.length > 3, "the effort entry follows the asking message");
  await chat.send("yes");
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 3, what: "conversation" } });
  assert.equal(back.status, 200);
  const line = chat.archive.getTurns(chat.id).find(t => t.meta?.rewound)?.meta.rewound.line;
  const { config } = await (await chat.app.api("/api/state")).json();
  config.rules.effort.inPlaceModels = "^never$";
  const put = await chat.app.api("/api/config", { method: "PUT", body: config });
  assert.equal(put.status, 200, await put.clone().text());
  await chat.send("instead", { sendAsIs: true });
  const r = await chat.app.api(chat.api + "/lines/" + encodeURIComponent(line) + "/fork", { method: "POST", body: {} });
  assert.equal(r.status, 200);
  const child = (await r.json()).id;
  const sent = await next(chat, child);
  assert.ok(sent.messages.some(m => m.content?.some?.(b => b.type === "tool_use" && b.id === "q1")), "the joined question goes on the line");
  // Its signature was made with the effort entry before it, which the line's request no longer holds.
  assert.equal(invalidAt(sent), -1);
  assert.deepEqual(rewrites(chat).filter(r => !r.event), []);
}));

// (fails before: yes — a rewind seen across a change of wire recorded no note, so the reopened line kept the note where
// the joined question goes: "unexplained")
test("a line fork rejoins the question where the note stood after the chat moved to another wire", () => wireChat({
  strict: true,
  configure(cfg) {
    cfg.upstreams.push({ id: "o", name: "o", type: "openai", wireApi: "chat-completions", baseUrl: cfg.upstreams[0].baseUrl, apiKey: "test", enabled: true, pricing: { "gpt-model": { input: 1, output: 1, contextTokens: 200_000 } } });
    cfg.routes.unshift({ match: "gpt-*", upstream: "o", upstreamModel: "{model}", enabled: true });
  },
  answer: (body, n) => signed(body, n === 1 ? use("ask", "ask", { question: "Continue?" }) : text()),
}, async chat => {
  await chat.send("ask");
  await chat.send("yes");
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(back.status, 200);
  const line = chat.archive.getTurns(chat.id).find(t => t.meta?.rewound)?.meta.rewound.line;
  const moved = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch: { model: { name: "agent/gpt-model" } } } });
  assert.equal(moved.status, 200, await moved.clone().text());
  const instead = await chat.send("instead", { sendAsIs: true });
  assert.ok(Array.isArray(instead.messages) && !instead.system, "the replacement went out on the other wire");
  const r = await chat.app.api(chat.api + "/lines/" + encodeURIComponent(line) + "/fork", { method: "POST", body: {} });
  assert.equal(r.status, 200);
  const child = (await r.json()).id;
  const sent = await next(chat, child);
  assert.ok(sent.messages.some(m => m.tool_calls?.[0]?.id === "ask"), "the joined question goes on the line");
  assert.deepEqual(rewrites(chat).filter(r => !r.event), []);
}));

test("reopening an answer after a prefix edit retires the old signature once", () => wireChat({
  strict: true,
  answer: (body, n) => signed(body, n === 1 ? use("ask", "ask", { question: "Continue?" }) : text()),
}, async chat => {
  await chat.send("ask");
  await chat.send("yes");
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(back.status, 200);
  const line = chat.archive.getTurns(chat.id).find(t => t.meta?.rewound)?.meta.rewound.line;
  await chat.send("replacement");
  await chat.send("new tools", { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true });
  const r = await chat.app.api(chat.api + "/lines/" + encodeURIComponent(line) + "/fork", { method: "POST", body: {} });
  assert.equal(r.status, 200);
  const child = (await r.json()).id;
  const sent = await next(chat, child);
  assert.deepEqual(thoughts(sent), []);
  assert.equal(invalidAt(sent), -1);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["fork", 1, "messages.1"]]);
  await next(chat, child);
  assert.deepEqual(rewrites(chat), []);
}));

test("a fold at the asking turn leaves the answer outside a fork of the question", () => wireChat({
  strict: true,
  answer: (body, n) => signed(body, n === 1 ? use("ask", "ask", { question: "Continue?" }) : text()),
}, async chat => {
  await chat.send("ask");
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: "Earlier work", kind: "manual", method: "fold", window: "harness" });
  const answered = await chat.send("answer only on this line", { sendAsIs: true });
  const at = answered.messages.findIndex(m => JSON.stringify(m).includes("answer only on this line"));
  assert.ok(at > 0);
  const child = await fork(chat, 1);
  assert.equal(chat.archive.lastPrompt(child, "harness").messages.length, at);
  const sent = await next(chat, child);
  assert.ok(!JSON.stringify(sent.messages).includes("answer only on this line"));
  assert.deepEqual(rewrites(chat), []);
  await next(chat, child);
  assert.deepEqual(rewrites(chat), []);
}));

for (const keep of [true, false]) test("a restart at a question keeps the asking round intact with keepInHistory " + keep, () => wireChat({
  strict: true,
  settings: { model: { thinking: { keepInHistory: keep } } },
  answer: (body, n) => signed(body, n === 1 ? use("first") : n === 2 ? use("ask", "ask", { question: "Continue?" }) : text()),
}, async chat => {
  const asking = await chat.send("check");
  assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, "ask");
  await chat.restart();
  const sent = await chat.send("yes");
  assert.deepEqual(sent.messages.slice(0, asking.messages.length).map(plain), asking.messages.map(plain));
  assert.deepEqual(thoughts(sent), [1, 3]);
  assert.deepEqual(rewrites(chat), []);
  const after = await chat.send("go on");
  assert.deepEqual(thoughts(after), keep ? [1, 3] : []);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed]), keep ? [] : [["thinking off", 2]]);
}));

for (const api of ["openai", "responses"])
test("a joined question has the right request positions after translation to " + api, () => wireChat({
  strict: true,
  configure(cfg) { Object.assign(cfg.upstreams[0], { type: "openai", wireApi: api === "responses" ? "responses" : "chat-completions" }); },
  translated(body, n) {
    if (n > 2) return;
    return callsOn(body, n === 1 ? [use("one"), use("two")] : [use("ask", "ask", { question: "Continue?" })]);
  },
}, async chat => {
  await chat.send("check");
  assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, "ask");
  const answered = await chat.send("yes");
  const sent = answered.input || answered.messages;
  const at = sent.findIndex(m => m.call_id === "ask" || m.tool_calls?.[0].id === "ask");
  assert.ok(at > 2);
  const child = await fork(chat, 1);
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(back.status, 200);
  await chat.restart();
  for (const [id, event] of [[child, "fork"], [chat.id, "rewind"]]) {
    const body = await next(chat, id);
    const entries = body.input || body.messages;
    assert.deepEqual(entries.slice(0, at), sent.slice(0, at));
    const address = (api === "responses" ? "input." : "messages.") + at;
    const check = ticks(chat).at(-1).promptChecks[0];
    const changed = [[event, address]];
    if (event === "rewind") changed.push([event, (api === "responses" ? "input." : "messages.") + (at + 1)]);
    assert.deepEqual(check.changes.map(c => [c.event, c.at]), changed);
    assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [[event, 0, address]]);
    await next(chat, id);
    assert.deepEqual(rewrites(chat), []);
  }
}));

test("a fork before the first request after a project move reports the move only once", () => wireChat({
  strict: true, answer: exchange,
}, async chat => {
  await chat.send("first");
  const folder = join(chat.root, "destination");
  mkdirSync(folder);
  writeFileSync(join(folder, "a.txt"), "alpha");
  chat.archive.moveChain(chat.id, chat.archive.ensureProject(folder).id);
  const child = await fork(chat, 1);
  await next(chat, child);
  const changes = () => ticks(chat).at(-2).promptChecks[0].changes;
  assert.ok(changes().some(c => c.event === "project move"));
  const grandchild = await fork(chat, 2, child);
  await next(chat, grandchild);
  assert.ok(!changes().some(c => c.event === "project move"));
}));

test("a reopened line reports only the reasoning beyond the inherited request", () => wireChat({
  strict: true, answer: exchange,
}, async chat => {
  for (const name of ["one", "two", "three"]) await chat.send(name);
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(back.status, 200);
  await chat.send("replacement");
  const line = chat.archive.getTurns(chat.id).find(t => t.meta?.rewound)?.meta.rewound.line;
  const r = await chat.app.api(chat.api + "/lines/" + encodeURIComponent(line) + "/fork", { method: "POST", body: {} });
  assert.equal(r.status, 200);
  const child = (await r.json()).id;
  const body = await next(chat, child);
  assert.deepEqual(thoughts(body), [1]);
  assert.equal(body.messages.length, 13);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["fork", 2, "messages.5"]]);
  assert.ok(body.messages[4].content.some(b => b.cache_control));
  assert.deepEqual(thoughts(await next(chat, child)), [1, 13]);
  assert.deepEqual(rewrites(chat), []);
}));

test("a reopened line explains signed work hidden during composition with thinking off", () => wireChat({
  strict: true, answer: exchange, settings: { model: { thinking: { keepInHistory: false } } },
}, async chat => {
  await chat.send("first");
  const old = await chat.send("on the old line");
  assert.deepEqual(thoughts(old), [5]);
  const res = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(res.status, 200);
  await chat.send("new line");
  const line = chat.archive.getTurns(chat.id).find(t => t.meta?.rewound)?.meta.rewound.line;
  const forked = await chat.app.api(chat.api + "/lines/" + encodeURIComponent(line) + "/fork", { method: "POST", body: {} });
  assert.equal(forked.status, 200);
  const child = (await forked.json()).id;
  const sent = await next(chat, child);
  assert.deepEqual(thoughts(sent), []);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.changed]), [["fork", "messages.5"]]);
  await next(chat, child);
  assert.ok(!rewrites(chat).some(r => r.event === "fork"));
}));

for (const earlier of [false, true]) test("forking before the latest summary explains the fork" + (earlier ? " with an earlier summary" : ""), () => wireChat({
  strict: true, answer: exchange,
}, async chat => {
  const { archive, id } = chat;
  const compact = toTurn => archive.addCompaction(id, { fromTurn: 1, toTurn, summaryText: "Summary through " + toTurn, kind: "autofit", method: "summary", window: "harness" });
  await chat.send("one");
  if (earlier) compact(1);
  await chat.send("two");
  await chat.send("three");
  compact(3);
  await chat.send("four");
  const child = await fork(chat, 2);
  const body = await next(chat, child);
  assert.deepEqual(thoughts(body), []);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed]), [["fork", earlier ? 1 : 2]]);
  const check = ticks(chat).at(-2).promptChecks[0];
  assert.equal(check.changes[0].event, "fork");
  assert.match(rewrites(chat)[0].changed, /^messages\.0/);
  await next(chat, child);
  assert.deepEqual(rewrites(chat), []);
}));

test("accepted omissions end at a fork cut and leave with compacted messages", () => wireChat({
  strict: true, answer: exchange,
}, async chat => {
  const { archive, id } = chat;
  const count = chain => archive.lastPrompt(chain, "harness").omitted?.length ?? 0;
  await chat.send("one");
  await chat.send("two");
  await chat.send("disable tool", { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true });
  assert.equal(count(id), 2);
  const child = await fork(chat, 1);
  assert.equal(count(child), 1);
  archive.addCompaction(id, { fromTurn: 1, toTurn: 3, summaryText: "Earlier work", kind: "autofit", method: "summary", window: "harness" });
  await chat.send("new work");
  assert.equal(count(id), 0);
  assert.equal(count(child), 1);
}));

for (const at of [2, 3]) test("a fork of an upgraded chat keeps valid signatures through turn " + at, () => wireChat({ answer: exchange }, async chat => {
  const { archive, id } = chat;
  await chat.send("first");
  archive.db.prepare("DELETE FROM last_prompts WHERE chain_id = ?").run(id);
  archive.mergeMeta(id, { loopPrefix: undefined, openingUpgrade: undefined });
  for (const t of archive.getTurns(id)) archive.mergeTurnMeta(t.id, { opening: undefined });
  await chat.send("after the update");
  const parent = await chat.send("a later turn");
  assert.deepEqual(thoughts(parent), [5, 9]);
  const child = await fork(chat, at);
  const inherited = archive.lastPrompt(child, "harness");
  const body = await next(chat, child);
  assert.deepEqual(thoughts(body), at === 2 ? [5] : [5, 9]);
  assert.deepEqual(body.messages.slice(0, Math.min(4 * at, parent.messages.length)).map(plain), parent.messages.slice(0, 4 * at).map(plain));
  assert.equal(invalidAt(body), -1);
  assert.deepEqual(rewrites(chat), []);
  assert.ok(inherited);
  assert.equal(inherited.messages.length, Math.min(4 * at, parent.messages.length));
  assert.equal(inherited.scope.turn, archive.getTurns(child)[at - 1].id);
  assert.equal(archive.lastPrompt(id, "harness").messages.length, parent.messages.length);
}));

test("a fork cannot resend a signature the provider rejected", () => wireChat({
  answer: (b, n) => {
    if (n === 1) return signed(b, use("first"));
    if (n === 3) return { status: 400, json: { type: "error", error: {
      type: "invalid_request_error", message: "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
    } } };
    return signed(b, text());
  },
}, async chat => {
  await chat.send("read");
  await chat.send("a retry");
  assert.deepEqual(thoughts(chat.rounds[2]), [1]);
  assert.deepEqual(thoughts(chat.rounds[3]), []);
  const id = await fork(chat, 2);
  await chat.restart();
  const body = await next(chat, id);
  assert.deepEqual(thoughts(body), []);
  assert.equal(invalidAt(body), -1);
  assert.ok(chat.archive.lastPrompt(id, "harness").omitted.length);
}));

for (const change of ["agent", "operator"]) test("rewinding the turn that carried an " + change + " change restores its notice once", () => wireChat({}, async chat => {
  await chat.send("first");
  if (change === "agent") {
    const r = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: "copy" } });
    assert.equal(r.status, 200);
  } else {
    const { config } = await (await chat.app.api("/api/state")).json();
    const r = await chat.app.api("/api/config", { method: "PUT", body: { ...config, agentLoop: { ...config.agentLoop, systemPrompt: "use shorter paragraphs" } } });
    assert.equal(r.status, 200);
  }
  const said = b => JSON.stringify(b.messages.at(-1)).includes(change === "agent" ? AGENT_CHANGE : "use shorter paragraphs");
  assert.equal(said(await chat.send("second")), true);
  assert.equal(said(await chat.send("already told")), false);
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(back.status, 200, await back.text());
  assert.equal(said(await chat.send("replacement")), true);
  assert.equal(said(await chat.send("third")), false);
}));

test("a fork after a summary owns its compaction and can fork again at an earlier effort", () => wireChat({
  answer: exchange, model: "claude-fable-5-2",
}, async chat => {
  const { archive, id } = chat;
  await chat.send("one");
  archive.addCompaction(id, { fromTurn: 1, toTurn: 1, summaryText: "old work", kind: "autofit", method: "summary", window: "harness" });
  for (const effort of ["low", "high", "medium"]) {
    await chat.send("continue", { settingsPatch: { model: { effort } }, sendAsIs: true });
  }
  const parent = archive.lastPrompt(id, "harness");
  const child = await fork(chat, 4);
  const copy = archive.lastPrompt(child, "harness");
  assert.notEqual(copy.head, parent.head);
  assert.equal(copy.scope.head, archive.newestCompactionId(child, "harness"));
  assert.equal(archive.getChain(child).meta.loopPrefix.head, copy.scope.head);
  assert.deepEqual(copy.effortAfter, parent.effortAfter);
  const grandchild = await fork(chat, 3, child);
  const cut = archive.lastPrompt(grandchild, "harness");
  assert.equal(cut.messages.length, parent.cuts.at(-1)[2]);
  assert.deepEqual(cut.effortAfter, parent.effortAfter.filter((at, i) => at + i + 1 < cut.messages.length));
  assert.equal(cut.scope.turn, archive.getTurns(grandchild)[2].id);
  await chat.restart();
  const b = await next(chat, grandchild);
  assert.equal(invalidAt(b), -1);
  assert.equal(thoughts(b).length, 2);
  assert.deepEqual(rewrites(chat), []);
}));

test("an explicit briefing choice before a fork applies on the first accepted request of each chat", async () => {
  let briefing = true;
  await wireChat({
    configure: cfg => { cfg.sessions = { ...cfg.sessions, defaults: { memory: { briefing } } }; },
    answer: exchange,
  }, async chat => {
    const before = await chat.send("one");
    briefing = false;
    await chat.restart();
    const held = await chat.send("two");
    assert.equal(JSON.stringify(held.system), JSON.stringify(before.system));
    const r = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch: { memory: { briefing: false } } } });
    assert.equal(r.status, 200);
    const child = await fork(chat, 2);
    for (const id of [child, chat.id]) {
      const body = await next(chat, id);
      assert.doesNotMatch(JSON.stringify(body.system), /filament-memory/);
      assert.equal(invalidAt(body), -1);
      assert.deepEqual(rewrites(chat).map(row => row.event), ["settings"]);
      await next(chat, id);
      assert.deepEqual(rewrites(chat), []);
    }
  });
});

test("forking before a tools notice restores it once, forking after keeps it in place", () => wireChat({}, async chat => {
  await chat.send("one");
  const r = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: "copy" } });
  assert.equal(r.status, 200);
  await chat.send("two");
  await chat.send("three");
  for (const at of [1, 2]) {
    const child = await fork(chat, at);
    const b = await next(chat, child);
    assert.equal(invalidAt(b), -1);
    assert.equal(JSON.stringify(b.messages.at(-1)).includes(AGENT_CHANGE), at === 1);
    assert.equal(JSON.stringify((await next(chat, child)).messages).split(AGENT_CHANGE).length, 2);
  }
}));

for (const broken of ["unreadable", "invalid"]) test("a fork recovers before its first request when the fingerprint is " + broken, () => wireChat({ answer: exchange }, async chat => {
  const { archive, id } = chat;
  await chat.send("first");
  await chat.send("second");
  if (broken === "unreadable")
    archive.db.prepare("UPDATE last_prompts SET fingerprint = ? WHERE chain_id = ?").run(Buffer.from("incomplete"), id);
  else archive.keepPrompt(id, "harness", { ...archive.lastPrompt(id, "harness"), cuts: [[1, -1, -1, 0]] });
  const child = await fork(chat, 1);
  assert.equal(archive.lastPrompt(child, "harness"), null);
  const b = await next(chat, child);
  assert.equal(invalidAt(b), -1);
  assert.deepEqual(thoughts(b), []);
  assert.ok(rewrites(chat).some(r => r.event === "history missing"));
}));

test("a fork keeps shared tools until the last chat releases them", () => wireChat({}, async chat => {
  const { archive, id } = chat;
  const hash = chatId => archive.getChain(chatId).meta.loopPrefix.hash;
  const hashes = () => archive.db.prepare("SELECT hash FROM loop_prefixes ORDER BY hash").all().map(r => r.hash);
  const first = await chat.send("one");
  const original = hash(id);
  const child = await fork(chat, 1);
  let last;
  for (const tool of ["bash", "write", "edit"]) {
    await chat.send("next", { settingsPatch: { loop: { tools: { [tool]: false } } }, sendAsIs: true });
    const current = hash(id);
    assert.notEqual(current, original);
    assert.notEqual(current, last);
    last = current;
    assert.equal(archive.getMessage(current), null);
    assert.deepEqual(hashes(), [original, current].sort());
  }
  const r = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: "copy" } });
  assert.equal(r.status, 200);
  const b = await next(chat, child);
  assert.deepEqual(b.tools, first.tools);
  assert.match(JSON.stringify(b.messages.at(-1)), new RegExp(AGENT_CHANGE));
  assert.equal(invalidAt(b), -1);
  archive.deleteChain(child);
  assert.deepEqual(hashes(), [last]);
  archive.deleteChain(id);
  assert.deepEqual(hashes(), []);
}));

test("saved tools are encrypted and bounded separately from shared messages", t => {
  const archive = new Archive({ file: ":memory:", key: randomBytes(32), caps: { messageBytes: 200 } });
  t.after(() => archive.close());
  const id = archive.chainForKey("test", { client: "harness" }).id;
  const legacy = { system: "old instructions" };
  const { hash } = archive.putMessage("system", legacy);
  assert.deepEqual(archive.readLoopPrefix(id, hash), legacy);
  const body = { system: "personal instructions" };
  archive.keepLoopPrefix(id, "first", body);
  const rows = () => archive.db.prepare("SELECT body FROM loop_prefixes").all();
  assert.equal(rows().length, 1);
  const blob = rows()[0].body;
  assert.ok(blob instanceof Uint8Array);
  assert.equal(Buffer.from(blob).includes(body.system), false);
  assert.deepEqual(archive.readLoopPrefix(id, "first"), body);
  assert.equal(archive.keepLoopPrefix(id, "large", { system: "x".repeat(400) }), false);
  assert.equal(rows().length, 0);
  assert.deepEqual(archive.getMessage(hash)?.message, legacy);
});

test("fork and rewind restore a changed file's notice only where the model has not seen it", () => wireChat({}, async chat => {
  const rules = join(chat.root, "AGENTS.md");
  const count = body => JSON.stringify(body.messages).split("new wording").length - 1;
  writeFileSync(rules, "old wording");
  const first = await chat.send("first");
  assert.match(JSON.stringify(first.system), /old wording/);
  writeFileSync(rules, "new wording");
  assert.equal(count(await chat.send("second")), 1);
  await chat.send("third");
  for (const at of [1, 2]) {
    const child = await fork(chat, at);
    const b = await next(chat, child);
    assert.deepEqual(b.system, first.system);
    assert.equal(count(b), 1);
    assert.equal(JSON.stringify(b.messages.at(-1)).includes("new wording"), at === 1);
    assert.equal(count(await next(chat, child)), 1);
  }
  const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
  assert.equal(back.status, 200, await back.text());
  await chat.restart();
  assert.equal(count(await chat.send("replacement")), 1);
  assert.equal(count(await chat.send("third")), 1);
}));
