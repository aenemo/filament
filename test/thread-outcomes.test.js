// @ts-check
// An agent's thread says how each of its calls ended (the owner's of 12-04, design artifact agents-tab-redrawn-bryh,
// screen 6: "Each row says how it ended: ✓, ✗ with the count or exit code, Refused, or the lines an edit added and
// removed. Each is colored and has a word."). Its host asks for it (render.js `outcomes`, which only the thread's
// `cardsEl` passes): a command's row ends in a green ✓ with what it returned or a red ✗ with its exit code, from the
// call's own ok and exit code; a refused call's status is red, as a failure's (a status is a pill everywhere: aqua.css).
// The chat's own rows are as they were.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { stubDocument } from "./helpers/dom-stub.js";
import { alignEvents } from "../src/ui/harness/lib/labels.js";
import { toolSummary } from "../src/cli/chat-tools.js";
import { archivedRows, roundRows } from "../src/ui/harness/conversation/tools/render.js";

/** @type {ReturnType<typeof stubDocument>} */
let doc;
before(() => {
  doc = stubDocument();
});
after(() => doc.restore());

/** @param {string} id @param {string} [name] @param {Record<string, any>} [input] */
const start = (id, name = "bash", input = { command: "npm test" }) => ({ type: "tool-start", round: 1, name, args: String(input.command ?? input.path ?? ""), id, input, ts: Date.now() - 2000 });
/** @param {string} id @param {Record<string, any>} [more] @param {string} [name] */
const end = (id, more = {}, name = "bash") => ({ type: "tool-end", round: 1, name, ok: true, ms: 300, id, chars: 2, preview: "ok", ...more });
/** The round's rows, as the thread draws them (`outcomes`) or the chat does. @param {any[]} events @param {object} [o] @returns {any[]} */
const rows = (events, o = { outcomes: true }) => roundRows(alignEvents(events).byRound.get(1), o);
/** A row as it reads: its words after its verb, its outcome (its tone and words), and its status (its classes and words). @param {any} row */
const said = (row) => {
  const out = row.querySelector(".tool-outcome");
  const status = row.querySelector(".tool-status");
  return [row.querySelector(".tool-secondary")?.textContent ?? "", out ? `${out.className.replace("tool-outcome ", "")} ${out.textContent}` : null, status ? `${status.className} ${status.textContent}` : null];
};

// (fails before: yes — the thread drew a command's end as the chat does, "exit 1 · 2 chars" in the row's quiet words,
// no mark, no color)
test("in the thread a command ends in ✓ with what it returned, or ✗ with its exit code; a failure says it once", () => {
  assert.deepEqual(said(rows([start("a"), end("a", { exitCode: 0 })])[0]), ["npm test", "is-ok 2 chars", null], "ran through: ✓ and its size");
  assert.deepEqual(said(rows([start("b"), end("b", { ok: false, exitCode: 1 })])[0]), ["npm test", "is-bad exit 1", null], "failed with its code: ✗ exit 1, no Failed beside it");
  assert.deepEqual(said(rows([start("c"), end("c", { exitCode: 2 })])[0]), ["npm test", "is-bad exit 2", null], "a code other than 0 is no success, whatever its runner said");
  assert.deepEqual(said(rows([start("d"), end("d")])[0]), ["npm test", "is-ok 2 chars", null], "a runner that reports no code: its ok");
  assert.equal(rows([start("b2"), end("b2", { ok: false, exitCode: 1 })])[0].querySelector(".tool-outcome").getAttribute("title"), "It exited with 1 · 2 chars", "its facts on hover");
  assert.deepEqual(said(rows([start("e"), end("e", { ok: false })])[0]), ["npm test · 2 chars", null, "tool-status Failed"], "failed with no code: its status says it");
  assert.deepEqual(said(rows([start("f")])[0]).slice(1), [null, null], "running: no end yet");
});

// (fails before: yes — Refused stood in the gray of a call stopped or denied, as the chat draws it)
test("in the thread a refused call's status is red, as a failure's; the other ways a call stops stay quiet", () => {
  assert.deepEqual(said(rows([start("r"), end("r", { ok: false, refused: true, rule: "Bash(rm:*)" })])[0]), ["npm test · rule Bash(rm:*)", null, "tool-status Refused"]);
  assert.deepEqual(said(rows([start("n"), end("n", { ok: false, declined: true })])[0]).slice(1), [null, "tool-status soft Denied"]);
  assert.deepEqual(said(rows([start("g"), end("g", { background: "bg_1" })])[0]).slice(1), [null, "tool-status soft In the background"], "moved to the background: no end of its own yet");
  const read = rows([start("x", "read", { path: "src/a.js" }), end("x", { ok: false, preview: "ENOENT" }, "read")])[0];
  assert.deepEqual(said(read).slice(1), [null, "tool-status Failed"], "any call's failure; only a command has a ✓ or a ✗");
  const group = rows([start("p"), end("p", { exitCode: 0 }), start("q"), end("q", { ok: false, exitCode: 1 })]);
  assert.equal(group.length, 1, "two commands, one group");
  assert.equal(group[0].querySelector(".tool-status").textContent, "1 failed", "its failed count");
  assert.deepEqual(group[0].querySelectorAll(".tool-children .tool-outcome").map((/** @type {any} */ o) => o.textContent), ["2 chars", "exit 1"], "each command in it says how it ended");
});

test("the CLI and chat agree on stops and refusals saved by older releases", () => {
  for (const [result, status, word] of [
    ["Not run: the developer objected before it ran.", "vetoed", "Stopped"],
    ["Not run: the developer stopped the turn before it ran.", "stopped", "Stopped"],
    ["Stopped: the client disconnected while this call ran.", "stopped", "Stopped"],
    ["Error: Command stopped with the turn after 2 seconds", "stopped", "Stopped"],
    ["Error: Command timed out after 2 seconds", "failed", "Failed"],
  ]) {
    const item = { name: "bash", input: { command: "npm test" }, isError: true, result };
    assert.equal(toolSummary(item).status, status);
    assert.equal(archivedRows([item])[0].querySelector(".tool-status")?.textContent, word);
  }
});

test("a blocked command never reads as Ran or counts the refusal as output", () => {
  for (const commandNote of ["declined", "vetoed", "refused", "stopped"]) {
    const events = [start("a"), end("a", { ok: false, commandNote })];
    const saved = [{ name: "bash", input: { command: "npm test" }, isError: true, commandNote, result: "not run", resultChars: 7 }];
    for (const row of [rows(events)[0], archivedRows(saved)[0]]) {
      assert.notEqual(row.querySelector(".tool-kind").textContent, "Ran");
      if (commandNote !== "stopped") assert.doesNotMatch(row.textContent, /chars/);
    }
  }
});

test("Codex command notes in a reloaded transcript show the result and preserve diagnostic text", () => {
  const tool = { name: "grep", input: { pattern: "elm" }, result: "", isError: true, exitCode: 1 };
  const row = (/** @type {object} */ fields) => archivedRows([{ ...tool, ...fields }])[0];
  assert.match(row({ commandNote: "no-match" }).textContent, /No matches/);
  assert.match(row({ commandNote: "limited", result: "a:1:elm" }).textContent, /Results limited/);
  const error = row({ exitCode: 2, result: "rg: missing" });
  assert.match(error.textContent, /exit 2/);
  assert.match(error.textContent, /Failed/);
  assert.doesNotMatch(error.textContent, /1 hit/);
  assert.match(row({ commandNote: "stopped" }).textContent, /Stopped/);
  assert.match(row({ commandNote: "declined" }).textContent, /Denied/);
});

test("Codex command notes survive live and saved worker rows without a success mark or a false failure count", () => {
  const limit = [start("a"), end("a", { ok: false, exitCode: 1, commandNote: "limited" })];
  const empty = [start("b", "grep", { pattern: "elm" }), end("b", { ok: false, exitCode: 1, commandNote: "no-match", preview: "", chars: 0 }, "grep")];
  const error = [start("c"), end("c", { ok: false, exitCode: 1, preview: "error" })];
  for (const outcomes of [false, true]) {
    const shown = (/** @type {any[]} */ events) => rows(JSON.parse(JSON.stringify(events)), { outcomes })[0];
    for (const [events, word] of /** @type {[any[], string][]} */ ([[limit, "Results limited"], [empty, "No matches"]])) {
      const row = shown(events);
      assert.equal(row.querySelector(".tool-status.soft")?.textContent, word);
      assert.match(row.textContent, /exit 1/);
      assert.equal(row.querySelector(".tool-outcome"), null);
      assert.equal(row.querySelector(".term-out.fail"), null);
    }
    const group = shown([...limit, ...error]);
    assert.equal(group.querySelector(".tool-status").textContent, "1 failed");
    assert.doesNotMatch(group.textContent, /2 failed/);
    assert.equal(group.textContent.match(/1 failed/g)?.length, 1, group.textContent);
    assert.match(shown([start("n"), end("n", { ok: false, commandNote: "declined" })]).textContent, /Denied/);
    assert.match(shown([start("s"), end("s", { ok: false, commandNote: "stopped" })]).textContent, /Stopped/);
    assert.match(shown([start("m"), end("m", { ok: false, exitCode: 2, commandNote: "no-match" })]).textContent, /exit 2/);
  }
});

// (fails before: no — the chat's own rows are pinned as they stand: none of this reaches them)
test("the chat's own rows draw as they did: the exit code in their words, statuses in words", () => {
  const chat = (/** @type {any[]} */ events) => said(rows(events, {})[0]);
  assert.deepEqual(chat([start("a"), end("a", { exitCode: 0 })]), ["npm test · exit 0 · 2 chars", null, null]);
  assert.deepEqual(chat([start("b"), end("b", { ok: false, exitCode: 1 })]), ["npm test · exit 1 · 2 chars", null, "tool-status Failed"]);
  assert.deepEqual(chat([start("r"), end("r", { ok: false, refused: true, rule: "Bash(rm:*)" })]), ["npm test · rule Bash(rm:*)", null, "tool-status soft Refused"]);
});
