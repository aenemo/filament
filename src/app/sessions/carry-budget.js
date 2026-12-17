// @ts-check
// What one turn's message carries by itself (the lead's lt_bbfca196 1(b)): the reports, results and letters that waited
// for the chat, oldest first, within one budget: half the room under the reader's line in its active window, as the
// request will hold it (the lead's X12). The oldest rides whole wherever the window holds it. What is left stays owed
// for the chat's next turn, and the message says how many wait. Pure.

/** The share of the room under the line one message's carried items may take: the turn keeps the rest to work in. */
export const CARRY_SHARE = 0.5;

/** The tokens one message may carry in `room`, the tokens under the line. @param {number} room */
export const carryBudget = (room) => Math.max(0, Math.floor(room * CARRY_SHARE));

/**
 * The items one message carries, oldest first, while they fit the budget: half of `room`, the tokens under the line
 * once the message's own words and Filament's lines are counted. The oldest is carried whole however big, up to what
 * the window has free (`free`, or would have once the line makes room); past that it is `paged`: carried as its head,
 * within the budget, and the pointer to it whole. Each later item waits behind the first that does not fit (`owed`), so
 * they keep their order.
 * @template T
 * @param {readonly T[]} items  oldest first
 * @param {(item: T) => number} tokensOf  each as the request will send it
 * @param {{ room: number, free: number }} space
 * @returns {{ taken: T[], paged: T | null, owed: T[] }}
 */
export function carryWithin(items, tokensOf, { room, free }) {
  const budget = carryBudget(room);
  let used = 0;
  let n = 0;
  for (const item of items) {
    const tokens = Math.max(0, Number(tokensOf(item)) || 0);
    if (n === 0 ? tokens > budget && tokens > free : used + tokens > budget) break;
    used += tokens;
    n += 1;
  }
  const paged = n === 0 && items.length ? items[0] : null;
  return { taken: items.slice(0, n), paged, owed: items.slice(paged ? 1 : n) };
}

/** @typedef {"letter" | "report"} CarriedKind  how a carried item is said: a letter, else Filament's report of what came */
/** @type {Record<CarriedKind, [string, string]>} */
const NOUNS = { letter: ["letter", "letters"], report: ["report", "reports"] };

/**
 * Filament's line after what a message carried, where more waits: how many of each kind, and that the chat's next
 * turn carries them. "" where nothing is owed.
 * @param {readonly CarriedKind[]} kinds  the owed items' kinds
 */
export function owedLine(kinds) {
  if (!kinds.length) return "";
  const counts = /** @type {[CarriedKind, number][]} */ (/** @type {CarriedKind[]} */ (["letter", "report"]).map((k) => [k, kinds.filter((x) => x === k).length])).filter(([, n]) => n > 0);
  const parts = counts.map(([k, n], i) => `${n}${i === 0 ? " more" : ""} ${NOUNS[k][n === 1 ? 0 : 1]}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return kinds.length === 1 ? `[Filament: ${list} waits; your next turn carries it.]` : `[Filament: ${list} wait; your next turn carries them.]`;
}
