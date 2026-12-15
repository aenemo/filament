// @ts-check
// Only the latest accepted prompt survives. Its fingerprints stay in the archive, never on a traffic record.
import { hash } from "node:crypto";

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
  const key = wire === "responses" ? "input" : "messages";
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
    parts.push(stamp(kinds.has(b?.type) ? b.type : "content", value));
    return stop;
  }
  function message(start, _, i) {
    const m = fields[i];
    const system = wire === "openai" && (m.role === "system" || m.role === "developer");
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
  const system = wire === "openai" ? fields.filter(m => m.role === "system" || m.role === "developer")
    : asBlocks(wire === "responses" ? body.instructions : body.system);
  return {
    tools: section(body.tools || [], "tool", anthropic),
    system: section(system, "system", anthropic),
    thinking: digest(JSON.stringify(body.thinking ?? body.reasoning ?? body.reasoning_effort ?? null)),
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

/** @returns {Change[]} */
function compare(was, now, foldedFrom, prefixEvent) {
  if (!was) return [];
  /** @type {Change[]} */
  const changes = [];
  const route = was.wire !== now.wire || was.model !== now.model || was.provider !== now.provider ? "destination" : undefined;
  const compact = now.head !== was.head ? "compaction" : undefined;
  for (const key of ["tools", "system"]) {
    const a = was[key].blocks, b = now[key].blocks;
    const i = first(a, b);
    if (i !== -1) changes.push({ at: key + "." + i, before: kindOf(a[i]), after: kindOf(b[i]), event: route || prefixEvent || (key === "system" ? compact : undefined) });
  }
  for (const key of ["thinking", "tool_choice"]) {
    if (was[key] !== now[key]) changes.push({ at: key, event: route });
  }
  const name = now.wire === "responses" ? "input" : "messages";
  // Appending new messages is ordinary progress. Replacing or losing a previous one is a change.
  for (let i = 0; i < was.messages.length; i++) {
    const a = was.messages[i], b = now.messages[i] || [];
    const j = first(a, b);
    if (j === -1 || (kindOf(a[0]) === "system" && kindOf(b[0]) === "system")) continue;
    const at = name + "." + i + (j ? ".content." + (j - 1) : "");
    changes.push({ at, before: kindOf(a[j]), after: kindOf(b[j]), event: route || compact || (i >= foldedFrom ? "rounds" : undefined) });
    if (!b.length) break;
  }
  return changes;
}

/** @typedef {(rec: any, body: any, wire: string, json: string) => void} InspectPrompt */

/**
 * A turn's own model requests only. Forks, summaries and workers cannot replace a chat's last accepted request.
 * @param {{ archive?: any, chain?: string | null, window?: string, parent: any, worker?: boolean }} options
 */
export function requestHistory({ archive, chain, window = "harness", parent, worker = false }) {
  /** @type {any} */
  let previous = null;
  /** @type {any} */
  let pending = null;
  let foldedFrom = Infinity;
  let prefixEvent = "";
  let generation = 0;
  const stored = !worker && chain && archive?.lastPrompt && archive?.keepPrompt;
  const missed = () => { parent.promptCheckFailed = true; };
  if (stored) {
    try {
      previous = archive.lastPrompt(chain, window);
    } catch {
      missed();
    }
  }
  return {
    prefixChanged(event) {
      prefixEvent = event;
    },
    /** Only a completed fold can explain changes, and only in the part it replaced. */
    folded(from) {
      foldedFrom = Math.min(from, foldedFrom);
    },
    /** Open a new round. Its route may try several destinations before one answers. @returns {InspectPrompt} */
    sending(draft) {
      pending = null;
      const mine = ++generation;
      return (rec, body, wire, json) => {
        if (mine !== generation) return;
        const start = performance.now();
        pending = null;
        try {
          const head = stored ? archive.newestCompactionId(chain, window) : 0;
          const now = { id: rec.id, provider: rec.upstream, model: rec.upstreamModel, wire, head, ...prompt(body, json, wire) };
          const changes = compare(previous, now, foldedFrom, prefixEvent);
          const check = {
            previous: previous?.id || null, provider: now.provider, model: now.model, wire,
            messages: now.messages.length, systemChars: now.system.chars, toolsChars: now.tools.chars,
            changes: changes.slice(0, 8), changed: changes.length, unexplained: changes.filter(c => !c.event).length,
          };
          if (wire === "anthropic") {
            const wanted = section(asBlocks(draft.system), "system", true);
            const i = first(wanted.blocks, now.system.blocks);
            if (i !== -1) {
              check.draftMismatch = { at: "system." + i, chars: wanted.chars };
              check.unexplained++;
            }
          }
          check.ms = Math.round((performance.now() - start) * 1000) / 1000;
          (rec.promptChecks ||= []).push(check);
          pending = { now, check };
        } catch {
          rec.promptCheckFailed = true;
          missed();
        }
      };
    },
    /** Only a complete reply accepted by the loop advances the comparison, including after a stream error. */
    accepted(id) {
      if (!pending || pending.now.id !== id) return missed();
      generation++;
      previous = pending.now;
      foldedFrom = Infinity;
      prefixEvent = "";
      parent.lastPrompt = { id, ...pending.check };
      pending = null;
      if (stored) {
        try {
          archive.keepPrompt(chain, window, previous);
        } catch {
          missed();
        }
      }
    },
  };
}
