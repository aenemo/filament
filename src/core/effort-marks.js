// @ts-check
// Where a chat's effort changed, kept in its conversation (the owner's of 12-05: "i should be able to switch models and
// efforts in a running turn", and no switch rewriting a cache it need not). A change of level is a mark on the user
// message after which it holds: its level (`effort`, null for the model's own) and the level the conversation's requests
// go at whatever their marks say (`top`), the one the provider's cache was written at. Every mark a conversation has on
// one model carries the same `top`, so a fold that takes some of them keeps it. The mark is the last block of its message, never
// the first (core/turns.js `isToolLeg` reads the first). Where the model takes a level in the middle of a conversation,
// the wire sends each mark as its own entry there and the request's level stays at `top`, so the cache holds
// (core/shaping.js); every other wire leaves the marks out and sends the level of the request itself. A mark names the
// model its level was asked on (`on`), as the request's pipeline names the model it reaches: a level asked on one model
// holds nothing on another, so a request sends its own model's marks alone, and a model the chat switches to starts with
// none, while one it comes back to finds its own as it left them, all its cache was written with. Pure.

/** In-place effort adds one message after each marked user message. @param {number} n @param {number[]} [after] */
export const pastEffort = (n, after) => after ? after.reduce((at, i) => i < n ? at + 1 : at, n) : n;

export const EFFORT_MARK = "filament_effort";

/** @typedef {{ type: typeof EFFORT_MARK, effort: string | null, top: string | null, on: string | null }} EffortMark */

/** @param {any} b @returns {b is EffortMark} */
export const isEffortMark = (b) => !!b && typeof b === "object" && b.type === EFFORT_MARK;

/** A level as marks compare it: none is the model's own. @param {unknown} level */
const levelOf = (level) => (typeof level === "string" && level.trim() ? level.trim().toLowerCase() : null);

/** A model as marks compare it: none where it is not known. @param {unknown} model */
const modelOf = (model) => (typeof model === "string" && model.trim() ? model.trim().toLowerCase() : null);

/**
 * Whether a mark holds on `on`, the model a request reaches: one asked on it, or one that names none (made before
 * marks named their model, or where the model was not known), which holds on every model. Every mark holds where
 * `on` is not known.
 * @param {{ on?: unknown }} mark @param {string | null | undefined} on
 */
export const holdsOn = (mark, on) => {
  const named = modelOf(mark.on);
  const asked = modelOf(on);
  return !named || !asked || named === asked;
};

/**
 * @param {string | null | undefined} effort @param {string | null | undefined} top @param {string | null} [on]
 * @returns {EffortMark}
 */
export const effortMark = (effort, top, on = null) => ({ type: EFFORT_MARK, effort: levelOf(effort), top: levelOf(top), on: modelOf(on) });

/**
 * A conversation's marks that hold on `on` (`holdsOn`; every one where it is not given), oldest first, each with the
 * index of the message it rides.
 * @param {readonly any[]} messages @param {string | null} [on]
 * @returns {{ at: number, effort: string | null, top: string | null, on: string | null }[]}
 */
export function marksOf(messages, on = null) {
  /** @type {{ at: number, effort: string | null, top: string | null, on: string | null }[]} */
  const out = [];
  for (let at = 0; at < messages.length; at++) {
    const m = messages[at];
    if (m?.role !== "user" || !Array.isArray(m.content)) continue;
    for (const b of m.content) if (isEffortMark(b) && holdsOn(b, on)) out.push({ at, effort: levelOf(b.effort), top: levelOf(b.top), on: modelOf(b.on) });
  }
  return out;
}

/** Whether any message of a conversation carries a mark. @param {readonly any[]} messages */
export const hasMarks = (messages) => messages.some((m) => m?.role === "user" && Array.isArray(m.content) && m.content.some(isEffortMark));

/**
 * A message without its marks, or those of them `drops` picks: the message itself where it has none.
 * @param {any} m @param {(mark: EffortMark) => boolean} [drops]
 */
export function withoutMarks(m, drops = () => true) {
  if (!Array.isArray(m?.content) || !m.content.some((/** @type {any} */ b) => isEffortMark(b) && drops(b))) return m;
  return { ...m, content: m.content.filter((/** @type {any} */ b) => !(isEffortMark(b) && drops(b))) };
}

/**
 * The level a conversation's requests to `on` go at (`top`) where its marks that hold there say one, else the level
 * asked.
 * @param {readonly any[]} messages @param {string | null} asked @param {string | null} [on]
 */
export const topOf = (messages, asked, on = null) => {
  const first = marksOf(messages, on)[0];
  return first ? first.top : levelOf(asked);
};

/**
 * The newest message as the next request to `on` sends it: at `want`, the level the request asks. That message has not
 * gone out yet, so a mark it carries is taken off and set again. The level the conversation holds before it is its
 * newest earlier mark's that holds on `on` (`holdsOn`), else `base`'s: the level its previous request went at, on the
 * same model through the same provider (undefined where none did: nothing holds a level then, and the request's own is
 * the one). Where that is not `want`, the message is marked, on `on`, at the `top` those earlier marks carry, else at
 * `base`. A message whose words are a string becomes one text block before its mark, as the turn's start lines make it
 * (agent/turn-said.js `withSaid`). With it, the level the conversation's requests go at with that message (`top`, as
 * `topOf` reads the conversation then): the loop reads it at every round, so the earlier marks are read once, and the
 * conversation is not copied (the review of 12-06).
 * @param {readonly any[]} messages
 * @param {string | null} want
 * @param {string | null | undefined} base
 * @param {string | null} [on]
 * @returns {{ newest: any, mark: EffortMark | null, top: string | null }}
 */
export function markNewest(messages, want, base, on = null) {
  const newest = messages.at(-1);
  if (newest?.role !== "user") return { newest, mark: null, top: topOf(messages, want, on) };
  const bare = withoutMarks(newest);
  // The earlier marks that hold on `on`: how many, the first one's top and the newest one's level.
  let count = 0;
  /** @type {string | null} */
  let first = null;
  /** @type {string | null} */
  let last = null;
  for (let at = 0; at < messages.length - 1; at++) {
    const m = messages[at];
    if (m?.role !== "user" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (!isEffortMark(b) || !holdsOn(b, on)) continue;
      if (!count++) first = levelOf(b.top);
      last = levelOf(b.effort);
    }
  }
  const asked = levelOf(want);
  const holds = count ? last : base === undefined ? asked : levelOf(base);
  if (holds === asked) return { newest: bare, mark: null, top: count ? first : asked };
  const mark = effortMark(asked, count ? first : levelOf(base), on);
  const content = typeof bare.content === "string" ? [{ type: "text", text: bare.content }] : Array.isArray(bare.content) ? bare.content : [];
  return { newest: { ...bare, content: [...content, mark] }, mark, top: mark.top };
}
