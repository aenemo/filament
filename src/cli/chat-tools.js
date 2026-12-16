// @ts-check
import { CliError, EXIT } from "./client.js";

const labels = {
  "no-match": "No matches", limited: "Results limited", failed: "Failed", declined: "Denied",
  refused: "Refused", vetoed: "Stopped", stopped: "Stopped", returned: "Returned", unavailable: "Result unavailable",
};

/** @param {any} t @returns {keyof typeof labels} */
function outcome(t) {
  if (t.refused) return "refused";
  if (t.declined) return "declined";
  if (t.vetoed) return "vetoed";
  if (t.stopped) return "stopped";
  if (t.ok !== false && !t.isError) return t.result == null ? "unavailable" : "returned";
  const note = t.commandNote;
  if (note === "refused" || note === "declined" || note === "vetoed" || note === "stopped") return note;
  if (t.exitCode === 1 && (note === "limited" || note === "no-match")) return note;
  const result = String(t.result ?? "");
  if (result.startsWith("Not run: the developer objected before it ran")) return "vetoed";
  if (/^Not run: (the developer stopped the turn|the client disconnected|Filament stopped) before it ran\.$/.test(result) ||
      /^Stopped: the (developer (force-)?stopped the turn|client disconnected) while this call ran/.test(result) ||
      /^Error: Command stopped with the turn after \d+ seconds/.test(result)) return "stopped";
  return "failed";
}

/** @param {any} t */
export function toolSummary(t) {
  const name = String(t.name || "tool").replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 160);
  const exit = Number.isSafeInteger(t.exitCode) ? { exitCode: t.exitCode } : {};
  return { name, status: outcome(t), ...exit, isError: t.ok === false || !!t.isError };
}

/** @param {ReturnType<typeof toolSummary>} t */
export function toolLine(t) {
  return `${t.name} · ${labels[t.status]}${t.exitCode == null ? "" : " · exit " + t.exitCode}`;
}

/** @param {any} client @param {string} id @param {string[]} args @param {"tools" | "changes"} kind */
export async function savedTurn(client, id, args, kind) {
  const [asked] = args;
  if (args.length > 1 || (asked != null && (!/^[1-9]\d*$/.test(asked) || !Number.isSafeInteger(Number(asked)))))
    throw new CliError(`usage: filament chats ${kind} <id> [turn]`, EXIT.usage);
  const base = "/sessions/" + encodeURIComponent(id);
  return asked ? Number(asked) : (await client.get(base + "/transcript?limit=1&work=0")).turns.at(-1)?.n ?? null;
}

/** @param {any} client @param {string} id @param {string[]} args */
export async function savedTools(client, id, args) {
  const turn = await savedTurn(client, id, args, "tools");
  const base = "/sessions/" + encodeURIComponent(id);
  const tools = [];
  if (turn != null) {
    let from = 0;
    for (;;) {
      const page = await client.get(`${base}/turns/${turn}/work?from=${from}`);
      for (const step of page.work) for (const tool of step.tools || []) tools.push(toolSummary(tool));
      if (page.next == null) break;
      if (!Number.isSafeInteger(page.next) || page.next <= from || page.next >= page.total) throw new CliError("Invalid turn work page.");
      from = page.next;
    }
  }
  return { turn, tools };
}
