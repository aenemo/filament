// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chainKeyForConversationId, messageHash, memoryBlock } from "../src/services/memory/brain.js";
import { sha256 } from "../src/core/hash.js";
import { newGoal } from "../src/services/memory/goal.js";
import { openingsOf } from "../src/app/agent/openings.js";
import { LETTER_WAKE_LINE } from "../src/app/sessions/wake.js";
import { openedText } from "../src/app/agent/envelopes.js";
import { wireChat, text, use, signed, reply, plain, invalidAt, ticks } from "./helpers/loop-wire.js";
import { gate, until } from "./helpers/wait.js";
import { anthropicReply } from "./helpers/app.js";
import { estimateBodyTokens } from "../src/core/tokens.js";

const key = (words) => messageHash({ role: "user", content: [text(words)] });
const summarize = (archive, id, toTurn) => archive.addCompaction(id, { fromTurn: 1, toTurn, summaryText: "previous work", kind: "autofit", method: "summary", window: "harness" });

test("an outside client's shorter history never picks up a later copy's note on /v1/messages", () => wireChat({}, async ({ archive, app, root, rounds }) => {
  const session = "outside";
  const window = chainKeyForConversationId(session);
  const { id } = archive.chainForKey(window, { cwd: root, client: "node", model: "brain-model" });
  const words = "explain the database migrations";
  const h = key(words);
  archive.setBlock(id, h, "eighth only", 8, "turn");
  assert.ok(app.app.memory.brain);
  app.app.memory.brain.buildTurnBlock = async () => ({ text: "fresh lookup", count: 0, ids: [], tokens: 3 });
  const post = async messages => {
    const response = await app.post("/v1/messages", {
      model: "brain-model", max_tokens: 200, messages,
      tools: [{ name: "example", description: "test", input_schema: { type: "object" } }],
    }, { "x-filament-cwd": root, "x-session-id": session });
    assert.equal(response.status, 200, await response.text());
    return rounds.at(-1);
  };
  const opening = { role: "user", content: [text(words)] };
  const one = await post([opening]);
  assert.doesNotMatch(JSON.stringify(one.messages[0]), /eighth only/);
  assert.match(JSON.stringify(one.messages[0]), /fresh lookup/);
  const two = await post([opening, { role: "assistant", content: "ok" }, { role: "user", content: "next" }]);
  assert.deepEqual(plain(two.messages[0]), plain(one.messages[0]));
  assert.equal(archive.blocksFor(id)[h].nth, 8);
  assert.equal(archive.blocksFor(id)[h + "#turn1"].text, "fresh lookup");
  const copies = n => Array.from({ length: n * 2 - 1 }, (_, i) => i % 2 ? { role: "assistant", content: "ok" } : opening);
  const eight = await post(copies(8));
  assert.deepEqual(plain(eight.messages[0]), plain(one.messages[0]));
  assert.match(JSON.stringify(eight.messages.at(-1)), /eighth only/);
  assert.doesNotMatch(JSON.stringify(eight.messages.at(-1)), /fresh lookup/);
  assert.doesNotMatch(JSON.stringify(eight.messages.slice(1, -1)), /fresh lookup|eighth only/);
  const nine = await post(copies(9));
  assert.deepEqual(plain(nine.messages.at(-1)), plain(eight.messages.at(-1)));
  const ten = await post(copies(10));
  assert.deepEqual(ten.messages.slice(0, nine.messages.length).map(plain), nine.messages.map(plain));
}));

test("a non-composed loop keeps its prompt fingerprint under the client's own window", () => wireChat({}, async ({ archive, app, root }) => {
  const session = "outside-loop", window = chainKeyForConversationId(session);
  const { id } = archive.chainForKey(window, { cwd: root, client: "node", model: "agent/brain-model" });
  const response = await app.house("/v1/messages", {
    model: "agent/brain-model", max_tokens: 200, messages: [{ role: "user", content: "test window" }],
  }, { "x-filament-cwd": root, "x-session-id": session });
  assert.equal(response.status, 200, await response.text());
  assert.ok(archive.lastPrompt(id, window));
  assert.equal(archive.lastPrompt(id, "harness"), null);
}));

test("a third continue after compaction cannot inherit a note stored for the second", () => wireChat({}, async ({ archive, id, send }) => {
  await send("continue");
  await send("continue");
  archive.setBlock(id, key("continue"), "second only", 2, "turn");
  summarize(archive, id, 2);
  const sent = await send("continue");
  const next = await send("next question");
  const at = sent.messages.length - 1;
  assert.deepEqual(plain(next.messages[at]), plain(sent.messages[at]));
  assert.doesNotMatch(JSON.stringify(sent.messages[at]), /second only/);
}));

test("eight old wakes, a summary, then twenty rounds: the next person turn reads the same conversation", async () => {
  let work = 0;
  let awake = false;
  const refused = /** @type {number[]} */ ([]);
  await wireChat({
    strict: true,
    answer: (body) => {
      const at = invalidAt(body);
      if (at >= 0) {
        refused.push(at);
        return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "messages." + at + ".content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation." } } };
      }
      return awake && ++work < 20 ? signed(body, use("r" + work)) : signed(body, text());
    },
  }, async chat => {
    const { archive, id, rounds, send } = chat;
    for (let i = 0; i < 8; i++) await send(LETTER_WAKE_LINE);
    archive.setBlock(id, key(LETTER_WAKE_LINE), "previous wake only", 8, "turn");
    summarize(archive, id, 8);
    const from = rounds.length;
    awake = true;
    const last = await send(LETTER_WAKE_LINE);
    awake = false;
    const after = rounds.length;
    await send("next question");
    await send("once more");
    assert.equal(work, 20);
    assert.deepEqual(refused, []);
    assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
    assert.deepEqual(rounds[after].messages.slice(0, last.messages.length).map(plain), last.messages.map(plain));
    for (const b of rounds.slice(from)) assert.doesNotMatch(JSON.stringify(b.messages), /previous wake only/);
  });
});

test("after a restart the original turn keeps its own recall even when the words and memory repeat", () => wireChat({ strict: true }, async chat => {
  const { id, send } = chat;
  const content = "Second, the parser grammar";
  await send("Plan the parser");
  await chat.app.app.memory.store.remember({ content: "The parser grammar lives in grammar.peg and its lexer in lexer.js.", source: "fact", importance: 0.9, metadata: { kind: "fact" } });
  const sent = await send(content);
  const at = sent.messages.length - 1;
  assert.match(JSON.stringify(sent.messages[at]), /grammar\.peg/);
  chat.archive.setBlock(id, key(content), "new unrelated recall", 1, "turn");
  await chat.restart();
  const next = await send(content, { settingsPatch: { memory: { turnBlock: false } } });
  assert.deepEqual(plain(next.messages[at]), plain(sent.messages[at]));
  assert.doesNotMatch(JSON.stringify(next.messages.at(-1)), /new unrelated recall|grammar\.peg/);
}));

test("recall, a new goal and a mode line keep their order after a change of goal and a restart", () => wireChat({ strict: true }, async chat => {
  const { id, send } = chat;
  await send("Plan the parser");
  const goal = { ...newGoal("Finish the parser grammar and lexer", { now: Date.now() }), status: "active", acceptedAt: Date.now() };
  chat.app.app.memory.setGoal(id, goal);
  await chat.app.app.memory.store.remember({ content: "Parser grammar rules live in rules.peg.", source: "fact", importance: 0.9, metadata: { kind: "fact" } });
  const sent = await send("Second, the parser grammar", { settingsPatch: { loop: { permissions: "read-only" } } });
  const first = plain(sent.messages.at(-1));
  assert.equal(first.content.length, 4);
  assert.match(first.content[1].text, /rules\.peg/);
  assert.match(first.content[2].text, /Finish the parser grammar and lexer/);
  assert.match(first.content[3].text, /read.only/i);
  chat.app.app.memory.setGoal(id, { ...goal, text: "Finish the parser grammar and printer" });
  const next = await send("next step");
  assert.deepEqual(plain(next.messages[sent.messages.length - 1]), first);
  await chat.restart();
  const again = await send("after restart");
  assert.deepEqual(plain(again.messages[sent.messages.length - 1]), first);
}));

test("recall earned after moving a chat is restored on its next turn", () => wireChat({ strict: true }, async chat => {
  const { id, archive, send } = chat;
  await send("Plan the parser");
  const dest = join(chat.root, "other");
  mkdirSync(dest);
  const project = archive.ensureProject(dest).id;
  assert.equal(archive.moveChain(id, project).to, project);
  await chat.app.app.memory.store.remember({ content: "The parser grammar at the new project lives in moved.peg.", source: "fact", importance: 0.9, metadata: { kind: "fact" } });
  const sent = await send("Second, the parser grammar");
  assert.match(JSON.stringify(sent.messages.at(-1)), /moved\.peg/);
  const next = await send("what next");
  assert.deepEqual(plain(next.messages[sent.messages.length - 1]), plain(sent.messages.at(-1)));
}));

test("forking a moved chat keeps only the current project's recall, even after another fork", () => wireChat({ strict: true }, async chat => {
  const { id, archive, send } = chat;
  const brain = chat.app.app.memory.brain;
  assert.ok(brain);
  const build = brain.buildTurnBlock;
  const note = async words => {
    brain.buildTurnBlock = async () => ({ text: words, count: 1, ids: [], tokens: 3 });
    const sent = await send("continue the parser project");
    assert.ok(JSON.stringify(sent.messages.at(-1)).includes(words));
  };
  await note("old project only");
  const dest = join(chat.root, "dest");
  mkdirSync(dest);
  const newProject = archive.ensureProject(dest).id;
  assert.equal(archive.moveChain(id, newProject).to, newProject);
  await note("new project only");
  brain.buildTurnBlock = build;
  let fork = id;
  for (let i = 0; i < 2; i++) {
    const made = await chat.app.api("/api/sessions/" + fork + "/fork", { method: "POST", body: { atTurn: 2 } });
    assert.equal(made.status, 200);
    fork = (await made.json()).chainId;
    const next = await chat.app.api("/api/sessions/" + fork + "/turns", { method: "POST", body: { stream: false, content: "next" } });
    assert.equal(next.status, 200);
    const messages = chat.rounds.at(-1).messages;
    assert.doesNotMatch(JSON.stringify(messages), /old project only/);
    assert.match(JSON.stringify(messages[2]), /new project only/);
  }
}));

test("a missing attachment leaves a gap at its turn, never a fresh lookup for identical words", () => wireChat({ strict: true }, async chat => {
  const { archive, id, send } = chat;
  await send("first");
  await send("again");
  const lost = archive.getTurns(id)[1];
  archive.mergeTurnMeta(lost.id, { opening: { v: 1, memory: "0".repeat(64) } });
  archive.setBlock(id, key("again"), "not from this turn", 1, "turn");
  const next = await send("again");
  assert.doesNotMatch(JSON.stringify(next.messages), /not from this turn/);
  const parent = chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf);
  assert.deepEqual(parent?.historyGaps, [{ at: 2, turn: 2, part: "memory" }]);
  assert.match(parent.changes.join("\n"), /turn 2.*messages\.2/);
}));

test("a local pair removed before delivery cannot transfer a note to its neighbour", () => {
  const pair = () => [{ role: "user", content: "same" }, { role: "assistant", content: "reply" }];
  const body = { messages: [...pair(), ...pair(), ...pair()] };
  const note = { role: "user", content: [{ kind: "turn", text: "middle only" }] };
  const memory = sha256(JSON.stringify(note));
  const owners = [{ at: 2, turnId: 8, n: 2, opening: { v: 1, memory } }];
  const c = /** @type {any} */ ({ body, openings: owners });
  const history = openingsOf({ getMessage: () => ({ message: note }) }, {}, c);
  body.messages.splice(0, 2);
  assert.equal(history.restore(body, null, []), 1);
  assert.match(body.messages[0].content, /middle only/);
  assert.equal(body.messages[2].content, "same");
  assert.equal(history.restore(body, null, []), 0);
  assert.deepEqual(history.missing, []);
});

test("a fold keeps the opening's memory exclusion and leaves the summary writer's source turns alone", () => {
  const make = () => {
    const user = { role: "user", content: "original" };
    const body = { messages: [user] };
    const note = { role: "user", content: [{ kind: "turn", text: "memory only" }, { kind: "recall", text: "explicit recall" }] };
    const said = { role: "user", content: [text("start only")] };
    const hash = m => sha256(JSON.stringify(m));
    const opening = { v: 1, memory: hash(note), said: true };
    const owners = [{ at: 0, turnId: 1, n: 1, opening, said: { hash: hash(said), head: 1 } }];
    const c = /** @type {any} */ ({ body, openings: owners });
    const archive = { getMessage: id => ({ message: id === hash(note) ? note : said }) };
    return { body, user, history: openingsOf(archive, {}, c) };
  };
  for (const allow of [new Set(["recall"]), new Set(), null]) {
    const first = make();
    first.history.restore(first.body, allow, []);
    const folded = make();
    folded.history.restore(folded.body, first.history.allow, []);
    assert.deepEqual(folded.body, first.body);
    assert.equal(first.user.content, "original");
    assert.equal(folded.user.content, "original");
    const sent = JSON.stringify(folded.body);
    assert.ok(sent.includes("start only"));
    assert.equal(sent.includes("memory only"), allow === null);
    assert.equal(sent.includes("explicit recall"), !allow || allow.has("recall"));
  }
});

test("a truncated or damaged record is never read as the turn's original additions", () => {
  for (const getMessage of [
    () => ({ message: { _filament_truncated: true, head: "a partial note" } }),
    () => ({ message: { role: "user", content: [{ kind: "turn", text: "another note" }] } }),
    () => { throw new Error("unreadable record"); },
  ]) {
    const body = { messages: [{ role: "user", content: "original" }] };
    const memory = "a".repeat(64);
    const c = /** @type {any} */ ({ body, openings: [{ at: 0, turnId: 6, n: 4, opening: { v: 1, memory }, said: { hash: memory, head: 0 } }] });
    const history = openingsOf({ getMessage }, {}, c);
    assert.equal(history.restore(body, null, []), 0);
    assert.equal(body.messages[0].content, "original");
    assert.deepEqual(history.missing, [{ at: 0, turn: 4, part: "memory" }, { at: 0, turn: 4, part: "start" }]);
  }
});

for (const excluded of [false, true]) test("a declined summary folds turns 4 and 5 with their start lines already present" + (excluded ? " and recall only" : ""), async () => {
  let file = "";
  let step = 0;
  await wireChat({
    strict: !excluded,
    settings: { context: { compaction: { method: "summary", instantTokens: 0, writer: "session", mode: "auto", thresholdPercent: 50 } } },
    configure: cfg => {
      cfg.upstreams[0].pricing["brain-model"].contextTokens = 81_000;
      if (excluded) cfg.memory.capture = { turns: true, learn: true, excludeModels: ["brain-model"] };
    },
    answer: (body) => {
      const { messages } = body;
      const result = messages.at(-1).content?.some?.(b => b.type === "tool_result");
      step++;
      if (file === "three" && step > 1 && !result) return reply([text("Unable to summarize.")], "refusal");
      if (file === "three" && step < 9 && result) return reply([use("extra" + step)], "tool_use");
      if (file === "three" && step === 9) return signed(body, use("last"));
      return result ? signed(body, text()) : signed(body, use("r-" + file, "read", { path: file + ".txt" }));
    },
  }, async ({ archive, id, root, rounds, send }) => {
    for (const n of [1, 2, 3]) {
      file = "prefix" + n;
      await send("prefix " + n);
    }
    summarize(archive, id, 2);
    archive.compactTurns(id, { turnIds: [archive.getTurns(id).at(-1).id], kind: "line", method: "fold", fromTurn: 3, toTurn: 3, window: "harness" });
    for (const name of ["one", "two", "three"]) {
      file = name;
      if (name === "three") archive.setBlock(id, key("read two.txt"), "old note outside the prefix", 1, "turn");
      if (excluded && name === "two") {
        const turn = archive.getTurns(id).at(-1);
        const memory = archive.putMessage("user", { role: "user", content: [
          { kind: "turn", text: "excluded memory" }, { kind: "recall", text: "explicit recall" },
        ] }).hash;
        archive.mergeTurnMeta(turn.id, { opening: { ...turn.meta.opening, v: 1, memory } });
      }
      step = 0;
      writeFileSync(join(root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));
      await send("read " + file + ".txt", name === "one" ? { settingsPatch: { loop: { permissions: "read-only" } } } : {});
    }
    const fold = archive.getCompactions(id).at(-1);
    for (const [i, b] of rounds.entries()) assert.equal(JSON.stringify(b.messages).includes("old note outside the prefix"), false, "wrong note in request " + i);
    assert.deepEqual([fold.from_turn, fold.to_turn, fold.method, !!fold.detail?.refusal], [4, 5, "fold", true]);
    const before = rounds.at(-1);
    const after = rounds.length;
    file = "four";
    await send("read four.txt");
    const next = rounds[after];
    assert.equal(invalidAt(next), -1);
    assert.deepEqual(next.messages.slice(0, before.messages.length).map(plain), before.messages.map(plain));
    assert.equal(plain(before.messages[4]).content.length, excluded ? 3 : 2, "the mode line rides the original opening at the fold");
    if (excluded) {
      assert.match(JSON.stringify(before.messages[4]), /explicit recall/);
      assert.doesNotMatch(JSON.stringify(rounds.map(r => r.messages)), /excluded memory/);
    }
  });
});

test("a cold start keeps the letter recall line sent with a summary of rounds", async t => {
  const clock = Date.now;
  let skew = 0;
  Date.now = () => clock() + skew;
  t.after(() => { Date.now = clock; });
  let step = 0;
  const hold = gate();
  const sender = 'the chat "Ops" (c_ops)';
  const mail = openedText({ envelope: 3, sender, from: "c_ops", description: "Ops", wrote: false,
    kind: "result", spentUsd: 0, toolCalls: 0, roundIds: [], text: "the build is green\n\n[Filament: letter lt_aa11, from " + sender + ". It asks for no reply.]" });
  await wireChat({
    strict: true,
    configure: cfg => {
      cfg.agentLoop.permissions = "allow-all";
      cfg.experimental = { ...cfg.experimental, askCompaction: true };
    },
    answer: async (body) => {
      const { messages, system } = body;
      const last = messages.at(-1).content?.filter?.(b => b.type === "text").map(b => b.text).join("\n") || "";
      if (JSON.stringify(system).includes("compaction summaries") || last.includes("the developer asked to compact this turn now"))
        return reply([text("<summary>\nRead the mail, then a.txt.\n</summary>")]);
      step++;
      if (step === 1) return reply([use("m1", "bash", { command: "cat mail.txt" })], "tool_use");
      if (step === 3) await hold.promise;
      if (step <= 5) return reply([use("r" + step)], "tool_use");
      return signed(body, step <= 114 ? use("r" + step) : text());
    },
  }, async chat => {
    writeFileSync(join(chat.root, "mail.txt"), mail + "\n");
    writeFileSync(join(chat.root, "a.txt"), "word ".repeat(200));
    const start = chat.send("read mail, then a");
    try {
      await until(() => step === 3, "third round");
      const { runs } = await (await chat.app.api("/api/runs?kind=agent-turn")).json();
      const live = runs.find(x => x.status === "running");
      const ask = await chat.app.api("/api/runs/" + live.id + "/steer", { method: "POST", body: { kind: "compact", text: "", from: "harness" } });
      assert.equal(ask.status, 200);
    } finally {
      hold.open();
    }
    const before = await start;
    assert.match(before.messages[2].content[1].text, /lt_aa11.*filament_recall/);
    skew = 120 * 60_000;
    const cold = await chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "continue", stream: false } });
    assert.equal(cold.status, 409);
    assert.equal((await cold.json()).resumeQuestion.why, "cold");
    const next = await chat.send("continue", { sendAsIs: true });
    assert.equal(next.messages.length, 229);
    assert.equal(invalidAt(next), -1);
    assert.deepEqual(next.messages.slice(0, before.messages.length).map(plain), before.messages.map(plain));
    assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
  });
});

for (const finishFirst of [false, true]) test("an outside request beside a running turn cannot replace its fingerprint, owner finishes " + (finishFirst ? "first" : "last"), async () => {
  const held = gate(), arriving = gate();
  await wireChat({ strict: true, answer: async (body, n) => {
    if (n === 1) await arriving.promise;
    if (n === 2) arriving.open();
    if (n === (finishFirst ? 2 : 1)) await held.promise;
    return signed(body, text());
  } }, async ({ archive, app, root, rounds }) => {
    const session = "beside", window = chainKeyForConversationId(session);
    const { id } = archive.chainForKey(window, { cwd: root, client: "node", model: "agent/brain-model" });
    const post = async words => {
      const response = await app.house("/v1/messages", {
        model: "agent/brain-model", max_tokens: 200, messages: [{ role: "user", content: words }],
      }, { "x-filament-cwd": root, "x-session-id": session });
      assert.equal(response.status, 200, await response.text());
    };
    const first = post("the primary");
    try {
      await until(() => rounds.length, "the primary request");
      const other = post("a side request");
      await until(() => rounds.length === 2, "the other request");
      await (finishFirst ? first : other);
      const midway = archive.lastPrompt(id, window);
      held.open();
      await Promise.all([first, other]);
      const after = archive.lastPrompt(id, window);
      assert.ok(after);
      assert.equal(midway?.id, finishFirst ? after.id : undefined);
    } finally {
      arriving.open();
      held.open();
      await first;
    }
  });
});

function outsideNotes(run, string = false) {
  return wireChat({}, async ({ archive, app, root, rounds }) => {
    const session = "repeated", window = chainKeyForConversationId(session);
    const { id } = archive.chainForKey(window, { cwd: root, client: "node", model: "brain-model" });
    const words = "explain the database migrations";
    let lookups = 0;
    assert.ok(app.app.memory.brain);
    app.app.memory.brain.buildTurnBlock = async () => ({ text: "lookup " + ++lookups, count: 0, ids: [], tokens: 3 });
    const post = async (n, echo = "", leg = false) => {
      const messages = /** @type {any[]} */ (Array.from({ length: n * 2 - 1 }, (_, i) => i % 2 ? { role: "assistant", content: "ok" } : { role: "user", content: string ? " " + words + "  " : [text(words)] }));
      if (echo) messages.at(-1).content.push(text(memoryBlock("turn", echo)));
      if (leg) messages.push(
        { role: "assistant", content: [use("call", "example", {})] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "call", content: "done" }] },
      );
      const r = await app.post("/v1/messages", {
        model: "brain-model", max_tokens: 200, messages,
        tools: [{ name: "example", description: "test", input_schema: { type: "object" } }],
      }, { "x-filament-cwd": root, "x-session-id": session });
      assert.equal(r.status, 200, await r.text());
      return rounds.at(-1).messages.filter(m => m.role === "user").map(plain);
    };
    const hide = n => archive.mergeTurnMeta(archive.getTurns(id)[n - 1].id, { rewound: { line: "branch", at: Date.now() } });
    await run({ archive, id, window, h: key(words), post, hide, count: () => lookups });
  });
}

test("a client echoing a turn-specific note gets no duplicate lookup", () => outsideNotes(async ({ archive, id, h, post, count }) => {
  archive.setBlock(id, h + "#turn2", "existing note", 2, "turn");
  const seen = await post(2, "existing note");
  assert.equal(count(), 0);
  assert.equal(archive.blocksFor(id)[h], undefined);
  assert.equal(JSON.stringify(seen).split("existing note").length, 2);
}));

for (const change of ["summary", "rewind"]) test("an outside request cannot reuse a hidden twin's recall after a " + change, () => outsideNotes(async ({ archive, id, window, post, hide }) => {
  const [old] = await post(1);
  assert.match(JSON.stringify(old), /lookup 1/);
  if (change === "summary") archive.addCompaction(id, { fromTurn: 1, toTurn: 1, summaryText: "earlier", kind: "autofit", method: "summary", window });
  else hide(1);
  const [current] = await post(1);
  assert.doesNotMatch(JSON.stringify(current), /lookup 1/);
  assert.match(JSON.stringify(current), /lookup 2/);
  const next = await post(2);
  assert.deepEqual(next[0], current);
  assert.doesNotMatch(JSON.stringify(next[1]), /lookup [12]/);
  assert.match(JSON.stringify(next[1]), /lookup 3/);
  const leg = await post(2, "", true);
  assert.deepEqual(leg.slice(0, 2), next);
}));

test("rewinding a later copy keeps the bytes of earlier shared recall in an outside window", () => outsideNotes(async ({ archive, id, h, post, hide }) => {
  archive.setBlock(id, h, "legacy recall", 1, "turn");
  await post(1);
  await post(2);
  const before = await post(3);
  assert.ok(before.every(m => JSON.stringify(m).includes("legacy recall")));
  hide(3);
  const next = await post(3);
  assert.deepEqual(next.slice(0, 2), before.slice(0, 2));
  assert.doesNotMatch(JSON.stringify(next[2]), /legacy recall/);
  assert.match(JSON.stringify(next[2]), /lookup 1/);
}));

test("a rewind uses the same normalized key as a client's string message", () => outsideNotes(async ({ post, hide }) => {
  await post(1);
  hide(1);
  const [current] = await post(1);
  assert.match(JSON.stringify(current), /lookup 2/);
  assert.doesNotMatch(JSON.stringify(current), /lookup 1/);
  assert.deepEqual((await post(2))[0], current);
}, true));

// (fails before: yes — the owner's lead chat of 12-16, four times that day: the first tick after a mid-turn compaction
// placed where the repository stands on its newest tool result, the next request sent that result without it, and
// 13,072 tokens were written again from there, a reasoning block dropped as "unexplained"). The fold's case; the
// summary's is loop-room-history's.
test("where the repository stands, placed on a tool result as a mid-turn compaction renews the briefing, goes out there again", () => {
  const percent = 25;
  const line = Math.floor(200_000 * percent / 100);
  const names = Array.from({ length: 40 }, (_, i) => `mid-${i + 1}.txt`);
  /** The tool results' turn: 1, or 2 once the second turn starts. */
  let turn = 1;
  let round = 0;
  return wireChat({
    strict: true,
    settings: { context: { compaction: { method: "fold", mode: "auto", thresholdPercent: percent } } },
    answer: (body) => {
      const tokens = estimateBodyTokens(body, "request");
      const usage = { input_tokens: tokens, output_tokens: 5 };
      round++;
      // The first turn reads four files; the second reads past its line in its first round, then once more, then ends.
      const reads = turn === 1 ? (round <= 4 ? [names[round - 1]] : [])
        : round === 1 ? names.slice(4, 4 + Math.ceil((line - tokens) / 2500) + 1) : round === 2 ? [names[39]] : [];
      return anthropicReply("", { model: "brain-model", usage, stop: reads.length ? "tool_use" : "end_turn",
        blocks: reads.length ? reads.map((p, i) => use(`t${turn}r${round}c${i}`, "read", { path: p })) : [text("Done.")] });
    },
  }, async chat => {
    for (const name of names) writeFileSync(join(chat.root, name), Array.from({ length: 300 }, (_, i) => `RESULT-${name} line ${i} some words`).join("\n"));
    const brain = /** @type {any} */ (chat.app.app.memory.brain);
    brain.buildBriefing = async () => ({ text: "the parser lives in src/parse.js", count: 1, tokens: 10, sources: "test", pairs: [], ids: [], listed: [],
      repo: "Where things stand (git, read today; ask git for the state now):\n- This folder: REPO-LINE, on main @ abc1234; clean" });
    await chat.send("read four files");
    turn = 2;
    round = 0;
    const from = chat.rounds.length;
    await chat.send("read the rest");
    const rows = chat.archive.compactionsWithText(chat.id);
    assert.deepEqual(rows.map(c => [c.method, c.to_turn]), [["fold", 1]], "the first turn folded at the second's line");
    const asked = chat.rounds.slice(from);
    assert.equal(asked.length, 3, "the second turn's three rounds");
    // The tick after the compaction: the renewed briefing's repository lines on its newest message, the tool results.
    const tick = asked[1].messages;
    assert.ok(tick.at(-1).content.some(b => b.type === "tool_result") && JSON.stringify(tick.at(-1)).includes("REPO-LINE"), JSON.stringify(tick.at(-1)).slice(0, 400));
    assert.deepEqual(plain(asked[2].messages[tick.length - 1]), plain(tick.at(-1)), "the next request sends that message as it went out");
  });
});
