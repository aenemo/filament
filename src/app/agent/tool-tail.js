// @ts-check
// The tail of Filament's next tool answer (checkpoint.js `viaOf`, "tool-answer"; DIVERGENCE next-tool-answer): an agent
// that takes none of Filament's words while it works — Cursor's command-line agent, whose steer cancels the step it is
// on; Antigravity, whose way in is a prompt read as the person's; an ACP agent with no way in — hears what comes mid-turn
// after the answer of the next call it makes of Filament's tools, under TAIL_HEAD. Its turn owes the words here, by its
// chat — a sub-agent's by the sub-agent too (`tailOf`); that agent's next answer from Filament takes them as it is
// written to the agent (http/mcp.js, agent-tools.js `tail`); the turn's end lets go of what none took. The same queue
// holds what a turn owes its agent's next hook after a call ("hook", DIVERGENCE next-hook: acp-turn.js). Each hears
// whether its answer reached the agent (`sent`).
import { saidJoin } from "../../core/relay-words.js";

/**
 * What a turn owes its agent's next answer: its words — or what makes them as that answer goes, judged then (the review
 * of bcc37fbb7, sa_ea3782cd), with the spans of them said to its session alone (core/relay-words.js `Said`) —, `said`
 * once an answer carried them — with the way they went where it was another (`way`: "next", the agent's next step,
 * acp-turn.js `tailWords`) —, `dropped` where none did by the turn's end, or they came to nothing as it went.
 * @typedef {import("../../core/relay-words.js").Said} Said
 * @typedef {{ text: string | Said | (() => string | Said), said?: (way?: "next") => void, dropped?: () => void }} Owed
 */

/**
 * The line that heads Filament's words at the end of a tool's answer: its model reads them as Filament's — and a message
 * it relays as whose it says it is (core/relay-words.js) —, not the tool's.
 */
export const TAIL_HEAD = "[Filament: what follows comes from Filament while you work — its own words, and any message it relays — not part of this tool's answer.]";

/** The line that ends words cut to one answer's room (`cutWords`). */
export const CUT_LINE = "[Filament: the rest of these words comes with your next step.]";
/** The line that heads the rest of them. */
export const REST_LINE = "[Filament: the rest of the words from your last step.]";

/**
 * Words cut to the room of one answer that carries them whole — `most` bytes of UTF-8, which are never fewer than the
 * characters an agent counts (t-hook-cap: past its room, Claude Code shows a hook's words' first 2 KB, Codex their head
 * and tail, each the whole in a file of its own) —: `now`, as many as fit with CUT_LINE after them, ended where a block
 * ends, else a line, keeping half the room at least, else where the room ends; `rest`, the others under REST_LINE, for
 * the next answer, which cuts them again where they still run past it. Every word goes once. Words that fit, or no
 * room (`most` 0 or null), are `now` whole. The spans said to the session alone go with their words.
 * @param {string | Said} words @param {number | null | undefined} most
 * @returns {{ now: Said, rest: Said }}
 */
export function cutWords(words, most) {
  const said = saidOf(words);
  const at = cutAt(said.text, most);
  return at === null ? { now: said, rest: { text: "", alone: [] } } : piecesAt(said, at);
}

/** @param {string | Said} words @returns {Said} */
const saidOf = (words) => (typeof words === "string" ? { text: words, alone: [] } : words);

/**
 * Words cut at `at`: their head with CUT_LINE after it, the rest under REST_LINE, joined back exactly — a cut inside a
 * line keeps its spaces where they fall (the lead's cut-fields rule); a cut at a line's end drops the line breaks between.
 * A span said to the session alone goes on either side of the cut its words fell; one the cut runs through takes both
 * lines with it, which say nothing to a reader the words were not said to.
 * @param {Said} said @param {number} at @returns {{ now: Said, rest: Said }}
 */
const piecesAt = ({ text, alone }, at) => {
  const head = text.slice(0, at);
  const tail = text.slice(at);
  const skip = tail.length - tail.replace(/^\n+/, "").length;
  const now = `${head}\n\n${CUT_LINE}`;
  const lead = `${REST_LINE}\n\n`;
  const across = (/** @type {import("../../core/relay-words.js").Span} */ a) => a.start < head.length && a.end > at + skip;
  return {
    now: { text: now, alone: alone.filter((a) => a.start < head.length).map((a) => ({ start: a.start, end: across(a) ? now.length : Math.min(a.end, head.length) })) },
    rest: {
      text: `${lead}${tail.slice(skip)}`,
      alone: alone.filter((a) => a.end > at + skip).map((a) => ({ start: across(a) ? 0 : lead.length + Math.max(0, a.start - at - skip), end: lead.length + a.end - at - skip })),
    },
  };
};

/**
 * Where `cutWords` cuts `text` to `most` bytes: null where it fits whole, or no room is said.
 * @param {string} text @param {number | null | undefined} most
 * @returns {number | null}
 */
function cutAt(text, most) {
  const size = (/** @type {string} */ s) => Buffer.byteLength(s, "utf8");
  if (!most || size(text) <= most) return null;
  const room = Math.max(0, most - size(`\n\n${CUT_LINE}`));
  // The longest head that fits, by its characters.
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (size(text.slice(0, mid)) <= room) lo = mid;
    else hi = mid - 1;
  }
  // Never between the halves of a character outside the BMP.
  if (lo > 0 && /[\uD800-\uDBFF]/.test(text[lo - 1])) lo--;
  const head = text.slice(0, lo);
  const block = head.lastIndexOf("\n\n");
  const line = head.lastIndexOf("\n");
  return block > 0 && block >= lo / 2 ? block : line > 0 && line >= lo / 2 ? line : lo;
}

/**
 * Whose tail it is, as a turn owes it and a call's answer takes it: the chat's own agent's, by its chat; a sub-agent of
 * Filament's that runs on a coding agent, by its chat and its own id — its words are its own turn's, never the chat's
 * agent's, nor another sub-agent's of the chat.
 * @param {string} chain @param {string | null} [sub]  the sub-agent's id
 */
export const tailOf = (chain, sub = null) => (sub ? `${chain}\nsubagent:${sub}` : chain);

export function createToolTails() {
  /** @type {Map<string, Owed[]>} */
  const owed = new Map();
  /** What each chat's running turn works out as its agent's next answer goes (`prepare`), by its chat. @type {Map<string, () => Promise<void>>} */
  const steps = new Map();
  /** The rest of words cut for an answer not yet sent (`take`): nothing past it goes until that answer reached the agent. @type {WeakSet<Owed>} */
  const held = new WeakSet();
  /** Each said once `sent` says how its answer went, or dropped where it never reached the agent; said at once with none. @param {Owed[]} going @param {Promise<boolean | "next"> | null} sent */
  const settle = (going, sent) => {
    if (sent) void sent.then((ok) => going.forEach((o) => (ok === true ? o.said?.() : ok ? o.said?.(ok) : o.dropped?.())));
    else going.forEach((o) => o.said?.());
  };
  return {
    /**
     * What the chat's turn works out as its agent's next answer from Filament goes, ahead of what the answer takes: what
     * only shows then — a file it read that changed since, the errors the language server found in one it wrote — owed
     * here as it is found (`owe`), as the agent's next hook works it out for an agent that takes hooks (acp-turn.js
     * `hookOwed`). One a chat, its running turn's; null lets go of `step`, where it is still the chat's.
     * @param {string} chain @param {(() => Promise<void>) | null} step @param {(() => Promise<void>) | null} [was]
     */
    prepare(chain, step, was = null) {
      if (!chain) return;
      if (step) steps.set(chain, step);
      else if (!was || steps.get(chain) === was) steps.delete(chain);
    },
    /** Whether the chat's turn works something out as its agent's next answer goes (`prepare`). @param {string} chain */
    prepares: (chain) => steps.has(chain),
    /** The chat's turn's step for its agent's next answer (`prepare`), where it has one; its fault takes nothing away. @param {string} chain */
    async ready(chain) {
      try {
        await steps.get(chain)?.();
      } catch {
        // What it could not work out is not said: the answer takes what is owed all the same.
      }
    },
    /**
     * Words for the chat's agent's next answer from Filament. A chat's turn owes them; one owed twice goes twice, in order.
     * `ahead`: before what is owed already — the rest of words an answer could carry only part of (`cutWords`).
     * @param {string} chain @param {Owed} o @param {boolean} [ahead]
     */
    owe(chain, o, ahead = false) {
      if (!chain || !o.text) return;
      const list = owed.get(chain) || [];
      owed.set(chain, ahead ? [o, ...list] : [...list, o]);
    },
    /** Whether words wait for the chat's agent's next answer. @param {string} chain */
    owes: (chain) => !!owed.get(chain)?.length,
    /**
     * Takes back one waiting entry from `chain` before any answer took it (`owe`), without calling `said` or `dropped`:
     * true where it was still waiting, false where an answer already took it (or `drop` let it go) — so a fallback wake
     * path never sends the same words twice.
     * @param {string} chain @param {Owed} o
     */
    cancel(chain, o) {
      const list = owed.get(chain);
      if (!list) return false;
      const i = list.indexOf(o);
      if (i < 0) return false;
      const rest = list.filter((_, j) => j !== i);
      if (rest.length) owed.set(chain, rest);
      else owed.delete(chain);
      return true;
    },
    /**
     * The words owed, taken for an answer that goes now: each `said`, or `dropped` where it came to nothing. No words
     * where none is. `sent`: whether the answer reached the agent, where the caller hears it — each is said or dropped then;
     * a way's name where it reached it another way (`Owed`'s `said`). `room`: the bytes of them the answer carries
     * whole, where it carries no more — past it they are cut (`cutWords`), and the rest goes ahead of what is owed, for
     * the next answer once this one reached the agent, no further where it never did; nothing owed after it goes before
     * it. Each is said once the whole of it went: one the cut leaves any of behind, with the rest. With the words, the
     * spans of them said to the agent's session alone.
     * @param {string} chain @param {Promise<boolean | "next"> | null} [sent] @param {number | null} [room]
     * @returns {Said}
     */
    take(chain, sent = null, room = null) {
      const list = owed.get(chain) || [];
      const stop = list.findIndex((o) => held.has(o));
      const taking = stop < 0 ? list : list.slice(0, stop);
      if (taking.length === list.length) owed.delete(chain);
      else owed.set(chain, list.slice(taking.length));
      /** @type {Said[]} */
      const words = [];
      /** @type {Owed[]} */
      const going = [];
      for (const o of taking) {
        const said = saidOf(typeof o.text === "function" ? o.text() : o.text);
        if (!said.text) {
          o.dropped?.();
          continue;
        }
        words.push(said);
        going.push(o);
      }
      const all = saidJoin(words);
      const at = cutAt(all.text, room);
      if (at === null) {
        settle(going, sent);
        return all;
      }
      // Which went whole with this answer, and which the rest holds any of.
      /** @type {Owed[]} */
      const whole = [];
      /** @type {Owed[]} */
      const left = [];
      let end = -2;
      words.forEach((w, i) => {
        end += 2 + w.text.length;
        (end <= at ? whole : left).push(going[i]);
      });
      settle(whole, sent);
      const pieces = piecesAt(all, at);
      /** @type {Owed} */
      const rest = { text: pieces.rest, said: (way) => left.forEach((o) => o.said?.(way)), dropped: () => left.forEach((o) => o.dropped?.()) };
      owed.set(chain, [rest, ...(owed.get(chain) || [])]);
      if (sent) {
        held.add(rest);
        void sent.then((ok) => {
          held.delete(rest);
          const waiting = owed.get(chain) || [];
          if (ok || !waiting.includes(rest)) return;
          const others = waiting.filter((o) => o !== rest);
          if (others.length) owed.set(chain, others);
          else owed.delete(chain);
          rest.dropped?.();
        });
      }
      return pieces.now;
    },
    /** The turn ended: what no answer carried is let go, each `dropped`. @param {string} chain */
    drop(chain) {
      const list = owed.get(chain) || [];
      owed.delete(chain);
      for (const o of list) o.dropped?.();
    },
  };
}
