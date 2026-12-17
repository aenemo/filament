// @ts-check
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { callsOn, invalidAt, reply, signed, text, ticks, use, upgradeWorker, wireChat } from "./helpers/loop-wire.js";
import { gate, upstreamControls, readEvents, until } from "./helpers/wait.js";
import { messageStart, sse, textOpen, textDelta, thinkingDelta } from "./helpers/sse.js";
import { modelTurnsOf } from "../src/app/sessions/shapes.js";
import { newGoal } from "../src/services/memory/goal.js";
import { requestHistory } from "../src/app/agent/request-history.js";
import { roundsForkInstruction } from "../src/app/sessions/compactor.js";
import { houseAuth } from "../src/services/house.js";

function afterFailure(body, n) {
  if (n === 1) return signed(body, use("inspect"));
  if (n === 2) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not finish" } } };
  return signed(body, text("The result"));
}

async function failOnce(chat) {
  const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "read again", stream: false } });
  assert.equal(r.status, 502);
  return chat.archive.getTurns(chat.id)[0];
}

test("a retyped message still sees the earlier work if this turn recomposes", async () => {
  let history, inspect;
  await wireChat({
    strict: true,
    answer(body, n) {
      if (n === 3) return signed(body, use("again"));
      if (n === 4) history = inspect();
      return afterFailure(body, n);
    },
  }, async chat => {
    const row = await failOnce(chat);
    inspect = () => modelTurnsOf(chat.archive.turnBodies(chat.id), 1);
    await chat.send("read again");
    assert.equal(history.length, 1);
    assert.equal(history[0].turnId, row.id);
    assert.equal(history[0].work.length, row.work.length);
    assert.match(history[0].final.content, /Could not finish/);
    assert.equal(history[0].meta.retyped?.length || 0, 0);
    assert.equal(JSON.stringify((await chat.send("continue")).messages).split("Could not finish").length - 1, 1);
  });
});

test("a retyped message after a restart keeps the cut-off line and its first opening", () => wireChat({
  strict: true, answer: afterFailure,
}, async chat => {
  const row = await failOnce(chat);
  chat.archive.mergeTurnMeta(row.id, { failed: undefined, running: 1 });
  const retry = await chat.send("read again");
  assert.match(JSON.stringify(retry.messages), /turn cut off before its reply/);
  const next = await chat.send("continue");
  assert.equal(JSON.stringify(next.messages).split("read again").length - 1, 2);
  assert.match(JSON.stringify(next.messages), /turn cut off before its reply/);
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

test("cancelling a retyped message after acceptance keeps the earlier work", async () => {
  const { feed, letGo } = upstreamControls();
  await wireChat({
    answer(body, n) {
      if (n === 3) return signed(body, use("again"));
      if (n === 4) return feed([...textOpen(), textDelta("Partial retry")]);
      return afterFailure(body, n);
    },
  }, async chat => {
    await failOnce(chat);
    try {
      const response = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "read again", stream: true } });
      assert.equal(response.status, 200);
      const reading = readEvents(response);
      await until(() => reading.ended || reading.events.some(e => e.data?.delta?.text?.includes("Partial retry")), "the second reply");
      assert.equal(reading.ended, false);
      assert.equal(chat.app.app.sessions.cancelTurn(chat.id), true);
      await until(() => reading.ended, "cancelled");
    } finally { letGo(); }
    const next = await chat.send("continue");
    assert.match(JSON.stringify(next.messages), /Could not finish/);
    assert.equal(JSON.stringify(next.messages).split("read again").length - 1, 2);
  });
});

// A turn ended from outside while a reply it asked for streams: that request was accepted, and the provider's cache
// holds what it sent. Traffic's cancel row and a flow's stop end the turn as a hang-up does; the page's Stop steers.
const doors = {
  "the cancel row": async chat => {
    const id = chat.app.app.usage.records.filter(r => r.api === "session").at(-1).id;
    assert.equal((await chat.app.api("/api/requests/" + encodeURIComponent(id) + "/cancel", { method: "POST", body: {} })).status, 200);
  },
  "a flow's stop": async chat => assert.equal(chat.app.app.sessions.cancelTurn(chat.id), true),
  "the page's Stop": async chat => assert.equal((await chat.app.api(chat.api + "/stop", { method: "POST", body: {} })).status, 200),
};
for (const [door, end] of Object.entries(doors)) for (const variant of ["turn round 1", "turn round 2", "retyped", "answer"])
test(door + " ends a " + variant + " after its request was accepted: the next turn sends what went out", async () => {
  const { feed, letGo } = upstreamControls();
  const partial = () => feed([...textOpen(), textDelta("Partial reply")]);
  await wireChat({
    strict: true,
    answer(body, n) {
      if (variant === "retyped") return n === 3 ? signed(body, use("again")) : n === 4 ? partial() : afterFailure(body, n);
      if (variant === "answer") return n === 1 ? signed(body, use("q", "ask", { question: "Go on?" })) : n === 2 ? partial() : signed(body, text("Done " + n));
      if (variant === "turn round 2" && n === 2) return signed(body, use("again"));
      return n === (variant === "turn round 1" ? 2 : 3) ? partial() : signed(body, text("Done " + n));
    },
  }, async chat => {
    if (variant === "retyped") await failOnce(chat);
    else await chat.send(variant === "answer" ? "ask me" : "first");
    if (variant === "answer") assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, "ask");
    try {
      const content = variant === "retyped" ? "read again" : variant === "answer" ? "yes" : "read a.txt";
      const response = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content, stream: true } });
      assert.equal(response.status, 200);
      const reading = readEvents(response);
      await until(() => reading.ended || reading.events.some(e => e.data?.delta?.text?.includes("Partial reply")), "the partial reply");
      assert.equal(reading.ended, false);
      await end(chat);
      await until(() => reading.ended, "ended");
    } finally { letGo(); }
    // The person sees one end for every door: the turn stopped, as the page's Stop ends it.
    const root = chat.app.app.usage.records.filter(r => r.api === "session").at(-1).id;
    await until(() => chat.app.app.runs.getRun(root)?.status === "stopped", "the turn's run ended stopped");
    await chat.send("continue");
  });
});

// Still composing, the turn has sent nothing: no run is under it, each door cancels it, and nothing went out to keep.
for (const [door, end] of Object.entries(doors))
test(door + " ends a turn still composing: nothing of it went out, and the next turn sends what went out before", () => wireChat({
  strict: true,
}, async chat => {
  await chat.send("first");
  const memory = chat.app.app.memory;
  const prepare = memory.prepare;
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise(entered => {
    const go = new Promise(r => { release = () => r(undefined); });
    memory.prepare = async (/** @type {any} */ at, /** @type {any} */ o) => {
      memory.prepare = prepare;
      entered(undefined);
      await go;
      return prepare.call(memory, at, o);
    };
  });
  const before = chat.rounds.length;
  const sent = chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "read a.txt", stream: false } });
  try {
    await held;
    await end(chat);
  } finally { release(); }
  await sent;
  assert.equal(chat.rounds.length, before, "no request of the turn went out");
  await chat.send("continue");
}));

test("a retyped message keeps its own opening outside archived work", () => wireChat({
  strict: true, answer: afterFailure,
}, async chat => {
  const file = join(chat.root, "AGENTS.md");
  writeFileSync(file, "original instructions");
  await failOnce(chat);
  writeFileSync(file, "the revised guide");
  const now = Date.now();
  chat.app.app.memory.setGoal(chat.id, { ...newGoal("Finish the parser", { now }), status: "active", acceptedAt: now });
  const retry = await chat.send("read again");
  const count = (messages, phrase) => JSON.stringify(messages).split(phrase).length - 1;
  const work = chat.archive.turnBodies(chat.id)[0].work;
  assert.equal(count(work, "the revised guide"), 0);
  assert.equal(count(work, "Finish the parser"), 0);
  assert.equal(count(work, "[this turn failed"), 0);
  await chat.restart();
  const next = await chat.send("continue");
  for (const phrase of ["the revised guide", "Finish the parser", "[this turn failed"]) {
    assert.equal(count(retry.messages, phrase), 1, phrase);
    assert.equal(count(next.messages, phrase), 1, phrase);
    assert.equal(count(next.messages.at(-1), phrase), 0, phrase);
  }
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

test("forking a retyped message keeps the accepted user position separate from its turn cut", () => wireChat({
  strict: true, answer: afterFailure,
}, async chat => {
  await failOnce(chat);
  const retry = await chat.send("read again");
  const pin = chat.archive.lastPrompt(chat.id, "harness");
  const child = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 1 } });
  assert.equal(child.status, 200);
  const { chainId } = await child.json();
  const forked = chat.archive.lastPrompt(chainId, "harness");
  assert.equal(pin.scope.turnUser, retry.messages.length - 1);
  assert.ok(pin.scope.turnUser > pin.cuts[0][1]);
  assert.equal(forked.scope.turnUser, pin.scope.turnUser);
  assert.equal(forked.scope.sentUser, pin.scope.sentUser);
  const sent = await chat.app.api("/api/sessions/" + chainId + "/turns", { method: "POST", body: { content: "next", stream: false } });
  assert.equal(sent.status, 200);
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

test("a fold while a retyped message runs stops before the shared turn", () => wireChat({
  strict: true,
  settings: { context: { compaction: { method: "fold", mode: "auto", thresholdPercent: 50 } } },
  configure(cfg) { cfg.upstreams[0].pricing["brain-model"].contextTokens = 79_000; },
  answer(body, n) {
    const name = { 1: "one", 3: "two", 5: "three" }[n];
    if (name) return signed(body, use(name, "read", { path: name + ".txt" }));
    if (n === 4) return afterFailure(body, 2);
    return signed(body, text(n === 6 ? "The result" : "Done"));
  },
}, async chat => {
  for (const name of ["one", "two", "three"])
    writeFileSync(join(chat.root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));
  await chat.send("first");
  await failOnce(chat);
  const retry = await chat.send("read again");
  assert.doesNotMatch(JSON.stringify(chat.rounds[4].messages), /Filament folded this turn/);
  assert.match(JSON.stringify(retry.messages), /Filament folded this turn/);
  assert.equal(JSON.stringify(retry.messages).split("read again").length - 1, 2);
  assert.ok(!chat.archive.getTurns(chat.id)[1].meta.compacted);
  const next = await chat.send("continue");
  assert.equal(JSON.stringify(next.messages).split("read again").length - 1, 2);
  assert.match(JSON.stringify(next.messages), /The result/);
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

for (const tries of [1, 2])
test("a size refusal before acceptance keeps the cut-off turn after " + tries + " attempted sends", () => {
  const overflow = 3 + 2 * tries;
  return wireChat({
    strict: true, settings: { context: { compaction: { method: "fold", mode: "auto" } } },
    answer(body, n) {
      if (n === 1) return signed(body, use("first", "read", { path: "large.txt" }));
      if (n === overflow) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 210000 tokens > 200000 maximum" } } };
      if (n > 2 && n < overflow) return n % 2 ? signed(body, use("read" + n)) : afterFailure(body, 2);
      return signed(body, text("Done"));
    },
  }, async chat => {
    writeFileSync(join(chat.root, "large.txt"), Array.from({ length: 1600 }, (_, i) => "The notes on the current project line " + i).join("\n"));
    await chat.send("first");
    for (let i = 0; i < tries; i++) await failOnce(chat);
    const row = chat.archive.getTurns(chat.id).at(-1);
    chat.archive.mergeTurnMeta(row.id, { failed: undefined, running: 1 });
    const retry = await chat.send("read again");
    assert.equal(chat.rounds.length, overflow + 1);
    assert.match(JSON.stringify(retry.messages), /Filament folded this turn/);
    assert.ok(JSON.stringify(retry.messages).includes("turn cut off before its reply"));
    assert.equal(JSON.stringify(retry.messages).split("read again").length - 1, tries + 1);
    const next = await chat.send("continue");
    assert.equal(JSON.stringify(next.messages).split("read again").length - 1, tries + 1);
    assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
  });
});

for (const prior of ["plain", "fold", "summary", "fold-summary", "after", "summary-after", "fold-after"])
test("a third try retains every attempt since the last summary (" + prior + ")", () => wireChat({
  strict: true,
  answer(body, n) {
    if (n === 3) return signed(body, use("secondTry"));
    if (n === 4) return afterFailure(body, 2);
    return afterFailure(body, n);
  },
}, async chat => {
  const row = await failOnce(chat);
  const summary = text => chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: text, kind: "manual", method: "summary", window: "harness" });
  if (prior.includes("fold")) chat.archive.compactTurns(chat.id, { turnIds: [row.id], kind: "line", method: "fold", fromTurn: 1, toTurn: 1, window: "harness" });
  if (prior.includes("summary")) summary("Covered the first attempt");
  await failOnce(chat);
  await chat.restart();
  if (prior.includes("after")) summary("Covered the second attempt");
  const retry = await chat.send("read again");
  const count = messages => JSON.stringify(messages).split("read again").length - 1;
  const expected = prior.includes("after") ? 1 : prior.includes("summary") ? 2 : 3;
  assert.equal(count(retry.messages), expected, "at the third attempt");
  await chat.restart();
  const next = await chat.send("continue");
  assert.equal(count(next.messages), expected, "on the next message");
  assert.match(JSON.stringify(next.messages), /The result/);
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

test("a retyped message after a summary keeps the new answer outside the summary", () => wireChat({
  strict: true, answer: afterFailure,
}, async chat => {
  const failed = await failOnce(chat);
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: "Earlier work", kind: "manual", method: "summary", window: "harness" });
  const retry = await chat.send("read again");
  assert.equal(JSON.stringify(retry.messages).split("read again").length - 1, 1);
  assert.deepEqual(chat.archive.getTurns(chat.id).map(t => t.id), [failed.id]);
  await chat.restart();
  const next = await chat.send("continue");
  assert.equal(JSON.stringify(next.messages).split("read again").length - 1, 1);
  assert.match(JSON.stringify(next.messages), /The result/);
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
  const child = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 1 } });
  assert.equal(child.status, 200);
  const { chainId } = await child.json();
  const sent = await chat.app.api("/api/sessions/" + chainId + "/turns", { method: "POST", body: { content: "next", stream: false } });
  assert.equal(sent.status, 200);
  const fork = JSON.stringify(chat.rounds.at(-1).messages);
  assert.equal(fork.split("read again").length - 1, 1);
  assert.match(fork, /The result/);
  assert.doesNotMatch(fork, /Could not finish/);
}));

// (fails before: yes — the gates asked for a turn past the summary's last, so the retry that went on after it, which the
// next request sends, was no turn since it: the window view held none, a switch offered no summary by the model that
// answered last, and Compact now said every turn was under it)
test("a retyped message after a summary: its part after the summary is in the window every gate reads", () => wireChat({
  strict: true,
  answer: (body, n) => (n === 3 ? signed(body, text(`The result ${"of the work, said at length. ".repeat(2000)}`)) : afterFailure(body, n)),
  configure: cfg => { cfg.upstreams[0].pricing["brain-other"] = { input: 1, output: 1, contextTokens: 200_000 }; },
}, async chat => {
  await failOnce(chat);
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: "Earlier work", kind: "manual", method: "summary", window: "harness" });
  await chat.send("read again");
  assert.equal((await chat.app.app.sessions.windowView(chat.id)).turns, 1);
  // (fails before: yes — the gauge took the turn's first try for when it last started, so the summary written before the
  // retry read as one its newest request had not held, and the meter showed the estimate in place of that request's count)
  const { current } = await (await chat.app.api(chat.api + "/compose?dry=1")).json();
  assert.equal(current.compactedSince, false, "the retry's requests held the summary");
  const asks = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "next", stream: false, settingsPatch: { model: { name: "brain-other" } } } });
  const q = (await asks.json()).switchQuestion;
  assert.deepEqual(q?.handoff && [q.handoff.way, q.handoff.by], ["summary", "brain-model"], JSON.stringify(q));
  const res = await chat.app.api(chat.api + "/compact", { method: "POST", body: { method: "fold" } });
  const body = await res.json();
  assert.doesNotMatch(String(body.error), /already under the summary/, JSON.stringify(body));
}));

test("a retyped message after a fold preserves the folded try and the new answer", () => wireChat({
  strict: true, answer: afterFailure,
}, async chat => {
  const row = await failOnce(chat);
  chat.archive.compactTurns(chat.id, { turnIds: [row.id], kind: "line", method: "fold", fromTurn: 1, toTurn: 1, window: "harness" });
  const retry = await chat.send("read again");
  assert.equal(JSON.stringify(retry.messages).split("read again").length - 1, 2);
  await chat.restart();
  const next = await chat.send("continue");
  assert.equal(JSON.stringify(next.messages).split("read again").length - 1, 2);
  assert.match(JSON.stringify(next.messages), /The result/);
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

test("Stop during a retyped message retires the first try's continuation", async () => {
  const { feed, letGo } = upstreamControls();
  await wireChat({
    answer: (body, n) => n === 3 ? feed([...textOpen(), textDelta("Partial retry")]) : afterFailure(body, n),
  }, async chat => {
    const row = await failOnce(chat);
    const post = (path, body = {}) => chat.app.api(chat.api + path, { method: "POST", body });
    try {
      const response = await post("/turns", { content: "read again", stream: true });
      assert.equal(response.status, 200);
      const reading = readEvents(response);
      await until(() => reading.ended || reading.events.some(e => e.data?.delta?.text?.includes("Partial retry")), "the second reply");
      assert.equal(reading.ended, false);
      assert.equal((await (await post("/stop")).json()).stopped, "steered");
      await until(() => reading.ended, "stopped");
    } finally { letGo(); }
    assert.ok(!chat.archive.turnMeta(row.id)?.failed?.alone);
    await chat.restart();
    const after = await chat.send("read again", { continues: row.n });
    assert.equal(JSON.stringify(after.messages).split("Could not finish").length - 1, 1);
    assert.equal(JSON.stringify(after.messages).split("read again").length - 1, 3);
  });
});

const thoughts = body => body.messages.flatMap((m, i) => m.content?.some?.(b => b.type === "thinking") ? [i] : []);
const rewrites = chat => chat.app.app.usage.records.flatMap(r => r.promptRewrites || []);

for (const wire of ["anthropic", "openai", "responses"]) for (const failsAgain of [false, true])
test(wire + " preserves repeated words and the failed attempt" + (failsAgain ? " through a second failure" : ""), () => {
  const answer = (body, n) => {
    if (n === 2 || (failsAgain && n === 4))
      return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not finish" } } };
    const part = n % 2 && n < (failsAgain ? 6 : 4) ? use("read" + n) : null;
    if (wire === "anthropic") return signed(body, part || text());
    if (part) return callsOn(body, [part]);
  };
  return wireChat({
    strict: true, answer, translated: answer,
    configure(cfg) {
      if (wire !== "anthropic") Object.assign(cfg.upstreams[0], { type: "openai", wireApi: wire === "responses" ? wire : "chat-completions" });
    },
  }, async chat => {
    const words = "Read once more";
    for (let i = 0; i <= Number(failsAgain); i++) {
      const failed = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: words, stream: false } });
      assert.equal(failed.status, 502);
    }
    const accepted = await chat.send(words);
    assert.equal(chat.archive.getTurns(chat.id).length, 1);
    const pin = chat.archive.lastPrompt(chat.id, "harness");
    assert.deepEqual(pin.cuts.map(c => c[1]), [0]);
    const items = body => body.input || body.messages;
    const sent = items(accepted);
    const repeated = list => list.filter(item => item.role === "user" && JSON.stringify(item).includes(words)).length;
    assert.equal(repeated(sent), 2 + Number(failsAgain));
    await chat.restart();
    const continued = items(await chat.send("another task"));
    assert.equal(repeated(continued), repeated(sent));
    assert.equal(continued.filter(m => m.role === "assistant" && JSON.stringify(m).includes("[this turn failed")).length, 1 + Number(failsAgain));
    assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
  });
});

for (const edge of ["tool-start", "tool-end", "failure"]) for (const effort of [false, true])
test("the last accepted request covers its answer after " + edge + (effort ? " with in-place effort" : ""), () => wireChat({
  strict: true, model: effort ? "claude-fable-5-2" : "brain-model",
  answer(body, n) {
    if (n === 2) return signed(body, use("read1"));
    if (edge === "failure" && n === 3)
      return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not continue" } } };
    return signed(body, text());
  },
}, async chat => {
  const patch = level => effort ? { settingsPatch: { model: { effort: level } }, sendAsIs: true } : {};
  await chat.send("first", patch("low"));
  const { events, runs } = chat.app.app;
  let stopped = false;
  const off = events.subscribe("*", (e, { topic }) => {
    if (edge !== "failure" && e.type === edge && e.id === "read1" && topic.startsWith("run:"))
      stopped = runs.steer(topic.slice(4), { kind: "stop" }).ok;
  });
  try {
    const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "read", ...patch("high") } });
    assert.equal(r.status, edge === "failure" ? 502 : 200);
    assert.equal(stopped, edge !== "failure");
  } finally { off(); }
  const before = chat.rounds[1];
  const at = before.messages.length;
  assert.equal(before.messages.filter(m => m.role === "system").length, Number(effort));
  assert.equal(chat.archive.lastPrompt(chat.id, "harness").messages.length, at);
  const ids = [chat.id];
  const fork = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 2 } });
  if (edge === "failure") {
    assert.equal(fork.status, 409);
    assert.match((await fork.json()).error, /fork at a finished turn/);
    if (effort) await chat.restart();
  } else {
    assert.equal(fork.status, 200, await fork.clone().text());
    ids.push((await fork.json()).chainId);
  }
  for (const id of ids) {
    if (id !== chat.id) await chat.restart();
    const start = chat.rounds.length;
    const r = await chat.app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: false, content: "continue", ...patch("medium") } });
    assert.equal(r.status, 200, await r.clone().text());
    const sent = chat.rounds[start];
    assert.ok(sent.messages[at].content.some(b => b.type === "tool_use" && b.id === "read1"));
    assert.ok(thoughts(sent).includes(at), "the tool call's reasoning survives");
    assert.equal(invalidAt(sent), -1);
    assert.equal(rewrites(chat).length, 0);
  }
}));

function inPlace(cfg, source, listed) {
  if (source === "model row") cfg.upstreams[0].pricing["claude-fable-5-2"].efforts = listed ? ["low", "high"] : [];
  else cfg.rules = { ...cfg.rules, effort: { ...cfg.rules?.effort, inPlaceModels: listed ? "^claude-fable" : "^never$" } };
}

for (const listed of [true, false]) for (const edge of ["failed", "stop", "finished", "summary", "stop before summary"])
test("hidden reasoning moves with an effort entry " + (listed ? "removed" : "inserted") + " after " + edge, () => wireChat({
  model: "claude-fable-5-2", strict: true, settings: { model: { thinking: { keepInHistory: false } } },
  configure: cfg => inPlace(cfg, "rule", listed),
  answer(body, n) {
    if (edge === "stop before summary" && n === 1) return signed(body, use("read0"));
    if (n === (edge === "stop before summary" ? 3 : 2)) return signed(body, use("read1"));
    if (n === 3 && edge === "failed") return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Failed later" } } };
    return signed(body, text());
  },
}, async chat => {
  await chat.send("first", { settingsPatch: { model: { effort: "low" } }, sendAsIs: true });
  const { events, runs } = chat.app.app;
  let stopped = false;
  const off = events.subscribe("*", (e, { topic }) => {
    if (edge.startsWith("stop") && e.type === "tool-start" && e.id === "read1" && topic.startsWith("run:"))
      stopped = runs.steer(topic.slice(4), { kind: "stop" }).ok;
  });
  try {
    const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: {
      stream: false, content: "second", settingsPatch: { model: { effort: "high" } }, sendAsIs: true,
    } });
    assert.equal(r.status, edge === "failed" ? 502 : 200);
    assert.equal(stopped, edge.startsWith("stop"));
  } finally { off(); }
  if (edge.endsWith("summary"))
    chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: "Earlier work", kind: "autofit", method: "summary", window: "harness" });
  const fork = edge === "failed" ? null : await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 2 } });
  if (fork) assert.equal(fork.status, 200);
  const { config } = await (await chat.app.api("/api/state")).json();
  inPlace(config, "rule", !listed);
  assert.equal((await chat.app.api("/api/config", { method: "PUT", body: config })).status, 200);
  for (const chain of [chat.id, ...(fork ? [(await fork.json()).chainId] : [])]) {
    const before = rewrites(chat).length;
    const r = await chat.app.api("/api/sessions/" + chain + "/turns", { method: "POST", body: { stream: false, content: "third" } });
    assert.equal(r.status, 200);
    const sent = chat.rounds.at(-1);
    const at = sent.messages.findIndex(m => m.content?.some?.(b => b.id === "read1"));
    assert.equal(at, 3 + Number(!listed));
    assert.deepEqual(thoughts(sent), []);
    const rows = rewrites(chat).slice(before).filter(w => w.removed);
    assert.deepEqual(rows.map(w => [w.event, w.removed, w.changed]), [["thinking off", 1, "messages." + at + ".content.0"]]);
  }
}));

for (const source of ["rule", "model row"]) for (const edge of ["stop", "failure", "pause"]) for (const listed of [false, true])
test(source + " change, effort entry " + (listed ? "removed" : "inserted") + " before an answer after " + edge, () => wireChat({
  strict: true, model: "claude-fable-5-2",
  configure: cfg => inPlace(cfg, source, listed),
  answer(body, n) {
    if (n === 1) return signed(body, use("read0"));
    if (n === 3) return signed(body, edge === "pause" ? use("ask", "ask", { question: "Continue?" }) : use("read1"));
    if (n === 4 && edge === "failure")
      return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not continue" } } };
    return signed(body, text());
  },
}, async chat => {
  const level = effort => ({ settingsPatch: { model: { effort } }, sendAsIs: true });
  await chat.send("first", level("low"));
  const { events, runs } = chat.app.app;
  let stopped = false;
  const off = events.subscribe("*", (e, { topic }) => {
    if (edge === "stop" && e.type === "tool-start" && e.id === "read1" && topic.startsWith("run:"))
      stopped = runs.steer(topic.slice(4), { kind: "stop" }).ok;
  });
  try {
    const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "check", ...level("high") } });
    assert.equal(r.status, edge === "failure" ? 502 : 200);
    assert.equal(stopped, edge === "stop");
  } finally { off(); }
  if (edge === "pause") assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, "ask");
  const before = chat.rounds[2];
  assert.deepEqual(thoughts(before), [1]);
  assert.equal(before.messages.length, 5 + Number(listed));
  assert.equal(chat.archive.lastPrompt(chat.id, "harness").messages.length, before.messages.length);
  const { config } = await (await chat.app.api("/api/state")).json();
  inPlace(config, source, !listed);
  const put = await chat.app.api("/api/config", { method: "PUT", body: config });
  assert.equal(put.status, 200);
  const sent = await chat.send("yes");
  assert.equal(sent.messages[5 + Number(!listed)].role, "assistant");
  assert.deepEqual(thoughts(sent), [1]);
  assert.ok(sent.messages[4].content.some(b => b.cache_control));
  assert.ok(ticks(chat).at(-1).promptChecks[0].changes.some(c => c.event === "rules" && c.at === "messages.5"));
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["rules", 1, "messages.5"]]);
  await chat.send("next");
  assert.equal(rewrites(chat).length, 1);
}));

for (const edge of ["tool-start", "tool-end", "failure"]) for (const reads of [1, 2])
test("the setting counts hidden tool reasoning once after " + edge + " at read " + reads, () => wireChat({
  strict: true, settings: { model: { thinking: { keepInHistory: false } } },
  answer(body, n) {
    if (n === 1 && edge === "failure") return reply([text("Checking"), { type: "redacted_thinking", data: "sealed" }, use("read1")], "tool_use");
    if (n <= reads) return signed(body, use("read" + n));
    if (edge === "failure" && n === reads + 1)
      return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not continue" } } };
    return signed(body, text());
  },
}, async chat => {
  const { events, runs } = chat.app.app;
  let stopped = false;
  const off = events.subscribe("*", (e, { topic }) => {
    if (edge !== "failure" && e.type === edge && e.id === "read" + reads && topic.startsWith("run:"))
      stopped = runs.steer(topic.slice(4), { kind: "stop" }).ok;
  });
  try {
    const r = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "read" } });
    assert.equal(r.status, edge === "failure" ? 502 : 200);
    assert.equal(stopped, edge !== "failure");
  } finally { off(); }
  let child;
  if (stopped) {
    const fork = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 1 } });
    assert.equal(fork.status, 200, await fork.clone().text());
    child = (await fork.json()).chainId;
  }
  await chat.restart();
  const sent = await chat.send("continue");
  assert.deepEqual(thoughts(sent), []);
  assert.ok(!sent.messages.some(m => m.content?.some?.(b => b.type === "redacted_thinking")));
  assert.equal(sent.messages.filter(m => m.content?.some?.(b => b.type === "tool_use")).length, reads);
  await chat.send("one more turn");
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["thinking off", reads, edge === "failure" ? "messages.1.content.1" : "messages.1.content.0"]]);
  if (child) {
    const expected = rewrites(chat).map(r => [r.event, r.removed, r.changed]);
    await chat.restart();
    for (const content of ["continue", "one more turn"]) {
      const r = await chat.app.api("/api/sessions/" + child + "/turns", { method: "POST", body: { stream: false, content } });
      assert.equal(r.status, 200, await r.clone().text());
      assert.deepEqual(thoughts(chat.rounds.at(-1)), []);
    }
    assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), expected);
  }
}));

test("a partial reply without a tool still counts reasoning hidden after the next request fails", () => wireChat({
  strict: true, settings: { model: { thinking: { keepInHistory: false } } },
  answer(body, n) {
    if (n === 1) {
      const partial = signed(body, text("First part"));
      partial.json.stop_reason = "max_tokens";
      return partial;
    }
    if (n === 2) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not continue" } } };
    return signed(body, text());
  },
}, async chat => {
  const failed = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "start" } });
  assert.equal(failed.status, 502);
  assert.deepEqual(thoughts(chat.rounds[1]), [1]);
  await chat.restart();
  const next = await chat.send("continue");
  assert.deepEqual(thoughts(next), []);
  assert.ok(next.messages[1].content.some(b => b.text === "First part"));
  await chat.send("later");
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["thinking off", 1, "messages.1.content.0"]]);
}));

for (const model of ["brain-model", "claude-fable-5-2"]) for (const pause of [false, true])
test("an exact route survives the first effort choice on " + model + (pause ? " at a question" : ""), () => wireChat({
  strict: true, model,
  configure(cfg) {
    cfg.upstreams.push({ ...cfg.upstreams[0], id: "other", name: "other" });
    cfg.routes = [
      { match: model, upstream: "m", upstreamModel: model, enabled: true },
      { match: "*", upstream: pause ? "other" : "m", upstreamModel: "{model}", enabled: true },
    ];
  },
  answer: (body, n) => signed(body, n === 1 ? use("first") : pause && (n === 2 || n === 4) ? use("ask" + n, "ask", { question: "Proceed?" }) : text()),
}, async chat => {
  await chat.send("first");
  if (pause) {
    assert.equal(chat.archive.getChain(chat.id).meta.paused?.upstream, "m");
    await chat.restart();
  }
  const level = effort => ({ settingsPatch: { model: { effort } }, sendAsIs: true });
  const low = await chat.send("yes", level("low"));
  const high = await chat.send("change", level("high"));
  if (pause) assert.equal(chat.archive.getChain(chat.id).meta.paused?.upstream, "m");
  const unset = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { unset: ["model.effort"] } });
  assert.equal(unset.status, 200);
  const off = await chat.send("default", { sendAsIs: true });
  for (const sent of [low, high, off]) {
    assert.equal(sent.model, model);
    assert.ok(thoughts(sent).includes(1));
    assert.equal(invalidAt(sent), -1);
  }
  assert.ok(ticks(chat).every(r => r.upstream === "m"));
  assert.deepEqual(rewrites(chat), []);
}));

test("an operator narrowing the levels on the model row explains the clamped effort", () => wireChat({
  strict: true, answer: (body, n) => signed(body, n === 1 ? use("read") : text()),
}, async chat => {
  const first = await chat.send("first", { settingsPatch: { model: { effort: "high" } }, sendAsIs: true });
  assert.equal(first.output_config.effort, "high");
  const { config } = await (await chat.app.api("/api/state")).json();
  config.upstreams[0].pricing["brain-model"].efforts = ["low", "medium"];
  assert.equal((await chat.app.api("/api/config", { method: "PUT", body: config })).status, 200);
  const next = await chat.send("next", { sendAsIs: true });
  assert.equal(next.output_config.effort, "medium");
  assert.deepEqual(thoughts(next), [1]);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["rules", 0, "output_config.effort"]]);
}));

test("an operator stripping and restoring the system prompt accounts for the changed prefix", () => wireChat({
  strict: true, answer: (body, n) => signed(body, n === 1 ? use("read") : text()),
}, async chat => {
  const before = await chat.send("one");
  assert.ok(before.system?.length);
  const change = async strip => {
    const { config } = await (await chat.app.api("/api/state")).json();
    config.upstreams[0].rules = { params: { stripRules: [{ match: "^brain-", strip }] } };
    assert.equal((await chat.app.api("/api/config", { method: "PUT", body: config })).status, 200);
  };
  await change(["system"]);
  const stripped = await chat.send("two");
  assert.equal(stripped.system, undefined);
  assert.deepEqual(thoughts(stripped), []);
  await chat.send("three");
  await change([]);
  assert.ok((await chat.send("four")).system?.length);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["rules", 1, "system.0"], ["rules", 0, "system.0"]]);
}));

for (const model of ["brain-model", "claude-sonnet-5-5", "claude-fable-5-2"])
test("operator rules explain only the changes they make on " + model, () => wireChat({
  model, strict: true,
  answer: (body, n) => signed(body, n === 1 || n === 3 ? use("read" + n) : text()),
}, async chat => {
  const change = async mode => {
    const { config } = await (await chat.app.api("/api/state")).json();
    const result = await chat.app.api("/api/config", { method: "PUT", body: {
      ...config, rules: { ...config.rules, thinking: { ...config.rules.thinking, mode } },
    } });
    assert.equal(result.status, 200);
  };
  const level = effort => ({ settingsPatch: { model: { effort } }, sendAsIs: true });
  await chat.send("first", level("low"));
  await chat.send("second", level("high"));
  const before = chat.rounds.at(-1);
  const inPlace = model !== "brain-model";
  const affected = model !== "claude-fable-5-2";
  const shifted = inPlace && affected;
  assert.deepEqual(thoughts(before), [1, inPlace ? 6 : 5]);
  assert.equal(before.output_config.effort, inPlace ? "low" : "high");
  await chat.restart();
  await change("disabled");
  const disabled = await chat.send("third");
  assert.equal(disabled.thinking?.type, shifted ? "between_tools" : affected ? "disabled" : undefined);
  assert.equal(disabled.output_config.effort, shifted ? "high" : before.output_config.effort);
  assert.deepEqual(thoughts(disabled), shifted ? [1] : thoughts(before));
  assert.equal(invalidAt(disabled), -1);
  const changes = () => ticks(chat).at(-1).promptChecks[0].changes;
  const at = shifted ? "output_config.effort" : "thinking";
  assert.deepEqual(changes().map(c => c.event), Array(shifted ? 5 : Number(affected)).fill("rules"));
  if (shifted) assert.equal(changes()[0].at, at);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), affected ? [["rules", Number(shifted), shifted ? "messages.5" : at]] : []);
  await change("client");
  const restored = await chat.send("fourth");
  assert.deepEqual(restored.thinking, before.thinking);
  assert.equal(restored.output_config.effort, before.output_config.effort);
  assert.deepEqual(thoughts(restored), thoughts(disabled));
  assert.deepEqual(rewrites(chat).slice(Number(affected)).map(r => [r.event, r.removed, r.changed]), affected ? [["rules", 0, at]] : []);
  await chat.send("fifth");
  assert.deepEqual(changes(), []);
}));

for (const fail of [false, true]) test("a worker's summary explains its next request" + (fail ? " after a failed attempt and restart" : ""), () => wireChat({
  strict: true,
  answer: (b, n) => {
    if (fail && n === 3) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not continue" } } };
    return signed(b, n === 1 ? use("before") : text(n === 2 ? "The report covers the file and the outcomes of the checks on the project. ".repeat(10700) : "Done."));
  },
}, async chat => {
  const first = chat.app.app.subagents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Inspect a.txt" });
  if (!first.ok) assert.fail(first.error);
  await first.done;
  assert.deepEqual(thoughts(chat.rounds[1]), [1]);
  const follow = async () => {
    const sent = chat.app.app.subagents.followUp(first.id, { prompt: "Check once more", chainId: chat.id, deliver: false });
    if (!sent.ok) assert.fail(sent.error);
    return (await sent.done).status;
  };
  if (fail) {
    assert.equal(await follow(), "failed");
    assert.equal(ticks(chat).at(-1).promptChecks[0].unexplained, 0);
    assert.deepEqual(rewrites(chat), []);
    await chat.restart();
  }
  assert.equal(await follow(), "done");
  const body = chat.rounds.at(-1);
  assert.equal(body.messages.length, 3);
  assert.ok(body.messages[0].content.some(b => b.cache_control));
  assert.equal(invalidAt(body), -1);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.from, r.changed]), [["compaction", 1, 0, "messages.0.content.0"]]);
  assert.equal(await follow(), "done");
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
  assert.equal(rewrites(chat).length, 1);
}));

test("a worker shows revised instructions once even without earlier reasoning", () => wireChat({
  strict: true, answer: () => reply([text()]),
}, async chat => {
  const worker = chat.app.app.subagents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Review the notes" });
  if (!worker.ok) assert.fail(worker.error);
  await worker.done;
  assert.deepEqual(thoughts(chat.rounds[0]), []);
  writeFileSync(join(chat.root, "AGENTS.md"), "Check the file names in the report.");
  await chat.restart();
  for (const message of ["Check again", "One more check"]) {
    const next = chat.app.app.subagents.followUp(worker.id, { prompt: message, chainId: chat.id, deliver: false });
    if (!next.ok) assert.fail(next.error);
    assert.equal((await next.done).status, "done");
    assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed, r.changed]), [["worker", 0, "system.0"]]);
  }
  assert.equal(ticks(chat).at(-1).promptChecks[0].changed, 0);
}));

for (const restart of [false, true])
test("a worker whose first request failed expects no earlier reply" + (restart ? " after restart" : ""), () => wireChat({
  strict: true,
  answer: (body, n) => n === 1
    ? { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not start" } } }
    : signed(body, n === 2 ? use("check") : text()),
}, async chat => {
  const first = chat.app.app.subagents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Read a.txt" });
  if (!first.ok) assert.fail(first.error);
  assert.equal((await first.done).status, "failed");
  assert.equal(chat.rounds.length, 1);
  const saved = chat.archive.getChain(chat.id).meta.subagentThreads.find(t => t.id === first.id);
  assert.ok(saved.convoHash);
  assert.equal(saved.promptAccepted, false);
  if (restart) await chat.restart();
  const follow = async () => {
    const next = chat.app.app.subagents.followUp(first.id, { prompt: "Try again", chainId: chat.id, deliver: false });
    if (!next.ok) assert.fail(next.error);
    assert.equal((await next.done).status, "done");
    assert.deepEqual(rewrites(chat), []);
  };
  await follow();
  assert.equal(chat.rounds.length, 3);
  assert.equal(ticks(chat).at(-2).promptChecks[0].previous, null);
  if (restart) await chat.restart();
  await follow();
  assert.ok(ticks(chat).at(-1).promptChecks[0].previous);
  assert.deepEqual(thoughts(chat.rounds[3]), thoughts(chat.rounds[2]));
}));

test("a worker that did get a reply notices a missing request after a restart", () => wireChat({
  strict: true, answer: (body, n) => signed(body, n === 1 ? use("check") : text()),
}, async chat => {
  const first = chat.app.app.subagents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Read a.txt" });
  if (!first.ok) assert.fail(first.error);
  assert.equal((await first.done).status, "done");
  const threads = chat.archive.getChain(chat.id).meta.subagentThreads;
  const worker = threads.find(t => t.id === first.id);
  assert.ok(worker.lastPromptHash);
  delete worker.lastPromptHash;
  chat.archive.mergeMeta(chat.id, { subagentThreads: threads });
  await chat.restart();
  const follow = chat.app.app.subagents.followUp(first.id, { prompt: "Check again", chainId: chat.id, deliver: false });
  if (!follow.ok) assert.fail(follow.error);
  assert.equal((await follow.done).status, "done");
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed]), [["history missing", 1]]);
  assert.deepEqual(thoughts(chat.rounds[2]), []);
}));

for (const state of ["current", "changed", "upgrade", "history missing"]) test("a saved worker checks its summary before its first follow-up: " + state, () => wireChat({
  strict: true,
  configure: cfg => { cfg.agentLoop.subagents = { lineMost: 44_000 }; },
  answer: (body, n) => signed(body, n === 1 ? use("inspect") : text(n === 2 ? "The report covers the file and the outcomes of the checks on the project. ".repeat(3200) : "Done.")),
}, async chat => {
  const first = chat.app.app.subagents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Review a.txt" });
  if (!first.ok) assert.fail(first.error);
  assert.equal((await first.done).status, "done");
  assert.deepEqual(thoughts(chat.rounds[1]), [1]);
  if (state !== "current") writeFileSync(join(chat.root, "AGENTS.md"), "Review the parser first.");
  if (state === "upgrade") await upgradeWorker(chat, chat.id, first.id);
  else {
    if (state === "history missing") {
      const threads = chat.archive.getChain(chat.id).meta.subagentThreads;
      delete threads.find(t => t.id === first.id).lastPromptHash;
      chat.archive.mergeMeta(chat.id, { subagentThreads: threads });
    }
    await chat.restart();
  }
  const follow = async () => {
    const next = chat.app.app.subagents.followUp(first.id, { prompt: "Check again", chainId: chat.id, deliver: false });
    if (!next.ok) assert.fail(next.error);
    assert.equal((await next.done).status, "done");
  };
  await follow();
  const forks = chat.app.app.usage.records.filter(r => r.forkFor);
  assert.deepEqual(forks.map(r => r.status), ["ok"]);
  assert.equal(forks[0].promptChecks?.[0]?.unexplained, 0);
  assert.equal(chat.rounds.length, 4);
  assert.deepEqual(thoughts(chat.rounds[2]), state === "current" ? [1] : []);
  assert.equal(chat.rounds[2].messages.length, 5);
  assert.equal(chat.rounds[3].messages.length, 3);
  assert.equal(rewrites(chat).reduce((n, r) => n + r.removed, 0), 1);
  assert.ok(rewrites(chat).some(r => r.event === "compaction"));
  await chat.restart();
  await follow();
  assert.deepEqual(rewrites(chat), []);
}));

for (const change of [true, false]) test("a saved worker's first request after upgrade" + (change ? " with new instructions" : " with the same instructions"), () => wireChat({
  strict: true, answer: (body, n) => signed(body, n === 1 || n === 3 ? use("read-" + n) : text()),
}, async chat => {
  const first = chat.app.app.subagents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Read a.txt" });
  if (!first.ok) assert.fail(first.error);
  assert.equal((await first.done).status, "done");
  assert.deepEqual(thoughts(chat.rounds[1]), [1]);
  if (change) writeFileSync(join(chat.root, "AGENTS.md"), "Review the parser first.");
  await upgradeWorker(chat, chat.id, first.id);
  const follow = async () => {
    const next = chat.app.app.subagents.followUp(first.id, { prompt: "Review again", chainId: chat.id, deliver: false });
    if (!next.ok) assert.fail(next.error);
    assert.equal((await next.done).status, "done");
  };
  await follow();
  assert.equal(ticks(chat).length, 2, "one attempt per round");
  assert.equal(chat.rounds.length, 4);
  assert.equal(JSON.stringify(chat.rounds[2].system) !== JSON.stringify(chat.rounds[1].system), change);
  assert.equal(chat.rounds[2].messages.length, 5);
  assert.deepEqual(thoughts(chat.rounds[2]), []);
  assert.deepEqual(thoughts(chat.rounds[3]), [5]);
  assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed]), [["upgrade", 1]]);
  await chat.restart();
  await follow();
  assert.equal(chat.rounds.length, 5);
  assert.deepEqual(thoughts(chat.rounds[4]), [5]);
  assert.deepEqual(rewrites(chat), []);
}));

for (const earlier of ["upgrade", "history missing"]) test("a rejected first follow-up keeps its pending " + earlier + " count across restarts", () => wireChat({
  strict: true, answer: (body, n) => n === 3 || n === 4
    ? { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not continue" } } }
    : signed(body, n === 1 ? use("check") : text()),
}, async chat => {
  const first = chat.app.app.subagents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Read a.txt" });
  if (!first.ok) assert.fail(first.error);
  assert.equal((await first.done).status, "done");
  writeFileSync(join(chat.root, "AGENTS.md"), "Review the parser first.");
  if (earlier === "upgrade") await upgradeWorker(chat, chat.id, first.id);
  else {
    const threads = chat.archive.getChain(chat.id).meta.subagentThreads;
    threads.find(t => t.id === first.id).lastPromptHash = "f".repeat(64);
    chat.archive.mergeMeta(chat.id, { subagentThreads: threads });
    await chat.restart();
  }
  for (const [i, status] of ["failed", "failed", "done", "done"].entries()) {
    const next = chat.app.app.subagents.followUp(first.id, { prompt: "Try again", chainId: chat.id, deliver: false });
    if (!next.ok) assert.fail(next.error);
    assert.equal((await next.done).status, status);
    assert.equal(chat.rounds.length, i + 3);
    assert.deepEqual(thoughts(chat.rounds.at(-1)), []);
    assert.deepEqual(rewrites(chat).map(r => [r.event, r.removed]), i === 2 ? [[earlier, 1]] : []);
    await chat.restart();
  }
}));

for (const restart of [false, true]) for (const change of [false, true])
test("a continued worker checks its own previous request" + (change ? " after the instructions change" : "") + (restart ? " across restart" : ""), () => wireChat({
  strict: true,
  answer: (body, n) => signed(body, n === 1 ? use("read") : text()),
}, async chat => {
  const registry = chat.app.app.subagents;
  const first = registry.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Read a.txt" });
  if (!first.ok) assert.fail(first.error);
  await first.done;
  assert.equal(chat.rounds.length, 2);
  const before = chat.rounds[1];
  assert.deepEqual(thoughts(before), [1]);
  if (change) writeFileSync(join(chat.root, "AGENTS.md"), "Use short file references in the review.");
  if (restart) await chat.restart();
  const follow = () => chat.app.app.subagents.followUp(first.id, { prompt: "Check the result again", chainId: chat.id, deliver: false });
  const later = follow();
  if (!later.ok) assert.fail(later.error);
  await later.done;
  assert.equal(chat.rounds.length, 3);
  const after = chat.rounds[2];
  assert.equal(JSON.stringify(after.system) !== JSON.stringify(before.system), change);
  assert.equal(invalidAt(after), -1);
  assert.deepEqual(thoughts(after), change ? [] : [1]);
  assert.deepEqual(rewrites(chat).map(r => r.event), change ? ["worker"] : []);
  assert.equal(chat.archive.lastPrompt(chat.id, "harness") ?? null, null);
  const again = follow();
  if (!again.ok) assert.fail(again.error);
  await again.done;
  assert.equal(chat.rounds.length, 4);
  assert.deepEqual(thoughts(chat.rounds[3]), change ? [] : [1]);
}));

test("a switch that preserves the prompt cannot clear an earlier pending update", () => {
  const history = requestHistory({ parent: {} });
  history.prefixChanged("update");
  history.prefixChanged("");
  const body = { messages: [
    { role: "user", content: "start" },
    { role: "assistant", content: [{ type: "thinking", thinking: "one", signature: "previous" }, text()] },
  ] };
  history.sending(body)({ id: "attempt" }, body, "anthropic", JSON.stringify(body));
  assert.deepEqual(thoughts(body), []);
  assert.deepEqual(history.accepted("attempt").map(r => [r.event, r.removed]), [["update", 1]]);
});

test("a summary that shifts the retained turns still reports the reasoning they leave out", () => wireChat({
  strict: true, settings: { model: { thinking: { keepInHistory: false } } },
  answer: (body, n) => signed(body, n === 1 || n === 3 ? use("read" + n) : text()),
}, async chat => {
  await chat.send("one");
  const before = await chat.send("two");
  assert.deepEqual(thoughts(before), [5]);
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: "Earlier work", kind: "autofit", method: "summary", window: "harness" });
  const after = await chat.send("three");
  assert.deepEqual(thoughts(after), []);
  const at = after.messages.findIndex(m => m.content?.some?.(b => b.id === "read3"));
  assert.ok(at >= 0 && at !== 5);
  const last = chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf);
  assert.deepEqual(last.promptRewrites?.map(r => [r.event, r.removed, r.changed]), [["thinking off", 1, "messages." + at + ".content.0"]]);
  assert.deepEqual(chat.archive.lastPrompt(chat.id, "harness").omitted.map(o => o.at), [at]);
}));

test("turning reasoning back on after adoption preserves the later accepted tool round", () => wireChat({
  strict: true,
  settings: { model: { thinking: { keepInHistory: false } } },
  answer: (b, n) => signed(b, n === 1 || n === 3 ? use("read" + n) : text()),
}, async chat => {
  const { archive, id } = chat;
  await chat.send("first");
  archive.db.prepare("DELETE FROM last_prompts WHERE chain_id = ?").run(id);
  archive.mergeMeta(id, { loopPrefix: undefined, openingUpgrade: undefined });
  for (const t of archive.getTurns(id)) archive.mergeTurnMeta(t.id, { opening: undefined });
  await chat.restart();
  const baseline = await chat.send("second");
  assert.deepEqual(thoughts(baseline), [5]);
  const next = await chat.send("third", { settingsPatch: { model: { thinking: { keepInHistory: true } } }, sendAsIs: true });
  assert.deepEqual(thoughts(next), [5]);
  assert.equal(invalidAt(next), -1);
  assert.ok(ticks(chat).every(r => r.promptChecks.every(c => !c.unexplained)));
}));

for (const restart of [false, true]) test("a question answered on another model retires the previous model's reasoning" + (restart ? " after restart" : ""), () => wireChat({
  strict: true,
  answer: (b, n) => signed(b, n === 1 ? use("read") : n === 3 ? use("ask", "ask", { question: "Which approach?" }) : text()),
}, async chat => {
  await chat.send("read");
  const paused = await chat.send("ask");
  assert.deepEqual(thoughts(paused), [1]);
  assert.equal(chat.archive.getChain(chat.id).meta.paused.kind, "ask");
  if (restart) await chat.restart();
  const resumed = await chat.send("first", { settingsPatch: { model: { name: "brain-other" } }, sendAsIs: true });
  assert.equal(resumed.model, "brain-other");
  assert.deepEqual(thoughts(resumed), []);
  const pin = chat.archive.lastPrompt(chat.id, "harness");
  const next = await chat.send("check");
  assert.equal(invalidAt(next), -1);
  assert.ok(!thoughts(next).some(i => i < resumed.messages.length));
  assert.ok(rewrites(chat).some(r => r.event === "destination" && r.removed >= 1), "model change was recorded");
  assert.ok(pin.omitted?.length >= 2, "the question's own reasoning was retired too");
}));

for (const event of ["remote access", "update", "compaction"])
test("a model switch keeps the first changed address for " + event, () => wireChat({
  strict: true, answer: (body, n) => signed(body, n === 1 || n === 3 ? use("read" + n) : text()),
}, async chat => {
  await chat.send("first");
  await chat.send("second");
  const { loopPrefix } = chat.archive.getChain(chat.id).meta;
  if (event === "compaction") {
    chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: "Earlier work", kind: "manual", method: "summary", window: "harness" });
  } else {
    const change = event === "update" ? { build: "older" } : { remoteAccess: "fenced" };
    chat.archive.mergeMeta(chat.id, { loopPrefix: { ...loopPrefix, ...change } });
  }
  const sent = await chat.send("on another model", {
    settingsPatch: { model: { name: "brain-other" }, loop: { tools: { bash: false } } }, sendAsIs: true,
  });
  assert.equal(sent.model, "brain-other");
  assert.deepEqual(thoughts(sent), []);
  const check = ticks(chat).at(-1).promptChecks[0];
  const first = check.changes.find(c => c.at.startsWith("tools."));
  assert.ok(first);
  const rows = rewrites(chat);
  assert.deepEqual(rows.map(r => [r.event, r.changed]), [[event, first.at]]);
  assert.ok(rows[0].removed > 0);
}));

test("a compaction while a question waits retires reasoning from the reply that asked", () => wireChat({
  strict: true,
  answer: (b, n) => signed(b, n === 1 ? use("read") : n === 3 ? use("ask", "ask", { question: "Which approach?" }) : text()),
}, async chat => {
  await chat.send("read");
  await chat.send("ask");
  assert.equal(chat.archive.getChain(chat.id).meta.paused.kind, "ask");
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: "Earlier work", kind: "autofit", method: "summary", window: "harness" });
  const resumed = await chat.send("first", { sendAsIs: true });
  assert.deepEqual(thoughts(resumed), []);
  assert.ok(rewrites(chat).some(r => r.event === "compaction" && r.removed > 0));
  const ask = resumed.messages.findIndex(m => m.content?.some?.(b => b.type === "tool_use" && b.name === "ask"));
  assert.ok(ask >= 0);
  assert.equal(rewrites(chat).find(r => r.event === "compaction").from, ask, "only work from the paused question is unbound");
  const pin = chat.archive.lastPrompt(chat.id, "harness");
  assert.deepEqual(pin.omitted.map(o => o.at), [ask], "only the question remains after the read was summarized");
  assert.equal(pin.omitted[0].keys.length, 1);
  assert.equal(invalidAt(await chat.send("continue")), -1);
}));

for (const retrying of [true, false]) test("Stop while streaming preserves the " + (retrying ? "accepted retry" : "new prefix") + " and its omissions", async () => {
  const { feed, letGo } = upstreamControls();
  await wireChat({
    answer: (body, n) => {
      if (n === 1) return signed(body, use("one"));
      if (retrying && n === 3) return { status: 400, json: { type: "error", error: {
        type: "invalid_request_error", message: "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
      } } };
      if (n === (retrying ? 4 : 3)) return feed([...textOpen(), textDelta("Part of the answer")]);
      return signed(body, text());
    },
  }, async chat => {
    const { id, archive, rounds } = chat;
    await chat.send("first");
    const before = archive.getChain(id).meta.loopPrefix.hash;
    const post = (path, body = {}) => chat.app.api(chat.api + path, { method: "POST", body });
    try {
      const response = await post("/turns", { content: "continue", stream: true,
        ...(!retrying && { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true }),
      });
      assert.equal(response.status, 200);
      const reading = readEvents(response);
      await until(() => reading.ended || reading.events.some(e => e.data?.delta?.text?.includes("Part of")), "the retry started to answer");
      assert.equal(reading.ended, false);
      assert.equal((await (await post("/stop")).json()).stopped, "steered");
      await until(() => reading.ended, "the stopped turn finished");
    } finally { letGo(); }
    if (retrying) assert.deepEqual(thoughts(rounds[2]), [1]);
    assert.deepEqual(thoughts(rounds.at(-1)), []);
    const sent = rounds.at(-1);
    assert.equal(archive.getChain(id).meta.loopPrefix.hash === before, retrying);
    const accepted = archive.lastPrompt(id, "harness");
    const interrupted = ticks(chat).at(-1);
    await chat.restart();
    const next = await chat.send("continue");
    assert.deepEqual(thoughts(next), []);
    assert.equal(JSON.stringify(sent.tools) === JSON.stringify(next.tools), true);
    assert.equal(accepted.id, interrupted.id);
    assert.equal(accepted.omitted.length, 1);
    assert.equal(invalidAt(next), -1);
  });
});

// A stop after the provider began answering accepts the round; the stop's line closes it.
for (const round of [1, 2])
test("a worker stopped while it thought in round " + round + " takes its follow-up after the line that closed it", async () => {
  const { feed, letGo } = upstreamControls();
  await wireChat({
    strict: true,
    answer(body, n) {
      if (n < round) return signed(body, use("w" + n));
      if (n === round) return feed([messageStart("msg_w"), sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } }), thinkingDelta("weighing the file")]);
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    const agents = chat.app.app.subagents;
    let thought = false;
    const off = chat.app.app.events.subscribe("*", e => { if (e.type === "subagent-progress" && e.progress?.call?.thinking > 0) thought = true; });
    try {
      const sent = agents.launch({ origin: "agent", chainId: chat.id, worker: "reviewer", may: "read", cwd: chat.root, parentModel: "brain-model", deliver: false, prompt: "Review a.txt" });
      if (!sent.ok) assert.fail(sent.error);
      await until(() => thought, "the worker's thinking");
      assert.ok(agents.stop(sent.id).ok);
      assert.equal((await sent.done).status, "stopped");
      const follow = agents.followUp(sent.id, { chainId: chat.id, prompt: "continue", deliver: false });
      if (!follow.ok) assert.fail(follow.error);
      assert.equal((await follow.done).status, "done");
      const stopped = chat.rounds[round - 1].messages.length;
      assert.equal(chat.rounds[round].messages[stopped].role, "assistant", "the stop's line closes the stopped round");
    } finally { off(); letGo(); }
  });
});

// The turn's work rewritten to make room for a request its provider never accepted: the turn ends with the rewrite
// archived, and the request after it sends that work as the archive keeps it.
const roundsAsk = JSON.stringify(roundsForkInstruction(1).slice(0, 40)).slice(1, -1);
const refusedFor = (/** @type {string} */ message) => ({ status: 400, json: { type: "error", error: { type: "invalid_request_error", message } } });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
for (const variant of ["folded", "folded, unsigned", "cleared and folded", "folded, then stopped", "folded, then cut by a restart", "an image withdrawn", "folded, then declined"])
test("a turn whose work was " + variant + " for a request never accepted: the next turn sends what the archive keeps", async () => {
  const { hold, letGo } = upstreamControls();
  const held = hold(body => signed(body, text("Too late")));
  const cut = variant === "folded, then stopped" || variant === "folded, then cut by a restart";
  // Work with no reasoning in it: the fold alone explains the change.
  const said = (/** @type {any} */ body, /** @type {any[]} */ ...blocks) => variant === "folded, unsigned" ? reply(blocks, "tool_use") : signed(body, ...blocks);
  let step = 0;
  await wireChat({
    strict: true,
    answer(body, n) {
      if (JSON.stringify(body.messages.at(-1)).includes(roundsAsk)) return signed(body, text("<summary>Read the files.</summary>"));
      step++;
      const reads = variant === "cleared and folded" ? 6 : 1;
      if (step === 1) return variant === "an image withdrawn" ? signed(body, use("r1", "read", { path: "pic.png" })) : said(body, ...Array.from({ length: reads }, (_, i) => use("r1-" + i)));
      if (step === 2) return said(body, use("r2"));
      if (step === 3) return refusedFor(variant === "an image withdrawn" ? "This model does not support image input." : "prompt is too long: 250000 tokens > 200000 maximum");
      if (step === 4 && cut) return held.script(body);
      if (step === 4 && variant === "folded, then declined") return { json: { ...signed(body, text("declined")).json, stop_reason: "refusal" } };
      if (step === 4) return refusedFor("Controlled failure");
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    writeFileSync(join(chat.root, "a.txt"), "x".repeat(4000));
    writeFileSync(join(chat.root, "pic.png"), PNG);
    try {
      const sent = chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "work", stream: false } });
      // The page's Stop, or Filament's own stop, while the request sent again waits for its reply's first byte.
      if (variant === "folded, then stopped") {
        await held.arrived;
        assert.equal((await chat.app.api(chat.api + "/stop", { method: "POST", body: {} })).status, 200);
      }
      if (variant === "folded, then cut by a restart") {
        await held.arrived;
        await Promise.all([sent.catch(() => {}), chat.restart({ drainMs: 0 })]);
      } else assert.equal((await sent).status, variant === "folded, then stopped" ? 200 : 502);
    } finally { letGo(); }
    // The next start goes on with the turn the restart cut: its request sent again is the next one.
    const restarted = variant === "folded, then cut by a restart";
    if (restarted) await until(() => step === 5 && !chat.app.app.usage.records.some(r => r.status === "pending"), "the cut turn went on to its end");
    else {
      assert.equal(step, 4);
      await chat.send("continue");
    }
    // What the turn rewrote explains the change, as an accepted request of that turn would have carried it. A turn its
    // provider refused sends none of its work after (Filament's line stands for it): nothing of the rewrite rides.
    const { changes } = ticks(chat).at(-1).promptChecks[0];
    const event = variant === "an image withdrawn" ? "media" : variant === "folded, then declined" ? "declined" : "rounds";
    assert.ok(changes.length && changes.every(c => c.event === event), JSON.stringify(changes));
    const rows = chat.app.app.usage.records.filter(r => !r.agentOf && !r.forkFor).at(-1).promptRewrites || [];
    // A clear takes the round's reasoning before the fold: the row names the step that removed it.
    const expected = { "folded, unsigned": [], "cleared and folded": ["cleared"], "an image withdrawn": ["media"], "folded, then declined": [] }[variant] ?? ["rounds"];
    assert.deepEqual(rows.map(r => r.event), expected);
    if (restarted) await chat.send("continue");
  });
});

// An outside client's history is its own: a fold its loop made for a request never accepted, then its hang-up or the
// turn's failure, leaves nothing of the fold with the chat's request history, and its next request carries no row for it.
for (const end of ["hung up", "failed"])
test("an outside client's loop that folded, then " + end + ": nothing of the fold is kept for its next request", async () => {
  const { hold, letGo } = upstreamControls();
  const held = hold(body => signed(body, text("Too late")));
  let step = 0;
  await wireChat({
    answer(body, n) {
      if (JSON.stringify(body.messages.at(-1)).includes(roundsAsk)) return signed(body, text("<summary>Read the files.</summary>"));
      step++;
      if (step === 1) return signed(body, use("r1"));
      if (step === 2) return signed(body, use("r2"));
      if (step === 3) return refusedFor("prompt is too long: 250000 tokens > 200000 maximum");
      if (step === 4) return end === "hung up" ? held.script(body) : refusedFor("Controlled failure");
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    writeFileSync(join(chat.root, "a.txt"), "x".repeat(4000));
    const headers = { "x-filament-cwd": chat.root, "x-session-id": "outside-fold" };
    /** @param {any[]} messages @param {AbortSignal} [signal] */
    const ask = (messages, signal) => fetch(chat.app.url + "/v1/messages", {
      method: "POST", signal, headers: { "content-type": "application/json", ...headers, ...houseAuth() },
      body: JSON.stringify({ model: "agent/brain-model", max_tokens: 400, stream: true, messages }),
    });
    const hangUp = new AbortController();
    const sent = ask([{ role: "user", content: [text("work")] }], hangUp.signal).then(r => r.text()).catch(e => e.name);
    try {
      if (end === "hung up") {
        await held.arrived;
        hangUp.abort();
        assert.equal(await sent, "AbortError");
      } else await sent;
    } finally { letGo(); }
    const root = () => chat.app.app.usage.records.filter(r => r.clientSession === "outside-fold" && !r.agentOf && !r.forkFor).at(-1);
    await until(() => root()?.status !== "pending", "the turn ended");
    assert.equal(step, 4);
    await (await ask([{ role: "user", content: [text("work")] }, { role: "assistant", content: [text("(no reply)")] }, { role: "user", content: [text("continue")] }])).text();
    assert.deepEqual((root().promptRewrites || []).filter(r => ["rounds", "cleared", "media"].includes(r.event)), []);
  });
});

// The provider's refusal of images withdraws them from all the loop holds, an earlier turn's too. The archive keeps that
// turn as it was, and the next turn composes it again: only the rewrite of the turn's own work rides, its row counting it.
test("a turn that withdrew an earlier turn's image for a request never accepted: only its own work's rewrite rides", () => {
  let step = 0;
  return wireChat({
    strict: true,
    answer(body, n) {
      step++;
      if (step === 1) return signed(body, use("r0", "read", { path: "pic.png" }));
      if (step === 3) return signed(body, use("r1"));
      if (step === 4) return refusedFor("This model does not support image input.");
      if (step === 5) return refusedFor("Controlled failure");
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    writeFileSync(join(chat.root, "pic.png"), PNG);
    await chat.send("look");
    assert.equal((await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "work", stream: false } })).status, 502);
    assert.equal(step, 5);
    const images = (/** @type {any} */ body) => JSON.stringify(body.messages).split('"type":"image"').length - 1;
    assert.deepEqual([images(chat.rounds[3]), images(chat.rounds[4])], [1, 0], "the refusal withdrew the earlier turn's image");
    const next = await chat.send("continue");
    assert.equal(images(next), 1);
    assert.deepEqual(ticks(chat).at(-1).promptChecks[0].changes, []);
    // Nothing before the failed turn's message changed: the provider's cache is read up to it.
    const marked = next.messages.flatMap((/** @type {any} */ m, /** @type {number} */ i) => JSON.stringify(m).includes('"cache_control"') ? [i] : []);
    assert.equal(marked[0], chat.rounds[2].messages.length - 1, JSON.stringify(marked));
    const rows = chat.app.app.usage.records.filter(r => !r.agentOf && !r.forkFor).at(-1).promptRewrites || [];
    assert.deepEqual(rows.map(r => [r.event, r.removed]), [["media", 1]]);
  });
});

// A refused signature in the turn's own work, beside a rewrite never accepted: the archive keeps that work without the
// reasoning, and the refusal explains it in the next turn as it would have in an accepted request of this one.
test("a turn whose own round's signature was refused, its image withdrawn, before a request never accepted: the next turn sends what the archive keeps", () => {
  let step = 0;
  return wireChat({
    strict: true,
    answer(body, n) {
      step++;
      if (step === 1) return signed(body, use("r1", "read", { path: "pic.png" }));
      if (step === 2) return signed(body, use("r2"));
      if (step === 3) return refusedFor("This model does not support image input.");
      if (step === 4) return refusedFor("messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.");
      if (step === 5) return refusedFor("Controlled failure");
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    writeFileSync(join(chat.root, "pic.png"), PNG);
    assert.equal((await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "look", stream: false } })).status, 502);
    assert.equal(step, 5);
    await chat.send("continue");
    const { changes } = ticks(chat).at(-1).promptChecks[0];
    assert.deepEqual(changes.map(c => [c.at, c.event]), [["messages.1.content.0", "refusal"], ["messages.2.content.0", "media"]]);
    // The refusal is no rewrite of Filament's: as in an accepted request, it explains the change and adds no row.
    const rows = chat.app.app.usage.records.filter(r => !r.agentOf && !r.forkFor).at(-1).promptRewrites || [];
    assert.deepEqual(rows.map(r => r.event), ["media"]);
  });
});

// A message sent again after its turn failed: both tries are the turn's work, kept in order. The second try's fold
// writes the same opening line the first try's fold did, and that line is the second try's own.
test("a retyped message whose two tries each folded keeps both folds' lines: the next turn sends the tries as they went", () => {
  let step = 0;
  return wireChat({
    strict: true,
    answer(body, n) {
      if (JSON.stringify(body.messages.at(-1)).includes(roundsAsk)) return signed(body, text("<summary>Read the files.</summary>"));
      step++;
      if (step === 1 || step === 5) return signed(body, use("a" + step));
      if (step === 2 || step === 6) return signed(body, use("b" + step));
      if (step === 3 || step === 7) return refusedFor("prompt is too long: 250000 tokens > 200000 maximum");
      if (step === 4) return refusedFor("Controlled failure");
      if (step === 8) return signed(body, use("c" + step));
      return signed(body, text("Done " + n));
    },
  }, async chat => {
    writeFileSync(join(chat.root, "a.txt"), "x".repeat(4000));
    assert.equal((await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "work", stream: false } })).status, 502);
    await chat.send("work");
    assert.equal(step, 9);
    const [turn] = chat.archive.getTurns(chat.id);
    assert.equal(turn.meta.retyped?.length, 1);
    await chat.send("continue");
  });
});

// The developer's notes come as the replies end: the turn goes on with each, and its replies say the same words. A try
// that fails then is gone on with, its work put whole.
for (const fails of [false, true]) test("a turn whose replies repeat word for word keeps each" + (fails ? ", its failed try gone on with" : "") + ": the next turn sends them as they went", () => {
  let step = 0;
  const notes = ["and the docs", "and the tests"];
  const asked = notes.map(() => gate()), told = notes.map(() => gate());
  return wireChat({
    strict: true,
    async answer() {
      step++;
      if (step <= notes.length) {
        asked[step - 1].open();
        await told[step - 1].promise;
      }
      if (fails && step === 3) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not finish" } } };
      return reply([text("Done.")]);
    },
  }, async chat => {
    const sent = chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "work", stream: false } });
    for (const [i, words] of notes.entries()) {
      await asked[i].promise;
      const { runs } = await (await chat.app.api("/api/runs?kind=agent-turn")).json();
      const live = runs.find(x => x.status === "running");
      assert.equal((await chat.app.api("/api/runs/" + live.id + "/steer", { method: "POST", body: { kind: "note", text: words, from: "harness" } })).status, 200);
      told[i].open();
    }
    assert.equal((await sent).status, fails ? 502 : 200);
    if (fails) await chat.send("work", { continues: 1 });
    assert.equal(step, fails ? 4 : 3);
    const [turn] = chat.archive.getTurns(chat.id);
    assert.deepEqual([turn.work.length, turn.meta.retyped, turn.meta.failed], [4, undefined, undefined]);
    await chat.send("continue");
  });
});
