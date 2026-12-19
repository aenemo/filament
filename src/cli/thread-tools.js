// @ts-check
// `filament threads …` (the owner's of 12-02: everything new in Filament is reached from the CLI too): a chat's threads
// and its lead, each with what it does now (one on another machine with that machine, and whether it answers); a
// thread started as the chat's agent starts one with its thread tool, every field the tool takes, through the route
// that holds the tool's checks (http/admin/sessions.js POST /sessions/:id/threads): the chat's switch for the tool and
// how deep threads go; an empty thread of the person's own (`new`, the chat menu's New child thread…). No turn runs to ask the person, so their yes comes on
// the command line: --yes for a folder that is not the chat's own, where the chat's mode and rules would ask (they run
// it unasked or refuse it as they would its agent's write there), --copy for a project's first copy to another machine;
// each is the person's press while the desktop app runs here, as the card's Allow and Run on's send are. The chat's
// letters with its threads and its lead are read too (`letters`); a letter is written by a chat's agent, with its
// envelope tool. A thread on another machine's work is brought onto its branch here on the person's word too (`back`),
// as each of its turns there ending brings it.
import { stripVTControlCharacters } from "node:util";
import { THREAD_BACK_MS } from "../core/threads.js";
import { CliError, EXIT } from "./client.js";
import { flagValue } from "./flows.js";
import { need } from "./library.js";

export const THREADS_USAGE = "threads [list] <chat> | threads new <chat> [--title <t>] [--tell] | threads start <chat> --brief <words> [--title <t>] [--as <orchestrator or agent>] [--model <m>] [--provider <p>] [--effort <level>] [--folder <path>] [--on-machine <name>] [--notify] [--yes] [--copy] | threads letters <chat> | threads back <thread> | threads request-view <stand-in> | threads view <stand-in> [--before <turn>] | threads views | threads allow-view <id> | threads end-view <id>";

const enc = encodeURIComponent;
/** What a thread does now, in words: one on another machine as its follower here last read it. */
const STATE_WORDS = /** @type {Record<string, string>} */ ({ asks: "waits on you", works: "at work", rests: "rests", away: "its machine does not answer now", ended: "out of reach", archived: "archived" });
/** How many of the files a bring back left with conflict markers, or kept off the branch, its line names: the rest are counted. */
const BACK_SAID = 8;
/** How long a bring back may take: its transfer at most (core/threads.js), and the redo on the branch after it. */
const BACK_WAIT_MS = THREAD_BACK_MS + 5 * 60_000;
/**
 * The start's flags that take words, by the thread tool's field each fills: `--on-machine` its machine, as `--machine`
 * names the Filament a command talks to (commands.js `ready`).
 */
const WORD_FLAGS = /** @type {const} */ ([["title", "title"], ["as", "as"], ["model", "model"], ["provider", "provider"], ["effort", "effort"], ["folder", "folder"], ["on-machine", "machine"]]);

/** A chat in a line's words: its title and id. @param {{ id: string, title?: string }} c */
const chatWords = (c) => `${c.title ? `"${c.title}" ` : ""}(${c.id})`;

/**
 * One thread's line: its id, title, state, where it runs, its branch, and for one on another machine why its work last
 * did not come back. @param {any} t
 */
const threadLine = (t) => {
  const r = t.remote;
  const why = r?.why && (r.state === "away" || r.state === "ended") ? ` (${r.why})` : "";
  const where = r ? ` · on ${r.machine?.name || "another machine"}` : "";
  const back = r?.back ? ` · its work did not come back: ${r.back}` : "";
  return `- ${t.id}  ${t.title || "(untitled)"}  ${STATE_WORDS[t.state] || t.state}${why}${where}${t.branch ? ` · branch ${t.branch}` : ""}${back}${t.archived && t.state !== "archived" ? " · archived" : ""}`;
};

/** Paths said, the first BACK_SAID of them, the rest counted. @param {string[]} paths */
const pathsSaid = (paths) => `${paths.slice(0, BACK_SAID).join(", ")}${paths.length > BACK_SAID ? `, and ${paths.length - BACK_SAID} more` : ""}`;

/**
 * What a bring back came to, in a line: nothing new, or onto its branch, with the files left with git's conflict
 * markers and those kept off it. @param {string} chat @param {any} said
 */
const backLine = (chat, said) => {
  const tip = String(said.tip || "").slice(0, 10);
  const branch = said.branch ? `its branch ${said.branch}` : "its branch";
  if (Array.isArray(said.tips) && said.tips.length) {
    const commits = said.tips.map((/** @type {any} */ t) => `${t.prefix} @ ${String(t.tip).slice(0, 10)}`);
    const result = said.moved ? `Thread ${chat} updated ${branch}.` : `No new commits on ${branch} for thread ${chat}.`;
    const warnings = [];
    if (said.marked?.length) warnings.push("Review conflict markers in " + pathsSaid(said.marked) + ".");
    if (said.left?.length) warnings.push("Files left out include " + pathsSaid(said.left.map((/** @type {any} */ l) => `${l.path} (${l.why})`)) + ".");
    return [result, ...commits, ...warnings].join("\n");
  }
  if (!said.moved) return `Nothing new came from thread ${chat}: ${branch} stands at ${tip}.`;
  const marked = Array.isArray(said.marked) && said.marked.length ? `; git's conflict markers in ${pathsSaid(said.marked)}` : "";
  const left = Array.isArray(said.left) && said.left.length ? `; ${said.left.length === 1 ? "1 file stays" : `${said.left.length} files stay`} off it: ${pathsSaid(said.left.map((/** @type {any} */ l) => `${l.path} (${l.why})`))}` : "";
  return `What thread ${chat} changed there came onto ${branch} here, now at ${tip}${marked}${left}. Look at it before you merge it.`;
};

/** A letter's line: when, which way, with whom, its subject and its first words. @param {any} l */
const letterLine = (l) => {
  const first = String(l.text || "").split("\n")[0].slice(0, 100);
  const other = `${l.with?.title ? `"${l.with.title}" ` : ""}(${l.with?.id})${l.with?.machine ? ` on ${l.with.machine}` : ""}`;
  return `${new Date(Number(l.at) || 0).toISOString().slice(0, 16).replace("T", " ")}  ${l.way === "in" ? "from" : "to"} ${other}  ${l.subject}${first ? `: ${first}` : ""}`;
};

/** A start's input from its flags, each checked. @param {any} r */
const startInput = (r) => {
  const brief = flagValue(r.flags, "brief");
  if (!brief.trim()) throw new CliError("--brief takes the thread's first message: its role, its task, who leads, what it sends back and when", EXIT.usage);
  /** @type {Record<string, unknown>} */
  const input = { brief };
  for (const [flag, field] of WORD_FLAGS) {
    if (!(flag in r.flags)) continue;
    const v = flagValue(r.flags, flag);
    if (!v) throw new CliError(`--${flag} takes a value`, EXIT.usage);
    input[field] = v;
  }
  for (const k of ["notify", "yes", "copy"]) if (r.flags[k] === true) input[k] = true;
  return input;
};

/**
 * Where the person's yes comes from while the desktop app runs here: its press alone, which no program here holds.
 * @param {string} what  the yes, as the line names it
 */
const pressWords = (what) => `While the desktop app runs on this computer, ${what} goes on the person's press alone: ask for the thread in the chat, whose card asks them, or start it from a device paired with full control.`;

/** A start that waits on the person's yes, said with the flag that gives it. @param {any} body */
const yesWords = (body) => {
  if (body?.yes === "folder") return `${body.fresh ? "A new project folder" : "Another folder than the chat's own"}, ${body.folder}, takes your yes: run it again with --yes to start the thread there. ${pressWords("a yes for it")}`;
  const c = body?.copy || {};
  const mb = (Number(c.bytes) || 0) / 1048576;
  const left = Array.isArray(c.left) && c.left.length ? ` ${c.left.length} left out: ${c.left.map((/** @type {any} */ x) => `${x.path} (${x.why})`).join(", ")}.` : "";
  if (c.selection) {
    const loose = c.untracked?.length ? ` Untracked files include ${pathsSaid(c.untracked)}.` : "";
    return `Send ${c.project} to ${c.machine} for the thread? The copy includes ${c.files} files.${loose}${left} Run it again with --copy to send it. Filament asks again for new untracked files or exclusions. ${pressWords("a copy")}`;
  }
  return `A copy of ${c.project} goes to ${c.machine} for the thread to work in: ${c.files} files, ${mb < 0.1 ? "under 0.1" : mb.toFixed(1)} MB as a bundle.${left} Run it again with --copy to send it (asked once for this project and machine). ${pressWords("a copy")}`;
};

/**
 * How long a start may take: a project's first copy to another machine is the longest, its bundle taken there and
 * checked out, which a large project takes hours over (app/agent/remote-agents.js bounds each). A call cut short would
 * take the start back with it, as the server does where its caller hangs up.
 */
const START_MS = 3 * 3600_000;

/**
 * `filament threads …`. → the lines to say, and the answer for --json.
 * @param {any} client @param {any} r  the command's run, its words after `threads`
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runThreads(client, r) {
  const [first, ...rest] = r.words;
  if (["view", "request-view", "views", "allow-view", "end-view"].includes(first))
    return threadViews(client, first, rest, r.flags || {});
  const sub = first === "start" || first === "new" || first === "letters" || first === "list" || first === "back" ? first : "list";
  const chat = need(sub === "list" && first !== "list" ? first : rest[0], THREADS_USAGE);
  const at = `/sessions/${enc(chat)}`;
  if (sub === "back") {
    try {
      /** @type {any} */
      const said = await client.post(`${at}/bring-back`, {}, { timeoutMs: BACK_WAIT_MS });
      return { lines: [backLine(chat, said)], json: said };
    } catch (/** @type {any} */ e) {
      const b = e?.body;
      if (b?.noThread) throw new CliError(`Chat ${chat} is no thread on another machine: what it changes is in its own folder here. filament threads <lead> marks one "on <machine>".`, EXIT.usage, b);
      if (b?.again === false) throw new CliError(`Thread ${chat}'s work did not come back: ${b.error}.`, EXIT.failed, b);
      if (b?.again === true) throw new CliError(`Thread ${chat} could not finish bringing work back. ${String(b.error).replace(/\.$/, "")}. Filament retries pending work when the thread is idle.`, EXIT.busy, b);
      // Waited past BACK_WAIT_MS, behind a bring back already under way: it goes on here all the same (rt5's second read).
      if (e?.name === "TimeoutError") throw new CliError(`Thread ${chat}'s work is still coming back after ${Math.round(BACK_WAIT_MS / 60_000)} minutes, or waits behind a bring back under way: try again later.`, EXIT.busy);
      throw e;
    }
  }
  if (sub === "letters") {
    /** @type {any} */
    const cards = await client.get(`${at}/thread-cards`);
    const letters = Array.isArray(cards.letters) ? cards.letters : [];
    return { lines: letters.length ? letters.map(letterLine) : [`Chat ${chat} has no letters with its threads or its lead.`], json: letters };
  }
  if (sub === "new") {
    const title = flagValue(r.flags, "title");
    if ("title" in r.flags && !title.trim()) throw new CliError("--title takes the thread's name", EXIT.usage);
    /** @type {any} */
    const done = await client.post(`${at}/child`, { ...(title.trim() ? { title } : {}), tell: r.flags.tell === true });
    const t = done.thread;
    return {
      lines: [`Thread ${t.id}${t.title ? ` "${t.title}"` : ""} of chat ${chat} started, empty, in ${t.folder} on ${t.model}: filament chat --chat ${t.id} writes its first message.${done.told ? ` Chat ${chat}'s agent is told of it with its next message.` : ""}`],
      json: done,
    };
  }
  if (sub === "start") {
    try {
      /** @type {any} */
      const done = await client.post(`${at}/threads`, startInput(r), { timeoutMs: START_MS });
      const m = done.started.machine;
      const write = m ? `it is chat ${m.chat} on ${m.name}: write in it there, or send it a letter with the envelope tool` : `filament chat --chat ${done.started.id} writes in it`;
      return { lines: [`${done.text}: it reads its brief now. filament threads ${chat} lists it; ${write}.`], json: done };
    } catch (/** @type {any} */ e) {
      if (e?.body?.yes) throw new CliError(yesWords(e.body), EXIT.usage, e.body);
      throw e;
    }
  }
  /** @type {any} */
  const list = await client.get(`${at}/threads`);
  const head = `Chat ${chatWords(list)}${list.lead ? `, a thread of ${chatWords(list.lead)}${list.lead.machine ? ` on ${list.lead.machine}` : ""}` : ""}`;
  const threads = Array.isArray(list.threads) ? list.threads : [];
  return {
    lines: threads.length ? [`${head}: ${threads.length} thread${threads.length === 1 ? "" : "s"}`, ...threads.map(threadLine)] : [`${head}: no threads. filament threads start ${chat} --brief <words> starts one.`],
    json: list,
  };
}

/** @param {import("./client.js").Client} client @param {string} action @param {string[]} words @param {any} flags */
async function threadViews(client, action, words, flags) {
  if (words.length !== (action === "views" ? 0 : 1)) throw new CliError("usage: filament " + THREADS_USAGE, EXIT.usage);
  const before = flagValue(flags, "before");
  if ("before" in flags && (action !== "view" || !/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before))))
    throw new CliError("Use --before with threads view and a positive turn number.", EXIT.usage);
  const id = words[0];
  if (action === "views") {
    const json = await client.get("/thread-views");
    const lines = json.views.map((/** @type {any} */ v) =>
      stripVTControlCharacters(`${v.id}  ${v.state} until ${new Date(v.expiresAt).toISOString()}  ${v.title} (${v.chat})  ${v.name} (${v.viewer}) via ${v.from || "machine"} (${v.via})`));
    return { json, lines: lines.length ? lines : ["No pending or active thread views."] };
  }
  if (action === "allow-view" || action === "end-view") {
    const path = "/thread-views/" + enc(id);
    const approve = action === "allow-view";
    const json = approve ? await client.post(path, {}) : await client.del(path);
    return { json, lines: [approve ? "Thread view allowed for 15 minutes." : "Thread view ended."] };
  }
  const path = "/sessions/" + enc(id) + "/thread-view";
  const json = action === "request-view" ? await client.post(path, {}) : await client.get(path + (before ? "?before=" + before : ""));
  if (json.state === "pending") return { json, lines: ["Request pending. The host owner can allow it in Settings › Remote access › Thread views."] };
  const activity = json.asking ? "waiting for a decision on the host" : json.busy || json.goesOn ? "working" : "idle";
  const lines = [`Read only · ${activity} · ${Math.ceil(json.leftMs / 1000)} seconds remaining`];
  for (const t of json.turns) {
    lines.push(`Turn ${t.n}`);
    if (t.user) lines.push(stripVTControlCharacters(t.user));
    if (t.answer) lines.push(stripVTControlCharacters(t.answer));
    if (t.truncated) lines.push("Message shortened");
  }
  if (json.older) lines.push(`Read earlier turns with --before ${json.older}`);
  return { json, lines };
}
