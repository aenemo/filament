// @ts-check
// The conversation → agent-session map of one ACP bridge, with its persistence. A conversation (one chat, keyed by
// `conversationKey`) maps to the agent session that continues it; the map survives a restart (the agent reopens the
// session). Idle past its own limit, an outside client's conversation is forgotten, and a harness chat's keeps its
// session (`idleStep`, ../idle.js).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readSessionOffer, modelSelection } from "./negotiate.js";
import { idleStep } from "../idle.js";
import { sessionSaves, writeWhole } from "../whole-file.js";
import { addressGiven, addressKept } from "../turn-bridge.js";
import { RELAY_ADDRESS_VAR } from "./mcp-relay.js";
import { relayServer, withSettingsHeaders, withSettingsHooks } from "./toolset.js";

/** The updates that are the agent answering: its words, its thinking, its calls, its plan. */
const ANSWERS = new Set(["agent_message_chunk", "agent_thought_chunk", "tool_call", "plan"]);

/**
 * The address of Filament's own server as a session opened with it: over HTTP its `url`; through the relay over stdio
 * (toolset.js `relayServer`) the relay's variable. Null for any other server.
 * @param {any} s @returns {string | null}
 */
export const ownAddress = (s) => {
  if (s?.name !== "filament") return null;
  if (typeof s.url === "string") return s.url;
  const v = Array.isArray(s.env) ? s.env.find((/** @type {any} */ e) => e?.name === RELAY_ADDRESS_VAR)?.value : null;
  return typeof v === "string" ? v : null;
};
/** Whether a server a session opened with is Filament's own, reached at its token's address. @param {any} s */
const isOwn = (s) => ownAddress(s) !== null;
/**
 * Filament's own server given another address, as it was given: over HTTP, or the relay as this Filament starts it —
 * its program and script where they are now, which an earlier start's may not be (an AppImage's folder is new each time).
 * @param {any} s @param {string} url
 */
const atAddress = (s, url) => (typeof s.url === "string" ? { ...s, url } : relayServer(url));

/**
 * What a session was opened with, as its record on disk keeps it: Filament's own server alone, by its address without
 * its token, the session's capability (`addressKept`). The chat's own MCP servers (HarnessV4_Overnight_Plan OV-D18)
 * and its upstream's own (`acp.mcpServers`), whose env and headers may carry a secret, are left out. A session opened
 * again from this record (a restart, then a way of its agent's own) is given its upstream's servers again from the
 * configuration and Filament's own a new token (`givenAgain`); it opens without the chat's, and the chat's next turn
 * opens it again with them.
 * @param {any} o
 */
const keptOpened = (o) => {
  const mcpServers = (o.mcpServers || []).filter(isOwn).map((/** @type {any} */ s) => atAddress(s, addressKept(/** @type {string} */ (ownAddress(s)))));
  // Nor the person's own headers its settings carry (toolset.js `planToolset`'s `ownHeaders`, the review of c04dd3507):
  // a gateway's token among them, as a rule. Opened again, it reads them as they stand (`withSettingsHeaders`). Nor
  // Filament's hooks (`claudeHooks`), whose addresses carry the session's token: opened again, it is given them at its
  // new one (`withSettingsHooks`).
  const sessionMeta = o.sessionMeta ? withSettingsHooks(withSettingsHeaders(o.sessionMeta, null), null) : o.sessionMeta;
  return { ...o, mcpServers, ...(o.sessionMeta ? { sessionMeta } : {}), ...(Array.isArray(o.chat) && o.chat.length ? { chat: [] } : {}) };
};

/**
 * A session opened again from its record, outside a turn (a restart, then a way of its agent's own): its upstream's
 * own servers, which the record leaves out (`keptOpened`), given again as the configuration holds them now (`upstream`,
 * ACP's shape) where it names none of theirs, ahead of the rest as a turn's open gives them; and Filament's own server,
 * its token left out on disk, given a new one, which the conversation holds from then on — the session's next turn
 * goes on at that address. A record that holds them keeps what it holds. One opened for another machine's agents' chat
 * (`fenced`) was given none of its upstream's, and is given none again; nor one given them at Filament's door
 * (`ownAtDoor`, s6 g-agy), which a turn gives them again as it gives the chat's.
 * @param {any} conv @param {any[]} [upstream]
 */
export function givenAgain(conv, upstream = []) {
  const servers = Array.isArray(conv.opened?.mcpServers) ? conv.opened.mcpServers : [];
  const fromConfig = conv.opened?.fenced === true || conv.opened?.ownAtDoor === true ? [] : upstream.filter((s) => !servers.some((/** @type {any} */ x) => x?.name === s?.name));
  const at = servers.findIndex(isOwn);
  const again = at >= 0 ? addressGiven(/** @type {string} */ (ownAddress(servers[at]))) : null;
  if (again) conv.mcpToken = again.token;
  conv.opened = ownedWhole({ ...conv.opened, mcpServers: [...fromConfig, ...servers.map((/** @type {any} */ s, /** @type {number} */ i) => (again && i === at ? atAddress(s, again.url) : s))] });
}

/**
 * What a fork of a session opened with Filament's own server is given (the forked steer for coding agents, k16): the
 * session's servers and options as it was opened — so the fork reads its cache —, Filament's own server and its hooks at
 * an address of the fork's own (`token`, `url`), so nothing the fork calls is taken for the session's running turn. Its
 * hooks only where the session's options carry them (`hooked`). Null where the session holds no address of Filament's own.
 * @param {any} opened  the conversation's `opened`
 * @returns {{ token: string, url: string, hooked: boolean, mcpServers: any[], sessionMeta: any } | null}
 */
export function forkGiven(opened) {
  const servers = Array.isArray(opened?.mcpServers) ? opened.mcpServers : [];
  const own = servers.find(isOwn);
  const given = own ? addressGiven(addressKept(/** @type {string} */ (ownAddress(own)))) : null;
  if (!given) return null;
  const hooked = !!opened.sessionMeta?._meta?.claudeCode?.options?.settings?.hooks;
  return {
    token: given.token,
    url: given.url,
    hooked,
    mcpServers: servers.map((/** @type {any} */ s) => (s === own ? atAddress(s, given.url) : s)),
    sessionMeta: opened.sessionMeta ? withSettingsHooks(opened.sessionMeta, hooked ? given.url : null) : {},
  };
}

/**
 * The values the file keeps once for every record that holds them, by field, each as its record keeps it from the
 * conversation's: the commands an agent published, what a session was opened with (`keptOpened`), and what it first
 * read of its tools (core/tools-read.js). An agent's sessions hold the same, and they are most of the map: 3.2 MB of
 * 3.7 MB at 83 chats. A record names its own by their keys (`shares`).
 *
 * A conversation's value of these is replaced whole, never changed in place, and frozen through (`frozenWhole`): a
 * session's commands as the agent says them (`absorbUpdate`), what it was opened with as the bridge gives it
 * (`ownedWhole`: `givenAgain`, its `#openAgain` and `#runTurn`), each as the file is read (`keptConversations`) and as a
 * save first meets it. So the records read from the file hold one object for each value, and a value's text in the file
 * stands until its conversation holds another (`SessionMap`'s `#sharedTexts`); a write into one throws where it would
 * change every chat that holds it.
 * @type {Readonly<Record<string, (v: any) => any>>}
 */
const SHARED = Object.freeze({ commands: (v) => v, opened: keptOpened, toolsRead: (v) => v, toolsTaken: (v) => v });

/**
 * A value of those the file keeps once (`SHARED`), frozen through where it stands: a write into any part of it throws
 * (this code is strict). Every part of it must be its own, as one read from the file or made for it is; one with parts
 * another holds too is given its own first (`ownedWhole`).
 * @template T @param {T} v @returns {T}
 */
export function frozenWhole(v) {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const part of Object.values(v)) frozenWhole(part);
  }
  return v;
}

/**
 * A value of those the file keeps once (`SHARED`) as a conversation is given it, its parts its own: copied, as some are
 * another's too — the configuration's servers, the turn's, a constant's settings — then frozen through (`frozenWhole`).
 * @template T @param {T} v @returns {T}
 */
export function ownedWhole(v) {
  return frozenWhole(structuredClone(v));
}

/**
 * What the map keeps of a conversation across a restart. `commands` are what the agent published for the session: the
 * composer's menu offers them before the agent republishes them after a restart. `mcpNative` and `steering` are kept
 * because they describe what the AGENT's session was given, and that survives a restart (the session is reopened).
 * Without them a restored conversation fell back to "unknown", and unknown was treated as "toolset offered" — so after
 * any restart the six file tools came back for every bridge mode, including `off`, and a steered session kept the
 * tools but lost its instruction (turns is persisted, so the first-turn injection never fires again): an
 * instruction-less leak measurement.
 * `share`: the key in the file of a value it keeps once (`SHARED`), from the conversation's value; the record names its
 * own by their keys in `shares`. Without it, each value is in its record.
 * @param {any} c @param {((field: string, value: object) => string) | null} [share]
 * @returns {any}
 */
export function kept(c, share = null) {
  /** @type {any} */
  const rec = {
    sessionId: c.sessionId,
    cwd: c.cwd,
    turns: c.turns,
    lastUsed: c.lastUsed,
    modelId: c.modelId,
    mode: c.mode,
    // The modes the session offers: Filament's summary, written in the session itself, takes the one that changes
    // nothing (the bug report's L26).
    availableModes: c.availableModes,
    idleMs: c.idleMs,
    upstreamId: c.upstreamId,
    effort: c.effort,
    paramOptions: c.paramOptions,
    // Its MCP token is not kept: it is the capability of Filament's server's address, and a session opened again after
    // a restart is given a new one (`givenAgain`, or the turn that opens it).
    mcpNative: c.mcpNative === true,
    steering: c.steering === true,
    title: c.title,
    commands: c.commands,
    // Cursor's to-do list as it keeps it in the session: its next update may name only the items it changes.
    todos: c.todos,
    // What the session has of Filament's context, and whether it was given the graph's tool, memory's tools, a task's
    // report, a team's worker's ask_lead or its lead's tools (an older session's, opened again once), Filament's agent tool — as the word for what that tool
    // offered — the visual tools or the artifact tool (HarnessV3-ACP AC4-1, AC4-5, AC6-1, AC6-3; D4 of 11-01;
    // HarnessV4_Tasks E15 step 3; HarnessV3-TaskGraph-v2 TG2-D49; HarnessV4_Visuals_Plan E16; HarnessV4_Artifacts_Plan
    // E18), and which of the chat's own MCP servers and added folders, by their keys
    // (HarnessV4_Overnight_Plan OV-D18): a session reopened after a restart keeps what its own history holds. The
    // servers' key is kept empty where its open's record leaves them out (`keptOpened`), so the next turn gives them.
    given: c.given,
    toolsGraph: c.toolsGraph === true,
    toolsMemory: c.toolsMemory === true,
    toolsReport: c.toolsReport === true,
    toolsAsksLead: String(c.toolsAsksLead || ""),
    toolsTeam: c.toolsTeam === true,
    toolsLaunch: String(c.toolsLaunch || ""),
    toolsReads: c.toolsReads === true,
    toolsVisuals: c.toolsVisuals === true,
    toolsArtifacts: c.toolsArtifacts === true,
    toolsThread: c.toolsThread === true,
    toolsFlow: c.toolsFlow === true,
    toolsBrowser: c.toolsBrowser === true,
    toolsAsk: c.toolsAsk === true,
    toolsSkills: c.toolsSkills === true,
    // Its split of its agent's budget for its servers' tools (s6 g-agy) — tools' names alone —, and what of that budget
    // its program spent besides: a session reopened after a restart lists Filament's own as it opened.
    ...(c.toolsSplit && typeof c.toolsSplit === "object" ? { toolsSplit: c.toolsSplit } : {}),
    ...(typeof c.toolsReserve === "number" ? { toolsReserve: c.toolsReserve } : {}),
    // What its own tools were shaped for (core/tool-shape.js): the agent's program's probed limits, by name.
    ...(typeof c.toolsShape === "string" ? { toolsShape: c.toolsShape } : {}),
    // Whether its chat's project had its Space as it opened (the owner's of 11-08, h3).
    toolsSpace: c.toolsSpace === true,
    // Whether Filament's checklist was kept from it, Filament's file tools kept from it (k18), and what the person switched
    // off that it was opened without, as the agent knows each (k13): a session reopened after a restart lists and names
    // them as it opened.
    ...(c.toolsChecklist === false ? { toolsChecklist: false } : {}),
    ...(c.toolsHandsOff ? { toolsHandsOff: String(c.toolsHandsOff) } : {}),
    ...(Array.isArray(c.toolsOffNamed) && c.toolsOffNamed.length ? { toolsOffNamed: c.toolsOffNamed.map(String) } : {}),
    toolsMcp: c.opened?.chat?.length ? "" : String(c.toolsMcp || ""),
    toolsDirs: String(c.toolsDirs || ""),
    // The chat whose settings its answers go by (k15): a cycle its agent begins by itself after a restart is redacted
    // as the chat redacts.
    ...(c.toolsChain ? { toolsChain: String(c.toolsChain) } : {}),
    // The chat's own servers by name alone, as the session holds them and as its conversation last went by them (the
    // bridge's TS-04 note): a session opened again after a restart with the same is told nothing; opened again from
    // this record outside a turn, it holds none of them (`keptOpened`), and the chat's next turn says so where they went.
    ...(Array.isArray(c.toolsMcpNames) ? { toolsMcpNames: c.toolsMcpNames.map(String) } : {}),
    ...(Array.isArray(c.mcpHeard) ? { mcpHeard: c.mcpHeard.map(String) } : {}),
    // What the session first read of its tools, each tool's call shape (core/tools-read.js): an agent that keeps them is
    // weighed against it at each turn, after a restart too.
    ...(c.toolsRead && typeof c.toolsRead === "object" ? { toolsRead: c.toolsRead } : {}),
    // Its tools as they stood when the person chose to go on with what it first read (core/tools-read.js `notTaken`).
    ...(c.toolsTaken && typeof c.toolsTaken === "object" ? { toolsTaken: c.toolsTaken } : {}),
    // How it went on past a stale change of its tools with no word of the person's, and under which compaction (the
    // bridge's `toolsWent`): the same change there has no summary tried again, after a restart too.
    ...(c.toolsWent && typeof c.toolsWent === "object" ? { toolsWent: { change: String(c.toolsWent.change ?? ""), head: typeof c.toolsWent.head === "number" ? c.toolsWent.head : null, why: String(c.toolsWent.why ?? ""), tried: c.toolsWent.tried === true } } : {}),
    steerSaid: c.steerSaid,
    // The chat's mode as the session last heard it, Read-only or none (prompt.js `modeAhead`).
    ...(c.modeSaid ? { modeSaid: c.modeSaid } : {}),
    // What the session has heard of the chat, and whether it is still owed its seed (the bug report's L20, L21): a
    // session reopened after a restart catches up on what it missed since, and no more.
    seenUserTurns: c.seenUserTurns,
    heard: c.heard,
    ...(c.fresh ? { fresh: true } : {}),
    // The start of Filament's copy its count was made on, where that start is an agent's own summary, and whether it
    // was left untold some of the chat (`recounted`, `owes`).
    ...(c.countedOn != null ? { countedOn: c.countedOn } : {}),
    ...(c.partial ? { partial: true } : {}),
    // The chat's compaction the session stands on, and the session from before it while an undo can still bring it
    // back (AC5-1).
    basedOn: c.basedOn,
    before: c.before ? kept(c.before, share) : null,
    // A harness chat's: its record outlives idleness (`idleStep`).
    ...(c.harness ? { harness: true } : {}),
    sessionPurpose: c.sessionPurpose,
    // Its last turn was refused by the model's provider: the chat's next turn lets it go, after a restart too.
    ...(c.refused ? { refused: true } : {}),
    // A session Filament made: the fork the agent's own compaction keeps for Undo, deleted once let go (AC5-5).
    ...(c.made ? { made: true } : {}),
    // What the session was last opened with, and what its agent could do with it then (HarnessV4_Tasks C33): a way of
    // the agent's own — its compaction, its summary — opens the session again with the same, in a process started
    // for it, where none holds it (a restart, an idle agent let go). And the line it stands on. As the conversation
    // holds it here; as the record keeps it below (`SHARED`).
    ...(c.opened ? { opened: c.opened } : {}),
    ...(c.line != null ? { line: c.line } : {}),
    // What the session's transcript saved of its running totals, as far as Filament knows (the bridge's `saved`): a
    // query that resumes it after a restart goes on from them, since Filament ends its agents with their tree.
    ...(c.saved ? { saved: c.saved } : {}),
  };
  /** @type {Record<string, string>} */
  const shares = {};
  for (const [field, keep] of Object.entries(SHARED)) {
    const v = rec[field];
    if (!v || typeof v !== "object") continue;
    if (share) {
      shares[field] = share(field, v);
      delete rec[field];
    } else rec[field] = keep(v);
  }
  if (Object.keys(shares).length) rec.shares = shares;
  return rec;
}

/**
 * The conversations a file of the map holds, each record as it was kept (`kept`), its shared values in place: one object
 * for each value (`shared`, by its key), which every record that names it holds. A file of version 1 held each in its
 * record. A record that names a value the file lacks is read without it, and `lacking` is told.
 * @param {any} j  the file, parsed @param {(field: string, key: string) => void} [lacking]
 * @returns {Record<string, any>}
 */
export function keptConversations(j, lacking = () => {}) {
  const conversations = j?.conversations && typeof j.conversations === "object" ? j.conversations : {};
  const placed = placedIn(j, lacking);
  return Object.fromEntries(Object.entries(conversations).map(([k, c]) => [k, placed(c)]));
}

/**
 * A record of the file (`kept`, `leftKept`) with its shared values in place, read from the file's `shared`; one it names
 * that the file lacks is read without it, and `lacking` is told. @param {any} j @param {(field: string, key: string) => void} lacking
 * @returns {(rec: any) => any}
 */
function placedIn(j, lacking) {
  const shared = j?.shared && typeof j.shared === "object" ? j.shared : {};
  /** @param {any} rec @returns {any} */
  const placed = (rec) => {
    if (!rec || typeof rec !== "object") return rec;
    const { shares, ...out } = rec;
    // A field is a name like any, never the record's own part (`__proto__`).
    for (const [field, key] of Object.entries(shares && typeof shares === "object" ? shares : {}))
      if (typeof key === "string" && Object.hasOwn(shared, key)) Object.defineProperty(out, field, { value: frozenWhole(shared[key]), enumerable: true, writable: true, configurable: true });
      else lacking(field, String(key));
    if (out.before) out.before = placed(out.before);
    return out;
  };
  return placed;
}

/**
 * A session a chat left for another (`SessionMap`'s `left`) as the file keeps it: its agent, its id, and what it first read
 * of its tools, shared as a conversation's is. @param {Left} l @param {((field: string, value: object) => string) | null} [share]
 */
const leftKept = (l, share = null) => ({
  upstreamId: l.upstreamId,
  sessionId: l.sessionId,
  ...(l.toolsRead && typeof l.toolsRead === "object" ? (share ? { shares: { toolsRead: share("toolsRead", l.toolsRead) } } : { toolsRead: l.toolsRead }) : {}),
});
/** How many sessions each chat's record of those it left keeps, the newest. */
const LEFT_KEPT = 8;
/**
 * A session a chat left for another: its tools went stale in it, or a compaction or an undo moved the chat on from it.
 * `toolsRead`: what it first read of its tools, where that was known.
 * @typedef {{ upstreamId: string, sessionId: string, toolsRead?: any }} Left
 */

/** The map's file as this build writes it: its shared values once (`SHARED`). */
const MAP_VERSION = 2;
/** A shared value's key in the file: its text's SHA-256, 132 bits of it. @param {string} text */
const sharedKey = (text) => createHash("sha256").update(text).digest("base64url").slice(0, 22);

/** How many sessions' commands are kept while no conversation holds them (`SessionMap`'s `#early`): throwaway sessions publish theirs too. */
const EARLY_SESSIONS = 32;

/** Everything opening the session (session/new, /load or /resume) told us about it, as read by `readSessionOffer`. */
export class SessionMap extends Map {
  #saves = sessionSaves(() => this.#write());
  /**
   * The commands an agent published for a session no conversation holds yet, by the session's id: it says them as the
   * session opens, and its word can come in with the open's answer, ahead of the record made from it. The record takes
   * them when it is kept (`set`).
   * @type {Map<string, any[]>}
   */
  #early = new Map();
  /**
   * Each value the file keeps once (`SHARED`), by its field and the conversation's value: its key and its text in the
   * file, made as a save first meets the value, and taken as they are by every save after while a conversation holds it.
   * A value is replaced whole, never changed in place, so its text stands.
   * @type {Record<string, WeakMap<object, { key: string, text: string }>>}
   */
  #sharedTexts = Object.fromEntries(Object.keys(SHARED).map((field) => [field, new WeakMap()]));
  /**
   * The shared values the last save wrote, their texts by key: a value met anew whose text is among them takes that
   * text, so the texts kept are one for each value however many objects hold it — each session's commands are an object
   * of its own until a restart reads them as one.
   * @type {Map<string, string>}
   */
  #sharedWritten = new Map();
  /**
   * What each harness chat's sessions spent between turns that no turn showed, by the chat, added up (the bridge's
   * `#keepUnshown`): the chat's next turn books it, after a restart too, so it is kept with the map.
   * @type {Map<string, any>}
   */
  unshown = new Map();
  /**
   * The sessions each chat left for another (`Left`), by the chat, the newest last: a `#id` that names one takes it in
   * for that chat no more, and one taken in elsewhere is known by what it first read. Kept with the map.
   * @type {Map<string, Left[]>}
   */
  #left = new Map();
  /**
   * The chat `key` leaves these sessions for another. @param {string} key
   * @param {readonly { upstreamId?: any, sessionId?: any, toolsRead?: any }[]} sessions
   */
  leave(key, sessions) {
    const gone = sessions.filter((c) => c?.sessionId).map((c) => ({ upstreamId: String(c.upstreamId ?? ""), sessionId: String(c.sessionId), ...(c.toolsRead ? { toolsRead: c.toolsRead } : {}) }));
    if (!gone.length) return;
    const ids = new Set(gone.map((l) => `${l.upstreamId}/${l.sessionId}`));
    const kept = (this.#left.get(key) || []).filter((l) => !ids.has(`${l.upstreamId}/${l.sessionId}`));
    this.#left.set(key, [...kept, ...gone].slice(-LEFT_KEPT));
  }
  /**
   * The session of `upstreamId` the chat `key` left that `named` names, by its id or the start of it.
   * @param {string} key @param {string} upstreamId @param {string} named @returns {Left | null}
   */
  leftNamed(key, upstreamId, named) {
    return (this.#left.get(key) || []).find((l) => l.upstreamId === upstreamId && l.sessionId.startsWith(named)) ?? null;
  }
  /** A session of `upstreamId` some chat left, by its id. @param {string} upstreamId @param {string} sessionId @returns {Left | null} */
  leftAnywhere(upstreamId, sessionId) {
    for (const list of this.#left.values()) for (const l of list) if (l.upstreamId === upstreamId && l.sessionId === sessionId) return l;
    return null;
  }
  /** @param {{ stateFile?: string | null, log?: (level: string, msg: string) => void }} [opts] */
  constructor({ stateFile = null, log = () => {} } = {}) {
    super();
    this.stateFile = stateFile;
    this.log = log;
  }

  /**
   * A conversation kept: the commands its session published before it was (`#early`) are its own, and words that
   * waited for them have them (`commandsSaid`, the bridge's `ownCommands`). @param {string} key @param {any} conv
   */
  set(key, conv) {
    const early = conv?.sessionId != null ? this.#early.get(conv.sessionId) : undefined;
    if (early) {
      this.#early.delete(conv.sessionId);
      if (!Array.isArray(conv.commands)) {
        conv.commands = early;
        conv.commandsSaid?.resolve();
        delete conv.commandsSaid;
      }
    }
    return super.set(key, conv);
  }

  load() {
    if (!this.stateFile) return;
    // No file is the normal first run. Anything else — unreadable, or not JSON — means every conversation's session
    // mapping is gone, and a restart that silently forgets them is exactly the kind of loss that must be logged.
    try {
      const j = JSON.parse(readFileSync(this.stateFile, "utf8"));
      /** @type {Set<string>} */
      const lacked = new Set();
      const lacking = (/** @type {string} */ field, /** @type {string} */ key) => lacked.add(`${field} ${key}`);
      for (const [k, c] of Object.entries(keptConversations(j, lacking))) this.set(k, { ...c, procKey: null });
      for (const [chain, spent] of Object.entries(j.unshown || {})) this.unshown.set(chain, spent);
      const placed = placedIn(j, lacking);
      for (const [k, list] of Object.entries(j.left && typeof j.left === "object" ? j.left : {}))
        if (Array.isArray(list)) this.#left.set(k, list.map(placed).filter((l) => l && typeof l.sessionId === "string" && typeof l.upstreamId === "string"));
      this.log("debug", `[acp] restored ${this.size} conversation(s)`);
      if (lacked.size)
        this.log("warn", `[acp] the session map in ${this.stateFile} lacks ${lacked.size} value(s) its chats name (${[...lacked].slice(0, 3).join(", ")}): those chats are restored without them`);
    } catch (/** @type {any} */ e) {
      if (e?.code !== "ENOENT")
        this.log(
          "warn",
          `[acp] could not restore the session map from ${this.stateFile} (${e.message}); every chat starts a new agent session`,
        );
    }
  }

  save() {
    if (this.stateFile) this.#saves.save();
  }

  finishSaves() {
    return this.#saves.close();
  }

  /**
   * Write the map now, as it stands, a save still waiting with it: its bridge shuts down (the bug report's H10), or
   * what the map gave up must be off the disk before it is booked elsewhere (the bridge's `#takeUnshown`). → once a
   * write that holds it is in place, or failed, which the log says; it never rejects.
   * @returns {Promise<void>}
   */
  flush() {
    return this.#saves.flush();
  }

  #write() {
    if (!this.stateFile) return Promise.resolve();
    let text;
    try {
      // The shared values the records name, by key: one no record names any more is not written.
      /** @type {Map<string, string>} */
      const shared = new Map();
      /** @param {string} field @param {object} value */
      const share = (field, value) => {
        const texts = this.#sharedTexts[field];
        let t = texts.get(value);
        if (!t) {
          // Its text stands while the conversation holds it: frozen, where a way it came by left it not.
          frozenWhole(value);
          const made = JSON.stringify(SHARED[field](value));
          const key = sharedKey(made);
          texts.set(value, (t = { key, text: shared.get(key) ?? this.#sharedWritten.get(key) ?? made }));
        }
        shared.set(t.key, t.text);
        return t.key;
      };
      const conversations = [...this].filter(([, c]) => c.sessionPurpose !== "job").map(([k, c]) => `${JSON.stringify(k)}:${JSON.stringify(kept(c, share))}`);
      const left = this.#left.size ? `,\n"left":${JSON.stringify(Object.fromEntries([...this.#left].map(([k, list]) => [k, list.map((l) => leftKept(l, share))])))}` : "";
      const unshown = this.unshown.size ? `,\n"unshown":${JSON.stringify(Object.fromEntries(this.unshown))}` : "";
      // Read as one stringify of the whole would read, a value or a record a line.
      const values = [...shared].map(([key, t]) => `${JSON.stringify(key)}:${t}`);
      text = `{"version":${MAP_VERSION},\n"shared":{\n${values.join(",\n")}},\n"conversations":{\n${conversations.join(",\n")}}${left}${unshown}}\n`;
      this.#sharedWritten = shared;
    } catch (/** @type {any} */ e) {
      this.log("warn", `[acp] could not save session map: ${e.message}`);
      return Promise.resolve();
    }
    // Written beside the map, then put in its place, off the thread (whole-file.js): a write cut short leaves the map as
    // it was, never torn.
    return writeWhole(this.stateFile, text, (e) => this.log("warn", `[acp] could not save session map: ${e.message}`));
  }

  // Session-level facts arrive outside turns too (right after session/new): keep them on the conversation record.
  // `replay`: the update is a loaded session's history, which the agent says again, no answer of its own now.
  absorbUpdate(sessionId, u, { replay = false } = {}) {
    const k = u.sessionUpdate;
    // The agent answers in a session that has not said its commands: it has none to say yet — an agent says them as
    // its session opens, before it answers — and words that waited for its word go on as words (`answered`, the
    // bridge's `ownCommands`; HarnessV3-FailurePoints, the early-command race).
    if (!replay && ANSWERS.has(k)) {
      for (const c of this.values())
        if (c.sessionId === sessionId && !c.answered) {
          c.answered = true;
          c.commandsSaid?.resolve();
          delete c.commandsSaid;
        }
      return;
    }
    if (
      k === "available_commands_update" ||
      k === "current_mode_update" ||
      k === "session_info_update" ||
      k === "config_option_update"
    ) {
      // Made here, every part its own: frozen as it is (`SHARED`).
      const commands =
        k === "available_commands_update"
          ? frozenWhole((u.availableCommands || []).map((x) => ({ name: x.name, description: x.description || "", hint: x.input?.hint || "" })).filter((x) => x.name))
          : null;
      let held = false;
      for (const c of this.values())
        if (c.sessionId === sessionId) {
          held = true;
          if (commands) {
            c.commands = commands;
            // Words that waited for the agent's word on its commands have it (the bridge's `ownCommands`).
            c.commandsSaid?.resolve();
            delete c.commandsSaid;
          } else if (k === "current_mode_update") {
            const m = u.currentModeId || u.modeId;
            if (m) c.mode = m;
          } // the spec's prose and schema disagree on the name
          else if (k === "session_info_update") {
            if (typeof u.title === "string" && u.title.trim()) c.title = u.title.trim().slice(0, 120);
            else if (u.title === null) c.title = null;
          } else if (k === "config_option_update" && Array.isArray(u.configOptions)) {
            const o = readSessionOffer({ configOptions: u.configOptions });
            c.paramOptions = o.params;
            c.effortOptions = o.efforts;
            c.effortConfigId = o.effortConfigId || c.effortConfigId;
            if (o.currentEffort != null) c.effort = o.currentEffort;
            if (o.models.length) {
              c.availableModels = o.models;
              // Its words for its models: an update that names its ids alone does not take them back.
              c.modelLabels = { ...c.modelLabels, ...o.modelLabels };
              c.modelWindows = { ...c.modelWindows, ...o.modelWindows };
            }
            if (o.currentModel) c.modelId = o.currentModel;
            if (o.currentMode) c.mode = o.currentMode;
          }
          this.save();
        }
      // No conversation holds the session yet: its commands wait for the one made for it, the newest few sessions' kept.
      if (commands && !held && sessionId != null) {
        this.#early.delete(sessionId);
        this.#early.set(sessionId, commands);
        if (this.#early.size > EARLY_SESSIONS) this.#early.delete(/** @type {string} */ (this.#early.keys().next().value));
      }
    }
  }

  // Titles the agent's own session list knows for sessions we hold without one.
  adoptTitles(sessions) {
    for (const x of sessions)
      if (x.title)
        for (const c of this.values()) if (c.sessionId === x.sessionId && !c.title) c.title = x.title;
  }

  /**
   * The idle sweep (`idleStep`): the conversations to drop are dropped, and returned with their keys (`keys`) and the
   * harness chats to rest (`resting`), which stay. One in use (`inUse`: work queued or running on it) is not idle,
   * however long that work has run (the bug report's H8).
   * @param {number} now @param {(convKey: string) => boolean} inUse
   * @returns {{ dropped: any[], keys: string[], resting: any[] }}
   */
  sweep(now, inUse) {
    const dropped = [];
    const keys = [];
    const resting = [];
    for (const [k, c] of this) {
      const step = idleStep(c, now, inUse(k));
      if (step === "drop") {
        this.delete(k);
        dropped.push(c);
        keys.push(k);
      } else if (step === "rest") resting.push(c);
    }
    if (dropped.length) this.save();
    return { dropped, keys, resting };
  }
}

/**
 * The window the agent named for the model its session is on, in the list its session offered (Grok Build's
 * `totalContextTokens`, negotiate.js `modelWindows`): what it sizes its own context to, which a turn that says no fill of
 * it (no `usage_update`) hands on as the model's (acp-turn.js). Null where it named none.
 * @param {any} conv @returns {number | null}
 */
export function windowNamed(conv) {
  const id = conv?.modelId == null ? "" : String(conv.modelId);
  return (id && conv.modelWindows?.[id]) || null;
}

// A conversation record for a session the agent already had (attached by id or title, or resumed on a turn).
export function resumedConversation({ found, proc, upstream, acp, cwd, offer }) {
  return {
    sessionId: found.sessionId,
    procKey: proc.key,
    upstreamId: upstream.id,
    cwd,
    turns: 0,
    lastUsed: Date.now(),
    idleMs: Math.max(1, Number(acp.sessionIdleMinutes) || 240) * 60000,
    modelId: offer.currentModel,
    mode: offer.currentMode || "agent",
    availableModes: offer.modes,
    availableModels: offer.models,
    modelLabels: offer.modelLabels,
    modelWindows: offer.modelWindows,
    modelConfig: offer.modelConfig,
    modelConfigId: offer.modelConfigId,
    effortOptions: offer.efforts,
    effortConfigId: offer.effortConfigId,
    effort: offer.currentEffort,
    resumedFrom: found.sessionId,
    title: found.title || null,
    // Its model as the agent names it, which a resumed session's may not run on: set again (configure.js).
    modelUnproven: true,
  };
}

// A conversation record for a session opened by this turn.
export function newConversation({ res, proc, upstream, acp, cwd, offer, modelId, lastText }) {
  return {
    sessionId: res.sessionId,
    procKey: proc.key,
    upstreamId: upstream.id,
    paramOptions: offer.params,
    cwd,
    turns: 0,
    lastUsed: Date.now(),
    idleMs: Math.max(1, Number(acp.sessionIdleMinutes) || 240) * 60000,
    modelId: modelSelection(acp) === "session" || offer.modelConfig ? offer.currentModel : modelId,
    mode: offer.currentMode || "agent",
    availableModes: offer.modes,
    availableModels: offer.models,
    modelLabels: offer.modelLabels,
    modelWindows: offer.modelWindows,
    modelConfig: offer.modelConfig,
    modelConfigId: offer.modelConfigId,
    effortOptions: offer.efforts,
    effortConfigId: offer.effortConfigId,
    effort: offer.currentEffort,
    title:
      String(lastText || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60) || null,
  };
}
