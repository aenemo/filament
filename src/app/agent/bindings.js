// @ts-check
import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const thought = b => b?.type === "thinking" || b?.type === "redacted_thinking";
const stale = /bound to a different conversation|invalid `signature` in `thinking` block/i;
const pointer = /\bmessages\.(\d{1,9})(?:\.content\.(\d{1,9}))?\b/g;

/** Only provider addresses and known diagnostics go on the request record and timeline. */
export function bindingRefusal(failure, messages, changes = []) {
  if (!stale.test(failure)) return null;
  const found = [...failure.matchAll(pointer)];
  const first = found[0];
  const m = first && messages[Number(first[1])];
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
  return { at, verified: !!bound, changed, reason, from };
}

// A setting can remove reasoning before composition. Match that omission from the accepted fingerprints too.
export function thoughtKey(parts) {
  return hash("sha256", parts.filter(p => /^(?:thinking|redacted_thinking):/.test(p)).join(","), "base64url").slice(0, 24);
}

function keyOf(content) {
  return thoughtKey(content.filter(thought).map(({ cache_control: _, ...b }) =>
    b.type + ":" + hash("sha256", JSON.stringify(b), "base64url").slice(0, 24)));
}

/**
 * @param {any[]} messages @param {number} from
 * @param {(i: number, key: string) => void} [remember]
 */
export function unbindThinking(messages, from, remember) {
  if (from < 0) return 0;
  let n = 0;
  for (let i = from; i < messages.length; i++) {
    const m = messages[i];
    if (m?.role !== "assistant" || !Array.isArray(m.content) || !m.content.some(thought)) continue;
    remember?.(i, keyOf(m.content));
    n += remove(messages, i);
  }
  return n;
}

function remove(messages, i) {
  const m = messages[i];
  const content = m.content.filter(b => !thought(b));
  messages[i] = { ...m, content: content.length ? content : [{ type: "text", text: "(thinking)" }] };
  return m.content.length - content.length;
}

// A retry saves its work again, including any folds. Keep originals where only the wire signature left.
export function archivedWork(messages, previous) {
  const projected = previous.slice();
  if (!unbindThinking(projected, 0)) return messages;
  return messages.map((m, i) => projected[i] !== previous[i] && isDeepStrictEqual(m, projected[i]) ? previous[i] : m);
}

export function restoreOmissions(messages, saved, stripped) {
  for (const [i, key] of saved) {
    const m = messages[i];
    if (stripped && m?.role === "assistant" && !m.content?.some?.(thought)) continue;
    if (m?.role === "assistant" && Array.isArray(m.content) && m.content.some(thought) && keyOf(m.content) === key)
      remove(messages, i);
    else saved.delete(i);
  }
}
