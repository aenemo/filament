// @ts-check
// The MCP client door (HarnessV2 §5.7 `plugins.mcp`): a session names MCP servers, the loop offers their tools as
// `mcp__<server>__<tool>` and runs the calls here. A server is carried whole (s6 g-client): every tool it lists, each
// with its whole description, a call's whole result with its structured content, its notifications, prompts and
// resources, and what it asks of Filament handed to whoever owns the connection — so a server Filament serves on to an
// agent breaks nothing on the way. One JSON-RPC session over three transports: stdio (a child process,
// newline-delimited JSON-RPC, the same secret-free environment the bash hand gets), streamable HTTP (POST per message,
// JSON or an SSE stream read as it comes, the server's session id echoed back, a stream of its own over GET where the
// server pushes) and the older HTTP+SSE (a stream over GET that names where to POST); a signed-in server's token from
// Filament's sign-ins rides each request (HarnessV4_Settings_Plan HS-7). A call has no clock of its own unless the
// person gives its server one (`toolTimeoutSec`). Connections are pooled per session and spec, closed when idle, and
// killed with the process. Nothing here decides permissions: the loop's gate does, from the tool's `readOnlyHint` (a
// tool the server does not vouch for as read-only is treated like a command).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { safeEnv } from "./hands.js";
import { killTree } from "./kill-tree.js";
import { programSpawn, withEnv } from "./shell.js";
import { headBytes } from "../../core/text.js";
import { MediaResult, IMAGE_MAX_BYTES, imageTypeOf, imageBlock, sizeWords } from "../../core/media.js";
import { bearerChallenge, ownAuthorization } from "../../core/oauth.js";
import { redactSecrets } from "../../core/redact.js";
import { eventStreamReader, overWords } from "../../core/event-stream.js";
import { LINE_MAX, bodyWords, createBodyReader, createLineReader, lineWords, overFields } from "../../core/lines.js";
import { redirected, redirectRefusal, withoutLimits } from "../providers/fetch.js";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
export const MCP_TOOL_PREFIX = "mcp__";
/** How long a server is given to start and answer initialize where the person gives it no time (`startupTimeoutSec`). */
export const MCP_CONNECT_TIMEOUT_MS = 15_000;
/** A request's clock where its server has none (`toolTimeoutSec`): none — it runs until it answers or is stopped. */
export const MCP_NO_CLOCK = Infinity;
export const MCP_IDLE_MS = 10 * 60_000;
/** How long a turn's pool waits before asking again a server that did not connect, doubled after each failure more, to the most. */
export const MCP_FAILED_WAIT_MS = 30_000;
export const MCP_FAILED_WAIT_MAX_MS = 5 * 60_000;
/** The longest a close waits for a stdio server's process tree to be gone (HarnessV3-Readiness RD1 d). */
export const MCP_CLOSE_WAIT_MS = 3_000;
/** How many pages of its tools a server is asked for at most: one that names a new page forever is asked no further. */
const LIST_PAGES_MAX = 1_000;
/** How long a message that waits on no answer (a notification, an answer to the server's own request) may take to go. */
const SEND_MS = 30_000;
/** The longest a server's own stream (streamable HTTP's GET) waits before it is opened again after it ended. */
const LISTEN_WAIT_MAX_MS = 60_000;
const CLIENT_INFO = { name: "Filament", version: "0.1" };

/**
 * @typedef {object} McpSpec  one `plugins.mcp` entry
 * @property {string} name
 * @property {string} [command] @property {string[]} [args] @property {Record<string, string>} [env] @property {string} [cwd]
 * @property {string} [url] @property {Record<string, string>} [headers]
 * @property {"sse" | "http"} [type]  "sse": the older HTTP+SSE transport; "http": streamable HTTP alone, never the older
 *   one tried after it
 * @property {string} [account]  the account a remote server signs in with, none for main (HarnessV4_Space_Plan S4b)
 * @property {number} [toolTimeoutSec]  the person's clock for its calls and requests: none, they run until answered or stopped
 * @property {number} [startupTimeoutSec]  the person's time for it to start and answer initialize (MCP_CONNECT_TIMEOUT_MS)
 * @property {string[]} [toolsOff]  its tools, by its own names, that no agent is given: left out of its listing, and a
 *   call of one refused — an IDE's that do what every agent's own tools do (jetbrains/ FilamentIdeTools)
 * @property {boolean} [steady]  an app's own server, often closed (an IDE's): named with its tools as it last listed
 *   itself, kept past Filament's run, in a chat that begins while it does not answer (`createMcpPool`'s `kept`)
 */
/**
 * @typedef {object} McpTool  a tool as the server lists it, with a provider-safe name a Space's tools call it by
 * @property {string} name  mcp__<server>__<tool> by `toolNameFor`, two tools' of which may meet: Filament's own loop names
 *   each by its own and declares it by a name the request's provider takes (agent/turn.js, s6 g-native)
 * @property {string} description  the server's, whole
 * @property {any} input_schema
 * @property {string} server @property {string} tool  the server's own name for it
 * @property {boolean} readOnly  the server vouched for it (annotations.readOnlyHint)
 * @property {any} raw  the tool as the server listed it: title, outputSchema, annotations, _meta and all
 */
/**
 * What the owner of a connection serves of what the server sends of its own (g-asks): its requests by method
 * (`roots/list`, `elicitation/create`, `sampling/createMessage` — each said in initialize's capabilities only where
 * served; any other is answered "not supported", `ping` always answered), that its lists changed, and every
 * notification it sends, as sent.
 * @typedef {object} McpHandlers
 * @property {Record<string, (params: any, o: { signal: AbortSignal }) => Promise<any>>} [requests]
 * @property {(what: "tools" | "prompts" | "resources") => void} [listChanged]  told after its tools are listed again
 * @property {(name: string, identity: string, problem: string) => void} [signIn]  an established connection lost its sign-in
 * @property {(msg: any) => void} [notification]
 */
/**
 * What a call or a request is given. `timeoutMs`: its clock, which each progress the server sends winds back (the
 * server's `toolTimeoutSec` unless given); `onProgress`: the server's progress notifications for it; `maxBytes`: the
 * caller's budget for a call's text, its notice included, the rest thrown away (none: whole); `redact`: applied to the
 * server's text — a result's or an error's — before any cut; `raw`: the result as the server sent it, an error result
 * too — a dashboard's source reads its data (HarnessV4_Space_Plan S4a) —, else its text (or a `MediaResult`), an error
 * result thrown. `serve`: what this call serves of the server's own requests that belong to it (g-asks) — one its
 * answer's stream carries, or, where the wire says no such thing (stdio, the older SSE), one asked while it is the
 * only call waiting that serves that method; let go when the call ends. Any other goes to the connection's handlers,
 * which say in initialize what may be asked. `idle`: the clock of a call or request that has none (no `timeoutMs`, the
 * server no `toolTimeoutSec`): the most it may go without an answer or progress, the server asked for its progress so
 * it can wind it back, and the words its end says after its name (core/call-clock.js `unwatchedClock`).
 * @typedef {{ timeoutMs?: number, signal?: AbortSignal | null, onProgress?: ((p: any) => void) | null, maxBytes?: number, redact?: ((text: string) => string) | null, raw?: boolean, serve?: McpHandlers["requests"] | null, idle?: { ms: number, words: string } | null }} McpAsk
 */
/**
 * @typedef {object} McpConnection
 * @property {string} name @property {McpTool[]} tools  every tool it lists, in its order
 * @property {string} transport  "stdio", "http" or "sse"
 * @property {{ name?: string, version?: string } | null} serverInfo
 * @property {{ protocolVersion: string, capabilities: any, instructions: string }} [server]  what initialize said
 * @property {boolean} [more]  its pages of tools named one more that was not asked for (a page with none, one asked
 *   already, or past LIST_PAGES_MAX): the listing ended there
 * @property {(tool: string, args: any, o?: McpAsk) => Promise<any>} call
 * @property {() => Promise<void>} close
 * @property {() => boolean} alive
 * @property {() => Promise<McpTool[]>} [relist]  its tools asked for again, `tools` and `more` replaced: a dashboard's
 *   source asks at each read whether its tool still only reads (HarnessV4_Space_Plan S4a); a server's list_changed too
 * @property {boolean} [resources]  the server said it has resources (`capabilities.resources`): agent/mcp-resources.js
 *   lists and reads them
 * @property {boolean} [prompts]  the server said it has prompts
 * @property {(method: string, params: any, o?: McpAsk) => Promise<any>} [request]  one request of the server's, its
 *   result as sent: resources, prompts, completions
 * @property {(method: string, params?: any) => Promise<void>} [notify]  one notification to the server
 */

/**
 * A server's tools, page by page, every page; `more`: it named one more that was not asked for. A page that lists none,
 * a cursor asked for already, or LIST_PAGES_MAX pages end the listing: a server that keeps answering so would be asked
 * forever.
 * @param {(cursor: string | undefined) => Promise<any>} page  one `tools/list` page
 * @returns {Promise<{ list: any[], more: boolean }>}
 */
async function listedTools(page) {
  const list = [];
  const asked = new Set();
  /** @type {string | undefined} */
  let cursor;
  for (let pages = 0; ; pages++) {
    const p = await page(cursor);
    const tools = Array.isArray(p?.tools) ? p.tools : [];
    list.push(...tools);
    cursor = p?.nextCursor;
    if (!cursor || !tools.length || asked.has(cursor) || pages + 1 >= LIST_PAGES_MAX) break;
    asked.add(cursor);
  }
  return { list, more: !!cursor };
}

/** @param {string} name */
export const isMcpTool = (name) => typeof name === "string" && name.startsWith(MCP_TOOL_PREFIX);

/**
 * A tool's name of [A-Za-z0-9_-], 64 characters at most, anything else `_`: the name a Space calls it by (a routine's
 * acts, a watcher's), which Filament's own loop maps to the tool's own (agent/turn.js `mcpCalled`).
 * @param {string} server @param {string} tool
 */
export function toolNameFor(server, tool) {
  const clean = String(tool).replace(/[^A-Za-z0-9_-]/g, "_");
  return `${MCP_TOOL_PREFIX}${server}__${clean}`.slice(0, 64);
}

/**
 * By each tool's own name (mcp__<server>__<tool>), the name a Space calls it by (`toolNameFor`), where that name means
 * it: the first tool its server lists under it, as a Space finds one by it (app/space-tools.js `named`). A later tool
 * whose name is cleaned or cut to the same has none: one such name speaks for one tool.
 * @param {Iterable<{ name: string, server: string, tool: string }>} tools  as their servers list them
 * @returns {Map<string, string>}
 */
export function spaceNames(tools) {
  /** @type {Map<string, string>} */
  const out = new Map();
  const seen = new Set();
  for (const t of tools) {
    const called = toolNameFor(t.server, t.tool);
    if (!seen.has(called)) out.set(t.name, called);
    seen.add(called);
  }
  return out;
}

export class McpError extends Error {
  /** @param {string} message @param {{ code?: number, data?: any }} [o] */
  constructor(message, { code, data } = {}) {
    super(message);
    this.name = "McpError";
    this.code = code;
    this.data = data;
  }
}

/** The JSON-RPC messages a piece of JSON holds: one, a batch's each, or none where it is not JSON. @param {string} text */
const jsonMessages = (text) => {
  try {
    const j = JSON.parse(text);
    return Array.isArray(j) ? j : [j];
  } catch {
    return [];
  }
};

/**
 * The JSON-RPC messages in an HTTP answer: a JSON body, or an SSE stream's events, framed whichever line ending the
 * server writes.
 * @param {string} body @param {string} type
 */
export function messagesFromHttp(body, type) {
  if (/text\/event-stream/i.test(type)) {
    /** @type {any[]} */
    const out = [];
    const sse = eventStreamReader((e) => out.push(...jsonMessages(e.data)));
    sse.push(body);
    sse.end();
    return out;
  }
  const t = body.trim();
  return t ? jsonMessages(t) : [];
}

/**
 * An HTTP answer's body as text, held to `max` characters (core/lines.js `createBodyReader`): one past it is read no
 * further, its stream let go of — the answer is all it carries —, and `over` says how much of it came and its start.
 * A sign-in's documents are read through it too (mcp-oauth.js).
 * @param {Response} res @param {number} max
 * @returns {Promise<{ text: string, over: import("../../core/lines.js").Over | null }>}
 */
export async function bodyText(res, max) {
  if (!res.body) return { text: "", over: null };
  const body = createBodyReader(max);
  const reader = res.body.getReader();
  const text = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (body.push(text.decode(value, { stream: true }))) {
        void reader.cancel().catch(() => {});
        return { text: "", over: body.over };
      }
    }
    body.push(text.decode());
    return { text: body.text, over: body.over };
  } finally {
    reader.releaseLock();
  }
}

/**
 * The messages of an HTTP answer handed on as they come: an SSE stream's each as its event ends — a server's request
 * or progress in the middle of a call is heard while the call runs —, a JSON body's once it is whole. `seen`: each
 * event as it is dispatched, with the stream's reader (its `retry`) — a stream opened again resumes after the last
 * event whole, never after one it was cut in the middle of. `max`, `onOver`: the most characters an event of the stream
 * (core/event-stream.js), or a body that is none (`bodyText`), is held to, and what is told of each past it, dropped
 * unread, with its size in words.
 * @param {Response} res @param {(msg: any) => void} receive
 * @param {{ seen?: (e: { event: string, data: string, id: string }, sse: ReturnType<typeof eventStreamReader>) => void, max?: number,
 *   onOver?: (over: import("../../core/lines.js").Over & { event?: string, id?: string }, size: string) => void }} [o]
 */
async function readMessages(res, receive, { seen, max = LINE_MAX, onOver } = {}) {
  const type = res.headers.get("content-type") || "";
  if (!res.body) return;
  if (!/text\/event-stream/i.test(type)) {
    const { text, over } = await bodyText(res, max);
    if (over) onOver?.(over, bodyWords(max));
    else for (const m of messagesFromHttp(text, type)) receive(m);
    return;
  }
  /** @type {ReturnType<typeof eventStreamReader>} */
  const sse = eventStreamReader(
    (e) => {
      if (e.event === "message") for (const m of jsonMessages(e.data)) receive(m);
      seen?.(e, sse);
    },
    { max, onOver: (over) => onOver?.(over, overWords(over)) },
  );
  const reader = res.body.getReader();
  const text = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      sse.push(text.decode(value, { stream: true }));
    }
    sse.push(text.decode());
    sse.end();
  } finally {
    reader.releaseLock();
  }
}

/** What a message Filament sends is sent with: the request it carries, if any, and that request's way to be let go. @typedef {{ signal?: AbortSignal | null, request?: number | null, what?: string }} Sending */

/**
 * One JSON-RPC session with a server, over whichever wire carries it (`send`; what comes back goes to `receive`).
 * Requests carry their own ids and clocks; a progress notification for one winds its clock back and reaches its
 * `onProgress`; a stop cancels it at the server (notifications/cancelled). A request of the server's own is answered by
 * the handler of the request it belongs to (`serve`: the one whose stream carried it, else the oldest one waiting that
 * serves its method), whose clock holds while it waits, else the owner's handler for its method (`ping` always), "not
 * supported" where there is none. The request it belongs to ending lets it go, answered as its handler leaves it; the
 * server cancelling it lets it go unanswered, as MCP has it. A request whose clock runs out is cancelled at the server.
 * Its other notifications go to `heard`. `close` fails what still waits.
 * @param {{ name: string, send: (msg: any, o?: Sending) => Promise<void>, handlers: McpHandlers, heard: (msg: any) => void }} o
 */
function createSession({ name, send, handlers, heard }) {
  let nextId = 1;
  /**
   * @typedef {{ id: number, resolve: (v: any) => void, reject: (e: any) => void, timer: ReturnType<typeof setTimeout> | undefined, ms: number,
   *   what: string, late: string | null, onProgress: ((p: any) => void) | null, token: string | null, let: AbortController, unhook: () => void,
   *   serve: McpHandlers["requests"] | null, method: string, held: number }} Waiting  `held`: its own questions waiting;
   *   `late`: what its clock's end fails it with, where not that it did not answer in time
   */
  /** @type {Map<number, Waiting>} */
  const waiting = new Map();
  /** Each progress token, the request it is for. @type {Map<string, number>} */
  const tokens = new Map();
  /**
   * The server's own requests being answered, by their id, each its way to be let go and whether the server let it go
   * itself (`theirs`), which takes no answer.
   * @type {Map<string, { ctl: AbortController, theirs: boolean }>}
   */
  const serving = new Map();
  /** @type {Error | null} */
  let over = null;
  /** @param {number} id @param {(w: Waiting) => void} fn */
  const settle = (id, fn) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    clearTimeout(w.timer);
    if (w.token) tokens.delete(w.token);
    w.unhook();
    // What carries it is let go with it: a stream an HTTP answer still holds open.
    w.let.abort();
    fn(w);
  };
  /** @param {number} id @param {unknown} e */
  const fail = (id, e) => settle(id, (w) => w.reject(e));
  /** The server told a request of Filament's is let go, as MCP has it: one that heeds it stops the work too. @param {number} id @param {string} reason */
  const tellCancelled = (id, reason) => void send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason } }).catch(() => {});
  /**
   * Its clock started again — none while a question of its own waits on the person (`held`), who takes as long as they
   * take. One that runs out fails it, and the server is told, as of a stop (initialize aside, which MCP never cancels).
   * @param {Waiting} w
   */
  const arm = (w) => {
    clearTimeout(w.timer);
    w.timer = undefined;
    if (w.held > 0 || !Number.isFinite(w.ms)) return;
    w.timer = setTimeout(() => {
      fail(w.id, new McpError(w.late ?? `${w.what} did not answer within ${Math.round(w.ms / 1000)} s`));
      if (w.method !== "initialize") tellCancelled(w.id, "timed out");
    }, Math.max(0, w.ms));
  };
  /**
   * The request a server's request belongs to: the one whose stream carried it, or, where the wire says none, the one
   * waiting that serves its method — the oldest, where several do (stdio and the older SSE name none: two calls of one
   * server side by side, its question goes on the first one's card rather than to nobody).
   * @param {string} method @param {number | null} related @returns {Waiting | null}
   */
  const ownerOf = (method, related) => {
    if (related != null) return waiting.get(related) ?? null;
    return [...waiting.values()].find((w) => w.serve?.[method]) ?? null;
  };
  /** @param {any} msg @param {number | null} related */
  const serve = async (msg, related) => {
    const key = String(msg.id);
    /** @param {any} body */
    const answer = (body) => send({ jsonrpc: "2.0", id: msg.id, ...body }).catch(() => {});
    const found = ownerOf(String(msg.method), related);
    const owner = found?.serve?.[msg.method] ? found : null;
    const handler = owner?.serve?.[msg.method] || handlers.requests?.[msg.method] || (msg.method === "ping" ? async () => ({}) : null);
    if (!handler) return answer({ error: { code: -32601, message: `Filament's MCP client does not support ${msg.method}` } });
    const entry = { ctl: new AbortController(), theirs: false };
    serving.set(key, entry);
    // The request it belongs to ends: what it asked ends with it, answered as its handler leaves it (a question,
    // cancelled). While it waits, its request's clock does not run.
    const onEnded = () => entry.ctl.abort();
    if (owner) {
      owner.let.signal.addEventListener("abort", onEnded, { once: true });
      owner.held++;
      arm(owner);
    }
    try {
      const result = await handler(msg.params ?? {}, { signal: entry.ctl.signal });
      if (!entry.theirs) await answer({ result: result ?? {} });
    } catch (/** @type {any} */ e) {
      if (!entry.theirs) await answer({ error: { code: typeof e?.code === "number" ? e.code : -32603, message: String(e?.message || e) } });
    } finally {
      serving.delete(key);
      if (owner) {
        owner.let.signal.removeEventListener("abort", onEnded);
        owner.held--;
        if (waiting.has(owner.id)) arm(owner);
      }
    }
  };
  /**
   * A message from the server. `related`: the request of Filament's whose answer's stream carried it (streamable HTTP),
   * else null.
   * @param {any} msg @param {number | null} [related]
   */
  const receive = (msg, related = null) => {
    if (Array.isArray(msg)) {
      for (const m of msg) receive(m, related);
      return;
    }
    if (!msg || typeof msg !== "object") return;
    if (typeof msg.method === "string") {
      if (msg.id !== undefined && msg.id !== null) {
        void serve(msg, related);
        return;
      }
      const params = msg.params || {};
      if (msg.method === "notifications/progress") {
        const w = waiting.get(tokens.get(String(params.progressToken)) ?? -1);
        if (w) {
          arm(w);
          try {
            w.onProgress?.(params);
          } catch {}
        }
      } else if (msg.method === "notifications/cancelled") {
        const s = serving.get(String(params.requestId));
        if (s) {
          s.theirs = true;
          s.ctl.abort();
        }
      }
      heard(msg);
      return;
    }
    if (msg.id === undefined || msg.id === null) return;
    const id = Number(msg.id);
    if (msg.error) {
      // Only the HTTP transport can request sign-in. A peer's JSON-RPC data is its own.
      const data = msg.error.data;
      if (data && typeof data === "object" && Object.hasOwn(data, "signIn")) delete data.signIn;
      fail(id, new McpError(String(msg.error.message || "error"), { code: msg.error.code, data }));
    } else settle(id, (w) => w.resolve(msg.result));
  };
  return {
    receive,
    /** Whether request `id` still waits for its answer. @param {number} id */
    waits: (id) => waiting.has(id),
    /**
     * A message of the server's past what Filament reads of one — an event of its stream (core/event-stream.js), a line
     * of its stdout or an answer's body (core/lines.js) —, dropped unread, said by its ends (`overFields`) and `size`,
     * its size in words: a request of the server's own is refused, so it waits on nothing; the request of Filament's it
     * answered fails in words — the one its ends name, else, where they name neither id nor method, the one whose
     * answer carried it (`related`) — where it would wait for an answer that never comes; a notification is lost. → what
     * the log says of it.
     * @param {import("../../core/lines.js").Over & { event?: string }} over @param {number | null} related @param {string} size
     */
    dropped(over, related, size) {
      // Its name is the server's, as long as it made it: the log takes its start.
      if (over.event !== undefined && over.event !== "message") return `its event "${over.event.slice(0, 100)}" was ${size}: dropped unread`;
      const { id, method } = overFields(over);
      const named = typeof id === "number" || typeof id === "string";
      if (typeof method === "string") {
        if (!named) return `its ${method} notification was ${size}: dropped unread`;
        void send({ jsonrpc: "2.0", id, error: { code: -32000, message: `Filament dropped this ${method} request unread: it was ${size}` } }).catch(() => {});
        return `its ${method} request was ${size}: dropped unread, and refused`;
      }
      const w = waiting.get(named ? Number(id) : (related ?? -1));
      if (!w) return `an answer of its was ${size}: dropped unread`;
      fail(w.id, new McpError(`${w.what}: the server's answer was ${size}, so Filament dropped it unread`));
      return `its answer to ${w.method} was ${size}: dropped unread`;
    },
    /**
     * @param {string} method @param {any} params
     * @param {McpAsk & { what?: string, cancelled?: string, late?: string | null }} [o]  `what`: how a failure names it;
     *   `cancelled`: the words a stop fails it with; `late`: those its clock's end does, where not that it did not answer
     *   in time
     * @returns {Promise<any>}
     */
    request(method, params, { timeoutMs = MCP_NO_CLOCK, signal = null, onProgress = null, serve = null, what = `${name}: ${method}`, cancelled = "the request was cancelled", late = null } = {}) {
      if (over) return Promise.reject(over);
      // Stopped before it was sent: it is not sent (a listener added now would never hear the stop).
      if (signal?.aborted) return Promise.reject(new McpError(`${what} was cancelled before it was sent`));
      const id = nextId++;
      const token = onProgress ? `filament-${id}` : null;
      const sent = token ? { ...(params || {}), _meta: { ...(params?._meta || {}), progressToken: token } } : params;
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          fail(id, new McpError(cancelled));
          tellCancelled(id, "stopped");
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        /** @type {Waiting} */
        const w = { id, resolve, reject, timer: undefined, ms: timeoutMs, what, late, onProgress, token, let: new AbortController(), unhook: () => signal?.removeEventListener("abort", onAbort), serve, method, held: 0 };
        waiting.set(id, w);
        if (token) tokens.set(token, id);
        arm(w);
        send({ jsonrpc: "2.0", id, method, ...(sent !== undefined ? { params: sent } : {}) }, { signal: w.let.signal, request: id, what }).catch((e) => fail(id, e));
      });
    },
    /** @param {string} method @param {any} [params] */
    notify: (method, params) => send({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) }),
    /** Everything still waiting fails with `e`, and what the server asked of the owner is let go. @param {Error} e */
    close(e) {
      over ||= e;
      for (const id of [...waiting.keys()]) fail(id, e);
      for (const s of serving.values()) s.ctl.abort();
    },
  };
}

/**
 * What Filament says it can do in initialize: only what the owner serves. An owner that serves its roots says when
 * they change (`notify("notifications/roots/list_changed")`, g-asks).
 * @param {McpHandlers} h
 */
const capabilitiesOf = (h) => ({
  ...(h.requests?.["roots/list"] ? { roots: { listChanged: true } } : {}),
  ...(h.requests?.["sampling/createMessage"] ? { sampling: {} } : {}),
  ...(h.requests?.["elicitation/create"] ? { elicitation: {} } : {}),
});

/** Room a result's budget keeps for the notice that says it was cut. */
const NOTICE_ROOM = 200;
/**
 * An image part as `read` shows one (HarnessV3-Tools TL-D17): bytes that are a PNG, JPEG, GIF or WebP, up to the
 * same limit, become an image block; the line names it either way. Bytes that are none of the four stay named only.
 * @param {any} c
 * @returns {{ line: string, block?: any }}
 */
function mcpImage(c) {
  const bytes = Buffer.from(String(c.data ?? ""), "base64");
  const type = imageTypeOf(bytes);
  const said = c.mimeType || type || "";
  if (!type) return { line: `[image ${said}]` };
  if (bytes.length > IMAGE_MAX_BYTES) return { line: `[image ${said}, ${sizeWords(bytes.length)}: past the ${IMAGE_MAX_BYTES / 1048576} MB an image may have]` };
  return { line: `[image ${said}, shown below]`, block: imageBlock(type, bytes.toString("base64")) };
}

/**
 * The text of a tools/call result: its content's text parts joined, other parts named, its images beside the text as a
 * `MediaResult`; its structured content where it has no content — a server's content is what it means a model to
 * read, and MCP asks one that returns structured content to put the same JSON in a text part (the review of g-client:
 * a result's data after its words doubled every result of a server that writes its value both ways, as the Python
 * SDK's do, and moved a dashboard's outcome off its words). The whole result is a `raw` call's. An isError result is
 * thrown. `redact` is applied to the whole text first; past the caller's `maxBytes`, if any, it is then cut loudly
 * inside that budget — an error's text too, since it reaches the model the same way.
 * @param {any} result @param {number} maxBytes @param {((text: string) => string) | null} redact
 * @returns {string | MediaResult}
 */
function resultText(result, maxBytes, redact) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  /** @type {any[]} */
  const media = [];
  const lines = parts
    .map((/** @type {any} */ c) => {
      if (!c || typeof c !== "object") return "";
      if (c.type === "text") return String(c.text ?? "");
      if (c.type === "image") {
        const shown = mcpImage(c);
        if (shown.block) media.push(shown.block);
        return shown.line;
      }
      if (c.type === "audio") return `[audio ${c.mimeType || ""}]`;
      if (c.type === "resource") return `[resource ${c.resource?.uri || ""}]${c.resource?.text ? `\n${c.resource.text}` : ""}`;
      if (c.type === "resource_link") return `[resource ${c.uri || ""}${c.name ? ` — ${c.name}` : ""}]`;
      return `[${c.type || "content"}]`;
    })
    .filter(Boolean);
  const raw = lines.join("\n") || (result?.structuredContent !== undefined ? JSON.stringify(result.structuredContent) : "");
  const whole = redact ? redact(raw) : raw;
  const out = Number.isFinite(maxBytes) ? mcpCut(whole, maxBytes) : whole;
  if (result?.isError) throw new McpError(out || "the tool reported an error");
  return media.length ? new MediaResult(out, media) : out;
}

/**
 * A result's words cut loudly inside `maxBytes` where they are past it, as a caller that keeps nothing of the rest
 * takes them: the line says how much is not shown. @param {string} whole @param {number} maxBytes
 */
export function mcpCut(whole, maxBytes) {
  const limit = Math.max(NOTICE_ROOM * 5, Math.floor(maxBytes));
  if (Buffer.byteLength(whole) <= limit) return whole;
  const kept = headBytes(whole, limit - NOTICE_ROOM);
  return `${kept}\n…[Filament: ${(whole.length - kept.length).toLocaleString()} more characters of this MCP result are not shown; ask the tool for a narrower result]`;
}

/**
 * A `resources/read` result as the agent reads it (agent/mcp-resources.js): each content's text, an image beside it as
 * a tool's result has one, other bytes named — several contents each under its address — redacted and cut to
 * `maxBytes` as a tool's result is.
 * @param {any} result @param {number} maxBytes @param {((text: string) => string) | null} redact
 * @returns {string | MediaResult}
 */
export function resourceResultText(result, maxBytes, redact) {
  const contents = Array.isArray(result?.contents) ? result.contents : [];
  const several = contents.length > 1;
  const content = contents.flatMap((/** @type {any} */ c) => {
    const head = several ? [{ type: "text", text: `[${c?.uri || "resource"}${c?.mimeType ? ` (${c.mimeType})` : ""}]` }] : [];
    if (typeof c?.text === "string") return [...head, { type: "text", text: c.text }];
    if (typeof c?.blob === "string" && /^image\//i.test(String(c.mimeType || ""))) return [...head, { type: "image", data: c.blob, mimeType: c.mimeType }];
    const bytes = typeof c?.blob === "string" ? Buffer.from(c.blob, "base64").length : 0;
    return [...head, { type: "text", text: `[${c?.mimeType || "binary"} content of ${c?.uri || "the resource"}, ${sizeWords(bytes)}: not text, so not shown]` }];
  });
  return resultText({ content: content.length ? content : [{ type: "text", text: "(the resource is empty)" }] }, maxBytes, redact);
}

/**
 * A failed call's error with the session's redaction over its words: the server's own message (an unknown tool, a
 * failure it describes) is outside text like a result.
 * @param {any} e @param {((text: string) => string) | null} redact
 */
const redactedError = (e, redact) => {
  if (redact && e instanceof Error) e.message = redact(e.message);
  return e;
};

/**
 * The server's tools, every one, each with its whole description and as it listed it (`raw`), by the name the loop
 * offers it by. @param {string} server @param {any[]} list @returns {McpTool[]}
 */
function toolsFrom(server, list) {
  /** @type {McpTool[]} */
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    if (!t || typeof t.name !== "string" || !t.name) continue;
    const schema = t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} };
    out.push({
      name: toolNameFor(server, t.name),
      description: String(t.description || t.title || t.name),
      input_schema: schema.type ? schema : { type: "object", ...schema },
      server,
      tool: t.name,
      readOnly: t.annotations?.readOnlyHint === true,
      raw: t,
    });
  }
  return out;
}

/**
 * What a wire is to a connection: its transport's name, how a message goes (a request's answer goes to the session as
 * it comes), whether it still carries anything, the version it speaks once initialize agreed one, what to do once the
 * session is up, and its end.
 * @typedef {{ transport: string, send: (msg: any, o?: Sending) => Promise<void>, alive: () => boolean, agreed?: (version: string) => void,
 *   started?: (capabilities: any) => void, close: () => Promise<void> }} Wire
 */

/**
 * A connection over `wire`: initialize with what the owner serves, the initialized note, every page of the tools, and
 * the connection as the loop uses it. For an owner that hears of a change (`handlers.listChanged`), its tools'
 * list_changed lists them again before the owner is told; one that does not keeps them as first listed, as a turn's
 * pool always did — a chat's request carries the tools it was offered until the connection is made anew, and g-native
 * says when a change may reach it. Its log lines go to Filament's log, redacted.
 * @param {McpSpec} spec @param {Wire} wire @param {ReturnType<typeof createSession>} session
 * @param {{ timeoutMs: number, log: (level: string, msg: string) => void, handlers: McpHandlers, heard: { on: (msg: any) => void } }} o
 * @returns {Promise<McpConnection>}
 */
async function opened(spec, wire, session, { timeoutMs, log, handlers, heard }) {
  const toolMs = Number(spec.toolTimeoutSec) > 0 ? Number(spec.toolTimeoutSec) * 1000 : MCP_NO_CLOCK;
  /**
   * The clock a call or request runs under, named `what`: its own or the server's (`ms`), else the caller's `idle`, whose
   * end says its words and whose server is asked for progress, which winds it back.
   * @param {number} ms @param {McpAsk["idle"]} idle @param {McpAsk["onProgress"]} onProgress @param {string} what
   */
  const clocked = (ms, idle, onProgress, what) =>
    !Number.isFinite(ms) && idle && Number.isFinite(idle.ms) && idle.ms > 0
      ? { timeoutMs: idle.ms, late: `${what} ${idle.words}`, onProgress: onProgress || (() => {}) }
      : { timeoutMs: ms, late: null, onProgress };
  /** @type {McpConnection | null} */
  let conn = null;
  /** Its tools changed before they were first listed whole: listed again once the connection is up. */
  let changedEarly = false;
  const relisted = () =>
    void conn?.relist?.().then(
      () => handlers.listChanged?.("tools"),
      (e) => log("warn", `mcp ${spec.name}: its tools changed and could not be listed again (${e?.message || e})`),
    );
  // Heard from the first message on: a server's log lines as it starts reach the owner too.
  heard.on = (msg) => {
    if (msg.method === "notifications/message") {
      const p = msg.params || {};
      const level = String(p.level || "info");
      const said = typeof p.data === "string" ? p.data : JSON.stringify(p.data);
      log(/^(error|critical|alert|emergency)$/.test(level) ? "warn" : "debug", redactSecrets(`mcp ${spec.name}${p.logger ? ` (${p.logger})` : ""}: ${level}: ${String(said).slice(0, 500)}`));
    }
    const changed = /^notifications\/(tools|prompts|resources)\/list_changed$/.exec(String(msg.method))?.[1];
    if (changed === "tools" && handlers.listChanged) {
      if (conn) relisted();
      else changedEarly = true;
    } else if (changed === "prompts" || changed === "resources") handlers.listChanged?.(changed);
    try {
      handlers.notification?.(msg);
    } catch {}
  };
  const init = await session.request("initialize", { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: capabilitiesOf(handlers), clientInfo: CLIENT_INFO }, { timeoutMs, what: `${spec.name}: initialize` });
  const version = String(init?.protocolVersion || MCP_PROTOCOL_VERSION);
  wire.agreed?.(version);
  // A server that refuses the note, or is slow to take it, is still asked for its tools.
  await session.notify("notifications/initialized").catch((e) => log("debug", `mcp ${spec.name}: notifications/initialized: ${e?.message || e}`));
  const capabilities = init?.capabilities && typeof init.capabilities === "object" ? init.capabilities : {};
  const page = (/** @type {string | undefined} */ cursor) => session.request("tools/list", cursor ? { cursor } : {}, { timeoutMs, what: `${spec.name}: tools/list` });
  // The tools its place turned off (`toolsOff`): left out of every listing, and never called.
  const off = new Set(Array.isArray(spec.toolsOff) ? spec.toolsOff.map(String) : []);
  /** A server that says it has no tools, and refuses their list, has none. */
  const listed = () =>
    listedTools(page)
      .catch((e) => {
        if (!capabilities.tools && e instanceof McpError && e.code === -32601) return { list: [], more: false };
        throw e;
      })
      .then((l) => (off.size ? { list: l.list.filter((t) => !off.has(String(t?.name))), more: l.more } : l));
  const first = await listed();
  /** Each listing asked again, counted: one that ends after a newer one began is not kept. */
  let relists = 0;
  /** @type {McpConnection} */
  const made = {
    name: spec.name,
    transport: wire.transport,
    serverInfo: init?.serverInfo || null,
    server: { protocolVersion: version, capabilities, instructions: typeof init?.instructions === "string" ? init.instructions : "" },
    tools: toolsFrom(spec.name, first.list),
    more: first.more,
    resources: !!capabilities.resources,
    prompts: !!capabilities.prompts,
    alive: wire.alive,
    request: (method, params, { timeoutMs: ms = toolMs, signal = null, onProgress = null, serve = null, idle = null } = {}) =>
      session.request(method, params, { ...clocked(ms, idle, onProgress, `${spec.name}: ${method}`), signal, serve }),
    notify: (method, params) => session.notify(method, params),
    async relist() {
      const mine = ++relists;
      const again = await listed();
      if (mine === relists) {
        made.tools = toolsFrom(spec.name, again.list);
        made.more = again.more;
      }
      return made.tools;
    },
    async call(tool, args, { timeoutMs: ms = toolMs, signal = null, onProgress = null, maxBytes = Infinity, redact = null, raw = false, serve = null, idle = null } = {}) {
      if (off.has(tool)) throw new McpError(`${spec.name}'s tool ${tool} is turned off where Filament connects it (its toolsOff)`, { code: -32602 });
      const what = `${spec.name}: ${tool}`;
      const answer = await session
        .request("tools/call", { name: tool, arguments: args && typeof args === "object" ? args : {} }, { ...clocked(ms, idle, onProgress, what), signal, serve, what, cancelled: "the call was cancelled" })
        .catch((e) => Promise.reject(redactedError(e, redact)));
      return raw ? answer : resultText(answer, maxBytes, redact);
    },
    close: wire.close,
  };
  conn = made;
  if (changedEarly) relisted();
  wire.started?.(capabilities);
  return made;
}

/**
 * Connect over stdio: spawn, then the session over its lines, each held to `lineMax` (core/lines.js): one past it is
 * dropped unread, said in the log, and what waited on it told (`session.dropped`); the next line reads.
 * @param {McpSpec} spec @param {{ cwd: string, timeoutMs: number, log: (level: string, msg: string) => void, handlers: McpHandlers, env?: Record<string, string | undefined> | null, signal?: AbortSignal | null, lineMax?: number }} o
 * @returns {Promise<McpConnection>}
 */
async function connectStdio(spec, { cwd, timeoutMs, log, handlers, env: base = null, signal = null, lineMax = LINE_MAX }) {
  if (signal?.aborted) throw new McpError(`MCP server ${spec.name} was let go of as it started`);
  const env = withEnv(base || safeEnv(), spec.env);
  const isWin = process.platform === "win32";
  const where = spec.cwd || cwd || process.cwd();
  // Found as a shell finds it, on the server's own PATH: `npx` is npx.cmd on Windows, run through cmd.exe (TL-D22).
  const run = programSpawn(String(spec.command), Array.isArray(spec.args) ? spec.args.map(String) : [], { cwd: where, env });
  const proc = spawn(run.file, run.args, {
    cwd: where,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    windowsVerbatimArguments: run.verbatim,
  });
  let exited = false;
  let exitNote = "";
  /** @type {string | null} */
  let stderrTail = "";
  /** Settles when the server's own process has exited, or could not start. */
  const ended = new Promise((resolve) => {
    proc.once("exit", resolve);
    proc.once("error", resolve);
  });
  /** @param {any} msg */
  const write = (msg) =>
    new Promise((resolve, reject) => {
      if (exited || !proc.stdin || proc.stdin.destroyed) return reject(new McpError(`MCP server ${spec.name} ${exitNote || "is not running"}`));
      proc.stdin.write(`${JSON.stringify(msg)}\n`, (e) => (e ? reject(new McpError(`MCP server ${spec.name}: ${e.message}`)) : resolve(undefined)));
    });
  const heard = { on: (/** @type {any} */ _msg) => {} };
  const session = createSession({ name: spec.name, send: write, handlers, heard: (msg) => heard.on(msg) });
  proc.stderr?.setEncoding("utf8");
  proc.stderr?.on("data", (d) => {
    if (stderrTail !== null) stderrTail = (stderrTail + d).slice(-2000);
  });
  // Keep stderr on the low-level error alone. It can contain arguments, paths and environment values.
  const output = { get output() { return stderrTail?.trim(); } };
  proc.on("error", (e) => {
    exited = true;
    exitNote = /** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT" ? "could not start (spawn ENOENT)" : "could not start (spawn failed)";
    session.close(new McpError(`MCP server ${spec.name} ${exitNote}`, { data: output }));
  });
  proc.on("exit", (code, sig) => {
    exited = true;
    exitNote = `exited (${sig || `code ${code}`})`;
    session.close(new McpError(`MCP server ${spec.name} ${exitNote}`, { data: output }));
  });
  /** Its stdout is read until the connection closes: what comes after is nobody's. */
  let reading = true;
  /** @param {string} line */
  const onLine = (line) => {
    const s = line.trim();
    if (s.startsWith("{") || s.startsWith("[")) for (const m of jsonMessages(s)) session.receive(m);
  };
  const lines = createLineReader(onLine, { max: lineMax, onOver: (over) => log("warn", `mcp ${spec.name}: ${session.dropped(over, null, lineWords(over, lineMax))}`) });
  if (proc.stdout) {
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (/** @type {string} */ c) => void (reading && lines.push(c)));
    // A last line with no newline after it is read at the end, as one past the most it ended inside is told.
    proc.stdout.on("end", () => void (reading && onLine(lines.end())));
  }
  /**
   * Stop the server with what it started, and settle when that is gone — never later than MCP_CLOSE_WAIT_MS. On
   * Windows the tree is taken first, while the server still runs: its children are found through it (kill-tree.js),
   * and a server that left on its stdin's end left its own children behind, holding the folder they ran in.
   * What the tree's end did is read: one that failed, or could not start, leaves the server to a direct kill, said in
   * the log — a server the pool believes gone must not keep running, nor hold its pipes open. Elsewhere the server's
   * stdin ends and it is sent SIGTERM; the close settles on its exit.
   */
  const kill = () => {
    if (exited) return Promise.resolve();
    const bounded = (/** @type {Promise<unknown>} */ p) => Promise.race([p, new Promise((r) => setTimeout(r, MCP_CLOSE_WAIT_MS).unref())]);
    if (isWin && proc.pid) {
      const killed = killTree(proc, { warn: (what) => log("warn", `mcp ${spec.name}: ${what}; killing the server directly`) });
      return bounded(Promise.all([killed, ended]));
    }
    try {
      proc.stdin?.end();
      proc.kill("SIGTERM");
    } catch {}
    return bounded(ended);
  };
  /** @type {Wire} */
  const wire = {
    transport: "stdio",
    send: write,
    started: () => { stderrTail = null; },
    alive: () => !exited,
    async close() {
      await kill();
      reading = false;
    },
  };
  // Let go of as it starts: its handshake ends at once, and the connect fails once the server has gone.
  const onAbort = () => session.close(new McpError(`MCP server ${spec.name} was let go of as it started`));
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await opened(spec, wire, session, { timeoutMs, log, handlers, heard });
  } catch (e) {
    if (signal?.aborted) await kill();
    else void kill();
    reading = false;
    throw e instanceof McpError ? e : new McpError(`MCP server ${spec.name}: ${/** @type {any} */ (e)?.message || e}`);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    log("debug", `mcp ${spec.name}: stdio ${exited ? exitNote : "connected"}`);
  }
}

/**
 * Filament's sign-ins as the client meets them (HarnessV4_Settings_Plan HS-7, HS-D88): the Authorization header for a
 * request, asked for each time — null where there is no sign-in, or the server carries its own header — and what to
 * do when the server answers 401 with a Bearer challenge: a renewal, or why there is none — `asks` where Filament holds
 * no sign-in for it (its row then offers one, HS-D83), the words where the sign-in ended (`ended`) or could not be
 * renewed just now (no `ended`: a renewal later may still go through).
 * `account`: the account the server's place picks, "" for main (HarnessV4_Space_Plan S4b).
 * @typedef {{ header: (url: string, headers: Record<string, string> | undefined, account?: string) => Promise<string | null>,
 *   grant?: (url: string, account?: string) => number,
 *   current?: (url: string, headers: Record<string, string> | undefined, account?: string) => string | null,
 *   rejected?: (url: string, account: string, bearer: string) => void,
 *   prepare?: (url: string, headers: Record<string, string> | undefined, account?: string) => Promise<{ token: string | null, renewed?: boolean, words?: string, ended?: boolean }>,
 *   renew: (url: string, headers: Record<string, string> | undefined, account?: string) => Promise<{ ok: boolean, words?: string, asks?: boolean, ended?: boolean }> }} McpAuth
 */

/**
 * Headers by their names in lower case, one each: of two of one name in any case, the later set's stands (the review of
 * 11-07: a configured header named in another case went beside the client's own, both sent).
 * @param {...(Record<string, string> | null | undefined)} sets @returns {Record<string, string>}
 */
const oneEach = (...sets) => {
  /** @type {Record<string, string>} */
  const out = {};
  for (const s of sets) for (const [k, v] of Object.entries(s || {})) out[k.toLowerCase()] = v;
  return out;
};

/**
 * A server reached over HTTP as Filament's sign-ins meet it: each exchange with the spec's headers — MCP's own in place
 * of one of theirs of the same name — and the sign-in's
 * token where Filament holds one (the server's own Authorization header goes as written); a 401 renews the sign-in once
 * and asks again (HC-147), and a server that asks for a sign-in Filament does not hold says so (HC-142) — `lost` is
 * told, as a connection whose sign-in is gone is not used again: the next turn connects anew and says why it cannot. A
 * renewal that failed just now (its sign-in not ended) fails that exchange alone, in words: the next asks again.
 * `renew: false` (a stream of the server's own, which no call waits on) gives up at a 401 without a renewal.
 * @param {McpSpec} spec @param {{ fetchImpl: typeof fetch, auth: McpAuth | null, lost: (problem: string) => void }} o
 */
function signedFetch(spec, { fetchImpl, auth, lost }) {
  const url = String(spec.url);
  const host = new URL(url).host;
  const own = ownAuthorization(spec.headers);
  return {
    host,
    /**
     * @param {string} target @param {RequestInit & { headers: Record<string, string> }} init @param {string} what
     * @param {Record<string, string>} [extra]  headers the server's session adds, under the spec's own
     * @param {{ renew?: boolean }} [o]
     * @returns {Promise<Response>}
     */
    async fetch(target, init, what, extra = {}, { renew = true } = {}) {
      for (let renewed = false; ; renewed = true) {
        const prepared = !own && auth?.prepare ? await auth.prepare(url, spec.headers, spec.account || "") : null;
        if (prepared?.ended) {
          const words = prepared.words || `${host} needs you to sign in`;
          lost(words);
          throw new McpError(`${what}: ${words}`, { data: { signIn: true, words } });
        }
        if (prepared?.words) throw new McpError(`${what}: ${prepared.words}`);
        if (prepared?.renewed) renewed = true;
        const bearer = prepared ? (prepared.token ? `Bearer ${prepared.token}` : null) : auth && !own ? await auth.header(url, spec.headers, spec.account || "") : null;
        /** @type {Response} */
        let res;
        try {
          res = await fetchImpl(target, { ...init, headers: oneEach(spec.headers, init.headers, extra, bearer ? { authorization: bearer } : null) });
        } catch (/** @type {any} */ e) {
          if (init.signal?.aborted) throw new McpError(`${what} was let go`);
          if (e?.redirect) throw new McpError(`${what}: ${e.message}`, { data: { redirect: true } });
          throw new McpError(`${what}: ${host} could not be reached (${e?.cause?.code || e?.message || "network error"})`);
        }
        if (res.status === 401 && !own && (bearer || bearerChallenge(res.headers.get("www-authenticate")))) {
          await res.body?.cancel().catch(() => {});
          if (!renew) throw new McpError(`${what}: HTTP 401`, { data: { signIn: true } });
          // A token newer than the one sent — another request renewed it meanwhile — goes first: a second renewal would
          // spend a refresh token the first one already used.
          if (bearer && !renewed && auth) {
            const now = auth.current ? auth.current(url, spec.headers, spec.account) : await auth.header(url, spec.headers, spec.account || "");
            if (now && now !== bearer) continue;
          }
          /** @type {{ ok: boolean, words?: string, asks?: boolean, ended?: boolean }} */
          const r = !auth ? { ok: false, asks: true } : renewed ? { ok: false, ended: true, words: `${host} refused its renewed sign-in: sign in again in Library › Plugins & Connectors` } : await auth.renew(url, spec.headers, spec.account || "");
          if (r.ok) continue;
          if (r.words && !r.asks && !r.ended) throw new McpError(`${what}: ${r.words}`, { data: { status: 401, words: r.words } });
          if (renewed && bearer) auth?.rejected?.(url, spec.account || "", bearer);
          lost(r.words || `${host} needs you to sign in`);
          if (r.asks || !r.words) throw new McpError(`${what}: ${host} needs you to sign in (Library › Plugins & Connectors › Sign in)`, { data: { signIn: true } });
          throw new McpError(`${what}: ${r.words}`, { data: { signIn: true, words: r.words } });
        }
        return res;
      }
    },
  };
}

/**
 * The most characters of a failure's body read (`httpFailure`): its head says what failed — a JSON-RPC error whole,
 * its data with it —, and the rest is left unread.
 */
export const MCP_FAILURE_HEAD = 64 * 1024;

/**
 * An HTTP failure in words, with the JSON-RPC error's code where the body has one: "method not found" behind a 4xx is
 * still that. Its body is read to `MCP_FAILURE_HEAD` at most, past it by its start alone. `data`: its status, and what
 * the caller adds — the method of the message it refused.
 * @param {Response} res @param {string} what @param {Record<string, any>} [more]
 */
async function httpFailure(res, what, more = {}) {
  const head = await bodyText(res, MCP_FAILURE_HEAD).catch(() => ({ text: "", over: null }));
  const body = head.over ? head.over.start : head.text;
  const err = messagesFromHttp(body, res.headers.get("content-type") || "").find((m) => m?.error)?.error;
  return new McpError(`${what}: HTTP ${res.status}${err?.message ? ` — ${err.message}` : body.trim() ? ` — ${body.trim().slice(0, 200)}` : ""}`, { ...(typeof err?.code === "number" ? { code: err.code } : {}), data: { status: res.status, ...more } });
}

/** A wait that a let-go ends early. @param {number} ms @param {AbortSignal} signal */
const pause = (ms, signal) =>
  new Promise((done) => {
    const stop = () => {
      clearTimeout(timer);
      done(undefined);
    };
    // Its listener goes with it: a stream opened again for hours adds none that stay.
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      done(undefined);
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });

/** The least a server's own stream waits before it is opened again, whatever `retry` it names. */
const LISTEN_WAIT_MIN_MS = 1_000;

/**
 * Connect over streamable HTTP: each message one POST, the server's session id from initialize echoed on each after it
 * with the protocol version agreed; an answer as JSON, or as an SSE stream read as it comes — a server's progress, log
 * line or question of its own in the middle of a call is heard while the call runs. A server that says it pushes (a
 * list that changes, subscriptions, logging), or that Filament said it answers (its roots, a question), gets a stream
 * of its own over GET, opened again with the last event's id where it ends; one that offers none answers the GET 405.
 * DELETE on close ends the server's session. An event of either stream past `eventMax`, or a JSON answer, is dropped
 * unread, said in the log, and what waited on it told (`session.dropped`).
 * @param {McpSpec} spec
 * @param {{ timeoutMs: number, log: (level: string, msg: string) => void, fetchImpl: typeof fetch, auth: McpAuth | null, handlers: McpHandlers, eventMax?: number }} o
 * @returns {Promise<McpConnection>}
 */
async function connectHttp(spec, { timeoutMs, log, fetchImpl, auth, handlers, eventMax }) {
  const url = String(spec.url);
  let sessionId = "";
  let version = MCP_PROTOCOL_VERSION;
  let closed = false;
  let lost = false;
  const http = signedFetch(spec, { fetchImpl, auth, lost(problem) {
    lost = true;
    handlers.signIn?.(spec.name, reachKey(spec, auth), problem);
  } });
  const listening = new AbortController();
  /** @returns {Record<string, string>} */
  const sessionHeader = () => (sessionId ? { "mcp-session-id": sessionId } : {});
  const heard = { on: (/** @type {any} */ _msg) => {} };
  /** @type {ReturnType<typeof createSession>} */
  let session;
  /** @param {any} msg @param {Sending} [o] */
  const send = async (msg, { signal = null, request = null, what = `${spec.name}: ${msg.method || "answer"}` } = {}) => {
    const res = await http.fetch(
      url,
      { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": version }, body: JSON.stringify(msg), signal: signal || AbortSignal.timeout(SEND_MS) },
      what,
      sessionHeader(),
    );
    const sid = res.headers.get("mcp-session-id");
    if (sid) sessionId = sid;
    if (res.status === 404 && sessionId && msg.method !== "initialize") {
      // The server ended its session: the connection is not used again, and the next turn connects anew.
      lost = true;
      throw await httpFailure(res, `${what} (the server ended its session)`);
    }
    if (res.status >= 400) throw await httpFailure(res, what, { method: msg.method });
    // What its answer's stream carries belongs to its request: a question the server asks in the middle of a call.
    await readMessages(res, (m) => session.receive(m, request), { max: eventMax, onOver: (over, size) => log("warn", `mcp ${spec.name}: ${session.dropped(over, request, size)}`) });
    if (request != null && session.waits(request)) throw new McpError(`${what}: the server answered without a result for request ${request}`);
  };
  session = createSession({ name: spec.name, send, handlers, heard: (msg) => heard.on(msg) });
  /** The server's own stream, open while the connection is, opened again after it ends; none where it offers none. */
  const listen = async () => {
    let lastId = "";
    let wait = LISTEN_WAIT_MIN_MS;
    while (!closed && !lost) {
      /** @type {Response} */
      let res;
      try {
        res = await http.fetch(url, { method: "GET", headers: { accept: "text/event-stream", "mcp-protocol-version": version, ...(lastId ? { "last-event-id": lastId } : {}) }, signal: listening.signal }, `${spec.name}: its stream`, sessionHeader(), { renew: false });
      } catch {
        return;
      }
      if (res.status !== 200 || !/text\/event-stream/i.test(res.headers.get("content-type") || "")) {
        await res.body?.cancel().catch(() => {});
        return;
      }
      let heardAny = false;
      try {
        await readMessages(res, (m) => ((heardAny = true), session.receive(m)), {
          // The last event dispatched whole: an id the server cleared is cleared here too (SSE's own rule).
          seen: (e, sse) => {
            lastId = e.id;
            if (sse.retry) wait = Math.max(LISTEN_WAIT_MIN_MS, sse.retry);
          },
          max: eventMax,
          // One dropped whole is passed too: asked for again, it would only be dropped again.
          onOver: (over, size) => {
            lastId = over.id ?? lastId;
            log("warn", `mcp ${spec.name}: ${session.dropped(over, null, size)}`);
          },
        });
      } catch {}
      if (closed || lost) return;
      // A stream that ends at once, again and again, is opened less often.
      wait = heardAny ? wait : Math.min(LISTEN_WAIT_MAX_MS, wait * 2);
      await pause(wait, listening.signal);
    }
  };
  /** @type {Wire} */
  const wire = {
    transport: "http",
    send,
    alive: () => !closed && !lost,
    agreed: (v) => void (version = v),
    started: (capabilities) => {
      const pushes = !!(capabilities.tools?.listChanged || capabilities.prompts?.listChanged || capabilities.resources?.listChanged || capabilities.resources?.subscribe || capabilities.logging);
      // A server Filament said it answers (its roots, a question) may ask outside any call — its roots again, once told
      // they changed —, which only the GET stream carries.
      const asks = Object.keys(handlers.requests || {}).length > 0;
      if (pushes || asks) void listen();
    },
    async close() {
      if (closed && !sessionId) return;
      closed = true;
      listening.abort();
      session.close(new McpError(`MCP server ${spec.name} was closed`));
      if (!sessionId) return;
      const ending = sessionId;
      sessionId = "";
      try {
        const bearer = auth && !ownAuthorization(spec.headers) ? await auth.header(url, spec.headers, spec.account || "") : null;
        // Bounded: a close waits for it, and the pool's close for the close.
        await fetchImpl(url, { method: "DELETE", headers: { "mcp-session-id": ending, "mcp-protocol-version": version, ...(spec.headers || {}), ...(bearer ? { authorization: bearer } : {}) }, signal: AbortSignal.timeout(MCP_CLOSE_WAIT_MS) });
      } catch {}
    },
  };
  try {
    const conn = await opened(spec, wire, session, { timeoutMs, log, handlers, heard });
    log("debug", `mcp ${spec.name}: http connected${sessionId ? " (session)" : ""}`);
    return conn;
  } catch (e) {
    // The session the server gave it, if any, is ended: a connect that failed past initialize leaves none behind.
    session.close(e instanceof Error ? e : new McpError(String(e)));
    await wire.close();
    throw e;
  }
}

/**
 * Connect over the older HTTP+SSE transport (MCP 2024-11-05): a stream over GET whose first event (`endpoint`) names
 * where messages are POSTed — on the server's own origin only —, every answer and message of the server's on that
 * stream. Its end ends the connection. An event of it past `eventMax` is dropped unread, said in the log, and what
 * waited on it told (`session.dropped`).
 * @param {McpSpec} spec
 * @param {{ timeoutMs: number, log: (level: string, msg: string) => void, fetchImpl: typeof fetch, auth: McpAuth | null, handlers: McpHandlers, eventMax?: number }} o
 * @returns {Promise<McpConnection>}
 */
async function connectSse(spec, { timeoutMs, log, fetchImpl, auth, handlers, eventMax }) {
  const url = String(spec.url);
  let closed = false;
  let lost = false;
  let open = false;
  /** The HTTP status its stream was answered with, once it was. */
  let streamed = 0;
  const http = signedFetch(spec, { fetchImpl, auth, lost(problem) {
    lost = true;
    handlers.signIn?.(spec.name, reachKey(spec, auth), problem);
  } });
  const streaming = new AbortController();
  const heard = { on: (/** @type {any} */ _msg) => {} };
  /** @type {string} */
  let endpoint = "";
  /** @type {(e?: Error) => void} */
  let told = () => {};
  const named = new Promise((resolve, reject) => {
    told = (e) => (e ? reject(e) : resolve(undefined));
  });
  /** @param {any} msg @param {Sending} [o] */
  const send = async (msg, { signal = null, what = `${spec.name}: ${msg.method || "answer"}` } = {}) => {
    const res = await http.fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(msg), signal: signal || AbortSignal.timeout(SEND_MS) }, what);
    if (res.status >= 400) throw await httpFailure(res, what, { method: msg.method });
    // Its answer comes on the stream; what the POST says back is only that it was taken.
    await res.body?.cancel().catch(() => {});
  };
  const session = createSession({ name: spec.name, send, handlers, heard: (msg) => heard.on(msg) });
  /** @type {Wire} */
  const wire = {
    transport: "sse",
    send,
    alive: () => !closed && !lost && open,
    async close() {
      closed = true;
      streaming.abort();
      session.close(new McpError(`MCP server ${spec.name} was closed`));
    },
  };
  const what = `${spec.name}: initialize`;
  // Its time to start runs from its stream's request: a server that takes the connection and sends nothing is let go
  // at it, as one that never answers initialize is.
  let late = false;
  const clock = Number.isFinite(timeoutMs)
    ? setTimeout(() => {
        late = true;
        streaming.abort();
      }, timeoutMs)
    : null;
  /** The stream read as it comes, every message on it to the session; its end ends the connection. @param {ReadableStream<Uint8Array>} body */
  const read = async (body) => {
    const sse = eventStreamReader(
      (e) => {
        if (e.event === "endpoint" && !endpoint) {
          try {
            const at = new URL(e.data.trim(), url);
            if (at.origin !== new URL(url).origin) return told(new McpError(`${what}: ${http.host} named somewhere else to send to (${at.origin})`));
            endpoint = at.href;
            told();
          } catch {
            told(new McpError(`${what}: ${http.host} named no address to send to`));
          }
        } else if (e.event === "message") for (const m of jsonMessages(e.data)) session.receive(m);
      },
      { max: eventMax, onOver: (over) => log("warn", `mcp ${spec.name}: ${session.dropped(over, null, overWords(over))}`) },
    );
    try {
      const reader = body.getReader();
      const text = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        sse.push(text.decode(value, { stream: true }));
      }
      sse.end();
    } catch {}
    open = false;
    const gone = new McpError(`MCP server ${spec.name}: ${closed ? "was closed" : "its stream ended"}`);
    told(gone);
    session.close(gone);
  };
  try {
    const res = await http.fetch(url, { method: "GET", headers: { accept: "text/event-stream" }, signal: streaming.signal }, what);
    if (res.status >= 400) throw await httpFailure(res, what, { stream: true });
    if (!res.body || !/text\/event-stream/i.test(res.headers.get("content-type") || "")) {
      await res.body?.cancel().catch(() => {});
      throw new McpError(`${what}: ${http.host} answered its stream's request with ${res.headers.get("content-type") || "no type"}, not an SSE stream`, { data: { status: res.status, stream: true } });
    }
    open = true;
    streamed = res.status;
    void read(res.body);
    await named;
    if (clock) clearTimeout(clock);
    const conn = await opened(spec, wire, session, { timeoutMs, log, handlers, heard });
    log("debug", `mcp ${spec.name}: sse connected`);
    return conn;
  } catch (/** @type {any} */ e) {
    if (clock) clearTimeout(clock);
    await wire.close();
    // A stream that named no address in time is a streamable HTTP server's own stream as likely as a slow SSE server's.
    const secs = Math.round(timeoutMs / 1000);
    if (late && !endpoint && streamed) throw new McpError(`${what}: ${http.host} opened its stream but named no address to send to within ${secs} s`, { data: { status: streamed, stream: true } });
    if (late && !endpoint) throw new McpError(`${what} did not answer within ${secs} s`);
    // Past the address it named, it is an SSE server: its own words stand (connectMcp's fallback keeps them).
    if (endpoint && e instanceof McpError) e.data = { ...(e.data || {}), reached: true };
    throw e;
  }
}

/** Node's fetch with no clock of its own on a reply's head or between its chunks: an MCP call waits as the server takes. @type {typeof fetch} */
const mcpFetch = (url, init) => fetch(url, withoutLimits(init || {}));
/** The most redirects a request to a server follows, each a 307 or 308 to its own origin (one that answers `/mcp` at `/mcp/`). */
const SAME_SERVER_REDIRECTS = 3;
/**
 * A server's fetch that follows its own redirects alone: a 307 or 308 to its own origin, its method and body kept, at
 * most SAME_SERVER_REDIRECTS; any other fails in words (fetch.js `redirectRefusal`), nothing sent on — a request carries
 * the server's token and configured headers, which go to that server and nowhere else (the codebase review of 11-23).
 * @param {typeof fetch} fetchImpl @param {string} who  the server, as its failure names it @returns {typeof fetch}
 */
const ownRedirects = (fetchImpl, who) => async (url, init = {}) => {
  let at = String(url);
  for (let hop = 0; ; hop++) {
    const r = await fetchImpl(at, { ...init, redirect: "manual" });
    if (!redirected(r)) return r;
    /** @type {URL | null} */
    let to = null;
    try {
      to = new URL(String(r.headers.get("location") || ""), at);
    } catch {}
    if (!to || to.origin !== new URL(at).origin || (r.status !== 307 && r.status !== 308) || hop >= SAME_SERVER_REDIRECTS) throw redirectRefusal(who, r);
    void r.body?.cancel().catch(() => {});
    at = to.href;
  }
};

/**
 * Connect one server by its spec. A remote one is spoken to over streamable HTTP; one whose initialize POST is refused
 * with a 4xx is then tried as a server of the older HTTP+SSE transport, as MCP asks of a client, unless its spec says
 * it speaks streamable HTTP (`type: "http"`). One written as SSE (`type: "sse"`) is spoken to so first, and over
 * streamable HTTP where it turns out not to be one — a 4xx to its stream's request, no stream, or a stream that names no
 * address in time: an entry pasted as SSE that the server answers the newer way still works. Either way, the other
 * way's words stand once it was reached (a sign-in it asks for, any answer but a refusal); where it refused too, the
 * first one's do.
 * `auth`: Filament's sign-ins, for a server reached over HTTP. `handlers`: what the owner serves of the server's own
 * requests and hears of its notifications. `timeoutMs`: its time to start, where its spec gives none. `env`: the
 * environment a server over stdio starts from, its spec's `env` over it — Filament's own commands' (hands.js `safeEnv`)
 * unless given: Filament's MCP door gives a coding agent's chat's servers the agent's own, which the agent started them
 * with before the door. `signal`: the connect let go of on its way — a server over stdio stopped, and the connect
 * failing once it has gone; one over HTTP failing at once, and closed should it land after. `eventMax`: the most
 * characters one message of a server's is held to — a line of a stdio server's, an event of a remote one's stream, an
 * answer's body (core/lines.js, core/event-stream.js) —, `LINE_MAX` but in a test.
 * @param {McpSpec} spec
 * @param {{ cwd?: string, timeoutMs?: number, log?: (level: string, msg: string) => void, fetchImpl?: typeof fetch, auth?: McpAuth | null, handlers?: McpHandlers, env?: Record<string, string | undefined> | null, signal?: AbortSignal | null, eventMax?: number }} [o]
 * @returns {Promise<McpConnection>}
 */
export async function connectMcp(spec, { cwd = "", timeoutMs = MCP_CONNECT_TIMEOUT_MS, log = () => {}, fetchImpl = mcpFetch, auth = null, handlers = {}, env = null, signal = null, eventMax } = {}) {
  const startMs = Number(spec.startupTimeoutSec) > 0 ? Number(spec.startupTimeoutSec) * 1000 : timeoutMs;
  if (!spec.url) return connectStdio(spec, { cwd, timeoutMs: startMs, log, handlers, env, signal, lineMax: eventMax });
  if (!signal) return connectRemote(spec, { startMs, log, fetchImpl, auth, handlers, eventMax });
  const letGo = () => new McpError(`MCP server ${spec.name} was let go of as it connected`);
  if (signal.aborted) throw letGo();
  const made = connectRemote(spec, { startMs, log, fetchImpl, auth, handlers, eventMax });
  /** @type {() => void} */
  let off = () => {};
  const stopped = new Promise((_, reject) => {
    const onAbort = () => {
      void made.then((c) => c.close()).catch(() => {});
      reject(letGo());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    off = () => signal.removeEventListener("abort", onAbort);
  });
  try {
    return await Promise.race([made, /** @type {Promise<never>} */ (stopped)]);
  } finally {
    off();
  }
}

/**
 * A remote server connected, over the transport `connectMcp` says.
 * @param {McpSpec} spec
 * @param {{ startMs: number, log: (level: string, msg: string) => void, fetchImpl: typeof fetch, auth: McpAuth | null, handlers: McpHandlers, eventMax?: number }} o
 * @returns {Promise<McpConnection>}
 */
async function connectRemote(spec, { startMs, log, fetchImpl, auth, handlers, eventMax }) {
  let host = "";
  try {
    host = new URL(String(spec.url)).host;
  } catch {}
  const o = { timeoutMs: startMs, log, fetchImpl: ownRedirects(fetchImpl, `${spec.name}${host ? ` at ${host}` : ""}`), auth, handlers, eventMax };
  /** A 4xx to the message that opens the connection, auth's own aside: what a server of the other transport answers. @param {any} e @param {(d: any) => boolean} opening */
  const refusedAsOther = (e, opening) => {
    const s = Number(e?.data?.status);
    return !e?.data?.signIn && s >= 400 && s < 500 && s !== 401 && s !== 403 && opening(e.data);
  };
  if (spec.type === "sse")
    return connectSse(spec, o).catch((/** @type {any} */ sse) => {
      const notSse = !sse?.data?.reached && (refusedAsOther(sse, (d) => d.stream) || (sse?.data?.stream && sse.data.status < 300));
      if (!notSse) return Promise.reject(sse);
      return connectHttp(spec, o).catch((/** @type {any} */ h) => Promise.reject(refusedAsOther(h, (d) => d.method === "initialize") ? sse : h));
    });
  try {
    return await connectHttp(spec, o);
  } catch (/** @type {any} */ e) {
    if (spec.type === "http" || !refusedAsOther(e, (d) => d.method === "initialize")) throw e;
    return connectSse(spec, o).catch((/** @type {any} */ sse) => Promise.reject(sse?.data?.reached ? sse : e));
  }
}

/** Describe a local startup failure without passing through any words from the program or spawn.
 * @param {any} e @param {string} subject @param {boolean} [local] */
export function stdioProblem(e, subject, local = false) {
  const msg = String(e?.message || e || "");
  if (/could not start \(spawn .*ENOENT\)/.test(msg))
    return local ? `${subject} was not found at the configured path` : `${subject} was not found on this computer's PATH`;
  if (/could not start \(/.test(msg)) return `${subject} could not start. Check the program and its permissions.`;
  const exit = /exited \((code -?\d+|SIG[A-Z0-9]{1,12})\)/.exec(msg);
  if (exit) return `${subject} exited (${exit[1]})`;
  const late = /did not answer within (\d+) s/.exec(msg);
  if (late) return `${subject} did not answer within ${late[1]} s. The program was stopped.`;
  const cause = /: (connection refused|initialize timed out|signed out)$/.exec(msg);
  if (cause) return `${subject}: ${cause[1]}`;
  if (msg.endsWith("was let go of as it started")) return `${subject} was let go of as it started`;
  return `${subject} failed during startup. Check the launcher and its settings.`;
}

/** @param {McpSpec} spec @param {any} e */
const startupProblem = (spec, e) => spec.url ? String(e?.message || e)
  : stdioProblem(e, `MCP server ${spec.name}`, /[\\/]/.test(spec.command || ""));

/** Only reach reports track the grant. The agent's tools and session keep their original keys.
 * @param {McpSpec} spec @param {McpAuth | null} [auth] */
export function reachKey(spec, auth) {
  const grant = spec.url && auth?.grant?.(spec.url, spec.account);
  return grant ? `${specKey(spec)}@${grant}` : specKey(spec);
}

/** The spec's identity: every field that changes what the server is. @param {McpSpec} spec */
export function specKey(spec) {
  // The account it signs in with (HarnessV4_Space_Plan S4b): two places on two accounts of one server are two servers.
  return createHash("sha256").update(JSON.stringify({ n: spec.name, c: spec.command || "", a: spec.args || [], e: spec.env || {}, w: spec.cwd || "", u: spec.url || "", h: spec.headers || {}, ...(spec.account ? { ac: spec.account } : {}) })).digest("hex").slice(0, 16);
}

/**
 * The pool's key for a slot's connection: the spec's identity, how it is spoken to (its transport, its clocks) and the
 * methods its asker serves, which its initialize said, the tools it turns off, and for a server over stdio the
 * environment it starts from where one is given — a change of any is another connection. Kept apart from `specKey`, which a chat's records and
 * Settings' tests are kept by.
 * @param {McpSpec} spec @param {McpHandlers} handlers @param {Record<string, string | undefined> | null} [env]
 */
function poolKey(spec, handlers, env = null) {
  const served = Object.keys(handlers.requests || {}).sort().join(",");
  const from = env && !spec.url ? createHash("sha256").update(JSON.stringify(Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))).digest("hex").slice(0, 16) : "";
  const off = Array.isArray(spec.toolsOff) ? [...spec.toolsOff].map(String).sort().join(",") : "";
  const how = [spec.type || "", Number(spec.startupTimeoutSec) || "", Number(spec.toolTimeoutSec) || "", served, from, off].join("|");
  return how === "|||||" ? specKey(spec) : `${specKey(spec)}|${how}`;
}

const LISTED_KEEP_MS = 3_600_000;
/** A server as it listed itself: what it listed and said of itself, none of its working parts. @typedef {Omit<McpConnection, "call" | "close" | "alive">} McpListing */
/**
 * A store of what each steady server last listed of itself, by the pool's key for it (services/mcp-listings.js).
 * @typedef {{ get: (key: string) => (McpListing | null), set: (key: string, listing: McpListing) => void }} McpKept
 */

/** What of a connection a store keeps. @param {McpConnection} c @returns {McpListing} */
const listingOf = (c) => ({
  name: c.name,
  tools: c.tools,
  ...(c.more ? { more: true } : {}),
  transport: c.transport,
  serverInfo: c.serverInfo,
  ...(c.server ? { server: c.server } : {}),
  ...(c.resources ? { resources: true } : {}),
  ...(c.prompts ? { prompts: true } : {}),
});
/** The longest the pool waits to read a server's token for its own bookkeeping, ms. */
const AUTH_LOOK_MS = 5_000;

/**
 * A server that does not answer now, as `was` last listed itself: its tools, what it said of itself, of its resources
 * and prompts, and each call or request refused in words. `down`: why it did not answer.
 * @param {McpListing} was @param {string} problem @returns {McpConnection & { down: string }}
 */
function down(was, problem) {
  const refuse = async () => {
    throw new Error(`MCP server ${was.name} did not answer this turn (${problem.split("\n")[0].slice(0, 200)}): its tools are as it last listed them, and none of them can be called until it answers again`);
  };
  return {
    name: was.name,
    tools: was.tools,
    more: was.more,
    transport: was.transport,
    serverInfo: was.serverInfo,
    ...(was.server ? { server: was.server } : {}),
    call: refuse,
    close: async () => {},
    alive: () => false,
    ...(was.resources ? { resources: true } : {}),
    ...(was.prompts ? { prompts: true } : {}),
    ...(was.resources || was.prompts ? { request: refuse } : {}),
    down: problem,
  };
}

/**
 * What a pooled connection serves its server with: its slot's latest asker's handlers (`holder.h`), so a question the
 * server asks reaches the turn that runs now, not the one that connected it. The methods it says it serves are the ones
 * served when it connected: a slot whose asker serves others is another connection (the pool's key holds them).
 * Whether it hears of a change is its latest asker's too, asked as the change comes: a turn's pool, whose askers hear
 * of none, keeps its tools as first listed.
 * @param {{ h: McpHandlers }} holder @returns {McpHandlers}
 */
const forwarding = (holder) => ({
  requests: Object.fromEntries(
    Object.keys(holder.h.requests || {}).map((method) => [
      method,
      (/** @type {any} */ params, /** @type {{ signal: AbortSignal }} */ o) => {
        const serve = holder.h.requests?.[method];
        if (!serve) return Promise.reject(new McpError(`Filament's MCP client does not support ${method}`, { code: -32601 }));
        return serve(params, o);
      },
    ]),
  ),
  get listChanged() {
    return holder.h.listChanged ? (/** @type {"tools" | "prompts" | "resources"} */ what) => holder.h.listChanged?.(what) : undefined;
  },
  notification: (msg) => holder.h.notification?.(msg),
});

/**
 * Connections pooled per session and spec: a turn asks for its servers and gets the live ones, connecting what is
 * missing, side by side; a spec that changed replaces its connection; idle ones close after `idleMs`; everything dies
 * with the process. A server that fails to connect is reported, not retried within the same turn; with `failedWaitMs`
 * (a turn's pool: the slowness of 11-01 — every turn waited out a dead server's connect before its first request) it
 * is never waited for again: it is asked again behind a turn once `failedWaitMs` has passed, twice as long after each
 * failure more to MCP_FAILED_WAIT_MAX_MS, and its tools come with the next turn that asks once it answered; a spec
 * that changed is another server, asked at once. Without it (a Space's press, the person's own) every ask tries
 * again. `auth`: Filament's
 * sign-ins, which a server's token comes from with each request (HS-7), so a renewed token reaches a pooled connection.
 * `keepListed` (a turn's pool): a server that answered before and does not now is offered as it last listed itself — its
 * tools, and so the request's tools and its prompt's line, as they were, which the provider's cache holds (the cache
 * audit's finding of 11-07: a server down for one turn moved them twice) — and a call to it answers that it is down
 * (`down`). A spec that changed is another server: it has nothing listed yet. `kept` (with `keepListed`): what each
 * steady server (`steady`: an app's own, often closed — an IDE's) last listed of itself, by its key, past this run and
 * across sessions (services/mcp-listings.js) — one a session has not had listed, down as it asks, is offered as that,
 * so a chat that begins while its IDE is closed names the IDE's tools as one that begins while it is open does, and
 * nothing moves once it opens. Any other server down as a chat begins is left out, as one never listed.
 * @param {{ log?: (level: string, msg: string) => void, idleMs?: number, connect?: typeof connectMcp, now?: () => number, auth?: McpAuth | null, failedWaitMs?: number, keepListed?: boolean, kept?: McpKept | null }} [o]
 */
export function createMcpPool({ log = () => {}, idleMs = MCP_IDLE_MS, connect = connectMcp, now = Date.now, auth = null, failedWaitMs = 0, keepListed = false, kept = null } = {}) {
  /** @type {Map<string, { key: string, conn: McpConnection, usedAt: number }>} */
  const live = new Map();
  /**
   * What each slot was last listed as, by its spec, while `keepListed` — its connection, or a steady server's listing
   * the store kept —: what it listed stands for it while it is down, kept while its slot is asked for within the longest
   * a provider keeps a cache (`LISTED_KEEP_MS`): past it, there is no cache left to hold.
   * @type {Map<string, { key: string, conn: McpListing, usedAt: number }>}
   */
  const listed = new Map();
  /**
   * Connects in flight, so two turns of one session asking at once share one server instead of leaking one; `stop` lets
   * one go. @type {Map<string, { key: string, promise: Promise<McpConnection>, stop: () => void }>}
   */
  const connecting = new Map();
  /**
   * Connects whose slot was closed while they were on their way: one that lands closes itself, kept by no slot — its
   * server would otherwise run on, a worker's in a worktree being given back. @type {WeakSet<Promise<McpConnection>>}
   */
  const doomed = new WeakSet();
  /**
   * Connects let go of as a newer spec's began in their slot, by slot, until each has gone: a close of the slot waits
   * for them too. @type {Map<string, Set<Promise<McpConnection>>>}
   */
  const leaving = new Map();
  /** What a close of these slots waits for of the connects leaving them. @param {(slot: string) => boolean} which */
  const leavingOf = (which) => [...leaving].filter(([slot]) => which(slot)).flatMap(([, all]) => [...all].map((p) => p.then(() => {}, () => {})));
  /** Each slot's latest asker's handlers, which its connection serves the server with (`forwarding`). @type {Map<string, { h: McpHandlers }>} */
  const askers = new Map();
  /**
   * Each server that last failed to connect, by its spec (`specKey`) — every session's and worker's alike —, while
   * `failedWaitMs` holds it back: why, until when, and the wait it was given.
   * `signIn`: it asks to be signed in to again, which no wait mends; `bearer`: the token it was refused with, if any.
   * @type {Map<string, { problem: string, until: number, wait: number, signIn: boolean, bearer: string | null }>}
   */
  const failed = new Map();
  /**
   * Each connection's calls under way: a call is no idleness — a dashboard's button has no clock (HarnessV4_Space_Plan
   * S4a) and may run past `idleMs` — so the sweep never closes a connection in the middle of one. A request counts
   * too: a resources list reads page after page (mcp_resources).
   * @type {WeakMap<McpConnection, { calls: number }>}
   */
  const busy = new WeakMap();
  /**
   * The grant number (or a legacy adapter's bearer) for a server now, read within AUTH_LOOK_MS — a renewal stalled behind it holds
   * none of the pool's bookkeeping up —; null for none, or none in time. @param {McpSpec} spec @returns {Promise<string | null>}
   */
  const tokenNow = async (spec) => {
    if (!auth || !spec.url) return null;
    // A new grant ends a cached refusal independently of whether its token is still held.
    if (auth.grant) return String(auth.grant(String(spec.url), spec.account));
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    try {
      return await Promise.race([
        auth.header(String(spec.url), spec.headers, spec.account || "").catch(() => null),
        new Promise((r) => {
          timer = setTimeout(() => r(null), AUTH_LOOK_MS);
          timer.unref?.();
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  /** A connection whose calls are counted, once. @param {McpConnection} conn */
  const counted = (conn) => {
    if (busy.has(conn)) return conn;
    const b = { calls: 0 };
    busy.set(conn, b);
    const call = conn.call.bind(conn);
    conn.call = /** @type {McpConnection["call"]} */ (async (...a) => {
      b.calls++;
      try {
        return await call(...a);
      } finally {
        b.calls--;
      }
    });
    if (conn.request) {
      const request = conn.request.bind(conn);
      conn.request = /** @type {NonNullable<McpConnection["request"]>} */ (async (...a) => {
        b.calls++;
        try {
          return await request(...a);
        } finally {
          b.calls--;
        }
      });
    }
    return conn;
  };
  const sweep = () => {
    const cutoff = now() - idleMs;
    for (const [k, v] of live) {
      // At work: its idle time starts once its calls end.
      if (v.conn.alive() && (busy.get(v.conn)?.calls || 0) > 0) {
        v.usedAt = now();
        continue;
      }
      if (v.usedAt < cutoff || !v.conn.alive()) {
        live.delete(k);
        v.conn.close().catch(() => {});
      }
    }
    // A failure long past and not asked about since is forgotten: the next ask starts from the first wait.
    for (const [k, f] of failed) if (f.until + MCP_FAILED_WAIT_MAX_MS < now()) failed.delete(k);
    for (const [k, l] of listed) if (l.usedAt + LISTED_KEEP_MS < now()) listed.delete(k);
  };
  const timer = setInterval(sweep, Math.min(idleMs, 60_000));
  timer.unref?.();
  /** Close every connection, and settle when each has gone (a stdio server's whole tree, RD1 d). */
  const closeAll = async () => {
    clearInterval(timer);
    if (listening) process.removeListener("exit", closeAll);
    listening = false;
    for (const all of waits.values()) for (const w of all) w.gone = true;
    const closing = leavingOf(() => true);
    for (const [k, v] of live) {
      live.delete(k);
      closing.push(v.conn.close().catch(() => {}));
    }
    for (const [k, c] of connecting) {
      connecting.delete(k);
      doomed.add(c.promise);
      c.stop();
      closing.push(c.promise.then((conn) => conn.close(), () => {}).catch(() => {}));
    }
    await Promise.all(closing);
  };
  // The last resort: an exit handler runs no later turn of the event loop, but each close starts its kill at once. It is
  // listened for once a server is connected, and no longer once the pool is closed (as the language servers' pool,
  // lsp/pool.js): a pool that never held a server, or was closed, adds nothing to the process.
  let listening = false;
  /** The asks of each slot waiting on a sign-in's token: told if their slot is closed meanwhile. @type {Map<string, Set<{ gone: boolean }>>} */
  const waits = new Map();
  /**
   * A slot's server connected: one connect, shared with whoever asks for the same spec while it is on its way; kept
   * live once it answers, held back once it fails (`failedWaitMs`).
   * @param {string} slot @param {McpSpec} spec @param {string} key @param {string} cwd @param {number} timeoutMs
   * @param {Record<string, string | undefined> | null} env
   * @returns {{ promise: Promise<McpConnection>, shared: boolean }}
   */
  const attempt = (slot, spec, key, cwd, timeoutMs, env) => {
    const inFlight = connecting.get(slot);
    if (inFlight && inFlight.key === key) return { promise: inFlight.promise, shared: true };
    // One on its way for the spec as it was is let go of: it would land in a slot nobody tracks, or over this one.
    if (inFlight) {
      const old = inFlight.promise;
      doomed.add(old);
      inFlight.stop();
      const all = leaving.get(slot) || new Set();
      leaving.set(slot, all.add(old));
      const gone = () => {
        all.delete(old);
        if (!all.size && leaving.get(slot) === all) leaving.delete(slot);
      };
      old.then(gone, gone);
    }
    if (!listening) {
      listening = true;
      process.once("exit", closeAll);
    }
    const holder = askers.get(slot) || { h: {} };
    const stopping = new AbortController();
    const handlers = forwarding(holder);
    const promise = connect(spec, { cwd, timeoutMs, log, auth, handlers, ...(env ? { env } : {}), signal: stopping.signal })
      .then(
        async (c) => {
          const conn = counted(c);
          // Let go of on its way, it lands anyway: closed — waited for by whoever let it go — and failed for whoever
          // shares it, which a server on its way out would only fail later.
          if (doomed.has(promise) || connecting.get(slot)?.promise !== promise) {
            await conn.close().catch(() => {});
            throw new McpError(`MCP server ${spec.name} was let go of as it started`);
          }
          const raced = live.get(slot);
          if (raced && raced.conn !== conn) raced.conn.close().catch(() => {});
          live.set(slot, { key, conn, usedAt: now() });
          // Initial failures go back to the asker below. A later call can lose the same grant mid-turn.
          handlers.signIn = (name, identity, problem) => {
            if (live.get(slot)?.conn === conn) holder.h.signIn?.(name, identity, problem);
          };
          if (keepListed) {
            listed.set(slot, { key, conn, usedAt: now() });
            if (kept && spec.steady === true) {
              kept.set(key, listingOf(conn));
              // Listed again as its tools changed (a pool whose askers hear of changes): kept as it lists itself now.
              const relist = conn.relist?.bind(conn);
              if (relist)
                conn.relist = async () => {
                  const tools = await relist();
                  kept.set(key, listingOf(conn));
                  return tools;
                };
            }
          }
          failed.delete(key);
          return conn;
        },
        async (/** @type {any} */ e) => {
          // One let go of on its way failed nothing of the server's: it is not held back.
          if (failedWaitMs > 0 && !doomed.has(promise)) {
            const before = failed.get(key);
            const wait = before ? Math.min(MCP_FAILED_WAIT_MAX_MS, before.wait * 2) : failedWaitMs;
            const signIn = e?.data?.signIn === true;
            // Compare only a grant number where the sign-in service provides one.
            const bearer = signIn ? await tokenNow(spec) : null;
            failed.set(key, { problem: startupProblem(spec, e), until: now() + wait, wait, signIn, bearer });
          }
          throw e;
        },
      )
      .finally(() => {
        if (connecting.get(slot)?.promise === promise) connecting.delete(slot);
      });
    connecting.set(slot, { key, promise, stop: () => stopping.abort() });
    return { promise, shared: false };
  };
  /**
   * One server of a session, connected, by its `poolKey`: an asker that serves other methods, or a spec spoken to
   * another way, is another connection.
   * @param {string} slot @param {McpSpec} spec @param {string} cwd @param {number} timeoutMs @param {McpHandlers} handlers
   * @param {Record<string, string | undefined> | null} env
   * @returns {Promise<{ name: string, conn: McpConnection | null, problem: string | null, cause: string | null, signIn?: boolean, ms: number, fresh: boolean }>}
   */
  const one = async (slot, spec, cwd, timeoutMs, handlers, env) => {
    const key = poolKey(spec, handlers, env);
    const holder = askers.get(slot);
    // A worker can borrow its chat's slot and serve requests. The chat still owns sign-in notices.
    if (holder) holder.h = !Object.hasOwn(handlers, "signIn") && holder.h.signIn && (live.get(slot) || connecting.get(slot))?.key === key
      ? { ...handlers, signIn: holder.h.signIn }
      : handlers;
    else askers.set(slot, { h: handlers });
    const have = live.get(slot);
    const t0 = now();
    if (have && have.key === key && have.conn.alive()) {
      have.usedAt = now();
      const l = listed.get(slot);
      if (l) l.usedAt = have.usedAt;
      return { name: spec.name, conn: have.conn, problem: null, cause: null, ms: 0, fresh: false };
    }
    if (have) {
      live.delete(slot);
      have.conn.close().catch(() => {});
    }
    /**
     * Down now: as it last listed itself, where it did with this spec (`keepListed`) — to this slot, else, a steady one,
     * as the store keeps it (`kept`), which the slot then holds to —, else nothing. One that asks to be signed in to
     * again is left out, as it is until it is: no turn of its own mends it.
     * @param {string} problem @param {boolean} signIn
     */
    const downAs = (problem, signIn) => {
      if (signIn || !keepListed) return null;
      const was = listed.get(slot);
      if (was && was.key === key) {
        was.usedAt = now();
        return down(was.conn, problem);
      }
      const stored = spec.steady === true ? kept?.get(key) : null;
      if (!stored) return null;
      listed.set(slot, { key, conn: stored, usedAt: now() });
      return down(stored, problem);
    };
    // One that asked to be signed in to again is asked at once where Filament holds another token for it than the one
    // it was refused with — the person signed in since —, not after its wait: no wait mends it, and a sign-in does.
    const signed = failed.get(key);
    if (signed?.signIn) {
      const wait = { gone: false };
      const all = waits.get(slot) || new Set();
      waits.set(slot, all.add(wait));
      /** @type {string | null} */
      let token;
      try {
        token = await tokenNow(spec);
      } finally {
        all.delete(wait);
        if (!all.size && waits.get(slot) === all) waits.delete(slot);
      }
      // Its slot closed meanwhile: nothing is connected for it, which nobody would close.
      if (wait.gone) {
        const gone = `MCP server ${spec.name} was let go of`;
        return { name: spec.name, conn: null, problem: gone, cause: gone, ms: 0, fresh: false };
      }
      if (token && token !== signed.bearer) failed.delete(key);
    }
    // One known not to answer is never waited for: once its wait is over it is asked again behind the turn, and the
    // next turn that asks has it if it answered.
    const held = failed.get(key);
    if (held) {
      const due = t0 >= held.until;
      if (due && connecting.get(slot)?.key !== key) attempt(slot, spec, key, cwd, timeoutMs, env).promise.catch(() => {});
      const when = due ? "asked again now, behind this turn" : `asked again in ${Math.ceil((held.until - t0) / 1000)} s`;
      const problem = `${held.problem} — ${when}`;
      return { name: spec.name, conn: downAs(problem, held.signIn), problem, cause: held.problem, ...(held.signIn ? { signIn: true } : {}), ms: 0, fresh: false };
    }
    const { promise, shared } = attempt(slot, spec, key, cwd, timeoutMs, env);
    try {
      const conn = await promise;
      return { name: spec.name, conn, problem: null, cause: null, ms: now() - t0, fresh: !shared };
    } catch (/** @type {any} */ e) {
      const problem = startupProblem(spec, e);
      const signIn = e?.data?.signIn === true;
      return { name: spec.name, conn: downAs(problem, signIn), problem, cause: problem, ...(signIn ? { signIn: true } : {}), ms: now() - t0, fresh: true };
    }
  };
  /** A slot's connection and what it was given gone with it. @param {string} slot */
  const forget = (slot) => {
    listed.delete(slot);
    askers.delete(slot);
  };
  return {
    /** Test connected independently. Retry the same spec on demand, leaving live sessions alone.
     * @param {McpSpec} spec */
    tested(spec) {
      const key = specKey(spec);
      for (const k of failed.keys()) if (k === key || k.startsWith(key + "|")) failed.delete(k);
    },
    /**
     * The session's servers, connected side by side. Each entry, in the specs' order: the connection, or the problem
     * in words. `handlers`: what this asker serves of the servers' own requests and hears of their notifications —
     * a pooled connection serves the latest asker's. `env`: the environment its servers over stdio start from
     * (`connectMcp`'s), Filament's own commands' unless given. `cause`: the problem without when it is asked again, the
     * same words turn after turn while it stays down.
     * @param {string} session @param {McpSpec[]} specs
     * @param {{ cwd?: string, timeoutMs?: number, handlers?: McpHandlers, env?: Record<string, string | undefined> | null }} [o]
     * @returns {Promise<{ name: string, conn: McpConnection | null, problem: string | null, cause: string | null, signIn?: boolean, ms: number, fresh: boolean }[]>}
     */
    async servers(session, specs, { cwd = "", timeoutMs = MCP_CONNECT_TIMEOUT_MS, handlers = {}, env = null } = {}) {
      const wanted = new Set(specs.map((spec) => `${session}|${spec.name}`));
      const out = await Promise.all(specs.map((spec) => one(`${session}|${spec.name}`, spec, cwd, timeoutMs, handlers, env)));
      // Servers the session dropped from its document go with the turn that dropped them.
      for (const [slot, v] of live)
        if (slot.startsWith(`${session}|`) && !wanted.has(slot)) {
          live.delete(slot);
          v.conn.close().catch(() => {});
        }
      for (const slot of [...listed.keys(), ...askers.keys()]) if (slot.startsWith(`${session}|`) && !wanted.has(slot)) forget(slot);
      return out;
    },
    /**
     * Close one session's connections, and settle when each has gone (a stdio server's whole tree): a worker's own, as
     * its run ends, before the worktree they ran in is given back.
     * @param {string} session
     */
    async close(session) {
      const closing = [];
      for (const [slot, v] of live)
        if (slot.startsWith(`${session}|`)) {
          live.delete(slot);
          closing.push(v.conn.close().catch(() => {}));
        }
      // One still connecting closes itself as it lands, and is waited for as it goes: none outlives its close.
      for (const [slot, c] of connecting)
        if (slot.startsWith(`${session}|`)) {
          connecting.delete(slot);
          doomed.add(c.promise);
          c.stop();
          closing.push(c.promise.then((conn) => conn.close(), () => {}).catch(() => {}));
        }
      for (const [slot, all] of waits) if (slot.startsWith(`${session}|`)) for (const w of all) w.gone = true;
      closing.push(...leavingOf((slot) => slot.startsWith(`${session}|`)));
      for (const slot of [...listed.keys(), ...askers.keys()]) if (slot.startsWith(`${session}|`)) forget(slot);
      await Promise.all(closing);
    },
    size: () => live.size,
    sweep,
    closeAll,
  };
}
