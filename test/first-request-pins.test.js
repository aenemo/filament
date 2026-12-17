// @ts-check
// The loop's whole first request after a compaction, part by part: its tools, its standing prompt and memory's part,
// the summary and the block that came back after it, the turns after the cut, and the new message, each once — and
// nothing of a turn before the window's start. A coding agent's fresh seed is pinned beside the agent's own compaction
// (agent-own-compaction.test.js).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { plain, reply, signed, text, use, wireChat } from "./helpers/loop-wire.js";
import { SUMMARY_ACK, summaryLead } from "../src/app/sessions/compaction.js";

/** How many times `part` is in `whole`. @param {string} whole @param {string} part */
const times = (whole, part) => whole.split(part).length - 1;
/** The summary, long enough for its floor (a share of the turns it stands for). */
const SUMMARY = `SUMMARY-OF-TURNS-ONE-AND-TWO. ${"The earlier turns read two files and answered at length. ".repeat(40).trim()}`;
/** Turn 2's answer: long, so the fit covers turn 2 whatever the loop's own part weighs, and said only before the cut. */
const AT_LENGTH = "said at length. ";

// (fails before: no — a pin of what the request holds now: each part named, so a duplicate or a turn from before the
// start fails here whichever reader brings it)
test("the loop's first request after a compaction: its tools, prompt and memory's part, the summary with its block, the turns after the cut and the new message, each once, and nothing from before the start", () => {
  let summarizing = false;
  return wireChat({
    strict: true,
    untooled: () => (summarizing ? reply([text(`<summary>\n${SUMMARY}\n</summary>`)]) : null),
    answer: (body) => {
      const done = body.messages.at(-1).content?.find?.((/** @type {any} */ b) => b.type === "tool_result");
      const asked = JSON.stringify(body.messages.at(-1).content).match(/ask-(\w+)/)?.[1];
      if (!done) return signed(body, use(`call-${asked}`, "read", { path: `${asked}.txt` }));
      const w = done.tool_use_id.slice("call-".length);
      return signed(body, text(`answer-${w}${w === "two" ? ` ${AT_LENGTH.repeat(16_000)}` : ""}`));
    },
  }, async (chat) => {
    for (const w of ["one", "two", "three", "four"]) writeFileSync(join(chat.root, `${w}.txt`), `content-of-${w}`);
    for (const w of ["one", "two", "three"]) await chat.send(`ask-${w}: read ${w}.txt`);
    summarizing = true;
    const fit = await chat.app.api(chat.api + "/autofit", { method: "POST", body: { margin: 0.3 } });
    const fitted = await fit.json();
    summarizing = false;
    assert.equal(fit.status, 200, JSON.stringify(fitted));
    assert.deepEqual(chat.archive.getCompactions(chat.id).map((/** @type {any} */ c) => [c.from_turn, c.to_turn, c.method]), [[1, 2, "summary"]], JSON.stringify(fitted));
    const at = chat.rounds.length;
    await chat.send("ask-four: read four.txt");
    const body = chat.rounds[at];
    const whole = JSON.stringify(body);

    // The loop's own part: each tool once, the standing prompt, and memory's part after it.
    const names = body.tools.map((/** @type {any} */ t) => t.name);
    assert.ok(names.includes("read") && names.includes("filament_recall"), names.join(", "));
    assert.equal(new Set(names).size, names.length, `each tool once: ${names.join(", ")}`);
    const [standing, memory, ...rest] = body.system;
    assert.deepEqual(rest, [], "the system is the standing prompt and memory's part");
    assert.match(standing.text, /^You are a coding agent run by Filament/);
    assert.equal(times(whole, JSON.stringify(standing.text.slice(0, 400)).slice(1, -1)), 1, "the standing prompt once");
    assert.match(memory.text, /^\s*<filament-memory kind="briefing">/);
    assert.equal(times(whole, "<filament-memory kind=\\\"briefing\\\">"), 1, "memory's part once");

    // The history: the summary and its block, the acknowledgment, turn 3 whole, the new message.
    const roles = body.messages.map((/** @type {any} */ m) => m.role);
    assert.deepEqual(roles, ["user", "assistant", "user", "assistant", "user", "assistant", "user"], roles.join(", "));
    const [lead, block, ...more] = body.messages[0].content;
    assert.deepEqual(more, []);
    assert.equal(lead.text, summaryLead(1, 2, SUMMARY));
    assert.match(block.text, /^\[Filament brought these back after the summary: the files the work used most recently, as they are on disk now\. Any of turns 1–2 comes back/);
    assert.deepEqual([...block.text.matchAll(/<file path="([^"]+)">/g)].map((m) => m[1]), ["two.txt", "one.txt"], block.text);
    assert.deepEqual(plain(body.messages[1]).content, [text(SUMMARY_ACK)]);
    assert.match(JSON.stringify(body.messages.at(-1).content), /ask-four/);
    for (const part of [SUMMARY, "Filament brought these back", "content-of-one", "content-of-two", "ask-three", "content-of-three", "answer-three", "ask-four"])
      assert.equal(times(whole, part), 1, `${part} once`);
    assert.equal(times(whole, "call-three"), 2, "turn 3's call and its result");
    // Nothing of the turns the summary stands for: their words, their calls, their answers.
    for (const part of ["ask-one", "ask-two", "call-one", "call-two", "answer-one", "answer-two", AT_LENGTH]) assert.equal(times(whole, part), 0, `${part} is under the summary`);
  });
});
