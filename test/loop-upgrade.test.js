// @ts-check
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Archive } from "../src/services/memory/archive.js";
import { adoptOpenings, openingsOf } from "../src/app/agent/openings.js";
import { messageHash } from "../src/services/memory/brain.js";
import { LETTER_WAKE_LINE } from "../src/app/sessions/wake.js";
import { REWRITE_EVENTS } from "../src/app/agent/request-history.js";
import { cacheReasons, cacheLine, savedCache } from "../src/cli/chat-cache.js";
import { rewriteWords, rewriteReasons } from "../src/ui/harness/lib/labels.js";
import { invalidAt, plain, signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";

test("each turn explains the standing choice to leave out earlier reasoning", () => wireChat({
  strict: true, settings: { model: { thinking: { keepInHistory: false } } },
  answer: (b, n) => signed(b, n % 2 ? use("step" + n) : text()),
}, async chat => {
  for (const prompt of ["first", "second", "third"]) await chat.send(prompt);
  const rows = chat.app.app.usage.records.flatMap(r => r.promptRewrites || []);
  assert.deepEqual(rows.map(r => [r.event, r.removed]), [["thinking off", 1], ["thinking off", 1]]);
  for (const row of rows) {
    const event = { ...row, type: "prompt-rewrite" };
    for (const line of [rewriteWords(event), cacheLine(event)]) {
      assert.match(line, /setting.*earlier reasoning/i);
      assert.doesNotMatch(line, /no longer|history changed/i);
      assert.match(line, /1 reasoning block/);
    }
  }
}));

test("the CLI and the chat explain every rewrite and call out unexplained changes", async () => {
  const reasons = [...REWRITE_EVENTS].sort();
  assert.ok(reasons.includes("remote access"));
  assert.deepEqual(Object.keys(rewriteReasons()).sort(), reasons);
  assert.deepEqual([...cacheReasons].sort(), reasons);
  const records = reasons.map(event => ({ type: "prompt-rewrite", event, changed: "messages.4.content.1" }));
  const { events } = await savedCache({ get: async path => path.includes("/runs/") ? { events: records } : { turns: [{ requestIds: ["one"] }] } }, "chat");
  assert.deepEqual(events.map(row => row.event), reasons);
  for (const row of events) {
    assert.doesNotMatch(rewriteWords(row), /^The request changed\./, row.event);
    for (const words of [rewriteWords(row), cacheLine(row)]) {
      if (row.event === "remote access") assert.match(words, /Full control/);
      if (row.event === "unexplained") {
        assert.match(words, /report/i);
        assert.match(words, /message 5|messages\.4\.content\.1/);
      } else assert.doesNotMatch(words, /report/i);
    }
  }
});

// Leave the same transcript, start lines and legacy block table that predate the first recorded request.
function olderBuild({ archive, id }) {
  archive.db.prepare("DELETE FROM last_prompts WHERE chain_id = ?").run(id);
  archive.mergeMeta(id, { loopPrefix: undefined });
  for (const turn of archive.getTurns(id)) archive.mergeTurnMeta(turn.id, { opening: undefined });
}

const prefix = words => messageHash({ role: "user", content: [text(words)] });
const sources = ({ archive, id }) => archive.getTurns(id).map(({ user_hash, work, final_hash, meta }) => [user_hash, work, final_hash, meta?.said]);
const rewrites = chat => chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites || [];
const hasThinking = messages => messages.some(m => m.content?.some?.(b => b.type === "thinking" || b.type === "redacted_thinking"));

test("a view change indexes the folded turns once even for a long request", () => {
  let visits = 0;
  const turns = Array.from({ length: 2000 }, (_, i) => ({ get n() { visits++; return i + 1; }, shape: i % 2 ? "fold" : "raw" }));
  const turnsAt = openingsOf(null, {}, /** @type {any} */ ({ openings: [], report: { turns }, places: turns.map((_, i) => i + 1) }));
  assert.equal(visits, 0);
  for (let i = 0; i < turns.length; i++) assert.equal(turnsAt.folded(i), !!(i % 2));
  assert.ok(visits <= turns.length, "visited " + visits + " turns");
});

test("an upgrade batches user messages and writes only changed openings across 2,000 turns", t => {
  let clock = 100;
  const a = new Archive({ file: ":memory:", index: false, key: randomBytes(32), now: () => clock++, blockKeyOf: messageHash });
  t.after(() => a.close());
  const { id } = a.chainForKey("example", { client: "harness", model: "agent/model" });
  a.transaction(() => {
    for (let n = 1; n <= 2000; n++) {
      const userMessage = { role: "user", content: [text(n % 4 === 0 ? "continue" : "note " + n + " " + "a".repeat(512))] };
      const { turnId } = a.beginTurn(id, { window: "harness", client: "harness", userMessage, engine: { kind: "loop" } });
      if (n % 20 === 0) a.setBlock(id, messageHash(userMessage) + "#turn" + n / 4, "marker " + n, n / 4, "turn");
      if (n % 20 === 1) a.setBlock(id, messageHash(userMessage), "marker " + n, 1, "turn");
      a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [text("done")] } });
    }
  });
  const turns = a.turnBodies(id);
  const counts = (/** @type {const} */ (["getMessage", "messageTexts", "mergeTurnMeta"])).map(name => t.mock.method(a, name).mock);
  adoptOpenings(a, a.getChain(id), turns);
  assert.deepEqual(counts.map(m => m.callCount()), [0, 1, 200]);
  const held = a.turnBodies(id).filter(turn => turn.meta.opening);
  assert.equal(held.length, 200);
  for (const turn of held) {
    assert.ok(turn.n % 20 === 0 || turn.n % 20 === 1);
    assert.deepEqual(a.getMessage(turn.meta.opening.memory)?.message.content, [{ text: "marker " + turn.n, kind: "turn" }]);
  }
});

test("a clock correction cannot detach a note from a later occurrence", t => {
  const a = new Archive({ file: ":memory:", index: false });
  t.after(() => a.close());
  const { id } = a.chainForKey("example", { client: "harness", model: "agent/model" });
  const userMessage = { role: "user", content: [text("continue")] };
  for (const startedAt of [1000, 3000, 2000]) {
    const { turnId } = a.beginTurn(id, { window: "harness", client: "harness", startedAt, userMessage, engine: { kind: "loop" } });
    a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [text("done")] } });
  }
  a.setBlock(id, messageHash(userMessage) + "#turn3", "last", 3, "turn");
  a.db.prepare("UPDATE blocks SET created_at = 2500 WHERE chain_id = ?").run(id);
  const turns = a.turnBodies(id);
  adoptOpenings(a, a.getChain(id), turns);
  assert.deepEqual(turns.map(t => !!t.meta.opening), [false, false, true]);
});

for (const resumed of [true, false, null]) test("the first loop request after coding-agent work preserves the history with agentSession=" + resumed, () => wireChat({}, async chat => {
  const { id, archive } = chat;
  const { turnId } = archive.beginTurn(id, {
    model: "claude-code/test", upstream: "claude-code", client: "harness", window: "harness", format: "anthropic",
    userMessage: { role: "user", content: [text("earlier")] },
  });
  archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: [text("earlier answer")] } });
  if (resumed === null) archive.mergeMeta(id, { importedThrough: 1 });
  else archive.mergeTurnMeta(turnId, { facts: { upstream: "claude-code", agentSession: resumed } });
  const body = await chat.send("switch", { sendAsIs: true, modeSwitch: true });
  assert.match(JSON.stringify(body.messages), /earlier answer/);
  assert.deepEqual(rewrites(chat), []);
  assert.ok(archive.getChain(id).meta.loopPrefix);
}));

test("a move keeps a goal after a gap in the old message's placements on upgrade", () => wireChat({}, async chat => {
  const { id, archive } = chat;
  await chat.send("work");
  olderBuild(chat);
  const slot = prefix("work") + "#standing";
  archive.setBlock(id, slot, "private to the first project", 1, "briefing");
  archive.setBlock(id, slot + ".2", "keep this goal", 1, "goal");
  const dest = join(chat.root, "other");
  mkdirSync(dest);
  const target = archive.ensureProject(dest).id;
  assert.equal(archive.moveChain(id, target).to, target);
  assert.equal(archive.blocksFor(id)[slot], undefined);
  const after = await chat.send("next", { sendAsIs: true });
  assert.match(JSON.stringify(after.messages[0]), /keep this goal/);
  assert.doesNotMatch(JSON.stringify(after.messages), /private to the first project/);
  await chat.restart();
  const again = await chat.send("later");
  assert.deepEqual(plain(again.messages[0]), plain(after.messages[0]));
}));

test("a plain model fallback keeps the turn's opening without starting a loop", () => wireChat({
  configure: cfg => {
    cfg.rules.resilience.failover = true;
    cfg.upstreams.push({ ...cfg.upstreams[0], id: "off", enabled: false });
    cfg.routes.unshift({ match: "brain-away", upstream: "off", upstreamModel: "brain-model",
      fallbacks: [{ upstream: "m", upstreamModel: "brain-model" }], enabled: true });
  },
}, async chat => {
  const { archive, id } = chat;
  await chat.send("work");
  olderBuild(chat);
  archive.setBlock(id, prefix("work"), "earlier note", 1, "turn");
  assert.ok(chat.app.app.memory.brain);
  chat.app.app.memory.brain.buildTurnBlock = async () => ({ text: "note during failover", count: 0, ids: [], tokens: 3 });
  const during = await chat.send("tell me about branch history", { settingsPatch: { model: { name: "brain-away" } }, sendAsIs: true });
  assert.match(JSON.stringify(during.messages.at(-1)), /note during failover/);
  const meta = archive.getTurns(id).at(-1).meta;
  assert.equal(meta.engine?.kind, undefined);
  assert.match(JSON.stringify(during.messages[0]), /earlier note/);
  assert.ok(!during.tools.some(t => t.name === "read"), "the fallback remains a plain model");
  assert.ok(meta.opening?.memory);
  assert.equal(Object.keys(archive.blocksFor(id)).length, 1);
  const after = await chat.send("next", { settingsPatch: { model: { name: "brain-model" } }, sendAsIs: true });
  assert.match(JSON.stringify(after.messages[0]), /earlier note/);
  assert.deepEqual(plain(after.messages[2]), plain(during.messages.at(-1)));
  const fork = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 2 } });
  assert.equal(fork.status, 200);
  const child = (await fork.json()).chainId;
  const r = await chat.app.api("/api/sessions/" + child + "/turns", { method: "POST", body: {
    stream: false, content: "again", settingsPatch: { model: { name: "brain-model" } }, sendAsIs: true,
  } });
  assert.equal(r.status, 200);
  assert.deepEqual(plain(chat.rounds.at(-1).messages[2]), plain(during.messages.at(-1)));
}));

for (const { missing, n } of [{ missing: false, n: 2 }, { missing: true, n: 1 }, { missing: true, n: 2 }]) {
  test("legacy notes keep occurrence " + n + " across " + (missing ? "a missing start" : "a clock correction"), () => wireChat({}, async chat => {
    const { id, archive } = chat;
    for (let i = 0; i < 3; i++) await chat.send("again");
    const h = prefix("again");
    archive.setBlock(id, n === 1 ? h : h + "#turn2", "unique note", n, "turn");
    olderBuild(chat);
    const start = archive.db.prepare("UPDATE turns SET started_at = ? WHERE chain_id = ? AND n = ?");
    const times = missing ? [1000, null, 3000] : [1000, 3000, 2000];
    times.forEach((at, i) => start.run(at, id, i + 1));
    archive.db.prepare("UPDATE blocks SET created_at = ? WHERE chain_id = ?").run(missing ? 1100 : 3100, id);
    const next = await chat.send("next");
    const users = next.messages.filter(m => m.role === "user");
    assert.deepEqual(users.flatMap((m, i) => JSON.stringify(m).includes("unique note") ? [i + 1] : []), [n]);
  }));
}

for (const same of [true, false]) test("repeated messages match their own notes with " + (same ? "tied" : "missing") + " write times", () => wireChat({}, async chat => {
  const { id, archive } = chat;
  const h = prefix("continue");
  await chat.send("continue");
  archive.setBlock(id, h, "saved first", 1, "turn");
  await chat.send("continue");
  archive.setBlock(id, h + "#turn2", "saved second", 2, "turn");
  olderBuild(chat);
  archive.db.prepare("UPDATE turns SET started_at = 10000 WHERE chain_id = ?").run(id);
  archive.db.prepare("UPDATE blocks SET created_at = ? WHERE chain_id = ?").run(same ? 10000 : null, id);
  const next = await chat.send("next");
  const matches = next.messages.filter(m => m.role === "user").map(m => JSON.stringify(m).match(/saved (first|second)/g));
  assert.deepEqual(matches, [["saved first"], ["saved second"], null]);
}));

test("a legacy note saved before its occurrence existed cannot attach to an earlier copy", () => wireChat({}, async chat => {
  const { id, archive } = chat;
  await chat.send("continue");
  archive.setBlock(id, prefix("continue") + "#turn2", "never sent again", 2, "turn");
  await chat.send("continue");
  olderBuild(chat);
  archive.db.prepare("UPDATE turns SET started_at = n * 1000 WHERE chain_id = ?").run(id);
  archive.db.prepare("UPDATE blocks SET created_at = 1500 WHERE chain_id = ?").run(id);
  const next = await chat.send("next");
  assert.doesNotMatch(JSON.stringify(next.messages), /never sent again/);
}));

test("an upgrade places the eighth wake's notes once across a summary and never reads the old table again", () => wireChat({}, async chat => {
  const { id, archive, send } = chat;
  const key = prefix(LETTER_WAKE_LINE);
  for (let i = 1; i <= 8; i++) {
    await send(LETTER_WAKE_LINE);
    if (i === 3) archive.setBlock(id, key + "#turn3", "note three", 3, "turn");
  }
  olderBuild(chat);
  archive.setBlock(id, key, "note eight", 8, "turn");
  archive.setBlock(id, key + "#standing8", "standing eight", 8, "goal");
  archive.setBlock(id, key + "#tool8", "lookup eight", 8, "tool");
  archive.setBlock(id, key + "#load8", "load eight", 8, "load");
  archive.setBlock(id, key + "#load8.2", "more eight", 8, "load");
  archive.setBlock(id, key + "#turn9", "no such turn yet", 9, "turn");
  const summary = archive.addCompaction(id, { fromTurn: 1, toTurn: 7, summaryText: "the first seven", kind: "autofit", method: "summary", window: "harness" });
  const before = sources(chat);
  await chat.restart();
  const first = await send(LETTER_WAKE_LINE);
  const found = first.messages.filter(m => JSON.stringify(m).includes("note eight"));
  assert.equal(found.length, 1);
  assert.match(JSON.stringify(found[0]), /note eight.*standing eight.*lookup eight.*load eight.*more eight/);
  assert.doesNotMatch(JSON.stringify(first.messages.at(-1)), /eight|no such turn yet/);
  assert.deepEqual(sources(chat).slice(0, 8), before);
  assert.deepEqual(rewrites(chat).map(r => r.event), ["upgrade"]);
  const owner = chat.archive.getTurns(id)[7].meta.opening;
  assert.ok(owner.memory);
  await chat.restart();
  const prior = chat.archive.blocksFor.bind(chat.archive);
  let reads = 0;
  chat.archive.blocksFor = chain => {
    if (chain === id) reads++;
    return prior(chain);
  };
  chat.archive.setBlock(id, key, "different note", 8, "turn");
  const second = await send("one more");
  assert.equal(reads, 0);
  assert.deepEqual(second.messages.slice(0, first.messages.length).map(plain), first.messages.map(plain));
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
  assert.deepEqual(rewrites(chat), []);
  assert.doesNotMatch(JSON.stringify(second.messages), /note three/);
  assert.ok(chat.archive.undoCompaction(id, summary.id));
  const whole = await send("show earlier turns");
  const held = whole.messages.filter(m => m.role === "user");
  assert.match(JSON.stringify(held[2]), /note three/);
  assert.match(JSON.stringify(held[7]), /note eight/);
  assert.equal(held.filter(m => JSON.stringify(m).includes("note eight")).length, 1);
  assert.doesNotMatch(JSON.stringify(held), /different note|no such turn yet/);
  assert.equal(reads, 0);
}));

test("the first copy after a summary keeps its own slots when the first copy before it returns", () => wireChat({}, async chat => {
  const { id, archive, send } = chat;
  const key = prefix("go on");
  await send("go on");
  archive.setBlock(id, key, "before only", 1, "turn");
  archive.setBlock(id, key + "#tool", "lookup before", 1, "tool");
  const summary = archive.addCompaction(id, { fromTurn: 1, toTurn: 1, summaryText: "first done", kind: "autofit", method: "summary", window: "harness" });
  await send("go on");
  archive.setBlock(id, key + "#turn1", "after only", 1, "turn");
  archive.setBlock(id, key + "#tool.2", "lookup after", 1, "tool");
  olderBuild(chat);
  await chat.restart();
  const first = await send("start");
  assert.match(JSON.stringify(first.messages), /after only.*lookup after/);
  assert.doesNotMatch(JSON.stringify(first.messages), /before only|lookup before/);
  assert.ok(chat.archive.undoCompaction(id, summary.id));
  const next = await send("check both");
  const [before, after] = next.messages.filter(m => m.role === "user");
  assert.match(JSON.stringify(before), /before only.*lookup before/);
  assert.doesNotMatch(JSON.stringify(before), /after only|lookup after/);
  assert.match(JSON.stringify(after), /after only.*lookup after/);
  assert.doesNotMatch(JSON.stringify(after), /before only|lookup before/);
}));

test("a pause answer hidden in the joined turn cannot take a later message's note on upgrade", () => wireChat({
  settings: { loop: { permissions: "edit" } },
  answer: (body, n) => signed(body, n === 1 ? use("check", "bash", { command: 'node -e "console.log(42)"' }) : text()),
}, async chat => {
  await chat.send("check");
  assert.equal(chat.archive.getChain(chat.id).meta.paused.kind, "permission");
  await chat.send("no");
  await chat.send("no");
  chat.archive.setBlock(chat.id, prefix("no"), "last answer only", 1, "turn");
  olderBuild(chat);
  const after = await chat.send("new build");
  const turns = chat.archive.getTurns(chat.id);
  assert.equal(turns[1].meta.opening?.memory, undefined);
  assert.ok(turns[2].meta.opening.memory);
  assert.match(JSON.stringify(after.messages.at(-3)), /last answer only/);
}));

test("Undo can recover an opening hidden by a rewind during upgrade", () => wireChat({}, async chat => {
  await chat.send("first");
  await chat.send("second");
  chat.archive.setBlock(chat.id, prefix("second"), "second only", 1, "turn");
  olderBuild(chat);
  const post = (path, body) => chat.app.api(chat.api + path, { method: "POST", body });
  const back = await post("/rewind", { turn: 2, what: "conversation" });
  assert.equal(back.status, 200, await back.text());
  const status = await post("/turns", { content: "/status", stream: false });
  assert.equal(status.status, 200, await status.text());
  assert.equal(chat.archive.getChain(chat.id).meta.openingUpgrade, true);
  const undo = await post("/rewind/undo", {});
  assert.equal(undo.status, 200, await undo.text());
  const after = await chat.send("new build");
  assert.match(JSON.stringify(after.messages[2]), /second only/);
}));

test("the first request after upgrade counts archived tool reasoning hidden by the setting once", () => wireChat({
  strict: true,
  settings: { model: { thinking: { keepInHistory: false } } },
  answer: (body, n) => signed(body, n < 3 ? use("read" + n) : text()),
}, async chat => {
  await chat.send("read twice");
  const before = sources(chat);
  olderBuild(chat);
  await chat.restart();
  const first = await chat.send("continue");
  assert.equal(hasThinking(first.messages), false);
  assert.equal(first.messages.flatMap(m => m.content).filter(b => b.type === "tool_use").length, 2);
  const request = ticks(chat)[0].id;
  const rows = rewrites(chat);
  assert.deepEqual(rows.map(r => [r.event, r.removed, r.request]), [["upgrade", 0, request], ["thinking off", 2, request]]);
  assert.equal(rows[1].changed, "messages.1.content.0");
  assert.deepEqual(sources(chat).slice(0, 1), before);
  await chat.restart();
  await chat.send("one more");
  assert.deepEqual(rewrites(chat), []);
}));

test("the first send after upgrade drops old signatures before sending and keeps new ones after restart", () => wireChat({
  answer: (body, n) => signed(body, n % 2 ? use("read" + n) : text()),
}, async chat => {
  await chat.send("read a file");
  const old = sources(chat);
  olderBuild(chat);
  await chat.restart();
  await chat.send("next");
  assert.equal(hasThinking(chat.rounds[2].messages), false);
  assert.equal(invalidAt(chat.rounds[3]), -1);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed]), [["upgrade", 1]]);
  const { events } = await savedCache({ get: async path => (await chat.app.api("/api" + path)).json() }, chat.id);
  const row = events.find(r => r.type === "prompt-rewrite");
  assert.equal(row?.event, "upgrade");
  for (const line of [cacheLine(row), rewriteWords(row)]) {
    assert.match(line, /earlier version kept no record.*tools and instructions.*once/i);
    assert.doesNotMatch(line, /missing|restore/i);
  }
  assert.deepEqual(sources(chat).slice(0, 1), old);
  assert.ok(chat.archive.getChain(chat.id).meta.loopPrefix.hash);
  assert.equal(chat.rounds.length, 4);
  await chat.restart();
  await chat.send("again");
  assert.equal(invalidAt(chat.rounds[4]), -1);
  assert.deepEqual(chat.rounds[4].messages.slice(0, chat.rounds[3].messages.length).map(plain), chat.rounds[3].messages.map(plain));
  assert.ok(hasThinking(chat.rounds[4].messages));
  assert.equal(ticks(chat)[0].promptChecks[0].changed, 0);
  assert.deepEqual(rewrites(chat), []);
}));

test("retry after an upgrade restores a paused opening before continuing its last work", () => wireChat({
  answer: (body, n) => n === 1 ? signed(body, use("read1")) : n === 2
    ? { status: 429, json: { type: "error", error: { type: "rate_limit_error", message: "Usage limit reached" } } }
    : signed(body, text()),
}, async chat => {
  const words = "read the file";
  const failed = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: words } });
  assert.equal(failed.status, 502, await failed.text());
  assert.equal(chat.rounds.length, 2);
  olderBuild(chat);
  chat.archive.setBlock(chat.id, prefix(words), "first read only", 1, "turn");
  const before = sources(chat)[0];
  await chat.restart();
  const sent = await chat.send(words, { continues: 1 });
  assert.equal(chat.rounds.length, 3);
  assert.match(JSON.stringify(sent.messages[0]), /first read only/);
  assert.equal(sent.messages.at(-1).content[0].tool_use_id, "read1");
  assert.equal(hasThinking(sent.messages), false);
  assert.deepEqual(sources(chat)[0].slice(0, 2), before.slice(0, 2));
  assert.equal(sources(chat).length, 1);
  const next = await chat.send("next");
  assert.deepEqual(next.messages.slice(0, sent.messages.length).map(plain), sent.messages.map(plain));
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

test("a fork from an upgraded chat cannot bring back signatures bound to pre-update bytes", () => wireChat({
  answer: (body) => signed(body, body.messages.length === 1 ? use("read1") : text()),
}, async chat => {
  await chat.send("read once");
  olderBuild(chat);
  chat.archive.setBlock(chat.id, prefix("read once"), "old note", 1, "turn");
  await chat.send("new build");
  const fork = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 1 } });
  assert.equal(fork.status, 200);
  const id = (await fork.json()).chainId;
  const next = await chat.app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: false, content: "continue" } });
  assert.equal(next.status, 200, await next.text());
  const messages = chat.rounds.at(-1).messages;
  assert.match(JSON.stringify(messages[0]), /old note/);
  assert.equal(invalidAt(chat.rounds.at(-1)), -1);
}));

test("a fork of a current chat with a joined permission answer needs no migration", () => wireChat({
  settings: { loop: { permissions: "edit" }, model: { thinking: { keepInHistory: true } } },
  answer: (body, n) => signed(body, n === 1 ? use("check", "bash", { command: 'node -e "console.log(42)"' }) : text()),
}, async chat => {
  await chat.send("check once");
  await chat.send("no");
  const fork = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 2 } });
  assert.equal(fork.status, 200, await fork.clone().text());
  const id = (await fork.json()).chainId;
  const start = chat.rounds.length;
  const sent = await chat.app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: false, content: "continue" } });
  assert.equal(sent.status, 200, await sent.text());
  const messages = chat.rounds[start].messages;
  assert.deepEqual(rewrites(chat), []);
  assert.equal(hasThinking(messages), true);
  assert.equal(invalidAt(chat.rounds[start]), -1);
}));

test("answering a permission after upgrade keeps the original turn and the pending call", () => wireChat({
  settings: { loop: { permissions: "edit" }, model: { thinking: { keepInHistory: true } } },
  answer: (body, n) => signed(body, n === 1 ? use("check", "bash", { command: 'node -e "console.log(42)"' }) : text()),
}, async chat => {
  await chat.send("run a check");
  assert.equal(chat.archive.getChain(chat.id).meta.paused.kind, "permission");
  olderBuild(chat);
  chat.archive.setBlock(chat.id, prefix("run a check"), "check once", 1, "turn");
  await chat.restart();
  const after = await chat.send("no");
  assert.equal(chat.rounds.length, 2);
  assert.match(JSON.stringify(after.messages[0]), /check once/);
  assert.equal(after.messages.at(-1).content[0].tool_use_id, "check");
  assert.equal(hasThinking(after.messages), false);
  assert.deepEqual(rewrites(chat).map(r => r.event), ["upgrade"]);
  await chat.restart();
  const next = await chat.send("another request");
  assert.deepEqual(next.messages.slice(0, after.messages.length).map(plain), after.messages.map(plain));
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

test("a note from a removed turn cannot move to a later copy on upgrade", () => wireChat({}, async chat => {
  await chat.send("go on");
  const { id, archive } = chat;
  const first = archive.getTurns(id)[0];
  archive.setBlock(id, prefix("go on"), "for the skipped turn", 1, "turn");
  archive.mergeTurnMeta(first.id, { rewound: { line: "earlier", at: Date.now() } });
  await chat.send("go on");
  olderBuild(chat);
  await chat.restart();
  const after = await chat.send("next");
  assert.doesNotMatch(JSON.stringify(after.messages), /for the skipped turn/);
  const fork = chat.archive.forkLine(id, "earlier");
  assert.ok(!fork.error, fork.error);
  const [old] = chat.archive.getTurns(fork.id);
  assert.ok(old.meta.opening.memory);
  assert.match(JSON.stringify(chat.archive.getMessage(old.meta.opening.memory).message), /for the skipped turn/);
  assert.deepEqual(chat.archive.blocksFor(fork.id), {});
}));

for (const retry of [false, true]) test(retry ? "a successful retry still owns the original opening" :
  "a declined turn's note cannot move to a later message", () => wireChat({
  answer: (body, n) => {
    const out = signed(body, text());
    if (n === 2) out.json.stop_reason = "refusal";
    return out;
  },
}, async chat => {
  await chat.send("again");
  const declined = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "again" } });
  assert.equal(declined.status, 502, await declined.text());
  assert.equal(chat.archive.getTurns(chat.id)[1].meta.facts.stopReason, "refusal");
  chat.archive.setBlock(chat.id, prefix("again"), "on the refusal", 2, "turn");
  if (!retry) await chat.send("a different request");
  await chat.send("again");
  const turns = chat.archive.getTurns(chat.id);
  assert.equal(turns.length, retry ? 2 : 4);
  assert.equal(turns[1].meta.facts.stopReason === "refusal", !retry);
  olderBuild(chat);
  const after = await chat.send("new build");
  assert.deepEqual(after.messages.flatMap((m, i) => JSON.stringify(m).includes("on the refusal") ? [i] : []), retry ? [2] : []);
  assert.deepEqual(chat.archive.getTurns(chat.id).filter(t => t.meta.opening?.memory).map(t => t.n), retry ? [2] : []);
}));

test("an upgrade persists ownership before a request fails and reports the missing prefix until acceptance", () => wireChat({
  answer: (body, n) => n === 2
    ? { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "test interruption" } } }
    : signed(body, text()),
}, async chat => {
  await chat.send("start");
  olderBuild(chat);
  chat.archive.setBlock(chat.id, prefix("start"), "first note", 1, "turn");
  const failed = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "again" } });
  assert.ok(!failed.ok);
  assert.match(JSON.stringify(chat.rounds.at(-1).messages[0]), /first note/);
  chat.archive.setBlock(chat.id, prefix("start"), "wrong note", 1, "turn");
  await chat.restart();
  const accepted = await chat.send("again");
  assert.match(JSON.stringify(accepted.messages[0]), /first note/);
  assert.doesNotMatch(JSON.stringify(accepted.messages[0]), /wrong note/);
  assert.deepEqual(rewrites(chat).map(r => r.event), ["upgrade"]);
  await chat.send("after");
  assert.deepEqual(rewrites(chat), []);
}));
