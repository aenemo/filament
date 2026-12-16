// @ts-check
import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const thought = b => b?.type === "thinking" || b?.type === "redacted_thinking";
// Unsigned reasoning follows the destination's stripUnsignedHistory setting.
export const boundThought = b => b?.type === "redacted_thinking" || (b?.type === "thinking" && !!b.signature);
const stale = /bound to a different conversation|invalid `signature` in `thinking` block/i;
const pointer = /\bmessages\.(\d{1,9})(?:\.content\.(\d{1,9}))?\b/g;

/** Only provider addresses and known diagnostics go on the request record and timeline. */
export function bindingRefusal(failure, messages, changes = [], original = i => i) {
  if (!stale.test(failure)) return null;
  const found = [...failure.matchAll(pointer)];
  const first = found[0];
  const m = first && messages[original(Number(first[1]))];
  const bound = m?.role === "assistant" && Array.isArray(m.content) &&
    (first[2] == null ? m.content.some(thought) : thought(m.content[Number(first[2])]));
  const at = first?.[0] ?? null;
  const candidates = found.slice(1).map(hit => hit[0]).concat(changes.map(c => c.at));
  if (/\btools? (?:list|definitions?|differ)/i.test(failure)) candidates.unshift("tools");
  if (/\bsystem (?:prompt|instructions?|differ)/i.test(failure)) candidates.unshift("system");
  let from = bound ? Number(first[1]) : 0;
  let changed = null;
  for (const name of candidates) {
    if (/^(?:system|tools)(?:\.|$)/.test(name)) {
      changed = name;
      from = 0;
      break;
    }
    const hit = /^messages\.(\d+)/.exec(name);
    if (hit && Number(hit[1]) <= from) {
      from = Number(hit[1]);
      changed = name;
    }
  }
  const reason = /the tools list and the earlier messages both differ/i.test(failure)
    ? "The tools list and the earlier messages both differ."
    : /bound to a different conversation/i.test(failure)
      ? "The block is bound to a different conversation." : "Invalid `signature` in `thinking` block.";
  return { at, verified: !!bound, changed, reason, from: original(from) };
}

// The provider's signature identifies the same reasoning even when the message moves.
function keysOf(content) {
  return content.filter(boundThought).map(({ cache_control: _, ...b }) =>
    b.type + ":" + hash("sha256", JSON.stringify(b), "base64url").slice(0, 24));
}

/**
 * @param {any[]} messages @param {number} from
 * @param {(i: number, keys: string[]) => void} [remember]
 */
export function unbindThinking(messages, from, remember) {
  if (from < 0) return 0;
  let n = 0;
  for (let i = from; i < messages.length; i++) n += unbindAt(messages, i, remember);
  return n;
}

/** @param {any[]} messages @param {number} i @param {(i: number, keys: string[]) => void} [remember] */
export function unbindAt(messages, i, remember) {
  const m = messages[i];
  if (m?.role !== "assistant" || !Array.isArray(m.content) || !m.content.some(boundThought)) return 0;
  remember?.(i, keysOf(m.content));
  return remove(messages, i);
}

function remove(messages, i) {
  const m = messages[i];
  const content = m.content.filter(b => !boundThought(b));
  messages[i] = { ...m, content: content.length ? content : [{ type: "text", text: "(thinking)" }] };
  return m.content.length - content.length;
}

// A retry saves its work again, including any folds. Keep originals where only the wire signature left.
export function archivedWork(messages, previous) {
  const projected = previous.slice();
  if (!unbindThinking(projected, 0)) return messages;
  return messages.map((m, i) => projected[i] !== previous[i] && isDeepStrictEqual(m, projected[i]) ? previous[i] : m);
}

export function restoreOmissions(messages, saved) {
  const restored = new Map();
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m?.role !== "assistant" || !Array.isArray(m.content) || !m.content.some(boundThought)) continue;
    const key = keysOf(m.content).find(key => saved.has(key));
    if (!key) continue;
    restored.set(key, i);
    remove(messages, i);
  }
  return restored;
}
