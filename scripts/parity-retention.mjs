// @ts-check
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { versionOrder } from "../src/core/parity/traits.js";

// Prefer an item the agent discards. A bounded prompt history needs a new seat at each compaction.
export function memoryChannel(traits) {
  const seen = traits["compaction.channels"]?.value;
  const drops = item => !!item?.before?.length && item.after?.length === 0;
  if (drops(seen?.developer)) return "developer";
  if (drops(seen?.prompt)) return "prompt";
  if (drops(seen?.hook)) return "hook";
  if (seen?.prompt?.whole && traits["compaction.promptEnds"]?.value) return "renew";
  return null;
}

export const CHANNELS = new URL("../src/core/memory-channels-probed.js", import.meta.url);

export function channelTable(captures) {
  /** @type {Record<string, { version: string, channel: ReturnType<typeof memoryChannel> }[]>} */
  const table = {};
  for (const { agent, version, traits } of captures) {
    if (traits["compaction.channels"]?.value) (table[agent] ||= []).push({ version, channel: memoryChannel(traits) });
  }
  for (const rows of Object.values(table)) rows.sort((a, b) => versionOrder(a.version, b.version));
  return table;
}

export function channelSource() {
  const dir = new URL("../test/fixtures/agent-traits/", import.meta.url);
  const captures = readdirSync(dir).filter(n => n.endsWith(".json")).sort().map(name => JSON.parse(readFileSync(new URL(name, dir), "utf8")));
  const table = channelTable(captures);
  const wakes = Object.fromEntries(captures.filter(c => c.agent === "codex" && c.traits["wake.emptyStart"]).map(({ version, traits }) =>
    [version, { emptyStart: traits["wake.emptyStart"].value === true, blankSteer: traits["wake.blankSteer"]?.value === true }]));
  return `// @ts-check
// From the compaction captures in test/fixtures/agent-traits via node scripts/parity-retention.mjs --write.
// Before the agent reports a version (including Codex on first open), use its newest capture. Null means none qualified.
/** @type {Readonly<Record<string, readonly { version: string, channel: "developer" | "prompt" | "hook" | "renew" | null }[]>>} */
export const MEMORY_CHANNELS = Object.freeze(${JSON.stringify(table, null, 2)});

/** @type {Readonly<Record<string, { emptyStart: boolean, blankSteer: boolean }>>} */
export const CODEX_WAKES = Object.freeze(${JSON.stringify(wakes, null, 2)});
`;
}

export function writeChannels() {
  writeFileSync(CHANNELS, channelSource());
}
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--write")) writeChannels();

// Distinct from the synthetic summary and the next prompt. No part of a captured request is kept.
export const marks = Object.freeze({
  system: "PROBE-SEAT-81B4", prompt: "PROBE-REQUEST-23C7", developer: "PROBE-BESIDE-A741",
  hook: "PROBE-HOOK-D006", tool: "PROBE-TAIL-E8C2", summary: "PROBE-FOLD-EBD0", next: "PROBE-AFTER-8563",
});

function carriers(body, mark) {
  const roles = new Set();
  const has = (value) => JSON.stringify(value ?? "").includes(mark);
  if (has(body.system ?? body.systemInstruction ?? body.instructions)) roles.add("system-prompt");
  for (const m of body.input ?? body.messages ?? body.contents ?? []) {
    const role = m.role === "system" ? "system-message" : m.role || m.type;
    const parts = m.content ?? m.parts ?? m.output ?? m;
    for (const part of Array.isArray(parts) ? parts : [parts]) {
      if (has(part)) roles.add(role + (part?.type === "tool_result" || part?.functionResponse ? "/tool_result" : ""));
    }
  }
  return [...roles].sort();
}

/** @param {any[]} requests @param {string} [prompt] */
export function retention(requests, prompt) {
  const next = requests.findIndex(r => carriers(r, marks.next).length);
  const summary = next >= 0 && carriers(requests[next], marks.summary).some(role => ["user", "developer", "system-message", "system-prompt"].includes(role));
  if (!summary) throw new Error("No marked summary in the first request after compaction");
  const before = requests.slice(0, next).findLast(r => carriers(r, marks.prompt).length && !carriers(r, marks.summary).length);
  if (!before) throw new Error("No marked request before compaction");
  const seen = {};
  for (const [name, mark] of Object.entries(marks)) {
    if (name === "summary" || name === "next") continue;
    const from = carriers(before, mark);
    if (from.length) seen[name] = { before: from, after: carriers(requests[next], mark) };
  }
  if (prompt) {
    if (!carriers(before, prompt).includes("user")) throw new Error("Incomplete test prompt before compaction");
    seen.prompt.whole = carriers(requests[next], prompt).includes("user");
  }
  return seen;
}

/** @param {any[]} requests @param {string[]} prompts */
export function retainedPrompts(requests, prompts) {
  const next = requests.findIndex(r => carriers(r, marks.next).length);
  const all = prompts.map((_, i) => i + 1);
  const kept = r => all.filter(i => carriers(r, prompts[i - 1]).includes("user"));
  if (next < 1 || kept(requests[next - 1]).length !== prompts.length) throw new Error("Incomplete prompt history before compaction");
  return { userChars: prompts.join("").length, kept: kept(requests[next]) };
}
