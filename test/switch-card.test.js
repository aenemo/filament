// The card over a chat's running turn for a change of its model or effort made while it runs (the owner's of 12-05: "i
// should be able to switch models and efforts in a running turn"), and what the page keeps of it: what changed and the
// two answers, what each does and costs, the forms a move to another engine carries, the faces once answered, a turn that
// could not follow it, and a move under way, which holds what is sent until the turn Filament starts there has ended.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { moveChoices, switchedWhat, switchNowCard, switchWaitsWords, whenChoices } from "../src/ui/harness/conversation/interaction.js";
import { prettyModel } from "../src/ui/harness/lib/families.js";
import { waitsForYou } from "../src/ui/harness/lib/overview.js";
import { alignEvents, alignOnto, boxSteers, canTakeBack, steerWords } from "../src/ui/harness/lib/labels.js";
import { steerEl } from "../src/ui/harness/conversation/timeline.js";
import { newestOnRecord, transcriptTurns, mergedTurns } from "../src/ui/harness/conversation/history.js";
import { turnEnded } from "../src/ui/harness/composer/queue.js";
import { CARRY_WORDS } from "../src/ui/lib/context-words.js";
import { stubDocument, stubFocus } from "./helpers/dom-stub.js";
import { APP_SRC, lift } from "./helpers/app-lift.js";

const tick = () => new Promise((r) => setImmediate(r));

/** What a loop turn runs on: Claude Opus 5.5 at High. */
const ON = Object.freeze({ upstream: "anthropic", agent: false, base: "claude-opus-5-5", effort: "high", fast: false, flex: false, window: 200_000, name: "anthropic/claude-opus-5-5" });
/** The same model at Low: its cache written once more. @type {any} */
const EFFORT = Object.freeze({ id: 3, kind: "effort", changed: ["effort"], cache: "rewrites", account: false, name: "anthropic/claude-opus-5-5", to: { ...ON, effort: "low" }, problem: null, follows: null, carry: null, cannot: null });
/** Another model on the loop. @type {any} */
const MODEL = Object.freeze({ id: 4, kind: "model", changed: ["model"], cache: "cold", account: false, name: "zai/glm-5.3", to: { ...ON, upstream: "zai", base: "glm-5.3", effort: null }, problem: null, follows: null, carry: null, cannot: null });
/** A move to Claude Code, a coding agent: another engine. @type {any} */
const ENGINE = Object.freeze({ id: 5, kind: "engine", changed: ["agent", "upstream"], cache: "cold", account: false, name: "cc/claude-sonnet-5-5", to: { upstream: "cc", agent: true, agentKey: "cc", base: "claude-sonnet-5-5", effort: null, fast: false, flex: false }, problem: null, follows: null, carry: null, cannot: null });
/** What a level weighs: the turn holds 84K. */
const W_EFFORT = Object.freeze({ id: "3", kind: "effort", cache: "rewrites", running: true, held: 84_000, window: 200_000, usable: 170_000, fits: true, writer: null, question: null, forms: null });
/** What the move to Claude Code weighs: its question and each form its fresh session carries, the running turn in it. */
const W_ENGINE = Object.freeze({
  id: "5", kind: "engine", cache: "cold", running: true, held: 84_000, window: null, usable: null, fits: null, writer: null,
  question: {
    from: { upstream: "anthropic", name: "Claude Opus 5.5", model: "claude-opus-5-5" }, to: { upstream: "cc", name: "Claude Code", model: "claude-sonnet-5-5" },
    account: false, sameModel: false, resumes: false, compacted: false, suggested: "fold", session: "words", window: 200_000, usable: 170_000, own: 20_000,
    handoff: { way: "summary", by: "Claude Opus 5.5", cache: { state: "warm", idleMs: 0, ttlMs: 3_600_000, leftMs: 3_600_000 } },
    side: { way: "side", by: "Haiku", cache: null },
  },
  forms: { plain: { tokens: 90_000, fixed: 0, whole: 90_000 }, "fold+2": { tokens: 60_000, fixed: 0, whole: 60_000 }, fold: { tokens: 30_000, fixed: 0, whole: 30_000 }, words: { tokens: 12_000, fixed: 0, whole: 12_000 } },
});
const FOLDED = /** @type {{ name: string }} */ (CARRY_WORDS.find((x) => x.id === "fold")).name;

/** The card's words: its title and its message. @param {any} el */
const wordsOf = (el) => [el.querySelector(".ix-ask-title").textContent, el.querySelector(".ix-error-msg").textContent];
/** The buttons its foot shows. @param {any} el */
const actsOf = (el) => el.querySelector(".ix-error-acts").querySelectorAll("button").filter((/** @type {any} */ b) => !b.classList.contains("hidden")).map((/** @type {any} */ b) => b.textContent);
/** A foot button the card shows, by its words: two faces' buttons may share them. @param {any} el @param {string} words */
const actOf = (el, words) => el.querySelector(".ix-error-acts").querySelectorAll("button").find((/** @type {any} */ b) => b.textContent === words && !b.classList.contains("hidden"));
/** The two answers as rows: name (its tag aside), checked, refused, its tag. @param {any} el */
const rowsOf = (el) => el.querySelector(".ix-ask-ways").querySelectorAll(".ix-way").map((/** @type {any} */ r) => {
  const b = r.querySelector("b");
  const tag = String(b.querySelector(".ix-choice-tag")?.textContent || "");
  return [b.textContent.slice(0, b.textContent.length - tag.length), r.getAttribute("aria-checked"), r.getAttribute("aria-disabled"), tag];
});
/** The forms a move carries, as capsules: name, checked. @param {any} el */
const formsOf = (el) => el.querySelector(".ix-ask-carry").querySelectorAll(".ix-choice").map((/** @type {any} */ b) => [b.querySelector("b").textContent, b.getAttribute("aria-checked")]);
// (fails before: yes — no card read a change made while the turn runs: none of these functions was there)
describe("what the card says of a change made while the turn runs", () => {
  test("what changed, each side as a person reads it", () => {
    assert.equal(switchedWhat(ON, { ...EFFORT, changed: ["codexSpeed"], to: { ...ON, codexSpeed: "fast" } }), "Codex speed from Inherit to Fast");
    assert.equal(switchedWhat(ON, EFFORT), "the effort from High to Low");
    assert.equal(switchedWhat({ ...ON, effort: null }, EFFORT), "the effort from the model's default to Low");
    assert.equal(switchedWhat(ON, MODEL), "the model from Claude Opus 5.5 to GLM-5.3");
    assert.equal(switchedWhat({ ...ON, upstream: "cc" }, { ...MODEL, kind: "engine", changed: ["upstream"], account: true, to: { ...ON, upstream: "cc-play" } }), "the account from cc to cc-play");
    assert.equal(switchedWhat(ON, { ...MODEL, changed: ["model", "effort", "fast"], to: { ...MODEL.to, effort: "low", fast: true } }), "the model from Claude Opus 5.5 to GLM-5.3, the effort from High to Low and fast mode on");
  });

  test("the two answers: the step recommended with what it does and costs, or the next turn", () => {
    const sw = (/** @type {any} */ p) => ({ on: ON, pending: p, move: null });
    assert.deepEqual(whenChoices(sw(EFFORT), W_EFFORT), [
      { id: "step", label: "At its next step", line: "The turn goes on with it from its next step, its cache written once more (≈84K).", recommended: true, disabled: false },
      { id: "next", label: "From its next turn", line: "This turn finishes as it runs now, and your next message runs on the change.", recommended: false, disabled: false },
    ]);
    assert.equal(whenChoices(sw({ ...EFFORT, cache: "keeps" }), W_EFFORT)[0].line, "The turn goes on with it from its next step, its cache kept.", "a level the model takes per message keeps the cache");
    assert.equal(whenChoices(sw(EFFORT), null)[0].line, "The turn goes on with it from its next step, its cache written once more.", "not weighed yet: no figure");
    assert.equal(whenChoices(sw(MODEL), { ...W_EFFORT, kind: "model" })[0].line, "GLM-5.3 takes the turn from its next step, reading it (≈84K): nothing of it is cached there yet.");
    assert.equal(whenChoices(sw(MODEL), { ...W_EFFORT, kind: "model", fits: false, usable: 64_000, writer: /** @type {any} */ ({ way: "summary", by: "Claude Opus 5.5", cache: null }) })[0].line,
      "GLM-5.3 takes the turn from its next step, reading it (≈84K): nothing of it is cached there yet. It is past GLM-5.3's line at 64K: Claude Opus 5.5 writes a summary first.");
    assert.equal(whenChoices({ on: { ...ON, agent: true }, pending: MODEL, move: null }, null)[0].line, "GLM-5.3 takes the turn from its next step, in the same session, reading it: nothing of it is cached there yet.", "a coding agent's model in its own session");
    assert.deepEqual(whenChoices(sw(ENGINE), W_ENGINE).map((o) => o.line), [
      "The turn ends at its next step, and Claude Code starts the next turn from there, carrying the chat as chosen below.",
      "This turn finishes on Claude Opus 5.5, and your next message asks how Claude Code starts.",
    ]);
    const refused = whenChoices(sw({ ...MODEL, problem: "no key for zai" }), null)[0];
    assert.deepEqual([refused.line, refused.recommended, refused.disabled], ["No turn could run on GLM-5.3 now: no key for zai.", false, true]);
  });

  test("when the next step comes, from what the turn does now, and what a turn that ends first leaves", () => {
    assert.equal(switchWaitsWords("asks", "effort", "Claude Opus 5.5"), "Its next step comes once you answer what it asks. If the turn finishes first, a message held for the switch starts the next turn. Without one, your next message runs on the change.");
    assert.equal(switchWaitsWords("acting", "engine", "Claude Code"), "Its next step comes once the call running now ends. If the turn finishes first, a message held for the switch starts the next turn. Without one, your next message asks how Claude Code starts.");
    assert.equal(switchWaitsWords(null, "model", "GLM-5.3"), "Its next step comes once its next call ends. If the turn finishes first, a message held for the switch starts the next turn. Without one, your next message runs on the change.");
  });

  // (fails before: yes — the lead's X12 B: a fitting form went before a summary from the warm cache, the window whole)
  test("what a move carries: into a coding agent each form and a summary written first, into the loop the copy or a summary", () => {
    assert.equal(moveChoices(null), null);
    assert.equal(moveChoices({ ...W_EFFORT }), null, "no question: no move");
    assert.deepEqual(moveChoices(W_ENGINE)?.ways.map((o) => [o.id, o.recommended]), [["plain", false], ["fold+2", false], ["fold", false], ["words", false], ["handoff", true], ["side", false]], "past the instant line, the summary from the warm cache (B2)");
    // The owner's order of 12-19: the window whole where it is small, then the warm summary, then the instant fold.
    const instant = { ...W_ENGINE, question: { ...W_ENGINE.question, fold: { after: 9_000, turns: 3, now: 60_000, instant: true } } };
    assert.deepEqual(moveChoices(instant)?.ways.map((o) => [o.id, o.recommended]), [["plain", false], ["fold+2", false], ["fold", false], ["words", false], ["handoff", true], ["side", false]], "the summary from the warm cache before the instant fold (B2)");
    const coldWriter = { ...instant, question: { ...instant.question, handoff: { ...instant.question.handoff, cache: { state: "cold", idleMs: 4_000_000, ttlMs: 3_600_000, leftMs: 0 } } } };
    assert.deepEqual(moveChoices(coldWriter)?.ways.map((o) => [o.id, o.recommended]), [["plain", false], ["fold+2", false], ["fold", true], ["words", false], ["handoff", false], ["side", false]], "no warm writer: Folded within the instant line, no model call (B3)");
    const small = { ...instant, question: { ...instant.question, small: true } };
    assert.deepEqual(moveChoices(small)?.ways.map((o) => [o.id, o.recommended]), [["plain", true], ["fold+2", false], ["fold", false], ["words", false], ["handoff", false], ["side", false]], "a window within the instant line goes whole (B1)");
    const intoLoop = { ...W_ENGINE, question: { ...W_ENGINE.question, loop: true, suggested: "send", held: 84_000, to: { upstream: "zai", name: "GLM-5.3", model: "glm-5.3" } } };
    assert.deepEqual(moveChoices(/** @type {any} */ (intoLoop))?.ways.map((o) => o.id), ["send", "handoff", "side"]);
  });
});

// (fails before: yes — no such card)
describe("the card over the running turn", () => {
  /** @type {ReturnType<typeof stubDocument>} */
  let doc;
  before(() => {
    doc = stubDocument();
  });
  after(() => doc.restore());

  test("asked: what changed, the step recommended, the act by the answer chosen; each answer said once", async () => {
    /** @type {any[]} */
    const said = [];
    const el = /** @type {any} */ (switchNowCard({ on: ON, pending: EFFORT, move: null }, { weights: async () => W_EFFORT, waits: () => "acting", onAnswer: (when, carry) => (said.push([when, carry]), true), kept: {} }));
    assert.deepEqual(wordsOf(el), ["Switch now, or from the next turn?", "You changed the effort from High to Low while this turn runs on Claude Opus 5.5."]);
    assert.deepEqual(rowsOf(el), [["At its next step", "true", null, "Recommended"], ["From its next turn", "false", null, ""]]);
    assert.deepEqual(actsOf(el), ["Switch at its next step"]);
    assert.equal(actOf(el, "Switch at its next step").title, "The turn takes the change at its next step");
    assert.equal(el.querySelector(".ix-switch-waits").textContent, "Its next step comes once the call running now ends. If the turn finishes first, a message held for the switch starts the next turn. Without one, your next message runs on the change.");
    await tick();
    assert.deepEqual(el.querySelectorAll(".ix-ask-fact").map((/** @type {any} */ f) => f.textContent), ["This turn holds ≈84K", "Claude Opus 5.5: its line at 170K of 200K"]);
    assert.match(rowsOf(el)[0][0], /^At its next step$/);
    assert.equal(el.querySelector(".ix-ask-ways").querySelectorAll(".ix-way-line")[0].textContent, "The turn goes on with it from its next step, its cache written once more (≈84K).", "the step's cost once weighed");
    actOf(el, "Switch at its next step").dispatch("click");
    actOf(el, "Switch at its next step").dispatch("click");
    assert.deepEqual(said, [["step", null]], "said once: the card waits for the server's switch");
    assert.equal(actOf(el, "Switch at its next step").disabled, true);

    const later = /** @type {any} */ (switchNowCard({ on: ON, pending: EFFORT, move: null }, { onAnswer: (when, carry) => (said.push([when, carry]), true), kept: {} }));
    later.querySelector(".ix-ask-ways").querySelectorAll(".ix-way")[1].dispatch("click");
    assert.deepEqual(rowsOf(later).map((r) => r[1]), ["false", "true"]);
    assert.equal(later.querySelector(".ix-switch-waits").classList.contains("hidden"), true, "the next turn waits for no step");
    actOf(later, "From its next turn").dispatch("click");
    assert.deepEqual(said.at(-1), ["next", null]);
  });

  // (fails before: yes — the owner's of 12-07: with Ask before a handoff off the card still asked, "it should be automatic
  // and seamless")
  test("a change no card asks about (asks false): one quiet line of what the turn does with it, nothing to answer", () => {
    /** @param {any} p */
    const line = (p) => /** @type {any} */ (switchNowCard({ on: ON, pending: { ...p, asks: false }, move: null }, { onAnswer: () => true, kept: {} }));
    const taken = line({ ...EFFORT, follows: true });
    assert.ok(taken.classList.contains("ix-switch-line"));
    assert.equal(taken.textContent, "Switching the effort from High to Low at its next step");
    assert.equal(taken.querySelectorAll("button").length, 0, "nothing to answer");
    assert.equal(line({ ...ENGINE, follows: true }).textContent, "Moving to Claude Sonnet 5.5 at its next step");
    assert.equal(line({ ...MODEL, problem: "no key for zai." }).textContent, "The model from Claude Opus 5.5 to GLM-5.3 at the next turn: this turn cannot run on GLM-5.3 (no key for zai)");
    assert.equal(line({ ...MODEL, stays: "cc takes a change of its model at its next turn" }).textContent, "The model from Claude Opus 5.5 to GLM-5.3 at the next turn: cc takes a change of its model at its next turn");
    assert.equal(line({ ...MODEL, follows: false }).textContent, "The model from Claude Opus 5.5 to GLM-5.3 at the next turn", "an answer of next from a shell stands");
    assert.ok(/** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, asks: true }, move: null }, { kept: {} })).classList.contains("ix-switch-now"), "asked: the card");
  });

  // (fails before: yes — a pick and the figures' arrival drew the radios anew: the focus fell to the page, as Space on one
  // and a click both did in Chromium, and the arrows moved nothing (the review of 12-06))
  test("the keyboard keeps its place: a pick, the figures' arrival and the arrows leave the focus on the choice's radio, the group one Tab stop", async () => {
    const unfocus = stubFocus();
    try {
      /** @type {(w: any) => void} */
      let weighed = () => {};
      const el = /** @type {any} */ (switchNowCard({ on: ON, pending: ENGINE, move: null }, { weights: () => new Promise((r) => (weighed = r)), onAnswer: () => true, kept: {} }));
      doc.document.body.append(el);
      const ways = el.querySelector(".ix-ask-ways");
      const radios = () => ways.querySelectorAll(".ix-way");
      const focused = () => /** @type {any} */ (doc.document).activeElement;
      assert.deepEqual(radios().map((/** @type {any} */ r) => r.getAttribute("tabindex")), ["0", "-1"], "one Tab stop: the one chosen");
      radios()[0].focus();
      weighed(W_ENGINE);
      await tick();
      await tick();
      assert.equal(focused(), radios()[0], "the figures' arrival keeps it");
      // Space on a radio is its click.
      radios()[1].focus();
      radios()[1].dispatch("click");
      assert.deepEqual(rowsOf(el).map((r) => r[1]), ["false", "true"]);
      assert.equal(focused(), radios()[1], "a pick keeps it");
      assert.deepEqual(radios().map((/** @type {any} */ r) => r.getAttribute("tabindex")), ["-1", "0"]);
      // The arrows move the choice and the focus with it, the ends wrapping.
      ways.dispatch("keydown", { key: "ArrowUp", target: focused() });
      assert.deepEqual([rowsOf(el).map((r) => r[1]), focused()], [["true", "false"], radios()[0]]);
      ways.dispatch("keydown", { key: "ArrowUp", target: focused() });
      assert.deepEqual([rowsOf(el).map((r) => r[1]), focused()], [["false", "true"], radios()[1]]);
      ways.dispatch("keydown", { key: "ArrowRight", target: focused() });
      assert.deepEqual([rowsOf(el).map((r) => r[1]), focused()], [["true", "false"], radios()[0]]);
      // The forms a move carries: the same.
      const forms = el.querySelector(".ix-ask-carry").querySelector(".ix-choices");
      const capsules = () => forms.querySelectorAll(".ix-choice");
      capsules()[2].focus();
      forms.dispatch("keydown", { key: "ArrowDown", target: focused() });
      assert.deepEqual([formsOf(el)[3], focused()], [["Words", "true"], capsules()[3]]);
      assert.deepEqual(capsules().map((/** @type {any} */ c) => c.getAttribute("tabindex")), ["-1", "-1", "-1", "0", "-1", "-1"]);
      capsules()[5].focus();
      capsules()[5].dispatch("click");
      assert.equal(focused(), capsules()[5]);

      // A choice that cannot be taken is no stop: the arrows pass it by.
      const refused = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, problem: "no route takes it" }, move: null }, { onAnswer: () => true, kept: {} }));
      doc.document.body.append(refused);
      const rows = refused.querySelector(".ix-ask-ways");
      assert.deepEqual(rows.querySelectorAll(".ix-way").map((/** @type {any} */ r) => r.getAttribute("tabindex")), ["-1", "0"]);
      rows.querySelectorAll(".ix-way")[1].focus();
      rows.dispatch("keydown", { key: "ArrowDown", target: focused() });
      assert.deepEqual([rowsOf(refused).map((r) => r[1]), focused()], [["false", "true"], rows.querySelectorAll(".ix-way")[1]]);
    } finally {
      unfocus();
    }
  });

  test("a move to another engine: its act waits for the forms to be weighed, then carries the one chosen", async () => {
    /** @type {any[]} */
    const said = [];
    /** @type {(w: any) => void} */
    let weighed = () => {};
    const kept = {};
    const el = /** @type {any} */ (switchNowCard({ on: ON, pending: ENGINE, move: null }, { weights: () => new Promise((r) => (weighed = r)), onAnswer: (when, carry) => (said.push([when, carry]), true), kept }));
    assert.deepEqual(actsOf(el), ["Move at its next step"]);
    assert.equal(actOf(el, "Move at its next step").disabled, true, "held until the forms are weighed");
    assert.equal(el.querySelector(".ix-ask-carry").querySelector(".ix-ask-hint").classList.contains("hidden"), false, "it says it weighs");
    actOf(el, "Move at its next step").dispatch("click");
    assert.deepEqual(said, []);
    weighed(W_ENGINE);
    await tick();
    await tick();
    assert.equal(el.querySelector(".ix-ask-carry").querySelector(".ix-ask-lead").textContent, "Claude Code's new session carries the chat as");
    assert.deepEqual(formsOf(el), [["Whole", "false"], ["Folded, newest 2 whole", "false"], [FOLDED, "false"], ["Words", "false"], ["Summary by Claude Opus 5.5 first", "true"], ["Summary by Haiku first", "false"]]);
    assert.equal(actOf(el, "Move at its next step").disabled, false);
    el.querySelector(".ix-ask-carry").querySelectorAll(".ix-choice")[5].dispatch("click");
    assert.equal(formsOf(el)[5][1], "true", "the side model's summary picked");
    actOf(el, "Move at its next step").dispatch("click");
    assert.deepEqual(said, [["step", "side"]]);

    const next = /** @type {any} */ (switchNowCard({ on: ON, pending: ENGINE, move: null }, { weights: () => new Promise(() => {}), onAnswer: (when, carry) => (said.push([when, carry]), true), kept: {} }));
    next.querySelector(".ix-ask-ways").querySelectorAll(".ix-way")[1].dispatch("click");
    assert.equal(next.querySelector(".ix-ask-carry").classList.contains("hidden"), true, "the next turn's start asks for its own carry");
    assert.equal(actOf(next, "From its next turn").disabled, false, "not held by a weighing it needs not");
    actOf(next, "From its next turn").dispatch("click");
    assert.deepEqual(said.at(-1), ["next", null]);
  });

  // (fails before: yes — the owner's of 12-07: a move into the loop offered no instant fold, nor a side model picked for
  // the side model's summary, as the compaction card has it)
  test("a move into the loop: the instant fold among its ways, the side model picked goes with a side summary's answer, and the answered card says each", async () => {
    /** @type {any[]} */
    const said = [];
    /** @type {(name: string) => void} */
    let pick = () => {};
    const fromAgent = { ...ON, upstream: "cc", agent: true };
    const INTO_LOOP = { ...ENGINE, name: "zai/glm-5.3", to: MODEL.to };
    const w = { ...W_ENGINE, forms: null, question: { ...W_ENGINE.question, loop: true, suggested: "send", held: 84_000, to: { upstream: "zai", name: "glm-5.3", model: "glm-5.3" }, fold: { after: 9_000, turns: 3 } } };
    /** @type {any} */
    const kept = {};
    const picker = (/** @type {(name: string) => void} */ onPick) => ((pick = onPick), { el: /** @type {any} */ (document.createElement("span")), set: () => {} });
    const el = /** @type {any} */ (switchNowCard({ on: fromAgent, pending: INTO_LOOP, move: null }, { weights: async () => /** @type {any} */ (w), onAnswer: (when, carry, sideModel) => (said.push([when, carry, sideModel]), true), writerPicker: picker, kept }));
    await tick();
    await tick();
    assert.deepEqual(formsOf(el).map(([n]) => n), ["Send as it is", "Summary by Claude Opus 5.5 first", "Summary by Haiku first", "Instant fold first"]);
    const once = el.querySelector(".ix-ask-once");
    assert.equal(once.classList.contains("hidden"), false, "the side model's row stands while its summary is listed");
    pick("zai/glm-5.3");
    assert.equal(formsOf(el)[2][0], `Summary by ${prettyModel("zai/glm-5.3")} first`, "the pick names the side's summary");
    el.querySelector(".ix-ask-carry").querySelectorAll(".ix-choice")[2].dispatch("click");
    actOf(el, "Move at its next step").dispatch("click");
    assert.deepEqual(said, [["step", "side", "zai/glm-5.3"]]);

    const fold = /** @type {any} */ (switchNowCard({ on: fromAgent, pending: INTO_LOOP, move: null }, { weights: async () => /** @type {any} */ (w), onAnswer: (when, carry, sideModel) => (said.push([when, carry, sideModel]), true), writerPicker: picker, kept: {} }));
    await tick();
    await tick();
    fold.querySelector(".ix-ask-carry").querySelectorAll(".ix-choice")[3].dispatch("click");
    actOf(fold, "Move at its next step").dispatch("click");
    assert.deepEqual(said.at(-1), ["step", "fold", null], "a fold goes with no side model");

    // Answered: what the next turn starts from, in the card's words.
    const sideSaid = /** @type {any} */ (switchNowCard({ on: fromAgent, pending: { ...INTO_LOOP, follows: true, carry: "side", sideModel: "zai/glm-5.3" }, move: null }, {}));
    assert.match(wordsOf(sideSaid)[1], new RegExp(`carrying a summary by ${prettyModel("zai/glm-5.3")}\\.$`));
    const foldSaid = /** @type {any} */ (switchNowCard({ on: fromAgent, pending: { ...INTO_LOOP, follows: true, carry: "fold" }, move: null }, {}));
    assert.match(wordsOf(foldSaid)[1], /carrying the chat folded first, with no model call\.$/);
    const owed = /** @type {any} */ (switchNowCard({ on: null, pending: null, move: { name: "zai/glm-5.3", carry: "fold", loop: true, phase: "owed" } }, {}));
    assert.match(wordsOf(owed)[1], /once its copy is folded: what you send now waits for that turn\.$/);
    // Into a coding agent, a fold is the form its fresh session carries.
    const agentFold = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...ENGINE, follows: true, carry: "fold" }, move: null }, {}));
    assert.match(wordsOf(agentFold)[1], new RegExp(`carrying ${FOLDED}\\.$`));
  });

  // (fails before: yes — the review of 12-07: the chip read "Choose a model" while a side model stood, a pick while the
  // answer went moved the chip alone, and Try again and Change sent the chat's side model in place of the one named)
  test("a move's side model picker names who writes from the start, is held while the answer goes, and Try again and Change keep the model the answer named", async () => {
    /** @type {any[]} */
    const said = [];
    /** @type {string[]} */
    const sets = [];
    /** @type {(string | null)[]} */
    const locks = [];
    const picker = () => ({ el: /** @type {any} */ (document.createElement("span")), set: (/** @type {string} */ n) => void sets.push(n), lock: (/** @type {string | null} */ why) => void locks.push(why) });
    const fromAgent = { ...ON, upstream: "cc", agent: true };
    const INTO_LOOP = { ...ENGINE, name: "zai/glm-5.3", to: MODEL.to };
    const w = { ...W_ENGINE, forms: null, question: { ...W_ENGINE.question, loop: true, suggested: "send", held: 84_000, to: { upstream: "zai", name: "glm-5.3", model: "glm-5.3" } } };
    /** @type {(went: unknown) => void} */
    let gives = () => {};
    const onAnswer = (/** @type {any} */ when, /** @type {any} */ carry, /** @type {any} */ sideModel) => (said.push([when, carry, sideModel]), new Promise((r) => (gives = r)));
    const el = /** @type {any} */ (switchNowCard({ on: fromAgent, pending: INTO_LOOP, move: null }, { weights: async () => /** @type {any} */ (w), onAnswer, writerPicker: picker, kept: {} }));
    await tick();
    await tick();
    assert.equal(sets.at(-1), "Haiku", "the chat's side model, named from the start");
    el.querySelector(".ix-ask-carry").querySelectorAll(".ix-choice")[2].dispatch("click");
    actOf(el, "Move at its next step").dispatch("click");
    assert.deepEqual([said.at(-1), typeof locks.at(-1)], [["step", "side", null], "string"], "held while the answer goes");
    gives("the turn ended first");
    await tick();
    await tick();
    assert.equal(locks.at(-1), null, "the card given back: the picker is free again");

    // Answered from a shell with a side model of its own: Try again sends that one, not the chat's.
    const cannot = /** @type {any} */ (switchNowCard({ on: fromAgent, pending: { ...INTO_LOOP, follows: true, carry: "side", sideModel: "brain-other", cannot: "its engine took no change" }, move: null }, { weights: async () => /** @type {any} */ (w), onAnswer, writerPicker: picker, kept: {} }));
    actOf(cannot, "Try at its next step again").dispatch("click");
    assert.deepEqual(said.at(-1), ["step", "side", "brain-other"]);
    // Change opens on the answer that stands: its way, and the side model it named.
    const answered = /** @type {any} */ (switchNowCard({ on: fromAgent, pending: { ...INTO_LOOP, follows: true, carry: "side", sideModel: "brain-other" }, move: null }, { weights: async () => /** @type {any} */ (w), onAnswer, writerPicker: picker, kept: {} }));
    await tick();
    await tick();
    actOf(answered, "Change").dispatch("click");
    assert.deepEqual(formsOf(answered)[2], [`Summary by ${prettyModel("brain-other")} first`, "true"]);
    assert.equal(sets.at(-1), "brain-other");
    actOf(answered, "Move at its next step").dispatch("click");
    assert.deepEqual(said.at(-1), ["step", "side", "brain-other"]);
  });

  // (fails before: yes — the card named each model by the id the move's question sends, where the model card makes it
  // readable: "while this turn runs on claude-sonnet-5-5-low", "Summary by claude-sonnet-5-5-low first", "How glm-5.3 starts")
  test("a move's sides as the server's question names them: each model as the pickers name it, a coding agent by its login's title", async () => {
    const onSonnet = { ...ON, base: "claude-sonnet-5-5", effort: "low", name: "anthropic/claude-sonnet-5-5-low" };
    const ids = /** @type {any} */ ({
      ...W_ENGINE,
      // A login the person named "cc": its title stands as they wrote it.
      question: { ...W_ENGINE.question, from: { upstream: "anthropic", name: "claude-sonnet-5-5-low", model: "claude-sonnet-5-5" }, to: { upstream: "cc", name: "cc", model: "claude-sonnet-5-5" }, handoff: { ...W_ENGINE.question.handoff, by: "claude-sonnet-5-5-low" }, side: { way: "side", by: "claude-haiku-4-5", cache: null } },
    });
    const toAgent = /** @type {any} */ (switchNowCard({ on: onSonnet, pending: ENGINE, move: null }, { weights: async () => ids, kept: {} }));
    await tick();
    await tick();
    assert.equal(wordsOf(toAgent)[1], "You changed the model from Claude Sonnet 5.5 Low to Claude Sonnet 5.5 while this turn runs on Claude Sonnet 5.5 Low.");
    assert.deepEqual(formsOf(toAgent).slice(-2).map((f) => f[0]), ["Summary by Claude Sonnet 5.5 Low first", "Summary by Claude Haiku 4.5 first"]);
    assert.equal(whenChoices({ on: onSonnet, pending: ENGINE, move: null }, ids)[1].line, "This turn finishes on Claude Sonnet 5.5 Low, and your next message asks how cc starts.");

    const onAgent = { upstream: "cc", agent: true, agentKey: "cc", base: "claude-sonnet-5-5", effort: null, fast: false, flex: false, window: null, name: "cc/claude-sonnet-5-5" };
    const intoLoop = /** @type {any} */ ({ ...ENGINE, name: "zai/glm-5.3", to: { ...ON, upstream: "zai", base: "glm-5.3", effort: null } });
    const loopW = /** @type {any} */ ({
      ...W_ENGINE,
      forms: null,
      question: {
        from: { upstream: "cc", name: "cc", model: "claude-sonnet-5-5" }, to: { upstream: "agent-loop", name: "glm-5.3", model: "glm-5.3" },
        account: false, sameModel: false, resumes: false, loop: true, fromAgent: true, compacted: false, suggested: "send", session: "words", window: 200_000, usable: 170_000, own: null, held: 42_000,
        handoff: { way: "self", by: "cc", cache: null }, side: { way: "side", by: "claude-haiku-4-5", cache: null },
      },
    });
    const toLoop = /** @type {any} */ (switchNowCard({ on: onAgent, pending: intoLoop, move: null }, { weights: async () => loopW, kept: {} }));
    await tick();
    await tick();
    assert.match(wordsOf(toLoop)[1], / while this turn runs on cc\.$/);
    assert.equal(toLoop.querySelector(".ix-ask-carry").querySelector(".ix-ask-lead").textContent, "How GLM-5.3 starts");
    assert.deepEqual(formsOf(toLoop).map((f) => f[0]), ["Send as it is", "Summary by cc first", "Summary by Claude Haiku 4.5 first"]);
    assert.deepEqual(whenChoices({ on: onAgent, pending: intoLoop, move: null }, loopW).map((o) => o.line), [
      "The turn ends at its next step, and GLM-5.3 starts the next turn from there, carrying the chat as chosen below.",
      "This turn finishes on cc, and your next message asks how GLM-5.3 starts.",
    ]);
  });

  test("a change no turn could run on now: the step refused, the next turn chosen", () => {
    const el = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...MODEL, problem: "no key for zai" }, move: null }, { kept: {} }));
    assert.deepEqual(rowsOf(el), [["At its next step", "false", "true", ""], ["From its next turn", "true", null, ""]]);
    el.querySelector(".ix-ask-ways").querySelectorAll(".ix-way")[0].dispatch("click");
    assert.deepEqual(rowsOf(el).map((r) => r[1]), ["false", "true"], "a refused row cannot be picked");
    assert.deepEqual(actsOf(el), ["From its next turn"]);
  });

  test("answered: the step said with the way back, the next turn said, a turn that could not follow says why", async () => {
    /** @type {any[]} */
    const said = [];
    const onAnswer = (/** @type {any} */ when, /** @type {any} */ carry) => (said.push([when, carry]), true);
    const step = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, follows: true }, move: null }, { onAnswer, kept: {} }));
    assert.deepEqual(wordsOf(step), ["Switching at its next step", "You changed the effort from High to Low: the turn follows from its next step."]);
    assert.deepEqual(actsOf(step), ["Wait for its next turn", "Change"]);
    actOf(step, "Wait for its next turn").dispatch("click");
    assert.deepEqual(said, [["next", null]]);

    /** @type {import("../src/ui/harness/conversation/interaction.js").SwitchNowKept} */
    const kept = {};
    const change = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, follows: true }, move: null }, { onAnswer, kept }));
    actOf(change, "Change").dispatch("click");
    assert.equal(wordsOf(change)[0], "Switch now, or from the next turn?", "Change asks again");
    assert.equal(kept.open, true, "kept for the card's next draw");

    const moving = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...ENGINE, follows: true, carry: "fold" }, move: null }, { weights: async () => W_ENGINE, onAnswer, kept: {} }));
    await tick();
    assert.deepEqual(wordsOf(moving), ["Moving to Claude Code at its next step", `This turn ends at its next step, and Filament starts the next turn on Claude Code, carrying ${FOLDED}.`]);

    const nextTurn = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, follows: false }, move: null }, { onAnswer, kept: {} }));
    assert.deepEqual(wordsOf(nextTurn), ["From its next turn", "You changed the effort from High to Low. This turn finishes as it runs now, and your next message runs on the change."]);
    assert.deepEqual(actsOf(nextTurn), ["Change"]);

    const cannot = /** @type {any} */ (switchNowCard({ on: { ...ON, agent: true }, pending: { ...MODEL, follows: false, cannot: "ag takes a change of its model or effort at its next turn, not inside the one running" }, move: null }, { onAnswer, kept: {} }));
    assert.deepEqual(wordsOf(cannot), ["It switches at the next turn", "This turn could not switch to GLM-5.3: ag takes a change of its model or effort at its next turn, not inside the one running. Your next message runs on it."]);
    assert.deepEqual(actsOf(cannot), ["Try at its next step again"]);
    actOf(cannot, "Try at its next step again").dispatch("click");
    assert.deepEqual(said.at(-1), ["step", null]);
  });

  // (fails before: yes — the lead's X2: a write without --now that joined a step answered before left the card saying
  // nothing of that answer, and only Change, two presses, took it back)
  test("a step answered before that a write for the next turn made wait: said on the card and the line, taken back in one press", () => {
    /** @type {any[]} */
    const said = [];
    const onAnswer = (/** @type {any} */ when, /** @type {any} */ carry) => (said.push([when, carry]), true);
    const asked = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...ENGINE, asks: true, follows: false }, move: null }, { onAnswer, kept: {} }));
    assert.deepEqual(wordsOf(asked), ["From its next turn", "You changed the model from Claude Opus 5.5 to Claude Sonnet 5.5. This turn finishes as it runs now, and your next message runs on the change."], "a write for the next turn answers the card: it asks no more");
    assert.deepEqual(actsOf(asked), ["Change"]);

    const waited = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...ENGINE, asks: true, follows: false, waited: true, carry: "fold" }, move: null }, { onAnswer, kept: {} }));
    assert.deepEqual(wordsOf(waited), ["From its next turn", "You changed the model from Claude Opus 5.5 to Claude Sonnet 5.5 for the next turn, so the move at its next step answered before waits for that turn too. This turn finishes as it runs now."]);
    assert.deepEqual(actsOf(waited), ["Move at its next step", "Change"]);
    actOf(waited, "Move at its next step").dispatch("click");
    actOf(waited, "Move at its next step").dispatch("click");
    assert.deepEqual(said, [["step", "fold"]], "the step again, with the form it carried, said once");
    const level = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, asks: true, follows: false, waited: true }, move: null }, { onAnswer, kept: {} }));
    assert.deepEqual(actsOf(level), ["Switch at its next step", "Change"]);

    const line = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, asks: false, follows: false, waited: true }, move: null }, { onAnswer, kept: {} }));
    assert.equal(line.textContent, "The effort from High to Low at the next turn: the switch at its next step answered before waits for that turn too");
    assert.equal(line.querySelectorAll("button").length, 0, "with Ask off nothing to answer");
  });

  test("a move under way says where the chat goes and that what is sent waits; none once that turn took the chat", () => {
    const name = "cc/claude-sonnet-5-5";
    const moving = /** @type {any} */ (switchNowCard({ on: null, pending: null, move: { name, carry: "side", phase: "moving" } }));
    assert.deepEqual(wordsOf(moving), ["Moving to Claude Sonnet 5.5", "This turn ends at this step, and Filament starts the next turn on Claude Sonnet 5.5, carrying a summary by the side model."]);
    assert.deepEqual(actsOf(moving), []);
    const owed = /** @type {any} */ (switchNowCard({ on: null, pending: null, move: { name, carry: "side", phase: "owed" } }));
    assert.equal(wordsOf(owed)[1], "This turn ended where you moved the chat. Filament starts the next turn on Claude Sonnet 5.5 once its summary is written: what you send now waits for that turn.");
    const free = /** @type {any} */ (switchNowCard({ on: null, pending: null, move: { name, carry: "fold", phase: "free" } }));
    assert.equal(wordsOf(free)[1], "This turn ended where you moved the chat. Filament starts the next turn on Claude Sonnet 5.5: what you send now waits for that turn.");
    assert.equal(switchNowCard({ on: null, pending: null, move: { name, carry: null, phase: "taken" } }), null, "that turn is drawn as any turn");
    assert.equal(switchNowCard({ on: ON, pending: null, move: null }), null, "nothing to ask");
  });

  test("an answer that could not go gives the card back with why; one on its way is held across a draw", async () => {
    /** @type {(v: unknown) => void} */
    let went = () => {};
    /** @type {import("../src/ui/harness/conversation/interaction.js").SwitchNowKept} */
    const kept = {};
    const el = /** @type {any} */ (switchNowCard({ on: ON, pending: EFFORT, move: null }, { onAnswer: () => new Promise((r) => (went = r)), kept }));
    actOf(el, "Switch at its next step").dispatch("click");
    const again = /** @type {any} */ (switchNowCard({ on: ON, pending: EFFORT, move: null }, { onAnswer: () => true, kept }));
    assert.equal(actOf(again, "Switch at its next step").disabled, true, "the answer on its way holds the card drawn again");
    went("Another tab writes this chat now");
    await tick();
    await tick();
    for (const card of [el, again]) {
      assert.equal(actOf(card, "Switch at its next step").disabled, false);
      assert.equal(card.querySelector(".ix-ask-note").textContent, "Another tab writes this chat now");
      assert.equal(card.querySelector(".ix-ask-note").classList.contains("hidden"), false);
    }
    const silent = /** @type {any} */ (switchNowCard({ on: ON, pending: EFFORT, move: null }, { onAnswer: () => false, kept: {} }));
    actOf(silent, "Switch at its next step").dispatch("click");
    await tick();
    assert.deepEqual([actOf(silent, "Switch at its next step").disabled, silent.querySelector(".ix-ask-note").classList.contains("hidden")], [false, true]);
  });

  // (fails before: yes — the review of the card: an answer that went stayed on its way in what the card keeps, and every
  // card drawn for the change after it held its buttons for good)
  test("an answer that went: the card the server's switch draws while it is on its way is given back once it went", async () => {
    /** @type {(v: unknown) => void} */
    let went = () => {};
    /** @type {any[]} */
    const said = [];
    /** @type {import("../src/ui/harness/conversation/interaction.js").SwitchNowKept} */
    const kept = {};
    const el = /** @type {any} */ (switchNowCard({ on: ON, pending: EFFORT, move: null }, { onAnswer: (when) => (said.push(when), new Promise((r) => (went = r))), kept }));
    actOf(el, "Switch at its next step").dispatch("click");
    const drawn = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, follows: true }, move: null }, { onAnswer: (when) => (said.push(when), true), kept }));
    assert.equal(actOf(drawn, "Wait for its next turn").disabled, true, "held while the answer is on its way");
    went(true);
    await tick();
    await tick();
    assert.equal(kept.going, undefined, "on its way no more");
    assert.deepEqual([actOf(drawn, "Wait for its next turn").disabled, actOf(drawn, "Change").disabled], [false, false]);
    actOf(drawn, "Wait for its next turn").dispatch("click");
    assert.deepEqual(said, ["step", "next"]);
    await tick();
    await tick();
    const later = /** @type {any} */ (switchNowCard({ on: ON, pending: { ...EFFORT, follows: false }, move: null }, { onAnswer: () => true, kept }));
    assert.ok(!actOf(later, "Change").disabled, "a card drawn after it is not held");
  });

  // (fails before: yes — a change a coding agent follows only at its next turn was asked about, the step recommended)
  test("a change the turn's engine follows only at its next turn says so, asking nothing", () => {
    const stays = "Claude Code takes a change of its model or effort at its next turn, not inside the one running";
    /** @type {any[]} */
    const asked = [];
    const el = /** @type {any} */ (switchNowCard({ on: { ...ON, agent: true }, pending: { ...EFFORT, stays }, move: null }, { weights: async () => (asked.push("weights"), W_EFFORT), onAnswer: () => true, kept: {} }));
    assert.deepEqual(wordsOf(el), ["It switches at the next turn", `You changed the effort from High to Low. ${stays}: your next message runs on it.`]);
    assert.deepEqual(actsOf(el), []);
    assert.equal(el.querySelector(".ix-switch-waits").classList.contains("hidden"), true);
    assert.deepEqual(asked, [], "nothing to weigh");
  });
});

// (fails before: yes — the page kept no switch, and a message sent while the chat moved ran before the turn that goes on)
describe("what the page keeps of a chat's switch", () => {
  /** @type {ReturnType<typeof stubDocument>} */
  let doc;
  before(() => {
    doc = stubDocument();
  });
  after(() => doc.restore());

  const page = (/** @type {Record<string, any>} */ more = {}) => {
    /** @type {Map<string, any>} */
    const chats = new Map();
    const seen = { drawn: /** @type {string[]} */ ([]), went: /** @type {string[]} */ ([]), drained: /** @type {string[]} */ ([]), toasts: /** @type {any[]} */ ([]), queues: /** @type {any[]} */ ([]), calls: /** @type {any[]} */ ([]) };
    const scope = {
      state: { currentId: "c1", holders: new Map() },
      chatOf: (/** @type {string} */ id) => chats.get(id) || null,
      transcript: { drawSwitching: (/** @type {any} */ c) => seen.drawn.push(c.id) },
      composer: { goOn: () => seen.went.push("goOn"), setQueue: (/** @type {any} */ st) => seen.queues.push(st) },
      toast: (/** @type {string} */ m, /** @type {string} */ k) => seen.toasts.push([m, k]),
      queueOf: (/** @type {any} */ c) => (c.queue ||= { items: [], paused: false }),
      drainElsewhere: async (/** @type {any} */ c) => seen.drained.push(c.id),
      compactingBetween: () => false,
      viewOnlyPage: () => false,
      followsStill: () => false,
      readOnlyWords: () => "This tab follows the chat",
      VIEW_ONLY_WORDS: "This device only views",
      errText: (/** @type {any} */ e) => String(e?.message || e),
      api: async (/** @type {string} */ path, /** @type {any} */ opts) => (seen.calls.push([path, opts?.body ?? null]), { switch: { on: ON, pending: { ...EFFORT, follows: true } } }),
      prettyModel,
      switchNowCard,
      waitsForYou,
      newestOnRecord,
      turnEnded,
      hydrate: async () => {},
      ...more,
    };
    const app = lift(["switchHeard", "readSwitch", "switchNowOf", "switchWeightsOf", "switchWaitsOf", "answerSwitchNow", "movingBetween", "moveHolder", "moveMade", "moveNotMade"], scope);
    /** @param {string} id @param {Record<string, any>} [f] */
    const chat = (id, f = {}) => {
      const c = { id, chainId: `k-${id}`, live: null, moveWait: false, queue: { items: [], paused: false }, turns: [{ n: 1, status: "done" }], ...f };
      chats.set(id, c);
      return c;
    };
    return { app, chat, seen, scope };
  };
  test("the new turn says which question it continues from its first event and on reload", async () => {
    const live = { on: { name: "cc/claude-sonnet-5-5" }, switchFrom: 48, pending: null, moving: null };
    const { app, chat } = page({ api: async () => ({ switch: live }) });
    const c = chat("c1");
    app.switchHeard(c, MOVE);
    app.switchHeard(c, { ...MOVES, moves: { ...MOVES.moves, switchFrom: 48 } });
    assert.match(app.switchNowOf(c).textContent, /message from turn 48/i);
    app.moveHolder(c, null);
    app.moveHolder(c, { window: "harness" });
    assert.match(app.switchNowOf(c).textContent, /Claude Sonnet 5.5.*continuing.*turn 48/i);
    const reloaded = chat("c2");
    await app.readSwitch(reloaded);
    assert.match(app.switchNowOf(reloaded).textContent, /Claude Sonnet 5.5.*continuing.*turn 48/i);
    app.switchHeard(reloaded, { ended: true });
    assert.equal(app.switchNowOf(reloaded), null);
  });

  test("a switched note follows its destination until confirmed, including on replay", () => {
    const start = { type: "run-start", kind: "coding-agent", meta: { agent: "Old", steer: "queued", holds: true } };
    const typed = { type: "steer", id: "s1", kind: "note", text: "first", from: "harness" };
    const destination = { id: 4, name: "chosen/model" };
    const ids = ["s1"];
    const log = /** @type {any[]} */ ([start, typed]);
    const cache = {};
    const note = (/** @type {any} */ e) => {
      log.push(e);
      const s = alignOnto(cache, log).steers.get("s1");
      assert.deepEqual(s, alignEvents(log).steers.get("s1"));
      return s;
    };
    const queued = note({ type: "steer-target", ids, destination });
    assert.match(steerWords(queued).state, /Waiting.*chosen\/model/);
    assert.equal(canTakeBack(queued, false), true);
    const blocked = note({ type: "steer-target", ids, blocked: true });
    assert.match(steerWords(blocked).state, /Held/);
    assert.equal(canTakeBack(blocked, false), true);
    note({ type: "steer-edit", id: "s1", text: "edited" });
    note({ type: "steer-target", ids, destination: { id: 5, name: "other/model" } });
    const sent = note({ type: "steer-sent", ids });
    assert.equal(canTakeBack(sent, false), false);
    assert.match(steerWords(sent).state, /Sending.*other\/model/);
    assert.equal(steerWords(note({ type: "round-start", round: 2 })).tone, "pending");
    const read = note({ type: "steer-read", ids });
    assert.equal(steerWords(read).tone, "read");
    assert.match(steerWords(read).state, /other\/model/);
    assert.equal(read.text, "edited");
    const release = alignEvents([start, { ...typed, destination }, { type: "steer-target", ids, destination: null }]);
    assert.equal(steerWords(release.steers.get("s1")).state, "Waits for Old's next tool call");
  });

  // (fails before: yes — returned notes had no action after the source turn settled)
  test("a switch returns the whole note to the draft only by a deliberate click", async () => {
    const destination = { id: 4, name: "chosen/model" };
    const typed = { type: "steer", id: "s1", kind: "note", text: "first", from: "harness", destination, images: [{ name: "a.png", ref: "ref" }] };
    for (const uncertain of [true, false]) {
      const s = alignEvents([typed, { type: "steer-return", ids: ["s1"], uncertain }]).steers.get("s1");
      const w = steerWords(s, { settled: true });
      assert.match(w.state, uncertain ? /unconfirmed/i : /not sent/i);
      const turn = { steers: [s] };
      const copied = /** @type {any[]} */ ([]);
      const file = { name: "a.png" };
      const { chat, scope, seen } = page({ steerFiles: async () => [file], composer: { takeBack: (/** @type {string} */ text, /** @type {any[]} */ files) => copied.push([text, files]) } });
      chat("c1", { turns: [turn] });
      const back = lift(["takeBackSteer"], scope);
      const row = /** @type {any} */ (steerEl(s, true, false, { onBack: (edit) => back.takeBackSteer(turn, s, edit) }));
      assert.deepEqual(copied, []);
      const copy = row.querySelector("button");
      assert.equal(copy.textContent, "Copy to draft");
      copy.click();
      await Promise.resolve();
      assert.deepEqual(copied, [["first", [file]]]);
      assert.deepEqual(seen.calls, []);
      assert.equal(turn.steers.length, 1);
    }
  });

  // (fails before: yes — no recovery after a switch, and Edit could discard an unreadable attachment)
  test("recovering a switched note keeps its pictures together in the originating draft", async () => {
    for (const action of ["copy", true]) {
      const file = { name: "a.png" };
      const next = { name: "new.png" };
      const s = { id: "s1", text: "original", files: [file.name], destination: { id: 4, name: "chosen/model" } };
      const turn = { steers: [s] };
      const writes = /** @type {any[]} */ ([]);
      let readable = false;
      const { chat, scope, seen } = page({
        transcript: { markSteers() {} },
        steerFiles: async () => readable ? [file] : [],
        draftFor: () => "newer",
        draftFilesFor: () => [next],
        saveDraft: (/** @type {any} */ c, /** @type {string} */ text) => writes.push([c.id, text]),
        saveDraftFiles: (/** @type {any} */ c, /** @type {any[]} */ files) => writes.push([c.id, files]),
        composer: { takeBack() { assert.fail("the visible draft must stay intact"); } },
      });
      chat("c1", { turns: [turn], live: action === "copy" ? null : { turn, runId: "r" } });
      chat("c2");
      const { takeBackSteer } = lift(["takeBackSteer"], scope);
      await takeBackSteer(turn, s, action);
      assert.match(seen.toasts[0][0], /picture could not be recovered/i);
      assert.deepEqual(seen.calls, []);
      assert.deepEqual(writes, []);
      assert.deepEqual(turn.steers, [s]);
      readable = true;
      const read = takeBackSteer(turn, s, action);
      scope.state.currentId = "c2";
      await read;
      assert.deepEqual(writes, [["c1", "original\n\nnewer"], ["c1", [file, next]]]);
      assert.equal(seen.calls.length, action === "copy" ? 0 : 1);
      assert.deepEqual(turn.steers, action === "copy" ? [s] : []);
    }
  });

  // (fails before: yes — a blocked note offered editing in words alone on an agent that reads via tool answers)
  test("a tail agent lets the person edit just the notes held for a switch, until handoff", () => {
    const start = { type: "run-start", kind: "coding-agent", meta: { agent: "A", steer: "tail" } };
    const typed = { type: "steer", id: "s1", kind: "note", text: "held", from: "harness" };
    const destination = { id: 8, name: "other/model" };
    const ids = [typed.id];
    const target = { type: "steer-target", ids, destination };
    const blocked = { type: "steer-target", ids, blocked: true };
    const back = (/** @type {any[]} */ events) => canTakeBack(alignEvents([start, ...events]).steers.get(typed.id), false);
    assert.equal(back([typed]), false);
    assert.equal(back([typed, target]), true);
    assert.equal(back([{ ...typed, destination }, blocked]), true);
    assert.equal(back([typed, target, blocked, { ...target, destination: null }]), false);
    assert.equal(back([typed, target, { type: "steer-sent", ids }]), false);
    assert.equal(back([typed, target, { type: "steer-return", ids }]), false);
  });

  // (fails before: yes — session receipts cleared the switch card and were lost on refresh)
  test("a receipt survives a reload and belongs to the original bubble alone", () => {
    const marked = /** @type {any[]} */ ([]);
    const { app, chat } = page({ transcript: { markSteers: (/** @type {any} */ t) => marked.push(t) } });
    const s = { id: "s", text: "held", kind: "note", destination: { name: "chosen/model" }, sent: true, move: 2 };
    const source = /** @type {any} */ ({ requestId: "r", n: 1, steers: [s], status: "done" });
    const step = { on: ON, pending: EFFORT, move: null };
    const c = chat("c1", { switching: step, turns: [source, { n: 2, steers: [] }] });
    const show = (/** @type {any} */ t) => steerWords(boxSteers([s], false, t.steerMove)[0], { settled: true });
    const send = (/** @type {string} */ status) => app.switchHeard(c, { type: "switch", steerMove: { ids: ["s"], status } });
    send("pending");
    assert.equal(show(source).tone, "pending");
    send("received");
    send("pending");
    assert.deepEqual(marked, [source, source]);
    assert.equal(show(source).tone, "read");
    assert.equal(c.switching.pending, EFFORT);
    const tr = { turns: [
      { n: 1, turnId: 10, requestIds: ["r"], steerMove: { ids: ["s"], status: "received" } },
      { n: 2, turnId: 11, by: "switch", requestIds: ["next"], receivedSteers: ["s"] },
    ] };
    const restored = transcriptTurns(tr);
    assert.equal(show(restored[0]).tone, "read");
    assert.deepEqual(restored[1].receivedSteers, ["s"]);
    const merged = mergedTurns([{ ...source, steerMove: undefined }], restored);
    assert.equal(show(merged[0]).tone, "read");
    const interrupted = transcriptTurns({ turns: [{ ...tr.turns[0], steerMove: { ids: ["s"], status: "uncertain" } }] });
    assert.match(show(interrupted[0]).state, /unconfirmed/i);
  });

  const MOVE = { type: "switch", on: ON, pending: { ...ENGINE, follows: true, carry: "fold" }, moving: { id: 5, name: "cc/claude-sonnet-5-5", carry: "fold" } };
  const MOVES = { type: "switch", ended: true, on: null, pending: null, moving: null, moves: { id: 5, name: "cc/claude-sonnet-5-5" } };

  test("a move's life: said at its step, owed at the turn's end, free, taken by the turn Filament starts, then what waited goes", async () => {
    const { app, chat, seen } = page();
    const c = chat("c1", { queue: { items: [{ text: "next" }], paused: false } });
    app.switchHeard(c, MOVE);
    assert.deepEqual(c.switching.move, { name: "cc/claude-sonnet-5-5", carry: "fold", phase: "moving" });
    assert.equal(app.movingBetween(c), true);
    assert.equal(app.movingBetween({ ...c, live: { turn: {} } }), false, "a turn of the page's own takes what is sent as it always does");
    c.moveWait = true;
    app.switchHeard(c, MOVES);
    assert.deepEqual([c.switching.on, c.switching.pending, c.switching.move], [null, null, { name: "cc/claude-sonnet-5-5", carry: "fold", phase: "owed", ended: true }]);
    app.moveHolder(c, null);
    assert.equal(c.switching.move.phase, "free");
    app.moveHolder(c, { window: "harness", own: true });
    app.moveHolder(c, { window: "move" });
    assert.equal(c.switching.move.phase, "free", "a coding agent's own turn or a folder's move is not the turn that goes on");
    app.moveHolder(c, { window: "harness" });
    assert.equal(c.switching.move.phase, "taken");
    assert.equal(app.switchNowOf(c), null, "that turn is drawn as any turn");
    assert.deepEqual(seen.went, [], "what waited waits for that turn's end");
    c.turns.push({ n: 2, status: "done" });
    app.moveHolder(c, null);
    assert.deepEqual([c.switching.move?.phase, c.moveWait, app.movingBetween(c)], ["ending", true, true], "while how it ended is read, what is sent waits behind");
    app.moveHolder(c, null);
    assert.equal(c.switching.move?.phase, "ending", "its end heard again changes nothing");
    await tick();
    assert.deepEqual([c.switching.move, c.moveWait], [null, false]);
    assert.deepEqual(seen.went, ["goOn"], "that turn finished: what waited goes, once");
    assert.ok(seen.drawn.length >= 5, "the shown chat's card drawn at each word");
  });

  test("the turn's end may come after the chat was given back, and another chat's queue drains from its own", async () => {
    const { app, chat, seen } = page();
    const c = chat("c2", { moveWait: true });
    app.switchHeard(c, MOVE);
    app.moveHolder(c, null);
    app.switchHeard(c, MOVES);
    assert.equal(c.switching.move.phase, "free");
    app.moveHolder(c, { window: "harness" });
    app.moveHolder(c, null);
    await tick();
    assert.deepEqual([seen.went, seen.drained, seen.drawn], [[], ["c2"], []], "not shown: drained from its own queue, nothing drawn");
  });

  // (fails before: yes — the review of the page's move: what waited went however the turn that went on ended)
  test("what waited for the move hears how the turn that went on ended: a stop or a failure pauses it, a question keeps it", async () => {
    for (const [last, paused, why] of /** @type {const} */ ([[{ status: "stopped" }, false, "stopped"], [{ status: "error" }, false, "error"], [{ status: "done" }, true, null]])) {
      const { app, chat, seen } = page();
      const c = chat("c1", { moveWait: true, queue: { items: [{ text: "next" }], paused: false } });
      app.switchHeard(c, MOVE);
      app.switchHeard(c, MOVES);
      app.moveHolder(c, null);
      app.moveHolder(c, { window: "harness" });
      c.turns.push({ n: 2, ...last });
      c.paused = paused;
      app.moveHolder(c, null);
      await tick();
      assert.deepEqual(seen.went, [], `${last.status}${paused ? ", asking" : ""}: nothing sent`);
      assert.deepEqual([c.queue.paused, c.queue.why ?? null], why ? [true, why] : [false, null], why ? "paused, saying why" : "kept for the person, who answers first");
      assert.equal(seen.queues.length, 1, "the box shows it");
    }
  });

  // (fails before: yes — the review of the page's move: a move said at its step and never owed waited for good once the
  // chat was given back)
  test("a move said at its step whose turn ends owing none did not go on, whichever came first", () => {
    const { app, chat } = page();
    const c = chat("c1", { queue: { items: [{ text: "next" }], paused: false } });
    app.switchHeard(c, MOVE);
    c.moveWait = true;
    app.moveHolder(c, null);
    assert.equal(c.switching.move.phase, "free");
    app.switchHeard(c, { type: "switch", ended: true, on: null, pending: null, moving: null });
    assert.deepEqual([c.switching.move, c.moveWait, c.queue.paused], [null, false, true]);
    assert.match(c.queue.said, /^The chat did not move to Claude Sonnet 5\.5: its turn was stopped or failed before it moved/);
  });

  // (fails before: yes — a read or an answer of the switch let go of what the turn's engine follows inside it, which the
  // pickers' line says before any change is made)
  test("a read and an answer keep what the running turn's engine follows inside it", async () => {
    /** @type {any} */
    let answer = null;
    const { app, chat } = page({ api: async () => ({ switch: answer }) });
    const c = chat("c1");
    const on = { upstream: "cx", agent: true, agentKey: "codex", base: "gpt-6", effort: null, fast: false, flex: false, window: null, name: "cx/gpt-6" };
    answer = { on, takes: ["model", "effort"], pending: null, moving: null };
    await app.readSwitch(c);
    assert.deepEqual(c.switching.takes, ["model", "effort"], "read as the chat opens, or after a gap");
    answer = { on, takes: ["model", "effort"], pending: { ...EFFORT, follows: true }, moving: null };
    assert.equal(await app.answerSwitchNow(c, 3, "step", null), true);
    assert.deepEqual(c.switching.takes, ["model", "effort"], "an answer's switch says it too");
  });

  // (fails before: yes — a page that was not listening as the moved turn ended knew nothing of the move: a read said none;
  // and the review of the fixes: a move read owed never took the turn that went on, and waited for good)
  test("a read says the move: on its way, owed, or taken by the turn that runs; after a gap, one it says none of did not go on", async () => {
    /** @type {any} */
    let answer = null;
    const { app, chat, seen, scope } = page({ api: async () => ({ switch: answer }) });
    const c = chat("c1", { moveWait: true, queue: { items: [{ text: "next" }], paused: false } });
    answer = { on: null, pending: null, moving: null, owed: { id: 5, name: "cc/claude-sonnet-5-5", carry: "side" } };
    await app.readSwitch(c);
    assert.deepEqual(c.switching.move, { name: "cc/claude-sonnet-5-5", carry: "side", phase: "free", ended: true }, "a page opened as the summary is written: nothing holds the chat");
    assert.equal(app.movingBetween(c), true);
    app.moveHolder(c, { window: "harness" });
    app.moveHolder(c, null);
    await tick();
    assert.deepEqual([c.switching.move, seen.went], [null, ["goOn"]], "the turn that went on took it, and what waited went at its end");

    const held = chat("c5");
    answer = { on: null, pending: null, moving: null, owed: { id: 5, name: "cc/claude-sonnet-5-5", carry: "side", at: 2000 } };
    scope.state.holders.set("k-c5", { window: "harness", since: 1000 });
    await app.readSwitch(held);
    assert.equal(held.switching.move.phase, "owed", "the moved turn holds the chat still, from before the move was owed");
    app.moveHolder(held, null);
    assert.equal(held.switching.move.phase, "free");

    // The page heard the turn that goes on take the chat before the read that says the move is owed came back.
    const taken = chat("c6");
    scope.state.holders.set("k-c6", { window: "harness", since: 2500 });
    await app.readSwitch(taken);
    assert.equal(taken.switching.move.phase, "taken", "a turn of the harness's holding it since the move was owed is the one that goes on");
    scope.state.holders.set("k-c6", { window: "harness", since: 2500, own: { agent: "cc" } });
    const own = chat("c6");
    await app.readSwitch(own);
    assert.equal(own.switching.move.phase, "owed", "a coding agent's own turn is not it");

    // A read that left before the turn that goes on took the chat says nothing of where the move is now.
    /** @type {(v: any) => void} */
    let late = () => {};
    const slow = page({ api: () => new Promise((r) => (late = r)) });
    const s = slow.chat("c1");
    slow.app.switchHeard(s, MOVE);
    slow.app.switchHeard(s, MOVES);
    slow.app.moveHolder(s, null);
    const reading = slow.app.readSwitch(s);
    slow.app.moveHolder(s, { window: "harness" });
    late({ switch: { on: null, pending: null, moving: null, owed: { id: 5, name: "cc/claude-sonnet-5-5", carry: "fold" } } });
    await reading;
    assert.equal(s.switching.move.phase, "taken", "never set back");
    // Nor one sent once it took the chat, answered before the server counts that turn as running.
    const after = slow.app.readSwitch(s);
    late({ switch: { on: null, pending: null, moving: null, owed: { id: 5, name: "cc/claude-sonnet-5-5", carry: "fold" } } });
    await after;
    assert.equal(s.switching.move.phase, "taken", "never set back by a read");

    const d = chat("c3", { moveWait: true, queue: { items: [{ text: "next" }], paused: false } });
    app.switchHeard(d, MOVE);
    answer = { on: ON, pending: MOVE.pending, moving: MOVE.moving };
    await app.readSwitch(d, { gap: true });
    assert.equal(d.switching.move.phase, "moving", "still at its step");
    answer = { on: { ...ENGINE.to, name: "cc/claude-sonnet-5-5" }, pending: null, moving: null };
    await app.readSwitch(d, { gap: true });
    assert.deepEqual([d.switching.move.phase, d.switching.move.ended], ["taken", true], "the turn that runs is the one it owed: no other takes the chat first");
    assert.equal(d.moveWait, true, "what waited waits for that turn's end");

    answer = null;
    await app.readSwitch(d, { gap: true });
    await tick();
    assert.deepEqual([d.switching.move, d.moveWait, seen.drained], [null, false, ["c3"]], "the turn it took ended unheard: what waited hears how, and goes");

    const e = chat("c4", { moveWait: true, queue: { items: [{ text: "next" }], paused: false } });
    app.switchHeard(e, MOVE);
    await app.readSwitch(e, { gap: true });
    assert.deepEqual([e.switching.move, e.queue.paused], [null, true]);
    assert.match(e.queue.said, /^Filament's events were cut off while the chat moved to Claude Sonnet 5\.5/);
  });

  // (fails before: yes — the card was drawn anew at every draw of the transcript, and its figures were read once for the
  // change, never again as the turn went on)
  test("the card on screen stays as drawn until more is heard; each card drawn reads its figures, a newer change's let go", async () => {
    /** @type {any[]} */
    const reads = [];
    const { app, chat } = page({ api: async (/** @type {string} */ path) => (reads.push(path), path.endsWith("/weights") ? { weights: { ...W_EFFORT, id: "9" } } : { switch: null }) });
    const c = chat("c1");
    app.switchHeard(c, { type: "switch", on: ON, pending: EFFORT });
    const card = app.switchNowOf(c);
    doc.document.body.append(card);
    assert.equal(app.switchNowOf(c), card, "drawn again: the same card");
    app.switchHeard(c, { type: "switch", on: ON, pending: { ...EFFORT, follows: true } });
    const next = app.switchNowOf(c);
    assert.notEqual(next, card, "heard more: drawn anew");
    assert.equal(reads.filter((p) => p.endsWith("/weights")).length, 2, "each card read its figures");
    assert.equal(await app.switchWeightsOf(c, 3), null, "the server weighed another change");
    card.remove();
  });

  test("a move that did not go on: what waited waits paused, saying why", () => {
    const { app, chat, seen } = page();
    const c = chat("c1", { queue: { items: [{ text: "next" }], paused: false } });
    app.switchHeard(c, MOVE);
    c.moveWait = true;
    app.switchHeard(c, { type: "switch", fellThrough: { id: 5, name: "cc/claude-sonnet-5-5", why: "no key for cc" } });
    assert.equal(c.switching.move, null);
    assert.deepEqual([c.queue.paused, c.queue.why, c.queue.said, c.queue.again], [true, "refused", "The chat did not go on on Claude Sonnet 5.5: no key for cc. What you sent meanwhile waits here", true]);
    assert.deepEqual(seen.toasts, [["The chat did not go on on Claude Sonnet 5.5: no key for cc", "err"]]);
    assert.equal(seen.queues.length, 1);

    const d = chat("c3", { queue: { items: [{ text: "next" }], paused: false } });
    app.switchHeard(d, MOVE);
    d.moveWait = true;
    app.switchHeard(d, { type: "switch", ended: true, on: null, pending: null });
    assert.deepEqual([d.switching.move, d.queue.said], [null, "The chat did not move to Claude Sonnet 5.5: its turn was stopped or failed before it moved. What you sent meanwhile waits here"]);
  });

  test("a read that left before the feed said something newer is let go; a view-only page reads and draws none", async () => {
    /** @type {(v: any) => void} */
    let answer = () => {};
    const { app, chat } = page({ api: () => new Promise((r) => (answer = r)) });
    const c = chat("c1");
    const read = app.readSwitch(c);
    app.switchHeard(c, { type: "switch", on: ON, pending: { ...EFFORT, follows: false } });
    answer({ switch: { on: ON, pending: { ...EFFORT, follows: null } } });
    await read;
    assert.equal(c.switching.pending.follows, false, "the feed's word stands");

    const viewOnly = page({ viewOnlyPage: () => true });
    const v = viewOnly.chat("c1");
    viewOnly.app.switchHeard(v, { type: "switch", on: ON, pending: EFFORT });
    assert.equal(viewOnly.app.switchNowOf(v), null);
    assert.equal(await viewOnly.app.answerSwitchNow(v, 3, "step", null), "This device only views");
    await viewOnly.app.readSwitch(v);
    assert.deepEqual(viewOnly.seen.calls, []);
  });

  test("the answer goes with the change's id and carry; the card's keeping starts afresh for another change", async () => {
    const { app, chat, seen } = page();
    const c = chat("c1");
    app.switchHeard(c, { type: "switch", on: ON, pending: ENGINE });
    assert.ok(app.switchNowOf(c));
    const kept = c.switching.kept;
    app.switchNowOf(c);
    assert.equal(c.switching.kept, kept, "the same change keeps what its card kept");
    assert.equal(await app.answerSwitchNow(c, 5, "step", "fold"), true);
    assert.deepEqual(seen.calls.at(-1), ["/sessions/k-c1/switch", { when: "step", id: 5, carry: "fold" }]);
    assert.equal(c.switching.pending.follows, true, "the answer's switch is drawn at once");
    app.switchHeard(c, { type: "switch", on: ON, pending: MODEL });
    app.switchNowOf(c);
    assert.notEqual(c.switching.kept, kept);
    const refused = page({ api: async () => { throw new Error("into a coding agent, carry is one of words, fold, fold+2, plain, handoff, side"); } });
    const r = refused.chat("c1");
    assert.equal(await refused.app.answerSwitchNow(r, 5, "step", "send"), "into a coding agent, carry is one of words, fold, fold+2, plain, handoff, side");
    assert.equal(app.switchWaitsOf({ live: null }), null);
    assert.equal(app.switchWaitsOf({ live: { turn: { aligned: { turnState: { to: "acting" } } } } }), "acting");
    assert.equal(app.switchWaitsOf({ live: { turn: { paused: true, aligned: { turnState: { to: "acting" } } } } }), "asks", "a question it asks comes first");
    assert.equal(app.switchWaitsOf({ live: { turn: { aligned: {} } } }), "thinking");
  });

  test("the page wires it: the feed's word, the holder, the send that waits for the move, the opened chat's queue", () => {
    assert.match(APP_SRC, /if \(msg\?\.type !== "switch" \|\| !msg\.chainId\) return;\n\s+const chat = chatByChain\(String\(msg\.chainId\)\);\n\s+if \(chat\) switchHeard\(chat, msg\);/);
    assert.match(APP_SRC, /if \(msg\.chainId\) moveHolder\(chatByChain\(String\(msg\.chainId\)\), msg\.holder \|\| null\);/);
    assert.match(APP_SRC, /if \(!sendAsIs && !carry && !modeSwitch && movingBetween\(chat\) && !\(fresh && opensElsewhere\(chat\)\)\) \{\n\s+chat\.moveWait = true;[\s\S]{0,500}?return "queue";/);
    assert.match(APP_SRC, /!\(chat\.moveWait && movingBetween\(chat\)\)\) openedIdle\(queueOf\(chat\)\);/);
  });
});
