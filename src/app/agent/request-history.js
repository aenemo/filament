// @ts-check
// Only the latest accepted prompt survives. Its fingerprints stay in the archive, never on a traffic record.
import { hash } from "node:crypto";
import { pastEffort } from "../../core/effort-marks.js";
import { matchingPricingRows } from "../../core/pricing.js";
import { bareModel, strippedFields } from "../../core/shaping.js";
import { mediaIn } from "../../core/media.js";
import { refusedOn } from "../../core/turn-facts.js";
import { pauseAt } from "../../services/memory/fork-prompt.js";
import { bindingRefusal, boundThought, restoreOmissions, unbindAt, unbindThinking } from "./bindings.js";

export const REWRITE_EVENTS = Object.freeze(["settings", "fork settings", "update", "upgrade", "destination", "remote access", "prefix missing", "history missing", "worker",
  "archive gap", "archive restored", "results", "view", "media", "project move", "compaction", "undo compaction", "fork",
  "rewind", "undo rewind", "cleared", "rounds", "declined", "effort", "rules", "thinking off", "window", "unexplained"]);

const digest = (s) => hash("sha256", s, "base64url").slice(0, 24);
const kinds = new Set(["thinking", "redacted_thinking", "text", "tool_use", "tool_result", "image", "document",
  "input_text", "output_text", "input_image", "image_url", "function_call", "function_call_output", "reasoning"]);

/** Ignore only transport markers, never a field of the same name inside e.g. a tool's input. */
function unmarked(b) {
  if (!b || !Object.hasOwn(b, "cache_control")) return b;
  const { cache_control: _, ...rest } = b;
  return rest;
}

const stamp = (kind, json) => kind + ":" + digest(json);
const kindOf = (part) => part?.split(":", 1)[0];
const asBlocks = (content) => typeof content === "string" ? [{ type: "text", text: content }] : content || [];
const messageField = wire => wire === "responses" ? "input" : "messages";

/** @param {any[]} parts @param {string} kind @param {boolean} anthropic */
function section(parts, kind, anthropic) {
  let chars = parts.length ? parts.length + 1 : 0;
  const blocks = parts.map(b => {
    const json = JSON.stringify(anthropic ? unmarked(b) : b);
    chars += json.length;
    return stamp(kind, json);
  });
  return { chars, blocks };
}

// Offsets into the compact JSON the adapter already encoded. Skip nested values intact, even large tool results.
function encoded(json) {
  const syntax = /["{}\[\],]/g;
  function quoted(at) {
    for (;;) {
      at = json.indexOf('"', at + 1);
      if (at < 0) throw new Error("unfinished JSON string");
      let i = at;
      while (json[i - 1] === "\\") i--;
      if ((at - i) % 2 === 0) return at + 1;
    }
  }
  function end(start) {
    if (json[start] === '"') return quoted(start);
    let depth = 0;
    syntax.lastIndex = start;
    for (;;) {
      const m = syntax.exec(json);
      if (!m) throw new Error("unfinished JSON value");
      const s = m[0];
      if (s === '"') syntax.lastIndex = quoted(m.index);
      else if (s === "{" || s === "[") depth++;
      else if (!depth) return m.index;
      else if (s !== "," && --depth === 0) return syntax.lastIndex;
    }
  }
  // The visitor can descend into a field and return its end, so even deeply nested payloads take one pass.
  function each(start, visit) {
    const object = json[start] === "{";
    const stop = object ? "}" : "]";
    let pos = start + 1, n = 0;
    while (json[pos] !== stop) {
      let name = "";
      const field = pos;
      if (object) {
        const next = quoted(pos);
        name = json.slice(pos + 1, next - 1);
        pos = next + 1;
      }
      pos = visit(pos, name, n++, field) ?? end(pos);
      if (json[pos] === stop) break;
      if (json[pos] !== ",") throw new Error("unexpected JSON separator");
      pos++;
    }
    return pos + 1;
  }
  return { each, end };
}

/** @param {any} body @param {string} json @param {string} wire */
function prompt(body, json, wire) {
  const { each, end } = encoded(json);
  const anthropic = wire === "anthropic";
  const key = messageField(wire);
  const fields = body[key];
  /** @type {string[][]} */
  const messages = [];
  const frames = new Map();
  function block(start, b, parts) {
    let value = "", stop;
    if (anthropic && b && Object.hasOwn(b, "cache_control")) {
      // Ignore the marker alone. Tool inputs can have their own fields of this name.
      let from = start;
      stop = each(start, (at, name, i, field) => {
        if (name !== "cache_control") return;
        const next = end(at);
        value = json.slice(start, i ? field - 1 : field);
        from = !i && json[next] === "," ? next + 1 : next;
        return next;
      });
      value += json.slice(from, stop);
    } else {
      stop = end(start);
      value = json.slice(start, stop);
    }
    const kind = b?.type === "thinking" && !boundThought(b) ? "unsigned" : kinds.has(b?.type) ? b.type : "content";
    parts.push(stamp(kind, value));
    return stop;
  }
  function message(start, _, i) {
    const m = fields[i];
    const system = (wire === "openai" || wire === "responses") && (m.role === "system" || m.role === "developer");
    const kind = system ? "system" : kinds.has(m.type) ? m.type : m.tool_calls ? "tool_calls" : "message";
    const parts = [""];
    let frame = "", from = start;
    const stop = each(start, (at, name) => {
      if (name !== "content") return;
      frame = json.slice(start, at);
      if (Array.isArray(m.content)) {
        from = each(at, (pos, _, j) => block(pos, m.content[j], parts));
        frame += "[]";
      } else {
        from = end(at);
        const value = json.slice(at, from);
        // A cache marker wraps an Anthropic string as one text block.
        if (anthropic && typeof m.content === "string") {
          frame += "[]";
          parts.push(stamp("text", '{"type":"text","text":' + value + '}'));
        } else parts.push(stamp(typeof m.content === "string" ? "text" : "content", value));
      }
      return from;
    });
    frame += json.slice(from, stop);
    let id = frames.get(frame);
    if (!id) {
      id = stamp(kind, frame);
      frames.set(frame, id);
    }
    parts[0] = id;
    messages.push(parts);
    return stop;
  }
  if (typeof fields === "string") messages.push([stamp("text", JSON.stringify(fields))]);
  else each(0, (at, k) => k === key && Array.isArray(fields) ? each(at, message) : undefined);
  const systemIn = m => m.role === "system" || m.role === "developer";
  const system = wire === "openai" ? fields.filter(systemIn)
    : wire === "responses" ? [...(Array.isArray(fields) ? fields.filter(systemIn) : []), ...asBlocks(body.instructions)]
    : asBlocks(body.system);
  return {
    tools: section(body.tools || [], "tool", anthropic),
    system: section(system, "system", anthropic),
    thinking: digest(JSON.stringify(body.thinking ?? body.reasoning ?? body.reasoning_effort ?? null)),
    effort: digest(JSON.stringify(body.output_config?.effort ?? null)),
    tool_choice: digest(JSON.stringify(body.tool_choice ?? null)),
    messages,
  };
}

function first(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i < a.length || i < b.length ? i : -1;
}

/** @typedef {{ at: string, before?: string, after?: string, event?: string }} Change */

const reasoning = p => p?.startsWith("thinking:") || p?.startsWith("redacted_thinking:");
const placeholder = stamp("text", JSON.stringify({ type: "text", text: "(thinking)" }));
function thinkingLeft(a, b) {
  const kept = a.filter(p => !reasoning(p));
  if (kept.length === 1) kept.push(placeholder);
  return first(kept, b) === -1;
}

// A new prefix retires all signed reasoning. The first affected message may be much later.
function firstMessageChange(was, now, restored, prefix) {
  for (let i = 0; i < Math.min(was.messages.length, now.messages.length); i++) {
    const sent = was.messages[i], candidate = now.messages[i];
    if (prefix && sent.some(reasoning)) return i;
    if (first(sent, candidate) === -1) continue;
    // After an upgrade, reasoning disabled when these bytes went out can surface for the first time.
    if (candidate.some(reasoning) && thinkingLeft(candidate, sent)) restored.push(i);
    else return i;
  }
  const answer = was.messages.length;
  if (now.messages.length < answer) return now.messages.length;
  // Only the reply immediately after the signed prefix can belong to that request.
  for (let i = answer + 1; i < now.messages.length; i++) {
    if (now.messages[i].some(reasoning)) return now.messages[answer].some(reasoning) ? answer + 1 : answer;
  }
  return Infinity;
}

// Removing the answer restores the pause's note one message before the next user turn. Its note is kept whatever the
// wire or head (`pauseAt` finds the pause in each request); the split's event is said on the same wire and head alone.
function splitAnswer(was, now) {
  if (!was?.scope || !now.scope) return;
  const kept = new Set(now.cuts?.map(c => c[0]));
  const notes = (was.answerNotes || []).filter(n => kept.has(n.ask));
  const rewound = was.scope.rewound !== now.scope.rewound || was.scope.rewind !== now.scope.rewind;
  const index = rewound ? was.cuts?.findIndex(([id, , , joined], i) => joined && !kept.has(id) && kept.has(was.cuts[i - 1]?.[0])) : -1;
  if (index > 0) {
    const [answer, , at] = was.cuts[index];
    notes.push({ ask: was.cuts[index - 1][0], answer, bound: was.messages[at]?.some(reasoning) === true });
  }
  // A reopened answer is still bound only while its entire signed prefix survives, its pause where it stood.
  if (notes.length) {
    const prefix = was.model === now.model && was.provider === now.provider &&
      first(was.system.blocks, now.system.blocks) === -1 && first(was.tools.blocks, now.tools.blocks) === -1;
    const edge = prefix ? was.messages.findIndex((m, i) => !now.messages[i] || first(m, now.messages[i]) !== -1) : 0;
    now.answerNotes = notes.map(n => {
      const at = pauseAt(now.cuts, n.ask)?.sent;
      return n.bound && (at == null || at !== pauseAt(was.cuts, n.ask)?.sent || (edge >= 0 && edge < at)) ? { ...n, bound: false } : n;
    });
  }
  if (now.wire !== was.wire || was.head !== now.head) return;
  if (was.splitAt != null && kept.has(was.scope.turn)) return { event: "fork", at: was.splitAt };
  if (index > 0) return { event: "rewind", at: was.cuts[index][2] };
}

// Only the digest survives the request. Price rows for other models cannot shape it.
function rulePrint(plan, model) {
  const { rules, caps, upstream } = plan;
  const { pricing, ...destination } = upstream || {};
  return digest(JSON.stringify([rules, caps, destination, matchingPricingRows(model, pricing)]));
}

const rulesChanged = (was, now) => was.rules && now.rules && was.rules !== now.rules;

// A changed effort entry shifts later wire addresses only if it enters or leaves the conversation.
function ruleEntries(was, now) {
  if (was.wire !== "anthropic" || !rulesChanged(was, now)) return;
  const a = was.effortAfter || [], b = now.effortAfter || [];
  const entries = new Set();
  let shift = Infinity;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      shift = 1 + i + Math.min(a[i] ?? Infinity, b[i] ?? Infinity);
      break;
    }
    entries.add(a[i] + i + 1);
  }
  return (i, before, after, j) => i >= shift || entries.has(i) ||
    kindOf(before?.[j]) === "unsigned" || kindOf(after?.[j]) === "unsigned" ? "rules" : undefined;
}

/** @returns {Change[]} */
function compare(was, now, foldedFrom, prefixEvent, turnUser, edits, retired, original, presentation, split) {
  if (!was) return [];
  /** @type {Change[]} */
  const changes = [];
  const route = was.wire !== now.wire || was.model !== now.model || was.provider !== now.provider ? "destination" : undefined;
  const compact = now.head !== was.head ? was.beforeSummary ? "fork" : now.head < was.head ? "undo compaction" : "compaction" : undefined;
  const scope = was.scope && now.scope;
  const project = scope && was.scope.project !== scope.project ? "project move" : undefined;
  const rewind = scope && (was.scope.rewound !== scope.rewound || was.scope.rewind !== scope.rewind)
    ? scope.rewound < was.scope.rewound ? "undo rewind" : "rewind" : undefined;
  // The reasoning the chat asks for: its level, its budget, and the max_tokens that budget must stay under.
  const effort = scope && (was.scope.effort !== scope.effort || was.scope.budget !== scope.budget || was.scope.maxTokens !== scope.maxTokens) ? "effort" : undefined;
  // A round the window left no room for its thinking went without it (loop.js `callRound`), and the next with room takes it back.
  const room = !!was.roomless !== !!now.roomless ? "window" : undefined;
  const operator = rulesChanged(was, now) ? "rules" : undefined;
  const entry = ruleEntries(was, now);
  if (was.effort && was.effort !== now.effort) changes.push({ at: "output_config.effort", event: route || effort || compact || rewind || operator });
  for (const key of ["tools", "system"]) {
    const a = was[key].blocks, b = now[key].blocks;
    const i = first(a, b);
    if (i !== -1) changes.push({ at: key + "." + i, before: kindOf(a[i]), after: kindOf(b[i]), event: route || project || compact || prefixEvent || operator });
  }
  for (const key of ["thinking", "tool_choice"]) {
    if (was[key] !== now[key]) changes.push({ at: key, event: route || (key === "thinking" && (effort || room)) || operator });
  }
  const name = messageField(now.wire);
  // Appending new messages is ordinary progress. Replacing or losing a previous one is a change.
  for (let i = 0; i < was.messages.length; i++) {
    const a = was.messages[i], b = now.messages[i] || [];
    const j = first(a, b);
    if (j === -1 || (kindOf(a[0]) === "system" && kindOf(b[0]) === "system")) continue;
    const at = name + "." + i + (j ? ".content." + (j - 1) : "");
    const dropped = reasoning(a[j]) && thinkingLeft(a, b);
    const source = original(i);
    changes.push({ at, before: kindOf(a[j]), after: kindOf(b[j]), event: route || project || compact ||
      (split?.at === i && split.event) || (i >= turnUser && rewind) || (i >= foldedFrom ? "rounds" : edits.get(source)) ||
      presentation(i, a, b, j) || entry?.(i, a, b, j) ||
      (dropped ? retired.get(source) || (scope && !scope.keep && i < turnUser ? "thinking off" : undefined) : undefined) });
    if (!b.length) break;
  }
  return changes;
}

// Inserted messages belong to the draft message they expand. Keep provider addresses in diagnostics.
function originalIndex(at, sentIndex) {
  let start = 0, end = at;
  while (start < end) {
    const mid = Math.ceil((start + end) / 2);
    if (sentIndex(mid) <= at) start = mid;
    else end = mid - 1;
  }
  return start;
}

// Only media that went as words needs a fingerprint here. A repeated substitution costs no signatures.
function substitutions(draft, sent, expanded) {
  const result = new Map();
  for (const { m, b, t } of mediaIn(draft)) {
    const block = sent.messages[expanded(m)]?.content?.[b];
    const value = t < 0 ? block : block?.content?.[t];
    if (value?.type !== "text") continue;
    result.set(m, (result.get(m) || "") + b + "." + t + ":" + digest(value.text));
  }
  return result;
}

// A summary can move a retained turn. Match its messages within that turn, never against a different one.
function retainedPositions(was, now) {
  const same = was.head === now.head;
  if (!same && (!was.cuts?.length || !now.cuts?.length)) return () => undefined;
  if (same && first(was.effortAfter || [], now.effortAfter || []) === -1) return i => i;
  const before = same ? [[0, 0, 0]] : was.cuts;
  if (!Array.isArray(before) || !before.every(row => Array.isArray(row) && Number.isSafeInteger(row[2]) && row[2] >= 0 && row[2] <= was.messages.length))
    return () => undefined;
  // A level takes a wire position of its own. Match the other entries in order inside each retained turn.
  const after = same ? before : now.cuts;
  const starts = new Map(after.map(([turn, , at], i) => [turn, [at, after[i + 1]?.[2] ?? now.messages.length]]));
  const levels = prompt => new Set(prompt.effortAfter?.map((at, i) => at + i + 1));
  const old = levels(was), current = levels(now);
  const positions = new Map();
  for (const [n, [turn, , start]] of before.entries()) {
    const next = starts.get(turn);
    if (!next) continue;
    let [at, end] = next;
    // The last turn can still carry the reply immediately after the accepted request.
    const stop = before[n + 1]?.[2] ?? was.messages.length + 1;
    for (let i = start; i < stop; i++) {
      if (old.has(i)) continue;
      while (current.has(at)) at++;
      if (at >= end) break;
      positions.set(i, at++);
    }
  }
  return i => positions.get(i);
}

// A provider refusal belongs to the signature, even if a different reply is later omitted in its place.
function keepOmission(saved, entry) {
  const id = entry.at + ":" + entry.keys.join();
  if (!saved.get(id)?.rejected) saved.set(id, entry);
}

// Across formats only the draft keeps the original message positions. After a summary match by signature.
function translatedOmissions(was, now, messages, restoredAt, sentIndex) {
  if (!was?.omitted || (was.wire === "anthropic" && now.wire === "anthropic")) return;
  const saved = new Map();
  for (const entry of was.omitted) {
    let i = restoredAt?.get(entry.keys.find(k => restoredAt.has(k)));
    if (i == null && was.head === now.head) {
      const old = was.wire === "anthropic" ? originalIndex(entry.at, n => pastEffort(n, was.effortAfter)) : entry.at;
      const start = was.cuts?.findLast(c => c[1] <= old);
      if (!start) i = old;
      else {
        const n = now.cuts?.findIndex(c => c[0] === start[0]) ?? -1;
        if (n < 0) continue;
        i = now.cuts[n][1] + old - start[1];
        if (i >= (now.cuts[n + 1]?.[1] ?? messages?.length)) continue;
      }
    }
    const m = messages?.[i];
    if (m?.role !== "assistant" || (!entry.rejected && m.content?.some?.(boundThought))) continue;
    const at = now.wire === "anthropic" ? sentIndex(i) : i;
    if (now.wire !== "anthropic" || now.messages[at]) keepOmission(saved, { ...entry, at });
  }
  return saved;
}

// The request covers its own messages and the reply immediately after them.
const coveredThrough = prompt => prompt.messages.length - Number(!!prompt.unverifiedAnswer);

// Carry an omission only as long as the accepted request still has its message.
// A refusal also guards the same user request through a replacement of its reply.
function omissions(was, now, removed, { sentIndex, original, carried }, hiddenThinking) {
  const translated = now.wire !== "anthropic";
  const saved = carried || new Map();
  let off;
  // Without a previous request to compare, count the signed blocks excluded by this composition.
  if (!was && !translated && hiddenThinking && now.scope && !now.scope.keep) {
    for (const [from, hidden] of hiddenThinking) {
      const at = sentIndex(from);
      if (at >= now.scope.sentUser || !now.messages[at]) continue;
      off ??= { event: "thinking off", removed: 0, from, changed: "messages." + at + ".content." + hidden.first };
      off.removed += hidden.count;
    }
  }
  if (!translated && was?.wire === "anthropic") {
    const position = retainedPositions(was, now);
    const same = (a, b) => was.messages[a] && now.messages[b] && first(was.messages[a], now.messages[b]) === -1;
    for (const entry of was.omitted || []) {
      const at = position(entry.at);
      if (same(entry.at, at) || (entry.rejected && now.messages[at] && same(entry.at - 1, at - 1)))
        keepOmission(saved, at === entry.at ? entry : { ...entry, at });
    }
    for (let old = 0; old < was.messages.length; old++) {
      const message = was.messages[old];
      if (!message.some(reasoning)) continue;
      const i = position(old);
      if (now.messages[i] && !now.messages[i].some(reasoning) && thinkingLeft(message, now.messages[i])) {
        const keys = message.filter(reasoning);
        keepOmission(saved, { at: i, keys });
        // History can leave these out before omit() sees the draft.
        if (now.scope && !now.scope.keep && i < now.scope.sentUser && !removed.has(original(i))) {
          off ??= { event: "thinking off", removed: 0, from: original(i), changed: "messages." + i + ".content." + (message.findIndex(reasoning) - 1) };
          off.removed += keys.length;
        }
      }
    }
    // A tool reply can survive Stop or failure without appearing in a subsequent accepted request.
    const at = position(was.messages.length);
    if (hiddenThinking && was.messages.length <= coveredThrough(was) && now.scope && !now.scope.keep && at < now.scope.sentUser) {
      const from = original(at);
      const hidden = hiddenThinking.get(from);
      if (hidden && sentIndex(from) === at && now.messages[at]) {
        off ??= { event: "thinking off", removed: 0, from, changed: "messages." + at + ".content." + hidden.first };
        off.removed += hidden.count;
      }
    }
  }
  for (const [i, entry] of removed) {
    // A translation can merge or discard messages. Its omitted keys belong to the loop draft.
    const at = translated ? i : sentIndex(i);
    if (translated || (now.messages[at] && !now.messages[at].some(reasoning))) keepOmission(saved, { at, ...entry });
  }
  if (saved.size) now.omitted = [...saved.values()];
  return off;
}

/** @typedef {((rec: any, body: any, wire: string, json: string, translated?: number[]) => void) & {
 *   protect?: (body: any, json: string, effortAfter?: number[], canReplan?: boolean) => any,
 *   cacheBefore?: number, previousTurn?: number,
 *   expanded?: (indexOf: (at: number) => number, messages: any[]) => void,
 *   trimmed?: boolean, prepare?: (sent: any, provider: string, model: string, converted: boolean, plan?: { rules: any, caps?: any, upstream?: any }) => any,
 *   unkept?: (at: number) => void
 * }} InspectPrompt */

/** @typedef {{ previous?: any, expected: boolean | undefined, keep: (accepted: any) => void,
 *   pending?: any, defer?: (changes: any) => void }} WorkerHistory */

/**
 * A turn's own model requests only. Forks, summaries and workers cannot replace a chat's last accepted request.
 * @param {{ archive?: any, chain?: string | null, window?: string, parent: any, worker?: boolean | WorkerHistory, alongside?: boolean, scope?: any, expected?: boolean, positions?: number[][], shownResults?: Set<any>, hiddenThinking?: Map<number, { count: number, first: number }>, folded?: (i: number) => boolean }} options
 */
export function requestHistory({ archive, chain, window = "harness", parent, worker = false, alongside = false, scope = null, expected = false, positions = [], shownResults, hiddenThinking, folded }) {
  /** @type {any} */
  let previous = null;
  /** @type {any} */
  let pending = null;
  const shown = blocks => blocks && new Set(Array.from(blocks, b => stamp("tool_result", JSON.stringify(unmarked(b)))));
  let results = shown(shownResults);
  let prefixEvent = "";
  let firstSend = true;
  let restoredAt;
  let firstAccepted = false;
  let generation = 0;
  /** Whether the round about to be sent goes without the thinking the turn asks, its window leaving no room (`thinkingRoom`). */
  let roomless = false;
  const thread = typeof worker === "object" ? worker : null;
  const stored = !worker && chain && archive?.lastPrompt && archive?.keepPrompt;
  const missed = () => { parent.promptCheckFailed = true; };
  if (stored || thread) {
    try {
      previous = thread ? thread.previous ?? null : archive.lastPrompt(chain, window);
      if (previous && (!Array.isArray(previous.messages) || !previous.tools?.blocks || !previous.system?.blocks))
        throw new Error("Incomplete request fingerprint");
    } catch {
      previous = null;
      missed();
    }
    if (!previous && ((thread ? thread.expected : expected) || parent.promptCheckFailed)) prefixEvent = "history missing";
    else if (!previous && thread && thread.expected === undefined) prefixEvent = "upgrade";
  }
  const work = previous?.workerChanges || thread?.pending;
  let foldedFrom = work?.foldedFrom ?? Infinity;
  let rewriteFrom = work?.rewriteFrom ?? Infinity;
  const removed = new Map(work?.removed);
  const retired = new Map(work?.retired);
  const edits = new Map(work?.edits);
  const rewrites = new Map(work?.rewrites);
  /** @param {number} [beforeSummary] */
  const omit = (messages, from, event, beforeSummary) => {
    if (from < 0) return 0;
    if (event !== "refusal" && !REWRITE_EVENTS.includes(event)) event = "unexplained";
    if (event === "rounds") foldedFrom = Math.min(from, foldedFrom);
    rewriteFrom = Math.min(rewriteFrom, from);
    const n = unbindThinking(messages, from, (i, keys) => {
      removed.set(i, { keys, ...(event === "refusal" && { rejected: true }) });
      retired.set(i, event);
    });
    // A worker's next request takes its summary generation from this event even without reasoning.
    const summary = beforeSummary != null || (thread && event === "compaction");
    if (event !== "refusal" && (n || summary || ["archive gap", "archive restored", "upgrade", "prefix missing", "history missing", "update", "settings", "fork settings", "remote access"].includes(event))) {
      const row = rewrites.get(event) || { event, removed: 0, from };
      row.from = Math.min(row.from, from);
      row.removed += beforeSummary ?? n;
      rewrites.set(event, row);
    }
    return n;
  };
  return {
    omit,
    endsWithTurn(id) {
      return positions.at(-1)?.[0] === id;
    },
    /** @param {ReturnType<typeof import("./openings.js").openingsOf>} next @param {boolean} joined */
    recomposed(next, joined) {
      positions = next.positions;
      folded = next.folded;
      hiddenThinking = next.hiddenThinking;
      results = shown(next.shownResults);
      if (scope) scope.joined = joined;
    },
    // Count the whole exchange before a summary replaces it, including replies that disappear.
    beforeSummary(messages, from) {
      if (!thread) return;
      let n = 0;
      for (let i = from; i < messages.length; i++) {
        const m = messages[i];
        if (m.role === "assistant" && Array.isArray(m.content)) n += m.content.filter(boundThought).length;
      }
      return n;
    },
    /**
     * A worker or a chat's turn that ends keeps the conversation it edited. Only an accepted request consumes its changes,
     * and only the window's owner advances its history. A chat's next turn composes again from the archive all up to its
     * message and finds again what changed there: the turn keeps what it rewrote in its own work, after its message,
     * which the archive keeps as the loop left it, its rows counted from that.
     * @param {number} [turnUser]  a chat turn's message
     */
    finish(turnUser) {
      if (!Number.isFinite(rewriteFrom) || (!thread && (alongside || !previous))) return;
      if (thread) {
        const workerChanges = { rewriteFrom, ...(Number.isFinite(foldedFrom) && { foldedFrom }), removed: [...removed], retired: [...retired], edits: [...edits], rewrites: [...rewrites] };
        if (previous) thread.keep({ ...previous, workerChanges });
        else thread.defer?.(workerChanges);
        return;
      }
      const own = (/** @type {[number, any]} */ [i]) => i > (turnUser ?? Infinity);
      const kept = { removed: [...removed].filter(own), retired: [...retired].filter(own), edits: [...edits].filter(own) };
      /** @type {Map<string, { event: string, removed: number, from: number }>} */
      const rows = new Map();
      for (const [i, { keys }] of kept.removed) {
        const event = retired.get(i);
        if (!event || event === "refusal") continue;
        const row = rows.get(event) || { event, removed: 0, from: i };
        row.from = Math.min(row.from, i);
        row.removed += keys.length;
        rows.set(event, row);
      }
      const from = Math.min(...[kept.removed, kept.retired, kept.edits].flatMap(m => m.map(([i]) => i)), foldedFrom);
      if (!Number.isFinite(from)) return;
      try {
        archive.keepPrompt(chain, window, { ...previous, workerChanges: { rewriteFrom: from, ...(Number.isFinite(foldedFrom) && { foldedFrom }), ...kept, rewrites: [...rows] } });
      } catch {
        missed();
      }
    },
    edited(at, event) {
      edits.set(at, event);
    },
    refusal(failure, messages) {
      return bindingRefusal(failure, messages, pending?.check.changes, pending?.original);
    },
    recordRefusal(entry) {
      (parent.thinkingRefusals ||= []).push(entry);
    },
    /** @param {string} event @param {number} [head] */
    prefixChanged(event, head = undefined) {
      if (event) prefixEvent = event;
      if (scope && head != null) scope.head = head;
    },
    effort(level) {
      if (scope) scope.effort = level;
    },
    /** The thinking budget and max_tokens a switch at a step brings, as the chat's settings name them. @param {{ budget?: unknown, maxTokens?: unknown }} o */
    reasoning({ budget, maxTokens }) {
      if (scope) Object.assign(scope, { budget, maxTokens });
    },
    /** Whether the next round goes without the turn's thinking for want of room (loop.js `callRound`). @param {boolean} off */
    thinkingRoom(off) {
      roomless = off;
    },
    /** Only a completed fold can explain changes, and only in the part it replaced. */
    /** Open a new round. Its route may try several destinations before one answers. @returns {InspectPrompt} */
    sending(draft, turnUser = Infinity) {
      const checkThinking = !firstAccepted && previous?.wire === "anthropic" && scope && !scope.keep && turnUser > 0;
      if (firstSend) {
        firstSend = false;
        if (previous?.omitted?.length && Array.isArray(draft.messages)) {
          restoredAt = restoreOmissions(draft.messages, new Set(previous.omitted.flatMap(o => o.keys)));
        }
        const gaps = parent.historyGaps || [];
        const old = previous?.gaps || [];
        const same = g => other => other.turn === g.turn && other.part === g.part;
        for (const g of old) {
          if (gaps.some(same(g))) continue;
          const at = positions.find(([, , n]) => n === g.turn)?.[1];
          if (at != null && at < turnUser) edits.set(at, "archive restored");
        }
        for (const g of gaps) if (!old.some(same(g))) edits.set(g.at, "archive gap");
        if (scope && previous?.scope && previous.scope.project !== scope.project) prefixEvent = "project move";
        if (prefixEvent === "compaction" && previous?.beforeSummary) prefixEvent = "fork";
        else if (prefixEvent === "compaction" && scope && scope.head < previous?.head) prefixEvent = "undo compaction";
      }
      if (prefixEvent && Array.isArray(draft.messages)) omit(draft.messages, 0, prefixEvent);
      for (const [i, event] of edits) if (event === "archive gap" || event === "archive restored") omit(draft.messages, i, event);
      pending = null;
      const mine = ++generation;
      const withoutThinking = roomless;
      const continued = thread && !firstAccepted && previous;
      let rules;
      let stripSystem = false;
      let media = new Map();
      let changed = edits;
      let dropped = retired;
      let expanded = i => i;
      /** @type {number[] | undefined} */
      let effortAfter;
      const anthropicIndex = i => pastEffort(expanded(i), effortAfter);
      const draftIndex = i => originalIndex(i, anthropicIndex);
      const prior = previous?.scope;
      const resultsChanged = scope && prior?.results && scope.results !== prior.results;
      const superseded = prior && scope && (prior.rewind !== scope.rewind || prior.rewound !== scope.rewound)
        ? new Set(previous.superseded) : null;
      const viewChanged = scope && prior?.stubChars != null && (scope.stubChars !== prior.stubChars || scope.foldImages !== prior.foldImages);
      /** How the chat shows a tool result or a fold. `result`: the stamp of the draft's tool result the changed part carries; `source`: its draft message. */
      const presentation = (a, j, result, source) => {
        if (result) {
          if (resultsChanged || results?.has(result)) return "results";
          if (superseded?.has(a[j])) return "rewind";
        }
        if (viewChanged && j > 0 && folded?.(source)) return "view";
        return undefined;
      };
      // Anthropic's own blocks say which part is a tool result.
      const shownBlocks = (i, a, b, j, source = draftIndex(i)) =>
        presentation(a, j, kindOf(a[j]) === "tool_result" && kindOf(b[j]) === "tool_result" ? b[j] : undefined, source);
      let prepareMs = 0;
      /** @type {(() => void) | undefined} */
      let commit;
      /** @type {{ json: string, value: ReturnType<typeof prompt> } | null} */
      let checked = null;
      /** @type {Change | undefined} */
      let insertion;
      /** Messages that went out with what the loop could not keep on them. @type {number[]} */
      const unkept = [];
      /** @type {InspectPrompt} */
      const inspect = (rec, body, wire, json, translated) => {
        // Past the translation's last entry no draft message is sent: the binary search needs every index in order.
        const sentIndex = translated ? i => translated[expanded(i)] ?? Infinity : anthropicIndex;
        const original = translated ? i => originalIndex(i, sentIndex) : draftIndex;
        // Another format sends each of a draft message's tool results as a message of its own, ahead of the rest
        // (translate.js): OpenAI's tool message, its words a part after the frame; Responses' function_call_output, one part.
        const resultAt = i => {
          const source = original(i);
          const block = draft.messages[source]?.content?.filter?.(b => b?.type === "tool_result")[i - sentIndex(source)];
          return block && stamp("tool_result", JSON.stringify(unmarked(block)));
        };
        const presented = translated
          ? (i, a, b, j) => presentation(a, j, j > 0 || kindOf(a[0]) === "function_call_output" ? resultAt(i) : undefined, original(i))
          : shownBlocks;
        if (mine !== generation) return;
        const start = performance.now();
        pending = null;
        try {
          const head = thread ? (previous?.head ?? 0) + Number(rewrites.has("compaction")) : scope?.head ?? (stored ? archive.newestCompactionId(chain, window) : 0);
          const fingerprints = wire === "anthropic" && checked?.json === json ? checked.value : prompt(body, json, wire);
          const now = { id: rec.id, provider: rec.upstream, model: rec.upstreamModel, wire, head, ...(scope && { scope: { ...scope, turnUser, sentUser: sentIndex(turnUser) } }), ...(effortAfter && { effortAfter }), ...(rules && { rules }), ...(withoutThinking && { roomless: true }), ...fingerprints };
          if (scope?.turn && turnUser >= 0) {
            const start = scope.joined ? turnUser + 1 : turnUser;
            const starts = positions.filter(([, at]) => at < start);
            if (starts.at(-1)?.[0] !== scope.turn) starts.push([scope.turn, start, 0, Number(!!scope.joined)]);
            now.cuts = starts.map(([turn, at, , joined]) => [turn, at, sentIndex(at), Number(!!joined)]);
          }
          // Rewinding the newest copy of a repeated call restores its earlier full result: kept as the parts sent.
          if (scope?.results === "dedupe-to-tail" && results?.size)
            now.superseded = translated ? now.messages.flatMap((m, i) => results.has(resultAt(i)) ? [m.at(-1)] : []) : [...results];
          if (parent.historyGaps?.length) now.gaps = parent.historyGaps.slice();
          if (media.size) now.media = [...media];
          const split = splitAnswer(previous, now);
          const changes = compare(previous, now, sentIndex(foldedFrom), prefixEvent || (continued ? "worker" : ""), sentIndex(turnUser), changed, dropped, original, presented, split);
          if (insertion) changes.push(insertion);
          // A decline after a successful tool round replaces that turn's work with a notice on the next send.
          if (prior?.turn && prior.turn !== scope?.turn && changes.some(c => !c.event) &&
              refusedOn(archive.turnMeta?.(prior.turn))) {
            for (const change of changes) {
              const m = /^(?:messages|input)\.(\d+)/.exec(change.at);
              if (m && Number(m[1]) >= (prior.sentUser ?? prior.turnUser)) change.event ||= "declined";
            }
          }
          for (const i of unkept) changes.push({ at: messageField(wire) + "." + sentIndex(i) });
          const check = {
            previous: previous?.id || null, provider: now.provider, model: now.model, wire,
            messages: now.messages.length, systemChars: now.system.chars, toolsChars: now.tools.chars,
            changes: changes.slice(0, 8), changed: changes.length, unexplained: changes.filter(c => !c.event).length,
          };
          if (wire === "anthropic") {
            const wanted = section(asBlocks(stripSystem ? undefined : draft.system), "system", true);
            const i = first(wanted.blocks, now.system.blocks);
            if (i !== -1) {
              check.draftMismatch = { at: "system." + i, chars: wanted.chars };
              check.unexplained++;
            }
          }
          const carried = translatedOmissions(previous, now, draft.messages, restoredAt, sentIndex);
          check.ms = Math.round((performance.now() - start + prepareMs) * 1000) / 1000;
          (rec.promptChecks ||= []).push(check);
          pending = { now, check, commit, changes, split, original, sentIndex, expanded, carried };
        } catch {
          rec.promptCheckFailed = true;
          missed();
        }
      };
      inspect.protect = (body, json, after, canReplan = false) => {
        insertion = undefined;
        effortAfter = after;
        checked = null;
        if (mine !== generation || !previous || !Array.isArray(body.messages)) return body;
        const start = performance.now();
        const value = prompt(body, json, "anthropic");
        /** @type {number[]} */
        const restored = [];
        const prefix = first(previous.tools.blocks, value.tools.blocks) !== -1 || first(previous.system.blocks, value.system.blocks) !== -1;
        const edge = previous.wire !== "anthropic" ? 0 : firstMessageChange(previous, value, restored, prefix);
        const from = prefix ? 0 : edge;
        prepareMs += performance.now() - start;
        if (from < Infinity || restored.length) {
          // A new edge on the wire must go back before the effort entries for applyCache.
          if (edge > 0 && edge < Infinity) {
            const at = originalIndex(edge - 1, i => pastEffort(i, after)) + 1;
            if (at !== inspect.cacheBefore) {
              inspect.cacheBefore = at;
              if (canReplan) return null;
            }
          }
          const messages = body.messages.slice();
          for (const i of restored) unbindAt(messages, i);
          const a = previous.messages[from], b = value.messages[from];
          const j = a && b && first(a, b);
          const cause = prefix && continued ? "worker" : prefix && rulesChanged(previous, { rules }) ? "rules" :
            (a && b && shownBlocks(from, a, b, j)) || ruleEntries(previous, { rules, effortAfter })?.(from, a, b, j);
          if (cause) dropped = new Map(dropped);
          const left = unbindThinking(messages, from, cause ? i => dropped.set(draftIndex(i), cause) : undefined);
          if (left && from >= previous.messages.length)
            insertion = { at: "messages." + from, after: kindOf(b[0]), event: cause };
          if (left || restored.length) {
            const priorCommit = commit;
            commit = () => {
              priorCommit?.();
              for (const i of restored) unbindAt(draft.messages, draftIndex(i), (_, keys) => {
                removed.set(draftIndex(i), { keys });
              });
              if (left) {
                const at = from ? draftIndex(from - 1) + 1 : 0;
                const event = prefixEvent || edits.get(at) || cause || "unexplained";
                omit(draft.messages, at, event);
                const row = rewrites.get(event);
                if (row && event === "rules" && !prefix) row.changed ??= "messages." + from + (j > 0 ? ".content." + (j - 1) : "");
              }
            };
            return { ...body, messages };
          }
        }
        checked = { json, value };
        return body;
      };
      inspect.unkept = at => void (unkept.includes(at) || unkept.push(at));
      let before = Infinity;
      const markers = (indexOf, messages) => {
        expanded = indexOf;
        before = indexOf(Math.min(rewriteFrom, foldedFrom));
        if (checkThinking) {
          const end = indexOf(turnUser);
          const priorIndex = i => pastEffort(i, previous.effortAfter);
          const at = previous.messages.findIndex((blocks, i) => i < priorIndex(end) && blocks.some(reasoning) &&
            !messages[originalIndex(i, priorIndex)]?.content?.some?.(boundThought));
          if (at >= 0) before = Math.min(before, originalIndex(at, priorIndex));
        }
        inspect.cacheBefore = before;
        inspect.previousTurn = indexOf(previous?.scope?.turnUser ?? -1);
      };
      markers(i => i, draft.messages);
      inspect.expanded = markers;
      // A fallback may take a different route. Its edits belong to the loop only if this attempt succeeds.
      inspect.prepare = (sent, provider, model, converted, effective) => {
        if (mine !== generation) return sent;
        const start = performance.now();
        commit = undefined;
        insertion = undefined;
        effortAfter = undefined;
        rules = effective && rulePrint(effective, model);
        stripSystem = !!effective && strippedFields(effective.rules, bareModel(model)).has("system");
        changed = edits;
        dropped = retired;
        const moved = previous && (previous.provider !== provider || previous.model !== model);
        let from = moved ? 0 : Infinity;
        let event = moved ? "destination" : "media";
        media = converted || inspect.trimmed ? substitutions(draft, sent, expanded) : new Map();
        if (previous && (media.size || previous.media)) {
          const old = new Map(previous.media);
          changed = new Map(edits);
          for (const at of new Set([...old.keys(), ...media.keys()])) {
            if (old.get(at) === media.get(at) || pastEffort(expanded(at), previous.effortAfter) >= previous.messages.length) continue;
            changed.set(at, "media");
            from = Math.min(from, at);
          }
        }
        // The answer starts at the accepted request's length. Only later messages lack a verified request.
        if (!firstAccepted && previous?.wire === "anthropic" && scope && Number.isFinite(turnUser) && from > 0) {
          const through = coveredThrough(previous);
          for (let i = 0; i < Math.min(turnUser, from); i++) {
            if ((draft.messages[i]?.content?.some?.(boundThought) || (previous.inherited && hiddenThinking?.has(i))) && pastEffort(expanded(i), previous.effortAfter) > through) {
              from = i;
              event = previous.inherited ? "fork" : "history missing";
              break;
            }
          }
        }
        if (from < Infinity && Array.isArray(sent.messages)) {
          const messages = sent.messages.slice();
          dropped = new Map(retired);
          if (unbindThinking(messages, expanded(from), i => dropped.set(originalIndex(i, expanded), event))) {
            commit = () => omit(draft.messages, from, event);
            sent = { ...sent, messages };
          }
        }
        inspect.cacheBefore = Math.min(before, expanded(from));
        prepareMs = performance.now() - start;
        return sent;
      };
      return inspect;
    },
    /** Advance on a complete reply or a provider stream that began before Stop. */
    accepted(id) {
      if (!pending || pending.now.id !== id) {
        if (thread) {
          previous = null;
          thread.keep(null);
        }
        missed();
        return [];
      }
      generation++;
      firstAccepted = true;
      restoredAt = undefined;
      pending.commit?.();
      // A reopened line can extend past its inherited request with reasoning already removed by composition.
      if (previous?.inherited && hiddenThinking && pending.now.scope && pending.now.wire === "anthropic") {
        for (const [from, { count }] of hiddenThinking) {
          const at = pending.sentIndex(from);
          if (pastEffort(pending.expanded(from), previous.effortAfter) <= coveredThrough(previous) || !pending.now.messages[at] || at >= pending.now.scope.sentUser) continue;
          const row = rewrites.get("fork") || { event: "fork", from, removed: 0 };
          row.from = Math.min(row.from, from);
          row.removed += count;
          rewrites.set("fork", row);
        }
      }
      const field = messageField(pending.now.wire) + ".";
      const split = pending.split;
      if (split) {
        const at = field + split.at;
        const first = pending.changes.find(c => c.event === split.event && (c.at === at || c.at.startsWith(at + ".")));
        if (first) rewrites.set(split.event, { event: split.event, removed: previous.messages[split.at].filter(reasoning).length,
          changed: first.at, from: pending.original(split.at) });
      }
      const off = omissions(previous, pending.now, removed, pending, hiddenThinking);
      if (off) rewrites.set(off.event, off);
      removed.clear();
      previous = pending.now;
      retired.clear();
      edits.clear();
      for (const { event, at } of pending.changes) {
        if ((event === "results" || event === "view" || event === "rules" || event === "worker") && !rewrites.has(event)) rewrites.set(event, { event, removed: 0, changed: at });
      }
      // The first unknown change can be beyond the eight addresses kept on the request record.
      const unknown = pending.changes.find(c => !c.event)?.at ?? pending.check.draftMismatch?.at;
      if (unknown && !rewrites.has("unexplained")) rewrites.set("unexplained", { event: "unexplained", removed: 0 });
      const rows = [...rewrites.values()];
      rewrites.clear();
      for (const row of rows) {
        // Translation drops these blocks even on unchanged requests. Keep the omission for a later switch back.
        if (previous.wire !== "anthropic") row.removed = 0;
        if (row.event === "unexplained") row.changed = unknown ?? field + pending.sentIndex(row.from);
        row.changed ??= ["archive gap", "archive restored", "media", "cleared", "rounds"].includes(row.event)
          ? field + pending.sentIndex(row.from) : pending.changes.find(c => c.event === row.event)?.at;
        // A simultaneous model switch owns the wire comparison, even when a prefix change retired the reasoning.
        if (row.event === prefixEvent) row.changed ??= pending.changes.find(c => c.event === "destination" && /^(tools|system|messages|input)\./.test(c.at))?.at;
        if (row.event === "fork" || (row.event === "history missing" && row.removed)) row.changed ??= field + pending.sentIndex(row.from);
      }
      foldedFrom = Infinity;
      rewriteFrom = Infinity;
      prefixEvent = "";
      parent.lastPrompt = { id, ...pending.check };
      pending = null;
      // A side request can use the window's history, but only its owner advances it.
      thread?.keep(previous);
      if (stored && !alongside) {
        try {
          archive.keepPrompt(chain, window, previous);
        } catch {
          missed();
        }
      }
      return rows;
    },
  };
}
