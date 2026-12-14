// @ts-check
// How fast the model writes (HarnessV3-AtHome AH-S1): one figure, tokens a second averaged over the chat's newest
// STEADY_MS of writing, across its rounds and replies on one model, so it holds steady as a game's frame rate does.
// A round's own count over the time it wrote is the measure where its provider gives one (`wrote`): its thinking and
// its calls' input included, which the stream may show little of. The round still writing is measured on its stream,
// scaled to those counts, until its own lands. Where no round says a count the stream alone is the measure: its words
// and calls' input, about four characters to a token; the thinking it shows never is, a summary on most models. Time a
// tool runs, the agent waits, or the stream stands still past PAUSE_MS is no writing (`pause`).

/** A gap inside a reply longer than this (ms) is a pause, not writing: Z.AI sends GLM's words in bursts some two seconds apart. */
export const PAUSE_MS = 4000;
/** The least writing (ms) a figure is said for: a shorter stretch is noise. */
export const LEAST_MS = 250;
/** The writing (ms) the figure averages over. */
export const STEADY_MS = 60_000;
/** The most writing (ms) the stream's measure keeps as one stretch: what the average can tell apart inside STEADY_MS. */
export const SLICE_MS = 5000;
/** How quickly the shown figure follows the measure (ms): in this time it covers about two thirds of a change. */
export const EASE_MS = 700;

/**
 * What the speed gauge shows. `steady`: tokens a second over the chat's newest writing, `overMs` of it (STEADY_MS at
 * most); null before LEAST_MS of it. `counted`: it rests on the rounds' own counts, not on the stream alone. `shown`:
 * that figure as the gauge draws it, eased toward as time passes, never snapped. `live`: the reply's stream moves now.
 * `average`, `tokens`, `writingMs`: this reply's own. `settled`: the reply ended.
 * @typedef {{ live: boolean, steady: number | null, overMs: number, counted: boolean, shown: number | null, average: number | null, tokens: number, writingMs: number, settled: boolean }} SpeedFigure
 */
/** @typedef {{ tokens: number, ms: number }} Stretch  some writing: what was written, and how long it took */
/** @typedef {Stretch & { measured: Stretch | null }} Counted  a round's own count, and what the stream measured of that round */

/** Characters as tokens, the stream's rule of thumb. @param {number} chars */
const asTokens = (chars) => chars / 4;

/**
 * The newest writing of a chat's replies, which the gauge's figure averages over: kept across replies, so a new reply
 * starts from the figure the last one left, and for one model, as another's writing says nothing of this one's.
 */
export function createSpeedWindow() {
  /** The rounds' own counts, newest last. @type {Counted[]} */
  let counts = [];
  /** What the stream measured, newest last. @type {Stretch[]} */
  let stream = [];
  let model = "";
  /** A stretch kept, the ones wholly past the window let go. @template {Stretch} S @param {S[]} list @param {S} s */
  const keep = (list, s) => {
    list.push(s);
    let ms = 0;
    for (let i = list.length - 1; i > 0; i--) {
      ms += list[i].ms;
      if (ms >= STEADY_MS) return void list.splice(0, i);
    }
  };
  /**
   * How the rounds' counts stand to what the stream measured of the same rounds, rate to rate: what the stream's measure
   * of the round still writing is scaled by. Null where the stream measured none of them for LEAST_MS.
   */
  const scale = () => {
    let tokens = 0;
    let ms = 0;
    let seen = 0;
    let seenMs = 0;
    for (const c of counts) {
      if (!c.measured || c.measured.ms < LEAST_MS) continue;
      tokens += c.tokens;
      ms += c.ms;
      seen += c.measured.tokens;
      seenMs += c.measured.ms;
    }
    return seen > 0 ? tokens / ms / (seen / seenMs) : null;
  };
  return {
    /** The model that writes from now on. @param {string} name */
    on(name) {
      if (name === model) return;
      model = name;
      counts = [];
      stream = [];
    },
    /** A round's own count, with what the stream measured of that round. @param {number} tokens @param {number} ms @param {Stretch | null} [measured] */
    count: (tokens, ms, measured = null) => keep(counts, { tokens, ms, measured }),
    /** A stretch the stream measured. @param {number} tokens @param {number} ms */
    stream: (tokens, ms) => keep(stream, { tokens, ms }),
    /**
     * Tokens a second over the newest STEADY_MS of writing. Where rounds said counts: theirs, with `round`, what the
     * stream measured of the round still writing, scaled to them. Else the stream's, with `open`, its stretch still
     * growing. The oldest stretch counts for its part inside the window.
     * @param {Stretch | null} [open] @param {Stretch | null} [round]
     * @returns {{ rate: number | null, ms: number, counted: boolean }}
     */
    rate(open = null, round = null) {
      const by = round ? scale() : null;
      /** @type {Stretch[]} */
      const list = counts.length ? (round && by != null ? [...counts, { tokens: round.tokens * by, ms: round.ms }] : counts) : open ? [...stream, open] : stream;
      let tokens = 0;
      let ms = 0;
      for (let i = list.length - 1; i >= 0 && ms < STEADY_MS; i--) {
        const part = Math.min(1, (STEADY_MS - ms) / list[i].ms);
        tokens += list[i].tokens * part;
        ms += list[i].ms * part;
      }
      return { rate: ms >= LEAST_MS ? tokens / (ms / 1000) : null, ms, counted: counts.length > 0 };
    },
  };
}

/**
 * One reply's speed: fed the reply's length each time it grows, told where its writing stopped and what each round
 * wrote, read at any moment. `window`: the chat's writing so far, which the reply's joins.
 * @param {ReturnType<typeof createSpeedWindow>} [window]
 * @returns {{ sample: (at: number, total: number, words?: number) => void, pause: (next?: boolean) => void, wrote: (tokens: number, ms: number | null) => void,
 *   read: (now: number) => SpeedFigure, settle: () => SpeedFigure | null }}
 */
export function createSpeedMeter(window = createSpeedWindow()) {
  /** The stream's newest sample of the stretch that grows, as [at, words]; null where the next words start one. @type {[number, number] | null} */
  let last = null;
  /** The stretch that grows: what the window has not been given yet. */
  let run = { chars: 0, ms: 0 };
  /** What the stream measured of the round still writing: its count's, once that lands. */
  let round = { chars: 0, ms: 0 };
  // The reply's own: all it streamed, its words and calls among that, when it last grew, and what the stream measured.
  let chars = 0;
  let spoken = 0;
  let movedAt = -Infinity;
  let streamChars = 0;
  let streamMs = 0;
  // The rounds' own counts (`wrote`): every token they wrote, those of the rounds whose writing time is known, that time,
  // and how much of the stream they cover.
  let counted = 0;
  let timedTokens = 0;
  let timedMs = 0;
  let countedChars = 0;
  // The figure drawn, and when it was last read: it eases from there toward the measure.
  /** @type {number | null} */
  let shown = null;
  let shownAt = 0;

  /** The stretch that grows is the window's. */
  const give = () => {
    if (run.ms > 0) window.stream(asTokens(run.chars), run.ms);
    run = { chars: 0, ms: 0 };
  };
  /** @param {{ chars: number, ms: number }} s @returns {Stretch | null} */
  const stretch = (s) => (s.ms > 0 ? { tokens: asTokens(s.chars), ms: s.ms } : null);

  /** @param {number} now @returns {SpeedFigure} */
  const read = (now) => {
    const timed = timedMs >= LEAST_MS;
    const over = window.rate(stretch(run), stretch(round));
    if (over.rate == null) shown = null;
    else if (shown == null || !Number.isFinite(now)) shown = over.rate;
    else shown += (over.rate - shown) * (1 - Math.exp(-Math.max(0, now - shownAt) / EASE_MS));
    shownAt = Number.isFinite(now) ? Math.max(shownAt, now) : shownAt;
    return {
      live: now - movedAt <= PAUSE_MS,
      steady: over.rate,
      overMs: Math.round(over.ms),
      counted: over.counted,
      shown,
      average: timed ? timedTokens / (timedMs / 1000) : streamMs >= LEAST_MS ? asTokens(streamChars) / (streamMs / 1000) : null,
      tokens: Math.round(counted + asTokens(Math.max(0, chars - countedChars))),
      writingMs: timed ? timedMs : streamMs,
      settled: false,
    };
  };

  return {
    /** The reply as it stands: all it streamed, and its words and calls' input among that (all of it where not said). */
    sample(at, total, words = total) {
      if (total > chars) {
        chars = total;
        movedAt = at;
      }
      if (words <= spoken) return; // nothing new to measure: a redraw, or thinking alone
      if (last && at - last[0] > PAUSE_MS) {
        give();
        last = null;
      }
      // The first words of a stretch start it: the time before them was no writing.
      if (last) {
        const ms = at - last[0];
        const grew = words - last[1];
        run = { chars: run.chars + grew, ms: run.ms + ms };
        round = { chars: round.chars + grew, ms: round.ms + ms };
        streamMs += ms;
        streamChars += grew;
        if (run.ms >= SLICE_MS) give();
      }
      spoken = words;
      last = [at, words];
    },
    /**
     * The writing stopped (a round's tools start, or its next round): the next words start a stretch of their own.
     * `next`: a round starts, and what the stream measured of the one before it is no count's any more.
     */
    pause(next = false) {
      give();
      last = null;
      movedAt = -Infinity;
      if (next) round = { chars: 0, ms: 0 };
    },
    /** A round's count: the tokens it wrote, and the time it wrote them (null where too short to rate). */
    wrote(tokens, ms) {
      if (!(tokens > 0)) return;
      counted += tokens;
      countedChars = chars;
      if (ms != null && ms > 0) {
        timedTokens += tokens;
        timedMs += ms;
        window.count(tokens, ms, stretch(round));
      }
      round = { chars: 0, ms: 0 };
    },
    read,
    /** The reply ended: the chat's figure from now on, or null where nothing was measured yet. */
    settle() {
      give();
      last = null;
      // A round cut short says no count: the chat's figure is what its window holds.
      round = { chars: 0, ms: 0 };
      const r = read(Infinity);
      return r.steady == null ? null : { ...r, settled: true };
    },
  };
}

/**
 * Whether a live turn's event stops the writing, so the gauge's next words start a stretch of their own: a round's tools
 * start, its next round starts, or the turn waits — between a call's tries, for a slot, for an answer (the Hunter's find
 * of 10-27: the wait before a try asked again was counted as writing time). @param {any} e
 */
export const pausesWriting = (e) => e?.type === "tool-start" || e?.type === "round-start" || (e?.type === "turn-state" && e.to === "waiting");

/** The gauge's number: whole tokens a second, to a tenth below ten. @param {number} rate */
export const speedNumber = (rate) => (rate < 10 ? (Math.round(rate * 10) / 10).toFixed(1).replace(/\.0$/, "") : String(Math.round(rate)));

/** The gauge's figure in words, "42 tok/s". @param {number} rate */
export const speedWords = (rate) => `${speedNumber(rate)} tok/s`;
