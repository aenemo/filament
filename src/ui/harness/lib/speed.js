// @ts-check
// How fast the model writes (HarnessV3-AtHome AH-S1): the figure the tray reads, one source for both (the owner's of
// 12-19: "the tps showing inside the tray widget seems more accurate"). The server measures the model call in flight —
// its stream's characters, about four to a token, over the time it was writing, a pause longer than PAUSE_MS or a tool
// running left out (services/records.js `writingRate`) — and says it on the turn's run once a second at most while the
// call streams (the run's `speed`, app/live-speed.js). The gauge eases toward each figure, never snapping, and keeps the last
// one, stepped back, while the model is not writing and after the reply.

/** A gap in the writing longer than this (ms) is a pause, as the server counts it (services/records.js WRITE_PAUSE_MS). */
export const PAUSE_MS = 4000;
/** How long after the run's newest figure the model still reads as writing (ms): its figures come once a second while it writes. */
export const LIVE_MS = 2500;
/** How quickly the shown figure follows the measure (ms): in this time it covers about two thirds of a change. */
export const EASE_MS = 700;

/**
 * What the speed gauge shows. `steady`: the newest figure the run said, else the one the chat's last reply left; null
 * before any. `shown`: that figure as the gauge draws it, eased toward as time passes, never snapped. `live`: the model
 * writes now. `settled`: the reply ended.
 * @typedef {{ live: boolean, steady: number | null, shown: number | null, settled: boolean }} SpeedFigure
 */

/**
 * One reply's speed: told each figure its run says (`heard`) and where its writing stopped (`pause`), read at any
 * moment. `from`: the figure the chat's last reply left, which the gauge starts from.
 * @param {SpeedFigure | null} [from]
 */
export function createSpeedMeter(from = null) {
  /** @type {number | null} */
  let steady = from?.steady ?? null;
  /** @type {number | null} */
  let shown = from?.shown ?? steady;
  let shownAt = -Infinity;
  let heardAt = -Infinity;
  /** @param {number} now @returns {SpeedFigure} */
  const read = (now) => {
    if (steady == null) shown = null;
    else if (shown == null || !Number.isFinite(shownAt) || !Number.isFinite(now)) shown = steady;
    else shown += (steady - shown) * (1 - Math.exp(-Math.max(0, now - shownAt) / EASE_MS));
    if (Number.isFinite(now)) shownAt = Math.max(shownAt, now);
    return { live: now - heardAt <= LIVE_MS, steady, shown, settled: false };
  };
  return {
    /** A figure the run said, heard at `at`. @param {number} tps @param {number} at */
    heard(tps, at) {
      if (!(Number(tps) > 0)) return;
      steady = Number(tps);
      heardAt = at;
    },
    /** The writing stopped (a round's tools start, its next round, the turn waits): the figure steps back until the next. */
    pause() {
      heardAt = -Infinity;
    },
    read,
    /** The reply ended: the chat's figure from now on, or null where none was said. */
    settle() {
      return steady == null ? null : { live: false, steady, shown: steady, settled: true };
    },
  };
}

/**
 * Whether a live turn's event stops the writing, so the gauge steps back at once rather than when the figures stop
 * coming: a round's tools start, its next round starts, or the turn waits — between a call's tries, for a slot, for an
 * answer. @param {any} e
 */
export const pausesWriting = (e) => e?.type === "tool-start" || e?.type === "round-start" || (e?.type === "turn-state" && e.to === "waiting");

/** The gauge's number: whole tokens a second, to a tenth below ten. @param {number} rate */
export const speedNumber = (rate) => (rate < 10 ? (Math.round(rate * 10) / 10).toFixed(1).replace(/\.0$/, "") : String(Math.round(rate)));

/** The gauge's figure in words, "42 tok/s". @param {number} rate */
export const speedWords = (rate) => `${speedNumber(rate)} tok/s`;
