// @ts-check
// The recall tool's answers (HarnessV2 §6.4): `filament_recall({ turn: n })` brings an archived turn back as text,
// `filament_recall({ result: "r:<hash8>" })` one archived tool result. Every turn a fold or a stub line stands for,
// and every pointer the shapes leave in the window — `r:<hash8>` in pointer and dedupe marks, in stub lines and on
// capped results — resolves here, so nothing removed from the window is lost to the model (§0.8). A result Filament
// kept whole where its reader took a head of it (app/result-store.js, s6 g-results) resolves here too, by the
// conversation's key. A long result comes back a part at a time from where its reader asks (`from`), each part within
// the reader's budget and ending with the call that reads the next, so the parts join to the whole. Pure over the
// archive and the store: reads only.
import { textOfMessage, withoutAskLine } from "../../core/messages.js";
import { partOf } from "../../core/result-fit.js";
import { refusedLine, refusedTurn, resultRef, resultText, toolCalls } from "./shapes.js";
import { summaryWordsOf } from "../../services/memory/brain.js";
import { fitWhole, headChars } from "../../core/text.js";

export const RECALL_TOOL = "filament_recall";
/** How much of a recalled turn goes back to the model. */
export const RECALL_TURN_CHARS = 24000;
/** The bytes of a recalled result's part, its header and its line among them, where the reader has no budget of its own. */
export const RECALL_RESULT_CHARS = 30000;
/** How much of the chat the turn list reads, newest first. */
export const RECALL_LIST_TOKENS = 6000;

/** The most a recalled turn's last line takes to name the results it left out, by their pointers. */
const LEFT_REFS_CHARS = 2000;
/** The least room worth a head of the first part that does not fit whole. */
const HEAD_LEAST = 200;

/**
 * A recalled turn's parts within `cap` characters (the lead's cut-fields rule): whole, in order, while they fit; of the
 * first that does not, its head where room is left, its header and pointer whole; the rest left out, its results named
 * by their pointers, each whole, for filament_recall to bring back.
 * @param {{ text: string, ref?: string }[]} parts @param {number} cap
 */
function turnWithin(parts, cap) {
  const whole = parts.map((p) => p.text).join("\n");
  if (whole.length <= cap) return whole;
  const refs = parts.filter((p) => p.ref).length;
  const room = cap - Math.min(LEFT_REFS_CHARS, 300 + 12 * refs);
  /** @type {string[]} */
  const out = [];
  let used = 0;
  let i = 0;
  for (; i < parts.length && used + parts[i].text.length + 1 <= room; i++) {
    out.push(parts[i].text);
    used += parts[i].text.length + 1;
  }
  const free = room - used - 160;
  if (i < parts.length && free >= HEAD_LEAST) {
    const p = parts[i];
    const h = headChars(p.text, free);
    out.push(`${h}\n…[Filament: ${(p.text.length - h.length).toLocaleString("en-US")} more characters of it not shown${p.ref ? `; filament_recall({ result: "${p.ref}" }) brings it whole` : ""}]`);
    i++;
  }
  const rest = parts.slice(i);
  if (!rest.length) return out.join("\n");
  const left = rest.flatMap((p) => (p.ref ? [p.ref] : []));
  const named = fitWhole(left, LEFT_REFS_CHARS - 300, (r) => r.length + 2);
  const results = left.length
    ? `; filament_recall({ result }) brings each of its results back whole: ${named.kept.join(", ")}${named.left ? `, and ${named.left} more` : ""}`
    : "";
  out.push(`…[Filament: ${rest.length} more part${rest.length === 1 ? "" : "s"} of this turn not shown${results}]`);
  return out.join("\n");
}

/**
 * A turn's pointer, as the shapes write it. @param {string} s
 * @returns {{ turn: number } | { result: string } | null}
 */
export function parsePointer(s) {
  const m = String(s || "").trim().match(/^(?:(t):\s*(\d+)|(r):\s*([0-9a-f]{8}))$/i);
  if (!m) return null;
  return m[1] ? { turn: Number(m[2]) } : { result: m[4].toLowerCase() };
}

/**
 * One archived turn as text the model can read: the user's words, every tool call with its full result, the reply.
 * @param {any} archive @param {string} chainId @param {number} n @param {{ capChars?: number }} [o]
 * @returns {{ text: string, turn: number, chars: number, calls: number } | null}
 */
export function recallTurn(archive, chainId, n, { capChars = RECALL_TURN_CHARS } = {}) {
  const turn = Number(n);
  if (!Number.isInteger(turn) || turn < 1) return null;
  const t = archive.turnBodies(String(chainId), { from: turn, to: turn })[0];
  if (!t) return null;
  // A turn the model's provider refused comes back as the history has it: Filament's line on what it wrote, never its
  // words, which sent again are refused again — and a tool result rides every later request (the hunt of 11-08).
  if (refusedTurn(t)) {
    const text = `## Turn ${t.n}\n${refusedLine(t.work || [])}`;
    return { text, turn: t.n, chars: text.length, calls: 0 };
  }
  /** @type {{ text: string, ref?: string }[]} */
  const parts = [{ text: `## Turn ${t.n}${t.endedAt ? "" : " (still open)"}` }, { text: `User: ${textOfMessage(withoutAskLine(t.user))}` }];
  const calls = toolCalls(t.work || []);
  let count = 0;
  for (const m of t.work || []) {
    if (m?.role === "assistant" && Array.isArray(m.content))
      for (const b of m.content) {
        if (b?.type === "text" && String(b.text).trim()) parts.push({ text: `Assistant: ${String(b.text)}` });
        if (b?.type === "tool_use") {
          count++;
          parts.push({ text: `Tool call ${b.name} ${JSON.stringify(b.input ?? {})}` });
        }
      }
    if (m?.role === "user" && Array.isArray(m.content))
      for (const b of m.content) {
        if (b?.type !== "tool_result") continue;
        const text = resultText(b);
        const c = calls.get(String(b.tool_use_id));
        const ref = `r:${resultRef(text)}`;
        parts.push({ text: `Result of ${c?.name || "tool"} (${ref}${b.is_error ? ", error" : ""}):\n${text}`, ref });
      }
  }
  if (t.final) parts.push({ text: `Assistant: ${textOfMessage(t.final)}` });
  if (t.summary) parts.push({ text: `Summary: ${String(t.summary)}` });
  const text = turnWithin(parts, capChars);
  return { text, turn: t.n, chars: text.length, calls: count };
}

/**
 * The result pointers each archived message holds, by the message's hash, for each archive: an archive keeps a message
 * under the hash of its bytes (`putMessage`), so what a hash holds there never changes — though another archive may
 * hold the same message cut short under its own cap. A message's results are opened and hashed once; a later recall
 * looks them up instead of opening and hashing every result of the session again. The most recently used stay, and an
 * archive's go with it (memory opens a new one each time it opens its folder).
 * @type {WeakMap<object, Map<string, string[]>>}
 */
const refsByArchive = new WeakMap();
/** How many messages' pointers each archive's map keeps. */
const REFS_KEPT = 20_000;

/** The pointers of a work message's tool results, in their order. @param {any} archive @param {string} hash */
function resultRefsOf(archive, hash) {
  let kept = refsByArchive.get(archive);
  if (!kept) refsByArchive.set(archive, (kept = new Map()));
  const had = kept.get(hash);
  if (had) {
    kept.delete(hash);
    kept.set(hash, had);
    return had;
  }
  const m = archive.getMessage(hash)?.message;
  const refs = m?.role === "user" && Array.isArray(m.content) ? m.content.filter((/** @type {any} */ b) => b?.type === "tool_result").map((/** @type {any} */ b) => resultRef(resultText(b))) : [];
  kept.set(hash, refs);
  if (kept.size > REFS_KEPT) kept.delete(/** @type {string} */ (kept.keys().next().value));
  return refs;
}

/**
 * One archived tool result by its pointer, whole: a result capped in the window (`meta.capped` on its turn) is stored
 * whole as its own message; any other is found among the chain's archived results by the hash of its text, newest turn
 * first — the turns read as rows, each work message's pointers by its hash (`resultRefsOf`), and only the turn that
 * holds the result opened.
 * @param {any} archive @param {string} chainId @param {string} ref eight hex digits, with or without `r:`
 * @returns {{ text: string, turn: number, tool: string, chars: number, error: boolean } | null}
 */
export function recallResult(archive, chainId, ref) {
  const want = String(ref || "").trim().replace(/^r:/i, "").toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(want)) return null;
  const turns = archive.getTurns(String(chainId));
  for (const t of [...turns].reverse()) {
    for (const c of Array.isArray(t.meta?.capped) ? t.meta.capped : [])
      if (c?.ref === want && c.hash) {
        const m = archive.getMessage(String(c.hash));
        const block = Array.isArray(m?.message?.content) ? m.message.content.find((b) => b?.type === "tool_result") : null;
        if (block) {
          const text = resultText(block);
          return { text, turn: t.n, tool: String(c.tool || ""), chars: text.length, error: !!block.is_error };
        }
      }
  }
  for (const row of [...turns].reverse()) {
    if (!(row.work || []).some((/** @type {string} */ h) => resultRefsOf(archive, String(h)).includes(want))) continue;
    const t = archive.turnBodies(String(chainId), { ns: [row.n] })[0];
    if (!t) continue;
    const calls = toolCalls(t.work || []);
    for (const m of t.work || []) {
      if (m?.role !== "user" || !Array.isArray(m.content)) continue;
      for (const b of m.content) {
        if (b?.type !== "tool_result") continue;
        const text = resultText(b);
        if (resultRef(text) !== want) continue;
        return { text, turn: t.n, tool: calls.get(String(b.tool_use_id))?.name || "", chars: text.length, error: !!b.is_error };
      }
    }
  }
  return null;
}

/**
 * The tool's answer as text: a turn, a result, with neither the chat's turns as a list (`recallList`), or why not. A
 * result is looked for among what Filament kept whole for the conversation (`results`, under `key`), then in the
 * chat's record; one longer than `partBytes` (the reader's budget) comes a part at a time from `from`.
 * @param {any} archive @param {string | null} chainId @param {{ turn?: any, result?: any, pointer?: any, before?: any, from?: any }} input
 * @param {{ results?: { get: (key: string, ref: string) => string | null } | null, key?: string | null, partBytes?: number | null }} [o]
 */
export function recall(archive, chainId, input = {}, { results = null, key = null, partBytes = null } = {}) {
  const p = input?.pointer != null ? parsePointer(String(input.pointer)) : null;
  const turn = input?.turn ?? (p && "turn" in p ? p.turn : undefined);
  const result = input?.result ?? (p && "result" in p ? p.result : undefined);
  const kept = results && key ? results : null;
  if (!kept && (!archive || !chainId)) return JSON.stringify({ error: "recall works inside a session; this request has none" });
  if (result != null && result !== "" && (turn == null || turn === "")) return recallPart(archive, chainId, String(result), input?.from, { results: kept, key, partBytes });
  if (!archive || !chainId) return JSON.stringify({ error: "recall reads this chat's own record, and this session stands in no chat: only a result's pointer reads back here" });
  if (turn != null && turn !== "") {
    const r = recallTurn(archive, chainId, Number(turn));
    return r ? r.text : JSON.stringify({ error: `no turn ${turn} in this session` });
  }
  if (p == null && input?.pointer != null) return JSON.stringify({ error: "give { turn: <n> } or { result: \"r:<hash8>\" }" });
  const before = input?.before != null && input.before !== "" ? Number(input.before) : null;
  if (before != null && !(Number.isInteger(before) && before >= 2)) return JSON.stringify({ error: "before is a turn number of 2 or more" });
  return recallList(archive, chainId, { before }) ?? JSON.stringify({ error: before != null ? `no turn before ${before} in this session` : "no turns in this session yet" });
}

/**
 * Async variant of `recall()` for async tool handlers: reads kept results via `results.getAsync` so large stored
 * answers never block the event loop. Falls back to `recall()` for turns, lists, or sync stores.
 * @param {any} archive @param {string | null} chainId @param {{ turn?: any, result?: any, pointer?: any, before?: any, from?: any }} input
 * @param {{ results?: { get: (key: string, ref: string) => string | null, getAsync?: (key: string, ref: string) => Promise<string | null> } | null, key?: string | null, partBytes?: number | null }} [o]
 */
export async function recallAsync(archive, chainId, input = {}, { results = null, key = null, partBytes = null } = {}) {
  const p = input?.pointer != null ? parsePointer(String(input.pointer)) : null;
  const turn = input?.turn ?? (p && "turn" in p ? p.turn : undefined);
  const result = input?.result ?? (p && "result" in p ? p.result : undefined);
  const kept = results && key ? results : null;
  if (kept && result != null && result !== "" && (turn == null || turn === "")) {
    return recallPartAsync(archive, chainId, String(result), input?.from, { results: kept, key, partBytes });
  }
  return recall(archive, chainId, input, { results, key, partBytes });
}

/** The most chats a fork's lineage is read back through. */
const MOST_FORKS = 32;

/**
 * The keys a conversation's kept answers stand under: its own, then — for a chat's (`chain:<id>`) — those of each chat
 * it was forked from, nearest first, whose history it carries with their pointers (archive.js forkChain, `meta.fork`).
 * @param {any} archive @param {string} key @returns {string[]}
 */
function keptUnder(archive, key) {
  const keys = [key];
  let id = key.startsWith("chain:") ? key.slice(6) : null;
  while (id && keys.length <= MOST_FORKS && typeof archive?.metaOf === "function") {
    const from = archive.metaOf(id, ["fork"])?.fork?.from;
    id = typeof from === "string" && from && !keys.includes(`chain:${from}`) ? from : null;
    if (id) keys.push(`chain:${id}`);
  }
  return keys;
}

/**
 * Format a recalled result part from either the result store (`kept`) or archive (`r`).
 * @param {string} result @param {string} ref @param {any} from @param {string | null} kept
 * @param {{ text: string, turn: number, tool: string, chars: number, error: boolean } | null} r
 * @param {number | null} partBytes
 */
function formatRecalledPart(result, ref, from, kept, r, partBytes) {
  const text = kept ?? r?.text;
  if (text == null) return JSON.stringify({ error: `no archived result ${result.replace(/^r:/i, "r:")} in this session (pointers are r: plus eight hex digits, as written in the history)` });
  const head = r ? `Result of ${r.tool || "tool"} in turn ${r.turn}${r.error ? " (error)" : ""}:\n` : `Result r:${ref}:\n`;
  const budget = partBytes ?? RECALL_RESULT_CHARS;
  const at = from == null || from === "" ? 0 : Number(from);
  if (at === 0 && Buffer.byteLength(head) + Buffer.byteLength(text) <= budget) return `${head}${text}`;
  return `${head}${partOf(text, at, budget - Buffer.byteLength(head), ref).text}`;
}

/**
 * A result by its pointer, whole where it fits `partBytes` (RECALL_RESULT_CHARS where the reader has none), else the
 * part from `from`: Filament's whole copy for the conversation (or a chat it was forked from) first, then the chat's
 * record. Its header names it,
 * and the turn it came in where the record holds it.
 * @param {any} archive @param {string | null} chainId @param {string} result @param {any} from
 * @param {{ results: { get: (key: string, ref: string) => string | null } | null, key: string | null, partBytes: number | null }} o
 */
function recallPart(archive, chainId, result, from, { results, key, partBytes }) {
  const ref = result.trim().replace(/^r:/i, "").toLowerCase();
  if (from != null && from !== "" && !(Number.isInteger(Number(from)) && Number(from) >= 0)) return JSON.stringify({ error: "from is the character of the result to read on from: 0 or more" });
  /** @type {string | null} */
  let kept = null;
  if (results && key && /^[0-9a-f]{8}$/.test(ref)) for (const k of keptUnder(archive, key)) if ((kept = results.get(k, ref)) != null) break;
  const r = kept == null && archive && chainId ? recallResult(archive, chainId, ref) : null;
  return formatRecalledPart(result, ref, from, kept, r, partBytes);
}

/**
 * Async variant of `recallPart` using `results.getAsync` when available.
 * @param {any} archive @param {string | null} chainId @param {string} result @param {any} from
 * @param {{ results: { get: (key: string, ref: string) => string | null, getAsync?: (key: string, ref: string) => Promise<string | null> } | null, key: string | null, partBytes: number | null }} o
 */
async function recallPartAsync(archive, chainId, result, from, { results, key, partBytes }) {
  const ref = result.trim().replace(/^r:/i, "").toLowerCase();
  if (from != null && from !== "" && !(Number.isInteger(Number(from)) && Number(from) >= 0)) return JSON.stringify({ error: "from is the character of the result to read on from: 0 or more" });
  /** @type {string | null} */
  let kept = null;
  if (results && key && /^[0-9a-f]{8}$/.test(ref)) {
    for (const k of keptUnder(archive, key)) {
      kept = typeof results.getAsync === "function" ? await results.getAsync(k, ref) : results.get(k, ref);
      if (kept != null) break;
    }
  }
  const r = kept == null && archive && chainId ? recallResult(archive, chainId, ref) : null;
  return formatRecalledPart(result, ref, from, kept, r, partBytes);
}

/**
 * This chat's turns as a list (the owner's of 11-08): each one's number and time, what opened it, and its answer's head
 * and end, newest first — the older a turn, the less it bears on where the session stands, and the budget leaves the
 * oldest out — from memory's summary view of the chat's own record, which the chat keeps with memory on or off. An agent past
 * a compaction finds there the turn that said what was left, and brings it back whole by its number; `before` lists
 * the turns ahead of one. Null where the range holds no turn.
 * @param {any} archive @param {string} chainId @param {{ before?: number | null, budgetTokens?: number }} [o]
 * @returns {string | null}
 */
export function recallList(archive, chainId, { before = null, budgetTokens = RECALL_LIST_TOKENS } = {}) {
  // A turn the model's provider refused stands as Filament's line on what it wrote, as in the history (`recallTurn`).
  /** @param {any} t */
  const standIn = (t) => (refusedTurn(t) ? refusedLine(t.work.map((/** @type {string} */ h) => archive.getMessage(h)?.message).filter(Boolean)) : null);
  const r = archive.render(String(chainId), { view: "summary", budgetTokens, toTurn: before != null ? before - 1 : null, words: summaryWordsOf, newestFirst: true, standIn });
  if (!r?.turns) return null;
  const more = r.dropped ? ` The turns before ${r.from}: filament_recall({ before: ${r.from} }).` : "";
  return `## This chat's turns ${r.to} back to ${r.from}, newest first: what opened each, and its answer's head and end. filament_recall({ turn: n }) brings one back whole.${more}

${r.text}`;
}
