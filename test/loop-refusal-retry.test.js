// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import * as labels from "../src/ui/harness/lib/labels.js";
import { bindingRefusal } from "../src/app/agent/bindings.js";
import { requestHistory } from "../src/app/agent/request-history.js";
import { callsOn, invalidAt, plain, signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";

const refusal = (at, why = "") => ({ status: 400, json: { type: "error", error: { type: "invalid_request_error",
  message: `messages.${at}.content.0: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation. ${why}` } } });
const thinkingAt = messages => messages.flatMap((m, i) => m.content?.some?.(b => b.type === "thinking" || b.type === "redacted_thinking") ? [i] : []);
const parent = chat => chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf);
async function notices(chat, id, round = 1) {
  const r = await chat.app.api("/api/runs/" + id + "/events?limit=500");
  assert.equal(r.status, 200);
  return labels.alignEvents((await r.json()).events).byRound.get(round)?.rewrites || [];
}
const step = body => signed(body, body.messages.length % 4 === 1 ? use("read" + body.messages.length) : text());

test("only verified addresses and known provider diagnostics survive a refusal", () => {
  const messages = [{}, { role: "assistant", content: [{ type: "redacted_thinking" }] }, {},
    { role: "assistant", content: [{ type: "thinking" }] }];
  const parse = (message, changes = /** @type {any[]} */ ([])) => bindingRefusal(message + " SENTINEL", messages, changes);
  const why = "messages.3.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. ";
  const issue = parse(why + "The tools list and the earlier messages both differ.");
  assert.equal(issue?.from, 0);
  assert.equal(issue?.changed, "tools");
  assert.match(issue?.reason || "", /tools list and the earlier messages both differ/);
  assert.doesNotMatch(JSON.stringify(issue), /SENTINEL/);
  assert.equal(parse(why + "Missing earlier content, starting at messages.2.content.0.")?.from, 2);
  assert.equal(parse(why + "The system prompt differs.")?.changed, "system");
  assert.equal(parse(why, [{ at: "messages.1.content.0" }])?.from, 1);
  assert.equal(parse(why.replace("messages.3", "messages.2"))?.from, 0);
  assert.equal(parse(why.replace("messages.3", "messages.1"))?.verified, true);
  assert.equal(parse("an unrelated failure"), null);
});

test("reversing a rewind or compaction has its own cause", () => {
  let saved;
  const archive = { lastPrompt: () => saved, keepPrompt: (_c, _w, data) => { saved = data; } };
  function check(id, head, rewound) {
    const watch = requestHistory({ archive, parent: {}, chain: "chat", scope: { head, rewound } });
    const row = /** @type {any} */ ({ id, upstream: "m", upstreamModel: "test" });
    const body = { messages: [{ role: "user", content: id }] };
    watch.sending(body, 0)(row, body, "anthropic", JSON.stringify(body));
    watch.accepted(id);
    return row.promptChecks.at(-1).changes[0]?.event;
  }
  check("old", 0, 1);
  assert.equal(check("restored", 0, 0), "undo rewind");
  assert.equal(check("summary", 2, 0), "compaction");
  assert.equal(check("whole", 0, 0), "undo compaction");
});

test("an update with unchanged instructions and tools leaves valid thinking in place", () => wireChat({
  answer: step,
}, async chat => {
  await chat.send("one");
  const pin = chat.archive.getChain(chat.id).meta.loopPrefix;
  chat.archive.mergeMeta(chat.id, { loopPrefix: { ...pin, build: "earlier build" } });
  await chat.send("two");
  assert.deepEqual(thinkingAt(chat.rounds[2].messages), [1]);
  assert.equal(ticks(chat).at(-2).promptChecks.at(-1).changed, 0);
  assert.equal((await notices(chat, parent(chat).id)).length, 0);
  assert.equal(chat.archive.getChain(chat.id).meta.loopPrefix.build, pin.build);
}));

test("a provider decline on HTTP success cannot replace the accepted request", () => wireChat({
  answer: (body, n) => {
    const r = step(body);
    if (n === 3) Object.assign(r.json, { stop_reason: "refusal", content: [text("declined")] });
    return r;
  },
}, async chat => {
  await chat.send("one");
  const before = chat.archive.lastPrompt(chat.id, "harness");
  const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "decline this" } });
  assert.equal(r.ok, false, await r.text());
  assert.deepEqual(chat.archive.lastPrompt(chat.id, "harness"), before);
  await chat.send("next");
  const check = ticks(chat)[3].promptChecks[0];
  assert.equal(check.previous, before.id);
  assert.equal(check.unexplained, 0);
}));

test("a refusal after tool work explains replacement of that turn on restart", () => wireChat({
  answer: (body, n) => {
    const r = step(body);
    if (n === 4) Object.assign(r.json, { stop_reason: "refusal", content: [text("declined")] });
    return r;
  },
}, async chat => {
  await chat.send("one");
  const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "decline the follow-up" } });
  assert.equal(r.ok, false, await r.text());
  assert.equal(chat.archive.lastPrompt(chat.id, "harness").id, ticks(chat)[2].id);
  await chat.restart();
  await chat.send("next");
  const check = ticks(chat)[0].promptChecks[0];
  assert.equal(check.unexplained, 0, JSON.stringify(check.changes));
  assert.ok(check.changes.some(c => c.event === "declined"));
}));

test("a missing signature in the active turn is unexplained even with thinking history off", () => {
  const watch = requestHistory({ parent: {}, scope: { head: 0, keep: false } });
  const send = (id, content) => {
    const row = /** @type {any} */ ({ id, upstream: "m", upstreamModel: "test" });
    const body = { messages: [{ role: "user", content: "go" }, { role: "assistant", content }] };
    watch.sending(body, 0)(row, body, "anthropic", JSON.stringify(body));
    watch.accepted(id);
    return row.promptChecks[0];
  };
  const block = { type: "thinking", thinking: "thought", signature: "a" };
  send("one", [block, text()]);
  assert.equal(send("two", [text()]).unexplained, 1);
  const messages = [{ role: "user", content: "go" }, { role: "assistant", content: [block] }];
  send("three", messages[1].content);
  assert.equal(watch.omit(messages, 1, "refusal"), 1);
  assert.equal(send("four", messages[1].content).changes[0].event, "refusal");
});

test("a failed alternate provider cannot strip signatures from a succeeding attempt", () => {
  const history = requestHistory({ parent: {} });
  const body = { messages: [{ role: "user", content: "go" }, { role: "assistant", content: [{ type: "thinking", signature: "held" }, text()] }] };
  const first = history.sending(body);
  first({ id: "a", upstream: "one", upstreamModel: "test" }, body, "anthropic", JSON.stringify(body));
  history.accepted("a");
  const next = history.sending(body);
  const run = provider => {
    const send = next.prepare?.(body, provider, "test", false);
    next({ id: "b", upstream: provider, upstreamModel: "test" }, send, "anthropic", JSON.stringify(send));
    return thinkingAt(send.messages);
  };
  assert.deepEqual(run("two"), []);
  assert.deepEqual(run("one"), [1]);
  assert.deepEqual(history.accepted("b"), []);
  assert.deepEqual(thinkingAt(body.messages), [1]);
});

for (const damage of ["missing", "unreadable"]) test("an existing chat reports a lost request fingerprint once when " + damage, () => wireChat({
  answer: step,
}, async chat => {
  await chat.send("one");
  const { db } = chat.archive;
  if (damage === "missing") db.prepare("DELETE FROM last_prompts WHERE chain_id = ?").run(chat.id);
  else db.prepare("UPDATE last_prompts SET fingerprint = ? WHERE chain_id = ?").run(Buffer.from("broken"), chat.id);
  await chat.restart();
  const second = await chat.send("two");
  assert.deepEqual(thinkingAt(second.messages), [5]);
  const [row] = await notices(chat, parent(chat).id);
  assert.equal(row.event, "history missing");
  assert.equal(row.removed, 1);
  await chat.restart();
  const third = await chat.send("three");
  assert.deepEqual(thinkingAt(third.messages), [5, 9]);
  assert.equal((await notices(chat, parent(chat).id)).length, 0);
}));

test("a missing opening retires only the signatures after its address, once", () => wireChat({
  answer: step,
}, async chat => {
  for (const words of ["one", "two", "three"]) await chat.send(words);
  const lost = chat.archive.getTurns(chat.id)[1];
  chat.archive.mergeTurnMeta(lost.id, { opening: { v: 1, memory: "0".repeat(64) } });
  const fourth = await chat.send("four");
  assert.deepEqual(thinkingAt(fourth.messages), [1, 13]);
  const [row] = await notices(chat, parent(chat).id);
  assert.equal(row.changed, "messages.4");
  assert.equal(row.removed, 2);
  assert.match(labels.rewriteWords(row), /restore message 5/);
  assert.equal(ticks(chat).at(-2).promptChecks.at(-1).unexplained, 0);
  await chat.restart();
  const fifth = await chat.send("five");
  assert.deepEqual(thinkingAt(fifth.messages), [1, 13, 17]);
  assert.equal((await notices(chat, parent(chat).id)).length, 0);
}));

test("moving projects retires earlier signatures before sending the new system", () => wireChat({
  answer: step,
}, async chat => {
  await chat.send("one");
  const dest = join(chat.root, "other");
  mkdirSync(dest);
  chat.archive.moveChain(chat.id, chat.archive.ensureProject(dest).id);
  await chat.send("two");
  assert.deepEqual(thinkingAt(chat.rounds[2].messages), []);
  const check = ticks(chat).at(-2).promptChecks.at(-1);
  assert.ok(check.changes.some(c => c.event === "project move"), JSON.stringify(check.changes));
  assert.equal(check.unexplained, 0);
}));

test("changing the thinking budget explains the thinking key without invalidating earlier messages", () => wireChat({
  answer: step,
}, async chat => {
  await chat.send("one");
  await chat.send("two", { settingsPatch: { model: { thinking: { budget: 2048 } } }, sendAsIs: true });
  const check = ticks(chat).at(-2).promptChecks.at(-1);
  assert.ok(check.changes.some(c => c.event === "effort" && c.at === "thinking"), JSON.stringify(check.changes));
  assert.deepEqual(thinkingAt(chat.rounds[2].messages), [1]);
  assert.equal(check.unexplained, 0);
}));

test("when older media no longer fits, the first trimmed request leaves out affected signatures and the next keeps new ones", () => wireChat({
  configure: cfg => { cfg.server.maxBodyBytes = 1024 * 1024; },
  answer: (body, n) => signed(body, n === 1 ? use("read", "read", { path: "shot.png" }) : n === 2 ? use("more") : text()),
}, async chat => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  writeFileSync(join(chat.root, "shot.png"), Buffer.concat([png, Buffer.alloc(490_000, 7)]));
  const pic = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(620_000) } };
  const response = await chat.app.house("/v1/messages", { model: "agent/brain-model", max_tokens: 400, messages: [
    { role: "user", content: [pic, text("read the picture")] },
  ] }, { "x-filament-cwd": chat.root, "x-session-id": "trim-history" });
  assert.equal(response.status, 200, await response.text());
  assert.equal(chat.rounds.length, 3);
  const [first, trimmed, later] = chat.rounds;
  assert.equal(first.messages[0].content[0].type, "image");
  assert.equal(trimmed.messages[0].content[0].type, "text");
  assert.deepEqual(thinkingAt(trimmed.messages), []);
  assert.deepEqual(thinkingAt(later.messages), [3]);
  assert.equal(invalidAt(later), -1);
  const check = ticks(chat)[1].promptChecks.at(-1);
  assert.ok(check.changes.some(c => c.at === "messages.0.content.0" && c.event === "media"), JSON.stringify(check.changes));
  assert.equal(check.unexplained, 0);
  assert.equal(ticks(chat)[2].promptChecks.at(-1).changed, 0);
}));

test("a rewind explains its new suffix without dropping earlier valid signatures", () => wireChat({
  answer: step,
}, async chat => {
  for (const words of ["one", "two", "three"]) await chat.send(words);
  const rewind = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 3, what: "conversation" } });
  assert.equal(rewind.status, 200, await rewind.text());
  const after = await chat.send("a new third turn");
  const check = ticks(chat).at(-2).promptChecks.at(-1);
  assert.ok(check.changes.some(c => c.event === "rewind"), JSON.stringify(check.changes));
  assert.equal(check.unexplained, 0);
  assert.deepEqual(thinkingAt(after.messages), [1, 5, 9]);
  assert.equal(invalidAt(after), -1);
}));

test("leaving thinking out of history is recorded on the next turn", () => wireChat({
  answer: step, settings: { model: { thinking: { keepInHistory: false } } },
}, async chat => {
  await chat.send("first");
  const after = await chat.send("second");
  const check = ticks(chat).at(-2).promptChecks.at(-1);
  assert.deepEqual(thinkingAt(after.messages), [5]);
  assert.ok(check.changes.some(c => c.at === "messages.1.content.0" && c.event === "thinking off"), JSON.stringify(check.changes));
  assert.equal(check.unexplained, 0);
  const rows = await notices(chat, parent(chat).id);
  assert.deepEqual(rows.map(e => [e.event, e.removed, e.changed]), [["thinking off", 1, "messages.1.content.0"]]);
  await chat.restart();
  const next = await chat.send("third", { settingsPatch: { model: { thinking: { keepInHistory: true } } }, sendAsIs: true });
  assert.deepEqual(thinkingAt(next.messages), [5, 9]);
  assert.equal(invalidAt(next), -1);
  assert.equal(ticks(chat).at(-2).promptChecks.at(-1).unexplained, 0);
}));

test("a late signature refusal keeps valid earlier thinking and persists only the accepted omissions across restart", () => wireChat({
  answer: (body, n) => {
    if (n === 7) return refusal(9, "Earlier content differs, first at messages.4.content.1.");
    const r = step(body);
    if (n === 8) Object.assign(r.json.usage, { cache_creation_input_tokens: 321, cache_read_input_tokens: 987 });
    return r;
  },
}, async chat => {
  for (const words of ["one", "two", "three", "four"]) await chat.send(words);
  const { rounds } = chat;
  assert.equal(rounds.length, 9);
  assert.deepEqual(thinkingAt(rounds[6].messages), [1, 5, 9]);
  assert.deepEqual(thinkingAt(rounds[7].messages), [1]);
  assert.deepEqual(plain(rounds[7].messages[1]), plain(rounds[6].messages[1]));
  const [entry] = parent(chat).thinkingRefusals;
  assert.equal(entry.at, "messages.9.content.0");
  assert.equal(entry.changed, "messages.4.content.1");
  assert.equal(entry.removed, 2);
  assert.equal(entry.cacheRead, 987);
  assert.equal(entry.cacheWrite, 321);
  assert.equal(entry.writeCost, 0.000321);
  assert.ok(entry.cost > 0);
  const id = parent(chat).id;
  const retry = ticks(chat).at(-2);
  assert.equal(entry.retry, retry.id);
  assert.equal(entry.request, ticks(chat).at(-3).id);
  const check = retry.promptChecks.at(-1);
  assert.equal(check.unexplained, 0);
  assert.deepEqual(check.changes.map(c => [c.at, c.event]), [["messages.5.content.0", "refusal"], ["messages.9.content.0", "refusal"]]);
  assert.equal(ticks(chat).at(-1).promptChecks.at(-1).unexplained, 0);
  await chat.restart();
  const rows = await notices(chat, id);
  assert.equal(rows.length, 1);
  const line = labels.rewriteWords(rows[0]);
  assert.match(line, /signature in message 10.*message 5 changed/i);
  assert.match(line, /321.*written.*\$/);
  const after = await chat.send("five");
  assert.equal(rounds.length, 11);
  assert.deepEqual(after.messages.slice(0, 13).map(plain), rounds[7].messages.map(plain));
  assert.deepEqual(thinkingAt(after.messages), [1, 13, 17]);
  assert.equal(invalidAt(after), -1);
  assert.equal(ticks(chat).at(-1).promptChecks.at(-1).changed, 0);
}));

test("a second refusal ends the turn, reports both attempts and cannot replace the accepted prompt", () => wireChat({
  answer: (body, n) => n <= 4 ? step(body) : refusal(n === 5 ? 5 : 1),
}, async chat => {
  await chat.send("one");
  await chat.send("two");
  const baseline = chat.archive.lastPrompt(chat.id, "harness");
  const response = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "three" } });
  assert.ok(!response.ok, await response.text());
  assert.equal(chat.rounds.length, 6);
  assert.deepEqual(parent(chat).thinkingRefusals.map(x => x.at), ["messages.5.content.0", "messages.1.content.0"]);
  const [notice, next] = await notices(chat, parent(chat).id);
  assert.equal(notice.retry, ticks(chat).at(-1).id);
  assert.equal(notice.retryStatus, "failed");
  assert.equal(next.request, notice.retry);
  assert.match(labels.rewriteWords(next), /No retry/);
  assert.match(labels.rewriteWords(notice), /retry failed/i);
  assert.deepEqual(chat.archive.lastPrompt(chat.id, "harness"), baseline);
}));

for (const count of [1, 2]) {
  test(`a refusal after ${count} in-place effort change${count === 1 ? "" : "s"} retires only the addressed reasoning`, () => wireChat({
    model: "claude-fable-5-2",
    answer: (body, n) => {
      if (n === 7) return refusal(thinkingAt(body.messages).at(-1));
      return signed(body, n < 7 && n % 2 ? use("check" + n) : text());
    },
  }, async chat => {
    for (const effort of ["high", "low", count === 2 ? "medium" : "low"]) {
      await chat.send("next", { settingsPatch: { model: { effort } }, sendAsIs: true });
    }
    await chat.send("last");
    const sent = chat.rounds[6];
    const retry = chat.rounds[7];
    const at = thinkingAt(sent.messages);
    assert.equal(sent.messages.filter(m => m.role === "system").length, count);
    assert.equal(at.length, 3);
    assert.deepEqual(thinkingAt(retry.messages), at.slice(0, -1));
    assert.equal(invalidAt(retry), -1);
    const [entry] = parent(chat).thinkingRefusals;
    assert.equal(entry.at, `messages.${at.at(-1)}.content.0`);
    assert.ok(entry.verified);
    assert.equal(entry.removed, 1);
    assert.equal(ticks(chat).at(-1).promptChecks[0].unexplained, 0);
  }));
}

test("a provider refusal after a restored memory exchange still points to the right assistant", () => {
  const messages = [{ role: "user", content: "one" }];
  for (let i = 0; i < 3; i++) {
    messages.push(/** @type {any} */ ({ role: "assistant", content: [{ type: "thinking", signature: String(i) }, text()] }));
    messages.push({ role: "user", content: "continue" });
  }
  const expanded = messages.slice();
  expanded.splice(1, 0, /** @type {any} */ ({ role: "assistant", content: [use("memory")] }), { role: "user", content: "memory" });
  const watch = requestHistory({ parent: {} });
  const inspect = watch.sending({ messages }, 6);
  inspect.expanded?.(i => i > 1 ? i + 2 : i, expanded);
  const sent = { messages: expanded };
  inspect({ id: "first" }, sent, "anthropic", JSON.stringify(sent));
  const issue = watch.refusal(refusal(5).json.error.message, messages);
  assert.equal(issue?.at, "messages.5.content.0");
  assert.ok(issue?.verified);
  assert.equal(issue?.from, 3);
});

test("an update with the same tools cannot hide a compaction", () => wireChat({ answer: step }, async chat => {
  for (const words of ["one", "two", "three"]) await chat.send(words);
  const pin = chat.archive.getChain(chat.id).meta.loopPrefix;
  chat.archive.mergeMeta(chat.id, { loopPrefix: { ...pin, build: "different" } });
  await chat.restart();
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 2, summaryText: "Earlier work", kind: "autofit", method: "summary", window: "harness" });
  const first = chat.rounds.length;
  await chat.send("continue");
  const sent = chat.rounds[first];
  assert.deepEqual(thinkingAt(sent.messages), []);
  assert.equal(invalidAt(sent), -1);
  const check = ticks(chat)[0].promptChecks.at(-1);
  assert.ok(check.changes.some(c => c.event === "compaction"));
  assert.equal(check.unexplained, 0);
}));

test("a compaction with history off cannot bring reasoning back when it is turned on", () => wireChat({ answer: step }, async chat => {
  for (const words of ["one", "two", "three", "four"]) await chat.send(words);
  const keep = keepInHistory => ({ settingsPatch: { model: { thinking: { keepInHistory } } }, sendAsIs: true });
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 2, summaryText: "Earlier work", kind: "autofit", method: "summary", window: "harness" });
  await chat.send("off", keep(false));
  await chat.restart();
  const first = chat.rounds.length;
  await chat.send("on", keep(true));
  const sent = chat.rounds[first];
  assert.equal(invalidAt(sent), -1);
  assert.equal(ticks(chat)[0].promptChecks.at(-1).unexplained, 0);
}));

test("a change of tools in this chat retires earlier signatures before the first send", () => wireChat({ answer: step }, async chat => {
  await chat.send("start");
  const now = await chat.send("switch off shell", { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true });
  assert.deepEqual(thinkingAt(chat.rounds[2].messages), []);
  assert.deepEqual(thinkingAt(now.messages), [5]);
  assert.equal(chat.rounds.length, 4);
  const [notice] = await notices(chat, parent(chat).id);
  assert.match(labels.rewriteWords(notice), /tools.*1 reasoning block/i);
  const check = ticks(chat).at(-2).promptChecks.at(-1);
  assert.ok(check.changes.some(c => c.event === "settings" && c.at.startsWith("tools.")));
  assert.equal(check.unexplained, 0);
  assert.equal(ticks(chat).at(-1).promptChecks.at(-1).unexplained, 0);
  await chat.restart();
  const after = await chat.send("next");
  assert.deepEqual(thinkingAt(after.messages), [5, 9]);
  assert.equal(invalidAt(after), -1);
}));

test("a declined retry records its attempt and spend without replacing the accepted prompt", () => wireChat({
  answer: (body, n) => {
    if (n === 5) return refusal(5);
    const result = step(body);
    if (n === 6) Object.assign(result.json, { stop_reason: "refusal", content: [text("declined")] });
    return result;
  },
}, async chat => {
  await chat.send("one");
  await chat.send("two");
  const baseline = chat.archive.lastPrompt(chat.id, "harness");
  const response = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "three" } });
  assert.ok(!response.ok, await response.text());
  const retry = ticks(chat).at(-1);
  const [row] = await notices(chat, parent(chat).id);
  assert.equal(row.retry, retry.id);
  assert.equal(row.retryStatus, "declined");
  assert.equal(row.cost, retry.cost);
  assert.ok(row.cost > 0);
  assert.match(labels.rewriteWords(row), /declined.*\$/i);
  assert.deepEqual(chat.archive.lastPrompt(chat.id, "harness"), baseline);
}));

test("a later refused round cannot trigger a second retry in the same turn", () => wireChat({
  answer: (body, n) => n === 5 ? refusal(5) : n === 7 ? refusal(9) : step(body),
}, async chat => {
  await chat.send("one");
  await chat.send("two");
  const response = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "three" } });
  assert.ok(!response.ok, await response.text());
  assert.equal(chat.rounds.length, 7);
  const [first, last] = parent(chat).thinkingRefusals;
  assert.equal(first.retry, ticks(chat)[5].id);
  assert.equal(last.round, 2);
  assert.equal(last.removed, 0);
  assert.equal(last.retry, undefined);
  assert.match(labels.rewriteWords((await notices(chat, parent(chat).id, 2))[0]), /No retry/);
}));

test("multiple rewrites of one request report its cost and cache counts only once", () => wireChat({ answer: step }, async chat => {
  await chat.send("one");
  await chat.send("two");
  const [turn] = chat.archive.getTurns(chat.id);
  chat.archive.mergeTurnMeta(turn.id, { opening: { v: 1, memory: "0".repeat(64) } });
  await chat.send("three", { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true });
  const rows = await notices(chat, parent(chat).id);
  assert.deepEqual(rows.map(e => e.event), ["settings", "archive gap"]);
  const request = ticks(chat).at(-2);
  assert.ok(rows.every(e => e.request === request.id));
  for (const key of ["cost", "writeCost", "cacheRead", "cacheWrite"]) assert.equal(rows.filter(e => Number.isFinite(e[key])).length, 1, key);
  assert.equal(rows.reduce((sum, e) => sum + (e.cost ?? 0), 0), request.cost);
}));

for (const summarized of [true, false]) test("a missing opening is reported restored only when it returns, " + (summarized ? "summarized" : "restored"), () => wireChat({ answer: step }, async chat => {
  await chat.send("one");
  await chat.send("two");
  const { archive, id } = chat;
  const [turn] = archive.getTurns(id);
  const before = archive.turnMeta(turn.id).opening;
  archive.mergeTurnMeta(turn.id, { opening: { v: 1, memory: "0".repeat(64) } });
  await chat.send("three");
  assert.equal((await notices(chat, parent(chat).id))[0].event, "archive gap");
  if (summarized) archive.addCompaction(id, { fromTurn: 1, toTurn: 2, summaryText: "earlier", kind: "autofit", method: "summary", window: "harness" });
  else archive.mergeTurnMeta(turn.id, { opening: before });
  await chat.send("four");
  const events = parent(chat).promptRewrites.map(e => e.event);
  assert.deepEqual(events, summarized ? ["compaction"] : ["archive restored"]);
}));

test("an unrelated change to a result stays unexplained under the same policy", () => {
  const scope = { results: "status" };
  const result = content => ({ type: "tool_result", tool_use_id: "read", content });
  const watch = requestHistory({ parent: {}, scope, shownResults: new Set([result("short")]) });
  const send = (id, content) => {
    const body = { messages: [{ role: "user", content: [result(content)] }] };
    const row = /** @type {any} */ ({ id, upstream: "local", upstreamModel: "test" });
    watch.sending(body)(row, body, "anthropic", JSON.stringify(body));
    watch.accepted(id);
    return row.promptChecks.at(-1);
  };
  send("initial", "full");
  assert.equal(send("second", "short").changes[0].event, "results");
  assert.equal(send("last", "something else").unexplained, 1);
});

for (const results of ["status", "pointer", "line", "dedupe-to-tail"]) test("completing a turn applies the unchanged " + results + " result policy", () => wireChat({
  settings: { context: { results } },
  answer: step,
}, async chat => {
  if (results === "line") writeFileSync(join(chat.root, "a.txt"), "a b c d e f g h i j k l m n o p q r s t u v w x y z\n".repeat(1200));
  await chat.send("one");
  await chat.send("two");
  await chat.send("three");
  if (results === "dedupe-to-tail") {
    const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
    assert.equal(back.status, 200);
    await chat.send("after rewind");
  }
  for (const b of chat.rounds) assert.equal(invalidAt(b), -1);
  const checks = ticks(chat).flatMap(r => r.promptChecks);
  assert.ok(checks.some(c => c.changes.some(x => x.before === "tool_result" && x.event === "results")), results);
  assert.deepEqual(checks.flatMap(c => c.changes.filter(x => !x.event)), []);
}));

test("only changed tool results and the reasoning invalidated by them follow the result policy", () => wireChat({ answer: step }, async chat => {
  await chat.send("one");
  await chat.send("two");
  for (const results of ["status", "keep", "pointer"]) {
    const start = ticks(chat).length;
    await chat.send(results, { settingsPatch: { context: { results } }, sendAsIs: true });
    const check = ticks(chat)[start].promptChecks[0];
    assert.equal(check.unexplained, 0);
    assert.ok(check.changes.some(c => c.before === "tool_result" && c.event === "results"));
    const [row] = await notices(chat, parent(chat).id);
    assert.equal(row.event, "results");
    assert.ok(row.removed > 0);
    assert.match(labels.rewriteWords(row), /tool results/i);
    assert.equal(invalidAt(chat.rounds[start]), -1);
  }
}));

test("changing the folded view explains the changed stub even without a signature to retire", () => {
  const path = "a".repeat(68) + ".txt";
  return wireChat({ answer: body => signed(body, body.messages.length % 4 === 1 ? use("read" + body.messages.length, "read", { path }) : text()) }, async chat => {
    writeFileSync(join(chat.root, path), "alpha");
    await chat.send("one");
    chat.archive.mergeTurnMeta(chat.archive.getTurns(chat.id)[0].id, { compacted: { shape: "fold" } });
    await chat.send("two");
    const start = ticks(chat).length;
    await chat.send("three", { settingsPatch: { context: { view: { stubChars: 60 } } }, sendAsIs: true });
    const check = ticks(chat)[start].promptChecks[0];
    assert.equal(check.unexplained, 0);
    assert.deepEqual(check.changes.map(c => [c.at, c.event]), [["messages.1.content.0", "view"]]);
    const [row] = await notices(chat, parent(chat).id);
    assert.equal(row.removed, 0);
    assert.match(labels.rewriteWords(row), /folded/i);
    await chat.send("four", { settingsPatch: { context: { view: { foldImages: false } } }, sendAsIs: true });
    assert.equal(parent(chat).promptRewrites, undefined);
  });
});

const onWire = wire => cfg => Object.assign(cfg.upstreams[0], { type: "openai", wireApi: wire === "responses" ? wire : "chat-completions" });
// Each turn's first round reads, its second answers.
const readThenAnswer = (/** @type {Record<string, unknown> | undefined} */ input = undefined) => (body, n) => n % 2 ? callsOn(body, [use("read" + n, "read", input)]) : undefined;
const unexplainedAt = chat => ticks(chat).flatMap(r => r.promptChecks.flatMap(c => c.changes.filter(x => !x.event).map(x => x.at)));

for (const wire of ["openai", "responses"]) {
  for (const results of ["status", "pointer", "line", "dedupe-to-tail"]) test(wire + " explains the unchanged " + results + " result policy on a completed turn", () => wireChat({
    settings: { context: { results } }, configure: onWire(wire), translated: readThenAnswer(),
  }, async chat => {
    if (results === "line") writeFileSync(join(chat.root, "a.txt"), "a b c d e f g h i j k l m n o p q r s t u v w x y z\n".repeat(1200));
    await chat.send("one");
    await chat.send("two");
    await chat.send("three");
    if (results === "dedupe-to-tail") {
      const back = await chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 2, what: "conversation" } });
      assert.equal(back.status, 200);
      await chat.send("after rewind");
    }
    const checks = ticks(chat).flatMap(r => r.promptChecks);
    assert.ok(checks.some(c => c.changes.some(x => x.event === "results")), results);
    assert.deepEqual(unexplainedAt(chat), []);
  }));

  test(wire + " explains a changed result policy", () => wireChat({ configure: onWire(wire), translated: readThenAnswer() }, async chat => {
    await chat.send("one");
    await chat.send("two");
    for (const results of ["status", "keep", "pointer"]) {
      const start = ticks(chat).length;
      await chat.send(results, { settingsPatch: { context: { results } }, sendAsIs: true });
      assert.ok(ticks(chat)[start].promptChecks[0].changes.some(c => c.event === "results"), results);
    }
    assert.deepEqual(unexplainedAt(chat), []);
  }));

  test(wire + " explains a changed folded view", () => {
    const path = "a".repeat(68) + ".txt";
    return wireChat({ configure: onWire(wire), translated: readThenAnswer({ path }) }, async chat => {
      writeFileSync(join(chat.root, path), "alpha");
      await chat.send("one");
      chat.archive.mergeTurnMeta(chat.archive.getTurns(chat.id)[0].id, { compacted: { shape: "fold" } });
      await chat.send("two");
      const start = ticks(chat).length;
      await chat.send("three", { settingsPatch: { context: { view: { stubChars: 60 } } }, sendAsIs: true });
      const check = ticks(chat)[start].promptChecks[0];
      assert.equal(check.unexplained, 0);
      assert.deepEqual(check.changes.map(c => c.event), ["view"]);
    });
  });
}

test("a change to a later message of a translated expansion belongs to its draft message", () => {
  const watch = requestHistory({ parent: {} });
  const calls = [1, 2, 3, 4, 5].map(n => use("read" + n));
  const draft = { messages: [{ role: "user", content: "read five" }, { role: "assistant", content: calls },
    { role: "user", content: calls.map(c => ({ type: "tool_result", tool_use_id: c.id, content: "alpha" })) }] };
  const send = (id, fifth) => {
    const body = { messages: [{ role: "system", content: "s" }, { role: "user", content: "read five" },
      { role: "assistant", content: null, tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: "{}" } })) },
      ...calls.map((c, i) => ({ role: "tool", tool_call_id: c.id, content: i === 4 ? fifth : "alpha" }))] };
    const row = /** @type {any} */ ({ id, upstream: "local", upstreamModel: "test" });
    watch.sending(draft)(row, body, "openai", JSON.stringify(body), [1, 2, 3, 8]);
    watch.accepted(id);
    return row.promptChecks.at(-1);
  };
  send("initial", "alpha");
  watch.edited(2, "media");
  assert.deepEqual(send("withdrawn", "[image left out]").changes.map(c => [c.at, c.event]), [["messages.7.content.0", "media"]]);
});

test("retyping a message whose second round was declined keeps the decline and its retry apart", () => wireChat({
  strict: true,
  answer(body, n) {
    if (n === 1) return signed(body, use("r1"));
    if (n === 2) return { json: { ...signed(body, text("Cannot comply")).json, stop_reason: "refusal" } };
    if (n === 3) return signed(body, use("r2"));
    return signed(body, text("Done " + n));
  },
}, async chat => {
  const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "try this", stream: false } });
  assert.equal(r.ok, false, await r.text());
  const retry = await chat.send("try this");
  const next = await chat.send("continue");
  const [declined, retyped] = chat.archive.getTurns(chat.id);
  assert.equal(declined.meta.facts.stopReason, "refusal");
  assert.equal(retyped.work.length, 2);
  for (const body of [retry, next]) assert.match(JSON.stringify(body.messages[0]), /provider refused the turn/);
  assert.ok(ticks(chat)[2].promptChecks[0].changes.every(c => c.event === "declined"));
}));
