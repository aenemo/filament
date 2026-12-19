// @ts-check
// The composer (HarnessV2 §9): archived turns + the session's settings + the new user message → the request body the
// pipeline receives, and a report of what each turn became. Pure over its inputs, and it never calls a model: when
// the request reaches the compaction line it says so (`overLine`) and the compactor (compactor.js) makes room by the
// session's method — then the caller composes again. Every finished turn goes whole, as it was sent, but where a
// compaction folded it; a fresh agent session's start, a sub-agent's folded view and a lead's record of a team's chat
// name a form of their own (`form`: shapes.js `shapeAt`).
//
// Determinism: the same turns, compactions and settings hash give identical bytes, so the provider's cached prefix
// holds from one turn to the next (D8).
import { countedHistory, contextRatio, createBlockWeights, DEFAULT_OUTPUT_TOKENS, estimateBodyTokens, factorKept, replyHeadroom, sameFactor, THINKING_MIN } from "../../core/tokens.js";
import { personBlocksOf, renderTurn, callsOf, shapePlan, statusResults, pointerResults, lineResults, dedupeResults, rawMessages, compactedShapeOf, answeredPause, withoutNote, VIEW_VERSION } from "./shapes.js";
import { TURN_BY, byOfTurn } from "../../core/turn-by.js";
import { AUTHORS, authoredParts, throughWords, withShared } from "../../core/wire/flatten.js";
import { ADAPTER_VERSION } from "../../core/turn-adapter.js";
import { breather } from "../../core/breather.js";
import { POINTER_ACK, SUMMARY_ACK, thinkingLine, usableWindow, leadOf, summaryHead, copyWindow, cutKnown, cutTurn, madeDuring, isPointer, headFrom, pointedOf, pointedUnder } from "./compaction.js";
import { withLettersRecall, withRecall } from "./reattach.js";
import { boundThought } from "../agent/bindings.js";

export const DEFAULT_WINDOW = 200000;

// Retyping a failed message reuses the turn. Only the model sees the boundary between the two tries.
function renderAttempts(t, kind, view) {
  if (t.meta?.refused || t.meta?.adapted || !Array.isArray(t.meta?.retyped) || (kind !== "raw" && !t.meta.compacted)) return renderTurn(t, kind, view);
  const retries = t.meta.retyped.filter(r => r.folded === t.meta.compacted?.id);
  if (!retries?.length) return renderTurn(t, kind, view);
  const messages = [], original = [];
  const openings = new Map();
  let from = 0, stubs = 0, stripped = 0, fallback;
  for (let i = 0; i <= retries.length; i++) {
    const retry = retries[i - 1], next = retries[i];
    if (retry) openings.set(messages.length, retry);
    const part = { ...t, user: retry?.message ?? t.user, work: t.work.slice(from, next?.after),
      final: next ? { role: "assistant", content: next.failure } : t.final };
    const rendered = renderTurn(part, retry ? "raw" : kind, view);
    messages.push(...rendered.messages);
    original.push(...(rendered.stripped ? rawMessages(part) : rendered.messages));
    fallback ||= rendered.fallback;
    stubs += rendered.stubs;
    stripped += rendered.stripped || 0;
    from = next?.after;
  }
  return { kind: "raw", firstKind: kind, messages, original, openings, stubs, stripped, fallback };
}

/**
 * @typedef {{ n: number, turnId: number, shape: string, compacted: boolean, tokens: number, stubs: number, fallback?: string, adapted?: "translated" | "folded" }} TurnReport
 * @typedef {{ form: string, results: string, version: number, turns: TurnReport[], historyTokens: number,
 *   sentTokens: number, fixedTokens: number, goalTokens?: number, briefingTokens?: number, earlierTokens: number, totalTurns: number, underSummary: number, foldedTurns: number, rawTurns: number,
 *   authoredMessages?: number, stubs: number, deduped: number, pointers: number, thinkingStripped: number, adapterVersion: number,
 *   factor: number | null, contextRatio?: number, receipt?: import("../../core/tokens.js").ContextReceipt,
 *   head: { fromTurn: number, toTurn: number, kind: string, during?: number | null, pointer?: boolean, by?: string, pointed?: import("./compaction.js").Pointed | null } | null,
 *   overLine: boolean, needsCompaction: boolean, thinking: number | null,
 *   window: number, usable: number, notes: string[] }} ComposeReport
 * @typedef {{ at: number, turnId: number, n: number, opening?: any, said?: any, joined?: boolean, retyped?: boolean }} Opening
 * @typedef {{ body: any, report: ComposeReport, places: number[], summary?: { id: number, through: number }, openings: Opening[], shownResults?: Set<any>, hiddenThinking?: Map<number, { count: number, first: number }> }} Composition
 *   `places`: the turn each of the body's messages ahead of the new one is from, in their order.
 */

/**
 * What Filament's copy of a chat is to a coding agent that holds the conversation itself, after what the copy weighs
 * (HarnessV4_Tasks C20).
 */
export const COPY_WORDS =
  "While the agent goes on in its own session it holds the conversation itself, and this copy is not sent; a fresh agent session, or a switch to another model, starts from it — Compact now makes room on it";

/**
 * Messages with each block of what came back after a fold (reattach.js) as this reader is told it: its letters' lines
 * say filament_recall where it has the tool (`recall`). A message nothing changes in stays the same object, so what its
 * blocks weigh is not weighed again.
 * @param {any[]} msgs @param {boolean} recall
 */
const lettersSaid = (msgs, recall) =>
  msgs.map((m) => {
    if (m?.role !== "user" || !Array.isArray(m.content)) return m;
    let changed = false;
    const content = m.content.map((/** @type {any} */ b) => {
      if (b?.type !== "text" || typeof b.text !== "string") return b;
      const told = throughWords(b, (text) => withLettersRecall(text, recall));
      if (told !== b) changed = true;
      return told;
    });
    if (!changed) return m;
    const authors = m[AUTHORS];
    if (!authors) return { ...m, content };
    const filament = authors.filament.map((/** @type {string} */ text) => withLettersRecall(text, recall));
    return { ...m, content, [AUTHORS]: { ...authors, filament } };
  });

/**
 * `turns`: the completed turns, oldest first. `compactions`: summaries already written (text decrypted; null when
 * gone, or a fold row that carries none), each with what came back after it (`attached`, decrypted; reattach.js).
 * `settings`: the effective document (resolveSettings().effective). `form`: how the finished turns go, plain (Whole)
 * unless a caller names another (shapes.js `shapeAt`); `results` the result policy with it, else the document's.
 * `newUser`: the new user message. `window`: the destination's context window in tokens. `fixed`: what rides
 * beside the body on the way out — the agent loop's system prompt and tools (HarnessV3-Launch LD-D6) — weighed with
 * it against the compaction line and the window; `sentTokens` stays the body's own measure. `agentHolds`: a coding
 * agent answers and holds the conversation in its own session, so the composition is Filament's copy of the chat —
 * what a fresh agent session or a switch to another model starts from, and nothing this turn sends: the window stage
 * says so in the copy's words, and notes no clamp of a request that is the agent's own (HarnessV4_Tasks C20). `asks`:
 * the turn asks before it makes room (`context.compaction.mode` ask, for a message a person sends: HarnessV4_Tasks
 * C26), so a request past the line stops here (`needsCompaction`) where another is compacted by its caller.
 * `media`: what a request's pictures, PDFs and files weigh on the wire (pdfs.js `mediaWeights`): one past its room,
 * and a PDF that goes as its text, as the words that go instead, the PDFs' pages read before (`readPdfs`) — from
 * outside, as the factor is. `weights`: the keeper of what the turns' blocks weigh (`createBlockWeights`), the
 * sessions service's, which knows a block of the archive's by its name across compositions; none, one for this
 * composition. `answers`: the new message answers the pause the newest turn ended on (the loop's question or
 * permission): that turn goes as it will once the answer's turn is kept beside it — shaped, without Filament's note
 * (`withoutNote`, V6-11) —, so what a resumed turn goes on from is what the next message's composition sends.
 * @param {{
 *   turns: import("./shapes.js").TurnBody[],
 *   compactions?: { id?: number, from_turn: number, to_turn: number, kind: string, method?: string | null, text: string | null, attached?: string | null, detail?: any }[],
 *   settings: any,
 *   form?: string | null, results?: string | null, recall?: boolean,
 *   newUser: any,
 *   model: string, maxTokens?: number, stream?: boolean, system?: any, tools?: any[],
 *   window?: number | null,
 *   factor?: number | null, native?: { model: string, upstream: string, thinking?: "all" | "signed" | "none", lane?: (name: string) => string } | null,
 *   media?: ((messages: any[]) => (block: any) => string | null) | null,
 *   fixed?: number, standing?: (body: any, compactions: any[], openings: Opening[]) => { goalTokens: number, briefingTokens: number },
 *   agentHolds?: boolean,
 *   asks?: boolean,
 *   weights?: import("../../core/tokens.js").BlockWeights | null,
 *   answers?: boolean,
 * }} args
 * @returns {Promise<Composition>}
 */
export async function compose(args) {
  // The widgets' preview composes the whole history about a dozen times in a row: the event loop is let in before each
  // composition, so a request that arrived meanwhile — a turn's stream, the dashboard's poll — is answered between them
  // instead of after all of them (HarnessV3-Responsiveness R2), and between its turns below.
  await new Promise((r) => setImmediate(r));
  const { turns, compactions = [], settings, newUser, model, stream = true, system = null, tools = null } = args;
  // The calibration factor for the destination upstream+model, when the caller knows one: an input like any other,
  // so the determinism contract (same inputs → identical bytes) holds — a drifting factor can reshape old turns and
  // break the provider's cached prefix, which is exactly why it arrives from outside instead of being read here.
  const factor = Number(args.factor) > 0 ? Number(args.factor) : null;
  // What each block weighs (`createBlockWeights`), the caller's keeper or this composition's own: a block weighed once
  // is not stringified and hashed again. No block changes in place here — a result rewritten is a new block, weighed
  // anew.
  const weights = args.weights || createBlockWeights();
  const media = args.media || null;
  /** @param {any} b @param {"conversation" | "request"} [scope] */
  const estBody = (b, scope) => estimateBodyTokens(b, scope || "conversation", factor, { weights, media: media ? media(b.messages) : null });
  const ctx = settings?.context || {};
  const form = String(args.form || "plain");
  const results = String(args.results || ctx.results || "keep");
  const window = Number(args.window) > 0 ? Number(args.window) : DEFAULT_WINDOW;
  const comp = ctx.compaction || {};
  /** @type {string[]} */
  const notes = [];

  // The reply's room and the thinking budget (§5.1): thinking rides the body when set; it must leave room under
  // max_tokens, so a budget that does not gets clamped and the clamp is said. The caller resolves the session's
  // cap or the model's stated maximum output; this floor is what remains when nobody knows better.
  let maxTokens = Number(args.maxTokens) > 0 ? Number(args.maxTokens) : DEFAULT_OUTPUT_TOKENS;
  let thinking = Number(settings?.model?.thinking?.budget) > 0 ? Math.floor(Number(settings.model.thinking.budget)) : null;
  if (thinking != null && thinking < THINKING_MIN) {
    notes.push(`thinking: the budget ${thinking} is below the provider's floor of ${THINKING_MIN}; thinking stays off`);
    thinking = null;
  }
  // The provider wants THINKING_MIN ≤ budget_tokens < max_tokens: a budget at or over max_tokens is clamped to leave
  // the floor's worth of room for the answer, never below the floor itself; when max_tokens cannot hold the floor
  // plus one token, thinking stays off.
  if (thinking != null && thinking >= maxTokens) {
    const was = thinking;
    if (maxTokens <= THINKING_MIN) {
      thinking = null;
      notes.push(`thinking: max_tokens ${maxTokens} leaves no room for a thinking budget (at least ${THINKING_MIN}, under max_tokens); thinking stays off`);
    } else {
      thinking = Math.max(THINKING_MIN, maxTokens - THINKING_MIN);
      notes.push(`thinking: the budget ${was} does not leave room under max_tokens ${maxTokens}; clamped to ${thinking}`);
    }
  }
  // The one compaction line: your percentage of the real window (compaction.js). The reply's room is not subtracted
  // here — the max_tokens clamp below guarantees the fit — so the percentage set is the percentage got, unless past it
  // the window would leave a thinking budget no room: room is made before the budget would have to move (#9).
  const usable = thinkingLine(usableWindow(window, comp), window, thinking ?? 0);

  // The head: the newest compaction that still covers the front of the history; turns up to its `to_turn` are gone
  // from the window (the summary stands for them, as the first user message and its acknowledgment), the archive
  // keeps every one of them. Where a coding agent compacted its own context in the middle of a turn, that turn
  // comes from there on: cut by whoever read the turns (`copyTurns`).
  const { head, fromN, inWindow } = copyWindow(turns, compactions);

  // What a compaction marked (a fold compaction, a fork's folded inheritance): a floor under every form.
  const compacted = inWindow.map((t) => compactedShapeOf(t));
  const plan = shapePlan(inWindow.length, form, compacted);
  // A reader with no filament_recall (a coding agent that takes no MCP tools): a count says to re-run a tool instead.
  const view = { ...(ctx.view || {}), keepThinking: settings?.model?.thinking?.keepInHistory === true, calls: callsOf(form), ...(args.recall === false ? { recall: false } : {}) };

  // A pause and its answer (HarnessV3-Views V6-11): the turn that paused ends with Filament's note, and the turn that
  // answered it opens with the developer's answer. Neither reaches the model: sent raw, the two turns join into the
  // trajectory it ran (`assemble`) — the same bytes its resumed requests sent, so the provider's cache holds across
  // the pause; shaped otherwise, the asking turn leaves its note out.
  // The newest turn's pause, which the new message answers (`answers`), is answered as one kept would be.
  const asked = inWindow.map((t, i) => answeredPause(t, inWindow[i + 1]) || (args.answers === true && i === inWindow.length - 1 && !!t.meta?.notice?.kind));
  // A completed turn can shorten a result for the first time even when the setting has not changed.
  const shownResults = new Set();
  const rememberResults = (before, after) => {
    if (before === after) return;
    after.forEach((m, i) => {
      if (m === before[i] || !Array.isArray(m.content)) return;
      m.content.forEach((b, j) => {
        if (b.type === "tool_result" && b !== before[i].content[j]) shownResults.add(b);
      });
    });
  };
  // Answering a pause continues its tool rounds, including after a restart.
  let continuing = inWindow.length;
  if (args.answers) while (continuing && asked[continuing - 1]) continuing--;
  /** One turn rendered under a kind, with the per-turn result policy applied to raw. @param {number} i @param {string} kind */
  const renderOne = (i, kind) => {
    const t = inWindow[i];
    let r = renderAttempts(asked[i] && kind !== "raw" ? withoutNote(t) : t, kind, i >= continuing && kind === "raw" ? { ...view, keepThinking: true } : view);
    // A raw asking turn whose trajectory cannot go raw folds as any other shape does: without the note.
    if (asked[i] && kind === "raw" && r.kind !== "raw") r = { ...renderTurn(withoutNote(t), "fold", view), ...(r.fallback ? { fallback: r.fallback } : {}) };
    let msgs = r.messages;
    // The policies act on the results a turn sends: a raw turn's, and the rounds a fold kept whole of one.
    const sends = r.kind === "raw" || r.kind === "rounds";
    if (sends && results === "status") msgs = statusResults(msgs).messages;
    if (sends && results === "pointer") msgs = pointerResults(msgs).messages;
    // One line: each result its line and, where the line leaves something out, its recall id, on a turn whose lines
    // save LINE_MIN_TOKENS or more.
    let ids = 0;
    if (sends && results === "line") ({ messages: msgs, ids } = lineResults(msgs, { recall: args.recall !== false }));
    rememberResults(r.messages, msgs);
    // Filament's words in the turn's work, by whose they are; those said to the agent's session alone go as they ran,
    // each block with the words every other reader reads beside it (flatten.js `SHARED`): the session holds the turn as
    // it heard it, and its count of the chat's turns stands (acp/prompt.js `turnsWithin`).
    if (sends && t.meta?.filamentWork?.length) {
      msgs = msgs.slice();
      const marks = new Set(t.meta.filamentWork);
      let at = 0;
      for (let j = msgs.length - 1; j > 0; j--) {
        const m = msgs[j];
        if (m.role !== "user" || !Array.isArray(m.content)) continue;
        const own = new Set();
        const spans = new Map();
        /** @type {Map<number, import("../../core/relay-words.js").Span[]>} */
        const alone = new Map();
        for (let k = m.content.length - 1; k >= 0; k--) if (m.content[k]?.type === "text") {
          if (marks.has(at)) {
            own.add(k);
            const authors = t.meta.workAuthors?.[at];
            if (authors) spans.set(k, authors);
            const said = t.meta.workAlone?.[at];
            if (said) alone.set(k, said);
          }
          at++;
        }
        if (!own.size) continue;
        const content = alone.size ? m.content.map((/** @type {any} */ b, /** @type {number} */ k) => (alone.has(k) ? withShared(b, alone.get(k)) : b)) : m.content;
        msgs[j] = { ...m, content, [AUTHORS]: authoredParts(m.content, false, own, spans, alone) };
      }
    }
    msgs = lettersSaid(msgs, args.recall !== false);
    return { ...r, messages: msgs, tokens: estBody({ messages: msgs }), ids };
  };
  // Each turn's work is opened from the archive and weighed here, tens of thousands of messages in a long chat: the
  // server answers what came meanwhile between the turns (core/breather.js), so a composition holds no other request
  // for its whole length — a chat's stream, the page's reads, another chat's turn.
  const breathe = breather();
  /** @type {ReturnType<typeof renderOne>[]} */
  const rendered = [];
  for (let i = 0; i < inWindow.length; i++) {
    rendered.push(renderOne(i, plan[i]));
    await breathe();
  }

  const historyTokens = estBody({ messages: inWindow.flatMap(rawMessages) });
  const lead = head ? leadOf(head) : null;
  // The summary's pair, what came back after it as this reader is told it: the turns the summary stands for come back
  // through filament_recall, said only where it has the tool (reattach.js `withRecall`; the owner's of 11-09, D6). Those
  // it stands for whole: the turn a coding agent's summary stops in is the window's. A pointer (`isPointer`) stands for no
  // part of that turn: its work up to the cut comes back through recall too, as do the turns a pointer before a summary
  // of Filament's stood for (`pointed`).
  const pointer = isPointer(head);
  const from = headFrom(head);
  // Continuing the summary's last row does not change the Recall link already sent with it.
  // A pointer whose cut is not known keeps its turn whole: that turn is the window's, not recall's.
  const to = (head?.id && inWindow[0]?.meta?.afterSummary === head.id) || cutKnown(head) ? fromN : fromN - 1;
  const stands = head && to >= from ? { from, to } : null;
  const headMsgs = lead ? summaryHead(lead, withRecall(head?.attached, args.recall === false ? null : stands) || null, pointer ? POINTER_ACK : SUMMARY_ACK) : [];
  for (const m of headMsgs) if (m.role === "user") Object.assign(m, { [AUTHORS]: authoredParts(m.content, true) });
  /** @param {any[]} msgs */
  const bodyOf = (msgs) => {
    const list = [...headMsgs, ...msgs, newUser];
    return {
      model, max_tokens: maxTokens, stream, ...(system ? { system } : {}), messages: list, ...(tools?.length ? { tools } : {}),
      ...(thinking != null ? { thinking: { type: "enabled", budget_tokens: thinking } } : {}),
    };
  };
  /** The whole history from the rendered turns, with the cross-turn policies applied. */
  let deduped = 0;
  /** The turn each of the history's messages is from, as it was last assembled. @type {number[]} */
  let turnOf = [];
  /** @type {Opening[]} */
  const openings = [];
  const hiddenThinking = new Map();
  const assemble = () => {
    /** @type {any[]} */
    const history = [];
    turnOf = [];
    openings.length = 0;
    hiddenThinking.clear();
    rendered.forEach((r, i) => {
      // The join (V6-11): an asking turn sent raw ends without its note when its answer goes raw too, and that answer
      // opens without the developer's message — the reply that asked follows the asking turn's own work.
      const from = i > 0 && asked[i - 1] && r.kind === "raw" && rendered[i - 1].kind === "raw" ? 1 : 0;
      const to = asked[i] && r.kind === "raw" && rendered[i + 1]?.kind === "raw" ? r.messages.length - 1 : r.messages.length;
      const t = inWindow[i];
      const original = r.stripped ? ("original" in r ? r.original : rawMessages(t)) : null;
      // A joined answer starts at the assistant call that asked. Its user's answer is already in the tool result.
      if (from && from < to) openings.push({ at: headMsgs.length + history.length, turnId: t.turnId, n: t.n, joined: true });
      for (let j = from; j < to; j++) {
        const m = r.messages[j];
        if (original && m.role === "assistant") {
          const content = original[j]?.content;
          const count = content?.filter?.(boundThought).length;
          if (count) hiddenThinking.set(headMsgs.length + history.length, { count, first: content.findIndex(boundThought) });
        }
        const start = !j ? t.meta : "openings" in r && r.openings.get(j);
        if ((!j || start) && m.role === "user" && !t.meta?.refused)
          openings.push({ at: headMsgs.length + history.length, turnId: t.turnId, n: t.n, opening: start?.opening, said: start?.said, ...(j && { retyped: true }) });
        // A fold joins the report blocks with the person's words. Read their boundary on the original message.
        const authored = !j && m.role === "user" ? authoredParts(r.kind === "raw" ? m.content : t.user.content, !TURN_BY[byOfTurn(t)].person || !!t.meta?.refused, t.meta?.refused ? null : personBlocksOf(t)) : undefined;
        history.push(authored ? { ...m, [AUTHORS]: authored } : m);
        turnOf.push(t.n);
      }
    });
    if (results === "dedupe-to-tail") {
      const d = dedupeResults(history, (mi) => turnOf[mi]);
      deduped = d.changed;
      rememberResults(history, d.messages);
      return d.messages;
    }
    return history;
  };
  const history = assemble();
  const body = bodyOf(history);
  const { goalTokens = 0, briefingTokens = 0 } = args.standing?.(body, args.compactions || [], openings) ?? {};
  const estimatedFixed = (Number(args.fixed) > 0 ? Math.round(Number(args.fixed)) : 0) + goalTokens + briefingTokens;
  const previous = turns.at(-1)?.meta?.facts?.context?.receipt;
  const native = args.native;
  const lane = native && previous && (native.lane ? native.lane(previous.model) : previous.model) === native.model && previous.upstream === native.upstream ? previous : null;
  // The turn's ratio scales the estimate at the factor it was learned at (`ratioAt`), never one at the factor learned
  // since: a receipt written before its factor was kept says none, and its ratio is not read.
  const ratio = lane?.ratio != null && "factor" in lane ? contextRatio(lane.ratio, lane.factor) : 1;
  const ratioAt = ratio === 1 ? factor : factorKept(lane?.factor);
  // What the provider counted held the prompt and tools as they were (`fixedTokens`): where they have moved since — a
  // window saved into the prompt, a tool added — the count moves by what they moved, never turned away for it.
  const moved = lane?.fixedTokens != null ? estimatedFixed - lane.fixedTokens : 0;
  const receipt = lane && moved ? { ...lane, input: lane.input + Math.round(ratio * moved), fixedTokens: estimatedFixed } : lane;
  const counted = countedHistory(body.messages.slice(0, -1), receipt, args.native?.thinking);
  const fixed = counted == null ? estimatedFixed : Math.min(estimatedFixed, counted);
  // Count only what the wire carries, at the ratio's factor. The original estimate still shapes the outgoing body.
  const wire = (/** @type {any} */ b) => estimateBodyTokens(b, "conversation", ratioAt, { weights, thinking: args.native?.thinking, media: media ? media(b.messages) : null });
  const sent = counted == null ? Math.max(0, Math.round((fixed + wire(body)) * ratio) - fixed) : counted - fixed + Math.round(ratio * wire({ messages: [newUser] }));
  // The ratio as the loop's rounds and the words carried in weigh by it, at the factor in force: what this request weighs
  // at the ratio's factor over what it weighs at that one — the ratio itself where the factor has not moved.
  const ratioNow = sameFactor(ratioAt, factor)
    ? ratio
    : contextRatio(((fixed + wire(body)) * ratio) / (fixed + estimateBodyTokens(body, "conversation", factor, { weights, thinking: args.native?.thinking, media: media ? media(body.messages) : null })), factor);

  /** @type {TurnReport[]} */
  const perTurn = inWindow.map((t, i) => {
    const r = rendered[i];
    return {
      n: t.n, turnId: t.turnId, shape: "firstKind" in r ? r.firstKind : r.kind, compacted: !!compacted[i], tokens: r.tokens, stubs: r.stubs,
      ...(r.fallback ? { fallback: r.fallback } : {}),
      ...(t.meta?.adapted ? { adapted: t.meta.adapted } : {}),
    };
  });
  // Another window's turns that folded because their tools have no equivalent here (D7): one line, every turn named.
  {
    const folded = inWindow.filter((t) => t.meta?.adapted === "folded");
    if (folded.length) {
      const why = [...new Set(folded.map((t) => String(t.meta.adaptedWhy || "").replace(/^tool calls with no equivalent here \((.*)\)$/, "$1")).filter(Boolean))].join("; ");
      notes.push(`context: turn${folded.length === 1 ? "" : "s"} ${folded.map((t) => t.n).join(", ")} folded — ${folded.length === 1 ? "its tool has" : "their tools have"} no equivalent here${why ? ` (${why})` : ""}`);
    }
  }
  // A fallback fold is the archive's fault: said.
  inWindow.forEach((t, i) => {
    const r = rendered[i];
    if (r.fallback && plan[i] === "raw") notes.push(`turn ${t.n} folded instead of raw: its archived trajectory is not a valid conversation (${r.fallback})`);
  });
  const thinkingStripped = rendered.reduce((n, r) => n + (r.stripped || 0), 0);
  const pointers = results === "line" ? rendered.reduce((n, r) => n + r.ids, 0) : results === "pointer" ? rendered.filter((r) => r.kind === "raw" || r.kind === "rounds").reduce((n, r) => n + r.messages.reduce((k, m) => k + (m.role === "user" && Array.isArray(m.content) ? m.content.filter((b) => b?.type === "tool_result").length : 0), 0), 0) : 0;
  if (deduped) notes.push(`dedupe-to-tail: ${deduped} older result${deduped === 1 ? "" : "s"} of repeated calls point at the newest`);

  let needsCompaction = false;

  // The window stage (§6.8): at the compaction line — your percentage of the
  // model's window — the request is over the line, and the compactor makes room by the session's method before the
  // caller composes again; a turn that asks first (`asks`) stops here instead, and its caller asks the person.
  // The request is the body and what rides beside it (`fixed`, LD-D6): the line guards what the provider receives.
  const whole = sent + fixed;
  const weighs = fixed ? `the request weighs ${whole.toLocaleString()} (its prompt and tools${goalTokens ? " including the goal" : ""} ≈${fixed.toLocaleString()})` : `the history weighs ${sent.toLocaleString()}`;
  const overLine = whole >= usable && inWindow.length > 0;
  const agentHolds = args.agentHolds === true;
  /** A note of the window stage about the request as it goes out: none for a copy that is not sent. @param {string} n */
  const sentNote = (n) => void (agentHolds || notes.push(n));
  if (overLine && args.asks === true) {
    needsCompaction = true;
    sentNote(`${weighs} of the ${window.toLocaleString()}-token window, past the ${usable.toLocaleString()}-token compaction line: this session asks before it makes room (context.compaction.mode)`);
  }
  // The fit guarantee (Step 6): the line is a plain percentage now, so the reply's room is guaranteed by clamping
  // max_tokens to what remains of the window — the floor is the least a reply may ask for. Below the floor nothing
  // fits, and the turn stops in words (needsCompaction) rather than sending a request the provider must refuse.
  // The clamp holds a headroom back: `sent` measures the body as composed, but the lane appends furniture after
  // the compose (memory's briefing — budgeted at 1,200 tokens — its blocks and tools), and the estimate itself
  // drifts a little against the provider's count; an exact-fit clamp would spend the turn's one refusal on that.
  const headroom = replyHeadroom(window);
  const room = window - whole;
  // Preserve the existing request shape. The loop caps each actual round against the provider count.
  const shapeRoom = args.native ? window - estimatedFixed - estBody(body) : room;
  if (agentHolds && (needsCompaction || room < THINKING_MIN))
    notes.push(`Filament's copy of the chat weighs ≈${whole.toLocaleString()} of the agent's ${window.toLocaleString()}-token window, ${room < THINKING_MIN ? `leaving under the ${THINKING_MIN.toLocaleString()}-token reply floor` : `past the ${usable.toLocaleString()}-token compaction line`}. ${COPY_WORDS}`);
  if (room < THINKING_MIN) {
    needsCompaction = true;
    sentNote(`the request leaves ${Math.max(0, room).toLocaleString()} tokens of the ${window.toLocaleString()}-token window — not even the ${THINKING_MIN.toLocaleString()}-token reply floor fits; compact before the next turn`);
  } else if (maxTokens > shapeRoom - headroom) {
    const was = maxTokens;
    maxTokens = Math.max(THINKING_MIN, Math.min(maxTokens, shapeRoom - headroom));
    body.max_tokens = maxTokens;
    sentNote(`max_tokens ${was.toLocaleString()} clamped to ${maxTokens.toLocaleString()} — the request is ${whole.toLocaleString()} of the ${window.toLocaleString()}-token window, ${headroom.toLocaleString()} held for what rides after the compose (memory's briefing, blocks and tools) and the estimate's own drift`);
    // The thinking budget must stay under the clamped max_tokens too, by the rule above. A loop turn's keeps what its
    // settings say: room never moves it, each round weighs its own and says why where it goes without (loop.js
    // `callRound`, #9).
    if (thinking != null && thinking >= maxTokens && !args.native) {
      if (maxTokens <= THINKING_MIN) {
        thinking = null;
        delete body.thinking;
        sentNote(`thinking: the clamped max_tokens ${maxTokens.toLocaleString()} leaves no room for a thinking budget; thinking stays off`);
      } else {
        thinking = Math.max(THINKING_MIN, maxTokens - THINKING_MIN);
        body.thinking = { type: "enabled", budget_tokens: thinking };
        sentNote(`thinking: clamped to ${thinking.toLocaleString()} under the clamped max_tokens`);
      }
    }
  }
  if (thinkingStripped) notes.push(`${thinkingStripped} thinking block${thinkingStripped === 1 ? "" : "s"} of earlier turns left out (model.thinking.keepInHistory is off)`);

  const count = (k) => perTurn.filter((p) => p.shape === k).length;
  const gone = !head ? null : pointer ? pointedOf(head) : pointedUnder(head);
  const authoredMessages = body.messages.filter(m => m[AUTHORS]).length;
  const report = {
    ...(authoredMessages ? { authoredMessages } : {}),
    form, results, version: VIEW_VERSION, adapterVersion: ADAPTER_VERSION, turns: perTurn, historyTokens, sentTokens: sent, fixedTokens: fixed,
    ...(goalTokens ? { goalTokens } : {}),
    ...(briefingTokens ? { briefingTokens } : {}),
    // History-scoped and history-comparable: sentTokens measures the whole outgoing body (summary head, the new
    // user message, system, tools), so diffing it against historyTokens understates the fold by the draft and
    // clamps to zero whenever the fold saved less than the draft weighed. This one is the shaped history alone.
    shapedTokens: estBody({ messages: history }),
    // The earlier turns as they go — the summary before them and the shaped history, never the system prompt, the tools
    // or the new message. The instant line is held against the turns alone (compactor.js `foldedTurnsWeight`).
    earlierTokens: counted == null ? Math.round(wire({ messages: [...headMsgs, ...history] }) * ratio) : Math.max(0, counted - fixed),
    ...(ratioNow === 1 ? {} : { contextRatio: ratioNow }),
    ...(counted == null ? {} : { receipt }),
    totalTurns: turns.length, underSummary: turns.length - inWindow.length,
    // A turn a fold kept, its earlier rounds folded, counts among the folded.
    foldedTurns: count("fold") + count("rounds"), rawTurns: count("raw"),
    stubs: perTurn.reduce((n, p) => n + p.stubs, 0), deduped, pointers, thinkingStripped,
    // The calibration factor these numbers carry (null = the plain heuristic): the meter can say which scale it is
    // showing instead of mixing one with the other unlabeled.
    factor: factor ?? null,
    // What the head left out of the copy, where an agent's own compaction handed no summary over (`pointed`): the
    // pointer's own, or what one under a summary written over it left out.
    head: head ? { fromTurn: Number(head.from_turn) || 1, toTurn: Number(head.to_turn), kind: String(head.kind), ...(madeDuring(head) == null ? {} : { during: madeDuring(head) }), ...(pointer ? { pointer: true, by: String(head.detail?.by || "") } : {}), ...(gone ? { pointed: gone } : {}) } : null,
    overLine, needsCompaction, thinking,
    window, usable, notes,
  };
  // The turn each message ahead of the new one is from: the head's (the turn its summary reaches into, or ends with),
  // a turn of the window's.
  const headTurn = head ? (cutTurn(head) ?? Number(head.to_turn)) : 0;
  const places = [...(lead ? [headTurn, headTurn] : []), ...turnOf];
  return { body, report, places, ...(head?.id && { summary: { id: head.id, through: fromN - 1 } }), openings, ...(shownResults.size && { shownResults }), ...(hiddenThinking.size && { hiddenThinking }) };
}
