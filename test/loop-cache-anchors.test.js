// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeRules, parseModelSuffix, shapeAnthropic } from "../src/core/shaping.js";
import { effortMark } from "../src/core/effort-marks.js";
import { wireChat, signed, use, text, ticks, invalidAt } from "./helpers/loop-wire.js";
import { promptCache } from "./helpers/prompt-cache.js";

const marked = (word, hour = false) => ({ ...text(word), cache_control: { type: "ephemeral", ...(hour && { ttl: "1h" }) } });
const user = (...content) => ({ role: "user", content });
const agent = (...content) => ({ role: "assistant", content });

function shape(messages, options, cache = {}) {
  const rules = mergeRules({ cache: { ensureBreakpoints: "system-and-last-user", respectClient: true, minSystemChars: 0, ...cache } });
  const model = options.model || "claude-opus-4-6";
  return shapeAnthropic({ body: { model, system: "stable", max_tokens: 1024, messages },
    rules, requested: parseModelSuffix(model, rules), ...options }).body;
}

test("the four markers include the client's own, even when Filament may add its own beside them", () => {
  const messages = [user(marked("first")), agent(text()), user(text("second")), agent(text()), user(text("third")),
    agent(text()), user(text("fourth")), agent(text()), user(text("fifth"))];
  const old = structuredClone(messages);
  const options = { cacheBefore: 3, previousTurn: 0, turnUser: 4 };
  assert.deepEqual(promptCache()(shape(messages, options)).marks, [0]);
  assert.deepEqual(promptCache()(shape(messages, options, { respectClient: false })).marks, [-1, 0, 2, 8]);
  assert.deepEqual(messages, old);
});

test("an in-place effort change leaves the next turn's opening marked on its last round", () => {
  let round = 0;
  return wireChat({
    model: "claude-fable-5-2",
    answer: body => signed(body, ++round <= 3 ? use("read" + body.messages.length) : text()),
  }, async chat => {
    for (const [words, effort] of [["one", ""], ["two", "low"], ["three", "high"], ["four", ""]]) {
      round = 0;
      await chat.send(words, effort ? { settingsPatch: { model: { effort } }, sendAsIs: true } : {});
    }
    const last = chat.rounds.at(-1);
    const opening = last.messages.findIndex(m => m.role === "user" && m.content?.some?.(b => b.text === "four"));
    assert.ok(opening > 0 && last.messages.slice(0, opening).some(m => m.role === "system"));
    assert.ok(last.messages[opening].content.some(b => b.cache_control));
    assert.equal(invalidAt(last), -1);
  });
});

test("cache markers skip trailing empty text in the system, turn opening and tool results", () => {
  const system = [text("standing"), text(""), text("")];
  const messages = [user(text("question"), text("")), agent(text()), user({ type: "tool_result", tool_use_id: "id", content: "answer" }, text(""))];
  const model = "claude-opus-4-6";
  const rules = mergeRules({ cache: { ensureBreakpoints: "system-and-last-user", respectClient: false, minSystemChars: 0 } });
  const { body } = shapeAnthropic({ body: { model, system, max_tokens: 1024, messages }, upstreamModel: model, rules, requested: parseModelSuffix(model, rules), turnUser: 0 });
  assert.deepEqual(body.system, [marked("standing"), text(""), text("")]);
  assert.deepEqual(body.messages[0], user(marked("question"), text("")));
  assert.equal(body.messages[2].content[0].cache_control.type, "ephemeral");
  assert.deepEqual(body.messages[2].content[1], text(""));
  assert.deepEqual(system, [text("standing"), text(""), text("")]);
  assert.deepEqual(messages[0], user(text("question"), text("")));
});

// R2/X13: memory's block is renewed at a compaction, so the system's mark goes on the block before it.
test("the system's mark passes over memory's block to the block before it, and never over a client's own", () => {
  const model = "claude-opus-4-6";
  const run = (system, cache = {}) => {
    const rules = mergeRules({ cache: { ensureBreakpoints: "system-and-last-user", respectClient: true, minSystemChars: 0, ...cache } });
    return shapeAnthropic({ body: { model, system, max_tokens: 1024, messages: [user(text("question"))] }, upstreamModel: model, rules, requested: parseModelSuffix(model, rules), turnUser: 0 }).body;
  };
  const briefing = text('\n\n<filament-memory kind="briefing">\nnotes\n</filament-memory>');
  const goal = text('<filament-memory kind="goal">\nfinish\n</filament-memory>');
  // The loop's: its standing prompt, then memory's part, the goal pinned in it.
  const part = text(briefing.text + "\n\n" + goal.text);
  assert.deepEqual(run([text("standing"), part]).system, [marked("standing"), part]);
  // An outside client's array, memory's blocks pushed after it and an empty block between.
  assert.deepEqual(run([text("client"), text(""), briefing, goal]).system, [marked("client"), text(""), briefing, goal]);
  // Memory's block alone is the system there is to mark; one text holding memory's words and the client's, whole.
  assert.deepEqual(run([briefing]).system, [{ ...briefing, cache_control: { type: "ephemeral" } }]);
  const joined = goal.text + "\n\nclient";
  assert.deepEqual(run(joined).system, [marked(joined)]);
  // The mark caches the system up to it: where the part before memory's block is too short to be worth one, the whole
  // system is marked as long as it is long enough; where it is not, nothing.
  assert.deepEqual(run([text("standing"), part], { minSystemChars: 20 }).system, [text("standing"), { ...part, cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(run([text("standing"), part], { minSystemChars: 1000 }).system, [text("standing"), part]);
  // A client's own marks stay where it put them: untouched, or counted toward the four, never crossed.
  const theirs = [marked("client"), briefing];
  assert.deepEqual(run(theirs).system, theirs);
  const counted = run([text("first"), marked("second"), briefing], { respectClient: false });
  assert.deepEqual(counted.system, [text("first"), marked("second"), briefing]);
  assert.ok(promptCache()(counted).marks.length <= 4);
});

test("four client markers leave no room to add a system marker", () => {
  const messages = [user(marked("one")), agent(marked("two")), user(marked("three")), agent(text()), user(marked("four"))];
  const body = shape(messages, { turnUser: 4 }, { respectClient: false });
  assert.deepEqual(promptCache()(body).marks, [0, 1, 2, 4]);
  assert.deepEqual(body.messages, messages);
});

test("the turn opening takes the last available marker before the previous opening does", () => {
  const messages = [user(text("past")), agent(text()), user(text("opening")), agent(text()), user(text("hit")),
    agent(text()), user(text("replacement")), agent(text()), user(text("last"))];
  const body = shape(messages, { cacheBefore: 5, previousTurn: 0, turnUser: 2 });
  assert.deepEqual(promptCache()(body).marks, [-1, 2, 4, 8]);
});

test("empty text is never used for a cache marker", () => {
  const body = shape([user(text("")), agent(text()), user(text("end"))], { turnUser: 0 });
  assert.deepEqual(promptCache()(body).marks, [-1, 2]);
});

test("cache markers follow the original user messages past an in-place effort change", () => {
  const messages = [user(text("one"), effortMark("low", "high")), agent(text()), user(text("two")),
    agent(text()), user(text("three")), agent(text()), user(text("four")), agent(text()), user(text("five"))];
  const body = shape(messages, { model: "claude-fable-5-2", turnUser: 2, cacheBefore: 5 });
  assert.equal(body.messages[1].role, "system");
  assert.deepEqual(promptCache()(body).marks, [-1, 3, 5, 9]);
});

test("added markers keep the client's longer lifetimes first", () => {
  for (const hour of [false, true]) {
    const messages = [user(text("start")), agent(text()), user(marked("middle", hour)), agent(text()), user(text("end"))];
    const body = shape(messages, { turnUser: 0 }, { respectClient: false, ttl: hour ? "5m" : "1h" });
    assert.deepEqual(promptCache()(body).marks, hour ? [2, 4] : [-1, 0, 2]);
  }
});

test("after a fold a later unchanged result still hits across more than twenty replacement blocks", () => {
  const sample = promptCache();
  const beginning = [user(text("old")), agent(text()), user(text("start")), agent(text()), user(text("result"))];
  const a = sample(shape(beginning, { turnUser: 2 }));
  const newer = Array.from({ length: 25 }, (_, i) => text("part " + i));
  const sent = shape([...beginning, agent(...newer), user(text("after")), agent(text()), user(text("continue"))],
    { turnUser: 2, cacheBefore: 5, previousTurn: 2 });
  const after = sample(sent);
  assert.equal(after.read, a.total);
  assert.equal(after.hit, 4);
  assert.deepEqual(after.marks, [-1, 2, 4, 8]);
});

test("an older turn opening still hits when the last unchanged user entry was never written", () => {
  const sample = promptCache();
  const start = user(text("start"));
  const prior = sample(shape([start], { turnUser: 0 }));
  const long = Array.from({ length: 25 }, (_, i) => text("part " + i));
  const messages = [start, agent(...long), user(text("no write here")), agent(text()), user(text("changed")), agent(text()), user(text("last"))];
  const after = sample(shape(messages, { turnUser: 4, cacheBefore: 3, previousTurn: 0 }));
  assert.equal(after.read, prior.total);
  assert.equal(after.hit, 0);
  assert.deepEqual(after.marks, [-1, 0, 2, 6]);
  assert.equal(sample(shape(messages, { turnUser: 4, cacheBefore: 3, previousTurn: 0 }), 301).read, 0);
});

test("the opening recovers only its own share of a long turn when old thinking is removed", () => {
  // Recorded input sizes of a 34-round turn. The model assigns those weights to synthetic blocks.
  const weights = (_, i) => i === -1 ? 34344 : i === 0 ? 37418 - 34344 : 1;
  const sample = promptCache(weights);
  const start = user(text("start"));
  sample(shape([start], { turnUser: 0 }));
  const repeated = Array.from({ length: 33 }, (_, i) => [agent(text("a" + i)), user(text("u" + i))]).flat();
  const messages = [start, ...repeated, agent(text()), user(text("next"))];
  const after = sample(shape(messages, { turnUser: 68, previousTurn: 0, cacheBefore: 1 }));
  assert.deepEqual(after.marks, [-1, 0, 66, 68]);
  assert.equal(after.read, 37418);
  assert.equal(after.read - 34344, 3074);
  assert.equal(after.hit, 0);
  assert.equal(after.write, after.total - 37418);
});

test("the model reads only a written prefix within twenty blocks, renews a hit, and expires it", () => {
  const prefix = { messages: [user(marked("start"))] };
  const longer = extra => ({ messages: [user(text("start"), ...Array.from({ length: extra - 1 }, () => text("x")), marked("end"))] });
  const sample = promptCache();
  assert.equal(sample(prefix).write, 1);
  assert.equal(sample(longer(19), 290).read, 1);
  assert.equal(sample(prefix, 580).read, 1);
  assert.equal(sample(prefix, 881).read, 0);
  const cold = promptCache();
  cold(prefix);
  assert.equal(cold(longer(20)).read, 0);
  const unwritten = promptCache();
  unwritten(longer(3));
  assert.equal(unwritten(prefix).read, 0);
  const hour = promptCache();
  const long = { messages: [user(marked("start", true))] };
  hour(long);
  assert.equal(hour(long, 3500).read, 1);
  assert.equal(hour(long, 7101).read, 0);
  assert.throws(() => sample({ messages: [user(marked("short"), marked("long", true))] }), /lifetime/);
});

test("a change in thinking or tool choice invalidates message entries", () => {
  const prefix = { system: [marked("system")], messages: [user(marked("start"))] };
  for (const params of [{ thinking: { type: "enabled", budget_tokens: 1024 } }, { tool_choice: { type: "none" } }]) {
    const sample = promptCache();
    sample(prefix);
    assert.equal(sample({ ...prefix, ...params }).hit, -1);
  }
});

test("a longer hit does not guarantee the earlier opening survives a slow turn", () => {
  for (const hour of [false, true]) {
    const sample = promptCache();
    const messages = [user(marked("start", hour))];
    sample({ messages });
    for (let round = 1; round <= 16; round++) {
      messages.push(agent(text("reply " + round)), user(marked("more " + round, hour)));
      assert.equal(sample({ messages }, round * 30).read, messages.length - 2);
      messages[messages.length - 1] = user(text("more " + round));
    }
    const after = sample({ messages: [messages[0], agent(text("changed")), user(marked("next", hour))] }, 510);
    assert.equal(after.read, hour ? 1 : 0);
  }
});

const configure = cfg => {
  Object.assign(cfg.rules.cache, { ensureBreakpoints: "system-and-last-user", respectClient: true, minSystemChars: 0 });
};
const report = (reply, usage) => {
  Object.assign(reply.json.usage, { cache_creation_input_tokens: usage.write, cache_read_input_tokens: usage.read });
  return reply;
};

for (const keep of [false, true]) test("the next turn reads the longest written prefix after sixteen rounds with thinking history " + (keep ? "on" : "off"), async () => {
  const sample = promptCache();
  const reads = /** @type {any[]} */ ([]);
  await wireChat({
    configure, settings: { model: { thinking: { keepInHistory: keep } } },
    answer: (body, n) => {
      const usage = sample(body, n);
      reads.push(usage);
      return report(signed(body, n < 16 ? use("read" + n) : text()), usage);
    },
  }, async chat => {
    await chat.send("read in order");
    assert.equal(reads.length, 16);
    for (let i = 1; i < 16; i++) assert.equal(reads[i].read, reads[i - 1].total);
    await chat.restart();
    const sent = await chat.send("one more");
    assert.equal(invalidAt(sent), -1);
    const after = reads[16];
    assert.equal(after.read, reads[keep ? 15 : 0].total, JSON.stringify(after));
    assert.equal(after.write, after.total - after.read);
    assert.equal(ticks(chat)[0].tokens.cacheRead, after.read);
    assert.equal(ticks(chat)[0].promptChecks[0].unexplained, 0);
  });
});

test("a late refusal reaches the last valid earlier result despite a long changed suffix", async () => {
  const sample = promptCache();
  const reads = /** @type {any[]} */ ([]);
  await wireChat({
    configure,
    answer: (body, n) => {
      if (n === 17) return { status: 400, json: { type: "error", error: { type: "invalid_request_error",
        message: "messages.27.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Earlier content differs, first at messages.7.content.0." } } };
      const usage = sample(body, n);
      reads.push(usage);
      return report(signed(body, n < 16 ? use("read" + n) : text()), usage);
    },
  }, async chat => {
    await chat.send("run a long task");
    await chat.send("check the result");
    const after = reads[16];
    assert.equal(after.hit, 6, JSON.stringify(after));
    assert.equal(after.read, reads[3].total);
    assert.equal(after.write, after.total - after.read);
    assert.equal(ticks(chat).at(-1).promptChecks[0].unexplained, 0);
  });
});
