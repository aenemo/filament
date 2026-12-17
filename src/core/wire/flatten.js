// @ts-check
// Either wire format read as plain turns, [{ role: "system" | "user" | "assistant", text }]: what an agent is told,
// what the memory brain reads, what the token estimate counts. Tool calls and results become bracketed summaries —
// cut to a line's worth, or whole where a harness chat's fresh agent session is seeded (`whole`, HarnessV4_Tasks A7):
// a turn the composition sends whole reaches the agent whole. Another model's reasoning is never replayed.
import { carriesReturned } from "./responses.js";
import { isEffortMark } from "../effort-marks.js";
import { sharedCut, sharedSpan } from "../relay-words.js";

/** A message's content as text: a call's input cut at 800 characters and a result at 4,000, unless `whole`. */
const render = (content, whole) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content
    .map((b) => {
      if (typeof b === "string") return b;
      if (!b || typeof b !== "object") return "";
      if (b.type === "text") return b.text || "";
      if (b.type === "thinking" || b.type === "redacted_thinking" || b.type === "reasoning") return ""; // never replay another model's reasoning
      if (b.type === "tool_use") {
        const input = b.input ? JSON.stringify(b.input) : "";
        return `[called tool ${b.name}${input ? " with " + (whole ? input : input.slice(0, 800)) : ""}]`;
      }
      if (b.type === "tool_result") {
        const t = render(b.content, whole);
        return `[tool result${b.is_error ? " (error)" : ""}: ${whole ? t : `${t.slice(0, 4000)}${t.length > 4000 ? "…" : ""}`}]`;
      }
      if (b.type === "image" || b.type === "image_url") return "[image]";
      if (b.type === "document") return `[file: ${b.title || b.source?.media_type || "document"}]`;
      if (b.type === "file") return `[file: ${b.file?.filename || "attachment"}]`;
      return b.text || "";
    })
    .filter(Boolean)
    .join("\n");
};
const cutTextOf = (content) => render(content, false);
export const textOf = cutTextOf;
/** The same text with nothing cut: every call's whole input and every result's whole text. */
export const wholeTextOf = (content) => render(content, true);

// Clients such as Claude Code inject <system-reminder> blocks into user messages (skill lists, dates,
// hook output, memory recall). They are addressed to the client's own model, not to another agent, and they hide
// the user's real text (a typed `/sessions` arrives after four reminder blocks). Strip them; count what was removed.
const REMINDER_RE = /<system-reminder>[\s\S]*?<\/system-reminder>\s*/gi;
export function stripReminders(text) {
  let n = 0;
  const out = String(text || "")
    .replace(REMINDER_RE, () => {
      n++;
      return "";
    })
    .trim();
  return { text: out, removed: n };
}

/**
 * An Anthropic user message's content that only answers tool calls: tool results, and none of the person's words beside
 * them (a reminder a client adds is none of theirs, nor a mark of where the level changed, core/effort-marks.js).
 * @param {unknown} content
 */
export const answersCallsOnly = (content) =>
  Array.isArray(content) &&
  content.some((b) => b?.type === "tool_result") &&
  content.every((b) => b?.type === "tool_result" || isEffortMark(b) || (b?.type === "text" && !stripReminders(b.text).text) || (typeof b === "string" && !stripReminders(b).text));

// Only the session can mark a message. The mark survives object spreads but never crosses a JSON wire.
export const AUTHORS = Symbol("authors");

/**
 * A text block's words as every reader but the agent's session they were said to reads them (relay-words.js `Said`,
 * the composer's mark: sessions/compose.js): its words between those said to that session alone, "" where nothing is
 * left. A history's text for such a reader — a fresh session's seed, the turns another catches up on — reads them in
 * the block's place (`shared`); the block's own words stay, which the session that heard them counts its turns by.
 */
export const SHARED = Symbol("shared");

/** A text block marked with the words every other reader reads of it (`SHARED`). @param {any} b @param {import("../relay-words.js").Span[] | undefined} alone */
export const withShared = (b, alone) => ({ ...b, [SHARED]: sharedCut(String(b.text ?? ""), alone).text });

/**
 * A text block with its words through `f`, the words every other reader reads of it too (`SHARED`): the same block where
 * neither changes. @param {any} b @param {(text: string) => string} f
 */
export function throughWords(b, f) {
  const text = f(b.text);
  const shared = typeof b[SHARED] === "string" ? f(b[SHARED]) : b[SHARED];
  return text === b.text && shared === b[SHARED] ? b : { ...b, text, ...(typeof shared === "string" ? { [SHARED]: shared } : {}) };
}

/** @typedef {{ start: number, end: number, skip?: number, direct?: number }} PersonBlocks  the person's range, with any relay prefix skipped after the direct blocks */
/**
 * The author comes from the session, never from what a message says. Filament's words said to the agent's session
 * alone (`alone`, by block) are no part of either: an author's words are what other readers are told it said.
 * @param {any} content @param {boolean} own @param {PersonBlocks | Set<number> | null} [parts]
 * @param {Map<number, import("../relay-words.js").AuthorSpan[]>} [spans]
 * @param {Map<number, import("../relay-words.js").Span[]>} [alone]
 */
export function authoredParts(content, own, parts = null, spans, alone) {
  if (!own && !parts) return undefined;
  const blocks = Array.isArray(content) ? content : [content];
  const filament = [];
  const person = [];
  for (const [i, b] of blocks.entries()) {
    const theirs = parts instanceof Set ? !parts.has(i) : parts && i >= parts.start && i < parts.end;
    const mixed = spans?.get(i);
    const cut = alone?.get(i) ? sharedCut(String(b.text ?? ""), alone.get(i)) : null;
    if (mixed?.length && b.type === "text") {
      const words = [];
      for (const span of mixed) {
        const left = cut ? sharedSpan(span, cut.kept) : span;
        if (left) (span.by === "person" ? words : filament).push((cut ? cut.text : b.text).slice(left.start, left.end));
      }
      if (words.length) person.push(words.join("\n\n"));
    } else if (!theirs) filament.push(stripReminders(cut ? cut.text : textOf([b])).text);
    else if (!(parts instanceof Set) && parts?.skip && i >= parts.start + (parts.direct || 0) && b.type === "text") person.push(b.text.slice(parts.skip));
    else person.push(b);
  }
  return { filament: filament.filter(Boolean), person: stripReminders(wholeTextOf(person)).text };
}

/** Whether a flattened message is a turn of the person's: a user message, not one that only answers tool calls. */
export const isUserTurn = (/** @type {{ role: string, toolResults?: boolean }} */ m) => m.role === "user" && !m.toolResults;

// Normalize either wire format into [{role:'system'|'user'|'assistant', text}]; a user message that only answers tool
// calls is marked `toolResults` (no turn of the person's: `isUserTurn`), as is what a Responses client's tools returned
// beside their outputs (`carriesReturned`). `whole`: every call with its whole input, every result whole — where an
// answer made only of calls is otherwise named by its tools alone. `shared`: a user message's text as every reader but
// the agent's session reads it, where a block of it carries words said to that session alone (`SHARED`).
export function flattenMessages(format, body, { whole = false, authors = false } = {}) {
  const textOf = whole ? wholeTextOf : cutTextOf;
  const out = [];
  if (format === "anthropic") {
    const sys = textOf(body.system);
    if (sys) out.push({ role: "system", text: sys });
    for (const m of body.messages || []) {
      const text = textOf(m.content);
      if (!whole && m.role === "assistant" && Array.isArray(m.content)) {
        const calls = m.content.filter((b) => b?.type === "tool_use").map((b) => b.name);
        if (calls.length && !text) {
          out.push({ role: "assistant", text: `[called tools: ${calls.join(", ")}]` });
          continue;
        }
      }
      if (m.role !== "assistant") {
        const sr = stripReminders(text);
        const said = Array.isArray(m.content) && m.content.some((b) => typeof b?.[SHARED] === "string");
        const shared = said ? stripReminders(textOf(m.content.flatMap((b) => (typeof b?.[SHARED] !== "string" ? [b] : b[SHARED] ? [{ ...b, text: b[SHARED] }] : [])))).text : null;
        out.push({ role: "user", text: sr.text, ...(shared != null ? { shared } : {}), reminders: sr.removed, ...(authors && m[AUTHORS] ? { authored: m[AUTHORS] } : {}), ...(answersCallsOnly(m.content) ? { toolResults: true } : {}) });
        continue;
      }
      out.push({ role: "assistant", text });
    }
  } else {
    for (const m of body.messages || []) {
      if (m.role === "system" || m.role === "developer") {
        const t = textOf(m.content);
        if (t) out.push({ role: "system", text: t });
        continue;
      }
      if (m.role === "tool") {
        const t = textOf(m.content);
        out.push({ role: "user", text: `[tool result: ${whole ? t : t.slice(0, 4000)}]`, toolResults: true });
        continue;
      }
      let text = textOf(m.content);
      if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length)
        text = [
          text,
          whole
            ? m.tool_calls.map((c) => `[called tool ${c.function?.name || c.name}${c.function?.arguments ? ` with ${c.function.arguments}` : ""}]`).join("\n")
            : `[called tools: ${m.tool_calls.map((c) => c.function?.name || c.name).join(", ")}]`,
        ]
          .filter(Boolean)
          .join("\n");
      if (m.role !== "assistant") {
        const sr = stripReminders(text);
        out.push({ role: "user", text: sr.text, reminders: sr.removed, ...(carriesReturned(m) ? { toolResults: true } : {}) });
        continue;
      }
      out.push({ role: "assistant", text });
    }
  }
  return out;
}
