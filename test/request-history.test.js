// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Archive } from "../src/services/memory/archive.js";
import { requestHistory } from "../src/app/agent/request-history.js";
import { additionsTo } from "../src/app/agent/openings.js";
import { mergeRules, parseModelSuffix, shapeAnthropic } from "../src/core/shaping.js";

const sample = (signature = "private signature") => ({
  system: [{ type: "text", text: "private instructions" }],
  tools: [{ name: "example", description: "private description" }],
  messages: [
    { role: "user", content: "continue" },
    { role: "assistant", content: [{ type: "thinking", signature }, { type: "tool_use", input: { cache_control: "input" } }] },
    { role: "user", content: [{ type: "tool_result", content: "private result" }, { type: "text", text: "private note" }] },
  ],
});

function send(watch, id, body, { wire = "anthropic", draft = body, accept = true } = {}) {
  const row = /** @type {any} */ ({ id, upstream: "local", upstreamModel: "test" });
  watch.sending(draft)(row, body, wire, JSON.stringify(body));
  if (accept) watch.accepted(id);
  return row.promptChecks.at(-1);
}

test("operator rules explain forced tool choice without hiding unrelated edits", () => {
  let last;
  const history = () => requestHistory({ parent: {}, scope: { head: 0 }, archive: {
    lastPrompt: () => last, keepPrompt: (_chain, _window, p) => { last = p; },
  }, chain: "test" });
  const run = (id, changed, accept) => {
    const watch = history();
    const body = { ...sample(), tool_choice: { type: changed ? "auto" : "any" } };
    if (changed) body.messages[0].content = "unexpected edit";
    const inspect = watch.sending(body);
    assert.ok(inspect.prepare);
    const sent = inspect.prepare(body, "local", "test", false, { rules: { tools: { forcedToolChoice: changed ? "auto" : "pass" } } });
    const rec = /** @type {any} */ ({ id, upstream: "local", upstreamModel: "test" });
    inspect(rec, sent, "anthropic", JSON.stringify(sent));
    if (accept) watch.accepted(id);
    return rec.promptChecks[0];
  };
  run("one", false, true);
  for (const accept of [false, true]) {
    const check = run("two", true, accept);
    assert.equal(check.previous, "one");
    assert.deepEqual(check.changes.map(c => [c.at, c.event]), [["tool_choice", "rules"], ["messages.0.content.0", undefined]]);
    assert.equal(check.unexplained, 1);
  }
  assert.equal(run("three", true, true).changed, 0);
});

test("a rule change labels an effort entry that stays in place", () => {
  const history = requestHistory({ parent: {} });
  function request(id, effort) {
    const draft = { messages: [{ role: "user", content: "choose" }] };
    const inspect = history.sending(draft, 0);
    const shaped = { messages: [...draft.messages, { role: "system", content: [], output_config: { effort } }] };
    inspect.prepare?.(draft, "local", "test", false, { rules: {}, caps: { efforts: ["low", effort] } });
    inspect.protect?.(shaped, JSON.stringify(shaped), [0]);
    inspect({ id, upstream: "local", upstreamModel: "test" }, shaped, "anthropic", JSON.stringify(shaped));
    return history.accepted(id);
  }
  assert.deepEqual(request("before", "high"), []);
  assert.deepEqual(request("after", "medium").map(r => [r.event, r.changed]), [["rules", "messages.1"]]);
});

test("the saved operator digest follows the selected model and keeps the inputs private", () => {
  const fingerprint = (edit = plan => {}) => {
    const saved = [];
    const watch = requestHistory({ parent: {}, scope: { head: 0 }, archive: {
      lastPrompt: () => null, keepPrompt: (_chain, _window, p) => { saved.push(p); },
    }, chain: "test" });
    const plan = {
      rules: { params: { strip: ["private"] } }, caps: { fast: { params: { speed: "private" } } },
      upstream: { type: "anthropic", pricing: { test: { fast: true }, "test-model": { efforts: ["low"] }, other: { fast: true } } },
    };
    edit(plan);
    const body = sample();
    const inspect = watch.sending(body);
    assert.ok(inspect.prepare);
    const sent = inspect.prepare(body, "local", "test-model", false, plan);
    const rec = { id: "one", upstream: "local", upstreamModel: "test-model" };
    inspect(rec, sent, "anthropic", JSON.stringify(sent));
    watch.accepted(rec.id);
    assert.doesNotMatch(JSON.stringify([saved, rec]), /private|anthropic-provider|efforts|pricing/);
    assert.equal(saved.length, 1);
    assert.equal(typeof saved[0].rules, "string");
    return saved[0].rules;
  };
  const original = fingerprint();
  assert.equal(fingerprint(p => { p.upstream.pricing.other.fast = false; }), original);
  assert.notEqual(fingerprint(p => { p.upstream.pricing.test.fast = false; }), original);
  assert.notEqual(fingerprint(p => { p.upstream.pricing["test-model"].efforts = []; }), original);
  assert.notEqual(fingerprint(p => { p.upstream.type = "anthropic-provider"; }), original);
  assert.notEqual(fingerprint(p => { p.caps.fast.params.speed = "fast"; }), original);
  assert.notEqual(fingerprint(p => { p.rules.params.strip = []; }), original);
});

test("an appended note changes an earlier message even when all its original blocks match", () => {
  const watch = requestHistory({ parent: {} });
  send(watch, "before", sample());
  const body = /** @type {any} */ (sample());
  body.messages[0].content = [{ type: "text", text: "continue" }, { type: "text", text: "new note" }];
  const check = send(watch, "after", body);
  assert.deepEqual(check.changes.map(c => [c.at, c.before, c.after]), [["messages.0.content.1", undefined, "text"]]);
  assert.equal(check.unexplained, 1);
});

const hasThinking = m => Array.isArray(m.content) && m.content.some(b => b.type === "thinking");

for (const field of ["tools", "unsigned"])
test("a rule that removes " + field + " also explains the loss of later signed reasoning", () => {
  const watch = requestHistory({ parent: {} });
  const run = strip => {
    const rules = mergeRules(field === "tools" ? { params: { strip: strip ? ["tools"] : [] } } : { thinking: { stripUnsignedHistory: strip } });
    const draft = /** @type {any} */ ({ ...sample(), model: "test" });
    if (field === "unsigned") draft.messages.splice(1, 0,
      { role: "assistant", content: [{ type: "thinking", thinking: "plain" }, { type: "text", text: "answer" }] },
      { role: "user", content: "continue" });
    const inspect = watch.sending(draft);
    assert.ok(inspect.prepare && inspect.protect);
    const ready = inspect.prepare(draft, "local", "test", false, { rules });
    const { body } = shapeAnthropic({ body: ready, rules, requested: parseModelSuffix("test", rules), upstreamModel: null });
    const safe = inspect.protect(body, JSON.stringify(body));
    const rec = /** @type {any} */ ({ id: String(strip), upstream: "local", upstreamModel: "test" });
    inspect(rec, safe, "anthropic", JSON.stringify(safe));
    const rows = watch.accepted(rec.id);
    assert.equal(safe.messages.some(hasThinking), !strip);
    assert.equal(rec.promptChecks[0].unexplained, 0);
    return rows.map(r => [r.event, r.removed, r.changed]);
  };
  assert.deepEqual(run(false), []);
  assert.deepEqual(run(true), [["rules", 1, field === "tools" ? "tools.0" : "messages.1.content.0"]]);
});

for (const inherited of [true, false]) test("reasoning beyond the accepted answer has an address" + (inherited ? " on a fork" : ""), () => {
  let saved;
  const archive = { lastPrompt: () => saved, keepPrompt: (_chain, _window, p) => { saved = { ...p, inherited }; } };
  const history = () => requestHistory({ archive, chain: "test", parent: {}, scope: { head: 0, keep: true } });
  const first = sample();
  first.messages.splice(1);
  send(history(), "one", first);
  const draft = sample();
  draft.messages.push(...sample().messages.slice(1));
  const next = history();
  const inspect = next.sending(draft, 4);
  assert.ok(inspect.prepare && inspect.protect);
  const prepared = inspect.prepare(draft, "local", "test", false);
  const sent = inspect.protect(prepared, JSON.stringify(prepared));
  assert.deepEqual(sent.messages.map(hasThinking), [false, true, false, false, false]);
  assert.equal(inspect.cacheBefore, 3);
  const rec = { id: "two", upstream: "local", upstreamModel: "test" };
  inspect(rec, sent, "anthropic", JSON.stringify(sent));
  assert.deepEqual(next.accepted("two"), [{ event: inherited ? "fork" : "history missing", removed: 1, from: 3, changed: "messages.3" }]);
});

test("anything inserted before the signed reply invalidates only that reply", () => {
  const history = requestHistory({ parent: {} });
  send(history, "one", sample());
  const draft = sample();
  draft.messages.push(...sample("reply").messages.slice(1));
  const inspect = history.sending(draft);
  assert.ok(inspect.protect);
  const wire = { ...draft, messages: [...draft.messages.slice(0, 3), { role: "system", content: "extra" }, ...draft.messages.slice(3)] };
  const json = JSON.stringify(wire);
  assert.equal(inspect.protect(wire, json, [2], true), null);
  assert.equal(inspect.cacheBefore, 3);
  const safe = inspect.protect(wire, json, [2]);
  assert.deepEqual(safe.messages.map(hasThinking), [false, true, false, false, false, false]);
  assert.ok(hasThinking(draft.messages[3]));
  const row = /** @type {any} */ ({ id: "two", upstream: "local", upstreamModel: "test" });
  inspect(row, safe, "anthropic", JSON.stringify(safe));
  assert.equal(row.promptChecks[0].unexplained, 1);
  const [notice] = history.accepted("two");
  assert.deepEqual([notice.event, notice.removed, notice.changed], ["unexplained", 1, "messages.3"]);
  assert.deepEqual(draft.messages.map(hasThinking), [false, true, false, false, false]);
});

test("the last send check protects signed reasoning even when no event predicted the change", () => {
  for (const edit of ["tools", "system", "messages"]) {
    const watch = requestHistory({ parent: {} });
    send(watch, "one", sample());
    const body = sample();
    if (edit === "tools") body.tools[0].description += " changed";
    if (edit === "system") body.system[0].text += " changed";
    if (edit === "messages") body.messages[0].content += " changed";
    const inspect = watch.sending(body);
    const sent = inspect.protect?.(body, JSON.stringify(body)) ?? body;
    assert.equal(hasThinking(sent.messages[1]), false, edit);
    const row = /** @type {any} */ ({ id: "two", upstream: "local", upstreamModel: "test" });
    inspect(row, sent, "anthropic", JSON.stringify(sent));
    assert.ok(row.promptChecks[0].unexplained > 0);
    assert.ok(hasThinking(body.messages[1]), "the attempt has yet to succeed");
    const [notice] = watch.accepted(row.id);
    assert.equal(notice.event, "unexplained");
    assert.equal(notice.changed, edit === "messages" ? "messages.0.content.0" : edit + ".0");
    assert.ok(!hasThinking(body.messages[1]));
  }
});

test("a new converted PDF after an in-place effort entry cannot rewrite an older message", () => {
  const watch = requestHistory({ parent: {} });
  const first = sample();
  const sent = { ...first, messages: [first.messages[0], { role: "system", content: [], output_config: { effort: "low" } }, ...first.messages.slice(1)] };
  const seen = watch.sending(first, 0);
  seen.protect?.(sent, JSON.stringify(sent), [0]);
  seen({ id: "first", upstream: "local", upstreamModel: "test" }, sent, "anthropic", JSON.stringify(sent));
  watch.accepted("first");
  const document = { type: "document", source: { type: "base64", media_type: "application/pdf", data: "YQ==" } };
  const draft = { ...first, messages: [...first.messages, { role: "user", content: [document] }] };
  const converted = { ...first, messages: [...first.messages, { role: "user", content: [{ type: "text", text: "new attachment" }] }] };
  const inspect = watch.sending(draft, 3);
  assert.equal(inspect.prepare?.(converted, "local", "test", true), converted);
  assert.equal(inspect.cacheBefore, Infinity);
});

test("a new summary cannot inherit an interrupted answer's count at the same position", () => {
  let saved;
  const archive = { lastPrompt: () => saved, keepPrompt: (_chain, _window, next) => { saved = next; } };
  const options = { archive, chain: "chat", parent: {} };
  const before = requestHistory({ ...options, scope: { head: 0, keep: false } });
  const user = content => ({ role: "user", content });
  const assistant = content => ({ role: "assistant", content });
  send(before, "first", { messages: [user("first"), assistant("done"), user("second")] });
  const after = requestHistory({ ...options, scope: { head: 1, keep: false }, hiddenThinking: new Map([[3, { first: 0, count: 1 }]]) });
  const next = { messages: [user("summary"), assistant("ack"), user("second"), assistant("partial"), user("next")] };
  after.prefixChanged("compaction", 1);
  const record = /** @type {any} */ ({ id: "next", upstream: "local", upstreamModel: "test" });
  after.sending(next, 4)(record, next, "anthropic", JSON.stringify(next));
  assert.equal(record.promptChecks[0].changes[0].event, "compaction");
  assert.deepEqual(after.accepted("next"), []);
});

test("only the first accepted request looks back for reasoning omitted by the chat setting", () => {
  const open = storedHistory();
  const current = open({ head: 0, keep: false });
  const original = sample();
  const first = current.sending(original, 0);
  first({ id: "one" }, original, "anthropic", JSON.stringify(original));
  current.accepted("one");
  const later = sample();
  later.messages[1] = { role: "assistant", content: [{ type: "text", text: "shorter" }] };
  assert.equal(current.sending(later, 2).cacheBefore, Infinity, "the next round belongs to the same turn");
  assert.equal(open({ head: 0, keep: false }).sending(later, 2).cacheBefore, 1, "the next turn checks again");
});

test("an unexplained change after eight known edits still has an address even without reasoning", () => {
  const watch = requestHistory({ parent: {} });
  const body = { messages: Array.from({ length: 9 }, (_, i) => ({ role: "user", content: String(i) })) };
  send(watch, "first", body);
  for (const [i, message] of body.messages.entries()) {
    message.content += " changed";
    if (i < 8) watch.edited(i, "cleared");
  }
  const check = send(watch, "changed", body, { accept: false });
  assert.equal(check.changes.length, 8);
  assert.equal(check.unexplained, 1);
  const [report] = watch.accepted("changed");
  assert.deepEqual(report && [report.event, report.changed, report.removed], ["unexplained", "messages.8.content.0", 0]);
});

// A chat turn's rewrite no request accepted: the next turn composes again from the archive all up to the turn's message,
// so what is kept is the rewrite of the turn's own work, and only the window's owner keeps it.
for (const alongside of [false, true])
test("a turn's rewrite never accepted is kept for its own work" + (alongside ? ", never by a request beside the window's turn" : ""), () => {
  /** @type {any[]} */
  const saved = [];
  const archive = { newestCompactionId: () => 0, lastPrompt: () => saved.at(-1), keepPrompt: (_chain, _window, p) => { saved.push(structuredClone(p)); } };
  const body = sample();
  body.messages.push(...sample("own").messages.slice(1));
  // With no accepted request to build on, there is nothing to keep it with.
  const first = requestHistory({ archive, chain: "c", parent: {}, alongside });
  first.omit(structuredClone(body.messages), 0, "destination");
  first.finish(2);
  assert.equal(saved.length, 0);
  send(requestHistory({ archive, chain: "c", parent: {} }), "one", body);
  const turn = requestHistory({ archive, chain: "c", parent: {}, alongside });
  assert.equal(turn.omit(body.messages, 0, "destination"), 2);
  turn.finish(2);
  assert.equal(saved.length, alongside ? 1 : 2);
  if (alongside) return;
  const { rewriteFrom, removed, retired, rewrites } = saved[1].workerChanges;
  assert.deepEqual([rewriteFrom, removed.map(([i]) => i), retired], [3, [3], [[3, "destination"]]]);
  assert.deepEqual(rewrites.map(([, row]) => [row.event, row.removed, row.from]), [["destination", 1, 3]]);
});

test("a turn's row counts every key one event removed, from its lowest message, whatever order it removed them in", () => {
  /** @type {any[]} */
  const saved = [];
  const archive = { newestCompactionId: () => 0, lastPrompt: () => saved.at(-1), keepPrompt: (_chain, _window, p) => { saved.push(structuredClone(p)); } };
  const thought = (/** @type {string[]} */ ...signatures) => ({ role: "assistant", content: [...signatures.map(signature => ({ type: "thinking", signature })), { type: "text", text: "done" }] });
  const result = { role: "user", content: [{ type: "tool_result", content: "private result" }] };
  const body = /** @type {{ messages: any[] }} */ (sample());
  body.messages.push(thought("a", "b"), result, thought("c", "d", "e"), result);
  send(requestHistory({ archive, chain: "c", parent: {} }), "one", body);
  const turn = requestHistory({ archive, chain: "c", parent: {} });
  assert.equal(turn.omit(body.messages, 5, "destination"), 3);
  assert.equal(turn.omit(body.messages, 3, "destination"), 2);
  body.messages.push(thought("f"), result);
  assert.equal(turn.omit(body.messages, 7, "destination"), 1);
  turn.finish(2);
  const { rewriteFrom, removed, rewrites } = saved[1].workerChanges;
  assert.deepEqual([rewriteFrom, removed.map(([i, { keys }]) => [i, keys.length])], [3, [[5, 3], [3, 2], [7, 1]]]);
  assert.deepEqual(rewrites.map(([, row]) => [row.event, row.removed, row.from]), [["destination", 6, 3]]);
});

function storedHistory() {
  let saved;
  const archive = {
    newestCompactionId: () => 0, lastPrompt: () => saved,
    keepPrompt: (_chain, _window, p) => { saved = structuredClone(p); },
  };
  return (scope = /** @type {{ head: number, keep: boolean } | null} */ (null)) => requestHistory({ archive, chain: "c", parent: {}, scope });
}

for (const shorter of [false, true]) test("the cache marker stops before " + (shorter ? "a truncated request" : "reasoning invalidated by the tool list"), () => {
  const watch = requestHistory({ parent: {} });
  send(watch, "one", sample());
  const body = sample();
  if (shorter) body.messages.pop();
  else body.tools[0].description = "different tools";
  const inspect = watch.sending(body);
  assert.ok(inspect.protect);
  const json = JSON.stringify(body);
  assert.equal(inspect.protect(body, json, undefined, true), null);
  assert.equal(inspect.cacheBefore, shorter ? 2 : 1);
  const planned = inspect.protect(body, json, undefined, true);
  assert.equal(hasThinking(planned.messages[1]), shorter);
});

test("a summary relocates an omission even when the draft has already dropped the reasoning", () => {
  const saved = /** @type {any[]} */ ([]);
  const archive = { lastPrompt: () => saved.at(-1), keepPrompt: (_chain, _window, p) => saved.push(structuredClone(p)) };
  function accept(turn, head, body, start) {
    const watch = requestHistory({ archive, chain: "c", parent: {}, scope: { turn, head }, positions: [[turn - 1, 0]] });
    if (!head) watch.omit(body.messages, start, "settings");
    const id = String(turn);
    watch.sending(body, start)({ id, upstream: "local", upstreamModel: "test" }, body, "anthropic", JSON.stringify(body));
    watch.accepted(id);
  }
  const body = sample("first");
  body.messages.push(...sample("second").messages);
  accept(2, 0, body, 3);
  const [entry] = saved[0].omitted;
  assert.equal(entry.at, 4);
  body.messages.splice(0, 3);
  body.messages.push({ role: "user", content: "next" });
  accept(3, 1, body, 3);
  assert.deepEqual(saved[1].omitted, [{ ...entry, at: 1 }]);
});

test("an unknown omission reason is reported without repeating its text", () => {
  const watch = requestHistory({ parent: {} });
  const next = sample();
  watch.omit(next.messages, 1, "private cause");
  send(watch, "one", next, { accept: false });
  assert.deepEqual(watch.accepted("one"), [{ event: "unexplained", removed: 1, from: 1, changed: "messages.1" }]);
});

test("a Responses refusal covers only input items from the refused turn", () => {
  let saved;
  function open(turn) {
    return requestHistory({ parent: {}, scope: { turn, head: 0 }, chain: "chat", archive: {
      lastPrompt: () => saved, keepPrompt: (_chain, _window, value) => { saved = value; },
      turnMeta: () => ({ facts: { stopReason: "refusal" } }),
    } });
  }
  const inspect = (turn, first, second) => {
    const watch = open(turn);
    const row = /** @type {any} */ ({ id: String(turn) });
    const body = { input: [first, second].map(content => ({ role: "user", content })) };
    watch.sending({ messages: body.input }, 1)(row, body, "responses", JSON.stringify(body));
    watch.accepted(row.id);
    return row.promptChecks[0].changes;
  };
  inspect(1, "before", "declined");
  assert.deepEqual(inspect(2, "changed", "retry").map(c => [c.at, c.event]), [
    ["input.0.content.0", undefined], ["input.1.content.0", "declined"],
  ]);
});

for (const wire of ["responses", "openai"]) for (const event of ["media", "cleared", "rounds", "fork", "unknown"])
test(wire + " locates " + event + " on the translated request", () => {
  const watch = requestHistory({ parent: {} });
  const draft = sample();
  watch.omit(draft.messages, 1, event);
  const key = wire === "responses" ? "input" : "messages";
  const body = { [key]: [
    { role: "user", content: "start" }, { role: "assistant", content: "before" }, { role: "user", content: "continue" },
    { role: "assistant", content: "answer" }, { role: "user", content: "after" },
  ] };
  watch.sending(draft)({ id: "one" }, body, wire, JSON.stringify(body), [2, 3, 4]);
  assert.deepEqual(watch.accepted("one"), [{
    event: event === "unknown" ? "unexplained" : event, from: 1, removed: 0, changed: key + ".3",
  }]);
});

test("an accepted omission follows its block across message positions and a restart", () => {
  const watch = storedHistory();
  const before = watch();
  const first = sample();
  send(before, "one", first);
  const next = sample();
  before.omit(next.messages, 1, "media");
  send(before, "two", next);
  const shifted = sample();
  shifted.messages.unshift({ role: "user", content: "handover" });
  watch().sending(shifted);
  assert.ok(!hasThinking(shifted.messages[2]));
  const other = sample();
  other.messages[1] = { role: "assistant", content: [{ type: "thinking", signature: "a different signature" }] };
  watch().sending(other);
  assert.ok(hasThinking(other.messages[1]));
});

for (const gap of ["stripped", "replaced"]) test("a rejected signature stays retired through an accepted " + gap + " reply", () => {
  const open = storedHistory();
  const rejected = open();
  send(rejected, "declined", sample(), { accept: false });
  const body = sample();
  assert.equal(rejected.omit(body.messages, 1, "refusal"), 1);
  send(rejected, "retry", body);

  const middle = /** @type {any} */ (sample());
  middle.messages[1] = { role: "assistant", content: gap === "stripped" ? [{ type: "text", text: "shorter" }] : [{ type: "thinking", signature: "another" }] };
  send(open({ head: 0, keep: gap !== "stripped" }), "between", middle);
  assert.equal(hasThinking(middle.messages[1]), gap !== "stripped");

  const again = sample();
  again.messages.unshift({ role: "user", content: "earlier" });
  open().sending(again);
  assert.equal(hasThinking(again.messages[2]), false);
});

test("each prompt check records how long it took, including failed attempts", () => {
  const parent = /** @type {any} */ ({});
  const watch = requestHistory({ parent });
  const failed = send(watch, "failed", sample(), { accept: false });
  const accepted = send(watch, "ok", sample());
  for (const check of [failed, accepted]) assert.ok(Number.isFinite(check.ms) && check.ms >= 0);
  assert.equal(parent.lastPrompt.ms, accepted.ms);
});

test("even a worker attributed to the chat's turn compares only its own requests", () => {
  let baseline = null;
  const archive = { lastPrompt: () => baseline, newestCompactionId: () => 0, keepPrompt: (id, window, value) => { baseline = value; } };
  const options = { archive, chain: "shared", parent: {} };
  send(requestHistory(options), "parent", sample());
  const worker = requestHistory({ ...options, parent: {}, worker: true });
  assert.equal(send(worker, "worker1", sample()).previous, null);
  assert.equal(send(worker, "worker2", sample()).previous, "worker1");
  assert.equal(send(requestHistory(options), "next", sample()).previous, "parent");
});

for (const event of ["media", "cleared", "rounds"]) test("a worker keeps " + event + " across a stopped exchange and a rejected request", () => {
  /** @type {any} */
  let saved;
  const resume = () => requestHistory({ parent: {}, worker: { expected: !!saved, previous: saved, keep: p => { saved = JSON.parse(JSON.stringify(p)); } } });
  const body = /** @type {any} */ (sample());
  body.messages.push(...sample().messages.slice(1));
  const first = resume();
  send(first, "one", body);
  body.messages[2].content[0].content = "replacement";
  if (event !== "rounds") first.edited(2, event);
  first.omit(body.messages, 2, event);
  first.finish();
  assert.equal(saved.id, "one");
  assert.doesNotMatch(JSON.stringify(saved), /private|replacement/);
  for (const accept of [false, true]) {
    const next = resume();
    const check = send(next, "two", body, { accept: false });
    assert.equal(check.previous, "one");
    assert.deepEqual(check.changes.map(c => [c.at, c.event]), [["messages.2.content.0", event], ["messages.3.content.0", event]]);
    assert.equal(check.unexplained, 0);
    if (accept) assert.deepEqual(next.accepted("two"), [{ event, from: 2, removed: 1, changed: "messages.2" }]);
    next.finish();
  }
  assert.equal(saved.id, "two");
  assert.equal(send(resume(), "three", sample()).changes[0].event, undefined);
});

for (const signed of [false, true]) test("worker compaction survives stopping before the next request" + (signed ? " with signed history" : " with plain history"), () => {
  let saved;
  const resume = () => requestHistory({ parent: {}, worker: { expected: !!saved, previous: saved, keep: p => { saved = JSON.parse(JSON.stringify(p)); } } });
  const first = resume();
  const body = sample();
  if (!signed) body.messages.length = 1;
  send(first, "before", body);
  const summary = { ...body, messages: [{ role: "user", content: "summary" }] };
  const count = signed ? first.beforeSummary(body.messages, 0) : undefined;
  first.omit(summary.messages, 0, "compaction", count);
  first.finish();
  const next = resume();
  const check = send(next, "after", summary, { accept: false });
  assert.equal(check.previous, "before");
  assert.equal(check.unexplained, 0);
  assert.deepEqual(next.accepted("after"), [{ event: "compaction", removed: Number(signed), from: 0, changed: "messages.0.content.0" }]);
  assert.deepEqual(send(resume(), "again", summary).changes, []);
});

test("a missing check on an accepted worker request invalidates the older fingerprint", () => {
  let saved = /** @type {any} */ (null);
  const parent = /** @type {any} */ ({});
  const history = requestHistory({ parent, worker: { expected: false, keep: p => { saved = p; } } });
  send(history, "one", sample());
  assert.equal(saved.id, "one");
  assert.deepEqual(history.accepted("unrecorded"), []);
  assert.equal(saved, null);
  assert.equal(parent.promptCheckFailed, true);
});

test("a worker with older saved messages and no fingerprint retires their reasoning once", () => {
  const kept = /** @type {any[]} */ ([]);
  const worker = { expected: true, keep: p => kept.push(p) };
  const history = requestHistory({ parent: {}, worker });
  const draft = sample();
  const inspect = history.sending(draft);
  assert.ok(!hasThinking(draft.messages[1]));
  const row = { id: "back", upstream: "local", upstreamModel: "test" };
  inspect(row, draft, "anthropic", JSON.stringify(draft));
  assert.equal(kept.length, 0);
  assert.deepEqual(history.accepted("back").map(r => r.event), ["history missing"]);
  assert.equal(kept[0].id, "back");
  const continued = requestHistory({ parent: {}, worker: { ...worker, previous: kept[0] } });
  const restored = sample();
  const check = send(continued, "again", restored);
  assert.equal(check.previous, "back");
  assert.equal(check.changed, 0);
  assert.ok(!hasThinking(restored.messages[1]));
});

test("a prompt check locates the first changed block in each message, plus system and tools", () => {
  const watch = requestHistory({ parent: {} });
  send(watch, "r1", sample());
  const body = /** @type {any} */ (sample());
  body.messages[0].content = [{ type: "text", text: "continue", cache_control: { type: "ephemeral" } }];
  body.messages[2].content[1].cache_control = { type: "ephemeral", ttl: "1h" };
  body.system[0].cache_control = body.tools[0].cache_control = { type: "ephemeral" };
  assert.deepEqual(send(watch, "r2", body).changes, []);
  body.tools[0].description += "x";
  body.system[0].text += "x";
  body.messages[1].content[1].input.cache_control = "changed";
  body.messages[2].content.pop();
  const check = send(watch, "r3", body, { draft: sample(), accept: false });
  assert.equal(check.previous, "r2");
  assert.equal(check.unexplained, 5);
  assert.deepEqual(check.changes.map(c => [c.at, c.before, c.after]), [
    ["tools.0", "tool", "tool"],
    ["system.0", "system", "system"],
    ["messages.1.content.1", "tool_use", "tool_use"],
    ["messages.2.content.1", "text", undefined],
  ]);
  assert.equal(check.draftMismatch.at, "system.0");
  assert.doesNotMatch(JSON.stringify(check), /private|changed input|signature/);
  assert.equal(send(watch, "r4", sample()).previous, "r2");
});

test("a later attempt on a different endpoint compares to the accepted attempt, even within one round", () => {
  const parent = /** @type {any} */ ({});
  const watch = requestHistory({ parent });
  const a = /** @type {any} */ ({ id: "r1", upstream: "first", upstreamModel: "model" });
  const attempt = watch.sending(sample());
  const chat = { messages: [{ role: "system", content: "a" }, { role: "user", content: "x" }] };
  attempt(a, chat, "openai", JSON.stringify(chat));
  const body = { instructions: "b", input: [{ type: "function_call_output", output: "private" }] };
  a.upstream = "second";
  attempt(a, body, "responses", JSON.stringify(body));
  watch.accepted(a.id);
  assert.equal(parent.lastPrompt.wire, "responses");
  assert.deepEqual(a.promptChecks.map(c => c.provider), ["first", "second"]);
  assert.deepEqual(send(watch, "r2", body, { wire: "responses" }).changes, []);
  body.input[0].output += "x";
  const next = send(watch, "r3", body, { wire: "responses" });
  assert.equal(next.unexplained, 1);
  assert.equal(next.changes[0].at, "input.0");
  assert.equal(next.changes[0].before, "function_call_output");
});

test("retrying the first send keeps the marker before omitted thinking, including after an effort entry", () => {
  let saved;
  const archive = { lastPrompt: () => saved, keepPrompt: (_chain, _window, p) => { saved = p; } };
  const history = keep => requestHistory({ archive, chain: "test", parent: {}, scope: { head: 0, keep } });
  const before = history(true);
  const original = sample();
  const wire = { ...original, messages: [original.messages[0], { role: "system", content: [], output_config: { effort: "high" } }, ...original.messages.slice(1)] };
  const inspect = before.sending(original, 0);
  inspect.protect?.(wire, JSON.stringify(wire), [0]);
  inspect({ id: "one" }, wire, "anthropic", JSON.stringify(wire));
  before.accepted("one");
  const next = history(false);
  const draft = sample();
  draft.messages[1] = { role: "assistant", content: [{ type: "text", text: "the answer" }] };
  for (let n = 0; n < 2; n++) assert.equal(next.sending(draft, 2).cacheBefore, 1);
});

test("a rounds summary explains changes only in its range and until the next accepted send", () => {
  const watch = requestHistory({ parent: {} });
  send(watch, "r1", sample());
  const body = /** @type {any} */ (sample());
  body.messages[0].content += "x";
  body.messages[1].content = [{ type: "text", text: "summary" }];
  watch.omit(body.messages, 1, "rounds");
  for (const accept of [false, true]) {
    const check = send(watch, "r2", body, { accept });
    assert.equal(check.unexplained, 1);
    assert.deepEqual(check.changes.map(c => c.event), [undefined, "rounds"]);
  }
  assert.equal(send(watch, "r3", sample()).unexplained, 2);
});

test("a late candidate cannot replace the current attempt, and a Chat system edit counts once", () => {
  const watch = requestHistory({ parent: {} });
  const late = watch.sending({});
  const current = watch.sending({});
  const body = { messages: [{ role: "system", content: "then" }, { role: "user", content: "go" }] };
  current({ id: "a", upstream: "local", upstreamModel: "test" }, body, "openai", JSON.stringify(body));
  late({ id: "b" }, sample(), "anthropic", JSON.stringify(sample()));
  watch.accepted("a");
  body.messages[0].content = "now";
  const next = send(watch, "c", body, { wire: "openai" });
  assert.equal(next.previous, "a");
  assert.equal(next.unexplained, 1);
  assert.deepEqual(next.changes.map(c => c.at), ["system.0"]);
});

// (fails before: yes — on the Responses wire the system text in a developer message of `input` was read as a message,
// its edit said under input, not the system)
test("a developer message at the head of a Responses input is the system: its edit counts once, as the system", () => {
  const watch = requestHistory({ parent: {} });
  const current = watch.sending({});
  const body = { input: [{ role: "developer", content: [{ type: "input_text", text: "then" }] }, { role: "user", content: [{ type: "input_text", text: "go" }] }] };
  current({ id: "a", upstream: "local", upstreamModel: "test" }, body, "responses", JSON.stringify(body));
  watch.accepted("a");
  body.input[0].content[0].text = "now";
  const next = send(watch, "c", body, { wire: "responses" });
  assert.equal(next.previous, "a");
  assert.equal(next.unexplained, 1);
  assert.deepEqual(next.changes.map(c => c.at), ["system.0"]);
});

test("prompt fingerprints are isolated by window, encrypted, replaced and deleted with the chat", t => {
  const archive = new Archive({ file: ":memory:", key: randomBytes(32) });
  t.after(() => archive.close());
  const chain = archive.chainForKey("test", { client: "harness" }).id;
  const open = window => requestHistory({ parent: {}, archive, chain, window });
  const body = sample();
  send(open("harness"), "first", body);
  assert.equal(send(open("other"), "second", body).previous, null);
  assert.equal(send(open("harness"), "third", body).previous, "first");
  const kept = archive.lastPrompt(chain, "harness");
  assert.equal(kept.id, "third");
  assert.doesNotMatch(JSON.stringify(kept), /private|continue|description|signature/);
  const rows = archive.db.prepare("SELECT fingerprint FROM last_prompts").all();
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(row.fingerprint instanceof Uint8Array);
    assert.equal(Buffer.from(row.fingerprint).includes("messages"), false);
  }
  archive.deleteChain(chain);
  assert.equal(archive.lastPrompt(chain, "harness"), null);
  assert.equal(archive.lastPrompt(chain, "other"), null);
});

test("escaped quotes, nested arrays and a JSON example in a result cannot move the next address", () => {
  const watch = requestHistory({ parent: {} });
  const marker = { type: "ephemeral" };
  const tricky = ["😀", "\\", '"', '\\\\",]}[', '","messages":[{"role":"assistant","content":[]}]', "\t\n", "\ud800"];
  const result = {
    type: "tool_result", tool_use_id: "t", is_error: false,
    content: tricky.map(s => ({ type: "text", text: s, extra: { [s]: [true, 2, null, { cache_control: "keep" }] } })),
  };
  const body = {
    tools: [{ name: "a", input_schema: { properties: { messages: { type: "array" } } } }],
    messages: [{ role: "user", content: /** @type {any[]} */ ([result, { type: "text", text: "end" }]), extra: 1 }],
  };
  const blocks = body.messages[0].content;
  send(watch, "one", body);
  for (const block of [{ cache_control: marker, ...result }, { ...result, cache_control: marker }, { type: result.type, cache_control: marker, tool_use_id: result.tool_use_id, is_error: false, content: result.content }]) {
    blocks[0] = block;
    assert.deepEqual(send(watch, "marker", body).changes, []);
  }
  blocks[1].text = "new";
  assert.equal(send(watch, "two", body).changes[0].at, "messages.0.content.1");
  result.content[3].text += "x";
  assert.equal(send(watch, "three", body).changes[0].at, "messages.0.content.0");
  body.messages[0].extra++;
  assert.equal(send(watch, "four", body).changes[0].at, "messages.0");
});

test("rewrites leave unsigned reasoning to the provider's history setting", () => {
  const watch = requestHistory({ parent: {} });
  const unsigned = { type: "thinking", thinking: "plain" };
  const body = /** @type {any} */ (sample());
  body.messages[1].content.unshift(unsigned);
  send(watch, "a", body);
  const next = structuredClone(body);
  next.system[0].text = "different instructions";
  const inspect = watch.sending(next);
  const sent = inspect.protect?.(next, JSON.stringify(next)) ?? next;
  assert.deepEqual(sent.messages[1].content, [unsigned, body.messages[1].content[2]]);
  inspect({ id: "b", upstream: "local", upstreamModel: "test" }, sent, "anthropic", JSON.stringify(sent));
  const [row] = watch.accepted("b");
  assert.equal(row.removed, 1);
  assert.deepEqual(next.messages, sent.messages);
  assert.equal(watch.omit(next.messages, 0, "settings"), 0);
});

test("a translated turn taking a rewound message's place cannot inherit its refusal", () => {
  let saved;
  function open(turn) {
    return requestHistory({ parent: {}, scope: { turn, head: 0 }, chain: "chat", archive: {
      lastPrompt: () => saved, keepPrompt: (_chain, _window, value) => { saved = value; },
    } });
  }
  const first = open(1);
  const source = sample();
  first.omit(source.messages, 1, "refusal");
  const accept = (watch, id, body, wire) => {
    watch.sending(source, 0)({ id, upstream: "local", upstreamModel: "test" }, body, wire, JSON.stringify(body));
    watch.accepted(id);
  };
  accept(first, "first", source, "anthropic");
  accept(open(2), "other", { input: [] }, "responses");
  const after = sample();
  open(3).sending(after);
  assert.ok(hasThinking(after.messages[1]));
});

for (const wire of ["openai", "responses"])
test(wire + " keeps the refusal distinct from a later omission at the same address", () => {
  const open = storedHistory();
  const first = open();
  const source = sample();
  first.omit(source.messages, 1, "refusal");
  send(first, "one", source);
  const other = open();
  other.prefixChanged("destination");
  const translated = wire === "responses" ? { input: [] } : { messages: [] };
  send(other, "two", translated, { wire, draft: sample("replacement") });
  const after = sample();
  open().sending(after);
  assert.ok(!hasThinking(after.messages[1]));
  const newer = sample("replacement");
  open().sending(newer);
  assert.ok(!hasThinking(newer.messages[1]));
});

for (const wire of ["openai", "responses"]) for (const event of ["refusal", "settings"])
test(wire + " preserves only previously rejected signatures through a replacement after " + event, () => {
  const open = storedHistory();
  const first = open();
  const original = sample();
  first.omit(original.messages, 1, event);
  send(first, "one", original);
  const replacement = sample("replacement");
  const translated = wire === "responses" ? { input: [] } : { messages: [] };
  send(open(), "two", translated, { wire, draft: replacement });
  assert.ok(hasThinking(replacement.messages[1]));
  const after = sample();
  open().sending(after);
  assert.equal(hasThinking(after.messages[1]), event !== "refusal");
});

for (const wire of ["openai", "responses"])
test(wire + " does not attach a summarized refusal to an unrelated assistant at the same position", () => {
  const open = storedHistory();
  const first = open({ head: 0, keep: true });
  const original = sample();
  first.omit(original.messages, 1, "refusal");
  send(first, "one", original);
  const next = open({ head: 1, keep: true });
  const other = /** @type {any} */ (sample());
  other.messages[1] = { role: "assistant", content: "Summary acknowledged" };
  send(next, "two", wire === "responses" ? { input: [] } : { messages: [] }, { wire, draft: other });
  const after = sample();
  open({ head: 1, keep: true }).sending(after);
  assert.ok(hasThinking(after.messages[1]));
});

for (const wire of ["openai", "responses"]) for (const earlier of [false, true])
  test(wire + " keeps omitted reasoning across translated requests" + (earlier ? " after an earlier omission" : ""), () => {
    const open = storedHistory();
    const first = open();
    const source = sample();
    if (earlier) first.omit(source.messages, 1, "refusal");
    send(first, "one", source);
    const draft = sample();
    const translated = open();
    const input = [{ role: "user", content: "continue" }];
    const body = wire === "responses" ? { input } : { messages: input };
    translated.prefixChanged("destination");
    send(translated, "two", body, { wire, draft });
    assert.ok(!hasThinking(draft.messages[1]));
    send(translated, "three", body, { wire, draft });
    send(open(), "four", body, { wire, draft: sample() });
    const back = open();
    const next = sample();
    next.messages.push({ role: "assistant", content: [{ type: "thinking", signature: "new" }] });
    back.prefixChanged("destination");
    send(back, "back", next, { accept: false });
    assert.deepEqual(back.accepted("back").map(r => [r.event, r.removed]), [["destination", 1]]);
    const later = sample();
    open().sending(later);
    assert.ok(!hasThinking(later.messages[1]));
  });

for (const wire of ["openai", "responses"])
test(wire + " retires restored positions after acceptance before a mid-turn summary", () => {
  const open = storedHistory();
  const first = open({ head: 0, keep: true });
  const original = sample();
  first.omit(original.messages, 1, "refusal");
  send(first, "first", original);
  const turn = open({ head: 0, keep: true });
  const body = wire === "responses" ? { input: [] } : { messages: [] };
  const draft = sample();
  send(turn, "accepted", body, { wire, draft });
  assert.ok(!hasThinking(draft.messages[1]));
  turn.prefixChanged("compaction", 1);
  const summary = { messages: [{ role: "user", content: "summary" }, { role: "assistant", content: "ack" }] };
  send(turn, "after", body, { wire, draft: summary });
  const replacement = sample();
  open({ head: 1, keep: true }).sending(replacement);
  assert.ok(hasThinking(replacement.messages[1]));
});

test("a translated request retires only the omissions that survive its summary", () => {
  const open = storedHistory();
  const source = sample();
  const second = sample("later");
  source.messages.push(...second.messages);
  const first = open({ head: 0, keep: true });
  first.omit(source.messages, 0, "refusal");
  send(first, "one", source);
  const next = open({ head: 1, keep: true });
  send(next, "failed", { input: [] }, { wire: "responses", draft: second, accept: false });
  send(next, "two", { input: [] }, { wire: "responses", draft: second });
  const after = sample();
  after.messages.push(...sample("later").messages);
  open({ head: 1, keep: true }).sending(after);
  assert.ok(hasThinking(after.messages[1]), "the first signature left with the summarized exchange");
  assert.ok(!hasThinking(after.messages[4]), "the second signature is still retired after moving twice");
});

for (const wire of ["openai", "responses"]) test(wire + " counts no omitted reasoning when translation always leaves it out", () => {
  const open = storedHistory();
  const watch = open();
  send(watch, "a", sample());
  const draft = sample();
  watch.prefixChanged("settings");
  const messages = [{ role: "user", content: "continue" }];
  send(watch, "b", wire === "responses" ? { input: messages } : { messages }, { wire, draft, accept: false });
  const [row] = watch.accepted("b");
  assert.equal(row.event, "settings");
  assert.equal(row.removed, 0);
  const later = sample();
  open().sending(later);
  assert.equal(hasThinking(later.messages[1]), false, "returning to signed history must not revive an invalid signature");
});

test("only memory's text additions to the newest message are taken; any other difference is unkept", () => {
  const own = { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "x" }, { type: "text", text: "said" }] };
  const block = { type: "text", text: "<filament-memory kind=\"repo\">r</filament-memory>" };
  assert.equal(additionsTo(own, structuredClone(own)), null);
  // Ahead of a block the message holds: matched by what each block is, not where it stands.
  assert.deepEqual(additionsTo(own, { ...own, content: [own.content[0], block, own.content[1]] }), { content: [own.content[0], block, own.content[1]] });
  assert.deepEqual(additionsTo({ role: "user", content: "words" }, { role: "user", content: "words\n\n" + block.text }), { content: "words\n\n" + block.text });
  const said = { role: "user", content: "words\n\nsaid" };
  assert.deepEqual(additionsTo(said, { role: "user", content: "words\n\n" + block.text + "\n\nsaid" }), { content: "words\n\n" + block.text + "\n\nsaid" });
  const unkept = [
    { ...own, content: [own.content[0], { type: "text", text: "changed" }] },
    { ...own, content: [own.content[1], own.content[0]] },
    { ...own, content: [...own.content, { type: "image", source: {} }] },
    { ...own, content: null },
    { ...own, role: "assistant" },
    { ...own, name: "other" },
  ];
  for (const sent of unkept) assert.deepEqual(additionsTo(own, sent), { unkept: true });
  for (const content of ["other words", "words said", "said\n\nwords", [{ type: "text", text: "words\n\nsaid" }]])
    assert.deepEqual(additionsTo(said, { role: "user", content }), { unkept: true });
});

// Named where it went out: a translated wire puts the system message ahead of the conversation.
for (const [wire, at] of [["anthropic", "messages.2"], ["openai", "messages.3"], ["responses", "input.3"]])
test(wire + ": a message that went out with what its keeper does not hold is unexplained on that request", () => {
  const watch = requestHistory({ parent: {} });
  const draft = sample();
  const key = wire === "responses" ? "input" : "messages";
  const body = wire === "anthropic" ? draft : { [key]: [{ role: "system", content: "rules" }, { role: "user", content: "start" }, { role: "assistant", content: "call" }, { role: "user", content: "result" }] };
  const row = /** @type {any} */ ({ id: "after", upstream: "local", upstreamModel: "test" });
  const inspect = watch.sending(draft);
  inspect.unkept?.(2);
  inspect(row, body, wire, JSON.stringify(body), wire === "anthropic" ? undefined : [1, 2, 3]);
  assert.deepEqual(row.promptChecks[0].changes, [{ at }]);
  assert.equal(row.promptChecks[0].unexplained, 1);
  assert.deepEqual(watch.accepted("after").map(r => [r.event, r.changed]), [["unexplained", at]]);
});
