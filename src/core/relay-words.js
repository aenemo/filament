// @ts-check
// A message Filament relays into an agent's turn while it works, in the words its model reads: under whose it is — the
// developer's, the main agent's, Filament's own — with how many, to acknowledge before acting on them. One text for
// Filament's own loop, which carries them with a round's results (agent/loop.js), its sub-agents' turns
// (app/agent-worker.js `workerNote`), and a coding agent with no way into its running turn,
// whose tail of Filament's next tool answer carries the developer's (app/acp-turn.js `deliver`) — so the parity judge
// reads the developer's words there as theirs (core/parity/harness.js `readingOf`). And the prompt that carries a
// coding agent's turn on once Filament cancelled it at a step, written and read back here alone.
import { shortHash } from "./hash.js";

/**
 * Whose word a note to a sub-agent is when Filament itself speaks, why a coding agent's call was refused: neither the
 * main agent's nor the developer's.
 */
export const FILAMENT = "filament";
/**
 * Whose stop ended a run, and what it ended, as the run's last words say ("the agent stopped this task"): the
 * developer's turn; or a task that was another's to end — the agent's whose task graph dropped it (HarnessV3-TaskGraph
 * G2), Filament's own, or a team worker's lead's on a run kept from before Teams became orchestrators. The loop's and a
 * coding agent's turn say it alike. @param {string | null | undefined} from
 */
export const whoseStop = (from) =>
  from === "lead" ? { who: "your team's lead", what: "task" } : from === "agent" ? { who: "the agent", what: "task" } : from === FILAMENT ? { who: "Filament", what: "task" } : { who: "the developer", what: "turn" };

export const STEERING_HEAD = "Message from the developer, relayed by Filament";
/**
 * A team's worker heard its lead's messages apart from the developer's, in their own block (HarnessV3-AtHome P2): none
 * is sent since Teams became orchestrators, and a conversation kept from before reads them as words (agent/loop.js).
 */
export const LEAD_HEAD = "Message from your team's lead, relayed by Filament";
/**
 * The same for a sub-agent, from the session's agent that launched it: a graph task's planner (HarnessV3-TaskGraph-v2
 * TG2-D20), and the letters of the agent that launched any other (letters.js, the owner's of 11-04).
 */
export const AGENT_HEAD = "Message from the main agent, relayed by Filament";
/**
 * The head of Filament's own block of words to a sub-agent (`FILAMENT`), why a call of a coding agent's was refused:
 * neither the developer's nor the main agent's.
 */
export const FILAMENT_HEAD = "Word from Filament, which runs this session and answers your permission requests";

/**
 * Who sent words that wait for a coding agent's next step: the person, or Filament — its own words, or another's it
 * relays (the agent that launched a sub-agent or planned its task), which say whose inside them. A part of Filament's
 * may be said to the agent's session alone (`alone`, `Said`).
 * @typedef {"person" | "filament"} SentBy
 * @typedef {string | { by: SentBy, text: string, alone?: boolean }} PromptPart
 * @typedef {{ by: SentBy, start: number, end: number }} AuthorSpan
 * @typedef {{ start: number, end: number }} Span
 */

/**
 * Words with the spans of them said to the agent's session alone (`alone`): what comes back after a compaction of its
 * own context, in words of that compaction — no other reader of the chat made it, and the copy's head tells them what
 * stands (the owner's of 12-17: a fresh session from the copy heard the task graph twice). The session reads them
 * whole; every other reader reads the words between them (`sharedCut`).
 * @typedef {{ text: string, alone: Span[] }} Said
 */

/** Words said to the agent's session alone, whole. @param {string} text @returns {Said} */
export const aloneSaid = (text) => ({ text, alone: text ? [{ start: 0, end: text.length }] : [] });

/**
 * Words joined by `sep`, each part's spans said to the session alone where it went; a part with no words is left out,
 * as a join of the words that are leaves it.
 * @param {readonly (string | Said | null | undefined)[]} parts @param {string} [sep] @returns {Said}
 */
export function saidJoin(parts, sep = "\n\n") {
  let text = "";
  /** @type {Span[]} */
  const alone = [];
  for (const part of parts) {
    const said = typeof part === "string" ? { text: part, alone: [] } : part;
    if (!said?.text) continue;
    if (text) text += sep;
    for (const a of said.alone) alone.push({ start: text.length + a.start, end: text.length + a.end });
    text += said.text;
  }
  return { text, alone };
}

/**
 * `text` as every reader but the session it was said to reads it: the words between its spans said to that session
 * alone, each piece trimmed, joined by a blank line — `text` itself where none is. `kept`: where each piece came from
 * (`from`–`to` of `text`) and where it begins in the words left (`at`), so marks on the same words follow them
 * (`sharedSpan`). Spans past the ends of `text` cut nothing: they are no marks of these words.
 * @param {string} text @param {readonly Span[] | null | undefined} alone
 * @returns {{ text: string, kept: { from: number, to: number, at: number }[] }}
 */
export function sharedCut(text, alone) {
  const list = alone || [];
  const cuts = list.some((a) => a.start < 0 || a.end > text.length) ? [] : list.filter((a) => a.end > a.start).sort((a, b) => a.start - b.start);
  if (!cuts.length) return { text, kept: text ? [{ from: 0, to: text.length, at: 0 }] : [] };
  /** @type {[number, number][]} */
  const pieces = [];
  let at = 0;
  for (const a of cuts) {
    if (a.start > at) pieces.push([at, a.start]);
    at = Math.max(at, a.end);
  }
  if (at < text.length) pieces.push([at, text.length]);
  let out = "";
  /** @type {{ from: number, to: number, at: number }[]} */
  const kept = [];
  for (let [from, to] of pieces) {
    while (from < to && /\s/.test(text[from])) from++;
    while (to > from && /\s/.test(text[to - 1])) to--;
    if (from === to) continue;
    if (out) out += "\n\n";
    kept.push({ from, to, at: out.length });
    out += text.slice(from, to);
  }
  return { text: out, kept };
}

/**
 * A span of a text's words where they went in what `sharedCut` left of it: null where none of them is left.
 * @template {Span} S @param {S} span @param {ReturnType<typeof sharedCut>["kept"]} kept @returns {S | null}
 */
export function sharedSpan(span, kept) {
  const first = kept.find((k) => k.to > span.start && k.from < span.end);
  const last = kept.findLast((k) => k.to > span.start && k.from < span.end);
  if (!first || !last) return null;
  return { ...span, start: first.at + Math.max(0, span.start - first.from), end: last.at + Math.min(span.end, last.to) - last.from };
}

/** Keep relay formatting in the transcript. Mark only the words to send through separate roles.
 * @param {readonly PromptPart[]} parts
 */
export function mixedPrompt(parts) {
  let text = "";
  /** @type {AuthorSpan[]} */
  const spans = [];
  /** @type {Span[]} */
  const alone = [];
  const filament = [];
  const person = [];
  for (const part of parts) {
    if (typeof part === "string") text += part;
    else {
      const start = text.length;
      text += part.text;
      spans.push({ by: part.by, start, end: text.length });
      if (part.alone && part.text) alone.push({ start, end: text.length });
      (part.by === "person" ? person : filament).push(part.text);
    }
  }
  return { text, spans, alone, filament, person };
}

/** Whose words a part of a carry-on prompt is, said ahead of them. @param {SentBy} by */
const carriedFrom = (by) => (by === "filament" ? "Filament sent this" : "The person sent this");
/**
 * That the turn stopped and its work goes on, said after whose the words are: its last step finished, so nothing is
 * redone (AC3's drive, run 3: told only that its turn was stopped, Cursor ran its finished command again). Why it
 * stopped is the words' to say: the person's or Filament's words to the agent, or Filament's word of the room it made at
 * the compaction line (`roomWords`).
 */
const PAUSED =
  "Your turn was paused after your last step finished, with no step cut short. Take it into account, then carry on with your task from where you left off, without redoing finished steps.";
/** The same, where several came: each is said under whose it is. */
const PAUSED_MANY =
  "Your turn was paused after your last step finished, with no step cut short. Take them into account, then carry on with your task from where you left off, without redoing finished steps.";
/**
 * The mark of a carry-on prompt's heads: drawn from its parts, and held by none of their words, so no line of theirs
 * opens a part — not one the person typed, nor one a relayed report quotes from a file in the person's name. The
 * model is told no other line opens one; the parity judge reads the heads by it exactly.
 * @param {readonly { text: string, by: SentBy }[]} list
 */
const tagFor = (list) => {
  const drawn = JSON.stringify(list.map((x) => [x.by === "filament" ? "filament" : "person", x.text]));
  for (let n = 0; ; n++) {
    const tag = shortHash(`${n}\n${drawn}`, 8);
    if (!list.some((x) => x.text.includes(tag))) return tag;
  }
};
/** @param {SentBy} by */
const oneOpening = (by) => `${carriedFrom(by)} while you were working. ${PAUSED} Its words are all below the line marked `;
const MANY_OPENING = /^(?:The person and Filament|Filament|The person) sent (\d+) messages while you were working, in the order below\. /;
const manyMarked = `${PAUSED_MANY} Each opens with a line marked `;
/** @param {string} tag */
const manyMarks = (tag) => `${tag} that says whose it is; no other line opens one.`;
/** @param {string} tag @param {number} i @param {number} n @param {SentBy} by */
const headOf = (tag, i, n, by) => `\n\n--- ${tag} ${i} of ${n}: ${carriedFrom(by)} ---\n`;

/**
 * The prompt that carries a coding agent's turn on once Filament cancelled it at a step (adapters/agents/acp/
 * next-step.js, Grok Build / Cursor from 2.0): the words as sent, after the line that says whose they are and why they
 * come now — several in the order they were sent, each under a head that says whose it is. `carryOnParts` reads it
 * back.
 * @param {string | readonly { text: string, by: SentBy }[]} sent  words alone are the person's
 */
export const carryOnPrompt = (sent) => {
  const list = typeof sent === "string" ? [{ text: sent, by: /** @type {SentBy} */ ("person") }] : sent;
  const tag = tagFor(list);
  if (list.length === 1) return `${oneOpening(list[0].by)}${tag}.\n\n--- ${tag} ---\n${list[0].text}`;
  const bys = new Set(list.map((x) => (x.by === "filament" ? "filament" : "person")));
  const who = bys.size > 1 ? "The person and Filament" : bys.has("filament") ? "Filament" : "The person";
  return `${who} sent ${list.length} messages while you were working, in the order below. ${manyMarked}${manyMarks(tag)}${list.map((x, i) => `${headOf(tag, i + 1, list.length, x.by)}${x.text}`).join("")}`;
};

/**
 * Filament's word that carries a coding agent's turn on once it was paused to make room at the person's compaction line
 * (adapters/agents/acp/room-step.js), said in the carry-on prompt as Filament's. `failed`: why its compaction made none,
 * where it made none: its conversation is then as it was.
 * @param {string | null} [failed]
 */
export const roomWords = (failed = null) =>
  failed
    ? `[Filament: your context reached the compaction line the person set, so your turn was paused for you to compact it, and the compaction did not happen (${failed}). Your conversation is as it was.]`
    : "[Filament: your context reached the compaction line the person set, so your turn was paused and your context compacted: the summary above stands for your work before it.]";

/**
 * Filament's word that carries a coding agent's turn on once it was paused to follow a change of its model or effort
 * (adapters/agents/acp/room-step.js `follow`) that was not made: the person took it back by the time its session could
 * be set on it, or its session did not take it. The session is set back to what it ran on.
 */
export const SWITCH_GONE = "[Filament: your turn was paused for a change of your model or effort that the person made while it ran, and the change was not made: go on with the task from where you left off.]";

/**
 * A carry-on prompt read back: each part's words, whose they are and where they begin in it — its opening line and the
 * parts' heads are Filament's own. Null where `text` is no prompt `carryOnPrompt` writes, so nothing else reads as one.
 * @param {string} text @returns {{ text: string, by: SentBy, at: number }[] | null}
 */
export function carryOnParts(text) {
  const parts = splitCarryOn(text);
  return parts && carryOnPrompt(parts) === text ? parts : null;
}

const BYS = /** @type {readonly SentBy[]} */ (["person", "filament"]);

/** @param {string} text @returns {{ text: string, by: SentBy, at: number }[] | null} */
function splitCarryOn(text) {
  for (const by of BYS) {
    if (!text.startsWith(oneOpening(by))) continue;
    const marked = /^([0-9a-f]{8})\.\n\n--- \1 ---\n/.exec(text.slice(oneOpening(by).length))?.[0];
    if (!marked) return null;
    const at = oneOpening(by).length + marked.length;
    return [{ text: text.slice(at), by, at }];
  }
  const opening = MANY_OPENING.exec(text);
  if (!opening || !text.startsWith(manyMarked, opening[0].length)) return null;
  let at = opening[0].length + manyMarked.length;
  const tag = /^[0-9a-f]{8}/.exec(text.slice(at))?.[0];
  if (!tag || !text.startsWith(manyMarks(tag), at)) return null;
  at += manyMarks(tag).length;
  const n = Number(opening[1]);
  /** @type {{ text: string, by: SentBy, at: number }[]} */
  const parts = [];
  for (let i = 1; i <= n; i++) {
    const by = BYS.find((b) => text.startsWith(headOf(tag, i, n, b), at));
    if (!by) return null;
    at += headOf(tag, i, n, by).length;
    const next = text.indexOf(`\n\n--- ${tag} `, at);
    const end = next < 0 ? text.length : next;
    parts.push({ text: text.slice(at, end), by, at });
    at = end;
  }
  return at === text.length ? parts : null;
}

/** @param {string} head @param {number} count */
export const relayHead = (head, count) =>
  `${head} (${count} message${count === 1 ? "" : "s"}). Acknowledge what you heard in your next reply before acting on it:`;

/**
 * The messages relayed under `head`, a line each, as one block: how many came, and that the agent acknowledges what it
 * heard in its next reply before acting on it. @param {string} head @param {readonly string[]} lines
 */
export const relayedWords = (head, lines) =>
  `${relayHead(head, lines.length)}\n${lines.map((l) => `- ${l}`).join("\n")}`;
