// @ts-check
// What Filament gives a coding agent's session besides the person's words (HarnessV3-ACP AC4-1, AC-D10), as each
// bridge hands it over. The blocks that stand for the whole session go through the agent's own system channel where it
// has one — Claude's `_meta.systemPrompt.append`, Codex's developer instructions — when the session opens, else ahead
// of its first prompt. What changes later goes ahead of the next prompt as an update, said once. The blocks for one
// prompt (memory's recall) go after the person's words, where memory places them for every model. An agent that keeps
// the person's messages whole through its own compactions (Codex) takes both beside its prompt, in its own channel
// (`besidePrompt`). A prompt that is the agent's own command is never wrapped: what waits goes with the next prompt.
import { createHash } from "node:crypto";
import { estimateTokens } from "../../core/tokens.js";
import { authoredParts, flattenMessages } from "../../core/wire/flatten.js";
import { isList } from "../../core/lists.js";
/** @typedef {import("../../core/catalogues.js").BriefingCursor} BriefingCursor */

/**
 * @typedef {object} ContextBlock  one thing Filament gives a session
 * @property {string} id  what it is, the same from turn to turn: `briefing`, `goal`, `tasks`, `skills`
 * @property {string} text  the block as the agent reads it
 * @property {string} [gone]  what the agent is told when it leaves the session
 * @property {string} [tool]  the tool it is about — Filament's, or the agent's own Edit and Write (`OWN_EDITS_TOOL`) —:
 *   it stands only in a session given that tool
 * @property {string} [held]  its text where the agent's own sub-agent tool is held back beside Filament's: a bridge
 *   says it where the agent's adapter holds it, which the agent declares as it starts, after the turn built its blocks
 * @property {string[]} [sameAs]  a prompt block's: texts that say what it says, so a history that goes with the same
 *   prompt — a fresh session's seed, the turns it catches up on — and holds one says it already (`notHeldIn`)
 * @property {string[]} [allIn]  a prompt block's: texts that say it between them, so a history that holds every one says
 *   it already — a list whose lines another block of the history names one by one
 * @property {ContextBlock} [kept]  a prompt block's: what of it goes all the same where the history says it already, in
 *   its place — where the agent stands goes once, and what of it asks something of the turn starting now (task-graph.js
 *   `whereNudges`) goes with every turn's start, as the loop's does after a summary's head (loop.js `whereHeld`)
 * @property {boolean} [steers]  a standing block's: it says who the agent runs as or what the chat lets it do (its role,
 *   the chat's mode), so it comes back right after the agent's own compaction took it, in the turn that compacted, not
 *   only with its next prompt (`steeringAgain`)
 * @property {string} [identity]  the standing memory in a seated briefing, independent of its rendering
 * @property {string[]} [memoryIds]  the items the session receives with this briefing
 * @property {BriefingCursor} [memoryCursor]  where changes since this briefing begin
 * @property {boolean} [seated]  a standing block's: the session holds one of it, the one it was last given whole (memory's
 *   briefing). A change of its text is never said beside the one the session holds: it takes its place the next time
 *   the session's system channel is given the context, the first prompt after the agent's own compaction says it once
 *   (`reseat`), or the session has none of it left (`contextUpdate`)
 */
/**
 * @typedef {Record<string, { file: string, hash: string }>} OwnPin  the instruction files an agent's own program read,
 *   as it last read them, by full path (lowered where Windows names a file the same in any case): the name each is told
 *   by, and its text's hash (agent/instructions.js `ownPin`)
 */
/**
 * @typedef {object} OwnReading  the chat's instruction blocks as they hang on what the agent's own program read
 * @property {OwnPin} used  what the standing blocks were written against: what it would read now, as the turn began
 * @property {() => OwnPin} now  what it reads, as the files stand at the moment asked
 * @property {(pin: OwnPin) => ContextBlock[]} blocks  the instruction blocks written against what it read (`pin`)
 * @property {number} at  where in `standing` the instruction blocks begin
 * @property {number} count  how many they are
 * @property {readonly OwnAgain[]} again  when its program reads them again besides as a new session opens
 */
/** @typedef {import("../../core/catalogues.js").OwnAgain} OwnAgain */
/**
 * @typedef {object} AgentContext  what one turn gives the agent: the blocks that stand for the session, and the ones
 *   for its prompt alone
 * @property {ContextBlock[]} standing
 * @property {ContextBlock[]} prompt
 * @property {(before: object | null, current: object) => number} [agentPrompt]  previous delivery of the same interrupted message in this session
 * @property {import("../../core/wire/flatten.js").PersonBlocks | null} [personBlocks]
 * @property {{ filament: string[], person: string, wakeOnly?: boolean }} [authored]  the prompt before its two authors' words are joined
 * @property {{ ids: string[], cursor?: BriefingCursor, recordRecall?: () => void, changes: (prior: string[], held: string[], cursor?: BriefingCursor) => { text: string, said: string[], through?: BriefingCursor, carry?: string[], turn?: { before: string, after: string }, record: (recallOnly?: boolean) => void }, hook?: (text: string, mark: () => void) => void }} [memory]
 * @property {(text: string) => void} [repoHook]
 * @property {ContextBlock[]} [seeded]  the blocks for its prompt where that prompt opens a new session from Filament's
 *   copy of the chat (the bridge's seed), in place of `prompt`: what is said to a session that goes on may be untrue of
 *   one that begins — that it compacted its context —, and the seed may say the rest already (`promptFor`)
 * @property {OwnReading} [own]  where the catalogue says what the agent's own program reads of the instruction files:
 *   the standing blocks of the chat's are written against what it read (`standingFor`)
 */
/** @typedef {{ hash: string, gone: string, steers?: true, memoryIds?: string[], memoryCursor?: BriefingCursor }} Had */
/**
 * @typedef {object} ContextState  what a session has of Filament's context, kept on its conversation
 * @property {Record<string, Had>} sys  what its system channel has carried since it opened
 * @property {Record<string, Had>} said  what was said ahead of its prompts since
 * @property {string[]} [changes]  item ids said on the current page of changes
 * @property {BriefingCursor} [changeCursor]  where the last fully acknowledged page ended
 * @property {Record<string, Left>} [left]  the blocks its system channel carried that went since: the channel holds their
 *   words still, so their going is said again after each compaction of the agent's own (`compacted`)
 * @property {true} [anew]  the agent compacted its context since its prompt last said the context: what goes ahead of the
 *   next one says it with its head, as at a session's start, but for the blocks said again since (`steeringAgain`)
 * @property {true} [reseat]  the agent compacted its context since a prompt last said a block the session holds one of
 *   (`seated`): one newer than its system channel's is said with its next prompt, once — memory rebuilds its briefing on
 *   the agent's compaction (the owner's of 12-19: "sessions can go for days and a lot can change"), and the point after
 *   the compaction is written to the cache afresh. Only where memory knows the agent's channel (the block's
 *   `memoryCursor`: its compaction measured, core/memory-channels-probed.js), whose next compaction takes it again, so
 *   none piles up
 * @property {OwnPin} [own]  the instruction files its agent's own program read, as it last read them (`ownRead`)
 * @property {OwnAgain[]} [again]  when that program reads them again besides as a new session opens (`readAgain`)
 */
/** @typedef {{ gone: string, said: boolean, steers?: true }} Left  a block gone from the system channel: its words, and whether they were said since the agent's last compaction */
/**
 * @typedef {object} ContextUpdate  what a prompt says of the standing context
 * @property {string} text
 * @property {string[]} added  the blocks it says in full: new to the session, or changed
 * @property {string[]} removed  the blocks it says are gone
 * @property {boolean} whole  the session had none of the context, so it says all of it
 */
/**
 * @typedef {object} GivenRecord  what a turn gave the session of Filament's context, on its record
 * @property {string[]} [system]  the blocks the agent's system channel took as the session opened this turn
 * @property {{ added: string[], removed: string[], whole: boolean }} [said]  the update said with the prompt
 * @property {string[]} [recall]  the prompt's own blocks
 * @property {string[]} [held]  the blocks the prompt went without, as the seed or catch-up it carried says them
 *   already (`notHeldIn`): heard with it all the same
 * @property {number} tokens  their weight, estimated
 */

/** The task graph's tool, whose words stand in the context of a session given it (AC4-5). */
export const GRAPH_TOOL = "tasks";
/** Filament's agent tool in a plain chat (HarnessV4_Tasks E12 step 2): its words stand where the session was given it. */
export const LAUNCH_TOOL = "agent";
/**
 * Filament's envelope tool (HarnessV4_Envelopes_Plan EN3), beside a plain chat's wait and a lead's: the list of the
 * envelopes still sealed goes with a prompt where the session was given it.
 */
export const ENVELOPES_TOOL = "envelope";
/** Filament's skill tool (HarnessV4_Skills_Plan S1-1): the chat's skills, named where the session was given it. */
export const SKILLS_TOOL = "skill";
/** Filament's ask, served where the agent's program has none of its own (SS-08): its rule stands where the session was given it. */
export const SERVED_ASK_TOOL = "ask";
/** Filament's artifact tool: what an agent's own kind of lasting output gives way to stands where the session was given it (TL-11). */
export const ARTIFACT_TOOL_NAME = "artifact";
/** Filament's thread tool (app/agent/thread-tool.js): when a thread and when a sub-agent stands where the session was given it and the agent tool. */
export const THREAD_TOOL_NAME = "thread";
/**
 * The agent's own Edit and Write (app/agent-context.js `editsBlock`): a block about them stands where its session keeps
 * them — every session but one opened in native mode, whose built-ins are off for Filament's (acp/toolset.js
 * `toolsetMode`).
 */
export const OWN_EDITS_TOOL = "own-edits";

/**
 * The words ahead of the standing context: whose it is, how to read its blocks, and that the person's messages are the
 * instructions. Its memory blocks are claims to check, save where one says otherwise — the goal the person set, their
 * own rules in the briefing — and its context blocks its instructions (the owner's prompt pass of 11-08: "background
 * unless a block says otherwise" made the task graph's block background, as only the agents block said otherwise).
 */
export const CONTEXT_HEAD =
  "Filament, the harness the person works with you through, keeps their memory, their skills and this session's task graph. What it gives this session follows: its memory blocks are background, leads to check before you act on them, save where a block says otherwise, and its context blocks are its instructions for this session. The person's messages are your instructions, over all of it. A sub-agent you start sees none of it: tell it what it needs.";
/** The words ahead of a change to it. */
export const UPDATE_HEAD = "Filament's context for this session changed since your last message:";
export const MESSAGE_HEAD = "Filament's message for this turn:";
/** @param {string[]} parts */
export const filamentMessage = (parts) => [MESSAGE_HEAD, ...parts].join("\n\n");
export const STEER_HEAD = "Filament's note during this turn:";
/** The words ahead of a prompt's blocks where they go beside the prompt (`besidePrompt`). */
export const PROMPT_HEAD = "Filament's context for the message that follows:";
/** The words ahead of what went beside a prompt, said again in its turn (`besideAgain`). */
export const PROMPT_AGAIN_HEAD = "Filament's context that went with the message above, said again (the thread was compacted before you read it):";

/** @param {string} text */
const hashOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
/** @param {ContextBlock} b */
const blockHash = (b) => hashOf((b.seated && b.identity) || b.text);
/** @param {ContextBlock} b @returns {Had} */
export const contextFingerprint = (b) => ({ hash: blockHash(b), gone: String(b.gone || `No longer in force: ${b.id}.`), ...(b.steers ? { steers: /** @type {const} */ (true) } : {}), ...(b.memoryIds ? { memoryIds: b.memoryIds } : {}), ...(b.memoryCursor ? { memoryCursor: b.memoryCursor } : {}) });

/** A session that has none of the context yet. @returns {ContextState} */
export const contextState = () => ({ sys: {}, said: {} });

/**
 * The state a conversation keeps, read back from wherever it was kept (the sessions file holds it across a restart).
 * @param {any} v @returns {ContextState}
 */
export function stateOf(v) {
  /** @param {any} m @returns {Record<string, Had>} */
  const map = (m) =>
    Object.fromEntries(
      Object.entries(m && typeof m === "object" ? m : {}).filter(([, x]) => x && typeof x.hash === "string").map(([k, x]) => [k, { hash: x.hash, gone: String(x.gone || ""), ...(x.steers === true ? { steers: /** @type {const} */ (true) } : {}), ...(Array.isArray(x.memoryIds) ? { memoryIds: x.memoryIds } : {}), ...(x.memoryCursor ? { memoryCursor: x.memoryCursor } : {}) }]),
    );
  /** @type {Record<string, Left>} */
  const left = Object.fromEntries(
    Object.entries(v?.left && typeof v.left === "object" ? v.left : {}).filter(([, x]) => x && typeof x.gone === "string").map(([k, x]) => [k, { gone: x.gone, said: x.said === true, ...(x.steers === true ? { steers: /** @type {const} */ (true) } : {}) }]),
  );
  const own = v?.own && typeof v.own === "object" ? pinOf(v.own) : null;
  const again = Array.isArray(v?.again) ? v.again.filter((/** @type {unknown} */ m) => m === "load" || m === "compact") : [];
  return { sys: map(v?.sys), said: map(v?.said), ...(Array.isArray(v?.changes) ? { changes: v.changes } : {}), ...(v?.changeCursor ? { changeCursor: v.changeCursor } : {}), ...(Object.keys(left).length ? { left } : {}), ...(v?.anew === true ? { anew: /** @type {const} */ (true) } : {}), ...(v?.reseat === true ? { reseat: /** @type {const} */ (true) } : {}), ...(own ? { own } : {}), ...(again.length ? { again } : {}) };
}

/**
 * A second switch can return to the session that took the question. Keep its new notes and the handoff.
 * Only the very same prompt state can vouch for those blocks, until the agent compacts or opens another session.
 * @param {{ given?: ContextState }} conv @param {AgentContext | null | undefined} context
 * @param {string} format @param {any} body @param {{role: string, text: string}} last
 */
export function nextPrompt(conv, context, format, body, last) {
  const before = conv.given;
  const given = stateOf(before);
  const held = context?.agentPrompt?.(before?.anew ? null : before ?? null, given);
  const part = context?.personBlocks;
  const user = body.messages?.at(-1);
  if (!held || !part || !Array.isArray(user?.content) || held > part.end - part.start || part.end > user.content.length)
    return { given, body, last, context };
  const content = [...user.content.slice(0, part.start), ...user.content.slice(part.start + held)];
  const parts = { ...part, end: part.end - held, direct: Math.max(0, (part.direct || 0) - held) };
  const message = { ...user, content };
  const authored = authoredParts(content, true, parts);
  return {
    given, body: { ...body, messages: [...body.messages.slice(0, -1), message] },
    last: flattenMessages(format, { messages: [message] })[0], context: { ...context, authored },
    pictures: content.slice(parts.start, parts.end).some((/** @type {any} */ b) => b.type === "image"),
  };
}

/** A pin as it was kept, each file's name and hash. @param {any} v @returns {OwnPin} */
const pinOf = (v) =>
  Object.fromEntries(Object.entries(v).filter(([, x]) => x && typeof x.file === "string" && typeof x.hash === "string").map(([k, x]) => [k, { file: x.file, hash: x.hash }]));
/** What two pins are told apart by: each path's hash. @param {OwnPin} pin */
const pinKey = (pin) =>
  Object.entries(pin)
    .map(([k, x]) => `${k}\n${x.hash}`)
    .sort()
    .join("\n");

/**
 * Whether the agent's own program read its instruction files as its session opened this turn — a new session, or one
 * it opened again where it reads them at every open (`again` "load") —, or a session kept from before Filament pinned
 * what it read: where so, what it read is taken now, with when it reads them again (`readAgain`). Otherwise the pin
 * stands, and the chat's instruction blocks are written against it (`standingFor`): a file it read that changed since
 * is told as it reads now, and one that imports another since leaves that one Filament's to give, until it reads them
 * again. A block that told it of a change goes as any block goes, in its own words: what it reads holds now.
 * @param {ContextState} state @param {AgentContext | null | undefined} context
 * @param {"new" | "load" | null} opened  how its session opened this turn: none, where it stayed open
 */
export function ownRead(state, context, opened) {
  const own = context?.own;
  if (!own) return;
  if (opened === "new" || (opened === "load" && own.again.includes("load")) || !state.own) {
    state.own = own.now();
    if (own.again.length) state.again = [...own.again];
    else delete state.again;
  }
}

/** The reading each conversation's newest turn gave, for what its agent reads outside a turn's open. @type {WeakMap<object, OwnReading>} */
const readings = new WeakMap();
/**
 * A turn's conversation, with what its agent's own program reads (`context.own`): its reads outside the turn's open
 * take the pin anew with it (`readAgain`).
 * @param {object} conv @param {AgentContext | null | undefined} context
 */
export function readingFor(conv, context) {
  if (context?.own) readings.set(conv, context.own);
}

/**
 * The agent's own program read its instruction files again outside a turn's open (`moment`), where it does then
 * (`again`): its own compaction, a session opened again in a process of its own or its conversation begun anew in one
 * (`load`). The pin is taken anew where a turn of this Filament's left a way to read them (`readingFor`), else let go:
 * the next turn takes it as it opens (`ownRead`).
 * @param {{ given?: ContextState | null }} conv @param {OwnAgain} moment
 */
export function readAgain(conv, moment) {
  const state = conv.given;
  if (!state?.own || !state.again?.includes(moment)) return;
  const own = readings.get(conv);
  if (own) state.own = own.now();
  else delete state.own;
}

/**
 * Whether a session was given the Filament tool a block is about: the task graph's, a plain chat's agent tool, the
 * envelope tool — a plain chat's —, the skill tool, Filament's ask served in place of the
 * agent's own, the artifact tool, or the thread tool beside the agent tool (the words on when each, which name both);
 * and whether it keeps the agent's own Edit and Write, as every session does but one opened in native mode (`native`).
 * @param {{ graph: boolean, launch: boolean, skills?: boolean, ask?: boolean, artifact?: boolean, thread?: boolean, native?: boolean }} has
 * @returns {(tool: string) => boolean}
 */
export const givenTools = (has) => (tool) =>
  tool === GRAPH_TOOL ? has.graph : tool === LAUNCH_TOOL ? has.launch : tool === ENVELOPES_TOOL ? has.launch : tool === SKILLS_TOOL ? has.skills === true : tool === SERVED_ASK_TOOL ? has.ask === true : tool === ARTIFACT_TOOL_NAME ? has.artifact === true : tool === THREAD_TOOL_NAME ? has.thread === true && has.launch : tool === OWN_EDITS_TOOL ? has.native !== true : false;

/**
 * The standing blocks a session takes: one about a Filament tool stands only where the session was given the tool, in
 * its `held` words where the agent's own sub-agent tool is held back (`held`). The chat's instruction blocks are
 * written against what the session's agent read itself (`state`'s pin, `ownRead`), where that is not what the turn
 * wrote them against.
 * @param {AgentContext | null | undefined} context @param {(tool: string) => boolean} given @param {boolean} [held]
 * @param {ContextState | null} [state]
 * @returns {ContextBlock[]}
 */
export function standingFor(context, given, held = false, state = null) {
  const own = context?.own;
  let blocks = context?.standing || [];
  if (context?.memory) blocks = blocks.map(b => b.seated ? { ...b, memoryIds: context.memory?.ids, memoryCursor: context.memory?.cursor } : b);
  if (own && state?.own && pinKey(state.own) !== pinKey(own.used)) blocks = [...blocks.slice(0, own.at), ...own.blocks(state.own), ...blocks.slice(own.at + own.count)];
  return blocks.filter((b) => !b.tool || given(b.tool)).map((b) => (held && b.held ? { ...b, text: b.held } : b));
}
/**
 * The blocks for one prompt a session takes, by the same rule — those for a session that begins from Filament's copy
 * of the chat where this prompt carries its seed (`seeded`) and the turn gave any. @param {AgentContext | null | undefined} context
 * @param {(tool: string) => boolean} given @param {boolean} [seeded] @param {{ before: string, after: string }} [turn]
 */
export function promptFor(context, given, seeded = false, turn) {
  const blocks = ((seeded && context?.seeded) || context?.prompt || []).filter(b => !b.tool || given(b.tool));
  if (!turn) return blocks;
  return blocks.flatMap(b => b.id !== "turn" || b.text !== turn.before ? [b] : turn.after ? [{ ...b, text: turn.after }] : []);
}
/**
 * The prompt's blocks less those the history that goes with it says already (`sameAs`): where the agent stands on its
 * task graph, which a summary's block at the head of a fresh session's seed brought back — said once, as the loop's
 * turn start says it after a summary's head (loop.js `whereHeld`) — and those it says line by line (`allIn`): the
 * skills a coding agent had loaded, where a summary's block in the seed names every one. A block left out leaves what it
 * keeps (`kept`) in its place. `held`: the ids left out.
 * @param {ContextBlock[]} blocks @param {string} history  the history's text, "" for none
 */
export const notHeldIn = (blocks, history) => {
  const holds = (/** @type {ContextBlock} */ b) => !!history && ((b.sameAs || []).some((s) => !!s && history.includes(s)) || (!!b.allIn?.length && b.allIn.every((s) => !!s && history.includes(s))));
  return { blocks: blocks.flatMap((b) => (!holds(b) ? [b] : b.kept ? [b.kept] : [])), held: blocks.filter(holds).map((b) => b.id) };
};

/** The standing context as one text: its head, then each block. "" for none. @param {ContextBlock[]} blocks */
export const standingText = (blocks) => (blocks.length ? [CONTEXT_HEAD, ...blocks.map((b) => b.text.trim())].join("\n\n") : "");

/**
 * A session opened with the standing context in its system channel (`_meta.systemPrompt.append`, Codex's developer
 * instructions): the channel carries all of it now, and nothing said ahead of a prompt is needed any more.
 * @param {ContextState} state @param {ContextBlock[]} blocks
 */
export function openedWith(state, blocks) {
  state.sys = Object.fromEntries(blocks.map((b) => [b.id, contextFingerprint(b)]));
  state.said = {};
  delete state.changes;
  delete state.changeCursor;
  delete state.left;
  delete state.anew;
  delete state.reseat;
}

/**
 * The agent compacted its own context: what was said ahead of its prompts may be summarised away, so it is said
 * again; what its system channel carries stays — and so does what it carried of a block that went since, whose going
 * was said ahead of a prompt: that is said again too. A block it holds one of, rebuilt since, is said once (`reseat`).
 * @param {ContextState} state
 */
export function compacted(state) {
  state.said = {};
  delete state.changes;
  delete state.changeCursor;
  state.anew = true;
  state.reseat = true;
  for (const l of Object.values(state.left || {})) l.said = false;
}

/**
 * @param {AgentContext | null | undefined} context @param {ContextState} state
 * @param {ContextBlock[]} standing @param {ContextUpdate | null} update
 */
export function memoryChanges(context, state, standing, update, canHook = true) {
  const memory = context?.memory;
  if (!memory) return null;
  const briefing = standing.find(b => b.seated);
  const given = briefing && (update?.added.includes(briefing.id) ? contextFingerprint(briefing) : state.said[briefing.id] || state.sys[briefing.id]);
  // A session opened without a saved baseline keeps the first one it can establish.
  if (given) {
    given.memoryCursor ??= memory.cursor;
    given.memoryIds ??= memory.ids;
  }
  const prior = state.changes;
  const window = state.said;
  const next = memory.changes(prior || [], given?.memoryIds ?? memory.ids, state.changeCursor ?? given?.memoryCursor);
  const mark = () => {
    if (state.said !== window || state.changes !== prior) return;
    state.changes = next.through ? next.carry || [] : next.said;
    if (next.through) state.changeCursor = next.through;
  };
  if (next.text && canHook && memory.hook) {
    memory.hook(next.text, () => {
      if (state.said !== window || state.changes !== prior) return;
      next.record();
      mark();
    });
    return { blocks: [], turn: next.turn, sent: () => next.record(true), mark: () => {}, replayed: () => {} };
  }
  // Only this message's lines survive a replay, even if earlier messages had changes too.
  const replayed = () => { state.changes = next.said.filter(id => !prior?.includes(id)); };
  return { blocks: next.text ? [{ id: "changes", text: next.text }] : [], turn: next.turn, sent: next.record, mark, replayed };
}

/**
 * What of the standing context that steers the agent (`steers`: who it runs as, what the chat lets it do) its own
 * compaction took, said again right after it, in the turn that compacted — not only with its next prompt, as the rest
 * of the context is: an orchestrator's words, a Custom agent's, the chat's Read-only mode; and the going of one its
 * system channel carries still. Each block whole, in the words its prompt gave it. `mark`: they reached the agent, so
 * its next prompt says the rest alone. Null where its compaction took none of them, or none came since. `update`: what
 * its turn's prompt said of the context (`contextUpdate`), which its turn's end records (`said`): a steering block
 * that prompt said went from the system channel is gone from it already, its going said again with the rest.
 * @param {ContextState} state @param {ContextBlock[]} blocks  the standing blocks its turn's prompt was given
 * @param {ContextUpdate | null} [update]
 * @returns {{ text: string, mark: () => void } | null}
 */
export function steeringAgain(state, blocks, update = null) {
  if (!state.anew) return null;
  const known = { ...state.sys, ...state.said };
  const back = blocks.filter((b) => b.steers && known[b.id]?.hash !== blockHash(b));
  const gone = Object.entries(state.left || {}).filter(([id, l]) => l.steers && !l.said && !(id in known) && !blocks.some((b) => b.id === id));
  const leaving = (update?.removed || []).filter((id) => state.sys[id]?.steers && !state.left?.[id]?.said);
  if (!back.length && !gone.length && !leaving.length) return null;
  return {
    text: [...back.map((b) => b.text.trim()), ...gone.map(([, l]) => l.gone), ...leaving.map((id) => state.sys[id].gone)].join("\n\n"),
    mark: () => {
      for (const b of back) state.said[b.id] = contextFingerprint(b);
      for (const [, l] of gone) l.said = true;
      for (const id of leaving) (state.left ||= {})[id] = { gone: state.sys[id].gone, said: true, steers: true };
    },
  };
}

/**
 * An agent session compacted its own context (HarnessV3-ACP AC4-1, AC-R4): Filament's context said ahead of its prompts
 * is said again, and so are steering and the chat's Read-only mode, said once per session — the summary may have dropped
 * any of them. An agent that reads its instruction files again as it compacts (`again` "compact") read them now.
 * @param {{ given?: ContextState | null, steerSaid?: boolean, modeSaid?: string | null }} conv
 */
export function agentCompacted(conv) {
  if (conv.given) {
    compacted(conv.given);
    readAgain(conv, "compact");
  }
  conv.steerSaid = false;
  conv.modeSaid = null;
}

/**
 * What the next prompt says of the standing context, against what the session has: all of it when it has none (the
 * first prompt of an agent with no system channel, or its first since its compaction took what was said, less what came
 * back right after: `steeringAgain`), else the blocks new or changed since, whole, and a line for each that went — in
 * the words it came with, one its system channel still carries said again after a compaction (`left`). A block the
 * session holds one of (`seated`) is said only where it has none, or where the agent compacted since a prompt last said
 * it and it is not the one the session was last given, on a channel memory knows (`reseat`). Null when nothing changed.
 * @param {ContextState} state @param {ContextBlock[]} blocks
 * @returns {ContextUpdate | null}
 */
export function contextUpdate(state, blocks) {
  const known = { ...state.sys, ...state.said };
  const added = blocks.filter((b) => (b.seated && known[b.id] && !(state.reseat && b.memoryCursor) ? false : known[b.id]?.hash !== blockHash(b)));
  const left = Object.entries(state.left || {}).filter(([id, l]) => !l.said && !(id in known) && !blocks.some((b) => b.id === id));
  const removed = [...Object.keys(known).filter((id) => !blocks.some((b) => b.id === id)), ...left.map(([id]) => id)];
  if (!added.length && !removed.length) return null;
  const goneOf = (/** @type {string} */ id) => known[id]?.gone ?? state.left?.[id]?.gone ?? "";
  const whole = !Object.keys(state.sys).length && (state.anew === true || !Object.keys(state.said).length);
  const text = whole
    ? [CONTEXT_HEAD, ...added.map((b) => b.text.trim()), ...removed.map(goneOf)].join("\n\n")
    : [UPDATE_HEAD, ...added.map((b) => b.text.trim()), ...removed.map(goneOf)].join("\n\n");
  return { text, added: added.map((b) => b.id), removed, whole };
}

/**
 * The update reached the agent: its blocks are the session's now, said ahead of a prompt; the ones it said went are
 * gone from both — one its system channel carried kept as gone from it (`left`), whose words the channel holds still.
 * Where the agent compacted its context after the prompt (`compactedSince`), its summary may have dropped the blocks, so
 * they are not the session's: the next prompt says them again (HarnessV3-ACP AC-R4).
 * @param {ContextState} state @param {ContextBlock[]} blocks @param {ContextUpdate} update @param {boolean} [compactedSince]
 */
export function said(state, blocks, update, compactedSince = false) {
  for (const id of update.removed) {
    const from = state.sys[id] || state.left?.[id];
    // Said after its compaction, the going stands said (`steeringAgain`): a compaction since resets it (`compacted`).
    if (from) (state.left ||= {})[id] = { gone: from.gone, said: !compactedSince || state.left?.[id]?.said === true, ...(from.steers ? { steers: /** @type {const} */ (true) } : {}) };
    delete state.sys[id];
    delete state.said[id];
  }
  if (compactedSince) return;
  delete state.anew;
  for (const b of blocks)
    if (update.added.includes(b.id)) {
      state.said[b.id] = contextFingerprint(b);
      if (b.seated) delete state.reseat;
    }
}

/**
 * What a turn gave the session, for its record: the blocks its system channel took as the session opened (`opened`,
 * null when no open took any), the update said with the prompt, and the prompt's own blocks (`recall`). Null
 * when it gave nothing. `held`: the ids of the blocks its seed or catch-up held already (`notHeldIn`).
 * @param {{ opened: ContextBlock[] | null, update: ContextUpdate | null, recall: ContextBlock[], held?: readonly string[] }} o
 * @returns {GivenRecord | null}
 */
export function givenRecord({ opened, update, recall, held = [] }) {
  if (!opened?.length && !update && !recall.length && !held.length) return null;
  const tokens = estimateTokens([...(opened || []).map((b) => b.text), update?.text || "", ...recall.map((b) => b.text)].join("\n\n"));
  return {
    ...(opened?.length ? { system: opened.map((b) => b.id) } : {}),
    ...(update ? { said: { added: update.added, removed: update.removed, whole: update.whole } } : {}),
    ...(recall.length ? { recall: recall.map((b) => b.id) } : {}),
    ...(held.length ? { held: [...held] } : {}),
    tokens,
  };
}

/** Whether the turn said any of it itself — not only blocks its seed held — which its record's line says. @param {GivenRecord} g */
export const givenSays = (g) => !!(g.system || g.said || g.recall);

/**
 * The record's line for it. @param {string} who  the bridge's name @param {GivenRecord} g
 * @param {string} [channel]  the agent's system channel, in words: none for an agent without one
 * @param {string} [beside]  where the update and the prompt's blocks went beside the prompt (`besidePrompt`), in
 *   words: none where they went in it
 */
export function givenNote(who, g, channel = "", beside = "") {
  const parts = [];
  const at = beside ? `in ${beside} ahead of the prompt` : "ahead of the prompt";
  if (g.system) parts.push(`${g.system.join(", ")} in ${channel}`);
  if (g.said)
    parts.push(
      g.said.whole
        ? `${g.said.added.join(", ")} ${at}`
        : `${at}: ${[...g.said.added.map((id) => `${id} new or changed`), ...g.said.removed.map((id) => `${id} gone`)].join(", ")}`,
    );
  if (g.recall?.includes("filament")) parts.push("Filament's message " + at);
  const recall = g.recall?.filter(id => id !== "filament");
  if (recall?.length) parts.push(`memory's ${recall.join(", ")} ${beside ? at : "after the person's words"}`);
  return `${who}: Filament's context — ${parts.join("; ")} (~${g.tokens} tokens)`;
}

/**
 * The name the person's words give as a command (`/compact fast` → "compact"): their first word is a slash and a name.
 * Null for other words (`/usr/bin is broken`), and for none. Whether the agent has the command is `isAgentCommand`'s.
 * @param {string | null | undefined} text
 * @returns {string | null}
 */
export function commandNameOf(text) {
  const m = /^\/([A-Za-z][\w:.-]*)(?:\s|$)/.exec(String(text || "").trimStart());
  return m ? m[1] : null;
}

/**
 * Whether the person's words are one of the agent's own commands (`/compact`): the first word is a slash and a name the
 * agent published. An agent that published none has none, and `/usr/bin is broken` is words.
 * @param {string} text @param {readonly (string | { name?: string })[] | null | undefined} commands
 */
export function isAgentCommand(text, commands) {
  const name = commandNameOf(text);
  if (!name || !isList(commands)) return false;
  return commands.some((c) => (typeof c === "string" ? c : c?.name) === name);
}

/**
 * The prompt's blocks after the person's words, as memory places them for every model. @param {string} text
 * @param {ContextBlock[]} blocks
 */
export const withPromptBlocks = (text, blocks) => (blocks.length ? [text, ...blocks.map((b) => b.text.trim())].join("\n\n") : text);

/**
 * Words ahead of the prompt, set apart from it as Filament's other wrappers are. @param {string} words @param {string} text
 */
export const ahead = (words, text) => (words ? `${words}\n\n---\n${text}` : text);

/**
 * What a prompt carries of Filament's context where the agent takes it beside the prompt, in a channel of its own: the
 * update to the standing context, then the prompt's blocks under their head. "" for none.
 * @param {ContextUpdate | null} update @param {ContextBlock[]} blocks @param {boolean} [wake]
 */
export const besidePrompt = (update, blocks, wake = false) => [...(update ? [update.text] : []), ...(blocks.length ? [wake ? "Filament's context for this turn:" : PROMPT_HEAD, ...blocks.map((b) => b.text.trim())] : [])].join("\n\n");

/** @param {AgentContext | null | undefined} context */
export function authoredPrompt(context) {
  const parts = context?.authored;
  if (!parts) return null;
  const block = parts.filament.length ? { id: "filament", text: filamentMessage(parts.filament) } : null;
  return { person: parts.person, block };
}

/**
 * What went beside a prompt, said again in its turn after a compaction that came before the agent read it: under a
 * head of its own, the prompt's blocks, then the update. "" for none.
 * @param {ContextUpdate | null} update @param {ContextBlock[]} blocks
 */
export const besideAgain = (update, blocks) => (update || blocks.length ? [PROMPT_AGAIN_HEAD, ...blocks.map((b) => b.text.trim()), ...(update ? [update.text] : [])].join("\n\n") : "");
