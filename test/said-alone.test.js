// @ts-check
// What Filament says to a coding agent's session alone (relay-words.js `Said`): what comes back after a compaction of
// the agent's own context, in words of that compaction. The copy keeps a turn as the session heard it, and the session's
// own composition sends it so; every other reader of the chat — a fold, the loop, a fresh session's seed, the turns
// another session catches up on, Codex's history — reads the words between (the owner's of 12-17: a fresh session from
// the copy heard the task graph twice).
import { test } from "node:test";
import assert from "node:assert/strict";
import { aloneSaid, mixedPrompt, saidJoin, sharedCut, sharedSpan } from "../src/core/relay-words.js";
import { conversationProblem, rawMessages, renderTurn, sharedLoopTurn, sharedTurn } from "../src/app/sessions/shapes.js";
import { compose } from "../src/app/sessions/compose.js";
import { flattenMessages } from "../src/core/wire/flatten.js";
import { transcript } from "../src/adapters/agents/acp/prompt.js";
import { DISMISS_WORDS, bodyWithDismiss } from "../src/app/agent/still-open.js";
import { CUT_LINE, REST_LINE, createToolTails, cutWords } from "../src/app/agent/tool-tail.js";

const BACK = '[Filament: You compacted your context just now.]\n\n<tasks>\n- t1 "Write the parser" — running\n</tasks>';
const B = BACK.length;
/** A text block. @param {string} text */
const said = (text) => ({ type: "text", text });
/** A message of `role` with text blocks. @param {"user" | "assistant"} role @param {...string} texts */
const msg = (role, ...texts) => ({ role, content: texts.map(said) });

/**
 * A finished turn whose work took Filament's words twice: a report and the person's note after what came back, then a
 * letter beside what came back again — counted from the end, as the archive counts them (agent-run.js `archive`).
 * @param {Record<string, any>} [meta]
 */
const turnOf = (meta = {}) => ({
  n: 1,
  turnId: 1,
  meta: {
    filamentWork: [0, 1, 2],
    workAuthors: { 2: [{ by: "filament", start: 0, end: B + 10 }, { by: "person", start: B + 12, end: B + 19 }] },
    workAlone: { 0: [{ start: 0, end: B }], 2: [{ start: 0, end: B }] },
    ...meta,
  },
  user: { role: "user", content: "start" },
  work: [msg("assistant", "working"), msg("user", `${BACK}\n\na report\n\nmy note`), msg("assistant", "more"), msg("user", "a letter", BACK)],
  final: msg("assistant", "done"),
});

// (fails before: yes — no words could be marked said to the session alone)
test("words joined keep their spans where they went; every other reader reads the words between them, and marks on the same words follow", () => {
  const joined = saidJoin(["a report", null, "", aloneSaid(BACK), { text: "x mine y", alone: [{ start: 2, end: 6 }] }]);
  assert.equal(joined.text, `a report\n\n${BACK}\n\nx mine y`, "a part with no words is left out");
  assert.deepEqual(joined.alone, [{ start: 10, end: 10 + B }, { start: B + 14, end: B + 18 }]);
  const cut = sharedCut(joined.text, joined.alone);
  assert.equal(cut.text, "a report\n\nx\n\ny", "each piece trimmed, joined by a blank line");
  assert.deepEqual(sharedSpan({ by: "filament", start: 0, end: 8 }, cut.kept), { by: "filament", start: 0, end: 8 });
  assert.deepEqual(sharedSpan({ by: "person", start: B + 12, end: B + 20 }, cut.kept), { by: "person", start: 10, end: 14 }, "a span over a cut runs over what is left");
  assert.equal(sharedSpan({ by: "filament", start: 12, end: 20 }, cut.kept), null, "one inside what was cut: none of it is left");
  assert.equal(sharedCut(BACK, aloneSaid(BACK).alone).text, "", "all of it");
  assert.equal(sharedCut("short", [{ start: 0, end: 99 }]).text, "short", "a span past the words' end is no mark of them");
  assert.deepEqual(aloneSaid(""), { text: "", alone: [] });
  const mixed = mixedPrompt([{ by: "filament", text: BACK, alone: true }, "\n\n", { by: "filament", text: "a report" }, "\n\n", { by: "person", text: "my note" }]);
  assert.deepEqual(mixed.alone, [{ start: 0, end: B }]);
});

// (fails before: yes — words owed a hook's answer were plain text: what was said to the session alone went unmarked)
test("owed words keep their spans where they went: joined where they wait, and on either side of a cut; one the cut runs through takes both of its lines", () => {
  const tails = createToolTails();
  tails.owe("c1", { text: "first" });
  tails.owe("c1", { text: aloneSaid("BACK") });
  tails.owe("c1", { text: () => ({ text: "x BACK2", alone: [{ start: 2, end: 7 }] }) });
  assert.deepEqual(tails.take("c1"), { text: "first\n\nBACK\n\nx BACK2", alone: [{ start: 7, end: 11 }, { start: 15, end: 20 }] });
  const [a, b, c, d] = ["a", "b", "c", "d"].map((l) => l.repeat(3000));
  const text = [a, b, c, d].join("\n\n");
  /** What every other reader reads of each piece. @param {{ start: number, end: number }[]} alone */
  const pieces = (alone) => {
    const { now, rest } = cutWords({ text, alone }, 7000);
    assert.equal(now.text, `${a}\n\n${b}\n\n${CUT_LINE}`, "cut where the second block ends");
    assert.equal(rest.text, `${REST_LINE}\n\n${c}\n\n${d}`);
    return [sharedCut(now.text, now.alone).text, sharedCut(rest.text, rest.alone).text];
  };
  assert.deepEqual(pieces([{ start: 0, end: 3000 }]), [`${b}\n\n${CUT_LINE}`, `${REST_LINE}\n\n${c}\n\n${d}`], "in the head");
  assert.deepEqual(pieces([{ start: 6004, end: 9004 }]), [`${a}\n\n${b}\n\n${CUT_LINE}`, `${REST_LINE}\n\n${d}`], "in the rest");
  assert.deepEqual(pieces([{ start: 3002, end: 9004 }]), [a, d], "across the cut: its lines go with it");
});

// (fails before: yes — the owner's of 12-17: a fold and a fresh seed read what came back after the agent's own compaction)
test("a turn as every other reader reads it: the words between, a block left with none dropped, Filament's marks moved with its words; a fold says none of them", () => {
  const t = turnOf();
  const shared = sharedTurn(t);
  assert.deepEqual(shared.work, [msg("assistant", "working"), msg("user", "a report\n\nmy note"), msg("assistant", "more"), msg("user", "a letter")]);
  assert.deepEqual(shared.meta, { filamentWork: [0, 1], workAuthors: { 1: [{ by: "filament", start: 0, end: 8 }, { by: "person", start: 10, end: 17 }] } });
  const plain = turnOf({ workAlone: undefined });
  assert.equal(sharedTurn(plain), plain, "nothing said so: the turn itself");
  const fold = JSON.stringify(renderTurn(t, "fold").messages);
  assert.ok(!fold.includes("You compacted") && fold.includes("a letter") && fold.includes("my note"), fold);
  assert.ok(JSON.stringify(renderTurn(t, "raw").messages).split("You compacted").length === 3, "raw: as the session heard it");
});

// (fails before: yes — the loop read what came back after a coding agent's own compaction in its turns)
test("the loop's turn: a message the cut left with nothing goes, and the agent's replies either side of it are one; a turn with nothing said so goes as it was", () => {
  const t = {
    n: 1,
    turnId: 1,
    meta: { filamentWork: [0, 1], workAlone: { 0: [{ start: 0, end: B }], 1: [{ start: 0, end: B }] } },
    user: { role: "user", content: "start" },
    work: [
      msg("assistant", "working"),
      msg("user", BACK),
      { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "Read", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "ok" }] },
      msg("assistant", "read it"),
      msg("user", BACK),
    ],
    final: msg("assistant", "done"),
  };
  const loop = sharedLoopTurn(t);
  assert.deepEqual(loop.work, [
    { role: "assistant", content: [said("working"), { type: "tool_use", id: "c1", name: "Read", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "ok" }] },
  ]);
  assert.deepEqual(loop.final, { role: "assistant", content: [said("read it"), said("done")] });
  assert.equal(conversationProblem(rawMessages(loop), "assistant"), null, "the roles still take turns");
  const plain = { ...t, meta: {}, work: [msg("assistant", "working"), { role: "user", content: [] }], final: { role: "assistant", content: [] } };
  assert.equal(sharedLoopTurn(plain), plain, "a turn with nothing said to the session alone is never touched");
});

// (fails before: yes — the owner's of 12-17: a fresh session seeded from the copy heard the task graph twice)
test("the session's own composition keeps the words it heard; a seed, a catch-up and an author's words read those between", async () => {
  const { body } = await compose({ turns: [turnOf()], settings: {}, model: "m", newUser: { role: "user", content: "next" } });
  assert.deepEqual(JSON.parse(JSON.stringify(body.messages.slice(1, 5))), turnOf().work, "the bytes as the session heard them: its count of turns stands");
  const flat = /** @type {any[]} */ (flattenMessages("anthropic", body, { whole: true, authors: true }));
  const [report, letter] = flat.filter((m) => m.role === "user").slice(1, 3);
  assert.equal(report.shared, "a report\n\nmy note");
  assert.deepEqual(report.authored, { filament: ["a report"], person: "my note" });
  assert.equal(letter.shared, "a letter");
  assert.deepEqual(letter.authored, { filament: ["a letter"], person: "" });
  const seed = transcript(flat);
  assert.ok(!seed.includes("You compacted") && seed.includes("### User\na report\n\nmy note") && seed.includes("### User\na letter"), seed);
  // A message all of whose words were said so goes from the seed.
  const alone = { ...turnOf(), meta: { filamentWork: [0], workAlone: { 0: [{ start: 0, end: B }] } }, work: [msg("assistant", "working"), msg("user", BACK)] };
  const { body: lone } = await compose({ turns: [alone], settings: {}, model: "m", newUser: { role: "user", content: "next" } });
  assert.equal(transcript(flattenMessages("anthropic", lone, { whole: true })), "### User\nstart\n\n### Assistant\nworking\n\n### Assistant\ndone\n\n### User\nnext");
});

// (fails before: yes — the review of awa: a reader told without the dismiss words read them in what every other reader reads)
test("a reader told a block's words another way is told the words every other reader reads of it the same way", async () => {
  const open = `[Filament: one envelope is still sealed${DISMISS_WORDS}.]\n<open>\n- envelope 1\n</open>`;
  const text = `${open}\n\n${BACK}`;
  const t = { ...turnOf(), meta: { filamentWork: [0], workAlone: { 0: [{ start: open.length + 2, end: text.length }] } }, work: [msg("assistant", "working"), msg("user", text)] };
  const { body } = await compose({ turns: [t], settings: {}, model: "m", newUser: { role: "user", content: "next" } });
  const told = bodyWithDismiss(body, false);
  const [, steer] = /** @type {any[]} */ (flattenMessages("anthropic", told, { whole: true })).filter((m) => m.role === "user");
  assert.ok(!steer.text.includes(DISMISS_WORDS) && steer.text.includes("You compacted"), steer.text);
  assert.equal(steer.shared, open.replace(DISMISS_WORDS, ""));
});
