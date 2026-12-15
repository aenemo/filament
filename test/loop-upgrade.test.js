// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { messageHash } from "../src/services/memory/brain.js";
import { LETTER_WAKE_LINE } from "../src/app/sessions/wake.js";
import { invalidAt, plain, signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";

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
  assert.deepEqual(rewrites(chat).map(r => r.event), ["update"]);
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
  answer: ({ messages }, n) => signed(messages, n === 1 ? use("check", "bash", { command: 'node -e "console.log(42)"' }) : text()),
}, async chat => {
  await chat.send("check");
  assert.equal(chat.archive.getChain(chat.id).meta.paused.kind, "permission");
  await chat.send("no");
  await chat.send("no");
  chat.archive.setBlock(chat.id, prefix("no"), "last answer only", 1, "turn");
  olderBuild(chat);
  const after = await chat.send("new build");
  const turns = chat.archive.getTurns(chat.id);
  assert.ok(!turns[1].meta.opening.memory);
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

test("the first send after upgrade drops old signatures before sending and keeps new ones after restart", () => wireChat({
  answer: ({ messages }, n) => signed(messages, n % 2 ? use("read" + n) : text()),
}, async chat => {
  await chat.send("read a file");
  const old = sources(chat);
  olderBuild(chat);
  await chat.restart();
  await chat.send("next");
  assert.equal(hasThinking(chat.rounds[2].messages), false);
  assert.equal(invalidAt(chat.rounds[3].messages), -1);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed]), [["update", 1]]);
  assert.deepEqual(sources(chat).slice(0, 1), old);
  assert.ok(chat.archive.getChain(chat.id).meta.loopPrefix.hash);
  assert.equal(chat.rounds.length, 4);
  await chat.restart();
  await chat.send("again");
  assert.equal(invalidAt(chat.rounds[4].messages), -1);
  assert.deepEqual(chat.rounds[4].messages.slice(0, chat.rounds[3].messages.length).map(plain), chat.rounds[3].messages.map(plain));
  assert.ok(hasThinking(chat.rounds[4].messages));
  assert.equal(ticks(chat)[0].promptChecks[0].changed, 0);
  assert.deepEqual(rewrites(chat), []);
}));

test("retry after an upgrade restores a paused opening before continuing its last work", () => wireChat({
  answer: ({ messages }, n) => n === 1 ? signed(messages, use("read1")) : n === 2
    ? { status: 429, json: { type: "error", error: { type: "rate_limit_error", message: "Usage limit reached" } } }
    : signed(messages, text()),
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
  answer: ({ messages }) => signed(messages, messages.length === 1 ? use("read1") : text()),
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
  assert.equal(invalidAt(messages), -1);
}));

test("a fork of a current chat with a joined permission answer needs no migration", () => wireChat({
  settings: { loop: { permissions: "edit" }, model: { thinking: { keepInHistory: true } } },
  answer: ({ messages }, n) => signed(messages, n === 1 ? use("check", "bash", { command: 'node -e "console.log(42)"' }) : text()),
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
  assert.equal(invalidAt(messages), -1);
}));

test("answering a permission after upgrade keeps the original turn and the pending call", () => wireChat({
  settings: { loop: { permissions: "edit" }, model: { thinking: { keepInHistory: true } } },
  answer: ({ messages }, n) => signed(messages, n === 1 ? use("check", "bash", { command: 'node -e "console.log(42)"' }) : text()),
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
  assert.deepEqual(rewrites(chat).map(r => r.event), ["update"]);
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
  answer: ({ messages }, n) => {
    const out = signed(messages, text());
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

test("an upgrade persists ownership before a request fails and retries the update until acceptance", () => wireChat({
  answer: ({ messages }, n) => n === 2
    ? { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "test interruption" } } }
    : signed(messages, text()),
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
  assert.deepEqual(rewrites(chat).map(r => r.event), ["update"]);
  await chat.send("after");
  assert.deepEqual(rewrites(chat), []);
}));
