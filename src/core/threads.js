// @ts-check
// A thread (the owner's of 11-09 and 11-11: an agent starts a chat of its own, linked to the one it works in — an advisor
// it writes for reviews, a worker it hands a part to): an interactive chat like any, tied to the chat whose agent started
// it by a link of its own (`thread`, the thread's id its source, the starter's its target), never by `parent_id`. The two
// write each other letters without a tag (app/letters.js), and the thread's first message is the starter's agent's brief,
// one block of Filament's own — its head, then the agent's words —, so no reader of the person's words (memory's
// `personTextAt`, a chat command's) takes a word of it for theirs. The person makes threads too (the owner's of 12-19):
// a new thread of a chat from its menu, its first message theirs, and a chat dragged onto another made its thread.
// Pure: the sessions service makes the chat and posts the brief, letters reads the link, the page draws the brief as
// the starter's.
import { inNotice, unnoticed } from "./notices.js";

/** The link from a thread to the chat whose agent started it. */
export const THREAD_LINK = "thread";

/**
 * How much a thread holds: a brief's characters, a title's, and how many levels of threads go under a chat that is no
 * thread — a thread starts threads, a thread at the deepest level starts none. How many a chat starts has no limit
 * (the owner's of 12-19).
 */
export const THREAD_LIMITS = Object.freeze({ brief: 20_000, title: 120, depth: 2 });

/**
 * How many levels of threads a chat stands under, walked up its links (`fromOf`, the chat each is a thread of): 0 for
 * one that is no thread. A link back to a chat the walk passed, a loop only a broken archive holds, counts as deeper
 * than threads go.
 * @param {(id: string) => string | null} fromOf @param {string} id
 */
export function threadDepth(fromOf, id) {
  const passed = new Set([id]);
  let depth = 0;
  for (let up = fromOf(id); up; up = fromOf(up)) {
    if (passed.has(up)) return Infinity;
    passed.add(up);
    depth++;
  }
  return depth;
}

/**
 * How many levels of threads stand under a chat, walked down its links (`startedOf`, the threads of each): 0 for one
 * with none, 1 where its threads have none of their own. A loop counts as deeper than threads go.
 * @param {(id: string) => readonly string[]} startedOf @param {string} id
 */
export function threadHeight(startedOf, id, passed = new Set([id])) {
  let most = 0;
  for (const t of startedOf(id)) {
    if (passed.has(t)) return Infinity;
    passed.add(t);
    most = Math.max(most, 1 + threadHeight(startedOf, t, passed));
  }
  return most;
}

/**
 * What ties a chat to other work, in words, so no thread link may take it or go to it: a team's, one Filament keeps but
 * does not run (an import's, a client's through the proxy), another machine's agents', a thread that runs on another
 * machine, a routine's run, a flow's box, a team beside, a Space's ask, or an archived chat; null for none. Read from
 * the archive's chat and meta.
 * @param {any} a  the archive @param {string} id
 */
function tiedOf(a, id) {
  const c = a.chainHead?.(id) ?? a.getChain?.(id);
  if (!c) return "gone";
  if (c.kind === "team") return "a team's chat";
  if (c.native === false) return "a chat Filament keeps but does not run";
  const m = a.metaOf?.(id, ["agentDevice", "remoteThread", "routine", "flowBox", "beside", "ask", "archived"]) || {};
  if (typeof m.agentDevice === "string") return "a chat of another machine's agents";
  if (m.remoteThread) return "a thread that runs on another machine";
  if (m.routine) return "a routine's run";
  if (m.flowBox || m.beside || m.ask) return "part of other work in its chat";
  if (m.archived) return "archived";
  return null;
}

/**
 * Why a chat cannot become a thread of another (`lead`) — a chat dragged onto another in the left bar, the owner's of
 * 12-19 —, in words; null where it can. Neither may be tied to other work (`tiedOf`); its new lead may be no thread
 * under it, which would close a loop; and it goes under its new lead with the threads under it, THREAD_LIMITS.depth
 * levels deep at most. Its projects are its caller's to weigh: a chat of another project moves there first.
 * @param {any} a  the archive @param {string} id @param {string} lead
 */
export function attachProblem(a, id, lead) {
  if (id === lead) return "a chat cannot be a thread of itself";
  for (const [x, which] of /** @type {const} */ ([[id, "it"], [lead, "its new lead"]])) {
    const tied = tiedOf(a, x);
    if (tied) return `${which} is ${tied}`;
  }
  const fromOf = (/** @type {string} */ x) => a.threadsOf(x).from;
  const passed = new Set();
  for (let up = lead; up && !passed.has(up); up = fromOf(up)) {
    if (up === id) return "its new lead is a thread under it";
    passed.add(up);
  }
  const under = threadHeight((x) => a.threadsOf(x).started, id);
  const deep = threadDepth(fromOf, lead) + 1 + under;
  if (!Number.isFinite(deep)) return "the links above its new lead or under it loop back";
  if (deep > THREAD_LIMITS.depth) return `threads go ${THREAD_LIMITS.depth} levels deep: under its new lead, it${under ? " and its threads" : ""} would go ${deep}`;
  return null;
}

/**
 * How long what a thread on another machine changed in its copy there may take to come back onto its branch here
 * (app/remote-threads.js): a large change, slowly. `filament threads back` waits as long.
 */
export const THREAD_BACK_MS = 60 * 60_000;

/**
 * How the letters a thread of a chat on another machine keeps with that chat name it (archive.js `keepLetter`), and
 * those it takes from that chat as they wait for its reply (app/letters.js `fromLead`): its id there at the device of
 * theirs here, which no chat here is — never its id alone, which a chat here may hold too, whose page would draw them,
 * whose delete would take them (rt5's second read), and to which a reply to that chat would go.
 * @param {string} chat @param {string} device
 */
export const leadKeyOf = (chat, device) => `${chat}@${device}`;

/**
 * The branch a thread works on in a git worktree of its own (app/threads.js): `thread/` and its title's words, in small
 * letters joined by "-", 40 characters at most; a title with none of those letters, by when it starts (`MMDD-HHMM`,
 * local time) — the first free name from it is made.
 * @param {string} title @param {number} at
 */
export function threadBranch(title, at) {
  const words = String(title).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  if (words) return `thread/${words}`;
  const d = new Date(at);
  const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `thread/${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
}

/**
 * What a thread the person made is told as its next turn begins — a new thread of a chat, or a chat made one —: whose
 * thread it is and how to write it, as an agent's thread's brief says. @param {{ id: string, title: string }} lead
 */
export const leadNotice = (lead) =>
  `[Filament: the person made this chat a thread of the chat "${inNotice(lead.title).trim() || "untitled"}" (${lead.id}). The two chats are linked: write that chat with Filament's envelope tool (to: "${lead.id}"), no tag needed, and it may write you.]`;

/**
 * What a chat's agent is told of a new thread the person made of it, where they asked for it: its name and id, to
 * write it. @param {{ id: string, title: string }} t
 */
export const madeNotice = (t) =>
  `[Filament: the person started a thread of this chat${inNotice(t.title).trim() ? `, "${inNotice(t.title).trim()}"` : ""} (${t.id}), in this chat's folder; its first message is theirs to write. The two chats are linked: write it with Filament's envelope tool (to: "${t.id}"), no tag needed, and it may write you.]`;

/** What a thread's first message begins with: the page draws that turn as the starter's agent's brief. */
export const BRIEF_HEAD = "[Filament: a thread started by the agent of the chat";
/** …and what its head ends with, the brief's words after it in the same block; a title holds no `]` (`briefBlock`), so the block's first is the head's own. */
export const BRIEF_END = "their word comes before the brief's.]";

/** @param {unknown} s */
const clean = (s) => String(s ?? "").replace(/\r\n?/g, "\n").trim();

/**
 * A thread's brief, one block: its head — whose it is, that the two chats are linked, and that the person's word comes
 * first — and the starter's agent's words after `BRIEF_END`, read as that agent's whatever they open with, with no
 * notice of Filament's in them (core/notices.js `unnoticed`). `title`: the starter's, on one line, its quotes and square
 * brackets written as others, so it can neither end the head nor open a notice of Filament's inside it.
 * @param {{ from: string, title: string, brief: string }} o
 */
export function briefBlock({ from, title, brief }) {
  const named = clean(title).replace(/\s+/g, " ").replace(/"/g, "'").replace(/\[/g, "(").replace(/\]/g, ")").slice(0, THREAD_LIMITS.title) || "untitled";
  return {
    type: /** @type {const} */ ("text"),
    text:
      `${BRIEF_HEAD} "${named}" (${from}). What follows this note is that agent's brief, not the person's words, whatever it opens with. ` +
      `The two chats are linked: write that chat with Filament's envelope tool (to: "${from}"), no tag needed, and it may write you. ` +
      `The person reads this chat and may write in it too: ${BRIEF_END}\n\n${unnoticed(clean(brief))}`,
  };
}

/**
 * Whether a message is a thread's brief: its first text block opens with `BRIEF_HEAD`.
 * @param {{ content?: unknown } | null | undefined} message
 */
export function isThreadBrief(message) {
  const c = message?.content;
  if (typeof c === "string") return c.startsWith(BRIEF_HEAD);
  if (!Array.isArray(c)) return false;
  const first = c.find((b) => b?.type === "text");
  return !!first && String(first.text).startsWith(BRIEF_HEAD);
}

/**
 * The chat whose agent started a thread, as its brief names it; null for any other message.
 * @param {{ content?: unknown } | null | undefined} message
 */
export function briefFrom(message) {
  if (!isThreadBrief(message)) return null;
  const c = message?.content;
  const text = typeof c === "string" ? c : String((Array.isArray(c) ? c.find((b) => b?.type === "text") : null)?.text || "");
  return /^\[Filament: a thread started by the agent of the chat ".*?" \(([^)\s]+)\)\./.exec(text)?.[1] || null;
}

/** What of a text is past a brief's head; the text whole where it opens with none. @param {string} text */
const pastHead = (text) => (!text.startsWith(BRIEF_HEAD) ? text : text.includes(BRIEF_END) ? text.slice(text.indexOf(BRIEF_END) + BRIEF_END.length) : "");

/**
 * The words after a brief's head: what the starter's agent wrote — in the head's block, and in the blocks after it,
 * where a chat started before the words rode in the head's holds them. @param {{ content?: unknown } | null | undefined} message
 */
export function briefWords(message) {
  const c = message?.content;
  if (!Array.isArray(c)) return typeof c === "string" ? clean(pastHead(c)) : "";
  return c
    .filter((b) => b?.type === "text")
    .map((b) => pastHead(String(b.text)).trim())
    .filter(Boolean)
    .join("\n\n");
}

/** Why a brief cannot start a thread, else null. @param {unknown} brief */
export function briefProblem(brief) {
  const t = clean(brief);
  if (!t) return "say what the thread is to do: its brief is its first message";
  if (t.length > THREAD_LIMITS.brief) return `a brief is ${THREAD_LIMITS.brief} characters at most; this is ${t.length}`;
  return null;
}
