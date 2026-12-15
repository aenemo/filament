// @ts-check
// The door to the MCP tools that load on demand (E49; the owner's words of 10-26: "we don't wanna bloat the context
// anymore"). A server's tools ride every request in full only where it says `load: "core"`; any other's are named in the
// system prompt, and one tool, `mcp`, finds them, loads what one does and takes, and calls it. What it loads is a tool's
// result, so it joins the conversation after the prefix the provider caches: the tools and the prompt never move for
// it. A call through it is unwrapped before it is judged (`unwrapDoor`), so the gate, the rules, the hooks, the record
// and the page see the server's own tool, as if the model had called it by its name.

export const MCP_DOOR = "mcp";
const PREFIX = "mcp__";
/** At most this many tools a find names, a load reads. */
export const DOOR_FIND_MAX = 20;
export const DOOR_LOAD_MAX = 20;

/**
 * A tool the door reaches: `name` its own whole name, mcp__<server>__<tool>, `tool` the server's own name for it. `held`:
 * a coding agent's model holds it whole among its own tools (s6 g-door) — its words read, so a call of it through the
 * door runs at once. `declared`: the name Filament's own loop's request declares it by, where it does (s6 g-native).
 * @typedef {{ name: string, description: string, input_schema: any, server: string, tool: string, readOnly?: boolean, held?: boolean, declared?: string }} DoorTool
 */
/**
 * The tools the door reaches, by their own whole names; `aliases`, by the other names a model may call one by — the
 * name a request declares it by where its provider takes not its own, and the name earlier releases gave it — each
 * meaning one tool alone.
 * @typedef {{ byName: ReadonlyMap<string, DoorTool>, tools: readonly DoorTool[], aliases?: ReadonlyMap<string, DoorTool> }} DoorIndex
 */

/** The door's definition, frozen with the prompt's version (a change to it is a change of every request with it). */
export const DOOR_TOOL = Object.freeze({
  name: MCP_DOOR,
  description:
    "Reaches the tools of the developer's MCP servers that the system prompt names but does not load. find: list one server's tools (server), or search them by what they do (query; with server, that server's only). load: read what named tools do and the input each takes (tools: their names). call: run one (tool: its name; args: its input), judged as its own call would be — one that changes something may ask the developer first. Name a tool as find lists it, with its server where another has one of that name, or whole as mcp__<server>__<tool>.",
  input_schema: Object.freeze({
    type: "object",
    properties: Object.freeze({
      action: Object.freeze({ type: "string", enum: Object.freeze(["find", "load", "call"]) }),
      query: Object.freeze({ type: "string", description: "find: words for what the tool does" }),
      tools: Object.freeze({ type: "array", items: Object.freeze({ type: "string" }), description: `load: the tools' names, at most ${DOOR_LOAD_MAX}` }),
      server: Object.freeze({ type: "string", description: "find: the server whose tools to list; load and call: the server, where a tool's name alone could be another's" }),
      tool: Object.freeze({ type: "string", description: "call: the tool's name" }),
      args: Object.freeze({ type: "object", description: "call: the tool's input, as load shows it" }),
    }),
    required: Object.freeze(["action"]),
  }),
});

/**
 * The door as Filament's own MCP server serves it to a coding agent (s6 g-door; http/mcp.js), in MCP's shape: the same
 * actions, in words for an agent whose own list holds the servers' tools — every one of them reached here under its
 * own name, those its program left out or cut short among them, and its words read before a call of it runs — and
 * the wait on a call that ran longer than the agent's program lets one run, handed back to it running (s6 g-time).
 * `own`: Filament's own tools are behind it too, as where they reach the agent at Filament's server.
 * @param {boolean} own
 */
const doorServed = (own) =>
  Object.freeze({
    name: MCP_DOOR,
    description: `Reaches every tool of this session's MCP servers${own ? ", Filament's own among them," : ""} under its own name, mcp__<server>__<tool>: those Filament's context names as not among your tools, and the whole words of one your tools show cut short. find: list one server's tools (server), or search them by what they do (query; with server, that server's only). load: read what named tools do and the input each takes, word for word (tools: their names). call: run one (tool: its name; args: its input), judged as its own call would be — one that changes something may ask the developer first; a call of one whose words you have not read yet hands them back instead of running it. wait: a call that ran longer than your program lets one run comes back running, its id named (call: "c:…"); wait waits for its answer. Name a tool whole, as find lists it, or with its server.`,
    inputSchema: Object.freeze({
      ...DOOR_TOOL.input_schema,
      properties: Object.freeze({
        ...DOOR_TOOL.input_schema.properties,
        action: Object.freeze({ type: "string", enum: Object.freeze(["find", "load", "call", "wait"]) }),
        call: Object.freeze({ type: "string", description: "wait: the call's id, as the words that handed it back name it" }),
      }),
    }),
  });
export const DOOR_SERVED = doorServed(true);
/** The door where Filament's server holds it alone, Filament's own tools reaching the agent another way (http/mcp.js `doorAlone`). */
export const DOOR_ALONE_SERVED = doorServed(false);

/**
 * @param {readonly DoorTool[]} tools @param {Iterable<readonly [string, DoorTool]>} [aliases]  other names, none a tool's own
 * @returns {DoorIndex}
 */
export function doorIndex(tools, aliases = []) {
  const byName = new Map(tools.map((t) => [t.name, t]));
  const other = new Map([...aliases].filter(([n]) => !byName.has(n)));
  return { byName, tools, ...(other.size ? { aliases: other } : {}) };
}

/** The tool a name means, by its own whole name or another it is called by. @param {DoorIndex} index @param {string} name */
const named = (index, name) => index.byName.get(name) || index.aliases?.get(name);

/**
 * The MCP tools a fork's request declares (`sent`: its tools' names), each mapped back to the tool the main agent
 * declared under that name (`names`: by its server and its own name) among those the fork's servers list now: `back`,
 * each name and its tool; `gone`, in words, the rest, run as no tool — one its server is not connected for, one it no
 * longer lists or that is another tool's own name now (the server listed its tools again since the copy was made), one
 * `names` does not hold. `door`: the fork's request has the door, through which a tool is called by its own name.
 * @param {{ sent: readonly string[], names: Readonly<Record<string, { server: string, tool: string }>>, tools: readonly DoorTool[], door: boolean }} o
 * @returns {{ back: [string, DoorTool][], gone: Record<string, string> }}
 */
export function namesBack({ sent, names, tools, door }) {
  const byTool = new Map(tools.map((t) => [`${t.server}\u0000${t.tool}`, t]));
  const own = new Set(tools.map((t) => t.name));
  const servers = new Set(tools.map((t) => t.server));
  /** @type {[string, DoorTool][]} */
  const back = [];
  /** @type {Record<string, string>} */
  const gone = {};
  const since = "its server listed its tools again since this sub-agent's copy of the main agent's request was made";
  for (const name of sent.filter((n) => n.startsWith(PREFIX))) {
    const at = Object.hasOwn(names, name) ? names[name] : null;
    const tool = at ? byTool.get(`${at.server}\u0000${at.tool}`) : null;
    if (tool && (name === tool.name || !own.has(name))) back.push([name, tool]);
    else if (!at) gone[name] = `Not run: Filament knows of no tool this request declares as ${name}.`;
    else if (!servers.has(at.server)) gone[name] = `Not run: ${name} is a tool of ${at.server}, which is not connected in this run.`;
    else
      gone[name] = tool
        ? `Not run: ${name} names another of ${at.server}'s tools now — ${since}.${door ? ` Call ${at.tool} through ${MCP_DOOR} by its own name.` : ""}`
        : `Not run: ${at.server} no longer lists ${at.tool}, which this request declares as ${name} — ${since}.`;
  }
  return { back, gone };
}

/** A tool's name as the prompt lists it under its server: what follows mcp__<server>__. @param {DoorTool} t */
export const shortName = (t) => (t.name.startsWith(`${PREFIX}${t.server}__`) ? t.name.slice(`${PREFIX}${t.server}__`.length) : t.tool);

/**
 * The tool a name means: whole (mcp__<server>__<tool>), or as listed under its server — the server named, or the name
 * one server's alone. Words for a name that means none, or several.
 * @param {DoorIndex} index @param {unknown} name @param {unknown} [server]
 * @returns {{ tool: DoorTool } | { error: string }}
 */
export function resolveTool(index, name, server) {
  const n = typeof name === "string" ? name.trim() : "";
  if (!n) return { error: "Name the tool." };
  const whole = named(index, n) || named(index, `${PREFIX}${n}`);
  if (whole) return { tool: whole };
  const s = typeof server === "string" ? server.trim() : "";
  const hits = index.tools.filter((t) => (!s || t.server === s) && (shortName(t) === n || t.tool === n));
  if (hits.length === 1) return { tool: hits[0] };
  if (hits.length > 1) return { error: `${n} is a tool of ${hits.map((t) => t.server).join(" and ")}: name it whole (${hits.map((t) => t.name).join(", ")}).` };
  if (s && !index.tools.some((t) => t.server === s)) return { error: `No MCP server named ${s} is in this session: ${serversSaid(index)}.` };
  return { error: `No tool named ${n}${s ? ` on ${s}` : ""} in this session's MCP servers. find searches them.` };
}

/** @param {DoorIndex} index */
const serversSaid = (index) => {
  const names = [...new Set(index.tools.map((t) => t.server))];
  return names.length ? `its servers are ${names.join(", ")}` : "it has none";
};

/** @param {any} input */
const actionOf = (input) => String(input?.action ?? "").trim().toLowerCase();

/**
 * A call through the door as the call it stands for: an action call that names a tool of the session's becomes that
 * tool's own call — its name, its args, the door call's id — and a call of a tool by another name it is called by
 * (`aliases`) becomes its call by its own name; anything else stays as it is, for the door to answer.
 * @template {{ name: string, input?: any }} U
 * @param {U} u @param {DoorIndex | null | undefined} index
 * @param {(name: string) => boolean} [unavailable] A retained name the current listing may no longer use.
 * @returns {U}
 */
export function unwrapDoor(u, index, unavailable) {
  if (unavailable?.(u.name)) return u;
  const alias = index?.aliases?.get(u?.name);
  if (alias) return { ...u, name: alias.name };
  if (!index || u?.name !== MCP_DOOR || actionOf(u.input) !== "call") return u;
  const name = typeof u.input?.tool === "string" ? u.input.tool.trim() : "";
  const server = typeof u.input?.server === "string" ? u.input.server.trim() : "";
  // A stale declaration must reach the same refusal as a direct call, before an alias can redirect it.
  const blocked = unavailable && [name, PREFIX + name, ...(server ? [`${PREFIX}${server}__${name}`] : [])]
    .find(n => n.startsWith(PREFIX) && unavailable(n));
  const r = blocked ? null : resolveTool(index, name, server);
  const target = blocked || (r && "tool" in r && r.tool.name);
  if (!target) return u;
  const args = u.input?.args;
  return { ...u, name: target, input: args && typeof args === "object" && !Array.isArray(args) ? args : {} };
}

/**
 * A door call read without the session's tools, for its card (tool-vocab `cardOf`): a call as the tool it names —
 * whole where its words make it whole — and find and load by what they look for. Null for any other call.
 * @param {string} name @param {any} input
 * @returns {{ call: { name: string, input: any } } | { title: string, subject: string } | null}
 */
export function doorCall(name, input) {
  if (name !== MCP_DOOR) return null;
  const action = actionOf(input);
  if (action === "find") return { title: "Look for tools", subject: String(input?.query ?? "") };
  if (action === "load") return { title: "Load tools", subject: (Array.isArray(input?.tools) ? input.tools : [input?.tool]).filter((t) => typeof t === "string" && t).join(", ") };
  if (action === "wait") return { title: "Wait for a call", subject: String(input?.call ?? "") };
  if (action !== "call") return null;
  const tool = String(input?.tool ?? "").trim();
  const server = String(input?.server ?? "").trim();
  const whole = tool.startsWith(PREFIX) ? tool : server && tool ? `${PREFIX}${server}__${tool}` : "";
  return whole ? { call: { name: whole, input: input?.args ?? null } } : { title: "Call a tool", subject: tool };
}

/** A description's first sentence, cut short. @param {string} d */
const firstLine = (d) => {
  const one = String(d || "").split(/\n/)[0].trim();
  const cut = /^(.{20,}?[.!?])\s/.exec(one);
  const s = cut ? cut[1] : one;
  return s.length > 160 ? `${s.slice(0, 157)}…` : s;
};

/**
 * What the door answers for find and load, and for a call it could not unwrap. Throws in words for what it cannot do,
 * as any tool's failure reaches the model.
 * @param {any} input @param {DoorIndex} index
 * @returns {string}
 */
export function doorAnswer(input, index) {
  const action = actionOf(input);
  if (action === "find") {
    const words = String(input?.query ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
    const server = typeof input?.server === "string" ? input.server.trim() : "";
    const of = server ? index.tools.filter((t) => t.server === server) : index.tools;
    if (server && !of.length) throw new Error(`No MCP server named ${server} is in this session: ${serversSaid(index)}.`);
    if (!words.length && !server) throw new Error("find needs a server, to list its tools, or a query: words for what the tool does.");
    // A server's tools listed whole: every one by its name and first line.
    if (!words.length)
      return [`${server}'s ${of.length} tool${of.length === 1 ? "" : "s"}:`, ...of.map((t) => `- ${shortName(t)}${t.readOnly ? " (reads only)" : ""}: ${firstLine(t.description)}`), "load reads what one does and the input it takes."].join("\n");
    const scored = of
      .map((t) => {
        const name = `${t.server} ${shortName(t)}`.toLowerCase();
        const text = String(t.description || "").toLowerCase();
        return { t, score: words.reduce((n, w) => n + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0) };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    if (!scored.length) return `No tool of ${server ? server : "this session's MCP servers"} matches "${input.query}".${server ? "" : " find with a server lists its tools."}`;
    const shown = scored.slice(0, DOOR_FIND_MAX);
    return [
      `${scored.length} tool${scored.length === 1 ? "" : "s"} match${scored.length === 1 ? "es" : ""}${scored.length > shown.length ? `; the ${shown.length} closest` : ""}:`,
      ...shown.map(({ t }) => `- ${t.name}${t.readOnly ? " (reads only)" : ""}: ${firstLine(t.description)}`),
      "load reads what one does and the input it takes.",
    ].join("\n");
  }
  if (action === "load") {
    const asked = (Array.isArray(input?.tools) ? input.tools : typeof input?.tool === "string" ? [input.tool] : []).map(String);
    if (!asked.length) throw new Error("load needs tools: the names of the tools to read.");
    const out = [];
    for (const n of asked.slice(0, DOOR_LOAD_MAX)) {
      const r = resolveTool(index, n, input?.server);
      out.push("tool" in r ? toolText(r.tool) : `## ${n}\n${r.error}`);
    }
    if (asked.length > DOOR_LOAD_MAX) out.push(`(${asked.length - DOOR_LOAD_MAX} more not loaded: at most ${DOOR_LOAD_MAX} at a time.)`);
    return out.join("\n\n");
  }
  if (action === "call") {
    const r = resolveTool(index, input?.tool, input?.server);
    throw new Error("error" in r ? r.error : `Call ${r.tool.name} with its args.`);
  }
  throw new Error(`mcp's action is find, load or call${action ? `, not ${action}` : ""}.`);
}

/** One tool loaded: its whole name, what it does, the input it takes, and how to call it. @param {DoorTool} t */
export const toolText = (t) =>
  [
    `## ${t.name}${t.readOnly ? " (reads only)" : ""}`,
    String(t.description || "").trim() || "(its server says nothing of what it does)",
    `Input (JSON Schema): ${JSON.stringify(t.input_schema ?? { type: "object" })}`,
    `Call it: mcp with action call, tool ${t.name}, args as above.`,
  ].join("\n");

/**
 * The prompt's lines for the servers whose tools load on demand: each server by its name — its tools, and how many, come
 * with find, so its line holds as a server connected anew lists more or fewer (s6 g-native) — and what of it the project
 * uses, where it says.
 * @param {readonly { name: string, note?: string }[]} servers
 */
export const doorLines = (servers) => servers.map((s) => `- ${s.name}${s.note ? ` — in this project: ${s.note}` : ""}`).join("\n");

/**
 * A call through the door of a tool whose words the model has not read (s6 g-door): its words instead of a run, so no
 * call goes out on a guess at its input — the next call of it runs.
 * @param {DoorTool} t
 */
export const doorFirst = (t) => `Not run yet: you had not read this tool's words in this session. Here they are; call it again with args as they say.\n\n${toolText(t)}`;

/**
 * The words of Filament's context for a coding agent's session that names what the door reaches (s6 g-door): each of
 * its servers with how many tools it has, and each tool its agent's program was not given, by its whole name and first
 * line — what the model would otherwise never know is there. A server that did not answer is named as such.
 * @param {readonly { name: string, tools: readonly { name: string, description?: string }[], unseen: readonly { name: string, description?: string }[], problem?: string | null }[]} servers
 * @returns {string | null}  none where the session has no server at the door
 */
export function doorContext(servers) {
  if (!servers.length) return null;
  const lines = servers.flatMap((s) => {
    if (s.problem) return [`- ${s.name}: its tools could not be listed (${s.problem})`];
    const count = `${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}`;
    if (!s.unseen.length) return [`- ${s.name}: ${count}`];
    const which = s.unseen.length === s.tools.length ? "none of them among yours, each reached here alone" : `${s.unseen.length} of them not among yours, reached here alone`;
    return [`- ${s.name}: ${count}, ${which}:`, ...s.unseen.map((t) => `  - ${PREFIX}${s.name}__${t.name}: ${firstLine(String(t.description ?? ""))}`)];
  });
  return [
    "Filament's `mcp` tool reaches every tool of this session's MCP servers under its own name, mcp__<server>__<tool>: find searches them, load reads what one does and the input it takes, whole, and call runs one, judged as a call of it would be. Load a tool there before you call it where your own list shows its words cut short, or does not hold it.",
    ...lines,
  ].join("\n");
}
