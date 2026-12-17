// @ts-check
// A local provider model. A marker can read an existing entry within twenty blocks. Merely matching
// a prefix that was never written does not make it a hit.
import { hash } from "node:crypto";
import assert from "node:assert/strict";

const blocks = v => typeof v === "string" ? [{ type: "text", text: v }] : v || [];

/**
 * @param {(block: any, message: number) => number} [weight]
 * @param {{ path?: boolean }} [o]  `path`: a read keeps alive every entry inside the prefix it read, not only the one it
 *   hit. The provider's documents do not say which it does, so a replay that depends on it runs both.
 */
export function promptCache(weight = () => 1, { path = false } = {}) {
  const kept = new Map();
  return function sample(body, time = 0) {
    const sequence = [];
    const marks = [];
    let tokens = 0;
    let prefix = body.model || "";
    const append = (role, message, content) => {
      for (const [i, block] of blocks(content).entries()) {
        const { cache_control: mark, ...part } = block;
        tokens += weight(part, message);
        prefix = hash("sha256", prefix + JSON.stringify([role, i, part]), "base64url");
        sequence.push({ key: prefix, tokens, message });
        if (!mark) continue;
        assert.notEqual(part.type, "thinking");
        assert.notEqual(part.type, "redacted_thinking");
        assert.equal(mark.type, "ephemeral");
        const lifetime = mark.ttl === "1h" ? 3600 : 300;
        assert.ok(lifetime <= (marks.at(-1)?.lifetime ?? Infinity), "longer cache lifetime after a shorter marker");
        marks.push({ at: sequence.length - 1, message, lifetime });
      }
    };
    append("tools", -2, body.tools);
    append("system", -1, body.system);
    prefix += JSON.stringify([body.thinking, body.tool_choice]);
    for (const [i, m] of (body.messages || []).entries()) append(m.role, i, m.content);
    assert.ok(marks.length <= 4, JSON.stringify(marks));
    let hit = -1;
    for (const { at } of marks) {
      for (let j = at; j > Math.max(hit, at - 20); j--) {
        const entry = kept.get(sequence[j].key);
        if (entry?.until > time) {
          hit = j;
          break;
        }
      }
    }
    for (let j = path ? 0 : Math.max(hit, 0); j <= hit; j++) {
      const entry = kept.get(sequence[j].key);
      if (entry?.until > time) entry.until = time + entry.lifetime;
    }
    const read = sequence[hit]?.tokens || 0;
    let write = 0;
    for (const { at, lifetime } of marks) {
      if (at <= hit) continue;
      kept.set(sequence[at].key, { until: time + lifetime, lifetime });
      write = sequence[at].tokens - read;
    }
    return { read, write, total: tokens, hit: sequence[hit]?.message ?? null, marks: marks.map(m => m.message) };
  };
}
