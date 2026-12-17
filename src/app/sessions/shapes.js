// @ts-check
// Context shapes (HarnessV2 §6): how one completed turn reaches the model. Two shapes — `raw` (the trajectory byte
// for byte) and `fold` (the user's text, one stub line per tool call, the model's text — core/fold.js) — and the
// result policies on turns sent raw: `keep`, `status` (each result its ten-word line), `clear`,
// `dedupe-to-tail` (the same call's older results point at the newest) and `pointer` (every result a
// pointer). A pointer is `r:<hash8>` (a result), which `filament_recall` resolves, as it brings a turn back by its
// number (§6.4).
//
// The shapes go one way (SHAPE_RANK): a compaction folds a turn, and no form sends it raw again. Between them is a
// turn a fold kept (`rounds`): its earlier rounds folded, its newest whole.
import { foldGroup, resultSummary, stubKey, VIEW_VERSION } from "../../core/fold.js";
import { shortHash } from "../../core/hash.js";
import { lazyOver } from "../../core/lazy.js";
import { estimateTokens } from "../../core/tokens.js";
import { callsMade } from "../../core/messages.js";
import { TURN_BY, byOfTurn } from "../../core/turn-by.js";
import { kindOfName, pathsWritten } from "../../core/tool-vocab.js";
import { SHAPE_RANK } from "../../services/session-settings.js";
import { refusedAfterWork, refusedOn } from "../../core/turn-facts.js";
import { sharedCut, sharedSpan } from "../../core/relay-words.js";

export { VIEW_VERSION };

/** Older turn records count the reports ahead of the person's words in deliveries. @param {any} t */
export function personBlocksOf(t) {
  if (t.meta?.personBlocks) return t.meta.personBlocks;
  const start = Number(t.meta?.deliveries);
  if (TURN_BY[byOfTurn(t)].person && start > 0 && Array.isArray(t.user?.content)) return { start, end: t.user.content.length };
  return null;
}

/** The shapes a turn renders at. `rounds` only an older fold's mark gives (its `cutAfter`): no form plans it. */
export const SHAPES = Object.freeze(["raw", "rounds", "fold"]);
/** Only these tools' results are cleared by the loop's overflow recovery. */
export const COMPACTABLE_TOOLS = Object.freeze(["read", "bash", "powershell", "grep", "glob", "web_fetch", "web_search", "edit", "write", "apply_patch"]);
/** @param {string | undefined} name */
export const canClearResult = (name) => COMPACTABLE_TOOLS.includes(String(name || "").toLowerCase());
export const CLEARED_TEXT = "[Old tool result content cleared]";

/**
 * @typedef {{ turnId: number, n: number, startedAt?: number, user: any, work: any[], final: any, meta: Record<string, any>, summary?: string | null,
 *   finished?: boolean, tallied?: { user: any, work: any[], final: any }, talliedBare?: { user: any, work: any[], final: any }, model?: string | null }} TurnBody
 *   `tallied`: a turn the turn adapter folded into text (core/turn-adapter.js), as the same fold with its tool calls
 *   counted in one line — what a fold that counts calls renders of it, the text having no call left to count.
 *   `talliedBare`: the same count without the recall it names, for a reader that has no filament_recall.
 *   `finished`: the archive's word that the turn has its final answer (`turnBodies`), which opens no message to say
 *   so; a body made any other way says it by its `final`.
 */

/** The archived messages of a completed turn in order. @param {TurnBody} t */
export function rawMessages(t) {
  return [t.user, ...(t.work || []), t.final].filter(Boolean);
}

/**
 * A turn as every reader of the chat but the agent's session reads it (the owner's of 12-17: a fresh session from the
 * copy heard the task graph twice): Filament's words in its work said to that session alone (`meta.workAlone`,
 * agent-run.js — what came back after a compaction of its own, in words of a compaction no other reader made; the
 * copy's head tells them what stands) taken out of the blocks they rode, a block left with no words dropped, and the
 * marks of each block moved with its words. Every message stays, one left with nothing empty (`content: []`): a reader
 * its messages go to as they are takes it out (`sharedLoopTurn`). The turn itself where nothing was said so.
 * @param {TurnBody} t @returns {TurnBody}
 */
export function sharedTurn(t) {
  const alone = t.meta?.workAlone;
  if (!alone || !Object.keys(alone).length) return t;
  const marks = new Set(t.meta.filamentWork || []);
  /** @type {number[]} */
  const filamentWork = [];
  /** @type {Record<number, any[]>} */
  const workAuthors = {};
  // Counted from the end, as the archive counts them (agent-run.js `archive`): `at` as kept, `to` as they are now.
  let at = 0;
  let to = 0;
  const work = (t.work || []).toReversed().map((m) => {
    if (m?.role !== "user" || !Array.isArray(m.content)) return m;
    /** @type {any[]} */
    const content = [];
    let changed = false;
    for (const b of m.content.toReversed()) {
      if (b?.type !== "text") {
        content.push(b);
        continue;
      }
      const was = at++;
      const cut = alone[was] ? sharedCut(String(b.text ?? ""), alone[was]) : null;
      if (cut && cut.text !== b.text) changed = true;
      if (cut && !cut.text) continue;
      const now = to++;
      if (marks.has(was)) filamentWork.push(now);
      const authors = t.meta.workAuthors?.[was];
      const spans = authors && cut ? authors.flatMap((/** @type {any} */ s) => sharedSpan(s, cut.kept) ?? []) : authors;
      if (spans?.length) workAuthors[now] = spans;
      content.push(cut && cut.text !== b.text ? { ...b, text: cut.text } : b);
    }
    return changed ? { ...m, content: content.reverse() } : m;
  });
  /** @type {Record<string, any>} */
  const meta = { ...t.meta, filamentWork, workAuthors };
  delete meta.workAlone;
  if (!filamentWork.length) delete meta.filamentWork;
  if (!Object.keys(workAuthors).length) delete meta.workAuthors;
  return { ...t, work: work.reverse(), meta };
}

/**
 * The turn `sharedTurn` made of `t`, for a reader its messages go to as they are (the loop): each message of its work
 * the cut left with nothing gone, and the agent's replies on either side of one joined as the one reply they are to a
 * reader that never heard what came between — so the roles still take turns (`conversationProblem`). `t` itself where
 * nothing was said to the session alone: a turn without such words goes whole.
 * @param {TurnBody} t @returns {TurnBody}
 */
export function sharedLoopTurn(t) {
  const shared = sharedTurn(t);
  if (shared === t || !shared.work?.some(emptied)) return shared;
  /** @type {any[]} */
  const work = [];
  let gone = false;
  for (const m of shared.work) {
    if (emptied(m)) gone = true;
    else {
      const last = work.at(-1);
      if (gone && joins(last, m)) work[work.length - 1] = joined(last, m);
      else work.push(m);
      gone = false;
    }
  }
  if (!gone || !joins(work.at(-1), shared.final)) return { ...shared, work };
  return { ...shared, work: work.slice(0, -1), final: joined(work.at(-1), shared.final) };
}

/** A message of a turn's work the cut left with nothing (`sharedTurn`). @param {any} m */
const emptied = (m) => m?.role === "user" && Array.isArray(m.content) && !m.content.length;
/** Whether two messages are the agent's, one after the other. @param {any} a @param {any} b */
const joins = (a, b) => a?.role === "assistant" && b?.role === "assistant";
/** The agent's two replies as one, the later's fields kept. @param {any} a @param {any} b */
const joined = (a, b) => ({ ...b, content: [...blocksOf(a.content), ...blocksOf(b.content)] });
/** A message's content as blocks. @param {any} content @returns {any[]} */
const blocksOf = (content) => (Array.isArray(content) ? content : content ? [{ type: "text", text: String(content) }] : []);

/** What a turn cut off before its reply answers with (`modelTurnsOf`): words alone, valid in every wire format. */
export const CUT_OFF_LINE =
  "(turn cut off before its reply: it never finished, and no reply was recorded. What it did before that, such as file edits or commands, may already be on disk.)";

/**
 * Whether a turn was cut off before its reply (the filament-agent plan's 2b-C D8): it has none, and a request ran it
 * when this Filament started (`bootAt`) — its `meta.running` mark, set before then and never cleared by the request's
 * close. A restart or a crash ended it, so none can come. A turn whose request had already failed or stopped is not
 * (HarnessV3-FailurePoints finding 3).
 * @param {TurnBody} t @param {number} bootAt
 */
export const cutOffBefore = (t, bootAt) => !t.final && Number(t.meta?.running) < bootAt;

/**
 * What a turn that failed after doing work answers with (`modelTurnsOf`, HarnessV3-FailurePoints §6 item 1): what it
 * had said, then why it failed — words alone, valid in every wire format.
 * @param {{ cause: string, text?: string }} failed  the turn's `meta.failed`
 */
export const failedLine = (failed) => `${failed.text ? `${failed.text}\n\n` : ""}[this turn failed: ${failed.cause}]`;

/** Whether the model's provider refused a turn (core/turn-facts.js `refusedOn`). @param {TurnBody} t */
export const refusedTurn = (t) => refusedOn(t.meta);

/** What a refused turn's message is in the history (`modelTurnsOf`): Filament's words, never the person's. */
export const REFUSED_USER = "(Filament: this turn's message is left out: the model's provider refused the turn.)";
/** How many files a refused turn's line names before it counts the rest. */
const REFUSED_FILES = 12;

/**
 * What a refused turn that did work answers with (`modelTurnsOf`): that it is left out, and what it did that is on
 * disk — the files its write and edit calls named and the commands it ran, as Filament archived the calls, else how
 * many calls it made. Words alone, valid in every wire format; none of the turn's own.
 * @param {any[]} work  the turn's work
 */
export function refusedLine(work) {
  const files = pathsWritten(work);
  const named = files.slice(0, REFUSED_FILES);
  const more = files.length - named.length;
  const list = more ? `${named.join(", ")} and ${more} more` : named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0];
  const calls = callsMade(work);
  const ran = calls.filter((c) => kindOfName(c.name) === "shell").length;
  const commands = ran ? ` and ran ${ran} command${ran === 1 ? "" : "s"}` : "";
  const one = files.length === 1;
  const did = files.length
    ? `Before it was refused it wrote to ${list}${commands}: ${one ? "that file" : "those files"} may hold its unfinished changes, so check ${one ? "it" : "them"} (git status, git diff) before you redo any of it.`
    : calls.length
      ? `Before it was refused it made ${calls.length} tool call${calls.length === 1 ? "" : "s"}, and what ${calls.length === 1 ? "that" : "they"} did may already be on disk.`
      : "It made no tool call before it was refused.";
  return `[The model's provider refused this turn, so Filament leaves it out of the history. ${did}]`;
}

// While a retyped message runs, the loop owns its new work. A recomposition needs only the earlier tries.
/** @param {TurnBody} t */
function beforeRetry(t) {
  const tries = t.meta.retyped;
  const last = tries.at(-1);
  return lazyOver(t, {
    meta: { ...t.meta, retyped: tries.slice(0, -1) },
    work: t.work.slice(0, last.after),
    final: { role: "assistant", content: last.failure },
  });
}

/**
 * The turns a model sees, from the archive's rows: each finished turn, each one that failed after doing work
 * (`meta.failed`), and each one cut off before its reply (`cutOffBefore`). What a failed or cut-off turn did is real,
 * and a model that never hears of it repeats or contradicts it: it rides with the work the archive holds of it,
 * Filament's line as its reply (`failedLine`, `CUT_OFF_LINE`), `meta.cutOff` saying a cut. A cut-off turn's work is what
 * the next start rebuilt from its run log (app/sessions/cut-turns.js), which folds (`trajectoryProblem`). A call left
 * with no result makes an invalid trajectory, which folds, as any does. A failed turn that did nothing drops out: its
 * Retry sends it again. Not Filament's own answers (`meta.command`), nor a rewound turn. A finished turn is known by
 * its row (`finished`): its messages stay unopened until something renders them.
 *
 * A turn the model's provider refused (`refusedTurn`) is left out: sent again, its words — the person's, a message
 * taken into it, its work, its summary — are refused again, and every message after with them. One that did work
 * stands as Filament's line on what it wrote (`refusedLine`, `meta.refused`), so the agent neither repeats nor
 * contradicts it; one that did none drops out. Pure.
 * @param {TurnBody[]} bodies @param {number} bootAt @param {number | null} [continuing]
 * @returns {TurnBody[]}
 */
export function modelTurnsOf(bodies, bootAt, continuing = null) {
  // Each copy leaves what its turn has not opened unopened (`lazyOver`): a turn's messages are opened where they are read.
  const turns = bodies.flatMap((t) =>
    t.meta?.command || t.meta?.rewound
      ? []
      : refusedTurn(t)
        ? refusedAfterWork(t.meta, t.work?.length ?? 0)
          ? [lazyOver(t, { user: { role: "user", content: REFUSED_USER }, work: [], final: { role: "assistant", content: refusedLine(t.work) }, summary: null, meta: { ...t.meta, refused: true } })]
          : []
      : (t.finished ?? !!t.final)
        ? [t]
        : t.meta?.failed && t.work?.length
          ? [lazyOver(t, { final: { role: "assistant", content: failedLine(t.meta.failed) } })]
        : cutOffBefore(t, bootAt) || (t.meta?.retyped?.length && !t.meta.running)
          ? [lazyOver(t, { final: { role: "assistant", content: CUT_OFF_LINE }, meta: { ...t.meta, cutOff: true } })]
        : t.meta?.retyped?.length ? [beforeRetry(t)] : [],
  );
  if (!continuing && !turns.some((t) => t.meta?.switchFrom)) return turns;

  // Keep earlier work in place. The following turn carries the actual question.
  const moved = new Set(turns.filter((t) => t.meta?.by === "switch" && !t.meta.refused && t.meta.switchFrom).map((t) => t.meta.switchFrom));
  if (continuing) moved.add(continuing);
  return turns.map((t) => {
    if (!moved.has(t.n) || (!t.meta?.moved && t.n !== continuing) || t.meta?.refused) return t;
    const note = { type: "text", text: "[Filament: work before a model switch. The original question follows this work.]" };
    const blocks = t.user?.content;
    const part = personBlocksOf(t);
    const content = Array.isArray(blocks) && part ? [...blocks.slice(0, part.start), note, ...blocks.slice(part.end)] : [note];
    return lazyOver(t, { user: { role: "user", content }, summary: null, meta: { ...t.meta, ...(t.n === continuing && { switchPending: true }), personBlocks: { start: 0, end: 0 } } });
  });
}

/** A result's pointer: the first eight hex digits of its text's hash — what `filament_recall({ result })` takes. @param {string} text */
export const resultRef = (text) => shortHash(String(text ?? ""), 8);

/** The text of a tool_result block, whatever shape its content takes. @param {any} b */
export const resultText = (b) =>
  typeof b?.content === "string"
    ? b.content
    : Array.isArray(b?.content)
      ? b.content.map((c) => (c?.type === "text" ? String(c.text ?? "") : "")).join("\n")
      : b?.content == null ? "" : JSON.stringify(b.content);

/** The further-down of two shapes (the one the model sees less of). @param {string} a @param {string} b */
export const lowerShape = (a, b) => ((SHAPE_RANK[/** @type {keyof typeof SHAPE_RANK} */ (a)] ?? 0) >= (SHAPE_RANK[/** @type {keyof typeof SHAPE_RANK} */ (b)] ?? 0) ? a : b);

/**
 * Why a turn's archived trajectory cannot go to the model raw, or null when it can: the roles must alternate from
 * the user's message to the final, and every tool_use must be answered by the next message's tool_results (an
 * imported or half-written turn may break either; sent raw it would fail every later request of the session). And
 * work rebuilt from a run log (`meta.cut.logged`, app/sessions/cut-turns.js) is a record of the turn, not what its
 * model wrote — a call's input there is the log's clipped target — so it never rides as the model's own calls.
 * @param {TurnBody} t
 */
export function trajectoryProblem(t) {
  if (t.meta?.cut?.logged) return "its work was rebuilt from its run log after a restart cut it off";
  return conversationProblem(rawMessages(t), "assistant");
}

/**
 * Why messages cannot go to the model as they are, or null when they can: the roles alternate from the user's message
 * to the last, which is `ends`'s — the assistant's reply for a finished turn, the user's side for a request to ask (a
 * failed try's work, its last request's: sessions service `goingOn`) —, and every tool_use is answered by the next
 * message's tool_results.
 * @param {readonly any[]} msgs @param {"user" | "assistant"} ends
 */
export function conversationProblem(msgs, ends) {
  if (msgs.length < 2) return "fewer than two messages";
  if (msgs[0]?.role !== "user") return "does not start with the user's message";
  if (msgs[msgs.length - 1]?.role !== ends) return ends === "assistant" ? "does not end with the assistant's reply" : "does not end with the user's side";
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const want = i % 2 === 0 ? "user" : "assistant";
    if (m?.role !== want) return `message ${i + 1} is ${m?.role || "unknown"}, expected ${want}`;
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    const uses = m.content.filter((b) => b?.type === "tool_use").map((b) => String(b.id));
    if (!uses.length) continue;
    const next = msgs[i + 1];
    const answered = new Set(Array.isArray(next?.content) ? next.content.filter((b) => b?.type === "tool_result").map((b) => String(b.tool_use_id)) : []);
    const open = uses.filter((id) => !answered.has(id));
    if (open.length) return `tool_use ${open[0]} has no tool_result`;
  }
  return null;
}

/** tool_use id → { name, input } across a turn's assistant messages. @param {any[]} messages */
export function toolCalls(messages) {
  /** @type {Map<string, { name: string, input: any }>} */
  const calls = new Map();
  for (const m of messages)
    if (m?.role === "assistant" && Array.isArray(m.content))
      for (const b of m.content) if (b?.type === "tool_use" && b.id) calls.set(String(b.id), { name: String(b.name || ""), input: b.input });
  return calls;
}

/** tool_use id → tool name across a turn's assistant messages. @param {any[]} messages */
export function toolNames(messages) {
  return new Map([...toolCalls(messages)].map(([id, c]) => [id, c.name]));
}

/**
 * Replace tool results in place of a message list: `pick(block, meta)` returns the new content, or the new block
 * itself, or undefined to keep.
 * @param {any[]} messages @param {(b: any, at: { mi: number, bi: number }) => any} pick
 */
function mapResults(messages, pick) {
  let changed = 0;
  const out = messages.map((m, mi) => {
    if (m?.role !== "user" || !Array.isArray(m.content)) return m;
    let touched = false;
    const content = m.content.map((b, bi) => {
      if (b?.type !== "tool_result") return b;
      const next = pick(b, { mi, bi });
      if (next === undefined) return b;
      touched = true;
      changed++;
      return typeof next === "string" ? { ...b, content: next } : next;
    });
    return touched ? { ...m, content } : m;
  });
  return { messages: out, changed };
}

/**
 * `status`: every tool result becomes its summary line (size / first error line / the text when short). The tool
 * pairs stay intact, so the turn is still a valid trajectory.
 * @param {any[]} messages
 */
export function statusResults(messages) {
  return mapResults(messages, (b) => {
    const text = resultText(b);
    const short = resultSummary(text, !!b.is_error);
    return short === text ? undefined : short;
  });
}

/** What a finished turn's lines must save before One line rewrites it (the owner's of 11-07): the rewrite costs the
 *  provider's cache one miss over the turn, which a smaller saving does not pay back. */
export const LINE_MIN_TOKENS = 10000;

/**
 * `line` (One line): every tool result becomes its summary line, as `status` makes it, and where the line leaves
 * something out it carries the result's recall id, which `filament_recall` brings back whole (the owner's of 11-07). A
 * short result is already its own line; an empty one says so, with nothing to bring back; one cleared, already a
 * pointer or holding a picture is left alone. A reader with no filament_recall (`recall` false) gets the line alone.
 * `messages` is one turn's: where its lines save fewer than `min` tokens (LINE_MIN_TOKENS), counted without the
 * calibration factor so the same turn always decides the same, the turn goes as it ran and its cache holds.
 * @param {any[]} messages @param {{ recall?: boolean, min?: number }} [o]
 */
export function lineResults(messages, o = {}) {
  const min = o.min ?? LINE_MIN_TOKENS;
  let ids = 0;
  let saved = 0;
  const r = mapResults(messages, (b) => {
    const text = resultText(b);
    if (text === CLEARED_TEXT || /^result r:[0-9a-f]{8} /.test(text)) return undefined;
    // A result with a picture stays whole: no line says what it shows, and recall brings back its text alone.
    if (Array.isArray(b.content) && b.content.some((/** @type {any} */ x) => x?.type !== "text")) return undefined;
    const short = resultSummary(text, !!b.is_error);
    if (short === text) return undefined;
    const line = o.recall === false || !text.trim() ? short : `${short} — result r:${resultRef(text)}`;
    if (line !== short) ids++;
    saved += estimateTokens(text) - estimateTokens(line);
    return line;
  });
  return saved < min ? { messages, changed: 0, ids: 0 } : { ...r, ids };
}

/** One result's pointer line: what `pointer` and `dedupe-to-tail` leave in the result's place. @param {string} text @param {boolean} isError */
export function pointerLine(text, isError) {
  const lines = text ? text.replace(/\n$/, "").split("\n").length : 0;
  return `result r:${resultRef(text)} (${lines} line${lines === 1 ? "" : "s"}, ${isError ? "error" : "ok"}) — filament_recall({ result: "r:${resultRef(text)}" }) brings it back`;
}

/**
 * `pointer`: every tool result becomes its pointer line; lossless because the archive keeps the result and the recall
 * tool resolves the pointer (§6.4). A result already cleared or already a pointer is left alone.
 * @param {any[]} messages
 */
export function pointerResults(messages) {
  return mapResults(messages, (b) => {
    const text = resultText(b);
    if (!text.trim() || text === CLEARED_TEXT || /^result r:[0-9a-f]{8} /.test(text)) return undefined;
    return pointerLine(text, !!b.is_error);
  });
}

/**
 * `dedupe-to-tail` across a whole history: the same call (`stubKey(name, input)`) made in several turns keeps only the
 * newest result raw; the older ones say which turn supersedes them and carry their own pointer. `turnOf(mi)` names
 * the turn a message index belongs to.
 * @param {any[]} messages @param {(mi: number) => number} turnOf
 */
export function dedupeResults(messages, turnOf) {
  const calls = toolCalls(messages);
  /** @type {Map<string, { mi: number, bi: number, id: string }[]>} */
  const byKey = new Map();
  messages.forEach((m, mi) => {
    if (m?.role !== "user" || !Array.isArray(m.content)) return;
    m.content.forEach((b, bi) => {
      if (b?.type !== "tool_result") return;
      const c = calls.get(String(b.tool_use_id));
      if (!c || !c.name) return;
      const key = stubKey(c.name, c.input);
      (byKey.get(key) || byKey.set(key, []).get(key))?.push({ mi, bi, id: String(b.tool_use_id) });
    });
  });
  /** @type {Map<string, number>} tool_use id → the turn that supersedes it */
  const superseded = new Map();
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    const newest = list[list.length - 1];
    for (const older of list.slice(0, -1)) superseded.set(older.id, turnOf(newest.mi));
  }
  if (!superseded.size) return { messages, changed: 0 };
  return mapResults(messages, (b) => {
    const by = superseded.get(String(b.tool_use_id));
    if (by == null) return undefined;
    const text = resultText(b);
    if (text === CLEARED_TEXT) return undefined;
    return { ...b, content: `→ superseded by the same call in turn ${by} (r:${resultRef(text)}; filament_recall brings this one back)` };
  });
}

/**
 * Leave the newest `keepRecent` eligible results intact. At the line, clear only enough to fit.
 * Overflow also keeps every result from the newest round, including large parallel batches.
 * @param {any[]} messages @param {{ keepRecent?: number, keepFrom?: number, fits?: (messages: any[]) => boolean }} [o]
 */
export function clearResults(messages, { keepRecent = 5, keepFrom = messages.length, fits } = {}) {
  const names = toolNames(messages);
  /** @type {{ mi: number, bi: number }[]} */
  const eligible = [];
  messages.forEach((m, mi) => {
    if (m?.role !== "user" || !Array.isArray(m.content)) return;
    m.content.forEach((b, bi) => {
      if (b?.type !== "tool_result") return;
      if (!canClearResult(names.get(String(b.tool_use_id))) || resultText(b) === CLEARED_TEXT) return;
      if (fits && estimateTokens(b.content) <= estimateTokens(CLEARED_TEXT)) return;
      eligible.push({ mi, bi });
    });
  });
  const clear = eligible.slice(0, Math.max(0, eligible.length - Math.max(0, keepRecent))).filter(r => r.mi < keepFrom);
  if (!clear.length) return { messages, cleared: 0 };
  const take = (/** @type {number} */ n) => {
    const out = messages.slice();
    for (const { mi, bi } of clear.slice(0, n)) {
      if (out[mi] === messages[mi]) out[mi] = { ...messages[mi], content: messages[mi].content.slice() };
      out[mi].content[bi] = { ...out[mi].content[bi], content: CLEARED_TEXT };
    }
    return out;
  };
  let hi = clear.length;
  let out = take(hi);
  if (fits) {
    if (!fits(out)) return { messages, cleared: 0 };
    // Find the shortest oldest-first prefix that makes room.
    let lo = 0;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const trial = take(mid);
      if (fits(trial)) { hi = mid; out = trial; }
      else lo = mid;
    }
  }
  return { messages: out, cleared: hi };
}

/**
 * The model's thinking blocks taken out of a turn's assistant messages (`model.thinking.keepInHistory: false`): the
 * provider ignores earlier turns' thinking, and stripping it saves the tokens. A message left with no block keeps a
 * placeholder so the trajectory stays valid.
 * @param {any[]} messages
 */
export function stripThinking(messages) {
  let stripped = 0;
  const out = messages.map((m) => {
    if (m?.role !== "assistant" || !Array.isArray(m.content)) return m;
    const content = m.content.filter((b) => b?.type !== "thinking" && b?.type !== "redacted_thinking");
    if (content.length === m.content.length) return m;
    stripped += m.content.length - content.length;
    return { ...m, content: content.length ? content : [{ type: "text", text: "(thinking)" }] };
  });
  return { messages: out, stripped };
}

/**
 * Whether turn `t` paused and `next` is the turn that answered it (HarnessV3-Views V6-11): `t` ends with Filament's
 * note — the permission, the question — and `next` opens with the answer, then the reply that asked: it resumes what
 * the note asked (`resumes`, the pause's kind). The note and the answer are Filament's exchange with the developer: the
 * model, resumed, saw its calls answered by their results and neither of them.
 * @param {TurnBody} t @param {TurnBody | undefined} next
 */
export const answeredPause = (t, next) => !!t?.meta?.notice?.kind && next?.meta?.resumes === t.meta.notice.kind;

/**
 * The turn without Filament's note in its final, for every shape but raw (V6-11): a fold says the turn's own words
 * and calls only. No final is left when the note was all of it.
 * @param {TurnBody} t @returns {TurnBody}
 */
export function withoutNote(t) {
  const note = String(t.meta?.notice?.text || "");
  if (!note || !Array.isArray(t.final?.content)) return t;
  const content = t.final.content.filter((/** @type {any} */ b) => !(b?.type === "text" && b.text === note));
  return { ...t, final: content.length ? { ...t.final, content } : null };
}

/**
 * Render one completed turn under a shape. `fold` is deterministic from the bytes and the fold's knobs (VIEW_VERSION). A
 * turn asked for raw whose trajectory is not a valid conversation renders as a fold instead, with the reason in
 * `fallback`. `rounds` (`roundsOf`) folds the turn's rounds up to its mark's call and sends the rest as they ran; a turn
 * that call no longer cuts folds whole, as a mark never moves a turn back toward raw.
 * @param {TurnBody} t @param {string} kind
 * @param {{ stubChars?: number, foldImages?: boolean, keepThinking?: boolean, calls?: "each" | "tally", recall?: boolean }} [view]
 *   `recall`: false where the reader has no filament_recall (a coding agent that takes no MCP tools) — a count then
 *   says to re-run a tool, never names the recall
 * @returns {{ kind: "raw" | "rounds" | "fold", messages: any[], stubs: number, fallback?: string, stripped?: number }}
 */
export function renderTurn(t, kind, view = {}) {
  const raw = rawMessages(t);
  if (!raw.length) return { kind: "raw", messages: raw, stubs: 0 };
  const problem = kind === "raw" ? trajectoryProblem(t) : null;
  if (kind === "raw" && !problem) {
    if (view.keepThinking) return { kind: "raw", messages: raw, stubs: 0 };
    const s = stripThinking(raw);
    return { kind: "raw", messages: s.messages, stubs: 0, ...(s.stripped ? { stripped: s.stripped } : {}) };
  }
  const part = kind === "rounds" ? roundsOf(t, raw, view) : null;
  if (part) return part;
  // A fold says the turn's words as every reader reads them (`sharedTurn`). A turn asked for raw that folded says why:
  // without it the composer wrote no note.
  const shared = sharedTurn(t);
  return { ...foldOf(shared, shared === t ? raw : rawMessages(shared), view), ...(problem ? { fallback: problem } : {}) };
}

/**
 * A turn an older fold kept, under its mark (`rounds`; a fold now folds every turn whole): the person's message, then the rounds up to the mark's call as a fold
 * renders them (`foldGroup`, byte for byte its lines) opening the reply of the first round kept, then the rest of the
 * work and the final as they ran — their thinking left out whatever the session keeps, since what it was bound to is
 * folded (the provider refuses it bound to another conversation). No message is added: the turn holds as many of the
 * person's messages as it did, which a coding agent's session counts its place by (acp/prompt.js `composePrompt`), and
 * the model's words stay its own. Null where the work no longer holds that call's results followed by a reply, or
 * cannot go raw: the turn folds whole.
 * @param {TurnBody} t @param {any[]} raw @param {{ stubChars?: number, foldImages?: boolean, calls?: "each" | "tally", recall?: boolean }} view
 * @returns {{ kind: "rounds", messages: any[], stubs: number } | null}
 */
function roundsOf(t, raw, view) {
  const call = t.meta?.compacted?.cutAfter == null ? null : String(t.meta.compacted.cutAfter);
  if (call == null || trajectoryProblem(t)) return null;
  const at = raw.findIndex((m) => m?.role === "user" && Array.isArray(m.content) && m.content.some((/** @type {any} */ b) => b?.type === "tool_result" && String(b.tool_use_id) === call));
  if (at < 1 || raw[at + 1]?.role !== "assistant") return null;
  const turn = view.recall !== false && Number(t.n) > 0 ? { turn: Number(t.n) } : {};
  const folded = foldGroup(raw, { from: 0, to: at + 1 }, "anthropic", { stubChars: view.stubChars ?? 160, foldImages: view.foldImages ?? true, calls: view.calls ?? "each", part: true, ...turn });
  const [person, lines] = folded.messages;
  const [next, ...rest] = stripThinking(raw.slice(at + 1)).messages;
  const own = Array.isArray(next.content) ? next.content : [{ type: "text", text: String(next.content ?? "") }];
  return { kind: "rounds", messages: [person, { ...next, content: [...lines.content, ...own] }, ...rest], stubs: folded.stubs };
}

/**
 * How a form's folds show a turn's tool calls: each on a line of its own, or all counted in one (Words).
 * @param {string | null | undefined} form @returns {"each" | "tally"}
 */
export const callsOf = (form) => (form === "words" ? "tally" : "each");

/**
 * A turn's fold: of its messages, or — counting the calls of a turn the adapter folded into text — of the adapter's own
 * count (`tallied`, or `talliedBare` for a reader with no recall).
 * @param {TurnBody} t @param {any[]} raw @param {{ stubChars?: number, foldImages?: boolean, calls?: "each" | "tally", recall?: boolean }} view
 */
const foldOf = (t, raw, view) => {
  const recall = view.recall !== false;
  const tallied = recall ? t.tallied : t.talliedBare || t.tallied;
  return fold(view.calls === "tally" && tallied ? rawMessages(/** @type {any} */ (tallied)) : raw, view, recall ? t.n : undefined);
};

/**
 * @param {any[]} raw @param {{ stubChars?: number, foldImages?: boolean, calls?: "each" | "tally" }} view
 * @param {number} [turn] the turn's number: a count of its calls names the recall that brings them back
 */
function fold(raw, view, turn) {
  const P = { stubChars: view.stubChars ?? 160, foldImages: view.foldImages ?? true, calls: view.calls ?? "each", ...(Number(turn) > 0 ? { turn: Number(turn) } : {}) };
  const folded = foldGroup(raw, { from: 0, to: raw.length }, "anthropic", P);
  return { kind: /** @type {"fold"} */ ("fold"), messages: folded.messages, stubs: folded.stubs };
}

/**
 * The shape a form gives a position (newest finished turn = 0): plain (Whole) sends every turn raw, fold and words
 * fold every one — Words counting each turn's calls in one line (`callsOf`) — and fold+2 keeps the newest two raw.
 * @param {number} pos @param {string} form
 */
export function shapeAt(pos, form) {
  if (form === "plain") return "raw";
  if (form === "fold+2") return pos < 2 ? "raw" : "fold";
  return "fold";
}

/**
 * The shape each finished turn takes under a form, newest finished turn at position 0. A compaction's mark
 * (`meta.compacted`: a fold compaction, or a fork's folded inheritance, folded the turn) holds under every form: under
 * plain the turn renders at the mark, under the others the mark is a floor.
 * @param {number} count finished turns @param {string} form
 * @param {(string | null)[]} [compacted] the compaction mark's shape per turn (oldest first) or null
 * @returns {string[]} kind per turn, oldest first
 */
export function shapePlan(count, form, compacted = []) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const ck = markedShape(compacted[i]);
    const planned = shapeAt(count - 1 - i, form);
    out.push(ck ? lowerShape(ck, planned) : planned);
  }
  return out;
}

/**
 * The shape a mark renders a turn at, or null for none: a compaction marked the turn, so a shape no turn takes folds
 * it — the one compacted shape — as a kind `renderTurn` does not know folds; it never sends the turn whole again.
 * @param {unknown} s
 */
const markedShape = (s) => (typeof s === "string" && s ? (SHAPES.includes(s) ? s : "fold") : null);

/** The shape a compaction marked a turn at (`meta.compacted`), or null. @param {{ meta?: any }} t */
export const compactedShapeOf = (t) => markedShape(t?.meta?.compacted?.shape);
