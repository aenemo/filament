// @ts-check
// A coding agent's turn as a run (HarnessV3-ACP AC1-3): what the agent sends — its words, its thoughts, its tool calls,
// its plan, its sub-agents, and for Claude the raw SDK messages beside them — read into the events the loop publishes
// (services/runs.js RUN_EVENT_FIELDS), so every view built for the loop draws an agent's turn too. One translator for
// every engine: an adapter speaks the agent events (`text`, `thought`, `tool`, `plan`, `subagent`, `raw`), this module
// speaks runs. The reply's words are the collector's to stream; the translator tells it where a round begins, so the
// reply breaks its block there and the round's cards land after its own words.
import { statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { cardOf, commandEnd, isCommandNote } from "../core/tool-vocab.js";
import { MCP_DOOR, doorCall } from "../core/mcp-door.js";
import { driveSpelled, editsSaid } from "../core/call-place.js";
import { redactSecrets } from "../core/redact.js";
import { cut, clip, squash } from "../core/text.js";
import { spaceFields } from "../core/space.js";
import { saysCache } from "../core/cache-facts.js";
import { RATED_MS } from "../services/daily-usage.js";
import { announceable, notRunWords } from "./acp-render.js";
import { rawType } from "../adapters/agents/acp/updates.js";
import { createKeptMarks } from "../core/kept-marks.js";
import { askedOf } from "../adapters/agents/asks.js";
import { LAUNCH_TOOL } from "../adapters/agents/context.js";
import { imageBlock, picturesIn } from "../core/media.js";
import { createNowIn } from "./now-in.js";
import { envelopeSummary } from "./agent/envelopes.js";
import { pressFieldsOf } from "./agent/space-dashboard.js";

/** How often a running command's output goes out, at most (the loop's own pace). */
const OUTPUT_FLUSH_MS = 250;
/** How often what a sub-agent wrote since joins the run (HarnessV4_Tasks E15 step 5, AG-154): its thread shows it writing. */
const SUBAGENT_WORDS_MS = 500;
/** A message's thinking comes before its words. */
const WORD_KINDS = /** @type {const} */ (["thinking", "text"]);
/** How much of a running command's output one event carries: its newest part. */
const OUTPUT_TAIL_CHARS = 4000;
/** How much of a sub-agent's prompt and report the events carry, as the loop's do. */
const SUBAGENT_CHARS = 4000;
/** How much of the summary an agent kept when it compacted its own context the mark carries: all of any it writes. */
const KEPT_SUMMARY_CHARS = 40_000;
/**
 * How long a call over MCP waits to see the agent's call it came in (`callFor`): the agent's word of its call and the
 * call itself come by different ways, and either may come first.
 */
const CALL_SEEN_MS = 2000;
/** A sub-agent's end, in the run's words. */
const SUBAGENT_STATUS = Object.freeze({ completed: "done", failed: "failed", cancelled: "stopped", disconnected: "aborted" });
/** An ACP tool kind, as the name the card vocabulary knows it by, for an agent that does not say its tool's own
 *  name. */
const KIND_NAMES = Object.freeze({ read: "read", edit: "edit", search: "grep", execute: "bash", fetch: "web_fetch" });
/** ACP's kinds the vocabulary has no tool for, as the word their card reads: an agent's title for one may be its path
 *  alone. */
const KIND_WORDS = Object.freeze({ delete: "Delete", move: "Move" });
/** The calls that may write: a round in which one ran is snapshotted. A failed command may have written too. */
const WRITING_CARDS = new Set(["write", "edit", "shell"]);
/** The kinds of an ACP agent's calls that may write: an edit, a delete, a move, a command. */
export const WRITING_KINDS = new Set(["edit", "delete", "move", "execute"]);
/** The cards whose subject is a file: drawn relative to the working folder, as the snapshots name it. */
const FILE_CARDS = new Set(["read", "write", "edit"]);
/** A plan entry's status, in the loop's words. */
const PLAN_STATUS = Object.freeze({ pending: "pending", in_progress: "doing", completed: "done" });
/** The agent's events that are a piece of its work: before one, a compaction that ended is marked. */
const WORK = new Set(["text", "thought", "tool", "subagent", "plan"]);
/** A sub-agent still running when the turn ended, by how it ended: in the agent's words for a sub-agent's end. */
const SUBAGENT_LEFT = Object.freeze({ done: "completed", stopped: "cancelled", aborted: "disconnected", failed: "failed" });
/** Whether a folder is there. @param {string} p */
const isDirAt = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
/**
 * A path a call names, as this machine spells it (r-hands, 11-12). A coding agent whose shell is Git Bash may spell a
 * file tool's path as that shell does — `/h/proj/a.js`, WSL's `/mnt/h/proj/a.js` — and on Windows `resolve` reads that
 * from the current drive's root (`C:\h\proj\a.js`). The file the agent wrote was then none of its chat's folder:
 * outside it in Changes, with no diff; none of its round's own, so Rewind did not put it back; no write of its chat's,
 * so the chat's own file watcher was woken by it. It is the drive it names, as a command's folders are read
 * (core/call-place.js `driveSpelled`) — unless a folder of the spelling's name is there on the current drive (`C:\h`):
 * then it is in that folder, as `resolve` reads it. Any other path, and every path elsewhere than Windows, as it is.
 * @param {string} p @param {{ platform?: string, isDir?: (path: string) => boolean }} [o]
 */
export function hostPath(p, { platform = process.platform, isDir = isDirAt } = {}) {
  const drive = platform === "win32" ? driveSpelled(p) : null;
  return drive && !isDir(win32.resolve(drive.folder)) ? win32.resolve(drive.path) : p;
}
/** A sub-agent before it said or thought anything the run heard (`Sub`'s words fields). */
const NO_WORDS_YET = () => ({ lastThought: null, thought: "", sent: { text: 0, thinking: 0 }, wordsTimer: null, saidAt: 0, thoughtAt: 0 });
/** A background task's end as Claude says it (`task_notification`), in the agent's words for a sub-agent's end. */
const TASK_END = Object.freeze({ completed: "completed", failed: "failed", stopped: "cancelled" });
/** The title of a question's own card, where it belongs to no call the run draws: by what it asks. */
const ASK_CARDS = Object.freeze({ question: "Ask", plan: "Propose a plan", link: "Open a link", permission: "Permission" });
/**
 * A call the turn's end cut, as the archive answers it: the loop's words for a stop (app/agent/loop.js), which the page
 * reads as Stopped after a reload, and the same shape for a hang-up and a failure.
 */
const CUT_WORDS = Object.freeze({
  stopped: "Stopped: the developer stopped the turn while this call ran; its result was not kept.",
  forced: "Stopped: the developer force-stopped the turn while this call ran; its result was not kept.",
  aborted: "Stopped: the client disconnected while this call ran; its result was not kept.",
  failed: "Failed: the turn ended while this call ran; its result was not kept.",
  done: "No result: the agent ended its turn without one.",
});

/** One line of a title, clipped. @param {unknown} v */
const oneLine = (v) => clip(v, 90);
/**
 * A sub-agent's kind as its agent names it (Cursor's `subagentType`: a word, a custom one, or its SDK's
 * `{ kind, name }`), or "" when it names none. @param {unknown} v
 */
const kindWord = (v) => {
  const o = /** @type {any} */ (v);
  const w = typeof v === "string" ? v : o && typeof o === "object" ? o.name || o.custom || o.kind : "";
  return w && w !== "unspecified" ? String(w) : "";
};
/** A tool result's words, whatever shape the agent gave them in. @param {unknown} c @returns {string} */
const textOf = (c) => {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map(textOf).filter(Boolean).join("\n");
  if (c && typeof c === "object") {
    const o = /** @type {any} */ (c);
    if (o.type === "text") return String(o.text ?? "");
    if (o.type === "content") return textOf(o.content);
    // A tool Claude's ToolSearch loaded, by its name: the result is those names, and no text.
    if (o.type === "tool_reference") return String(o.tool_name ?? "");
  }
  return "";
};
/**
 * A result an agent showed as one Markdown code block (Qoder fences a read and a command's output): its code, as the
 * card draws a result. Anything else as it is. @param {string} s
 */
const unfenced = (s) => {
  const m = /^(`{3,})[^\n`]*\n([\s\S]*?)\n?\1\s*$/.exec(s);
  return m ? m[2] : s;
};

/**
 * @typedef {object} Call  one tool call of the turn, as the translator follows it
 * @property {string} id
 * @property {string} toolName  the tool's own name, when the agent says it (Claude's `_meta.claudeCode.toolName`)
 * @property {string} kind  ACP's kind of the call
 * @property {string} title  the agent's title for it
 * @property {string} status
 * @property {any} input
 * @property {any[]} locations
 * @property {boolean} started
 * @property {boolean} ended
 * @property {boolean} ok
 * @property {number} round
 * @property {number} at
 * @property {{ kind: string, title: string, subject: string } | null} card
 * @property {string} name
 * @property {{ name: string, input: any } | null} reaches  a call of Filament's door: the tool it reaches, as its words
 *   name it, and that tool's input — what the run records it as (`throughDoor`)
 * @property {Sub | null} sub  the sub-agent whose call it is, or null for the agent's own
 * @property {boolean} nested  an event of it named a sub-agent or a call it nests under, the run knowing that one or not
 * @property {string} outPending
 * @property {any} outTimer
 * @property {string} output  everything the command said
 * @property {number | null} exitCode
 * @property {string} [commandNote]
 * @property {import("../adapters/agents/turn-bridge.js").LoopCall} [executed]  A shell command the agent presented as a file read or search.
 * @property {string} result  the result's words as the agent showed them
 * @property {boolean} cut  the turn's end cut it: the archive answers it in the loop's words
 * @property {string} file  the file it made (an image an agent generated)
 * @property {({ data: string } | { path: string })[]} pictures  the pictures its result handed the model, as its newest
 *   content gave them (HarnessV4_Tasks U9)
 * @property {string} model  the model its sub-agent ran on, where the agent names it only at the call's end (Cursor)
 * @property {boolean} asked  announced in its permission's question, so whole: the agent is about to run it
 */
/** @typedef {{ id: string, round: number }} OwnCall  one of the agent's calls on the run: its card's id, its round */
/**
 * Calls of Filament's agent tool the agent asked together (`batchOf`): `over` once none can join them any more and
 * each has its result, or the turn has ended.
 * @typedef {{ over: Promise<void> }} LaunchBatch
 */
/**
 * The agent's calls of Filament's agent tool asked together (Phase 0 of the owner's 11-09 plan for big repos), as
 * Claude's raw messages list them: the calls of one model message one after another, no call of another tool between
 * — as the loop runs a round's agent calls side by side. `whole` once a call of another tool, or a block of another
 * message, came after it: none joins it any more.
 * @typedef {LaunchBatch & { msg: string, calls: string[], whole: boolean, end: () => void }} Batch
 */
/**
 * @typedef {object} Sub  one sub-agent of the turn: the call that launched it, which others nest under, or its own
 *   session where no call of the run's stands for it
 * @property {string} id  the call that launched it, or its session
 * @property {string} stub  the card's id on the run: the call it hangs off, which is the sub-agent's own id when it is
 *   a call (Cursor's task)
 * @property {Sub | null} top  the sub-agent whose card carries it (a sub-agent's own sub-agent is a call on its card)
 * @property {number} round
 * @property {number} at
 * @property {{ kind: string, title: string, subject: string }} card
 * @property {string | null} lastMsg
 * @property {string} words  its newest message's words: what it reports
 * @property {string | null} lastThought  the message its newest thinking belongs to
 * @property {string} thought  its newest thinking, where its agent sends any
 * @property {{ text: number, thinking: number }} sent  how much of its newest message's words, and of its newest
 *   thinking, the run has heard
 * @property {any} wordsTimer
 * @property {number} saidAt  how many calls it had made when its newest message began
 * @property {number} thoughtAt  the same, for its newest thinking
 * @property {number} calls
 * @property {boolean} ended
 * @property {boolean} background  its call came back at once (Claude's sub-agent launched in the background): its card
 *   runs on until its task ends
 * @property {boolean} closed  its end ended its card on the run (one launched in the background): the call's own end
 *   says nothing more
 * @property {boolean} raw  Claude's raw messages say its words and thinking whole: its session's chunks repeat them
 * @property {string} model  the model its messages name, where they name one (Claude's)
 * @property {number} held  what it holds, in tokens, as its agent last said (Claude's task progress); 0 where none did
 * @property {string} plan  its own plan as its card last drew it (HarnessV3-ACP AC3-4)
 */

/**
 * @param {object} o
 * @param {(evt: Record<string, any>) => void} o.publish  one run event onto the run's topic
 * @param {{ breakBlock: () => number, thought?: (tokens: number) => void }} o.sink  the reply: ends its open block where a round begins, and answers how many
 *   blocks it has said so far — the round's `blocksBefore`
 * @param {boolean} [o.rawMessages]  the agent sends its raw messages beside its updates (Claude): a call is drawn once
 *   its own message names it, which says the model call it came from and carries its whole input
 * @param {boolean} [o.callsUnnamed]  the agent is known to send none (its profile says so, as Codex's does): no call's
 *   message is ever waited for (`messageOf`). Unknown — a profile not read yet — is not known: it is waited for
 * @param {string | null} [o.root]  the agent's working folder: a file card names its file relative to it
 * @param {number} [o.previewChars]  how much of a result `tool-end` carries (observability.runEvents.toolPreviewChars)
 * @param {import("./turn-tree.js").TurnTree | null} [o.tree]  the turn's working-tree snapshots: after a round that
 *   wrote, the places it wrote in and what it changed there, as the loop takes them (HarnessV4_Git_Plan step 1); null
 *   when none is taken
 * @param {boolean} [o.saysPlace]  the run says where the agent works now, as its own calls start (`place`,
 *   HarnessV4_Git_Plan §11): a chat's own turn, not a sub-agent's
 * @param {(text: string) => void} [o.note]  a line for the request's record
 * @param {string} [o.agent]  the agent's name, which its own compactions' marks say
 * @param {(() => string | null) | null} [o.session]  the agent's session the run goes on in now, as the turn's facts
 *   name it: its own compactions' marks say it, so a turn a restart cuts off names the session that holds what it
 *   compacted, as the turn's end does (sessions/cut-turns.js)
 * @param {((pictures: ({ data: string } | { path: string })[]) => { images: any[], notKept: { count: number, why: string } | null }) | null} [o.keepImages]
 *   the run log's keeper of the pictures a call handed the model (HarnessV4_Tasks U9): its `tool-end` names what it kept
 * @param {((call: { kind: string, title: string, rawInput: any, locations: any[], name: string, executed?: import("../adapters/agents/turn-bridge.js").LoopCall }) => boolean) | null} [o.reads]
 *   whether the chat's gate reads a call as only reading — a command, an MCP server's tool —, asked of a call the
 *   agent's own message names (Claude's): such a call's start says no `command`. None, and every command and MCP
 *   call says one
 * @param {((text: string) => string) | null} [o.redact]  the chat's own redaction (`privacy.redact`), as the turn read
 *   it: what the run keeps of a call's result — its `tool-end`, the report a sub-agent's call ended with, `endedCall`,
 *   the turn's work as the archive keeps it (`archive`) — goes through it whole before any cut, as the loop's archive
 *   keeps its results (k15, TL-16): a model is handed them again (a cut turn's work, core/run-work.js; a chat's history
 *   under another model or a fresh session). The output a command streams to the page as it runs is the person's to
 *   see, as the loop's is
 * @param {() => number} [o.now]
 */
export function createAgentRun({ publish, sink, rawMessages = false, callsUnnamed = false, root = null, previewChars = 2000, tree = null, saysPlace = false, note = () => {}, agent = "", session = null, keepImages = null, reads = null, redact = null, now = Date.now }) {
  /** A call's result as the run keeps it. @param {string} text */
  const keptResult = (text) => (redact && text ? redact(text) : text);
  let round = 0;
  // Where the agent works now (GW-D64): its shell may stand where an earlier command left it, so a call that names no
  // folder says nothing.
  const nowIn = saysPlace && root ? createNowIn({ root, publish, fresh: false }) : null;
  /** The model call the open round is, when the agent names its calls (`messageId`). @type {string | null} */
  let roundMsg = null;
  /** Whether the agent ever named a model call: an agent that never does starts a round where words follow tools. */
  let namesCalls = false;
  let roundText = "";
  let roundThinking = "";
  /** The open round's own calls, by id: an agent that names no model call starts a round where words follow them. */
  /** @type {string[]} */
  let roundCalls = [];
  /**
   * The agent took the person's words in the open round (AC3-1): what it does next answers them, in a round of its
   * own. For an agent that names no model call, the first NEW output: words of another item than the one it was
   * saying then (`itemId`, Codex's; null when it names none), or a call it starts. Undefined while none was taken.
   * @type {string | null | undefined}
   */
  let steeredFrom = undefined;
  /**
   * Filament prompted the agent again in its turn (`prompted`): what it says or does next answers that prompt, a model
   * call of its own, in a round of its own — whether or not the agent names its calls.
   */
  let anew = false;
  /** The item the turn's latest words came from, where the agent names its items (Codex). @type {string | null} */
  let lastItem = null;
  let textBlocks = 0;
  let state = "idle";
  /** The thinking a turn-state last said the model call had done, in Claude's estimate of tokens; 0 before one. */
  let thinkingSaid = 0;
  // The turn's thinking as Claude estimates it: the blocks it has finished, and the one it is in (`thinkingTokens`).
  const thinking = { done: 0, block: 0 };
  let wroteSinceSnapshot = false;
  /**
   * What the open round wrote, for its record: the files its writing calls named (absolute), whether a command ran,
   * and what its team's hands wrote (`wrote`).
   * @type {{ own: Set<string>, command: boolean, writes: import("./turn-tree.js").Writes[] }}
   */
  let roundWrote = { own: new Set(), command: false, writes: [] };
  /** Each place's failure to snapshot, said once a turn, and once more where its snapshot then ran past its time. @type {Set<string>} */
  const treeTold = new Set();
  /** @type {Promise<unknown>} */
  let snapshots = Promise.resolve();
  let snapshotCount = 0;
  /** @type {Map<string, Call>} */
  const calls = new Map();
  /** @type {import("../core/tool-vocab.js").CommandEnd[]} */
  const commandEnds = [];
  /** Every round's words and calls, for the archive of an agent that sends no raw messages. */
  /** @type {{ n: number, text: string, calls: string[] }[]} */
  const rounds = [];
  /** @typedef {import("../core/relay-words.js").AuthorSpan[]} AuthorSpans */
  /** @typedef {import("../core/relay-words.js").Span[]} Spans */
  /**
   * The person's words the agent took into its running turn (HarnessV3-ACP AC3-1), for the archive: after the round
   * open then, and after the raw messages Claude had sent by then. `images`: the pictures that went with them
   * (HarnessV4_Tasks C22). `alone`: the spans of Filament's words said to the agent's session alone (relay-words.js
   * `Said`).
   * @type {{ round: number, at: number, text: string, filament: boolean | AuthorSpans, alone?: Spans, images?: import("../services/runs.js").SteerImage[] }[]}
   */
  const steers = [];
  /** @type {WeakMap<object, true | AuthorSpans>} */
  const filamentBlocks = new WeakMap();
  /** @type {WeakMap<object, Spans>} */
  const aloneBlocks = new WeakMap();
  /**
   * A steer's blocks in the archive: its pictures, then its words, as the page builds a message of its own — so the
   * user turn they make ends with the words, by which the next prompt counts it as seen (`seenWithin`).
   * @param {(typeof steers)[number]} s
   */
  const steerBlocks = (s) => {
    const blocks = (s.images || []).map(p => imageBlock(p.mediaType, p.data));
    if (s.text || !blocks.length) {
      const words = { type: "text", text: s.text };
      if (s.filament) filamentBlocks.set(words, s.filament);
      if (s.alone) aloneBlocks.set(words, s.alone);
      return [...blocks, words];
    }
    return blocks;
  };
  /** The turn's sub-agents, each by the call that launched it and by its session, where it has both (`sessionOfCall`). */
  /** @type {Map<string, Sub>} */
  const subs = new Map();
  /**
   * What Claude's raw messages said of each call: its model call, its own name and whole input, and the sub-agent
   * whose message it was (`nested`: a sub-agent's of its own, followed or not); then its result.
   */
  /** @type {Map<string, { msg: string, name: string, input: any, sub: Sub | null, nested?: true }>} */
  const rawCalls = new Map();
  /** Who waits to hear which model message a call came in (`messageOf`, `batchOf`), by the call's id. @type {{ id: string, found: (said: { msg: string, nested?: true } | null) => void }[]} */
  const awaitingMessage = [];
  /** The batch the main thread's newest call is in, while calls may still join it (`batchBlock`). @type {Batch | null} */
  let batchNow = null;
  /** Each batch by the ids of its calls. @type {Map<string, Batch>} */
  const batches = new Map();
  /** The call that launched each task Claude runs beside its work, by the task's id (its `task_started`). */
  /** @type {Map<string, string>} */
  const taskCalls = new Map();
  /** @type {Map<string, { text: string, isError: boolean }>} */
  const rawResults = new Map();
  /** The main thread's raw messages in order, an assistant's merged by model call: the archive's copy (AC1-8). */
  /** @type {{ role: "assistant" | "user", msg?: string, content: any[] }[]} */
  const rawThread = [];
  /**
   * The same messages by their uuids, each with the call its summary would stand for the work up to were it the first
   * the agent kept whole outside a compaction's (core/kept-marks.js `createKeptMarks`): for a compaction in the turn, and the
   * turn's newest for its record (`ends`), for one after it.
   */
  const keptMarks = createKeptMarks();
  /** @type {Record<string, number>} */
  const rawCounts = {};
  let lastPlan = "";
  /** The agent's count of its context as the run last published it: its tokens, its window, whether it was counted. */
  let lastHeld = "";
  /**
   * The agent's newest model call of its own, its prompt as the provider counted it (`round-cache`): the Cache
   * instrument's last request while the turn runs, and the turn's after it — the record's own columns sum every call —,
   * with the lifetime its markers asked for where its provider said one (`ttlMs`). Null where no call of its own said
   * its cache numbers.
   * @type {{ input: number, cacheRead: number, cacheWrite: number, ttlMs?: number } | null}
   */
  let lastModelCall = null;
  /**
   * When the newest call could first have gone out (ms), for whether its cache still holds (the forked steer's gate,
   * k16): the moment the agent was ready to call (`readyAt`) as it was heard. A call is heard once a block of its reply
   * is whole, maybe a long thought later, and its cache's life runs from when it was sent.
   */
  let lastModelCallAt = 0;
  /**
   * When the agent's next model call could first go out (ms): its run's start, before its prompt; Filament's prompt in
   * its turn; the end of its own step, whose result that call carries; its own compaction's end. Never after the call it
   * stands for was sent, so a cache it says is warm may be warmer, never colder.
   */
  let readyAt = now();
  /**
   * The agent's own model call being written, for the speed gauge (`round-written`): when it first showed its writing
   * and when it last did (0 for not yet), and what its provider counted it wrote where the call's own message says it
   * (Claude's raw message, on each of its blocks). Claude Code sends a block as it ends, before its call's last count,
   * so a block may carry the count the call started with: `msg` names the call, `fromHeld` is what the agent held as
   * its first block came (claude-agent-acp's count at the call's start), `toHeld` its count at the call's end.
   */
  let writing = { from: 0, at: 0, output: 0, msg: "", fromHeld: 0, toHeld: 0 };
  /** Claude's thinking estimate for its next call, heard before that call's output opened its round: where it began. */
  let nextFrom = 0;
  /** The agent's window as its own count last named it, null where it named none. */
  let heldWindow = /** @type {number | null} */ (null);
  /** What the agent's context holds as its own count last said it, null where it said none (`onUsage`). */
  let heldNow = /** @type {{ tokens: number, window: number | null, exact: boolean } | null} */ (null);
  /** When the agent's own compaction last ended (ms), 0 for none this turn: its next call starts a new cache. */
  let compactedAt = 0;
  /** The call and the figures `round-cache` last said: a call is said once, whatever its messages repeat. */
  let lastModelCallKey = "";
  /**
   * The turn's first model call of its own, before any compaction of the agent's in it: what its session held as the
   * turn began (`held`, its prompt as counted) and what of it the cache gave (`read`). Null where none was counted.
   * @type {{ held: number, read: number } | null}
   */
  let firstCall = null;
  /**
   * The cache lifetime the agent's own markers asked for, as its provider's usage split its writes (Claude's
   * `cache_creation`): an hour's where any write was an hour's. Kept from call to call, as a call that only reads says
   * nothing of it; 0 until one says.
   */
  let callTtlMs = 0;
  /** The agent's compactions by id, as far as each has come: its start published, its end held, its mark published. */
  /** @type {Map<string, "started" | "ended" | "marked">} */
  const compactions = new Map();
  /**
   * The agent's compaction that has ended, held for the facts that may follow its end (Claude's adapter sends its
   * figures in an update after it): marked before the agent's next piece of work, or at the turn's end; `sid`, the
   * agent's session as it ended.
   * @type {{ id: string, round: number, facts: Record<string, any>, sid: string | null } | null}
   */
  let compactionEnded = null;
  /**
   * The agent's compactions of its own context that completed, in order, as the archive needs them: the summary each
   * handed over, whole (none for an agent that hands none over), the call its summary stands for the work up to
   * (`cutAfter`, null where none came before): where it says which messages it kept whole outside its summary (Claude's),
   * the call before the first of them (`keptMarks`), else the last it had made by then — and whether its session held
   * less than the whole chat (`partial`), whose summary is not the chat's. Where the first of them is none of this
   * turn's (Claude compacting at a turn's first request keeps the turn before's answer), `earlier` keeps them, for the
   * earlier turn whose record holds it (sessions/agent-copy.js `followOwnCompaction`). `next`: the first model call
   * counted after it — what its session held then, which the agent's own figure after it may leave out (the lead's X14b).
   * @type {{ id: string, inferred: boolean, summary: string, cutAfter: string | null, earlier: string[] | null, partial: boolean, manual: boolean, before: number, after: number, bare: boolean, ms: number, next: { held: number, read: number } | null }[]}
   */
  const ownCompactions = [];
  /** The messages each of those says it kept whole outside its summary, by its id, as it said them (`kept`). @type {Map<string, string[]>} */
  const keptSaid = new Map();
  /**
   * How one of those was heard, as its row keeps it: the agent's own id for it, where it named one and Filament did not
   * only infer it (`compactionId`), and the first model call counted after it (`next`).
   * @param {(typeof ownCompactions)[number]} c
   */
  const heardOf = (c) => ({ ...(c.id && !c.inferred ? { compactionId: c.id } : {}), ...(c.bare ? { bare: true } : {}), ...(c.next ? { next: c.next } : {}) });
  /**
   * The agent's questions to the person still open (HarnessV3-ACP AC2-4), by their id: the round each is in, the call
   * it belongs to, or its own card where it belongs to none, and when it was asked.
   * @type {Map<string, { round: number, call: string | null, own: { kind: string, title: string, subject: string } | null, at: number }>}
   */
  const asks = new Map();
  /** The turn's end, once (`close`): after it, what the agent still sends is no one's to see. @type {Promise<void> | null} */
  let closing = null;
  /** How the turn ended: the archive's words for a call it cut. */
  let endedAs = { status: "", forced: false };

  /** A file's path inside the working folder, as the snapshots name it. @param {string} p */
  const inRoot = (p) => {
    const at = p ? hostPath(p) : p;
    if (!root || !at || !isAbsolute(at)) return p;
    const r = relative(root, at);
    return r && r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r) ? r.split(sep).join("/") : p;
  };

  /** @param {string} to @param {string} why @param {{ woke?: true }} [more]  woke: said even where the state stands (`prompted`) */
  const go = (to, why, more = {}) => {
    if (to === state && !more.woke) return;
    publish({ type: "turn-state", from: state, to, why, ...more });
    state = to;
    thinkingSaid = 0;
  };

  /**
   * Claude's estimate of what its model call has thought so far (its `thinking_tokens`: the running total of the
   * thinking block, where the stream carries no words of it), said as the turn's state while the main thread thinks
   * (HarnessV3-FailurePoints §5.1 item 2) — not while a call runs, whose sub-agent's it would be. Said again once it has
   * grown by a quarter, a hundred tokens at least: a long think is a few dozen events, not one per frame. The reply
   * hears each one, as the turn's total: an estimate runs up from nothing in each block, so a smaller one opens the
   * next (HarnessV4_Tasks B10).
   * @param {number} n
   */
  const thinkingTokens = (n) => {
    if (!(n > 0) || state === "acting" || state === "waiting") return;
    if (n < thinking.block) thinking.done += thinking.block;
    thinking.block = n;
    sink.thought?.(thinking.done + n);
    // The call thinks where the stream shows nothing yet: its writing began here. Once the call before it has shown
    // its writing, it is the next call's only after its steps ran.
    if (!writing.from) writing.from = writing.at = now();
    else if (readyAt > writing.at) nextFrom ||= now();
    if (n < thinkingSaid) thinkingSaid = 0;
    if (thinkingSaid && n < thinkingSaid + Math.max(100, thinkingSaid / 4)) return;
    publish({ type: "turn-state", from: state, to: "planning", why: "thinking", tokens: n });
    state = "planning";
    thinkingSaid = n;
  };

  /** The agent's own model call shows its writing now: its words, its thinking, a call it makes. */
  const writes = () => {
    const at = now();
    if (!writing.from) writing.from = at;
    writing.at = at;
  };
  /**
   * The call is over: what its provider counted it wrote, said with the time it was writing — from its first sign of
   * writing to its last, as the loop's is from its first byte to its end — or null where that was too short to rate
   * (services/daily-usage.js `writingMs`). The next call's writing starts with what was heard of it already.
   * @param {number} output
   */
  const written = (output) => {
    const ms = writing.at - writing.from;
    if (output > 0) publish({ type: "round-written", round, output, ms: writing.from && ms >= RATED_MS ? ms : null });
    writing = { from: nextFrom, at: nextFrom, output: 0, msg: "", fromHeld: 0, toHeld: 0 };
    nextFrom = 0;
  };

  const closeRound = () => {
    // A call whose message says its count is over with its round: the larger of what its blocks said and what the
    // agent holds rose by across it, which is its count where the blocks carried the one it started with.
    const rose = writing.fromHeld && writing.toHeld > writing.fromHeld ? writing.toHeld - writing.fromHeld : 0;
    if (Math.max(writing.output, rose) > 0) written(Math.max(writing.output, rose));
    if (!round) return;
    if (roundThinking) publish({ type: "round-thinking", round, thinking: roundThinking });
    if (roundText) {
      publish({ type: "round-text", round, text: roundText, block: textBlocks });
      textBlocks++;
    }
    rounds.push({ n: round, text: roundText, calls: roundCalls });
    roundThinking = "";
    roundText = "";
    roundCalls = [];
    if (wroteSinceSnapshot) takeSnapshot(round);
  };

  /** @param {string | null} msg */
  const openRound = (msg) => {
    closeRound();
    round++;
    roundMsg = msg;
    steeredFrom = undefined;
    publish({ type: "round-start", round, blocksBefore: sink.breakBlock() });
    go("planning", `round ${round}`);
  };

  /**
   * The main thread goes on to a call (a tool, a sub-agent, a question of its own): its model call's words are over,
   * so the reply's open block ends here, not where its next model call begins. The page's caret is a block that still
   * takes words (HarnessV4_Tasks U4, V4-D137), as the loop's ends with its model call. Words the round says after it
   * open a block of their own. A sub-agent's call never ends it: the main thread may still be writing.
   */
  const callStarts = () => void sink.breakBlock();

  /**
   * The round this output belongs to, opened when it is a new model call's: a new `messageId` says so; for an agent
   * that names no call, words after tool calls do (§4.2), and the first new output after the person's words it took
   * (`steeredFrom`, AC3-1).
   * @param {string | null} msg @param {boolean} words  the output is words (text or thinking), not a tool call
   * @param {string | null} [item]  the item the words come from, where the agent names its items
   */
  const roundFor = (msg, words, item = null) => {
    if (msg) namesCalls = true;
    if (!round || anew) {
      anew = false;
      return openRound(msg);
    }
    if (msg && roundMsg && msg !== roundMsg) return openRound(msg);
    if (!msg && !namesCalls && ((words && roundCalls.length > 0) || (steeredFrom !== undefined && (!words || item !== steeredFrom)))) return openRound(null);
    if (msg && !roundMsg) roundMsg = msg;
  };

  /** @param {number} r */
  const takeSnapshot = (r) => {
    wroteSinceSnapshot = false;
    const wrote = roundWrote;
    roundWrote = { own: new Set(), command: false, writes: [] };
    if (!tree) return;
    const t = tree;
    // Queued behind the last one: each round's record follows the one before it in every place.
    snapshots = snapshots
      .then(() => t.take(r, { own: [...wrote.own], command: wrote.command, writes: wrote.writes }))
      .then((s) => {
        for (const e of s.errors) {
          const told = e.timedOut ? `${e.place}\ttimed out` : e.place;
          if (treeTold.has(told)) continue;
          treeTold.add(told);
          note(`acp: no working-tree snapshot of ${e.place} (${e.error})`);
        }
        const refOf = new Map(s.snapshots.map((x) => [x.place, x.ref]));
        for (const row of s.rows) publish({ type: "snapshot", ...row, round: r, ref: refOf.get(row.place) || null });
        if (s.snapshots.length) {
          snapshotCount += s.snapshots.length;
          note(`acp: working tree snapshotted after round ${r} (${s.snapshots.map((x) => x.ref).join(", ")})`);
        }
      })
      .catch((/** @type {any} */ e) => note(`acp: no working-tree snapshot (${String(e?.message || e).slice(0, 160)})`));
  };

  /** The tool's own name, where the agent says it: Claude's update, or its own message. @param {Call} c */
  const ownName = (c) => c.toolName || rawCalls.get(c.id)?.name || "";
  /**
   * A call of Filament's own tools: the worker a team's call launches is the registry's to draw, under the call (AC6-7),
   * so its card is never a sub-agent of the agent's own.
   * @param {Call} c
   */
  const filaments = (c) => ownName(c).startsWith("mcp__filament__");
  /** A call a call over MCP by that name may have come in: the agent's own, running, not yet answered for. @param {Call} c @param {string} name */
  const claimable = (c, name) => !c.sub && !c.ended && !claimed.has(c.id) && filaments(c) && nameOf(c) === name;
  /** A call of Filament's tool by that name still running, the agent's own or a sub-agent's, answered for or not. @param {Call} c @param {string} name */
  const runsAs = (c, name) => !c.ended && filaments(c) && nameOf(c) === name;
  /** The call a call over MCP came in, drawn now if it was not yet. @param {Call} c @returns {OwnCall} */
  const claim = (c) => {
    claimed.add(c.id);
    start(c);
    return { id: c.id, round: c.round };
  };
  /** The name a call's card reads it by: the tool's own, Filament's toolset's without its prefix, else its kind's. @param {Call} c */
  const nameOf = (c) => {
    const own = ownName(c);
    if (own) return own.replace(/^mcp__filament__/, "");
    return /** @type {Record<string, string>} */ (KIND_NAMES)[c.kind] || c.kind || "tool";
  };

  /** What the agent asked for: Claude's own message's input, else the call's. @param {Call} c */
  const inputOf = (c) => rawCalls.get(c.id)?.input ?? c.input;
  /**
   * A call of Filament's door (s6 g-door) as the call it stands for: the tool its words name, whole or with its server, as
   * its card reads it (`doorCall`), and that tool's input. The door judges it as that tool's own — its rules, its hooks,
   * the switch (http/mcp.js `#door`) —, and the run records it so (TL-21), as the loop's does (`unwrapDoor`): Filament's
   * own by its own name, as its direct calls are. Null for any other call, and for one whose words name no tool whole.
   * @param {Call} c
   */
  const throughDoor = (c) => {
    if (!filaments(c) || nameOf(c) !== MCP_DOOR) return null;
    const d = doorCall(MCP_DOOR, inputOf(c));
    return d && "call" in d ? { name: d.call.name.replace(/^mcp__filament__/, ""), input: d.call.input ?? {} } : null;
  };
  /** The name the run records a call by: the tool a call through the door reaches, else its own. @param {Call} c */
  const recorded = (c) => c.reaches?.name ?? c.name;

  /**
   * A call that names no tool Filament reads, of no kind of its own: how an agent that says none of its calls' tools
   * (ACP's guarantee alone) announces a call of an MCP server's — Filament's own among them. @param {Call} c
   */
  const unnamed = (c) => !ownName(c) && (!c.kind || c.kind === "other");
  /** What a call asked for, as the key a call over MCP pairs by: arguments with something in them, else none. @param {unknown} v */
  const keyOf = (v) => (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length ? v : null);
  /** The agent's own calls still running that name no tool and asked for exactly these arguments. @param {object} key */
  const alike = (key) => [...calls.values()].filter((c) => !c.nested && !c.ended && unnamed(c) && isDeepStrictEqual(keyOf(inputOf(c)), key));

  /**
   * A call's card: the loop's, from its name and input; where the input names no target, its location or its title
   * (a path whole until it is made relative to the working folder: the page cuts it where it is drawn; a fetch by the
   * address its title names). A call the agent names no tool for, of a kind the vocabulary has no tool for, reads by
   * its kind's word (KIND_WORDS), else by the agent's own title.
   * @param {Call} c
   */
  const cardFor = (c) => {
    const name = nameOf(c);
    const input = inputOf(c);
    const title = String(c.title || "").replace(/^`|`$/g, "").trim();
    const where = c.locations?.find((l) => l?.path)?.path;
    let card = cardOf(name, input && typeof input === "object" ? input : null);
    const word = ownName(c) ? "" : /** @type {Record<string, string>} */ (KIND_WORDS)[c.kind] || "";
    if (word) card = { kind: "other", title: word, subject: "" };
    else if (card.kind === "other" && !ownName(c) && title) return { kind: "other", title: oneLine(title), subject: where ? inRoot(String(where)) : "" };
    const path = !!word || FILE_CARDS.has(card.kind);
    // An MCP call's name says its tool and its server, Filament's own too; an agent's title for one only restates them
    // (Claude's is the name, Gemini CLI's and Qoder's "<tool> (<server> MCP Server)"), so its card is the loop's.
    const viaMcp = ownName(c).startsWith("mcp__");
    if (!viaMcp && (!card.subject || card.subject === name)) {
      const said = title.toLowerCase().startsWith(`${card.title.toLowerCase()} `) ? title.slice(card.title.length + 1) : title;
      const address = card.kind === "web" ? /https?:\/\/\S+/.exec(said)?.[0] || "" : "";
      card = { ...card, subject: where ? String(where) : path ? squash(said || card.subject) : oneLine(address || said || card.subject) };
    }
    return path ? { ...card, subject: inRoot(card.subject) } : card;
  };

  /**
   * Whether a call is whole enough to draw. Claude's: once its own message came, which names its model call and
   * carries its whole input. Another agent's: once its permission's question announced it, or it left `pending`, or
   * its title names a target — a sub-agent's once it left `pending`, since an agent that streams a call's input as
   * its model writes it (Cursor) has the whole prompt only by then.
   * @param {Call} c
   */
  const ready = (c) => rawCalls.has(c.id) || (!rawMessages && (c.asked || (announceable(c.title, c.kind, c.status) && !(c.status === "pending" && cardFor(c).kind === "subagent"))));

  /**
   * Whether a call is a command that could have made a commit, which its start says (`command`) for the commit watch
   * (app/watchers/commits.js): a command the agent runs — a shell's card, its own or Filament's Bash hand's, or the
   * kind `execute` where it names no tool —, a call of an MCP server's tool, and a button or a tool of a Space's app
   * pressed through Filament's space tool. Not one the chat's gate reads as only reading (`reads`): asked of a call the agent's own message names
   * (Claude's), which carries the tool's own name and its whole input as the gate reads a request for it — any other
   * agent's command is one, its input at its start being its title or a part. A command started in the background
   * through Filament is none here: its time is the hands' to say.
   * @param {Call} c @param {{ kind: string, title: string, subject: string }} card
   */
  const commands = (c, card) => {
    try {
      const input = inputOf(c);
      const runs = card.kind === "shell" && card.title === "Run";
      if (filaments(c)) {
        // Filament's own: its Bash hand runs a command as the agent's own shell does, and is read as that one is — by
        // the hand's own name, as the gate reads a request for a command; a call through its mcp tool to another
        // server's is one, unread; of the rest, a press alone.
        if (runs) return !(rawCalls.has(c.id) && reads?.({ kind: "execute", title: c.title, rawInput: input, locations: c.locations, name: nameOf(c) }));
        if (nameOf(c) !== "space") return card.kind === "mcp";
        const f = pressFieldsOf(spaceFields(input));
        return !!f && [f.press, f.tool].some((x) => x != null && x !== "");
      }
      if (c.kind !== "execute" && !runs && card.kind !== "mcp") return false;
      return !(rawCalls.has(c.id) && reads?.({ kind: c.kind, title: c.title, rawInput: input, locations: c.locations, name: ownName(c) }));
    } catch {
      return true;
    }
  };

  /** @param {Call} c */
  const editPaths = (c) => {
    const input = inputOf(c);
    const named = [c.file, ...c.locations.map((l) => l?.path), input?.file_path, input?.path, input?.notebook_path];
    return named.filter((p) => typeof p === "string" && p).map((p) => hostPath(p))
      .map((p) => (isAbsolute(p) ? resolve(p) : root ? resolve(root, p) : null));
  };

  /**
   * The files a call says it writes as it starts (`edits`), for the keeper of a chat's own times
   * (app/watchers/own-times.js): a call that writes by its card or its kind, as its end's `writes` reads one — a
   * command aside, whose while is `command`'s to say — names the files of its locations and of its input, absolute,
   * one named from the working folder read from `root`. `true` where it names none as it starts, or one that
   * cannot be placed (`editsSaid`). Null for a call that writes no file.
   * @param {Call} c @param {{ kind: string, title: string, subject: string }} card
   * @returns {string[] | true | null}
   */
  const edits = (c, card) => {
    if (card.kind === "shell" || c.kind === "execute" || !(WRITING_CARDS.has(card.kind) || WRITING_KINDS.has(c.kind))) return null;
    try {
      return editsSaid(editPaths(c));
    } catch {
      return true;
    }
  };

  /** @param {Call} c */
  const start = (c) => {
    if (c.started) return;
    c.started = true;
    c.at = now();
    c.card = cardFor(c);
    c.name = nameOf(c);
    c.reaches = throughDoor(c);
    // A command's card reads it without its shell (AC1-6); the call's own line rides as its args, as the loop's does,
    // and an MCP call's input as its JSON, which its card shows (nothing, when it took none) — a call through the door
    // the input of the tool it reaches. Filament's envelope tool rides as the loop's line of it: a letter, an answer, a
    // picture or the envelopes it opens, which its row reads.
    const input = inputOf(c);
    const reached = c.reaches ? c.reaches.input : input;
    const command = c.card.kind === "shell" ? input?.command : null;
    const mcp = c.card.kind === "mcp" ? (reached && typeof reached === "object" && Object.keys(reached).length ? JSON.stringify(reached) : "") : null;
    const envelope = filaments(c) && c.name === "envelope" ? envelopeSummary(input && typeof input === "object" ? input : {}) : null;
    const args = redactSecrets(cut(typeof command === "string" ? command : (envelope ?? mcp ?? c.card.subject), 160));
    const writes = edits(c, c.card);
    if (c.sub) {
      const top = c.sub.top || c.sub;
      c.round = top.round;
      top.calls++;
      // What it wrote before the call is on the run before the call.
      flushWords(top);
      publish({ type: "subagent-tool-start", round: top.round, parent: top.stub, id: c.id, name: recorded(c), args, card: c.card, ...(commands(c, c.card) ? { command: true } : {}), ...(writes ? { edits: writes } : {}) });
      return;
    }
    roundFor(rawCalls.get(c.id)?.msg || null, false);
    c.round = round;
    roundCalls.push(c.id);
    callStarts();
    publish({ type: "tool-start", round, name: recorded(c), args, card: c.card, id: c.id, ...(commands(c, c.card) ? { command: true } : {}), ...(writes ? { edits: writes } : {}) });
    void nowIn?.saw(round, { id: c.id, name: recorded(c), input: reached, locations: c.locations });
    go("acting", c.card.title);
    // Another agent's sub-agent is a call others nest under (`parentToolCallId`): its card is a sub-agent's.
    if (c.card.kind === "subagent" && !filaments(c)) {
      const input = inputOf(c) ?? {};
      subs.set(c.id, newSub({ id: c.id, stub: c.id, top: null, round, at: c.at, card: c.card }));
      // Its kind, as Cursor names it or as Claude does.
      const kind = kindWord(input.subagentType ?? input.subagent_type);
      publish({ type: "subagent-start", round, parent: c.id, description: c.card.subject, ...(kind ? { agent: kind } : {}), prompt: redactSecrets(cut(String(input.prompt ?? ""), SUBAGENT_CHARS)) });
    }
  };

  /**
   * The calls over MCP waiting to see the agent's call they came in, answered by this one where it is theirs: a call of
   * Filament's tool by their name (`callFor`, `callIsOwn`). @param {Call} c
   */
  const seenBy = (c) => {
    const seeker = seeking.findIndex((s) => claimable(c, s.name));
    if (seeker >= 0) seeking.splice(seeker, 1)[0].found(claim(c));
    const asker = asking.findIndex((s) => runsAs(c, s.name));
    if (asker >= 0) asking.splice(asker, 1)[0].found(!c.nested);
  };

  /** Filament's tools whose calls came in a call the agent's card was drawn for already, said once each. @type {Set<string>} */
  const drawnFirst = new Set();
  /**
   * A call the agent named no tool for, known as one of Filament's own: its server took the call over MCP that came in it
   * (`served`), and it is drawn, claimed and recorded so. One whose card was drawn before keeps it — its start and its
   * record said what was known then, and a call is drawn once —, and the run says so.
   * @param {Call} c @param {string} name
   */
  const servedIn = (c, name) => {
    if (c.started) {
      if (!drawnFirst.has(name)) note(`acp: a call of Filament's ${name} came in a call of the agent's that names no tool and was drawn before Filament's server took it: its card stays the agent's own`);
      drawnFirst.add(name);
      return;
    }
    c.toolName = `mcp__filament__${name}`;
    seenBy(c);
  };

  /**
   * Calls Filament's server took for the turn that came in no call the agent had said: a call it says within
   * CALL_SEEN_MS that names no tool and asked for the same is theirs (`servedEarly`).
   * @type {{ name: string, key: object, timer: ReturnType<typeof setTimeout> }[]}
   */
  const early = [];
  /** The calls over MCP alike calls of the agent's left unpaired, said once each. @type {Set<string>} */
  const toldAlike = new Set();

  /**
   * A call the agent names no tool for, said after a call of Filament's that asked for the same: that one's, where it
   * is the only call of the agent's running that asked so, and the early calls that asked so name one tool.
   * @param {Call} c
   */
  const servedEarly = (c) => {
    const key = keyOf(inputOf(c));
    const took = key ? early.filter((s) => isDeepStrictEqual(s.key, key)) : [];
    if (!key || !took.length || new Set(took.map((s) => s.name)).size > 1 || alike(key).length > 1) return;
    early.splice(early.indexOf(took[0]), 1);
    clearTimeout(took[0].timer);
    servedIn(c, took[0].name);
  };

  /** @param {Call} c */
  const flushOutput = (c) => {
    if (c.outTimer) clearTimeout(c.outTimer);
    c.outTimer = null;
    if (!c.outPending || !c.started) return;
    const text = c.outPending.slice(-OUTPUT_TAIL_CHARS);
    c.outPending = "";
    publish({ type: "tool-output", round: c.round, id: c.id, text });
  };
  /** @param {Call} c @param {string} text */
  const addOutput = (c, text) => {
    c.output += text;
    c.outPending = (c.outPending + text).slice(-OUTPUT_TAIL_CHARS);
    if (!c.outTimer && c.started) {
      c.outTimer = setTimeout(() => flushOutput(c), OUTPUT_FLUSH_MS);
      c.outTimer.unref?.();
    }
  };

  /**
   * @param {Call} c
   * @param {{ ok: boolean, stopped?: boolean, notRun?: "declined" | "refused" | "vetoed" | "stopped", why?: string, hook?: string }} how  `notRun`:
   *   its permission's answer kept it from running (`why`: what refused it; `hook`: the person's hook that did), the
   *   person's objection did (`vetoed`), or the turn stopped while it was asked
   */
  const end = (c, how) => {
    if (c.ended) return;
    if (!c.started) start(c);
    flushOutput(c);
    c.ended = true;
    batchMoved(batches.get(c.id));
    const raw = rawResults.get(c.id);
    // A sub-agent's own call that brought no result of its own reports what the sub-agent said.
    if (!c.output && !c.result) c.result = subs.get(c.id)?.words || "";
    const result = keptResult(raw ? raw.text : c.output || c.result);
    c.ok = raw ? how.ok && !raw.isError : how.ok;
    // What the agent showed of the result, counted: nothing to count when it showed none (Claude's raw result is what
    // the model read, an empty one too). A call that never ran counts none and shows none, as the loop's declined and
    // refused calls.
    const shown = !!raw || !!result;
    // The pictures it handed the model, kept beside the run files for its card (HarnessV4_Tasks U9): a file the agent
    // named by a path in its folder (Codex's imageView) is read from there. A call that never ran handed none.
    const kept = !how.notRun && c.pictures.length && keepImages ? keepImages(c.pictures.map((p) => ("path" in p ? { path: root && !isAbsolute(p.path) ? join(root, p.path) : hostPath(p.path) } : p))) : null;
    // A call that writes or runs a command, by its card or its kind: its end says so, so a sub-agent's run knows it
    // changed something whatever the agent names the tool (the review of 46a624ab4).
    const writes = !how.notRun && (WRITING_CARDS.has(String(c.card?.kind)) || WRITING_KINDS.has(c.kind));
    /** @type {Record<string, any>} */
    const fields = {
      name: recorded(c),
      ok: c.ok,
      ms: now() - c.at,
      id: c.id,
      card: c.card,
      ...(writes ? { writes: true } : {}),
      ...(how.notRun ? { chars: 0 } : shown ? { chars: result.length } : {}),
      ...(!how.notRun && result ? { preview: cut(result, previewChars) } : {}),
      ...(c.exitCode != null ? { exitCode: c.exitCode } : {}),
      ...(c.commandNote && !how.notRun ? { commandNote: c.commandNote } : {}),
      ...(how.stopped ? { stopped: true } : {}),
      // As the loop ends a call it kept from running (loop.js): a hook's refusal names the hook, a rule's says why.
      ...(how.notRun === "declined" ? { declined: true } : how.notRun === "refused" ? { refused: true, ...(how.hook ? { hook: how.hook } : how.why ? { reason: how.why } : {}) } : how.notRun === "vetoed" ? { vetoed: true } : how.notRun === "stopped" ? { notRun: true } : {}),
      ...(c.file ? { file: inRoot(c.file) } : {}),
      ...(kept?.images.length ? { images: kept.images } : {}),
      ...(kept?.notKept ? { imagesNotKept: kept.notKept } : {}),
    };
    if (writes) {
      wroteSinceSnapshot = true;
      // Its own files are the ones its call named (HarnessV4_Git_Plan GWC-9); what changed while a command ran is not.
      if (c.card?.kind === "shell" || c.kind === "execute") roundWrote.command = true;
      else for (const path of editPaths(c)) if (path) roundWrote.own.add(path);
    }
    const sub = subs.get(c.id);
    if (sub && !sub.ended && !sub.background) endSub(sub, c.ok ? "completed" : how.stopped ? "cancelled" : "failed", result);
    if (c.sub) {
      const top = c.sub.top || c.sub;
      publish({ type: "subagent-tool-end", round: top.round, parent: top.stub, ...fields });
      return;
    }
    if (!c.ok && !c.cut && (c.executed || how.notRun)) {
      const info = commandEnd(c.id, c.exitCode, how.notRun || c.commandNote);
      if (info) commandEnds.push(info);
    }
    // A sub-agent launched in the background came back at once: its card runs on, and its task's end ends it, once.
    if (!sub?.background || (sub.ended && !sub.closed)) publish({ type: "tool-end", round: c.round, ...fields });
    // Its result goes with the agent's next call — not a background sub-agent's, whose task may end after that call.
    if (!sub?.background) readyAt = now();
    if (![...calls.values()].some((x) => x.started && !x.ended && !x.sub)) go("observing", c.card?.title || c.name);
  };

  /** @param {Sub} sub @param {string} how  the agent's word for its end @param {string} [report] */
  const endSub = (sub, how, report = sub.words) => {
    if (sub.ended) return;
    flushWords(sub);
    sub.ended = true;
    const status = /** @type {Record<string, string>} */ (SUBAGENT_STATUS)[how] || "failed";
    const ok = status === "done";
    const ms = now() - sub.at;
    const said = keptResult(String(report || ""));
    const own = calls.get(sub.stub);
    if (sub.top) {
      // A sub-agent's own sub-agent is a call on its card: where a call of the run's stands for it, the row ends once,
      // with whichever came first of its end and the call's.
      if (own?.ended) return;
      if (own) own.ended = true;
      publish({ type: "subagent-tool-end", round: sub.top.round, parent: sub.top.stub, name: own?.name || "agent", ok, ms, id: sub.stub, card: sub.card, chars: said.length, ...(said ? { preview: cut(said, previewChars) } : {}) });
      return;
    }
    const model = own?.model || sub.model;
    publish({ type: "subagent-end", round: sub.round, parent: sub.stub, status, ok, ms, toolCalls: sub.calls, ...(model ? { model } : {}), ...(said ? { report: cut(said, SUBAGENT_CHARS) } : {}) });
    // A sub-agent with no call of its own on the run (its session stands for it), and one launched in the background,
    // whose call came back at once: its card ends with it.
    if (own && !sub.background) return;
    sub.closed = true;
    publish({ type: "tool-end", round: sub.round, name: own?.name || "agent", ok, ms, id: sub.stub, card: sub.card, chars: said.length, ...(said ? { preview: cut(said, previewChars) } : {}), ...(status === "stopped" ? { stopped: true } : {}) });
  };

  /**
   * A sub-agent's own plan, whole on each change, on its card (HarnessV3-ACP AC3-4): never the turn's checklist. A
   * sub-agent's own sub-agent is a call on its parent's card, with no card of its own to draw one on.
   * @param {Sub | undefined} sub @param {{ text: string, status: string }[]} items @param {string} json
   */
  const subPlan = (sub, items, json) => {
    if (!sub || sub.top || !items.length || json === sub.plan) return;
    sub.plan = json;
    publish({ type: "subagent-plan", round: sub.round, parent: sub.stub, items });
  };

  /**
   * What a sub-agent wrote since the run last heard, onto the run (HarnessV4_Tasks E15 step 5, AG-154): the piece its
   * newest message gained, and its thinking's where its agent sends any, so its thread shows it at work and a long
   * message costs the log its own length once. A sub-agent's own sub-agent is a call on its parent's card: nothing of
   * its words is said.
   * @param {Sub} sub
   */
  const flushWords = (sub) => {
    if (sub.wordsTimer) clearTimeout(sub.wordsTimer);
    sub.wordsTimer = null;
    if (sub.top) return;
    for (const kind of WORD_KINDS) {
      const thinking = kind === "thinking";
      const whole = thinking ? sub.thought : sub.words;
      if (whole.length <= sub.sent[kind]) continue;
      publish({ type: "subagent-words", round: sub.round, parent: sub.stub, msg: (thinking ? sub.lastThought : sub.lastMsg) || "", ...(thinking ? { thinking: true } : {}), text: whole.slice(sub.sent[kind]) });
      sub.sent[kind] = whole.length;
    }
  };
  /** @param {Sub} sub */
  const wordsMoved = (sub) => {
    if (sub.top || sub.ended || sub.wordsTimer) return;
    sub.wordsTimer = setTimeout(() => flushWords(sub), SUBAGENT_WORDS_MS);
    sub.wordsTimer.unref?.();
  };

  /**
   * A sub-agent's words: its newest message's are what it reports. Where its agent names no message (Cursor's task),
   * a call it made since begins the next one, as its thread reads them.
   * @param {Sub} sub @param {string | null} msg @param {string} words
   */
  const subSaid = (sub, msg, words) => {
    if (msg !== sub.lastMsg || (msg == null && sub.calls !== sub.saidAt)) {
      flushWords(sub);
      sub.words = "";
      sub.sent.text = 0;
      sub.saidAt = sub.calls;
    }
    sub.lastMsg = msg;
    sub.words += words;
    wordsMoved(sub);
  };

  /** A sub-agent's thinking, where its agent sends it: a message's, as its words are. @param {Sub} sub @param {string | null} msg @param {string} words */
  const subThought = (sub, msg, words) => {
    if (msg !== sub.lastThought || (msg == null && sub.calls !== sub.thoughtAt)) {
      flushWords(sub);
      sub.thought = "";
      sub.sent.thinking = 0;
      sub.thoughtAt = sub.calls;
    }
    sub.lastThought = msg;
    sub.thought += words;
    wordsMoved(sub);
  };

  /** A sub-agent first heard of. @param {Pick<Sub, "id" | "stub" | "top" | "round" | "at" | "card">} o @returns {Sub} */
  const newSub = (o) => ({ ...o, lastMsg: null, words: "", ...NO_WORDS_YET(), calls: 0, ended: false, background: false, closed: false, raw: false, model: "", held: 0, plan: "" });

  /** A call first heard of. @param {string} id @param {Sub | null} owner  the sub-agent whose call it is @returns {Call} */
  const newCall = (id, owner) => ({ id, toolName: "", kind: "", title: "", status: "pending", input: null, locations: [], started: false, ended: false, ok: false, round: 0, at: now(), card: null, name: "", reaches: null, sub: owner, nested: !!owner, outPending: "", outTimer: null, output: "", exitCode: null, result: "", cut: false, file: "", pictures: [], model: "", asked: false });

  /** @param {any} ev */
  const onTool = (ev) => {
    const id = String(ev.id || "");
    if (!id) return;
    let c = calls.get(id);
    if (!c) {
      // A sub-agent's call names its session, the call that launched it, or both (Claude's).
      const owner = (ev.subagent && subs.get(String(ev.subagent))) || (ev.parentToolCallId && subs.get(String(ev.parentToolCallId))) || null;
      c = newCall(id, owner);
      calls.set(id, c);
      // The model wrote the call: writing, where no message of the agent's says its blocks (Claude's does).
      if (!rawMessages && !ev.subagent && !ev.parentToolCallId) writes();
    }
    if (ev.subagent || ev.parentToolCallId) c.nested = true;
    if (ev.toolName) c.toolName = String(ev.toolName);
    if (ev.asked) c.asked = true;
    if (ev.title) c.title = String(ev.title);
    if (ev.kind) c.kind = String(ev.kind);
    if (ev.status) c.status = String(ev.status);
    if (ev.rawInput && typeof ev.rawInput === "object" && Object.keys(ev.rawInput).length) c.input = ev.rawInput;
    if (Array.isArray(ev.locations) && ev.locations.length) c.locations = ev.locations;
    // An update's content replaces the call's (ACP), all of it: an announcement's words (Gemini CLI's explanation of a
    // command, Qoder's copy of the input) are no result once the end brings none. A diff has no words (`textOf`): the
    // snapshots count it. A call that ended keeps the result it ended with: Qoder's word on a call the bridge ended as
    // not run comes after.
    // Its pictures with it: a later content replaces them too (U9).
    if (Array.isArray(ev.content) && !c.ended) {
      c.result = unfenced(textOf(ev.content));
      c.pictures = picturesIn(ev.content);
    }
    if (ev.rawOutput != null && !c.ended && !c.result) c.result = typeof ev.rawOutput === "string" ? ev.rawOutput : textOf(ev.rawOutput) || JSON.stringify(ev.rawOutput);
    if (ev.executed) c.executed = ev.executed;
    if (ev.exitCode != null) c.exitCode = Number(ev.exitCode);
    if (typeof ev.file === "string" && ev.file) c.file = ev.file;
    if (typeof ev.model === "string" && ev.model) c.model = ev.model;
    // A call of Filament's its server took before the agent said this one, where this one is it: drawn as it from the start.
    if (early.length && !c.nested && !c.ended && unnamed(c)) servedEarly(c);
    if (!c.started && ready(c)) start(c);
    seenBy(c);
    if (ev.terminalOutput?.output) addOutput(c, String(ev.terminalOutput.output));
    if (isCommandNote(ev.commandNote)) {
      const search = ev.commandNote === "no-match" || ev.commandNote === "limited";
      if (!search || !c.output || c.output === c.result) c.commandNote = ev.commandNote;
    }
    // A call its permission's answer, or a hook before it, kept from running (the bridge's word, not the agent's: such an
    // agent says nothing more of it), answered in the archive as the loop answers one — in the words its model read in
    // its place, where the bridge knows them (`said`); one the turn's stop came before is Stopped.
    if (ev.notRun === "declined" || ev.notRun === "refused" || ev.notRun === "vetoed" || ev.notRun === "stopped") {
      if (!c.ended) c.result = typeof ev.said === "string" && ev.said ? ev.said : notRunWords(ev.notRun, String(ev.why || ""));
      end(c, { ok: false, notRun: ev.notRun, why: String(ev.why || ""), ...(typeof ev.hook === "string" && ev.hook ? { hook: ev.hook } : {}), ...(ev.notRun === "stopped" ? { stopped: true } : {}) });
    } else if (c.status === "completed" || c.status === "failed") end(c, { ok: c.status === "completed" });
  };

  /**
   * A sub-agent's session that Claude announces for a task whose launch is a call of the turn (`taskCalls`): the two
   * are one sub-agent, drawn once, on the call's card, which the archive's copy of the turn names it by. The call is
   * drawn here where its own update has not come: Claude's adapter sends an Agent call's only with its result. A
   * sub-agent's own sub-agent is that call on its parent's card. → whether the session was such a one.
   * @param {string} id  the session @param {Sub | null} top  the sub-agent whose session announced it
   */
  const sessionOfCall = (id, top) => {
    const callId = taskCalls.get(id);
    const said = callId ? rawCalls.get(callId) : null;
    if (!callId || !said) return false;
    let c = calls.get(callId);
    if (!c) {
      c = newCall(callId, said.sub || top);
      calls.set(callId, c);
    }
    start(c);
    const owner = c.sub ? c.sub.top || c.sub : null;
    let sub = subs.get(callId);
    if (!sub && owner && c.card?.kind === "subagent") {
      sub = newSub({ id: callId, stub: callId, top: owner, round: owner.round, at: c.at, card: c.card });
      subs.set(callId, sub);
    }
    if (!sub) return false;
    sub.raw = true;
    subs.set(id, sub);
    return true;
  };

  /** @param {any} ev */
  const onSubagent = (ev) => {
    const id = String(ev.id || "");
    if (!id) return;
    if (ev.state === "spawned" || ev.state === "started") {
      if (subs.has(id)) return;
      const parent = ev.subagent ? subs.get(String(ev.subagent)) || null : null;
      const top = parent ? parent.top || parent : null;
      if (sessionOfCall(id, top)) return;
      const name = String(ev.name || ev.description || "sub-agent");
      const card = { kind: "subagent", title: "Agent", subject: oneLine(name) };
      // A sub-agent that is a call (`call`: Cursor's task, whose own updates follow under the same id) is drawn once,
      // on the call's card, and the call's end ends the card, as another agent's sub-agent call does.
      const sub = newSub({ id, stub: ev.call ? id : `sa:${id}`, top, round: top ? top.round : round, at: now(), card });
      const own = () => {
        if (!ev.call) return;
        const description = String(ev.description || "");
        const c = newCall(id, top);
        Object.assign(c, { started: true, status: "in_progress", at: sub.at, round: sub.round, card, name: "agent", input: { description: name, ...(description ? { prompt: description } : {}) } });
        calls.set(id, c);
      };
      if (top) {
        subs.set(id, sub);
        top.calls++;
        own();
        flushWords(top);
        publish({ type: "subagent-tool-start", round: top.round, parent: top.stub, id: sub.stub, name: "agent", args: redactSecrets(cut(name, 160)), card });
        return;
      }
      roundFor(null, false);
      sub.round = round;
      roundCalls.push(sub.stub);
      subs.set(id, sub);
      own();
      callStarts();
      const kind = kindWord(ev.kind);
      publish({ type: "tool-start", round, name: "agent", args: redactSecrets(cut(name, 160)), card, id: sub.stub });
      publish({ type: "subagent-start", round, parent: sub.stub, description: name, ...(kind ? { agent: kind } : {}), ...(ev.model ? { model: String(ev.model) } : {}), prompt: redactSecrets(cut(String(ev.description || ""), SUBAGENT_CHARS)) });
      go("acting", "a sub-agent");
      return;
    }
    const sub = subs.get(id);
    if (sub && /** @type {Record<string, string>} */ (SUBAGENT_STATUS)[ev.state]) endSub(sub, ev.state);
  };

  /**
   * A call the agent never announced — Claude's adapter keeps its task tools to itself (TaskCreate, TaskUpdate and
   * TodoWrite become its plan) — drawn when its result comes, in its model call's round, so the turn's calls are all on
   * the run, as the archive has them. A sub-agent's launch is not one: its session stands for it.
   * @param {string} id @param {Sub | null} owner
   */
  const unannounced = (id, owner) => {
    const said = rawCalls.get(id);
    if (!said || calls.has(id)) return;
    const c = newCall(id, owner);
    c.toolName = said.name;
    c.input = said.input;
    if (cardFor(c).kind === "subagent") return;
    calls.set(id, c);
    end(c, { ok: true });
  };

  /**
   * An agent's question to the person (HarnessV3-ACP AC2-4): on the card of the agent's own call it belongs to, else on
   * a card of its own in the open round, as a call of the round's. The page draws its form from the event, and answers
   * it by its id while the event says it waits.
   * @param {any} ev
   */
  const onAsk = (ev) => {
    const id = String(ev.id || "");
    const form = ev.form;
    if (!id || !form || asks.has(id)) return;
    const c = form.call ? calls.get(String(form.call)) : null;
    const call = c && !c.sub && !c.ended ? c : null;
    if (call && !call.started) start(call);
    /** @type {{ kind: string, title: string, subject: string } | null} */
    let own = null;
    if (!call) {
      if (!round) openRound(null);
      own = { kind: form.kind === "plan" ? "proposal" : "ask", title: /** @type {Record<string, string>} */ (ASK_CARDS)[form.kind] || "Ask", subject: oneLine(askedOf(form)) };
      roundCalls.push(`ask:${id}`);
      callStarts();
      publish({ type: "tool-start", round, name: "ask", args: redactSecrets(cut(askedOf(form), 160)), card: own, id: `ask:${id}` });
    }
    const r = call ? call.round : round;
    asks.set(id, { round: r, call: call ? call.id : null, own, at: now() });
    publish({
      type: "ask",
      round: r,
      kind: form.kind === "plan" ? "proposal" : form.kind,
      tool: call ? call.name : "ask",
      question: cut(askedOf(form), 400),
      waits: ev.waits === true,
      id,
      ...(call ? { call: call.id } : {}),
      form,
    });
  };
  /**
   * A question settled, with the person's answer in words: a card of its own ends with them. One asked before the turn
   * was continued (an outside client answered it) is settled in the round running now. A card nobody answered in its
   * wait says how long it waited (`lapsed`, core/card-wait.js): the run counts it, and Now says so.
   * @param {any} ev
   */
  const onAskEnd = (ev) => {
    const id = String(ev.id || "");
    if (!id) return;
    const a = asks.get(id);
    asks.delete(id);
    const words = Array.isArray(ev.words) ? ev.words.map(String) : [];
    const outcome = String(ev.outcome || "cancelled");
    const lapsed = Number(ev.lapsed) > 0 ? Number(ev.lapsed) : 0;
    publish({ type: "ask-end", round: a ? a.round : round, id, ...(a?.call ? { call: a.call } : {}), outcome, words, ...(ev.nobody ? { nobody: true } : {}), ...(lapsed ? { lapsed } : {}) });
    if (!a?.own) return;
    const said = words.join("\n");
    publish({ type: "tool-end", round: a.round, name: "ask", ok: outcome !== "cancelled", ms: now() - a.at, id: `ask:${id}`, card: a.own, chars: said.length, ...(said ? { preview: said } : {}), ...(outcome === "cancelled" ? { stopped: true } : {}) });
  };
  /**
   * A card the agent's pre-tool hook held, handed to the agent's own ask as the hook let it go: it still waits, the same
   * card under the same id, and its ask-end settles it as ever. One that no longer waits says nothing.
   * @param {any} ev
   */
  const onAskHanded = (ev) => {
    const id = String(ev.id || "");
    const a = asks.get(id);
    if (!a) return;
    publish({ type: "ask-handed", round: a.round, id, ...(a.call ? { call: a.call } : {}), why: String(ev.why || "") });
  };

  /** The ended compaction's mark, in the round it ended in: 0 before the turn's first model call. */
  const markCompaction = () => {
    if (!compactionEnded) return;
    const { id, round: r, facts, sid } = compactionEnded;
    compactionEnded = null;
    compactions.set(id, "marked");
    publish({ type: "compaction", round: r, own: true, ...(agent ? { by: agent } : {}), ...(sid ? { session: sid } : {}), ...facts });
  };
  /**
   * The agent compacting its own context (Codex's `contextCompaction`, Claude's compaction): its start is the loop's
   * `compacting`, its end the mark, with what the agent said of it — the tokens before and after, the time, a
   * /compact's, the summary it kept (HarnessV3-ACP AC5-7), or why it failed. Between them `compacting` says again how
   * much of its summary it has written (`chars`, HarnessV4_Tasks U3-5), where the agent streams it.
   * @param {any} ev
   */
  const onCompaction = (ev) => {
    if (ev.subagent) return;
    const id = String(ev.id || "");
    const was = compactions.get(id);
    // What the archive keeps of it comes with its end, or after it (Claude's adapter sends its figures then). It falls
    // between two of the agent's model calls: what comes after it is the next one's, a round of its own, even from an
    // agent that names no call (Codex) — so the copy's cut after its last call keeps every call after it.
    if (ev.state === "completed" && !ownCompactions.some((c) => c.id === id)) {
      ownCompactions.push({ id, inferred: !!ev.inferred, summary: "", cutAfter: lastCall(), earlier: null, partial: false, manual: false, before: 0, after: 0, bare: false, ms: 0, next: null });
      anew = true;
    }
    if (Array.isArray(ev.kept) && ev.kept.length) keptSaid.set(id, ev.kept.map(String));
    const kept = ownCompactions.find((c) => c.id === id);
    if (kept) {
      // Where the agent says what it kept whole outside its summary (Claude keeps its newest messages, `kept`, said after
      // its end, or before it): its summary stands for the turn's work up to the call before the first of them, none of
      // it where that is of an earlier turn's, which places it (`earlier`).
      const said = keptSaid.get(id);
      if (said) {
        const at = keptMarks.cutOf(said);
        kept.cutAfter = at?.cutAfter ?? null;
        kept.earlier = at && !at.placed ? said : null;
      }
      if (ev.summary) kept.summary = String(ev.summary);
      if (ev.partial) kept.partial = true;
      if (ev.manual) kept.manual = true;
      if (Number(ev.tokensBefore) > 0) kept.before = Number(ev.tokensBefore);
      if (Number(ev.tokensAfter) > 0) {
        kept.after = Number(ev.tokensAfter);
        kept.bare = !!ev.bare;
      }
      if (Number(ev.ms) > 0) kept.ms = Number(ev.ms);
    }
    if (was === "marked") return;
    if (ev.written != null && !ev.state) {
      if (was === "started") publish({ type: "compacting", round, own: true, ...(agent ? { by: agent } : {}), chars: Number(ev.written) || 0 });
      return;
    }
    if (ev.state === "started") {
      if (was) return;
      compactions.set(id, "started");
      publish({ type: "compacting", round, own: true, ...(agent ? { by: agent } : {}) });
      return;
    }
    const facts = {
      ...(Number(ev.tokensBefore) > 0 ? { tokensBefore: Number(ev.tokensBefore) } : {}),
      ...(Number(ev.tokensAfter) > 0 ? { tokensAfter: Number(ev.tokensAfter) } : {}),
      ...(Number(ev.ms) > 0 ? { ms: Number(ev.ms) } : {}),
      ...(ev.manual ? { manual: true } : {}),
      ...(ev.summary ? { summary: cut(String(ev.summary), KEPT_SUMMARY_CHARS), ...(String(ev.summary).length > KEPT_SUMMARY_CHARS ? { summaryCut: true } : {}) } : {}),
      ...(ev.state === "failed" ? { result: "failed", ...(ev.error ? { error: cut(String(ev.error), 300) } : {}) } : {}),
      // Where its summary stops in the turn's work, and how it came to be known: what a turn a restart cut off is given
      // from the log (sessions/cut-turns.js `keep`), as the run's own end gives it (`archive`).
      // Its own id where the agent named one, so a start that keeps it twice writes it once (`heardOf`).
      ...(kept ? { cutAfter: kept.cutAfter, ...(kept.inferred ? { inferred: true } : {}), ...(kept.partial ? { partial: true } : {}), ...(kept.id && !kept.inferred ? { compactionId: kept.id } : {}) } : {}),
    };
    if (was === "ended" && compactionEnded) {
      Object.assign(compactionEnded.facts, facts);
      return;
    }
    if (ev.state !== "completed" && ev.state !== "failed") return;
    markCompaction();
    compactions.set(id, "ended");
    // The session it was made in, as it ends: its mark may be said later (`markCompaction`).
    const sid = session?.() || null;
    compactionEnded = { id, round, facts, sid: sid ? String(sid) : null };
    compactedAt = now();
    readyAt = compactedAt;
  };

  /**
   * What the agent's context holds while it works (HarnessV3-ACP AC3-5), as the agent counts it: Claude's
   * `usage_update` (each model call, a compaction's end, the result), Codex's newest model call; or Filament's estimate
   * at each model call's end (the Cursor SDK's, `estimated`). Published when it moved, with the agent's window where
   * it names one: the meter's figure until the turn's record lands. Codex's report names its newest call's prompt too
   * (`call`), which the Cache instrument reads (`heardCall`), and what that call wrote (`wrote`), the speed gauge's.
   * @param {any} ev
   */
  const onUsage = (ev) => {
    if (ev.call) heardCall(ev.call);
    // A report that comes as each model call ends, saying what it wrote (Codex's): that call is over.
    if (Number(ev.wrote) > 0) written(Math.round(Number(ev.wrote)));
    const tokens = Math.round(Number(ev.usage?.used));
    if (!(tokens > 0)) return;
    const window = Number(ev.usage?.size) > 0 ? Math.round(Number(ev.usage.size)) : null;
    if (window) heldWindow = window;
    const exact = !ev.estimated;
    heldNow = { tokens, window, exact };
    // The first count after the call's blocks, before any step of it ended, is its end's (claude-agent-acp's at the
    // call's message_delta); one heard once a step ended is the next call's start.
    if (exact && writing.fromHeld && !writing.toHeld && readyAt <= writing.at) writing.toHeld = tokens;
    const key = `${tokens}/${window}/${exact}`;
    if (key === lastHeld) return;
    lastHeld = key;
    publish({ type: "held", round, tokens, window, exact });
  };

  /**
   * One model call of the agent's own (its sub-agents' are theirs), its prompt as the provider counted it: Claude's raw
   * message, which carries its call's usage on each of its blocks, or Codex's report of its newest call. Said once per
   * call — `msg` names it where the agent does — and kept as the turn's newest. `split`: its usage's `cache_creation`,
   * where the provider split its writes by lifetime. A call whose usage carried no cache count (core/cache-facts.js
   * `saysCache`) is none of the Cache instrument's: nothing is said of it, and the newest call stays the one before.
   * @param {{ input?: unknown, cacheRead?: unknown, cacheWrite?: unknown, split?: any }} c @param {string} [msg]
   */
  const heardCall = (c, msg = "") => {
    if (!saysCache(c.cacheRead, c.cacheWrite)) return;
    const [input, cacheRead, cacheWrite] = [c.input, c.cacheRead, c.cacheWrite].map((v) => Math.max(0, Math.round(Number(v) || 0)));
    if (!(input + cacheRead + cacheWrite > 0)) return;
    const key = `${msg}/${input}/${cacheRead}/${cacheWrite}`;
    if (key === lastModelCallKey) return;
    lastModelCallKey = key;
    if (Number(c.split?.ephemeral_1h_input_tokens) > 0) callTtlMs = 3_600_000;
    else if (Number(c.split?.ephemeral_5m_input_tokens) > 0) callTtlMs = 300_000;
    lastModelCall = { input, cacheRead, cacheWrite, ...(callTtlMs ? { ttlMs: callTtlMs } : {}) };
    lastModelCallAt = readyAt;
    const counted = { held: input + cacheRead + cacheWrite, read: cacheRead };
    if (!firstCall && !compactions.size) firstCall = counted;
    for (const c of ownCompactions) if (!c.next) c.next = counted;
    publish({ type: "round-cache", round, input, cacheRead, cacheWrite, ...(callTtlMs ? { ttlMs: callTtlMs } : {}) });
  };

  /** Whether the model has the result of its call by that id: Claude's raw message says it, or the call ended. @param {string} id */
  const hasResult = (id) => rawResults.has(id) || calls.get(id)?.ended === true;
  /** A batch is over once it is whole and each of its calls has its result. @param {Batch | undefined} b */
  const batchMoved = (b) => {
    if (b?.whole && b.calls.every(hasResult)) b.end();
  };
  /**
   * A block of the main thread's model message `msg`, in the message's order, as Claude's raw message says it: a call
   * of Filament's agent tool joins the batch open in that message, else begins one; a call of another tool, or any
   * block of another message, makes the open one whole. A message Claude names no id for asks nothing together.
   * @param {string} msg @param {any} b
   */
  const batchBlock = (msg, b) => {
    const launch = !!msg && b?.type === "tool_use" && !!b.id && String(b.name || "") === `mcp__filament__${LAUNCH_TOOL}`;
    if (batchNow && (batchNow.msg !== msg || (b?.type === "tool_use" && !launch))) {
      batchNow.whole = true;
      batchMoved(batchNow);
      batchNow = null;
    }
    if (!launch) return;
    if (!batchNow) {
      /** @type {() => void} */
      let end = () => {};
      const over = new Promise((/** @type {(v?: void) => void} */ r) => (end = r));
      batchNow = { msg, calls: [], whole: false, over, end };
    }
    batchNow.calls.push(String(b.id));
    batches.set(String(b.id), batchNow);
  };

  /** @param {any} message */
  const onRaw = (message) => {
    const type = String(message?.type || "");
    const key = rawType(message);
    rawCounts[key] = (rawCounts[key] || 0) + 1;
    const main = message?.parent_tool_use_id == null;
    keptMarks.heard(message);
    // The sub-agent whose message it is, when Claude launched it with a call the run follows.
    const sub = main ? null : subs.get(String(message.parent_tool_use_id)) || null;
    const content = Array.isArray(message?.message?.content) ? message.message.content : [];
    if (type === "assistant") {
      const msg = String(message.message?.id || message.uuid || "");
      // The main thread's message names its model call: a call whose own update never comes (a sub-agent's launch,
      // which its session stands for) still lands in its round.
      if (main && msg) roundFor(msg, false);
      const u = message.message?.usage;
      if (main && u) heardCall({ input: u.input_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, split: u.cache_creation }, msg);
      // Each block of the call ends as Claude sends it, its usage the call's: what it wrote, said as its round closes.
      if (main && msg && content.length && message.message?.model !== "<synthetic>") {
        if (writing.msg !== msg) writing = { ...writing, msg, fromHeld: heldNow?.exact ? heldNow.tokens : 0, toHeld: 0 };
        writes();
        writing.output = Math.max(writing.output, Math.round(Number(u?.output_tokens)) || 0);
      }
      if (main) for (const b of content) batchBlock(String(message.message?.id || ""), b);
      for (const b of content)
        if (b?.type === "tool_use" && b.id) {
          rawCalls.set(String(b.id), { msg, name: String(b.name || ""), input: b.input ?? null, sub, ...(main ? {} : { nested: /** @type {const} */ (true) }) });
          for (const w of awaitingMessage.filter((x) => x.id === String(b.id))) w.found(rawCalls.get(String(b.id)) || null);
          const c = calls.get(String(b.id));
          if (c && !c.started) start(c);
        }
      const model = String(message.message?.model || "");
      if (sub && model && model !== "<synthetic>") sub.model = model;
      if (sub)
        for (const b of content) {
          if (b?.type === "text" && b.text) subSaid(sub, msg, String(b.text));
          else if (b?.type === "thinking" && b.thinking) subThought(sub, msg, String(b.thinking));
        }
      const kept = content.filter((/** @type {any} */ b) => b?.type === "text" || b?.type === "tool_use");
      if (!main || !kept.length) return;
      // A model call is one message, whatever came between its blocks: Claude sends each block as it ends, and a
      // block's call runs before the next block comes.
      const own = rawThread.findLast((m) => m.role === "assistant");
      if (own?.msg === msg) own.content.push(...kept);
      else rawThread.push({ role: "assistant", msg, content: kept });
    } else if (type === "user") {
      const results = content.filter((/** @type {any} */ b) => b?.type === "tool_result" && b.tool_use_id);
      for (const r of results) rawResults.set(String(r.tool_use_id), { text: textOf(r.content), isError: r.is_error === true });
      for (const r of results) batchMoved(batches.get(String(r.tool_use_id)));
      // The result of a call that launched a sub-agent. One that came back at once says only that it was launched: the
      // sub-agent runs on in the background. Any other is the call's end, which Claude's adapter says no other way.
      for (const r of results) {
        const launched = subs.get(String(r.tool_use_id));
        const own = launched?.stub === String(r.tool_use_id) ? calls.get(launched.stub) : null;
        if (!launched || !own) continue;
        if (message.tool_use_result?.status === "async_launched") launched.background = true;
        else end(own, { ok: r.is_error !== true });
      }
      if (main || sub) for (const r of results) unannounced(String(r.tool_use_id), sub);
      if (!main || !results.length) return;
      const last = rawThread[rawThread.length - 1];
      if (last?.role === "user") last.content.push(...results);
      else rawThread.push({ role: "user", content: results });
    } else if (type === "system" && message.subtype === "thinking_tokens") thinkingTokens(Number(message.estimated_tokens));
    else if (type === "system" && message.subtype === "task_started") {
      if (message.task_id && message.tool_use_id) taskCalls.set(String(message.task_id), String(message.tool_use_id));
    } else if (type === "system" && message.subtype === "task_progress") {
      // What a sub-agent holds, as Claude says it with each of its calls: on the run where it moved, for its row.
      const sub = subs.get(String(message.tool_use_id || ""));
      const tokens = Math.round(Number(message.usage?.total_tokens));
      if (!sub || sub.top || sub.ended || !(tokens > 0) || tokens === sub.held) return;
      sub.held = tokens;
      publish({ type: "subagent-held", round: sub.round, parent: sub.stub, tokens });
    } else if (type === "system" && message.subtype === "task_notification") {
      // A background task's end: a sub-agent's ends its card, with its summary (its last words) as the report.
      const ended = subs.get(String(message.tool_use_id || ""));
      if (ended) endSub(ended, /** @type {Record<string, string>} */ (TASK_END)[message.status] || "failed", String(message.summary || "") || ended.words);
    }
  };

  /** The archive's answer for a call the turn's end cut, or one that never ended. */
  const cutWords = () => (endedAs.forced ? CUT_WORDS.forced : /** @type {Record<string, string>} */ (CUT_WORDS)[endedAs.status] || CUT_WORDS.done);
  /**
   * A call's result for the archive: one the turn's end cut (or that never ended) in the loop's words, whatever the
   * agent said of its interruption; else what the model read, or what the agent showed of it.
   * @param {string} id @param {any} [given]  the tool_result the model read
   */
  const answer = (id, given = null) => {
    const c = calls.get(id);
    if (c ? c.cut || !c.ended : !given) return { type: "tool_result", tool_use_id: id, content: cutWords(), is_error: true };
    if (given) return keptAnswer(given);
    const own = /** @type {Call} */ (c);
    return { type: "tool_result", tool_use_id: id, content: keptResult(own.output || own.result), ...(own.ok ? {} : { is_error: true }) };
  };
  /**
   * A tool_result the model read, as the archive keeps it: its words through the chat's redaction (`keptResult`), its
   * text parts each, a picture as it came. @param {any} block
   */
  const keptAnswer = (block) => {
    if (!redact) return block;
    const content = block?.content;
    if (typeof content === "string") return { ...block, content: keptResult(content) };
    if (!Array.isArray(content)) return block;
    return { ...block, content: content.map((/** @type {any} */ p) => (p?.type === "text" && typeof p.text === "string" ? { ...p, text: keptResult(p.text) } : p)) };
  };
  /** The last call the agent has made so far, by its id: Claude's by its raw messages, another agent's by its rounds, the open one first. */
  const lastCall = () => {
    for (let i = rawThread.length - 1; i >= 0; i--) {
      const use = rawThread[i].role === "assistant" ? rawThread[i].content.findLast((/** @type {any} */ b) => b?.type === "tool_use" && b.id) : null;
      if (use) return String(use.id);
    }
    if (rawThread.length) return null;
    for (const made of [roundCalls, ...rounds.map((r) => r.calls).reverse()]) {
      const id = made.findLast((c) => calls.has(c));
      if (id) return String(id);
    }
    return null;
  };
  /**
   * Another agent's turn as messages: each round's words and calls, then their results, and the person's words it took
   * after that round — with the results, or a message of their own. A call the agent named no input for is kept by
   * the target its card showed (`keptCardOf`; HarnessV4_Tasks B2). @returns {any[]}
   */
  const rebuilt = () => {
    /** @type {any[]} */
    const out = [];
    /** @param {number} n */
    const heard = (n) => {
      const words = steers.filter((s) => s.round === n).flatMap(steerBlocks);
      if (!words.length) return;
      const last = out[out.length - 1];
      if (last?.role === "user") last.content.push(...words);
      else out.push({ role: "user", content: words });
    };
    heard(0);
    for (const r of rounds) {
      const own = /** @type {Call[]} */ (r.calls.map((id) => calls.get(id)).filter((c) => !!c));
      const said = r.text ? [{ type: "text", text: r.text }] : [];
      if (said.length || own.length) {
        out.push({ role: "assistant", content: [...said, ...own.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.input ?? (c.card?.subject ? { input: c.card.subject } : {}) }))] });
        if (own.length) out.push({ role: "user", content: own.map((c) => answer(c.id)) });
      }
      heard(r.n);
    }
    return out;
  };
  /**
   * Claude's own conversation, every call answered — an archive never holds an open tool_use: a call the turn's end cut
   * in the loop's words, one whose result never came back with what the agent showed of it. @returns {any[]}
   */
  const answered = () => {
    const msgs = rawThread.map((m) => ({ role: m.role, content: [...m.content] }));
    /** The results `answer` gave, the chat's redaction gone through already. @type {Set<any>} */
    const paired = new Set();
    // The person's words where Claude took them, the latest place first so the earlier places stay put: with the
    // results before them (a model call's calls are answered first), else a message of their own.
    /** @type {Map<number, any[]>} */
    const byPlace = new Map();
    for (const s of steers) byPlace.set(s.at, [...(byPlace.get(s.at) || []), ...steerBlocks(s)]);
    for (const at of [...byPlace.keys()].sort((a, b) => b - a)) {
      const words = /** @type {any[]} */ (byPlace.get(at));
      const before = msgs[at - 1];
      const called = before?.role === "assistant" && before.content.some((/** @type {any} */ b) => b?.type === "tool_use");
      const into = before?.role === "user" ? before : called && msgs[at]?.role === "user" ? msgs[at] : null;
      if (into) into.content.push(...words);
      else msgs.splice(at, 0, { role: "user", content: words });
    }
    for (let i = 0; i < msgs.length; i++) {
      const uses = msgs[i].role === "assistant" ? msgs[i].content.filter((/** @type {any} */ b) => b?.type === "tool_use") : [];
      if (!uses.length) continue;
      if (msgs[i + 1]?.role !== "user") msgs.splice(i + 1, 0, { role: "user", content: [] });
      const next = msgs[i + 1];
      // The results in the calls' order, then whatever else the message held.
      const ids = new Set(uses.map((/** @type {any} */ u) => u.id));
      const mine = (/** @type {any} */ b) => b?.type === "tool_result" && ids.has(b.tool_use_id);
      const results = uses.map((/** @type {any} */ u) => answer(String(u.id), next.content.find((/** @type {any} */ b) => mine(b) && b.tool_use_id === u.id) || null));
      for (const r of results) paired.add(r);
      next.content = [...results, ...next.content.filter((/** @type {any} */ b) => !mine(b))];
    }
    // A result kept where no call just before it names it is the archive's too, under the chat's redaction as the rest.
    return msgs.map((m) => (m.role !== "user" ? m : { ...m, content: m.content.map((/** @type {any} */ b) => (b?.type === "tool_result" && !paired.has(b) ? keptAnswer(b) : b)) }));
  };
  /** @param {"done" | "stopped" | "aborted" | "failed" | "paused"} status @param {boolean} forced */
  const finish = async (status, forced) => {
    endedAs = { status, forced };
    markCompaction();
    // A paused turn's calls run on: the reply that continues it ends them. A done turn's are as the agent left them.
    if (status !== "paused") {
      for (const c of calls.values())
        if (c.started && !c.ended) {
          c.cut = status !== "done";
          end(c, status === "done" ? { ok: true } : { ok: false, stopped: status !== "failed" });
        }
      for (const sub of subs.values()) if (!sub.ended) endSub(sub, SUBAGENT_LEFT[status]);
      for (const id of [...asks.keys()]) onAskEnd({ id, outcome: "cancelled", words: ["Cancelled"] });
    }
    closeRound();
    await snapshots;
    go(status, status === "done" ? "the agent ended its turn" : `the turn ended ${status}`);
  };

  /** The agent's calls of Filament's tools a call over MCP answered (`callFor`). @type {Set<string>} */
  const claimed = new Set();
  /** Calls over MCP that came before the agent's word of the call they came in. @type {{ name: string, found: (call: OwnCall | null) => void }[]} */
  const seeking = [];
  /** Calls over MCP that wait to see whose call they came in (`callIsOwn`). @type {{ name: string, found: (own: boolean | null) => void }[]} */
  const asking = [];
  /**
   * What Claude's raw message said of the agent's call by that id (`messageOf`, `batchOf`): one not said yet is waited
   * for, CALL_SEEN_MS at most; null where none comes, or the turn is over.
   * @param {string} id
   * @returns {Promise<{ msg: string, nested?: true } | null>}
   */
  const rawSaid = (id) => {
    const said = rawCalls.get(id);
    if (said) return Promise.resolve(said);
    return new Promise((resolve) => {
      /** @type {{ id: string, found: (said: { msg: string, nested?: true } | null) => void }} */
      const w = {
        id,
        found: (said) => {
          clearTimeout(timer);
          const i = awaitingMessage.indexOf(w);
          if (i >= 0) awaitingMessage.splice(i, 1);
          resolve(said);
        },
      };
      const timer = setTimeout(() => w.found(null), CALL_SEEN_MS);
      awaitingMessage.push(w);
    });
  };
  /**
   * Words the agent took while its turn ran, kept where it took them (`at`, the place in its own conversation), with the
   * pictures that went with them, and the spans of Filament's said to its session alone (`alone`).
   * @param {string} text @param {import("../services/runs.js").SteerImage[]} [images] @param {number} [at] @param {boolean | AuthorSpans} [filament]
   * @param {Spans} [alone]
   */
  const took = (text, images = [], at = rawThread.length, filament = false, alone = []) => {
    steers.push({ round, at, filament, text: String(text), ...(filament && alone.length ? { alone } : {}), ...(images.length ? { images } : {}) });
    steeredFrom = lastItem;
  };

  return {
    /** One agent event, read into the run's events. @param {any} ev */
    take(ev) {
      if (closing || !ev || typeof ev !== "object") return;
      // The agent's next piece of work: the compaction that ended before it is marked first, in its own round.
      if (compactionEnded && WORK.has(ev.type)) markCompaction();
      switch (ev.type) {
        case "text":
        case "thought": {
          if (ev.own) return;
          const words = String(ev.text || "");
          if (ev.subagent) {
            const sub = subs.get(String(ev.subagent));
            if (!sub || sub.raw) return;
            if (ev.type === "text") subSaid(sub, ev.messageId ? String(ev.messageId) : null, words);
            else subThought(sub, ev.messageId ? String(ev.messageId) : null, words);
            return;
          }
          const item = ev.itemId ? String(ev.itemId) : null;
          roundFor(ev.messageId ? String(ev.messageId) : null, true, item);
          // A wake or background completion that resumes output without opening a new round leaves waiting once the
          // agent speaks or thinks again.
          if (state === "waiting") go("planning", `round ${round}`);
          writes();
          lastItem = item;
          if (ev.type === "text") roundText += words;
          else roundThinking += words;
          return;
        }
        case "tool":
          return onTool(ev);
        case "subagent":
          return onSubagent(ev);
        case "plan": {
          // Filament's checklist tool gives its items in the loop's words (the owner's tool plan of 11-08); an agent's own
          // plan its entries, in its client's.
          const items = Array.isArray(ev.items)
            ? ev.items.map((/** @type {any} */ e) => ({ text: String(e?.text || "").replace(/\s+/g, " ").trim(), status: String(e?.status || "pending") }))
            : (Array.isArray(ev.entries) ? ev.entries : [])
                .filter((/** @type {any} */ e) => e && typeof e.content === "string")
                .map((/** @type {any} */ e) => ({ text: e.content.replace(/\s+/g, " ").trim(), status: /** @type {Record<string, string>} */ (PLAN_STATUS)[e.status] || "pending" }));
          const json = JSON.stringify(items);
          if (ev.subagent) return subPlan(subs.get(String(ev.subagent)), items, json);
          if (!items.length || json === lastPlan) return;
          lastPlan = json;
          if (!round) openRound(null);
          publish({ type: "plan", round, items });
          return;
        }
        case "graph":
          // A tasks call of the agent's changed the session's graph (HarnessV3-ACP AC4-5): the Plan view draws it from
          // the round the call was made in, as the loop's.
          if (!round) openRound(null);
          publish({ type: "graph", round, graph: ev.graph });
          return;
        case "visual":
          // A visual the agent drew with Filament's tool (HarnessV4_Visuals_Plan E16), kept already — on its turn, or on
          // the session for a helper no turn launched (VS-D48): the page fetches its code by where it is kept and its id,
          // in the round of the call it came in — the open one where that is not known.
          if (!round) openRound(null);
          publish({ type: "visual", round: Number.isInteger(ev.round) ? ev.round : round, id: String(ev.id || ""), title: String(ev.title || ""), bytes: Number(ev.bytes) || 0, ...(Number.isInteger(ev.turn) ? { turn: ev.turn } : ev.session === true ? { session: true } : {}) });
          return;
        case "artifact":
          // A version of an artifact the agent published with Filament's tool (HarnessV4_Artifacts_Plan E18), kept
          // already: said in the round of the call it came in — the open one where that is not known.
          if (!round) openRound(null);
          publish({ type: "artifact", round: Number.isInteger(ev.round) ? ev.round : round, ...(ev.id ? { id: String(ev.id) } : {}), name: String(ev.name || ""), v: Number(ev.v) || 0, title: String(ev.title || ""), ...(ev.icon ? { icon: String(ev.icon) } : {}), ...(ev.kind ? { kind: String(ev.kind) } : {}), address: String(ev.address || "") });
          return;
        case "routine":
          // A routine or a watcher the agent proposed or changed with Filament's space tool (the owner's of 11-12): said
          // in the round of the call it came in — the open one where that is not known —, for the card under it.
          if (!round) openRound(null);
          publish({ type: "routine", round: Number.isInteger(ev.round) ? ev.round : round, ...(ev.id ? { id: String(ev.id) } : {}), project: String(ev.project || ""), routine: String(ev.routine || ""), watcher: ev.watcher === true, change: ev.change === true, at: Number(ev.at) || 0 });
          return;
        case "compaction":
          return onCompaction(ev);
        case "room-unmade":
          // Room owed at the chat's line at a step of the agent's turn and not made there (adapters/agents/acp/bridge.js
          // `roomUnmade`, the lead's X14c): a row of its own in the round it came in, with what it holds, the line and why.
          // It took nothing out of the agent's window (core/run-work.js `newestCompaction` passes it by).
          return publish({ type: "compaction", round, own: true, ...(agent ? { by: agent } : {}), result: "held", held: Number(ev.held) || 0, line: Number(ev.line) || 0, why: String(ev.why || "") });
        case "agent-notice":
          // What the agent tells the person beside its answer (HarnessV4_Tasks C21): the page draws it on its own line,
          // in the round it came in — before the agent's first model call, round 0. A sub-agent's says so.
          return publish({ type: "agent-notice", round, severity: String(ev.severity || "info"), title: String(ev.title || ""), ...(ev.description ? { description: String(ev.description) } : {}), ...(ev.connector?.server ? { connector: { server: String(ev.connector.server), ...(ev.connector.plugin ? { plugin: String(ev.connector.plugin) } : {}) } } : {}), ...(ev.subagent ? { subagent: true } : {}) });
        case "usage":
          return onUsage(ev);
        case "raw":
          return onRaw(ev.message);
        case "ask":
          return onAsk(ev);
        case "ask-end":
          return onAskEnd(ev);
        case "ask-handed":
          return onAskHanded(ev);
        case "step":
          // The prompt went to the agent (HarnessV3-FailurePoints §5.1 item 2): the turn says so until its first words.
          if (ev.step === "sent" && state === "idle") go("sent", `sent — ${agent || "the agent"} is working`);
          return;
        case "permission-offer":
          // A yes to the agent's request brought an always-allow to its threshold (HarnessV3-ACP AC3-2): offered on the
          // page as the loop offers one.
          return publish({ type: "permission-offer", round, tool: String(ev.tool || ""), shape: String(ev.shape || ""), count: Number(ev.count) || 0, itemId: Number(ev.itemId) });
      }
    },
    /**
     * The turn is over, once: the calls still open cut (a failed turn's failed, a done turn's ended as the agent left
     * them, a paused turn's left to the reply that continues it), the sub-agents with them, the open round's words, and
     * the last snapshot taken before the run ends. What the agent sends after it is no one's to see (a Force stop's).
     * @param {{ status: "done" | "stopped" | "aborted" | "failed" | "paused", forced?: boolean }} how
     */
    close({ status, forced = false }) {
      if (!closing) closing = finish(status, forced);
      for (const s of seeking.splice(0)) s.found(null);
      for (const s of asking.splice(0)) s.found(null);
      for (const s of awaitingMessage.splice(0)) s.found(null);
      for (const s of early.splice(0)) clearTimeout(s.timer);
      // Its calls asked together are over with it (`batchOf`).
      for (const b of batches.values()) b.end();
      return closing;
    },
    /** Whether the turn is over (`close`): what it takes since is no one's to see. */
    closed: () => closing !== null,
    /** The round the turn is in: 0 before the agent's first model call. */
    round: () => round,
    /**
     * A call that ended, as the run's copy holds it: its tool, its input, what it ended with as its model read it (its
     * output, else its result's words), whether it went well, and whether a sub-agent of the agent's own made it. Null
     * for one not ended, or none. @param {string} id
     */
    endedCall(id) {
      const c = calls.get(String(id));
      if (!c?.ended) return null;
      const raw = rawResults.get(c.id);
      return { toolName: c.toolName, input: c.input, result: keptResult(raw ? raw.text : c.output || c.result), ok: c.ok, nested: c.nested };
    },
    /** The turn waits between its prompts: a team's lead for its workers (HarnessV3-ACP AC6-4). @param {string} why */
    waiting(why) {
      if (!closing) go("waiting", why);
    },
    /**
     * A later prompt of the same turn goes to the agent (AC6-1, AC6-4): Filament's words, which the archive keeps where
     * the agent took them, as it keeps the person's, and the turn is the agent's again. Its turn had ended on its reply:
     * `woke` marks the round, so a settled turn's page shows that reply outside the work (the owner's of 11-05).
     * `alone`: the spans of them said to its session alone.
     * @param {string} text @param {AuthorSpans} [spans] @param {Spans} [alone]
     */
    prompted(text, spans, alone = []) {
      if (closing) return;
      readyAt = now();
      if (text) took(text, [], undefined, spans || true, alone);
      anew = true;
      go("planning", "Filament's words to the agent", { woke: true });
    },
    /**
     * The folder changed by a hand that is none of the agent's own calls — its team's: a worker's change Filament
     * applied for the lead, a graph task's merge (HarnessV4_Tasks B12). The round it landed in is snapshotted as one
     * a writing call ran in, and its files, where the hand names them, are its in the round's record.
     * @param {import("./turn-tree.js").Writes | null} [writes]
     */
    wrote(writes = null) {
      if (closing) return;
      wroteSinceSnapshot = true;
      if (writes) roundWrote.writes.push(writes);
    },
    /**
     * A call Filament's own server took for the turn, by its tool's own name and its arguments (http/mcp.js), for an
     * agent that names its calls of Filament's tools nowhere Filament reads (no `_meta` name, no input or title of an
     * agent Filament knows: ACP's guarantee alone). The call it came in is the one running call of the agent's own that
     * names no tool and asked for exactly these arguments: drawn as Filament's tool — its card, its record, and the calls
     * over MCP that look for it by that name — where its card was not drawn yet (`servedIn`). Arguments with nothing in
     * them pair none; two calls alike pair neither, and the run says why; one the agent says only after it is waited for,
     * CALL_SEEN_MS at most. What no key tells apart: a call of another server's tool that asked exactly what Filament's
     * did at the same moment, while the agent had not said Filament's yet. Nothing where the agent named the call.
     * @param {string} name  the tool, as its card reads it @param {unknown} input
     */
    served(name, input) {
      if (closing) return;
      const key = keyOf(input);
      if (!key || [...calls.values()].some((c) => !c.ended && filaments(c) && nameOf(c) === name && isDeepStrictEqual(keyOf(inputOf(c)), key))) return;
      const found = alike(key);
      if (found.length === 1) return void servedIn(found[0], name);
      if (found.length > 1) {
        const told = JSON.stringify([name, key]);
        if (!toldAlike.has(told)) note(`acp: ${found.length} calls the agent named no tool for asked for what a call of Filament's ${name} did: none is drawn as ${name}, as which it came in cannot be told`);
        toldAlike.add(told);
        return;
      }
      /** @type {(typeof early)[number]} */
      const s = { name, key, timer: setTimeout(() => early.includes(s) && early.splice(early.indexOf(s), 1), CALL_SEEN_MS) };
      early.push(s);
    },
    /**
     * The agent's own call of one of Filament's tools that a call over MCP answers (AC6-7): the oldest by that name
     * still running and not yet claimed, drawn now if it was not yet, so what the call starts — a team's worker — hangs
     * off its card, in its round. One the agent has not yet said is waited for, CALL_SEEN_MS at most; null where none
     * comes, or the turn is over.
     * @param {string} name  the tool, as its card reads it
     * @returns {Promise<OwnCall | null>}
     */
    callFor(name) {
      if (closing) return Promise.resolve(null);
      const c = [...calls.values()].find((x) => claimable(x, name));
      if (c) return Promise.resolve(claim(c));
      return new Promise((resolve) => {
        /** @type {{ name: string, found: (call: OwnCall | null) => void }} */
        const s = { name, found: (call) => (clearTimeout(timer), resolve(call)) };
        const timer = setTimeout(() => {
          const i = seeking.indexOf(s);
          if (i >= 0) seeking.splice(i, 1);
          resolve(null);
        }, CALL_SEEN_MS);
        seeking.push(s);
      });
    },
    /**
     * Whether a call over MCP by that name came in the agent's own call, claiming none (the review of 11-11): an agent's
     * own sub-agent — Cursor's task, Claude Code's Task — calls Filament over its agent's session, and stands where the
     * agent does. True where one of the agent's own calls by that name runs, answered for or not; false where only a
     * sub-agent's does. One neither has said yet is waited for, CALL_SEEN_MS at most, and the first said by that name
     * tells; null where none comes, or the turn is over: whose it is cannot be told.
     * @param {string} name  the tool, as its card reads it
     * @returns {Promise<boolean | null>}
     */
    callIsOwn(name) {
      if (closing) return Promise.resolve(null);
      const running = [...calls.values()].filter((x) => runsAs(x, name));
      if (running.length) return Promise.resolve(running.some((x) => !x.nested));
      return new Promise((resolve) => {
        /** @type {{ name: string, found: (own: boolean | null) => void }} */
        const s = { name, found: (own) => (clearTimeout(timer), resolve(own)) };
        const timer = setTimeout(() => {
          const i = asking.indexOf(s);
          if (i >= 0) asking.splice(i, 1);
          resolve(null);
        }, CALL_SEEN_MS);
        asking.push(s);
      });
    },
    /**
     * The model message the agent's call by that id came in, as its raw message said it (k2: a hook before the call names
     * it by its id alone), and `nested` where a sub-agent of its own made it. One not said yet is waited for,
     * CALL_SEEN_MS at most — the hook and the message race; null where none comes, or the turn is over. An agent known
     * to say none (`callsUnnamed`: Codex, whose hook names its call alone): null at once, never a wait its hook holds.
     * @param {string} id  the call's tool_use id
     * @returns {Promise<{ msg: string, nested: boolean } | null>}
     */
    messageOf(id) {
      if (closing || callsUnnamed) return Promise.resolve(null);
      return rawSaid(String(id)).then((said) => (said ? { msg: said.msg, nested: said.nested === true } : null));
    },
    /**
     * The agent's calls of Filament's agent tool asked together with its call by that id (`Batch`), whose launches share
     * one snapshot of the folder. Claude's raw messages alone name the model message of each call, in its order: for
     * any other agent, null at once — no update of an ACP agent's, nor an item of Codex's, names it, so none of their
     * calls is known to be asked with another. One not said yet is waited for, CALL_SEEN_MS at most — the call over MCP
     * and the message race; null where none comes, a sub-agent of the agent's own made it, or the turn is over.
     * @param {string} id  the call's tool_use id
     * @returns {Promise<LaunchBatch | null>}
     */
    batchOf(id) {
      if (closing || !rawMessages) return Promise.resolve(null);
      return rawSaid(String(id)).then(() => batches.get(String(id)) ?? null);
    },
    /**
     * The person's words the agent took into its running turn (AC3-1): the archive keeps them where it took them, with
     * the pictures that went with them (HarnessV4_Tasks C22). Words queued at the agent that ran as its next prompt,
     * its turn having ended first (`after`), woke it as Filament's next prompt does: its reply ended there. `alone`: the
     * spans of Filament's words said to its session alone.
     * @param {string} text @param {import("../services/runs.js").SteerImage[]} [images] @param {boolean} [after] @param {boolean} [filament]
     * @param {Spans} [alone]
     */
    steered(text, images = [], after = false, filament = false, alone = []) {
      if (closing) return;
      took(text, images, undefined, filament, alone);
      if (after) go("planning", "words queued at the agent ran as its next prompt", { woke: true });
      else if (state === "waiting") go("planning", "Filament's words to the agent");
    },
    /**
     * Filament's words its agent read from a hook of its own (k3), which its stream never says: the archive keeps them
     * where it read them — beside the result of the call its hook after a call ran for (`call`), else after what it has
     * said so far, as its Stop hook's block goes; the spans of them said to its session alone with them (`alone`).
     * @param {string} text @param {string | null} call @param {Spans} [alone]
     */
    hooked(text, call, alone = []) {
      if (closing) return;
      const i = call ? rawThread.findIndex((m) => m.role === "assistant" && m.content.some((/** @type {any} */ b) => b?.type === "tool_use" && String(b.id) === call)) : -1;
      took(text, [], i >= 0 ? i + 1 : rawThread.length, true, alone);
    },
    /** The agent's newest model call of its own, its prompt as counted; null where it counted none by itself. */
    lastModelCall: () => lastModelCall,
    /** The turn's first model call of its own, before any compaction of the agent's in it (`firstCall`). */
    firstCall: () => firstCall,
    /** When its newest model call was heard (ms), 0 for none. */
    lastModelCallAt: () => lastModelCallAt,
    /** The agent's window as its own count last named it, null where it named none. */
    window: () => heldWindow,
    /** What the agent's context holds as its own count last said it this turn, null where it said none. */
    held: () => heldNow,
    /** When the agent's own compaction last ended this turn (ms), 0 for none. */
    compactedAt: () => compactedAt,
    /**
     * Whether the agent is between steps of its own: no call of its own still runs, and none of its own agents works in
     * the background — where a move to another engine may end its turn (acp-turn.js). Read only where a switch waits, as
     * it reads every call of the turn (the review of 12-06).
     */
    quiet() {
      for (const c of calls.values()) if (!c.nested && !c.ended) return false;
      for (const s of subs.values()) if (s.background && !s.ended) return false;
      return true;
    },
    // Recovery needs evidence of completion, including calls that the end
    // of a failed run closed for display without receiving a real result.
    recoveryWork() {
      const completed = [];
      let commands = 0;
      const files = new Set();
      let reason = subs.size ? "Check the coding agent’s workers before continuing." : "";
      for (const c of calls.values()) {
        if (c.cut || !c.ended || !c.ok || c.nested || c.sub) {
          reason = "A tool has no confirmed successful outcome. Check its work before continuing.";
          break;
        }
        const name = nameOf(c);
        const input = inputOf(c);
        if (filaments(c) || c.card?.kind === "mcp") {
          reason = "Check the tool’s external effects before continuing.";
          break;
        }
        if (c.executed !== undefined || c.kind === "execute" || c.card?.kind === "shell" || c.exitCode != null) {
          commands++;
          let read = false;
          const rawInput = c.executed?.input ?? input;
          try {
            read = c.exitCode === 0 && !!reads?.({ kind: "execute", title: c.title, rawInput, locations: c.locations, name, executed: c.executed });
          } catch {}
          if (!read) {
            reason = "Check the command’s outcome and any external effects before continuing.";
            break;
          }
        } else if (WRITING_KINDS.has(c.kind) || WRITING_CARDS.has(String(c.card?.kind))) {
          const paths = c.card && edits(c, c.card);
          if (!Array.isArray(paths) || !paths.length || c.kind === "move") {
            reason = "The changed files could not be identified.";
            break;
          }
          for (const file of paths) files.add(file);
        } else if (c.kind !== "read" && c.kind !== "search") {
          reason = "A tool’s effects could not be verified.";
          break;
        }
        completed.push(c.id);
      }
      return { completed, commands, files: [...files], reason };
    },
    /** What the turn did, counted for the request's record. */
    counts() {
      return {
        rounds: round,
        tools: [...calls.values()].filter((c) => c.started && !c.sub).length,
        subagents: new Set([...subs.values()].filter((s) => !s.top)).size,
        snapshots: snapshotCount,
        ...(Object.keys(rawCounts).length ? { raw: { ...rawCounts } } : {}),
      };
    },
    /**
     * The turn as the archive keeps a loop turn (AC1-8): the work — each round's words and tool calls, then their
     * results — and the closing words apart. Claude's raw messages are the model's own conversation; another agent's
     * is rebuilt from its rounds, with each result as it showed it. With them, what the agent's own compactions of
     * its context leave Filament's copy of the chat (`compacted`, `left`; app/sessions/agent-copy.js), and the marks of
     * its newest messages in Claude's own conversation (`ends`, `keptMarks`), which place what a compaction after the
     * turn keeps whole of it (sessions/compactor.js `own`).
     * @returns {{ work: any[], final: any[], filamentWork?: number[], workAuthors?: Record<number, AuthorSpans>, workAlone?: Record<number, Spans>, commandEnds?: import("../core/tool-vocab.js").CommandEnd[],
     *   compacted: { summary: string, cutAfter: string | null, earlier?: string[], manual: boolean, before: number, after: number, ms: number, compactionId?: string, bare?: boolean, next?: { held: number, read: number } } | null,
     *   left: "partial" | "unsaid" | null, cut?: { inferred?: boolean, cutAfter: string | null, earlier?: string[], summary?: string, before?: number, after?: number, ms?: number, compactionId?: string, bare?: boolean, next?: { held: number, read: number } },
     *   ends: import("../core/kept-marks.js").KeptMarks }}
     */
    archive() {
      const msgs = rawThread.length ? answered() : rebuilt();
      const last = msgs[msgs.length - 1];
      const closed = last?.role === "assistant" && !last.content.some((/** @type {any} */ b) => b?.type === "tool_use");
      // The agent's newest compaction of its own context that Filament's copy of the chat can start from (`compacted`):
      // it handed its summary over, from a session that held the whole chat. Where its newest is another, `left` says
      // why: its session held less than the chat (`partial`), or it handed no summary over (`unsaid`: Codex, Cursor) —
      // whose cut the copy follows all the same, with a pointer in the summary's place —, and `cut` keeps that one's.
      const own = ownCompactions.findLast((c) => c.summary && !c.partial) || null;
      const newest = ownCompactions.at(-1) || null;
      // Count from the end so a fold or a summary can take the earlier rounds without shifting these marks. What of
      // Filament's words was said to the agent's session alone is marked the same way (`workAlone`): every other reader of
      // the copy reads the words between (sessions/shapes.js `sharedTurn`).
      const filamentWork = [];
      /** @type {Record<number, AuthorSpans>} */
      const workAuthors = {};
      /** @type {Record<number, Spans>} */
      const workAlone = {};
      if (steers.some(s => s.filament)) {
        let at = 0;
        for (const m of msgs.toReversed()) if (m.role === "user") {
          for (const b of m.content.toReversed()) if (b.type === "text") {
            const mark = filamentBlocks.get(b);
            if (mark) filamentWork.push(at);
            if (Array.isArray(mark)) workAuthors[at] = mark;
            const alone = aloneBlocks.get(b);
            if (alone) workAlone[at] = alone;
            at++;
          }
        }
      }
      return {
        work: closed ? msgs.slice(0, -1) : msgs,
        ...(filamentWork.length ? { filamentWork } : {}),
        ...(Object.keys(workAuthors).length ? { workAuthors } : {}),
        ...(Object.keys(workAlone).length ? { workAlone } : {}),
        ...(commandEnds.length ? { commandEnds: commandEnds.slice() } : {}),
        final: closed ? last.content : [],
        compacted: own ? { summary: own.summary, cutAfter: own.cutAfter, ...(own.earlier ? { earlier: own.earlier } : {}), manual: own.manual, before: own.before, after: own.after, ms: own.ms, ...heardOf(own) } : null,
        left: /** @type {"partial" | "unsaid" | null} */ (!newest || newest === own ? null : newest.partial ? "partial" : newest.summary ? null : "unsaid"),
        ...(newest && newest !== own ? { cut: {
          cutAfter: newest.cutAfter, ...(newest.inferred ? { inferred: true } : {}), ...(newest.earlier ? { earlier: newest.earlier } : {}), ...(newest.summary ? { summary: newest.summary } : {}),
          ...(newest.before ? { before: newest.before } : {}), ...(newest.after ? { after: newest.after } : {}), ...(newest.ms ? { ms: newest.ms } : {}), ...heardOf(newest),
        } } : {}),
        ends: keptMarks.ends(),
      };
    },
  };
}
