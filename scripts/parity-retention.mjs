// @ts-check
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
