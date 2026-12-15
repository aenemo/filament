// @ts-check
// Letters between chats (the owner's of 11-04: "agents should be able to send a message to other threads … in form of
// an envelope so that agent decides to open that whenever it wants and main agent should be able to reply back to that
// envelope letter if reply is requested"): a chat's agent writes another chat a letter with its envelope tool; that
// chat's agent finds it sealed among its envelopes — at its next step while it works, or woken for it while it rests
// (subagents.js `letter`) — opens it when it chooses, and answers it where the letter asks for a reply. An agent writes
// without asking only to a chat the person tagged in its own chat, or one that wrote to it (the owner's pick of 11-04),
// or a thread that links the two (core/threads.js, the owner's of 11-11), or the chat a watcher of its own may guide
// while the person has it switched on (app/watchers/guidance.js). Chat metadata keeps the tags, correspondents,
// sends since the person last wrote and letters awaiting a reply. The send count never gates delivery. Whether a
// letter waits sealed is the registry's to say, from its chat's agent and settings. A letter between a thread and the
// chat whose agent started it is kept too — its time, its writer, its words, a long one's head — for the cards both
// chats draw (archive.js `keepLetter`; the owner's design of 11-30).
// Inside a chat (the owner's of 11-04: "main agent and sub agent can talk to each other based on the problem and
// scenario"), its agent writes a sub-agent of its own that runs, by its id — the letter reaches it whole at its next
// step, as a message does — and a sub-agent writes the agent that launched it, `lead`, which finds it sealed among its
// envelopes as another chat's letter. Each answers the other's letter that asks for a reply; a sub-agent writes no
// other chat and no other sub-agent. A sub-agent may wait for the reply in the call itself (`wait`, at most
// LETTER_WAIT_MOST seconds). The reply then reaches it only as the call's result.
// A thread of a chat on another machine (the remote threads plan's D3: another machine's agents' chat started with
// `agentLead`) writes that chat by its id there, or "lead": its letters, its replies and its first reply go to an
// outbox on its chat (`leadMail`), which that machine reads and acknowledges by number (`outbox`), and that chat's
// letters come in from that machine (`fromLead`), each once; both ways are kept for its cards as a thread's here are.
// That chat's id is that machine's: never read as a chat here. What its letters are kept, delivered and answered by
// names it by that id at the device it came by (core/threads.js `leadKeyOf`), and its id that a chat here holds too
// names neither.
// The other way round, a thread this chat's agent started on another machine has a stand-in here (app/remote-threads.js):
// its letters, read from that machine's outbox by its follower, reach the lead as the stand-in's (`fromThread`), that
// machine's words fenced as its own and Filament's line written here, each once; the lead's letters and replies to it
// wait on the stand-in for its follower to send there (`threadOut`), and so does the person's word in the lead.
import { randomBytes } from "node:crypto";
import { CHAT_LINK, codeBlanked } from "../services/agent-cards.js";
import { SUBJECT_CHARS, chatNamed } from "./agent/envelopes.js";
import { fencedThere, wordsThere } from "./agent/remote-agents.js";
import { leadKeyOf } from "../core/threads.js";
import { inNotice, unnoticed } from "../core/notices.js";

/** The longest letter, in characters. */
export const LETTER_CHARS = 20_000;
/** The longest a sub-agent waits in its letter's call for the reply, in seconds: as long as the wait tool's. */
export const LETTER_WAIT_MOST = 600;
/** The most chats each list of a chat's record keeps, and the most letters waiting for its reply: the newest. */
const KEPT = 100;
/**
 * The most letters a thread of a chat on another machine keeps for that machine to take (`outbox`): past them, its
 * agent's next letter is refused in words until that machine takes some.
 */
export const OUTBOX_MOST = 100;
/** The longest another machine's read of a thread's letters waits for one, in seconds (GET /sessions/:id/letters). */
export const OUTBOX_WAIT_MOST = 25;
/** A letter's id, as Filament gives it here and on another machine (`newId`). */
const LETTER_ID = /^lt_[0-9a-f]{8,32}$/;

/**
 * A chat's record, as its meta keeps it. A letter that waits for a reply (`asks`) names the chat that wrote it; one
 * written inside the chat names its writer (`by`) and whom it went to (`for`), each a sub-agent's id — none for the
 * chat's own agent.
 * `threads`: the threads started on its count since its person last wrote in it: its agent's, and those its threads
 * nobody wrote in started (app/threads.js `standingOf`; core/threads.js `THREAD_LIMITS`).
 * `guides`: the guidance its watchers sent it since its person last wrote in it (core/watchers.js `GUIDES_PER_MESSAGE`).
 * @typedef {{ from: string, subject: string, at: number, by?: string, for?: string }} Ask
 * @typedef {{ tagged: string[], wrote: string[], alone: number, threads: number, guides: number, asks: Record<string, Ask> }} LetterRecord
 */
/**
 * A sub-agent as letters reads it: the registry's view (subagents.js `get`).
 * @typedef {{ id: string, chainId: string, status: string, description: string }} AgentSeen
 */
/**
 * What the envelope tool asks of letters: a letter (`to`, `subject`, `text`, `reply`, and a sub-agent's `wait`) or an
 * answer to one (`answer`, `text`).
 * @typedef {{ to?: unknown, subject?: unknown, text?: unknown, reply?: unknown, answer?: unknown, wait?: unknown }} LetterInput
 */
/**
 * A sub-agent's wait in its letter's call for the reply: the letter, the seconds it waits, the reply once it comes —
 * signed, as its run would have read it — and `cancel`, which ends the wait, so a reply after goes into its run: false
 * where the reply was taken already.
 * @typedef {{ id: string, seconds: number, reply: Promise<string>, cancel: () => boolean }} ReplyWait
 */

/**
 * What a thread of a chat on another machine keeps of its letters with that chat (meta `leadMail`; the remote threads
 * plan's D3): the letters it wrote there, each numbered, until that machine reads past them (`out`, `next` the number of
 * the next one); the ids of the letters from there it took, so one sent again goes once (`got`); and its letters there
 * that wait for a reply (`asked`), which a letter from there may answer; and whether its first reply went (`first`).
 * @typedef {{ n: number, id: string, subject: string, text: string, reply: boolean, at: number, answers?: string, first?: boolean }} OutLetter
 *   `answers`: the letter from there it answers; `first`: the thread's first reply, owed to that chat (app/threads.js)
 * @typedef {{ next: number, out: OutLetter[], got: string[], asked: { id: string, subject: string }[], first: boolean }} LeadMail
 */
/**
 * What the stand-in here of a thread on another machine keeps of its letters with its lead (meta `threadMail`; the
 * remote threads plan's D3, app/remote-threads.js): the ids there of the thread's letters delivered to the lead, so one
 * read again goes once (`got`); those of them that ask the lead for a reply, by the id given here, each with its id
 * there (`asks`), which the reply goes back by; the lead's letters there that wait for the thread's reply (`asked`),
 * which a letter from there may answer; the lead's letters and replies that wait to go there, in order (`out`), each
 * leaving once that machine took it; and when the person last wrote in the lead, owed there until it is said (`heard`,
 * 0 for nothing owed).
 * @typedef {{ id: string, subject: string, text: string, reply: boolean, answers?: string, at: number }} OutThere
 *   `answers`: the thread's letter there it replies to, by its id there
 * @typedef {{ got: string[], asks: Record<string, string>, asked: { id: string, subject: string }[], out: OutThere[], heard: number }} ThreadMail
 */
/** @param {any} v @returns {ThreadMail} */
const threadMailOf = (v) => ({
  got: Array.isArray(v?.got) ? v.got.map(String) : [],
  asks: v?.asks && typeof v.asks === "object" ? Object.fromEntries(Object.entries(v.asks).filter(([, x]) => typeof x === "string")) : {},
  asked: Array.isArray(v?.asked) ? v.asked.filter((/** @type {any} */ a) => a && typeof a.id === "string").map((/** @type {any} */ a) => ({ id: a.id, subject: String(a.subject ?? "") })) : [],
  out: Array.isArray(v?.out) ? v.out.filter((/** @type {any} */ l) => l && typeof l.id === "string" && typeof l.subject === "string" && typeof l.text === "string") : [],
  heard: Number.isFinite(v?.heard) && v.heard > 0 ? v.heard : 0,
});
/** @param {any} v @returns {LeadMail} */
const mailOf = (v) => ({
  first: v?.first === true,
  next: Number.isInteger(v?.next) && v.next > 0 ? v.next : 1,
  out: Array.isArray(v?.out) ? v.out.filter((/** @type {any} */ l) => l && Number.isInteger(l.n) && typeof l.id === "string") : [],
  got: Array.isArray(v?.got) ? v.got.map(String) : [],
  asked: Array.isArray(v?.asked) ? v.asked.filter((/** @type {any} */ a) => a && typeof a.id === "string").map((/** @type {any} */ a) => ({ id: a.id, subject: String(a.subject ?? "") })) : [],
});

/** @param {any} v @returns {LetterRecord} */
const recordOf = (v) => ({
  tagged: Array.isArray(v?.tagged) ? v.tagged.map(String) : [],
  wrote: Array.isArray(v?.wrote) ? v.wrote.map(String) : [],
  alone: Number.isInteger(v?.alone) && v.alone > 0 ? v.alone : 0,
  threads: Number.isInteger(v?.threads) && v.threads > 0 ? v.threads : 0,
  guides: Number.isInteger(v?.guides) && v.guides > 0 ? v.guides : 0,
  asks: v?.asks && typeof v.asks === "object" ? { ...v.asks } : {},
});
/** A list with `id` last, each once, the newest KEPT. @param {string[]} list @param {string} id */
const withNewest = (list, id) => [...list.filter((x) => x !== id), id].slice(-KEPT);

/**
 * The chats a person's message tags (`[title](chat:<id>)`), each once — never a tag inside code they pasted.
 * @param {unknown} text @returns {string[]}
 */
export function chatsTagged(text) {
  const out = new Set();
  for (const m of codeBlanked(text).matchAll(CHAT_LINK)) out.add(m[2]);
  return [...out];
}
/**
 * A chat as a letter's words name it, its title anyone's (an agent's thread tool, a shell's `filament threads start`) and
 * so one of Filament's notices may hold it: no bracket of it closes the notice nor opens another.
 * @param {string} id @param {string} title
 */
export const chatWords = (id, title) => `the chat "${inNotice(title) || "untitled"}" (${id})`;
/** The most characters of a chat's name a letter's words carry. */
const NAME_CHARS = 60;
/**
 * A chat's name as the left bar has it: its title, else its first message's words — a chat tagged in them by its title
 * — on one line, cut to NAME_CHARS.
 * @param {{ title?: unknown, preview?: unknown }} c
 */
const nameOf = (c) => {
  const words = String(c.title || c.preview || "").replace(CHAT_LINK, (_, title) => String(title).replace(/\\(.)/g, "$1")).replace(/\s+/g, " ").trim();
  return words.length > NAME_CHARS ? `${words.slice(0, NAME_CHARS - 1)}…` : words;
};

/**
 * @param {{ archive: () => any, registry: () => any, guides?: (from: string, to: string) => boolean, kept?: (l: { id: string, from: string, to: string }) => void,
 *   there?: { queued: (standIn: string) => void, held: (standIn: string) => "archived" | "away" | "unfollowed" | null }, log?: (level: string, msg: string) => void, now?: () => number, newId?: () => string }} deps
 *   `archive`: memory's, read at each call (chains' meta and titles), which keeps the letters on a thread's link;
 *   `registry`: the sub-agents' registry, which delivers (subagents.js `letter`, and `message` to a sub-agent) and knows
 *   a chat's sub-agents (`get`); `guides`: whether `from` is the chat a watcher wakes, or a run of it, and `to` the chat
 *   that watcher may guide now (app/watchers/guidance.js `mayWrite`); `kept`: a letter on a thread's link was kept, for
 *   the pages that show either chat; `there`: the threads on other machines' followers (app/remote-threads.js), told
 *   a stand-in has something to send (`queued`) and asked why what it holds does not go now (`held`)
 */
export function createLetters(deps) {
  const now = deps.now || Date.now;
  const newId = deps.newId || (() => `lt_${randomBytes(4).toString("hex")}`);
  const log = deps.log || (() => {});
  /** @param {string} chainId @returns {LetterRecord} */
  const read = (chainId) => recordOf(deps.archive()?.metaOf?.(chainId, ["letters"])?.letters);
  /** A chat's threads, as the archive links them (core/threads.js): its starter and those it started. @param {string} chainId @returns {string[]} */
  const threadsOf = (chainId) => {
    const t = deps.archive()?.threadsOf?.(chainId);
    return t ? [...(t.from ? [t.from] : []), ...t.started] : [];
  };
  /** Whether a thread links the two chats, either way. @param {string} a @param {string} b */
  const linked = (a, b) => threadsOf(a).includes(b);
  /** The letters whose writers wait in their call for the reply, by the letter's id: what takes the reply. @type {Map<string, (text: string) => void>} */
  const waiting = new Map();
  /** @param {string} chainId @param {(r: LetterRecord) => void} fn */
  const update = (chainId, fn) =>
    deps.archive()?.updateMeta?.(
      chainId,
      (/** @type {any} */ meta) => {
        const r = recordOf(meta.letters);
        fn(r);
        meta.letters = r;
      },
      ["letters"],
    );
  /** A chat by its id: its name, and whether it is kept to read (`keptWords`). @param {string} id @returns {{ title: string, kept: boolean } | null} */
  const chainOf = (id) => {
    const c = deps.archive()?.getChain?.(id);
    return c ? { title: nameOf(c), kept: c.kind === "team" } : null;
  };
  /**
   * Why a letter to a chat reaches no agent, or null: a team's own chat of an older Filament is kept to read and runs no
   * turn (core/legacy-teams.js `PAST_TEAM_WORDS`), so nothing would wake it with the letter.
   * @param {string} to @param {{ title: string, kept: boolean }} target
   */
  const keptWords = (to, target) => (target.kept ? `Not sent: ${chatWords(to, target.title)} was a team's own chat, kept to read since Teams became orchestrators: it runs no turn, so no letter reaches an agent there.` : null);
  /** A letter that waits for a reply, kept on its chat's record: the newest KEPT. @param {LetterRecord} r @param {string} id @param {Ask} a */
  const keepAsk = (r, id, a) => {
    r.asks[id] = a;
    const ids = Object.keys(r.asks);
    for (const x of ids.slice(0, Math.max(0, ids.length - KEPT))) delete r.asks[x];
  };
  /** A sub-agent of the chat's, by its id; null where the chat has none of that id. @param {string} chainId @param {string} id @returns {AgentSeen | null} */
  const agentOf = (chainId, id) => {
    const sa = id ? deps.registry()?.get?.(id) : null;
    return sa && sa.chainId === chainId ? sa : null;
  };

  /**
   * The chat on another machine whose agent started this one as its thread (`agentLead`, http/admin/sessions.js), with
   * the name of the machine whose agents they are (`agentFrom`) and their device here (`device`): kept on another
   * machine's agents' chat alone, so null for any other, and where its meta cannot be read. Its id is that machine's,
   * never read as a chat of this one's: the letters kept with it name it by `key` (its id there at their device here,
   * `leadKeyOf`), which no chat here is.
   * @param {string} chainId @returns {{ chat: string, title: string, machine: string, device: string, key: string } | null}
   */
  const leadThere = (chainId) => {
    try {
      const m = deps.archive()?.metaOf?.(chainId, ["agentDevice", "agentLead", "agentFrom"]);
      if (typeof m?.agentDevice !== "string" || typeof m?.agentLead?.chat !== "string") return null;
      return { chat: m.agentLead.chat, title: String(m.agentLead.title || ""), machine: typeof m.agentFrom === "string" && m.agentFrom ? m.agentFrom : "its machine", device: m.agentDevice, key: leadKeyOf(m.agentLead.chat, m.agentDevice) };
    } catch {
      return null;
    }
  };
  /** That chat in a letter's words. @param {{ chat: string, title: string, machine: string }} lead */
  const leadThereWords = (lead) => `${chatWords(lead.chat, lead.title)} on ${lead.machine}`;
  /** @param {string} chainId @returns {LeadMail} */
  const readMail = (chainId) => mailOf(deps.archive()?.metaOf?.(chainId, ["leadMail"])?.leadMail);
  /** @param {string} chainId @param {(m: LeadMail) => void} fn */
  const updateMail = (chainId, fn) =>
    deps.archive()?.updateMeta?.(
      chainId,
      (/** @type {any} */ meta) => {
        const m = mailOf(meta.leadMail);
        fn(m);
        meta.leadMail = m;
      },
      ["leadMail"],
    );
  /** @param {string} standIn @returns {ThreadMail} */
  const readThreadMail = (standIn) => threadMailOf(deps.archive()?.metaOf?.(standIn, ["threadMail"])?.threadMail);
  /** @param {string} standIn @param {(m: ThreadMail) => void} fn */
  const updateThreadMail = (standIn, fn) =>
    deps.archive()?.updateMeta?.(
      standIn,
      (/** @type {any} */ meta) => {
        const m = threadMailOf(meta.threadMail);
        fn(m);
        meta.threadMail = m;
      },
      ["threadMail"],
    );
  /**
   * The stand-in here of a thread on another machine (app/remote-threads.js): its machine's name, and why it is out of
   * reach where its follower ended (`ended`). Null for any other chat, and where its meta cannot be read.
   * @param {string} chainId @returns {{ machine: string, ended: string | null } | null}
   */
  const thereOf = (chainId) => {
    try {
      const rt = deps.archive()?.metaOf?.(chainId, ["remoteThread"])?.remoteThread;
      return rt && typeof rt.machine?.name === "string" && typeof rt.chat === "string" ? { machine: rt.machine.name, ended: rt.ended ? String(rt.ended.why || "it is followed no more") : null } : null;
    } catch {
      return null;
    }
  };
  /** A thread on another machine in a letter's words. @param {string} id @param {string} title @param {{ machine: string }} far */
  const farWords = (id, title, far) => `${chatWords(id, title)} on ${far.machine}`;
  /**
   * Why a letter to a thread on another machine goes not: it is out of reach, or OUTBOX_MOST wait on its stand-in for
   * that machine already; else "". @param {string} id @param {string} title @param {{ machine: string, ended: string | null }} far
   */
  const farRefusal = (id, title, far) =>
    far.ended
      ? `Not sent: ${farWords(id, title, far)} is out of this Filament's reach: ${far.ended}.`
      : readThreadMail(id).out.length >= OUTBOX_MOST
        ? `Not sent: ${OUTBOX_MOST} letters to ${farWords(id, title, far)} wait for ${far.machine} to take them, the most its stand-in keeps. Wait for it to come back, or tell the developer here.`
        : "";
  /**
   * How a letter to a thread on another machine goes, in the writer's words: now, or held on its stand-in, and until
   * when (app/remote-threads.js `held`). @param {string} id @param {{ machine: string }} far
   */
  const goesFar = (id, far) => {
    const held = deps.there?.held(id) ?? null;
    if (held === "archived") return `The thread is archived: Filament holds it, and it goes to ${far.machine} once the thread is brought back.`;
    if (held === "away") return `${far.machine} does not answer now: Filament holds it, and it goes as ${far.machine} comes back.`;
    if (held === "unfollowed") return `Filament holds it, and it goes to ${far.machine} once it follows the thread again.`;
    return `It goes to ${far.machine} now, and reaches the thread there as any letter does.`;
  };
  /**
   * The lead writes its thread on another machine, by its stand-in here: the letter waits on the stand-in (`out`) for
   * its follower to send there (app/remote-threads.js) — at once while that machine answers, else as it comes back,
   * each once —; one that asks for a reply waits for it there (`asked`). It counts as any letter of the lead's does, and
   * is kept for both chats' cards.
   * @param {string} from @param {string} to @param {string} title @param {{ machine: string, ended: string | null }} far
   * @param {{ subject: string, body: string }} w @param {boolean} reply
   */
  const toThreadThere = (from, to, title, far, w, reply) => {
    const no = farRefusal(to, title, far);
    if (no) return { ok: false, text: no };
    const id = newId();
    updateThreadMail(to, (m) => {
      m.out.push({ id, subject: w.subject, text: w.body, reply, at: now() });
      if (reply) m.asked = [...m.asked.filter((a) => a.id !== id), { id, subject: w.subject }].slice(-KEPT);
    });
    update(from, (r) => {
      r.alone += 1;
    });
    keepOnLink({ id, from, to, subject: w.subject, body: w.body });
    deps.there?.queued(to);
    log("info", `letters: chat ${from} wrote its thread ${to} on ${far.machine} letter ${id}${reply ? ", asking for a reply" : ""} (held for it)`);
    const waits = reply ? " You asked for a reply: it comes to you as a letter, sealed like an envelope, and may take a while. Carry on meanwhile; with nothing else to do, end your turn — Filament wakes you with it." : "";
    return { ok: true, text: `Sent: letter ${id} to ${farWords(to, title, far)}. ${goesFar(to, far)}${waits}`, sent: { id, to, title, subject: w.subject, reply } };
  };
  /** The reads of a thread's outbox that wait for a letter, by the thread's chat: each woken as one lands. @type {Map<string, Set<() => void>>} */
  const outWaits = new Map();
  /**
   * A letter of a thread's into its outbox, numbered, for the machine of the chat whose agent started it to take; one
   * that asks for a reply waits for it there (`asked`), and the reads that wait are woken. → its number; 0 where the
   * outbox holds OUTBOX_MOST already, or could not be written; -1 for a first reply that went already (`first`).
   * @param {string} chainId @param {Omit<OutLetter, "n">} l
   */
  const toOutbox = (chainId, l) => {
    let n = 0;
    updateMail(chainId, (m) => {
      if (l.first && m.first) n = -1;
      if (n || m.out.length >= OUTBOX_MOST) return;
      n = m.next++;
      m.out.push({ n, ...l });
      if (l.reply) m.asked = [...m.asked.filter((a) => a.id !== l.id), { id: l.id, subject: l.subject }].slice(-KEPT);
      if (l.first) m.first = true;
    });
    if (n < 0) return n;
    if (n) for (const wake of outWaits.get(chainId) || []) wake();
    return n;
  };
  /** Why a letter to the lead there waits for room, in the writer's words. @param {{ chat: string, title: string, machine: string }} lead */
  const outboxFull = (lead) => `Not sent: ${OUTBOX_MOST} letters to ${leadThereWords(lead)} wait for ${lead.machine} to take them, the most this chat keeps. Wait for it to come back, or tell the developer here.`;
  /** How a letter to the lead there goes, in the writer's words. @param {{ machine: string }} lead */
  const goesThere = (lead) => `It goes to ${lead.machine}, which takes it at once while it is connected, or as it comes back.`;
  /**
   * The thread's agent writes the chat on another machine whose agent started it: the letter goes to its outbox, which
   * that machine reads (`outbox`), and it counts as any letter of the chat's does.
   * @param {string} from @param {{ chat: string, title: string, machine: string, key: string }} lead @param {LetterInput} input
   */
  const toLeadThere = (from, lead, input) => {
    const w = lettered(input);
    if (w.error !== undefined) return { ok: false, text: w.error };
    const id = newId();
    const reply = replyOf(input);
    if (!toOutbox(from, { id, subject: w.subject, text: w.body, reply, at: now() })) return { ok: false, text: outboxFull(lead) };
    update(from, (r) => {
      r.alone += 1;
    });
    keep({ id, from, to: lead.key, subject: w.subject, body: w.body });
    log("info", `letters: chat ${from} wrote its lead on ${lead.machine} letter ${id}${reply ? ", asking for a reply" : ""} (outbox)`);
    const waits = reply ? " You asked for a reply: it comes to you as a letter, sealed like an envelope, and may take a while. Carry on meanwhile; with nothing else to do, end your turn — Filament wakes you with it." : "";
    return { ok: true, text: `Sent: letter ${id} to ${leadThereWords(lead)}. ${goesThere(lead)}${waits}`, sent: { id, to: lead.chat, title: lead.title, subject: w.subject, reply } };
  };

  /**
   * A letter between a thread and the chat whose agent started it (core/threads.js), kept for both chats' cards
   * (archive.js `keepLetter`): its writer's words, without Filament's line under them, and `kept` told. Bookkeeping: the
   * letter went whatever becomes of it, and a failure is logged.
   * @param {{ id: string, from: string, to: string, subject: string, body: string }} l
   */
  const keepOnLink = (l) => {
    if (linked(l.from, l.to)) keep(l);
  };
  /**
   * A letter kept for the cards of the chats it went between (`keepOnLink`): between a thread and its lead here, or a
   * thread of a chat on another machine and that chat, whose id is that machine's.
   * @param {{ id: string, from: string, to: string, subject: string, body: string }} l
   */
  const keep = (l) => {
    try {
      const k = deps.archive()?.keepLetter?.({ id: l.id, from: l.from, to: l.to, at: now(), subject: l.subject, text: l.body });
      if (k?.kept) deps.kept?.({ id: l.id, from: l.from, to: l.to });
    } catch (/** @type {any} */ e) {
      log("warn", `letters: letter ${l.id} from ${l.from} to ${l.to} went, and was not kept for their cards (${e?.message || e})`);
    }
  };
  /**
   * One letter delivered: as the registry takes it, and recorded on the chat it went to — who wrote, and whether it
   * waits for a reply —, and kept for the cards where a thread links the two (`keepOnLink`). `body`: the writer's words
   * alone, `text` with Filament's line under them; `sender`: the writer as the envelope names it, its chat's words unless said.
   * @param {{ id: string, from: string, to: string, subject: string, text: string, body: string, reply: boolean, sender?: string }} l
   */
  const deliver = (l) => {
    const sender = l.sender || chatWords(l.from, chainOf(l.from)?.title || "");
    const got = deps.registry()?.letter?.(l.to, { text: l.text, from: l.from, description: chainOf(l.from)?.title || "a chat", sender, subject: l.subject, letter: l.id });
    if (!got?.ok) return null;
    update(l.to, (r) => {
      r.wrote = withNewest(r.wrote, l.from);
      if (l.reply) keepAsk(r, l.id, { from: l.from, subject: l.subject, at: now() });
    });
    keepOnLink(l);
    // A chat that has had no turn is woken by nothing (sessions/service.js): its first turn finds the letter.
    if (got.at !== "turn" && !(Number(deps.archive()?.newestTurnN?.(l.to)) > 0)) return "unstarted";
    return /** @type {"turn" | "sealed" | "queue"} */ (got.at);
  };
  /** How a letter went, in the sender's words. @param {"turn" | "sealed" | "queue" | "unstarted"} at */
  const wentWords = (at) =>
    at === "turn"
      ? "Its agent is at work: the letter reaches it at its next step."
      : at === "sealed"
        ? "Its agent was at rest: Filament wakes it, and it opens the letter when it chooses."
        : at === "queue"
          ? "Its agent was at rest, and its chat takes letters whole: Filament wakes it with the letter."
          : "That chat has had no turn yet: nothing wakes it, and its agent finds the letter once its person first writes there.";

  /** A sub-agent in a letter's words: `sub-agent sa_1 ("Audit")`. @param {AgentSeen} sa */
  const agentWords = (sa) => `sub-agent ${sa.id}${sa.description ? ` ("${sa.description}")` : ""}`;
  /** The agent that launched a sub-agent, as the sub-agent is told of it. */
  const LAUNCHER = "the main agent";
  /** Whether a letter asks for a reply: true, or the words "true". @param {LetterInput} input */
  const replyOf = (input) => input.reply === true || String(input.reply).trim().toLowerCase() === "true";
  /** A letter's or a reply's words past the most a letter holds, said so; else "". @param {string} body @param {string} what */
  const tooLong = (body, what) => (body.length > LETTER_CHARS ? `Not sent: ${what} is ${body.length.toLocaleString("en-US")} characters, past the ${LETTER_CHARS.toLocaleString("en-US")} a letter holds. Say it shorter.` : "");
  /**
   * A letter's or a reply's words as its reader takes them, or why it goes not: an agent's words, with no notice of
   * Filament's in them (core/notices.js `unnoticed`), so none reads as Filament's own in the chat or the run it reaches.
   * @param {unknown} text @param {string} what @returns {{ body: string, error?: undefined } | { error: string }}
   */
  const worded = (text, what) => {
    const body = unnoticed(String(text ?? "").trim());
    if (!body) return { error: `Not sent: ${what} has no text.` };
    const long = tooLong(body, what);
    return long ? { error: long } : { body };
  };
  /**
   * A letter's subject — its first line, which Filament's own lines say — and its words (`worded`), or why it goes not.
   * @param {LetterInput} input @returns {{ subject: string, body: string, error?: undefined } | { error: string }}
   */
  const lettered = (input) => {
    const subject = unnoticed(String(input.subject ?? "").split("\n")[0].trim().slice(0, SUBJECT_CHARS));
    if (!subject) return { error: "Not sent: a letter needs a subject, in one line." };
    const w = worded(input.text, "the letter");
    return w.error !== undefined ? w : { subject, body: w.body };
  };
  /**
   * The chat's agent writes one of its sub-agents that runs: the letter reaches it whole at its next step, as a message
   * does (subagents.js `message`) — sealing would only add a round trip to a run that ends with its report.
   * @param {string} chainId @param {AgentSeen} sa @param {LetterInput} input
   */
  const toAgent = (chainId, sa, input) => {
    if (sa.status !== "running") return { ok: false, text: `Not sent: ${agentWords(sa)} is not running, so nothing reaches it now. To tell it more, follow it up with Filament's agent tool, agent_id "${sa.id}".` };
    // Only one whose report comes to this agent (subagents.js `letterBar`).
    const bar = deps.registry()?.letterBar?.(sa.id) || "";
    if (bar === "weighs") return { ok: false, text: `Not sent: ${agentWords(sa)} weighs the developer's message apart from your work, and what it finds comes to you by itself.` };
    if (bar === "aside") return { ok: false, text: `Not sent: ${agentWords(sa)} is not one you launched — its report goes to the developer.` };
    if (bar === "waits") return { ok: false, text: `Not sent: you wait for ${agentWords(sa)}'s report now.` };
    const w = lettered(input);
    if (w.error !== undefined) return { ok: false, text: w.error };
    const id = newId();
    const reply = replyOf(input);
    const footer = reply
      ? `[Filament: letter ${id}, "${w.subject}", from ${LAUNCHER}. It asks for a reply: once you have one, send it with Filament's envelope tool — answer: "${id}", text: your reply.]`
      : `[Filament: letter ${id}, "${w.subject}", from ${LAUNCHER}. It asks for no reply.]`;
    const m = toRun(chainId, sa, `${w.body}\n\n${footer}`);
    if (!m.ok) return { ok: false, text: `Not sent: ${m.error}.` };
    update(chainId, (r) => {
      r.alone += 1;
      if (reply) keepAsk(r, id, { from: chainId, subject: w.subject, at: now(), for: sa.id });
    });
    log("info", `letters: chat ${chainId}'s agent wrote letter ${id} to its sub-agent ${sa.id}${reply ? ", asking for a reply" : ""}`);
    const waits = reply ? " You asked for a reply: it comes back to you as a letter. Carry on meanwhile; its report still arrives when it finishes." : "";
    return { ok: true, text: `Sent: letter ${id} to ${agentWords(sa)}: ${readsWhen(m, "your letter")}.${waits}`, sent: { id, to: sa.id, title: sa.description || sa.id, subject: w.subject, reply } };
  };
  /**
   * Words into a running sub-agent's run, as its lead's (subagents.js `message`): read whole at its next step.
   * @param {string} chainId @param {AgentSeen} sa @param {string} text
   * @returns {{ ok: true, asking?: string | null, ask?: number | null, lead?: boolean } | { ok: false, error: string }}
   */
  const toRun = (chainId, sa, text) => deps.registry()?.message?.(sa.id, { chainId, text, from: "agent" }) ?? { ok: false, error: "Filament is stopping" };
  /**
   * When a sub-agent reads what went into its run: at its next step, or after the answer its call waits for.
   * @param {{ asking?: string | null, ask?: number | null, lead?: boolean }} m @param {string} what
   */
  const readsWhen = (m, what) =>
    !m.asking
      ? `it reads ${what} whole at its next step, while it works`
      : m.lead
        ? `it waits for your answer to its question (ask ${m.ask}) now — give it with the worker tool's answer and ask — and reads ${what} whole at its next step after that`
        : `it waits for the developer's answer on a ${m.asking} call now, and reads ${what} whole at its next step after that answer`;

  /**
   * A sub-agent writes the agent that launched it: a letter into the chat's running turn, sealed among its envelopes, or
   * kept sealed for it at rest and the chat woken (subagents.js `letter`, via "agent").
   * @param {string} chainId @param {AgentSeen} sa  the writer @param {{ id: string, subject: string, text: string }} l
   */
  const deliverToLead = (chainId, sa, l) => {
    const got = deps.registry()?.letter?.(chainId, { text: l.text, from: sa.id, description: sa.description || sa.id, sender: `your ${agentWords(sa)}`, subject: l.subject, via: "agent", letter: l.id });
    return got?.ok ? /** @type {"turn" | "sealed" | "queue"} */ (got.at) : null;
  };
  /** How a sub-agent's letter went, in its words. @param {"turn" | "sealed" | "queue"} at */
  const wentLeadWords = (at) =>
    at === "turn"
      ? "It is at work: the letter reaches it at its next step, and it opens it when it chooses."
      : at === "sealed"
        ? "It was at rest: Filament wakes it, and it opens the letter when it chooses."
        : "It was at rest, and takes letters whole: Filament wakes it with the letter.";
  /**
   * @param {string} chainId @param {AgentSeen} sa  the writer @param {LetterInput} input
   * @param {boolean} canWait  its call can wait for the reply (the loop's own envelope call)
   */
  const toLead = (chainId, sa, input, canWait) => {
    const w = lettered(input);
    if (w.error !== undefined) return { ok: false, text: w.error };
    const id = newId();
    const reply = replyOf(input);
    const seconds = reply && canWait && Number(input.wait) > 0 ? Math.min(LETTER_WAIT_MOST, Math.ceil(Number(input.wait))) : 0;
    const footer = seconds
      ? `[Filament: letter ${id}, from your ${agentWords(sa)}. It asks for a reply, and waits for it up to ${seconds} s: send it with Filament's envelope tool — answer: "${id}", text: your reply. Past its wait, your reply reaches it whole at its next step.]`
      : reply
        ? `[Filament: letter ${id}, from your ${agentWords(sa)}. It asks for a reply: once you have one, send it with Filament's envelope tool — answer: "${id}", text: your reply. Your reply reaches it whole at its next step, while it works.]`
        : `[Filament: letter ${id}, from your ${agentWords(sa)}. It asks for no reply.]`;
    const at = deliverToLead(chainId, sa, { id, subject: w.subject, text: `${w.body}\n\n${footer}` });
    if (!at) return { ok: false, text: `Not sent: Filament is stopping, and ${LAUNCHER} takes no letter now.` };
    update(chainId, (r) => {
      r.alone += 1;
      if (reply) keepAsk(r, id, { from: chainId, subject: w.subject, at: now(), by: sa.id });
    });
    log("info", `letters: sub-agent ${sa.id} wrote letter ${id} to chat ${chainId}'s agent${seconds ? `, waiting up to ${seconds} s for a reply` : reply ? ", asking for a reply" : ""} (${at})`);
    const lead = LAUNCHER;
    const sent = { id, to: "lead", title: lead, subject: w.subject, reply };
    if (seconds) {
      /** @type {(text: string) => void} */
      let take = () => {};
      /** @type {Promise<string>} */
      const got = new Promise((r) => (take = r));
      waiting.set(id, take);
      /** @type {ReplyWait} */
      const hold = { id, seconds, reply: got, cancel: () => waiting.delete(id) };
      return { ok: true, text: `Sent: letter ${id} to ${lead}. ${wentLeadWords(at)}`, sent, waiting: hold };
    }
    const waits = reply ? " You asked for a reply: it reaches you whole at your next step, and may take a while. Carry on meanwhile — a reply that comes once you have reported reaches you no more." : "";
    return { ok: true, text: `Sent: letter ${id} to ${lead}. ${wentLeadWords(at)}${waits}`, sent };
  };

  /**
   * @param {string} from @param {LetterInput} input @param {string | null} agent  the sub-agent that writes; null for the chat's agent
   * @param {boolean} canWait  its call can wait for the reply
   */
  const letter = (from, input, agent, canWait) => {
    const named = String(input.to ?? "").trim();
    const writer = agent ? agentOf(from, agent) : null;
    if (agent && !writer) return { ok: false, text: `Not sent: ${agent} is no sub-agent of this chat's now.` };
    // A thread of a chat on another machine: "lead", or that chat's id, is that chat, whose letters go to the outbox.
    const there = writer ? null : leadThere(from);
    if (named.toLowerCase() === "lead") {
      if (writer) return toLead(from, writer, input, canWait);
      if (there) return toLeadThere(from, there, input);
      return { ok: false, text: 'Not sent: "lead" is the agent that launched a sub-agent, and you are this chat\'s own agent. Write a sub-agent of yours by its id, or another chat by its id.' };
    }
    if (writer) return { ok: false, text: `Not sent: as ${agentWords(writer)} you write only to the agent that launched you — to: "lead".` };
    const sa = agentOf(from, named);
    if (sa) return toAgent(from, sa, input);
    if (/^sa_[0-9a-f]+$/i.test(named)) return { ok: false, text: `Not sent: this chat has no sub-agent ${named}.` };
    const to = chatNamed(input.to);
    if (!to) return { ok: false, text: "Not sent: `to` names no chat. Give the chat's id, as its tag [title](chat:<id>) carries it." };
    // That chat's id there, which a chat here may hold too: then it names neither, and "lead" names that chat.
    if (there && to === there.chat)
      return chainOf(to) ? { ok: false, text: `Not sent: ${to} is the id of ${leadThereWords(there)} and of a chat here too, so it names neither. Write your lead with to: "lead".` } : toLeadThere(from, there, input);
    if (to === from) return { ok: false, text: "Not sent: that is this chat." };
    const target = chainOf(to);
    if (!target) return { ok: false, text: `Not sent: there is no chat ${to}.` };
    const kept = keptWords(to, target);
    if (kept) return { ok: false, text: kept };
    const w = lettered(input);
    if (w.error !== undefined) return { ok: false, text: w.error };
    const { subject, body } = w;
    const mine = read(from);
    if (!mine.tagged.includes(to) && !mine.wrote.includes(to) && !linked(from, to) && !deps.guides?.(from, to))
      return { ok: false, text: `Not sent: you write only to a chat the developer tagged in this chat, one that wrote to you, the chat your watcher may guide while it is switched on, or a thread linked to it, and ${chatWords(to, target.title)} is none of them. Ask the developer to tag it here with @.` };
    // A thread on another machine, by its stand-in: its lead's letters go there, and nobody else's — that machine signs
    // each as its lead's.
    const far = thereOf(to);
    if (far && deps.archive()?.threadsOf?.(to)?.from !== from) return { ok: false, text: `Not sent: ${farWords(to, target.title, far)} is a thread there, and takes letters from the chat whose agent started it alone.` };
    if (far) return toThreadThere(from, to, target.title, far, w, replyOf(input));
    const id = newId();
    const reply = replyOf(input);
    const footer = reply
      ? `[Filament: letter ${id}, from ${chatWords(from, chainOf(from)?.title || "")}. It asks for a reply: once you have one, send it with Filament's envelope tool — answer: "${id}", text: your reply. Your reply goes back to that chat as a letter.]`
      : `[Filament: letter ${id}, from ${chatWords(from, chainOf(from)?.title || "")}. It asks for no reply.]`;
    const at = deliver({ id, from, to, subject, text: `${body}\n\n${footer}`, body, reply });
    if (!at) return { ok: false, text: `Not sent: Filament is stopping, and ${chatWords(to, target.title)} takes no letter now.` };
    update(from, (r) => {
      r.alone += 1;
    });
    log("info", `letters: chat ${from} wrote ${to} letter ${id}${reply ? ", asking for a reply" : ""} (${at})`);
    const waits = reply ? " You asked for a reply: it comes to you as a letter, sealed like an envelope, and may take a while. Carry on meanwhile; with nothing else to do, end your turn — Filament wakes you with it." : "";
    return { ok: true, text: `Sent: letter ${id} to ${chatWords(to, target.title)}. ${wentWords(at)}${waits}`, sent: { id, to, title: target.title, subject, reply } };
  };

  /**
   * A reply to a letter that asked for one, by its addressee alone — the sub-agent it went to, or the chat's agent for
   * one to it, another chat's among them — back to whoever wrote it.
   * @param {string} from @param {LetterInput} input @param {string | null} agent  the sub-agent that answers; null for the chat's agent
   */
  const answer = (from, input, agent) => {
    const id = String(input.answer ?? "").trim();
    const asked = read(from).asks[id];
    if (!asked || (asked.for || null) !== agent) return { ok: false, text: `Not sent: no letter ${id || "of that id"} waits for your reply. Answer a letter that asked for one, by the id its last line gives.` };
    const w = worded(input.text, "the reply");
    if (w.error !== undefined) return { ok: false, text: w.error };
    const { body } = w;
    const subject = `Re: ${asked.subject}`.slice(0, SUBJECT_CHARS);
    const signed = (/** @type {string} */ by) => `${body}\n\n[Filament: the reply to your letter ${id} ("${asked.subject}"), from ${by}.]`;
    const answered = () =>
      update(from, (r) => {
        delete r.asks[id];
      });
    // A letter written inside the chat: back to its writer — the chat's agent, or the sub-agent while it runs.
    if (asked.from === from) {
      const writer = agent ? agentOf(from, agent) : null;
      if (writer) {
        const at = deliverToLead(from, writer, { id: newId(), subject, text: signed(`your ${agentWords(writer)}`) });
        if (!at) return { ok: false, text: `Not sent: Filament is stopping, and ${LAUNCHER} takes no letter now.` };
        answered();
        log("info", `letters: sub-agent ${agent} answered letter ${id} from chat ${from}'s agent (${at})`);
        return { ok: true, text: `Sent: your reply to letter ${id}, to ${LAUNCHER}. ${wentLeadWords(at)}`, sent: { id, to: "lead", title: LAUNCHER, subject, reply: false } };
      }
      const sa = agent ? null : agentOf(from, asked.by || "");
      if (!sa) return { ok: false, text: `Not sent: the sub-agent that wrote letter ${id} is gone.` };
      // It waits for it in its letter's call: the reply is that call's result.
      const take = waiting.get(id);
      if (take) {
        waiting.delete(id);
        answered();
        take(signed(LAUNCHER));
        log("info", `letters: chat ${from}'s agent answered letter ${id} from its sub-agent ${sa.id}, which waited for it`);
        return { ok: true, text: `Sent: your reply to letter ${id}, to ${agentWords(sa)}: it waited for it, and reads it now.`, sent: { id, to: sa.id, title: sa.description || sa.id, subject, reply: false } };
      }
      if (sa.status !== "running") return { ok: false, text: `Not sent: ${agentWords(sa)} has finished, so nothing reaches it now. To tell it more, follow it up with Filament's agent tool, agent_id "${sa.id}".` };
      const m = toRun(from, sa, signed(LAUNCHER));
      if (!m.ok) return { ok: false, text: `Not sent: ${m.error}.` };
      answered();
      log("info", `letters: chat ${from}'s agent answered letter ${id} from its sub-agent ${sa.id}`);
      return { ok: true, text: `Sent: your reply to letter ${id}, to ${agentWords(sa)}: ${readsWhen(m, "your reply")}.`, sent: { id, to: sa.id, title: sa.description || sa.id, subject, reply: false } };
    }
    // A letter from the chat on another machine whose agent started this thread, which its ask names by `key` — one kept
    // by that chat's id there alone, where no chat here holds that id or the letter is among those taken from there
    // (`fromLead`) —: the reply goes to the outbox, its writer's words alone — that machine signs it.
    const there = agent ? null : leadThere(from);
    if (there && (asked.from === there.key || (asked.from === there.chat && (!chainOf(there.chat) || readMail(from).got.includes(id))))) {
      const back = newId();
      if (!toOutbox(from, { id: back, subject, text: body, reply: false, at: now(), answers: id })) return { ok: false, text: outboxFull(there) };
      answered();
      keep({ id: back, from, to: there.key, subject, body });
      log("info", `letters: chat ${from} answered letter ${id} from its lead on ${there.machine} (outbox)`);
      return { ok: true, text: `Sent: your reply to letter ${id}, to ${leadThereWords(there)}. ${goesThere(there)}`, sent: { id, to: there.chat, title: there.title, subject, reply: false } };
    }
    const target = chainOf(asked.from);
    if (!target) return { ok: false, text: `Not sent: the chat that wrote letter ${id} is gone.` };
    const kept = keptWords(asked.from, target);
    if (kept) return { ok: false, text: kept };
    // A letter of a thread on another machine, by its stand-in: the reply waits on it for that machine, by the id there
    // of the letter it answers, which that machine signs.
    const far = agent ? null : thereOf(asked.from);
    if (far) {
      const no = farRefusal(asked.from, target.title, far);
      if (no) return { ok: false, text: no };
      const there = readThreadMail(asked.from).asks[id];
      if (!there) return { ok: false, text: `Not sent: no letter ${id} of ${farWords(asked.from, target.title, far)} waits for your reply.` };
      const back = newId();
      updateThreadMail(asked.from, (m) => {
        m.out.push({ id: back, subject, text: body, reply: false, answers: there, at: now() });
        delete m.asks[id];
      });
      answered();
      keepOnLink({ id: back, from, to: asked.from, subject, body });
      deps.there?.queued(asked.from);
      log("info", `letters: chat ${from} answered letter ${id} of its thread ${asked.from} on ${far.machine} (held for it)`);
      return { ok: true, text: `Sent: your reply to letter ${id}, to ${farWords(asked.from, target.title, far)}. ${goesFar(asked.from, far)}`, sent: { id, to: asked.from, title: target.title, subject, reply: false } };
    }
    const at = deliver({ id: newId(), from, to: asked.from, subject, text: signed(chatWords(from, chainOf(from)?.title || "")), body, reply: false });
    if (!at) return { ok: false, text: `Not sent: Filament is stopping, and ${chatWords(asked.from, target.title)} takes no letter now.` };
    answered();
    log("info", `letters: chat ${from} answered letter ${id} to ${asked.from} (${at})`);
    return { ok: true, text: `Sent: your reply to letter ${id}, to ${chatWords(asked.from, target.title)}. ${wentWords(at)}`, sent: { id, to: asked.from, title: target.title, subject, reply: false } };
  };

  return {
    /**
     * A message of the person's reached their chat — one that begins a turn, or one steered into a turn that runs: the
     * chats it tags are the agent's to write to, and its letters since they last wrote start again from none — as do
     * the threads started on its count and the guidance its watchers sent it.
     * @param {string} chainId @param {unknown} typed
     */
    heard(chainId, typed) {
      const tags = chatsTagged(typed).filter((id) => id !== chainId);
      const r = read(chainId);
      // The threads its agent started work for this chat, where the person is: their letters count from none again too —
      // a thread on another machine's there, the word owed it until its follower says it (`threadOut`).
      for (const id of deps.archive()?.threadsOf?.(chainId)?.started || []) {
        if (read(id).alone > 0)
          update(id, (x) => {
            x.alone = 0;
          });
        if (thereOf(id)) {
          updateThreadMail(id, (m) => {
            m.heard = now();
          });
          deps.there?.queued(id);
        }
      }
      if (!tags.length && r.alone === 0 && r.threads === 0 && r.guides === 0) return;
      update(chainId, (x) => {
        for (const id of tags) x.tagged = withNewest(x.tagged, id);
        x.alone = 0;
        x.threads = 0;
        x.guides = 0;
      });
    },
    /** The threads started on a chat's count since its person last wrote in it (`LetterRecord.threads`). @param {string} chainId */
    threadsAlone: (chainId) => read(chainId).threads,
    /**
     * A thread started on a chat's count, by its agent or a thread of it nobody wrote in, counted until its person
     * writes again — where fewer than `most` were since they last did: looked at and counted in one step, so starts that
     * run side by side take a slot each and none past the last. False where none is left: nothing is counted.
     * @param {string} chainId @param {number} most
     */
    threadStarted(chainId, most) {
      let took = false;
      update(chainId, (x) => {
        if (x.threads >= most) return;
        x.threads += 1;
        took = true;
      });
      return took;
    },
    /** A thread counted that did not start after all (app/threads.js): its slot is given back. @param {string} chainId */
    threadDropped(chainId) {
      if (read(chainId).threads > 0)
        update(chainId, (x) => {
          x.threads -= 1;
        });
    },
    /** The guidance a chat's watchers sent it since its person last wrote in it. @param {string} chainId */
    guidesAlone: (chainId) => read(chainId).guides,
    /**
     * A watcher's guidance sent to a chat, counted until its person writes there again — where fewer than `most` were
     * sent since they last did, whoever sent them: looked at and counted in one step, as a thread's start is. False
     * where none is left: nothing is counted.
     * @param {string} chainId @param {number} most
     */
    guideSent(chainId, most) {
      let took = false;
      update(chainId, (x) => {
        if (x.guides >= most) return;
        x.guides += 1;
        took = true;
      });
      return took;
    },
    /** A guidance counted that did not go after all (app/watchers/guidance.js): its slot is given back. @param {string} chainId */
    guideDropped(chainId) {
      if (read(chainId).guides > 0)
        update(chainId, (x) => {
          x.guides -= 1;
        });
    },
    /**
     * The envelope tool's letter, or its answer to one: sent, or refused in words. `waits`: the call can wait for the
     * reply — a sub-agent's own envelope call, whose letter's `wait` then gives `waiting`, which its caller ends.
     * @param {string} from  the writing chat @param {LetterInput} input
     * @param {{ agent?: string | null, waits?: boolean }} [o]  `agent`: the sub-agent of the chat that writes; none for the chat's agent
     * @returns {{ ok: boolean, text: string, sent?: { id: string, to: string, title: string, subject: string, reply: boolean }, waiting?: ReplyWait }}
     */
    send(from, input, { agent = null, waits = false } = {}) {
      const by = agent ? String(agent) : null;
      return input.answer != null && String(input.answer).trim() ? answer(from, input, by) : letter(from, input, by, waits === true);
    },
    /**
     * Filament's own word from a thread to the chat whose agent started it — a thread on another machine that did not
     * start, is out of reach, had a letter refused there, or whose work came back apart (app/remote-threads.js) —,
     * delivered only to its linked lead, waking it where it rests. Notices request no reply and do not count as agent letters.
     * @param {string} from @param {{ to: string, subject: string, text: string }} l
     * @returns {{ ok: boolean, text: string }}
     */
    notice(from, { to, subject, text }) {
      if (deps.archive()?.threadsOf?.(from)?.from !== to) return { ok: false, text: `Not sent: ${to} is not the chat whose agent started ${from}.` };
      const target = chainOf(to);
      if (!target) return { ok: false, text: `Not sent: there is no chat ${to}.` };
      const kept = keptWords(to, target);
      if (kept) return { ok: false, text: kept };
      const id = newId();
      const cut = unnoticed(String(subject).split("\n")[0].trim().slice(0, SUBJECT_CHARS));
      const at = deliver({ id, from, to, subject: cut, text: `${text}\n\n[Filament: letter ${id}, from ${chatWords(from, chainOf(from)?.title || "")}. It asks for no reply.]`, body: text, reply: false });
      if (!at) return { ok: false, text: `Not sent: Filament is stopping, and ${chatWords(to, target.title)} takes no letter now.` };
      log("info", `letters: Filament told chat ${to} of its thread ${from} in letter ${id} (${at})`);
      return { ok: true, text: `Sent: letter ${id} to ${chatWords(to, target.title)}. ${wentWords(at)}` };
    },

    /**
     * A letter from the chat on another machine whose agent started this thread (POST /sessions/:id/letters, from that
     * machine's agents): delivered as another chat's letter is, waking the thread where it rests, that machine's words
     * fenced as its own (remote-agents.js `fencedThere`) and signed here — its id and whose it is, and whether it asks for
     * a reply, which then goes back through the outbox (`answer`). `answers`: the thread's letter there it replies to, one
     * that asked for a reply. A letter of an id taken already goes no second time (`again`). A refusal of the letter
     * itself, not of the chat — a field it lacks, a reply to no letter that waits for one — says so (`letter`).
     * @param {string} chainId
     * @param {{ id?: unknown, subject?: unknown, text?: unknown, reply?: unknown, answers?: unknown }} l
     * @returns {{ ok: true, at: "turn" | "sealed" | "queue" | "unstarted" | null, again?: true } | { ok: false, status: number, error: string, letter?: true }}
     */
    fromLead(chainId, l) {
      const lead = leadThere(chainId);
      if (!lead) return { ok: false, status: 409, error: "this chat is no thread of a chat on another machine: it takes no letter from one" };
      /** @param {number} status @param {string} error @returns {{ ok: false, status: number, error: string, letter: true }} */
      const no = (status, error) => ({ ok: false, status, error, letter: true });
      const id = String(l.id ?? "");
      if (!LETTER_ID.test(id)) return no(400, "id is the letter's id: lt_ and its hex");
      const subject = typeof l.subject === "string" ? l.subject.trim() : "";
      if (!subject || subject.includes("\n") || subject.length > SUBJECT_CHARS) return no(400, `subject is the letter's subject, on one line, ${SUBJECT_CHARS} characters at most`);
      const body = typeof l.text === "string" ? l.text.trim() : "";
      if (!body) return no(400, "text is the letter's words: it has none");
      const long = tooLong(body, "the letter");
      if (long) return no(400, long);
      if (l.reply != null && typeof l.reply !== "boolean") return no(400, "reply is whether the letter asks for one: true or false");
      const mail = readMail(chainId);
      if (mail.got.includes(id)) return { ok: true, at: null, again: true };
      const answers = l.answers == null ? null : String(l.answers);
      const asked = answers ? mail.asked.find((a) => a.id === answers) : null;
      if (answers && !asked) return no(409, `no letter ${answers} of this thread's waits for a reply`);
      const reply = l.reply === true && !asked;
      const footer = asked
        ? `[Filament: the reply to your letter ${answers} ("${asked.subject}"), from ${leadThereWords(lead)}.]`
        : reply
          ? `[Filament: letter ${id}, from ${leadThereWords(lead)}, whose agent started this thread. It asks for a reply: once you have one, send it with Filament's envelope tool — answer: "${id}", text: your reply. Your reply goes back to that chat as a letter.]`
          : `[Filament: letter ${id}, from ${leadThereWords(lead)}, whose agent started this thread. It asks for no reply.]`;
      // Its writer named by `key` as it goes and as its reply waits, never by its chat's id there, which a chat here may
      // hold too: no reply of the thread's to a chat here goes there, nor one to that machine here (`answer`).
      const got = deps.registry()?.letter?.(chainId, { text: `${fencedThere(lead.machine, body)}\n\n${footer}`, from: lead.key, description: lead.title || "a chat", sender: leadThereWords(lead), subject: wordsThere(subject, SUBJECT_CHARS), letter: id });
      if (!got?.ok) return { ok: false, status: 503, error: "Filament is stopping: send the letter again once it is back" };
      if (reply)
        update(chainId, (r) => {
          keepAsk(r, id, { from: lead.key, subject, at: now() });
        });
      updateMail(chainId, (m) => {
        m.got = withNewest(m.got, id);
        if (asked) m.asked = m.asked.filter((a) => a.id !== answers);
      });
      // Kept under its id and the device it came by: an id that machine gave never takes the place of one given here,
      // nor does its chat's id stand for a chat here (`key`).
      keep({ id: `${id}@${lead.device}`, from: lead.key, to: chainId, subject, body });
      log("info", `letters: chat ${chainId} took letter ${id} from its lead on ${lead.machine}${asked ? `, the reply to its ${answers}` : reply ? ", asking for a reply" : ""} (${got.at})`);
      const at = got.at !== "turn" && !(Number(deps.archive()?.newestTurnN?.(chainId)) > 0) ? "unstarted" : /** @type {"turn" | "sealed" | "queue"} */ (got.at);
      return { ok: true, at };
    },
    /**
     * A letter of a thread on another machine, as its follower here took it from that machine's outbox
     * (app/remote-threads.js): delivered to the chat whose agent started it — the lead the stand-in's link names here,
     * never a chat that machine names — as a letter of the stand-in's, waking the lead where it rests. That machine's words
     * are fenced as its own (remote-agents.js `fencedThere`) and Filament's line under them is written here: the letter's
     * id here, and whether it asks for a reply, kept with its id there (`asks`). `answers`: the lead's letter there it
     * replies to (`asked`); one the stand-in knows no such letter of goes as a letter that asks nothing. A letter of an id
     * there taken already goes no second time. → how it went: `at` null where it went before, or its thread has no lead
     * here now (taken all the same); null where the lead takes no letter now (Filament stopping), to be read again.
     * @param {string} standIn
     * @param {{ id: string, subject: string, text: string, reply: boolean, answers?: string | null, machine: string }} l
     * @returns {{ at: "turn" | "sealed" | "queue" | "unstarted" | null } | null}
     */
    fromThread(standIn, l) {
      const mail = readThreadMail(standIn);
      if (mail.got.includes(l.id)) return { at: null };
      const lead = deps.archive()?.threadsOf?.(standIn)?.from || null;
      if (!lead || !chainOf(lead)) {
        updateThreadMail(standIn, (m) => {
          m.got = withNewest(m.got, l.id);
        });
        log("info", `letters: letter ${l.id} of thread ${standIn} on ${l.machine} has no lead here to go to`);
        return { at: null };
      }
      const asked = l.answers ? (mail.asked.find((a) => a.id === l.answers) ?? null) : null;
      const reply = l.reply && !asked;
      const id = newId();
      const subject = wordsThere(l.subject, SUBJECT_CHARS).trim() || "(no subject)";
      const from = `${chatWords(standIn, chainOf(standIn)?.title || "")} on ${l.machine}`;
      const footer = asked
        ? `[Filament: the reply to your letter ${asked.id} ("${asked.subject}"), from ${from}, your thread there.]`
        : reply
          ? `[Filament: letter ${id}, from ${from}, the thread your agent started there. It asks for a reply: once you have one, send it with Filament's envelope tool — answer: "${id}", text: your reply. Your reply goes back to that thread as a letter.]`
          : `[Filament: letter ${id}, from ${from}, the thread your agent started there. It asks for no reply.]`;
      const at = deliver({ id, from: standIn, to: lead, subject, text: `${fencedThere(l.machine, l.text)}\n\n${footer}`, body: l.text, reply, sender: from });
      if (!at) return null;
      updateThreadMail(standIn, (m) => {
        m.got = withNewest(m.got, l.id);
        if (reply) m.asks = Object.fromEntries([...Object.entries(m.asks), [id, l.id]].slice(-KEPT));
        if (asked) m.asked = m.asked.filter((a) => a.id !== asked.id);
      });
      log("info", `letters: thread ${standIn} on ${l.machine} wrote its lead ${lead} letter ${id} (${l.id} there)${asked ? `, the reply to its ${asked.id}` : reply ? ", asking for a reply" : ""} (${at})`);
      return { at };
    },
    /**
     * What waits on a thread's stand-in to go to that thread's machine, as its follower sends it (app/remote-threads.js):
     * its lead's letters and replies in order (`out`), and when the person last wrote in the lead, owed there (`heard`, 0
     * for nothing owed). @param {string} standIn @returns {{ out: OutThere[], heard: number }}
     */
    threadOut(standIn) {
      const m = readThreadMail(standIn);
      return { out: m.out, heard: m.heard };
    },
    /**
     * What went to a thread's machine, or was refused there for itself, leaves its stand-in (`threadOut`): a letter by
     * its id; the person's word said there as at `heard`, owed no more unless they wrote since.
     * @param {string} standIn @param {{ id?: string | null, heard?: number }} o
     */
    threadSent(standIn, { id = null, heard = 0 }) {
      updateThreadMail(standIn, (m) => {
        if (id) m.out = m.out.filter((l) => l.id !== id);
        if (heard && m.heard <= heard) m.heard = 0;
      });
    },
    /**
     * The person wrote in the chat on another machine whose agent started this thread: the thread's letters count from
     * none again, as a local thread's do when its starter's person writes (`heard`). False for a chat that is no such
     * thread. @param {string} chainId
     */
    leadHeard(chainId) {
      if (!leadThere(chainId)) return false;
      if (read(chainId).alone > 0)
        update(chainId, (x) => {
          x.alone = 0;
        });
      return true;
    },
    /**
     * The thread's first reply, owed to the chat on another machine whose agent started it (app/threads.js): into the
     * outbox once, as a letter of the thread's counted as none of its letters. True where it is there, now or before;
     * false where it is no such thread or the outbox is full. @param {string} chainId @param {{ subject: string, text: string }} l
     */
    firstReply(chainId, { subject, text }) {
      const lead = leadThere(chainId);
      if (!lead) return false;
      const id = newId();
      const cut = subject.slice(0, SUBJECT_CHARS);
      const n = toOutbox(chainId, { id, subject: cut, text, reply: false, at: now(), first: true });
      if (n > 0) {
        keep({ id, from: chainId, to: lead.key, subject: cut, body: text });
        log("info", `letters: chat ${chainId}'s first reply went to its lead on ${lead.machine} (outbox)`);
      }
      return n !== 0;
    },
    /**
     * A thread's letters to the chat on another machine whose agent started it, past `after`, as that machine reads
     * them (GET /sessions/:id/letters): `after` is what it took, and those leave the outbox. Null for a chat that is no
     * such thread. `next`: the number the next letter takes.
     * @param {string} chainId @param {number} after
     * @returns {{ letters: OutLetter[], next: number } | null}
     */
    outbox(chainId, after) {
      if (!leadThere(chainId)) return null;
      const m = readMail(chainId);
      if (m.out.some((l) => l.n <= after))
        updateMail(chainId, (x) => {
          x.out = x.out.filter((l) => l.n > after);
        });
      return { letters: m.out.filter((l) => l.n > after), next: m.next };
    },
    /**
     * Something of the chat's moved — a turn of it took or let go of it, its work stretch moved, it was archived or
     * brought back (server.js) —: the reads of its outbox that wait are woken, so a read waiting for a thread's state to
     * move answers (GET /sessions/:id/letters `seen`). Nothing for a chat no read waits on. @param {string} chainId
     */
    stir(chainId) {
      for (const wake of outWaits.get(String(chainId)) || []) wake();
    },
    /**
     * Wait until a letter past `after` is in the thread's outbox, `ms` pass, `signal` aborts or the chat is stirred
     * (`stir`) — what a read of another machine's waits on, up to OUTBOX_WAIT_MOST seconds.
     * @param {string} chainId @param {number} after @param {number} ms @param {AbortSignal | null} [signal]
     * @returns {Promise<void>}
     */
    outboxWait(chainId, after, ms, signal = null) {
      if (readMail(chainId).out.some((l) => l.n > after) || signal?.aborted || ms <= 0) return Promise.resolve();
      return new Promise((resolve) => {
        const waits = outWaits.get(chainId) || new Set();
        outWaits.set(chainId, waits);
        const done = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", done);
          waits.delete(done);
          if (!waits.size) outWaits.delete(chainId);
          resolve();
        };
        const timer = setTimeout(done, Math.min(ms, OUTBOX_WAIT_MOST * 1000));
        timer.unref?.();
        signal?.addEventListener("abort", done, { once: true });
        waits.add(done);
      });
    },
  };
}
