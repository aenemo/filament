// @ts-check
// Filament's MCP door (s6 g-gateway; the owner's of 11-07 and 11-27): every MCP server a chat holds reaches its coding
// agent here, at an address of Filament's for it, `/mcp/c/<chat>/<name>/<sig>`, under the server's own name — so the
// agent still names its tools `mcp__<name>__…`, and the person's rules and hooks in the agent still match them. The door
// speaks MCP to the agent (streamable HTTP) and holds the connection to the server itself, through Filament's own client
// (adapters/tools/mcp-client.js): a stdio server started in the chat's folder, which ACP has no field for; a remote one
// over either HTTP transport, signed in with Filament's sign-ins — the token renewed there, on a 401 — or with its own
// headers. The agent holds no token, no env and no header: a renewal, or an edit of the person's that leaves the tools
// as they were, changes nothing it was given, and its session goes on with the provider's cache. A server's question in
// the middle of a call goes to the person on the chat's running turn; its roots are the chat's folder. The address is
// signed with a key of this run's, for the chat and the server's name: the same across the chat's turns and edits, good
// for that server alone, and for as long as the chat's turns give it — an agent's session opens again after a restart in
// any case (its servers are kept on no disk).
import { createHmac, randomBytes } from "node:crypto";
import { writeHeld } from "./events.js";
import { sendJson } from "../app/pipeline/respond.js";
import { createMcpPool, MCP_FAILED_WAIT_MS, MCP_PROTOCOL_VERSION, reachKey, specKey } from "../adapters/tools/mcp-client.js";
import { CONNECTOR_PATH } from "../adapters/agents/turn-bridge.js";
import { callServes, rootsOf, tellRoots } from "../app/agent/mcp-asks.js";
import { same, shortHash } from "../core/hash.js";
import { limitsNamed } from "../core/tool-limits.js";
import { shapeServer } from "../core/tool-shape.js";
import { SETTINGS_UNREAD, redactSecrets, redactedResult } from "../core/redact.js";
import { answerText, fittedResult, resultBudget } from "../core/result-fit.js";
import { filedParts } from "../app/served-answer.js";
import { callClock, createProgress, handedBackWords } from "../core/call-clock.js";
import { createHandedCalls, refusedError, refusedOf } from "./handed-calls.js";

export { CONNECTOR_PATH };
/** The protocol versions the door answers an agent in: the agent's where it is one of these, else the one it speaks to servers. */
const PROTOCOLS = Object.freeze(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
/** The most chats the door holds the servers of at once, the one whose turn gave them longest ago let go first. */
const CHATS_MAX = 1000;
/** The most agents' sessions it holds at once, the one used longest ago let go first: its agent is told to initialize again. */
const SESSIONS_MAX = 4000;
/**
 * How often an agent's stream hears a comment — its stream of what a server says by itself, and a call's answer while
 * the call runs — so neither the agent's HTTP client nor anything between takes it for idle.
 */
const PING_MS = 30_000;
/**
 * How long a chat's servers stay with nothing asked of them, where its turn gave no clock of its agent's (`set`'s
 * `idleMs`): an agent's session is held this long by default (acp/sessions.js, `sessionIdleMinutes`).
 */
const CHAT_IDLE_MS = 240 * 60_000;
/** How often the door looks for chats gone idle. */
const SWEEP_MS = 60_000;
/**
 * How much longer than its agent's clock a chat's servers stay unasked: the agent lets go of its session first (its
 * sweep runs every minute too), so it never names a session the door no longer holds — its next one opens anew.
 */
const IDLE_MARGIN_MS = 10 * 60_000;
/** The most servers whose last tools and edits the door remembers past their chat's going. */
const MEMO_MAX = 4000;
/** The most fingerprints a server keeps of the tools held by agents' sessions the door ended (`Held.carried`). */
const CARRIED_MAX = 8;
/** A change of a server's tools, as MCP says it. */
const TOOLS_CHANGED = "notifications/tools/list_changed";
/** What a server says by itself that goes on to the agent as it was said, besides its lists' changes. */
const PASSED_ON = Object.freeze(new Set(["notifications/resources/updated", "notifications/message"]));
/** A list's change: the same however often said, so one an agent had no stream open to hear is kept for it. */
const LIST_CHANGED = /^notifications\/\w+\/list_changed$/;

/**
 * @typedef {import("../adapters/tools/mcp-client.js").McpSpec} McpSpec
 * @typedef {import("../adapters/tools/mcp-client.js").McpConnection} McpConnection
 * @typedef {import("../adapters/tools/mcp-client.js").McpHandlers} McpHandlers
 * @typedef {import("../adapters/tools/mcp-client.js").McpAuth} McpAuth
 * @typedef {import("../adapters/agents/asks.js").AskForm} AskForm
 * @typedef {import("../adapters/agents/asks.js").AskAnswer} AskAnswer
 * @typedef {import("node:http").ServerResponse} ServerResponse
 */
/**
 * How a server's question reaches the person: on the chat's running turn, its answer as the card took it; one asked with
 * no turn running is answered as nobody answered it.
 * @typedef {(form: AskForm, o: { signal?: AbortSignal | null }) => Promise<AskAnswer | null>} DoorAsk
 */
/**
 * A chat's server at the door: as the chat lists it (`spec`, its secrets with it, which never leave Filament), its
 * address's signature, the spec's identity (`key`), the tools an agent was last served of it (`served`, their
 * fingerprint; "" for none yet), how many times an edit of the person's changed them (`edits`), and the agents' sessions on it.
 * `carried`: the tools held by the agents' sessions the door ended under them (their chat let go of, or the most
 * sessions passed), whose agents may come back in a session of their own, and are told the tools changed where they did.
 * `down`: why it did not answer as its chat last heard (`DoorChat.reach`), and whether its agent was given the tools it
 * last listed meanwhile (`stale`); null where it answered, unset until then.
 * @typedef {{ chat: string, name: string, sig: string, spec: McpSpec, key: string, served: string, edits: number, sessions: Set<DoorSession>, carried: Set<string>, down?: { problem: string, stale: boolean, signIn?: boolean, identity?: string } | null }} Held
 */
/**
 * A chat at the door: its servers by name, and what its newest turn gave — the folder they work in, the environment one
 * over stdio starts from (its agent's), how their questions reach the person, and where that turn's record hears what
 * came of one —, and when it was last asked anything or at work (`usedAt`, `busy`: one of its turns runs): its servers
 * go once it has gone `idleMs` unasked, the clock its agent holds its session by, and a margin more. `calls`: how many
 * calls through Filament's own door run on its servers now (`call`), which keep them as an agent's own do. `redact`: the
 * chat's redaction as its settings stand, read as a call starts (k15, TL-16); it throws where they cannot be read.
 * `splits`: the declared share of each of its servers' tools by a session's split of its agent's budget (`holdSplit`,
 * s6 g-agy), by the split's key, the newest last. `handedBack`: told of each call of the agent's own handed back to it
 * (`HandedBack`), so its turn pairs it with the agent's call it came in. `idle`: its newest turn's clock on a call of a
 * server with none of its own, where nobody watches that turn (core/call-clock.js `unwatchedClock`). `reach`: told how
 * its agent was given each server (`McpReach`, s6 g-ui) — as a session lists its tools, and as one stops answering, or
 * answers again. `judge`: where its newest turn's agent's program calls its servers' tools asking nobody (Cursor's
 * SDK), what judges each call at an address given that agent (`DoorSession.judged`) before the server is called
 * (`DoorJudge`); none where it asks for its own, and such an address's calls are then refused. `off`: the words that
 * refuse each call of a server's tools its newest turn goes without (the chat's orchestrator switched MCP off on its
 * card), null for one it may call: its tools stay listed as they were, so its agent's session and cache stay.
 * @typedef {{ servers: Map<string, Held>, cwd: string, roots?: string[], env: Record<string, string | undefined> | null, ask: DoorAsk | null, said: (line: string) => void, usedAt: number, idleMs: number, busy: (() => boolean) | null, idle?: { ms: number, words: string } | null, calls: number, redact: (() => ((text: string) => string) | null) | null, handedBack: ((h: HandedBack) => void) | null, reach: ((r: McpReach) => void) | null, judge?: DoorJudge | null, off?: ((server: string) => string | null) | null, splits?: Map<string, Map<string, Set<string>>> }} DoorChat
 */
/**
 * A call judged by the chat's switch, as Filament's door judges one through its mcp tool (turn-bridge.js `permitOn`):
 * it settles where the call may run, and throws where it may not — its `words` what the agent's model reads of it.
 * @typedef {(calls: { name: string, input: Record<string, any>, reads: boolean }[], what: string, o: { signal?: AbortSignal | null }) => Promise<unknown>} DoorJudge
 */
/**
 * A call the agent made itself handed back (core/ports.js), its `pair` setting `Running.callId`.
 * @typedef {import("../core/ports.js").HandedBack} HandedBack
 */
/** @typedef {import("../core/ports.js").McpReach} McpReach */
/**
 * An agent's MCP session on one server: the version it was answered in, its streams for what the server says by itself
 * (GET), and its requests under way by id, which its `notifications/cancelled` or its hang-up ends. `declared`: the
 * server's tools it declares, by their own names, for an agent with a budget for them — its share of its session's split
 * (its address's `?split=`, turn-bridge.js `withSplit`, s6 g-agy), fixed as it opens, the rest at Filament's door; null
 * for all; `left`: what it was last said to have left out. `owed`:
 * the lists' changes it had no stream open to hear (one between a relay's openings), said once one opens, unless it
 * asked that list again since. `holds`: the tools it was last listed ("" for none); `inherits`: for one opened while
 * the server carried what ended sessions held (`Held.carried`), those — the agent may be one of them, back. `limits`:
 * the agent's program's, as probed, that its address named (`?shape=`, turn-bridge.js `withShape`), which its tools are
 * shaped for (core/tool-shape.js), null for none; `own`: the tool's own name for each name its last list gave one (null until one is asked).
 * `door`: its session has Filament's door as well (`?door=1`, s6 g-door), which its words past the program's cap point to,
 * and its wait for a call handed back (s6 g-time). `clockMs`: the clock Filament set on the agent's entry for the
 * server (`?clock=` seconds, chat-servers.js), where it set one. `judged`: its agent's program asks nobody for its
 * calls (`?judged=1`, turn-bridge.js `withJudged`), so each is judged by its chat's `judge`, and refused where none stands.
 * @typedef {{ id: string, held: Held, version: string, streams: Set<ServerResponse>, calls: Map<string, AbortController>, declared: Set<string> | null, left: string, owed: Set<string>, holds: string, inherits: Set<string> | null, limits: import("../core/tool-limits.js").ToolLimits | null, own: Record<string, string> | null, door: boolean, clockMs: number | null, judged: boolean }} DoorSession
 */
/**
 * How an agent's session is served the chat's servers' tools: the limits of its program, whether it has Filament's door,
 * and the key of its split of its budget for them (`holdSplit`), where it keeps only so much.
 * @typedef {{ limits: import("../core/tool-limits.js").ToolLimits | null, door: boolean, split?: string | null }} ServedAs
 */
/**
 * A server's tools as such a session is served them (`servedOf`): the list, each name it was given for a tool's own, the
 * tools its split left to the door, and by their own names those it holds (`listed`) and those it holds whole (`whole`:
 * their words and schema as the server gave them, or said in words its model reads).
 * @typedef {{ tools: any[], own: Record<string, string>, left: string[], listed: Set<string>, whole: Set<string> }} Served
 */
/** The most splits a chat holds (`holdSplit`), the one held longest ago let go first. */
const SPLITS_MAX = 16;
/**
 * The tools of a server a session declares by its split, by their own names: an empty set where the chat holds no such
 * split now — after a restart, or one let go of —, every tool then at the door; null for a session with none.
 * @param {DoorChat | undefined} c @param {string | null | undefined} split @param {string} server
 * @returns {Set<string> | null}
 */
const declaredOf = (c, split, server) => (split ? (c?.splits?.get(split)?.get(server) ?? new Set()) : null);
/**
 * One of the chat's servers as its agent is given it: its own name and the door's address, and no secret. The person's
 * clocks go with it for an agent that keeps clocks of its own around a server (Codex), its `note` and `load` for what
 * Filament says of it; `edits`, where an edit of the person's changed its tools since an agent was served them, which a
 * change of opens the agent's session again (chat-servers.js `chatKeyOf`), the session's tools being its anyway. `own`:
 * the agent's own server, as the turn listed it (s6 g-agy).
 * @typedef {{ name: string, url: string, toolTimeoutSec?: number, startupTimeoutSec?: number, note?: string, load?: string, edits?: number, own?: boolean }} DoorGiven
 */

/** @param {number} code @param {string} message */
const rpcError = (code, message) => Object.assign(new Error(message), { code });
/** An id as a key: a number and its string are two ids. @param {unknown} id */
const idKey = (id) => JSON.stringify(id ?? null);
/** Cached fingerprints and raw lists keyed by `conn.tools` array identity (replaced wholesale on refresh). */
/** @type {WeakMap<object, string>} */
const toolsPrintCache = new WeakMap();
/** @type {WeakMap<object, any[]>} */
const rawToolsCache = new WeakMap();
/** @type {WeakMap<object, WeakMap<object, Map<string, import("../core/tool-shape.js").ShapedServer>>>} */
const shapedServerCache = new WeakMap();

/** @param {McpConnection} conn */
const rawToolsOf = (conn) => {
  let raw = rawToolsCache.get(conn.tools);
  if (!raw) rawToolsCache.set(conn.tools, (raw = conn.tools.map((t) => t.raw)));
  return raw;
};
/**
 * What the tools a server lists are, to tell a change of them from none: each as listed, in any order — a server that
 * lists them in another order after it started again has not changed them. @param {McpConnection} conn
 */
const toolsPrint = (conn) => {
  let print = toolsPrintCache.get(conn.tools);
  if (print === undefined) {
    print = shortHash(JSON.stringify(conn.tools.map((t) => JSON.stringify(t.raw)).sort()));
    toolsPrintCache.set(conn.tools, print);
  }
  return print;
};
/**
 * A server's tools as an agent's session is served them (core/tool-shape.js `shapeServer`, s6 g-shape): shaped for its
 * program where its limits were probed, then — for an agent with a budget for its servers' tools — those its session's
 * split declares (`declared`, core/tool-shape.js `shapeTools`), the rest at Filament's door. One computation, for the
 * session's own list and for what Filament's door says the session holds.
 * @param {{ limits: import("../core/tool-limits.js").ToolLimits | null, door: boolean, declared: Set<string> | null }} as
 * @param {string} server @param {any[]} listed  the server's tools, as it listed them
 * @returns {Served}
 */
const servedOf = ({ limits, door, declared }, server, listed) => {
  /** @type {import("../core/tool-shape.js").ShapedServer | null} */
  let shaped = null;
  if (limits) {
    let byLimits = shapedServerCache.get(listed);
    if (!byLimits) shapedServerCache.set(listed, (byLimits = new WeakMap()));
    let byKey = byLimits.get(limits);
    if (!byKey) byLimits.set(limits, (byKey = new Map()));
    const key = `${server}|${door ? 1 : 0}`;
    shaped = byKey.get(key) ?? null;
    if (!shaped) {
      shaped = shapeServer(limits, server, listed, { door });
      byKey.set(key, shaped);
    }
  }
  const own = shaped?.own ?? {};
  const all = shaped?.tools ?? listed;
  const ownOf = (/** @type {string} */ n) => (Object.hasOwn(own, n) ? own[n] : n);
  const kept = declared == null ? all : all.filter((t) => declared.has(ownOf(String(t.name))));
  const names = new Set(kept.map((t) => ownOf(String(t.name))));
  const cut = new Set(shaped?.cut ?? []);
  return { tools: kept, own, left: all.filter((t) => !names.has(ownOf(String(t.name)))).map((t) => ownOf(String(t.name))), listed: names, whole: new Set([...names].filter((n) => !cut.has(n))) };
};
/** An agent's own cancel of its call, which MCP answers with nothing; any other end of a call is answered in words. */
const CANCELLED = "the agent cancelled it";
/**
 * A call handed back to the agent before its own clock ends it (s6 g-time), kept by its chat (http/handed-calls.js).
 * @typedef {import("./handed-calls.js").Running} Running
 * @typedef {import("./handed-calls.js").HandedRun} HandedRun
 */
/** @param {ServerResponse} res @param {any} msg */
const sse = (res, msg) => {
  if (!writeHeld(res, `event: message\ndata: ${JSON.stringify(msg)}\n\n`)) return false;
  return true;
};
/** The spec the door connects by: the chat's entry less what is Filament's own of it. @param {any} s @returns {McpSpec} */
const specOf = ({ load: _loop, note: _said, launcher: _label, ...spec }) => spec;
/**
 * What the agent is told the server offers: what the server said, and that its tools may change, which the door says
 * where an edit of the person's or the server's own changed them. @param {any} caps
 */
const offered = (caps) => {
  const c = caps && typeof caps === "object" ? caps : {};
  return { ...c, tools: { ...(c.tools && typeof c.tools === "object" ? c.tools : {}), listChanged: true } };
};

/**
 * The door: `set` gives a chat's servers as its turn lists them, each at its address, and lets go of those it no longer
 * lists; `handle` answers an agent's request at such an address; `drop` lets go of a chat's servers; `close` of all.
 * `pool`: the connections to the servers, one per chat and server, shared by every session of the chat's agent on it
 * (a test's own; else one with Filament's sign-ins, `auth`). A chat's servers stay as long as its agent may still call
 * them: until the chat has gone unasked as long as its agent holds its session (`set`'s `idleMs`), its turn ends where
 * the chat keeps no session, or the chat no longer lists them — never on a clock of the pool's, which would start a
 * server the person left at work anew under the agent. `now`: the clock, and `pingMs` how often a quiet stream hears a
 * comment (PING_MS): a test's own. `results`: where an answer is kept whole that a session's agent's program would take
 * only a head of (app/result-store.js, s6 g-results), under the chat's name at the door; none, and every answer goes whole.
 * `kept`: what each server last listed of itself past this run (services/mcp-listings.js), served for one down as its
 * chat begins.
 * @param {{ key?: Buffer, auth?: McpAuth | null, pool?: ReturnType<typeof createMcpPool> | null, log?: (level: string, msg: string) => void, now?: () => number, pingMs?: number, results?: import("../core/ports.js").ResultStore | null, clockOf?: typeof callClock, kept?: import("../adapters/tools/mcp-client.js").McpKept | null }} [o]
 */
export function createConnectorDoor({ key = randomBytes(32), auth = null, pool = null, log = () => {}, now = Date.now, pingMs = PING_MS, results = null, clockOf = callClock, kept = null } = {}) {
  // One a server that did not answer is not asked again for a while, each agent's request under it answered in words;
  // one that answered before and does not now is served as it last listed itself, which the agent's cache holds. Its
  // connections close with their chat, never by their own idleness.
  const conns = pool || createMcpPool({ log, auth, failedWaitMs: MCP_FAILED_WAIT_MS, keepListed: true, idleMs: Infinity, now, kept });
  /** @type {Map<string, DoorChat>} oldest given first */
  const chats = new Map();
  /** The calls each chat's agent was handed back, by the chat's name: its servers', and Filament's own (`callOwn`). */
  const handed = createHandedCalls({ now });
  /** @type {Map<string, DoorSession>} oldest used first */
  const sessions = new Map();
  /** The folder each connection's server was last told is its root. @type {WeakMap<object, string>} */
  const rootsTold = new WeakMap();
  /**
   * The connections whose tools were weighed against what the agent was served, once each: one made anew behind a
   * server's wait, or by another request, is weighed the first time it is met. @type {WeakSet<object>}
   */
  const weighed = new WeakSet();
  /**
   * A server's spec identity, the tools an agent was last served of it and its edits, by its slot, kept past its chat's
   * going (oldest first, MEMO_MAX at most): given again, it goes on from them — its key the agent's session holds, and
   * a change of its tools since still told. @type {Map<string, { key: string, served: string, edits: number, carried: Set<string> }>}
   */
  const memo = new Map();
  /** @param {string} chat @param {string} name */
  const sign = (chat, name) => createHmac("sha256", key).update(`${chat}\n${name}`).digest("base64url").slice(0, 32);
  /** A server's slot in the pool, a session of its own there: no other server's list closes it. @param {Held} h */
  const slotOf = (h) => JSON.stringify([h.chat, h.name]);

  /**
   * A notification to each of the server's sessions, on one of its streams — its newest, as MCP sends a message on one
   * stream alone; a list's change is owed to a session with none open, which may be reopening one, and which would
   * otherwise never hear it. @param {Held} h @param {string} method @param {any} [params]
   */
  const tell = (h, method, params) => {
    for (const s of h.sessions) say(s, method, params);
  };
  /** The same to one session. @param {DoorSession} s @param {string} method @param {any} [params] */
  const say = (s, method, params) => {
    const res = [...s.streams].at(-1);
    if (res) sse(res, { jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
    else if (LIST_CHANGED.test(method)) s.owed.add(method);
  };
  /**
   * What the door serves of a server's own requests, and hears of what it says by itself: its roots, the chat's folder
   * now; a question outside any call, which no card can take, cancelled and said; its lists' changes and the rest of
   * what it says, passed on to the agent. The same methods every time: the pool keeps one connection by them.
   * @param {Held} h @returns {McpHandlers}
   */
  const handlersOf = (h) => ({
    requests: {
      "roots/list": async () => rootsOf(chats.get(h.chat)?.roots || chats.get(h.chat)?.cwd || process.cwd()),
      "elicitation/create": async (/** @type {any} */ params) => {
        chats.get(h.chat)?.said(`mcp: the server ${h.name} asked “${String(params?.message || "a question").slice(0, 80)}” outside any call of its tools, where no card can take it: cancelled`);
        return { action: "cancel" };
      },
    },
    signIn: (_name, identity, problem) => {
      if (chats.get(h.chat)?.servers.get(h.name) === h && reachKey(h.spec, auth) === identity) {
        report(h, problem, false, true);
      }
    },
    listChanged: (what) => tell(h, `notifications/${what}/list_changed`),
    notification: (msg) => {
      if (PASSED_ON.has(String(msg?.method))) tell(h, String(msg.method), msg.params);
    },
  });
  /**
   * The server's connection now, through the pool: the live one, made anew where it ended or its spec changed — its
   * roots told where the chat's folder moved, and the agent told its tools changed where they did since it was served
   * them — or, while it does not answer, as it last listed itself; none, with the problem, where it never answered
   * (`cause`: the problem without when it is asked again).
   * @param {Held} h @returns {Promise<{ conn: McpConnection | null, problem: string | null, cause: string | null }>}
   */
  const connOf = async (h) => {
    const c = chats.get(h.chat);
    const folder = c?.cwd || "";
    const spec = h.spec;
    const [s] = await conns.servers(slotOf(h), [spec], { cwd: folder, handlers: handlersOf(h), env: c?.env || null });
    if (h.spec !== spec || chats.get(h.chat)?.servers.get(h.name) !== h) throw rpcError(-32603, "The connector changed while connecting.");
    const conn = s.conn;
    report(h, s.cause ?? s.problem, !!conn && !!s.problem, s.signIn);
    if (conn?.alive()) {
      tellRoots(rootsTold, [{ conn, fresh: s.fresh }], c?.roots || folder || process.cwd());
      if (!weighed.has(conn)) {
        weighed.add(conn);
        if (h.served && toolsPrint(conn) !== h.served) tell(h, TOOLS_CHANGED);
      }
      // A session opened where ended ones held other tools than these: its agent may be one of them, back, holding them.
      // One that asks the list itself first hears nothing of it (`owed`, paid by its list).
      for (const x of h.sessions) {
        if (!x.inherits) continue;
        const print = toolsPrint(conn);
        if ([...x.inherits].some((p) => p !== print)) say(x, TOOLS_CHANGED);
        x.inherits = null;
      }
    }
    return { conn, problem: s.problem, cause: s.cause ?? s.problem };
  };
  /**
   * How the chat's agent was given a server, told to the chat's newest turn (`DoorChat.reach`): a turn's fault is its own,
   * never the agent's request's. @param {Held} h @param {McpReach} r
   */
  const tellReach = (h, r) => {
    try {
      chats.get(h.chat)?.reach?.({ ...r, identity: reachKey(h.spec, auth) });
    } catch (/** @type {any} */ e) {
      log("warn", `[mcp door] how ${h.name} was given could not be told to its chat's turn: ${e?.message || e}`);
    }
  };
  /** Ask once per outage, whether discovered by a tools list, a lookup or a call.
   * @param {Held} h @param {string | null} problem @param {boolean} stale @param {boolean} [signIn] */
  const report = (h, problem, stale, signIn = false) => {
    const down = problem ? { problem: redactSecrets(problem), stale, ...(signIn ? { signIn: true, identity: reachKey(h.spec, auth) } : {}) } : null;
    if (h.down === undefined || down?.problem !== h.down?.problem || down?.stale !== h.down?.stale || down?.identity !== h.down?.identity) {
      h.down = down;
      tellReach(h, { server: h.name, ...(down || { problem: null, stale: false }) });
    }
  };
  /** @param {Held} h */
  const reached = async (h) => {
    const { conn, problem } = await connOf(h);
    if (!conn) throw rpcError(-32603, redactSecrets(`MCP server ${h.name} did not answer: ${problem || "no connection"}`));
    return conn;
  };
  /** What a call serves of its server's questions: the person's answer, on the chat's turn. @param {Held} h */
  const servesOf = (h) => {
    const c = chats.get(h.chat);
    return callServes(h.name, (form, gone) => (c?.ask ? c.ask(form, { signal: gone }) : Promise.resolve(null)), (line) => c?.said(line));
  };

  /**
   * An agent's session ended: its requests stopped — each answered why (`why`), since the agent still waits on it —,
   * its streams closed. One the door ended under its agent leaves what it held with its server (`carried`), for the
   * agent that comes back in a session of its own: not one its agent ended (`theirs`).
   * @param {DoorSession} s @param {string} why @param {{ theirs?: boolean }} [o]
   */
  const end = (s, why, { theirs = false } = {}) => {
    sessions.delete(s.id);
    s.held.sessions.delete(s);
    if (!theirs && s.holds) {
      const kept = s.held.carried;
      kept.delete(s.holds);
      kept.add(s.holds);
      for (const p of kept) {
        if (kept.size <= CARRIED_MAX) break;
        kept.delete(p);
      }
    }
    for (const ctl of s.calls.values()) ctl.abort(new Error(why));
    s.calls.clear();
    for (const res of s.streams) res.end();
    s.streams.clear();
  };
  /**
   * A server let go of: its sessions ended, its connection closed. → settled once it has gone (a stdio server's tree).
   * @param {Held} h @param {string} why
   */
  const letGo = (h, why) => {
    for (const s of [...h.sessions]) end(s, why);
    chats.get(h.chat)?.servers.delete(h.name);
    const slot = slotOf(h);
    memo.delete(slot);
    memo.set(slot, { key: h.key, served: h.served, edits: h.edits, carried: h.carried });
    for (const k of memo.keys()) {
      if (memo.size <= MEMO_MAX) break;
      memo.delete(k);
    }
    return conns.close(slot).catch(() => {});
  };
  /**
   * A chat's servers let go of. → settled once each has gone: a sub-agent's, before its worktree is given back.
   * @param {string} chat @param {string} [why]
   */
  const drop = async (chat, why = `the chat's servers were let go of at Filament's MCP door`) => {
    const c = chats.get(chat);
    if (!c) return;
    chats.delete(chat);
    // The calls of its servers it was handed back go with them; Filament's own end with their turn.
    handed.stop(chat, why, { servers: true });
    await Promise.all([...c.servers.values()].map((h) => letGo(h, why)));
  };
  /**
   * Whether a chat is at work: one of its turns runs, or a call of its servers does — an agent's, one through Filament's
   * door, or one handed back that still runs (an answered one waiting to be waited for is not work).
   * @param {string} chat @param {DoorChat} c
   */
  const atWork = (chat, c) => !!c.busy?.() || c.calls > 0 || handed.atWork(chat) || [...c.servers.values()].some((h) => [...h.sessions].some((s) => s.calls.size > 0));
  /**
   * The calls of a chat handed back that no turn of it has waited on for its idle clock, while none of its turns runs:
   * stopped where they still run, and an answer nobody came for forgotten. @param {string} chat @param {DoorChat} c
   */
  const sweepRunning = (chat, c) => {
    if (!c.busy?.()) handed.sweep(chat, c.idleMs + IDLE_MARGIN_MS, `no turn of the chat waited for it in ${Math.round(c.idleMs / 60_000)} minutes`);
  };
  /** A chat whose servers are asked something: its idle clock starts again. @param {Held} h */
  const used = (h) => {
    const c = chats.get(h.chat);
    if (c) c.usedAt = now();
  };
  /**
   * The chats gone unasked past their clock let go of — none while a call of theirs runs, whose end starts the clock
   * again. A test calls it with its own clock.
   */
  const sweep = () => {
    conns.sweep?.();
    for (const [chat, c] of [...chats]) {
      sweepRunning(chat, c);
      if (atWork(chat, c)) c.usedAt = now();
      else if (now() - c.usedAt > c.idleMs + IDLE_MARGIN_MS) void drop(chat, `the chat went unused ${Math.round(c.idleMs / 60_000)} minutes, and Filament let go of its MCP servers`);
    }
  };
  const sweeper = setInterval(sweep, SWEEP_MS);
  sweeper.unref?.();
  /** A session in use: kept, the least recently used let go past the cap. @param {DoorSession} s */
  const touch = (s) => {
    sessions.delete(s.id);
    sessions.set(s.id, s);
    for (const old of sessions.values()) {
      if (sessions.size <= SESSIONS_MAX) break;
      end(old, `the agent's MCP session went unused longest of the ${SESSIONS_MAX.toLocaleString("en-US")} Filament's MCP door holds, and was let go of: initialize again`);
    }
    return s;
  };

  /**
   * A call of one of a chat's servers' tools: its answer, or — where it runs past `handBackMs` from the agent's request
   * (`arrived`) — handed back, running on and kept by the chat for its agent to wait on (`waitFor`), so the agent's own
   * clock never ends it. Until then the agent's `signal` stops it; after, the chat's servers let go of, or the person's
   * own clock on the server, do — which, ending it before the hand-back, the agent hears as its answer. One of a chat
   * the door no longer holds is not handed back.
   * @param {DoorChat | undefined} c @param {Held} h @param {string} tool @param {Record<string, any>} args
   * @param {HandedRun} run
   * @param {{ signal: AbortSignal | null, handBackMs: number | null, arrived?: number | null, callId?: string | null }} o
   * @returns {Promise<{ answer: any } | { running: Running }>}
   */
  const handedCall = (c, h, tool, args, run, { signal, handBackMs, arrived = null, callId = null }) =>
    handed.hand(h.chat, { server: h.name, tool, args, callId }, run, { signal, handBackMs: c ? handBackMs : null, arrived, onEnd: () => used(h) });
  /**
   * One of the agent's requests answered: its result, or its error as JSON-RPC says it; null where the agent cancelled
   * it, which MCP answers with nothing, or hung up, where nobody would read it. One the door stopped — its server let
   * go of, its session ended — is answered why: the agent still waits on it. `gone`: the request that carried it hung
   * up; `push`: a progress notification for it, on that request's stream, where it streams.
   * @param {DoorSession} s @param {any} m @param {AbortSignal} gone @param {((msg: any) => void) | null} push
   */
  const answer = async (s, m, gone, push) => {
    if (m.jsonrpc !== "2.0") return { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32600, message: "invalid request" } };
    const id = idKey(m.id);
    const ctl = new AbortController();
    s.calls.set(id, ctl);
    try {
      return { jsonrpc: "2.0", id: m.id, result: await dispatch(s, m, AbortSignal.any([gone, ctl.signal]), push) };
    } catch (/** @type {any} */ e) {
      if (gone.aborted || (ctl.signal.aborted && ctl.signal.reason?.message === CANCELLED)) return null;
      const stopped = ctl.signal.aborted ? `MCP server ${s.held.name}: stopped, as ${ctl.signal.reason?.message || "the door let it go"}` : null;
      return { jsonrpc: "2.0", id: m.id, error: { code: Number.isInteger(e?.code) && !stopped ? e.code : -32603, message: stopped || String(e?.message || e) } };
    } finally {
      if (s.calls.get(id) === ctl) s.calls.delete(id);
    }
  };
  /**
   * A server's answer as the session's agent's model reads it whole (s6 g-results): where its program would take only a
   * head of its words (`limits.results`, core/result-fit.js `resultBudget`) and the session has Filament's door, whose
   * filament_recall reads a pointer back, the whole is kept under the chat's name and its words go as their head and the
   * pointer, its other parts after them as they were — its structured content, which says the same whole, left out
   * with it. One the store could not keep goes as its head within the budget all the same, and words that say why the
   * rest is not there.
   * @param {Held} h @param {DoorSession} s @param {any} result @param {((text: string) => string) | null} clean
   */
  const servedAnswer = async (h, s, result, clean) => {
    // A binary part its program would leave out or hand as raw bytes, kept as a file first (app/served-answer.js), a
    // PDF's text beside it through the chat's redaction.
    const filed = await filedParts(result, { limits: s.limits, results, key: h.chat, redact: clean, log });
    const budget = s.door && results ? resultBudget(s.limits) : null;
    const whole = budget ? answerText(filed) : "";
    if (!budget || !results || Buffer.byteLength(whole) <= budget) return filed;
    try {
      return fittedResult(filed, budget, await results.put(h.chat, whole));
    } catch (/** @type {any} */ e) {
      log("warn", `[mcp door] ${h.name}'s answer could not be kept whole, so its head goes: ${e?.message || e}`);
      return fittedResult(filed, budget, null, String(e?.message || e));
    }
  };
  /** @param {DoorSession} s @param {any} m @param {AbortSignal} signal @param {((msg: any) => void) | null} push */
  const dispatch = async (s, m, signal, push) => {
    const h = s.held;
    const token = m.params?._meta?.progressToken;
    // A call's progress, strictly rising as MCP asks: its server's, and Filament's word between that it still runs.
    const rising = createProgress();
    let saidAt = now();
    const tell = (/** @type {any} */ p) => {
      saidAt = now();
      push?.({ jsonrpc: "2.0", method: "notifications/progress", params: { ...p, progressToken: token } });
    };
    const onProgress = push && token != null ? (/** @type {any} */ p) => tell(rising.said(p)) : null;
    // A list asked is a list's change heard: what it owed of it is paid.
    const listed = /^(\w+)\/list$/.exec(String(m.method));
    if (listed) s.owed.delete(`notifications/${listed[1]}/list_changed`);
    switch (m.method) {
      case "initialize": {
        const conn = await reached(h);
        const asked = m.params?.protocolVersion;
        s.version = PROTOCOLS.includes(asked) ? asked : MCP_PROTOCOL_VERSION;
        const said = conn.server;
        return {
          protocolVersion: s.version,
          capabilities: offered(said?.capabilities),
          serverInfo: conn.serverInfo && typeof conn.serverInfo === "object" ? conn.serverInfo : { name: h.name, version: "" },
          ...(said?.instructions ? { instructions: said.instructions } : {}),
        };
      }
      case "ping":
        return {};
      case "tools/list": {
        // Every tool in one page, each as the server listed it, its description whole (the owner's of 11-27), shaped for
        // the agent's program where its address named its limits: a name it takes, mapped back as a call comes, and the
        // schema keywords its model never reads said in words (core/tool-shape.js, s6 g-shape; with no door yet, its
        // words go whole). For an agent with a budget for its servers' tools, its share of its session's split (s6 g-agy):
        // the rest at Filament's door, so none crowds Filament's own out of its prompt (the owner's chat of 11-25) and its
        // program leaves none out unseen.
        const conn = await reached(h);
        h.served = s.holds = toolsPrint(conn);
        const raw = rawToolsOf(conn);
        const served = servedOf(s, h.name, raw);
        s.own = served.own;
        // Named by their own names, as the person knows them, whatever the agent was given them by: those its split left
        // to the door, and those its program would take under no name or past its schema's cap (core/tool-shape.js).
        const elsewhere = raw.map((t) => String(t.name)).filter((n) => !served.listed.has(n));
        const left = elsewhere.join(", ");
        const c = chats.get(h.chat);
        if (left && left !== s.left) c?.said(`mcp: ${served.tools.length} of ${h.name}'s ${raw.length} tools declared to the agent; ${s.door ? "at Filament's door, each reached through its mcp tool" : "with no door of Filament's in its session, reached no way"}: ${left}`);
        s.left = left;
        tellReach(h, { server: h.name, tools: raw.length, direct: served.tools.length, door: s.door ? elsewhere.length : 0, left: s.door ? 0 : elsewhere.length, problem: h.down?.problem ?? null, stale: !!h.down?.stale, ...(h.down?.signIn ? { signIn: true } : {}) });
        return { tools: served.tools };
      }
      case "tools/call": {
        // The agent's clock runs from its request: the server's start counts against it.
        const arrived = now();
        // A server its turn goes without is not reached at all.
        const off = chats.get(h.chat)?.off?.(h.name) ?? null;
        if (off) return { content: [{ type: "text", text: off }], isError: true };
        const conn = await reached(h);
        const args = m.params?.arguments && typeof m.params.arguments === "object" ? m.params.arguments : {};
        // A name Filament gave a tool for the agent's program is called by the tool's own — found from the server's tools
        // as they stand where this session listed none (an agent back on a session of its own calls by what it held).
        const name = String(m.params?.name ?? "");
        if (!s.own) s.own = s.limits ? servedOf({ ...s, declared: null }, h.name, rawToolsOf(conn)).own : {};
        // Its answer leaves through the chat's redaction (k15, TL-16), read before it runs: a chat whose settings cannot
        // be read is answered nothing run.
        /** @type {((text: string) => string) | null} */
        let clean = null;
        try {
          clean = chats.get(h.chat)?.redact?.() ?? null;
        } catch {
          return { content: [{ type: "text", text: SETTINGS_UNREAD }], isError: true };
        }
        // The agent's clock on this call (core/call-clock.js, s6 g-time): where progress holds it off and the agent hears
        // the call's, Filament says it each beat the server is quiet; where nothing does and the session has Filament's
        // door, the call is handed back before it, running on for the agent to wait on through the door.
        const clock = clockOf(s.limits, { liftedMs: s.clockMs, beats: !!onProgress });
        const beatMs = onProgress ? clock.beatMs : null;
        const beat = beatMs ? setInterval(() => void (now() - saidAt >= beatMs - 50 && tell(rising.beat(now() - arrived))), beatMs) : null;
        beat?.unref?.();
        const tool = Object.hasOwn(s.own, name) ? s.own[name] : name;
        const c = chats.get(h.chat);
        // Where the agent's program asks nobody for its calls (its address `judged`), the chat's switch judges this one
        // first, by the name and reading that Filament's door judges a call through its mcp tool by (http/mcp.js): the
        // person's card waits within the call, and a refusal is its answer, the server never called. Where nothing stands
        // to judge it — the chat's newest turn ran on an agent that asks for its own — it is refused.
        const judge = s.judged ? (c?.judge ?? null) : null;
        const called = `mcp__${h.name}__${tool}`;
        if (s.judged && !judge) {
          if (beat) clearInterval(beat);
          return { content: [{ type: "text", text: `Not run: nothing stands to judge ${called} for this chat now (its newest turn runs on an agent that asks for its own calls), so Filament did not run it.` }], isError: true };
        }
        const reads = conn.tools.find((t) => t.raw?.name === tool)?.raw?.annotations?.readOnlyHint === true;
        /** @type {HandedRun} */
        const run = async (sig, card) => {
          if (judge) {
            card(true);
            try {
              sig.throwIfAborted();
              await judge([{ name: called, input: args, reads }], `call ${called}`, { signal: sig });
            } catch (/** @type {any} */ e) {
              // The switch's refusal, in the words its model reads: no failure of the server's, which a call handed back
              // and waited on later must not be told for (http/mcp.js `#doorWait`).
              throw sig.aborted ? e : refusedError(e);
            } finally {
              card(false);
            }
            sig.throwIfAborted();
            if (chats.get(h.chat)?.servers.get(h.name) !== h) throw rpcError(-32602, `no MCP server named ${h.name} is at Filament's door for this chat now: its next turn gives the chat's servers again`);
          }
          // Reached again past a card, which may have waited minutes: the server may have started anew meanwhile.
          const live = judge ? await reached(h) : conn;
          return live.call(tool, args, { raw: true, signal: sig, onProgress, serve: servesOf(h), idle: c?.idle ?? null });
        };
        /** @type {{ answer: any } | { running: Running }} */
        let got;
        try {
          got = await handedCall(c, h, tool, args, run, { signal, handBackMs: s.door ? clock.handBackMs : null, arrived });
        } catch (/** @type {any} */ e) {
          const refused = refusedOf(e);
          if (refused !== null) return { content: [{ type: "text", text: refused }], isError: true };
          // What the server said in its error reaches the model too, through the same redaction.
          if (clean && e instanceof Error) e.message = clean(e.message);
          throw e;
        } finally {
          if (beat) clearInterval(beat);
        }
        if ("running" in got) {
          const running = got.running;
          chats.get(h.chat)?.handedBack?.({ name: `mcp__${h.name}__${name}`, args, pair: (callId) => void (running.callId ||= String(callId)) });
          return { content: [{ type: "text", text: handedBackWords(h.name, tool, running.id, now() - running.started, { asks: running.asks() }) }] };
        }
        return servedAnswer(h, s, redactedResult(got.answer, clean), clean);
      }
      default: {
        // Resources, prompts, completions, the server's logging level, and whatever else it serves: asked as the agent asked.
        // A server its turn goes without answers only its lists and its logging level, which its session was opened with:
        // nothing of it is read or run.
        const off = /\/list$|^logging\/setLevel$/.test(String(m.method)) ? null : (chats.get(h.chat)?.off?.(h.name) ?? null);
        if (off) throw rpcError(-32000, off);
        const conn = await reached(h);
        if (!conn.request) throw rpcError(-32601, `MCP server ${h.name} does not answer ${String(m.method).slice(0, 60)} now: it does not answer at all`);
        return await conn.request(String(m.method), m.params, { signal, onProgress, serve: servesOf(h), idle: chats.get(h.chat)?.idle ?? null });
      }
    }
  };

  return {
    /** @param {string | null} chat @param {McpSpec} spec */
    tested(chat, spec) {
      conns.tested(spec);
      const h = chat && chats.get(chat)?.servers.get(spec.name);
      if (h && specKey(h.spec) === specKey(spec)) h.down = undefined;
    },
    /**
     * A chat's servers as its turn lists them (`list`, the chat's `plugins.mcp` entries), each as its agent is given it:
     * at the door's address, by its own name, with no secret. The door holds each one's spec, and the turn's folder,
     * the environment a server over stdio starts from (`env`: its agent's, which started them before the door; else
     * Filament's own commands'), how a question reaches the person and the record (`ask`, `said`) for what the servers
     * ask; one no longer listed answers no more. `idleMs`: how long the chat's servers stay unasked, the clock its agent
     * holds its session by; `busy`: whether one of the chat's turns runs now, which keeps them however long it runs;
     * `idle`: the turn's clock on a call of a server with none of its own, where nobody watches it (`DoorChat`); `redact`: the chat's redaction as its settings stand, which each call's answer goes through; `handedBack`: told of
     * each call of its agent's own handed back as it ran past its clock (`HandedBack`); `reach`: told how its agent was
     * given each server (`McpReach`); `judge`: where its agent's program asks nobody for its calls, what judges each
     * (`DoorJudge`); `off`: the words refusing each call of a server its turn goes without (`DoorChat`). A spec the person edited is connected again before the turn goes on: where its tools are what an agent was served,
     * nothing the agent holds changes; where they changed, its `edits` says so — as for one given again after its chat
     * went, from what the door remembers of it.
     * @param {string} base  Filament's own address @param {string} chat
     * @param {readonly (McpSpec & { note?: string, load?: string })[]} list
     * @param {{ cwd?: string, roots?: string[], env?: Record<string, string | undefined> | null, ask?: DoorAsk | null, said?: (line: string) => void, idleMs?: number, busy?: (() => boolean) | null, idle?: { ms: number, words: string } | null, redact?: (() => ((text: string) => string) | null) | null, handedBack?: ((h: HandedBack) => void) | null, reach?: ((r: McpReach) => void) | null, judge?: DoorJudge | null, off?: ((server: string) => string | null) | null }} [o]
     * @returns {Promise<DoorGiven[]>}
     */
    async set(base, chat, list, { cwd = "", roots, env = null, ask = null, said = () => {}, idleMs = CHAT_IDLE_MS, busy = null, idle = null, redact = null, handedBack = null, reach = null, judge = null, off = null } = {}) {
      if (!list.length) {
        void drop(chat, "the chat no longer lists its MCP servers");
        return [];
      }
      const c = chats.get(chat) || { servers: new Map(), cwd, env, ask, said, usedAt: now(), idleMs, busy, idle, calls: 0, redact, handedBack, reach, judge, off };
      chats.delete(chat);
      chats.set(chat, Object.assign(c, { cwd, roots, env, ask, said, usedAt: now(), idleMs, busy, idle, redact, handedBack, reach, judge, off }));
      // Past the most chats, the one given longest ago goes — one at work stays, and the door holds one more meanwhile.
      for (const [k, held] of [...chats]) {
        if (chats.size <= CHATS_MAX) break;
        if (k === chat || atWork(k, held)) continue;
        void drop(k, `Filament's MCP door holds the servers of ${CHATS_MAX.toLocaleString("en-US")} chats at most, and let go of the one given longest ago`);
      }
      const names = new Set(list.map((s) => s.name));
      for (const h of [...c.servers.values()]) if (!names.has(h.name)) void letGo(h, `the chat no longer lists ${h.name}`);
      /** @type {Held[]} */
      const edited = [];
      for (const s of list) {
        const spec = specOf(s);
        const k = shortHash(JSON.stringify(spec));
        const h = c.servers.get(s.name);
        if (!h) {
          /** @type {Held} */
          const made = { chat, name: s.name, sig: sign(chat, s.name), spec, key: k, served: "", edits: 0, sessions: new Set(), carried: new Set() };
          const was = memo.get(slotOf(made));
          if (was) {
            memo.delete(slotOf(made));
            Object.assign(made, { served: was.served, edits: was.edits, carried: was.carried });
            if (was.key !== k && was.served) edited.push(made);
          }
          c.servers.set(s.name, made);
        } else if (h.key !== k) {
          h.down = undefined;
          h.spec = spec;
          h.key = k;
          if (h.served) edited.push(h);
        }
      }
      await Promise.all(
        edited.map(async (h) => {
          // One that does not answer now changes nothing the agent holds: its calls say why until it does.
          const { conn } = await connOf(h).catch(() => ({ conn: null }));
          if (conn?.alive() && toolsPrint(conn) !== h.served) h.edits++;
        }),
      );
      // One still down as the turn begins is told to it again: whether the chat's page said so, to its agent now, is the
      // turn's to weigh — a turn before may have ended before it could say it.
      for (const h of c.servers.values()) {
        if (!h.down) continue;
        // The account was signed in again. Let the next request report reach without replaying the old warning.
        if (h.down.signIn && h.down.identity !== reachKey(h.spec, auth)) h.down = undefined;
        else tellReach(h, { server: h.name, ...h.down });
      }
      return list.map((s) => {
        const h = /** @type {Held} */ (c.servers.get(s.name));
        return {
          name: s.name,
          url: `${base}${CONNECTOR_PATH}${encodeURIComponent(chat)}/${encodeURIComponent(s.name)}/${h.sig}`,
          ...(Number(s.toolTimeoutSec) > 0 ? { toolTimeoutSec: Number(s.toolTimeoutSec) } : {}),
          ...(Number(s.startupTimeoutSec) > 0 ? { startupTimeoutSec: Number(s.startupTimeoutSec) } : {}),
          ...(s.note ? { note: s.note } : {}),
          ...(s.load ? { load: s.load } : {}),
          ...(h.edits ? { edits: h.edits } : {}),
        };
      });
    },

    /**
     * A chat's servers let go of, settled once each has gone: a turn's that keeps no session, a sub-agent's run's, as
     * each ends. @type {(chat: string, why?: string) => Promise<void>}
     */
    drop,

    /** The chats gone unasked past their clock let go of (a test's own clock; else every minute by itself). */
    sweep,

    /** Whether the door holds a chat's servers now: one `sweep` let go of is held again by its next turn's `set`. @param {string} chat */
    holds: (chat) => chats.has(chat),

    /**
     * The tools of a chat's servers at the door, for Filament's own (http/mcp.js, s6 g-door): each server's as it lists
     * them, and of them, by their own names, those an agent's session served `as` holds and holds whole (`servedOf`, the
     * computation its own list makes). A server that does not answer is named with why, its words redacted and the same
     * turn after turn while it stays down (never when it is asked again: they stand in the session's context). Only
     * those named (`names`: the servers the session was given, \`McpDoor.servers\`); none for a chat the door holds no
     * servers of now.
     * @param {string} chat @param {ServedAs} as @param {readonly string[]} names
     * @returns {Promise<{ server: string, tools: any[], listed: Set<string>, whole: Set<string>, problem: string | null }[]>}
     */
    async tools(chat, as, names) {
      const c = chats.get(chat);
      if (!c) return [];
      const given = new Set(names);
      return Promise.all(
        [...c.servers.values()].filter((h) => given.has(h.name)).map(async (h) => {
          const { conn, cause } = await connOf(h).catch((/** @type {any} */ e) => ({ conn: null, cause: String(e?.message || e) }));
          if (!conn) return { server: h.name, tools: [], listed: new Set(), whole: new Set(), problem: redactSecrets(cause || "no connection") };
          const raw = rawToolsOf(conn);
          const served = servedOf({ limits: as.limits, door: as.door, declared: declaredOf(c, as.split, h.name) }, h.name, raw);
          return { server: h.name, tools: raw, listed: served.listed, whole: served.whole, problem: null };
        }),
      );
    },

    /**
     * A session's split of its agent's budget for its servers' tools (core/tool-shape.js `shapeTools`, s6 g-agy), held for
     * the chat's servers under its key: each server's declared share, by the tools' own names, which a session opened at
     * an address naming the key is listed (`?split=`), the rest at Filament's door. The newest SPLITS_MAX a chat holds; none
     * for a chat the door holds no servers of. @param {string} chat @param {string} key
     * @param {Record<string, readonly string[]>} declared @returns {boolean} whether it is held
     */
    holdSplit(chat, key, declared) {
      const c = chats.get(chat);
      if (!c) return false;
      const splits = (c.splits ||= new Map());
      splits.delete(key);
      splits.set(key, new Map(Object.entries(declared).map(([server, names]) => [server, new Set(names)])));
      for (const k of splits.keys()) {
        if (splits.size <= SPLITS_MAX) break;
        splits.delete(k);
      }
      return true;
    },

    /**
     * The words refusing a call of one of a chat's servers its turn goes without (`set`'s `off`), or null: asked before
     * the person's hooks and cards see a call through Filament's `mcp` tool, as `callHanded` refuses it at the server.
     * @param {string} chat @param {string} server @returns {string | null}
     */
    offOf(chat, server) {
      return chats.get(chat)?.off?.(server) ?? null;
    },

    /**
     * One of a chat's servers' tools called through Filament's own door (http/mcp.js, s6 g-door), by its own name, on
     * the connection the agent's calls of it take, its questions asked on the chat's turn: the server's answer as it
     * gave it. It keeps the chat's servers while it runs, as an agent's own call does. Throws in words where the chat
     * holds no such server at the door now, or the server does not answer. Its progress reaches `onProgress` as the
     * server says it.
     * @param {string} chat @param {string} server @param {string} tool @param {Record<string, any>} args
     * @param {{ signal?: AbortSignal | null, onProgress?: ((p: any) => void) | null }} [o]
     */
    async call(chat, server, tool, args, { signal = null, onProgress = null } = {}) {
      const got = await this.callHanded(chat, server, tool, args, { signal, onProgress, handBackMs: null });
      return "answer" in got ? got.answer : null;
    },

    /**
     * As `call`, handed back where it runs past `handBackMs` from the agent's request (`arrived`, s6 g-time): it runs
     * on, kept by the chat, and its agent waits on it with `waitFor` — the agent's own clock, which would end it, never
     * comes. `first`: what settles before the server is reached and called — the person's card (t-card-clock) —, within
     * the call, so the hand-back counts its wait too and the call's own signal withdraws it; what it throws is the call's
     * failure, the server neither reached nor called.
     * @param {string} chat @param {string} server @param {string} tool @param {Record<string, any>} args
     * `callId`: the agent's call it comes in, which a wait's hooks pair its answer by.
     * @param {{ signal?: AbortSignal | null, onProgress?: ((p: any) => void) | null, handBackMs?: number | null, arrived?: number | null, callId?: string | null, first?: ((signal: AbortSignal) => Promise<void>) | null }} [o]
     * @returns {Promise<{ answer: any } | { running: Running }>}
     */
    async callHanded(chat, server, tool, args, { signal = null, onProgress = null, handBackMs = null, arrived = null, callId = null, first = null } = {}) {
      const c = chats.get(chat);
      const h = c?.servers.get(server);
      const gone = () => rpcError(-32602, `no MCP server named ${server} is at Filament's door for this chat now: its next turn gives the chat's servers again`);
      if (!c || !h) throw gone();
      const off = c.off?.(server) ?? null;
      if (off) throw refusedError({ words: off });
      used(h);
      c.calls++;
      try {
        /** @type {HandedRun} */
        const run = async (sig, card) => {
          if (first) {
            card(true);
            try {
              // A call nobody waits on puts up no card; one answered is run only while it is still waited on and its
              // server still the chat's, as the card may have waited minutes.
              sig.throwIfAborted();
              await first(sig);
            } finally {
              card(false);
            }
            sig.throwIfAborted();
            if (chats.get(chat)?.servers.get(server) !== h) throw gone();
          }
          const conn = await reached(h);
          return conn.call(tool, args, { raw: true, signal: sig, onProgress, serve: servesOf(h), idle: c.idle ?? null });
        };
        return await handedCall(c, h, tool, args, run, { signal, handBackMs, arrived: arrived ?? null, callId });
      } finally {
        c.calls--;
        used(h);
      }
    },

    /**
     * A call of one of Filament's own tools (http/mcp.js, t-own-card-clock), handed back as a call of the chat's servers
     * is (`callHanded`), past the agent's clock — only once it has asked on its permission card (`run` says as it goes
     * up, `card`), whose wait on the person spent that clock, up still or answered and at work: Filament's own tools
     * that ask on none keep the agent's clock themselves. It stops and is forgotten as its turn ends (`endsWith`),
     * however long its card waited; the chat needs no server at the door. Its agent waits on it with `waitFor`, as on
     * any other.
     * @param {string} chat @param {string} tool @param {Record<string, any>} args @param {HandedRun} run
     * @param {{ signal: AbortSignal | null, endsWith: AbortSignal, handBackMs: number | null, arrived?: number | null }} o
     * @returns {Promise<{ answer: any } | { running: Running }>}
     */
    callOwn(chat, tool, args, run, { signal, endsWith, handBackMs, arrived = null }) {
      return handed.hand(chat, { server: "filament", tool, args, own: true }, run, { signal, endsWith, handBackMs, arrived, onceAsked: true });
    },

    /**
     * A call its chat's agent was handed back, waited on for `ms` at most (s6 g-time): its answer once it ends, or its
     * failure (`failed`), for one wait alone to hand over — `handedOver` then says whether it reached the agent —, or
     * that it still runs, how long so far. Where another wait is handing its answer over, this one waits for that to
     * settle: null where it reached the agent, the answer where it did not, `handing` where it has not settled within
     * `ms`. Null where the chat holds no such call. `signal`: the wait's, which ends the wait alone, never the call.
     * @type {ReturnType<typeof createHandedCalls>["waitFor"]}
     */
    waitFor: (chat, id, ms, o) => handed.waitFor(chat, id, ms, o),

    /**
     * A call's answer a wait handed over (`waitFor`): forgotten where it reached the agent, kept for its next wait where
     * the agent hung up first. @type {ReturnType<typeof createHandedCalls>["handedOver"]}
     */
    handedOver: (chat, id, reached) => handed.handedOver(chat, id, reached),

    /**
     * The calls a chat's agent was handed back, stopped and forgotten — Filament's own too —, and what its agent still
     * waits on at the door stopped: the person stopped the chat, and nothing the agent began runs on past that — one it
     * had made still to be handed back neither. @param {string} chat @param {string} why
     */
    stopCalls(chat, why) {
      handed.stop(chat, why);
      const c = chats.get(chat);
      if (!c) return;
      for (const h of c.servers.values()) for (const s of h.sessions) for (const ctl of s.calls.values()) ctl.abort(new Error(why));
    },

    /** Every session ended and every server's connection closed, settled once each has gone (a stdio server's tree). */
    async close() {
      clearInterval(sweeper);
      for (const s of [...sessions.values()]) end(s, "Filament is stopping");
      handed.close("Filament is stopping");
      chats.clear();
      await conns.closeAll();
    },

    /**
     * An agent's request at a server's address (`rest`: the path after CONNECTOR_PATH), MCP's streamable HTTP: a POST of
     * JSON-RPC answered as a stream where the agent takes one (its progress on it), else in JSON; a GET, its stream for
     * what the server says by itself; a DELETE, its session's end.
     * @param {import("node:http").IncomingMessage} req @param {ServerResponse} res @param {string} rest @param {string} body
     */
    async handle(req, res, rest, body) {
      const parts = rest.split("/");
      let chat = "";
      let name = "";
      try {
        chat = decodeURIComponent(parts[0] || "");
        name = decodeURIComponent(parts[1] || "");
      } catch {}
      const h = parts.length === 3 ? chats.get(chat)?.servers.get(name) : undefined;
      // A wrong signature is answered as no server at all: the answer tells no one which chats hold which servers.
      if (!h || !same(String(parts[2] || ""), h.sig)) return sendJson(res, 404, { error: "no MCP server at this address now: the chat's next turn gives its servers again" });
      used(h);
      const method = String(req.method || "GET").toUpperCase();
      const sid = String(req.headers["mcp-session-id"] || "");
      const streams = /text\/event-stream/i.test(String(req.headers.accept || ""));
      /** The agent's session by its header, on this server alone. */
      const ofAgent = () => {
        const s = sid ? sessions.get(sid) : undefined;
        return s && s.held === h ? touch(s) : null;
      };
      /** @param {string} message */
      const noSession = (message) => sendJson(res, sid ? 404 : 400, { jsonrpc: "2.0", id: null, error: { code: -32001, message } });
      if (method === "DELETE") {
        const s = ofAgent();
        if (!s) return noSession("no such session");
        end(s, "the agent ended its MCP session", { theirs: true });
        res.writeHead(200);
        return res.end();
      }
      if (method === "GET") {
        const s = ofAgent();
        if (!s) return noSession(sid ? "no such session: initialize again" : "initialize first: name the session (Mcp-Session-Id)");
        if (!streams) return sendJson(res, 406, { error: "the stream of what the server says is text/event-stream: accept it" });
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "mcp-session-id": s.id });
        res.write(": open\n\n");
        s.streams.add(res);
        for (const owed of s.owed) sse(res, { jsonrpc: "2.0", method: owed });
        s.owed.clear();
        // Ended by the door (`end`) before its close is heard: nothing more is written to it.
        const ping = setInterval(() => {
          if (res.writableEnded || res.destroyed) return void clearInterval(ping);
          if (!res.writableNeedDrain && !writeHeld(res, ": ping\n\n")) {
            clearInterval(ping);
            s.streams.delete(res);
          }
        }, pingMs);
        ping.unref?.();
        res.on("close", () => {
          clearInterval(ping);
          s.streams.delete(res);
        });
        return;
      }
      if (method !== "POST") return sendJson(res, 405, { error: `${method} is not a request MCP makes` }, { allow: "GET, POST, DELETE" });
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
      }
      const list = Array.isArray(msg) ? msg : [msg];
      const initializing = list.some((m) => m?.method === "initialize");
      /** @type {DoorSession | null} */
      let s;
      if (initializing) {
        const words = new URL(String(req.url || "/"), "http://door").searchParams;
        // The agent's program's limits, as its address names them, and its share of its session's split, held for the
        // session: its shape and what it declares are fixed as it opens.
        const limits = limitsNamed(words.get("shape"));
        const declared = declaredOf(chats.get(h.chat), words.get("split"), h.name);
        // The clock Filament set on the agent's entry for this server, where it set one (Codex's tool_timeout_sec).
        const clock = Number(words.get("clock"));
        s = touch({ id: randomBytes(16).toString("hex"), held: h, version: "", streams: new Set(), calls: new Map(), declared, left: "", owed: new Set(), holds: "", inherits: h.carried.size ? new Set(h.carried) : null, limits, own: null, door: words.get("door") === "1", clockMs: Number.isFinite(clock) && clock > 0 ? clock * 1000 : null, judged: words.get("judged") === "1" });
        h.sessions.add(s);
      } else s = ofAgent();
      if (!s) return noSession(sid ? "no such session: initialize again" : "initialize first: name the session (Mcp-Session-Id)");
      const ours = s;
      for (const m of list)
        if (m && typeof m === "object" && m.id == null && m.method === "notifications/cancelled") ours.calls.get(idKey(m.params?.requestId))?.abort(new Error(CANCELLED));
      // The agent's requests; its notifications (and answers to nothing the door asked) are heard and let be — its roots,
      // since the chat's folder is the server's; anything neither is answered as invalid.
      const asks = list.filter((m) => m && typeof m === "object" && typeof m.method === "string" && m.id != null);
      const bad = list.filter((m) => !m || typeof m !== "object" || (m.method == null && m.id == null));
      const head = { "mcp-session-id": ours.id };
      if (!asks.length && !bad.length) {
        res.writeHead(202, head);
        return res.end();
      }
      const invalid = bad.map(() => ({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } }));
      const hung = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) hung.abort(new Error("the agent hung up"));
      });
      // A call's answer as a stream, where the agent takes one: its progress as it comes, and a comment while it is quiet,
      // so a call longer than the agent's HTTP client waits on a silent body is not cut. An initialize is answered in
      // JSON, which MCP lets a server answer any request in: one that failed leaves no session for the agent to use.
      if (streams && !initializing) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", ...head });
        const ping = setInterval(() => {
          if (res.writableEnded || res.destroyed) return void clearInterval(ping);
          if (!res.writableNeedDrain && !writeHeld(res, ": ping\n\n")) clearInterval(ping);
        }, pingMs);
        ping.unref?.();
        try {
          await Promise.all(
            asks.map(async (m) => {
              const a = await answer(ours, m, hung.signal, (n) => sse(res, n));
              if (a) sse(res, a);
            }),
          );
        } finally {
          clearInterval(ping);
        }
        for (const a of invalid) sse(res, a);
        return res.end();
      }
      const out = [...(await Promise.all(asks.map((m) => answer(ours, m, hung.signal, null)))).filter(Boolean), ...invalid];
      const opened = !initializing || !!ours.version;
      if (!opened) end(ours, "its initialize failed");
      if (!out.length) {
        res.writeHead(202, opened ? head : {});
        return res.end();
      }
      return sendJson(res, 200, Array.isArray(msg) ? out : out[0], opened ? head : {});
    },
  };
}
