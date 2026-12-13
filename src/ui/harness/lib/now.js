// @ts-check
// Now (proposal_ux §4.1, D7): what needs you, what works and what finished since you looked, across every project. It
// is made from what the page already reads — the runs list of the sidebar's five-second poll, the newest events of each
// turn that runs or waits, the threads of the chats whose agents run, the unread marks — and nothing here asks the
// server anything. DOM-free: the left bar draws it (now-list.js), the rail's list and Alt+N read the same rows.
//
// Who gets a row. A chat whose own agent works, waits for you or stopped on an error; a thread that asks you (one you
// started, or one that started by itself). The agents at work for a chat — the main agent's and those you started,
// yours marked — are lines under its row, in the order they started ("· 2 agents" on it), and the row stays under
// Working while they work on after its turn (the Designer's answers of 10-26 and 10-27, on the owner's words: "when i
// fire a side agent myself, that should also show as a child of the session"). One that asks you leaves the lines for a
// row of its own until it is answered; one that failed or was cut off needs you until its thread is opened in the
// Agents tab, where its Retry is. A row only names what to open: nothing here answers, starts or sends. In the left bar
// a chat stands in Now or in its project, never in both (`placeChats`), and one that stays a while with nothing at work
// is `stayRow`'s.
// A chat whose agent set a come-back stays under Working until it comes (the Designer's of 10-27): its row says when,
// and how long until it in its age's slot (`due`); its Cancel is the chat's status's, never Now's.
// A chat's work stretch (sessions/stretch.js; the owner's of 11-03: "it should not reset the time but accumulate that
// time") goes on from the turn it began with through each turn that ended while a command of its agents ran, a
// sub-agent worked for its main agent or a thread its agent started worked, and the waits between: its row's age counts
// from the stretch's start, and between its turns it stays under Working, saying what it waits for — a lead's in its
// group, the threads it waits on after its count ("4 threads · waits on 2", `withThreads`).
import { THREAD_STEPS, callWords, sessionAge, threadOfWords, turnStateWords, workingWords } from "./labels.js";
import { isGuest, needsYou, rowIcon, sideRow } from "./side.js";
import { commandsCount, commandsFact, commandsWaited } from "./commands.js";
import { comeBackFact, idleWakeFact, wakeAgainFact } from "./come-back.js";
import { onKey, runOn, subagentOn } from "./makers.js";

/**
 * The runs list's row (GET /api/runs; services/runs.js RunMeta).
 * @typedef {{ id: string, kind: string, status: string, startedAt: number, endedAt: number | null,
 *   parentId?: string | null, events?: number, meta?: any, summary?: any, unanswered?: number }} RunRow
 */

/**
 * A turn's newest events, folded: its round, the calls still open, its loop's state, the question it waits on, and
 * how many of its permission cards nobody answered in their wait, which Filament said no to for the person
 * (`unanswered`, core/card-wait.js). `n`: the newest event number read, which the next read starts after.
 * @typedef {{ n: number, round: number, calls: Map<string, { name: string, card: any }>, state: any,
 *   ask: { kind: string, id: string | null, question: string, at: number } | null, unanswered: number }} RunFold
 */

/**
 * A row of Now. `tile`: what its tile is coloured by — `needs` orange, `model` the hue of the model that runs it
 * (`model`), `agent` an agent's blue, `done` gray. `tone`: how its fact line reads — asks orange, error red. `under`:
 * the agents at work for a chat, lines under its row (`NowLine`). `at`: when it got here, for its age.
 * `stay`: a chat that stands in the left bar's Now with nothing at work or waiting for it (`stayRow`), seen already.
 * `due`: a chat under Working for its come-back alone — its age's slot says how long until it ("in 18m").
 * `space`: a Space's button running (the owner's of 10-29) — no chat's; the row opens its dashboard's or app's tab.
 * `where`: where its chat works beside its project, when that is anywhere but a repository's main folder (a worktree's
 * branch, the sidebar's `whereLine`), so three chats of one project tell apart (the owner's of 10-31); `apart`: what that
 * place holds not on main yet (labels.js `apartMark`), its mark. `from`: whose agents started its chat here, where another
 * machine's did (labels.js `fromAgentsWords`), as its row under Projects says it. `ranOn`: what the chat's or the
 * agent's newest turn ran on, whose maker's tile the row wears in place of its `icon` (lib/makers.js) — null for a row
 * about no chat's model (a flow's ask, a Space's button). `agent`: a sub-agent's row's (`thread`), its name alone.
 * `threads`: a lead's row in its group (`withThreads`): the chats its agent started as threads (core/threads.js), and
 * theirs in turn, each its chat's own row, in the order they are drawn — those that stand as lines, each before its own,
 * then those behind its finished line (`behind`). On each: `stepIn`, its step in under its lead as drawn — 1, or 2 for a
 * thread's own and any further down (labels.js `THREAD_STEPS`) —, and `ofWords`, its byline where it is drawn under
 * another chat than the one that started it (labels.js `threadOfWords`). `threadOf`: a thread's chat's own row
 * (`ChatFacts`' `threadOf`), the chat it stands under — never a sub-agent's row of it. `waitsOn`: a chat whose work
 * stretch waits on threads its agent started between its turns (`Stretch`'s `waits.threads`): how many, and its fact with
 * them left out, which its line in its group says after "4 threads · waits on 2" (`withThreads`).
 * @typedef {{ key: string, chain: string, thread: string | null, group: "needs" | "works" | "done", title: string,
 *   project: string, fact: string, tone: "asks" | "error" | "", icon: string, tile: "needs" | "model" | "agent" | "done",
 *   model: string, at: number, under: NowLine[], stay?: boolean,
 *   due?: import("./come-back.js").ComeBack, space?: { project: string, name: string }, where?: PlaceWords | null,
 *   apart?: PlaceWords | null, from?: string, ranOn?: RanOn | null, agent?: string, threads?: NowRow[], threadOf?: string,
 *   stepIn?: number, ofWords?: string, behind?: boolean, waitsOn?: { threads: number, fact: string } }} NowRow
 */
/** @typedef {import("./makers.js").RanOn} RanOn */
/**
 * A chat's place in words, as its row says it and its hover says it whole.
 * @typedef {{ text: string, title: string }} PlaceWords
 */

/**
 * A Space's button running now, as the holders read says it (services/dashboard-runner.js `running()`).
 * @typedef {{ project: string, projectName?: string, name: string, title: string, label: string, by: string | null, startedAt: number }} AppRun
 */

/**
 * A line under a chat's row: an agent's thread (`thread`). `yours`: an agent you started, which the line marks.
 * `ranOn`: what it runs on, its maker's mark leading the line. `fact`, `tone`: under a thread in its lead's group, an
 * agent of the thread's that asks you or failed, in its row's words and tone.
 * @typedef {{ key: string, thread: string, name: string, at: number, yours?: boolean, ranOn?: RanOn,
 *   fact?: string, tone?: "asks" | "error" | "" }} NowLine
 */
/**
 * A chat's work stretch while it goes on, as the server says it (sessions/stretch.js): its start, and between its turns
 * what keeps it — how many of its commands run, of its agents work for its main agent, of its coding agent's own
 * background tasks run, and of the threads its agent started it waits on (sessions/service.js `threadsWaited`, which
 * the line after its last turn says too).
 * @typedef {{ since: number, waits?: { commands: number, agents: number, tasks: number, checks?: number, threads?: number } | null }} Stretch
 */
/**
 * A flow at work, as the holders read says it (flow-runner.js `live()`): its chat, running, holding or cut by a restart
 * — which asks you for its Go on —, its line, whether it asks you, and since when.
 * @typedef {{ chainId: string, id: string, state: "running" | "holds" | "cut", line: string, asks: boolean, at: number }} FlowAtWork
 */

/** What works for a chat, counted: "2 agents". @param {number} agents */
const atWorkWords = (agents) => counted(agents, "agent", "agents");

/** The events a fold reads: the rest (a command's output, the words) never move a row. */
export const FOLD_TYPES = Object.freeze(new Set(["round-start", "tool-start", "tool-end", "turn-state", "ask", "ask-end"]));

/** How many of a turn's newest events the first read takes: enough for its round and its open calls. */
export const FOLD_TAIL = 240;

/** @returns {RunFold} */
export const blankFold = () => ({ n: 0, round: 0, calls: new Map(), state: null, ask: null, unanswered: 0 });

/**
 * Fold a page of a turn's events into what it does now. A round's start closes the calls of the round before it (the
 * loop waits for them); a coding agent's question stays until its `ask-end`.
 * @param {RunFold} f @param {readonly any[]} events
 */
export function foldEvents(f, events) {
  for (const e of events) {
    if (Number.isFinite(e?.n)) f.n = Math.max(f.n, Number(e.n));
    const round = Number(e?.round) || 0;
    switch (e?.type) {
      case "round-start":
        if (round >= f.round) f.calls.clear();
        f.round = Math.max(f.round, round);
        break;
      case "tool-start":
        f.round = Math.max(f.round, round);
        f.calls.set(String(e.id), { name: String(e.name || ""), card: e.card || null });
        break;
      case "tool-end":
        f.calls.delete(String(e.id));
        break;
      case "turn-state":
        f.state = { to: e.to, why: e.why, tokens: e.tokens, retry: e.retry, queue: e.queue };
        break;
      case "ask": {
        // An ask shown again waits since it was first asked.
        const id = e.id != null ? String(e.id) : null;
        f.ask = { kind: String(e.kind || "question"), id, question: String(e.question || ""), at: id !== null && f.ask?.id === id ? f.ask.at : Number(e.ts) || 0 };
        break;
      }
      case "ask-end":
        if (!f.ask || f.ask.id == null || f.ask.id === String(e.id)) f.ask = null;
        if (Number(e.lapsed) > 0) f.unanswered += 1;
        break;
    }
  }
  return f;
}

/**
 * A turn's permission cards nobody answered in their wait, which Filament said no to for you (core/card-wait.js, the
 * owner's of 11-30): what its fold read, what its run counted as it ran, what its end said — the most of them.
 * @param {RunRow} r @param {RunFold | null | undefined} f
 */
const unansweredOf = (r, f) => Math.max(Number(f?.unanswered) || 0, Number(r.unanswered) || 0, Number(r.summary?.unanswered) || 0);
/** Such cards in a row's words: the turn was asked, nobody answered, and it went on without them. @param {number} n */
export const unansweredWords = (n) => (n === 1 ? "went on past a card you didn't answer" : `went on past ${n} cards you didn't answer`);

/** Words on one line: a row's CSS cuts what does not fit, and its hover says it whole. @param {unknown} s */
const oneLine = (s) => String(s || "").replace(/\s+/g, " ").trim();

/**
 * What a waiting question asks of you, in a row's words.
 * @param {NonNullable<RunFold["ask"]>} a
 */
export function askLine(a) {
  if (a.kind === "proposal") return "its plan waits for your yes";
  if (a.kind === "permission") return a.question ? `waits for your yes: ${oneLine(a.question)}` : "waits for your yes";
  return a.question ? `asks: ${oneLine(a.question)}` : "asks you";
}

/**
 * A turn's end, as its last `turn-state` says it, in the words Now says a chat's end in: the fold may read it before
 * the runs list has the run's end.
 * @type {ReadonlyMap<string, string>}
 */
const TURN_ENDS = new Map([["done", "finished"], ["failed", "failed"], ["stopped", "stopped"], ["aborted", "stopped"], ["budget-stopped", "stopped"]]);

/**
 * What a turn does now, as its row says it: "round 75 · running node render.mjs". The call running now by its card;
 * several at once, counted; none, the loop's own state — its end where it ended (`TURN_ENDS`); nothing read yet,
 * "working".
 * @param {RunFold | null | undefined} f
 */
export function foldLine(f) {
  if (!f) return "working";
  const calls = [...f.calls.values()];
  const doing = calls.length === 1 ? callWords(calls[0]) : calls.length > 1 ? `running ${calls.length} tool calls` : turnStateWords(f.state) || TURN_ENDS.get(String(f.state?.to || "")) || "working";
  return [f.round ? `round ${f.round}` : "", doing].filter(Boolean).join(" · ");
}

/** A chat's own turns, not a sub-agent's run nor a replay. @param {RunRow} r */
const isTurn = (r) => r.kind === "agent-turn" || r.kind === "coding-agent";
/** A run that still goes. @param {RunRow} r */
const goes = (r) => r.endedAt == null && r.status === "running";
/**
 * The model a run runs on, as the catalogue names it: a coding agent's run names its model apart from the agent
 * (`opus-xhigh` of `claude-code-northwind`), which the catalogue spells `claude-code-northwind/opus-xhigh`.
 * @param {RunRow | null | undefined} r
 */
const modelOf = (r) => {
  const model = String(r?.meta?.model || "");
  const agent = r?.kind === "coding-agent" ? String(r.meta?.upstream || "") : "";
  return agent && model && !model.includes("/") ? `${agent}/${model}` : model;
};

/**
 * The runs a fold should follow: each chat's newest turn that goes or waits on you (paused), newest first, at most
 * `max` of them.
 * @param {readonly RunRow[]} runs @param {number} [max]
 */
export function runsToFold(runs, max = 6) {
  const seen = new Set();
  /** @type {RunRow[]} */
  const out = [];
  for (const r of runs) {
    const chain = String(r.meta?.chain || "");
    if (!isTurn(r) || !chain || seen.has(chain)) continue;
    seen.add(chain);
    if (goes(r) || r.status === "paused") out.push(r);
  }
  return out.slice(0, max);
}

/**
 * The chats whose threads Now reads: those with a sub-agent's run in the list, newest first — the main agent's helpers,
 * your threads, a team's workers — every one (the owner's of 10-28: four at most left a fifth chat's thread that asked
 * you out of Now; `readInTurns` keeps the reads few at a time).
 * @param {readonly RunRow[]} runs
 */
export function chainsWithThreads(runs) {
  /** @type {string[]} */
  const out = [];
  for (const r of runs) {
    const chain = String(r.meta?.chain || "");
    if (r.kind === "subagent" && chain && !out.includes(chain)) out.push(chain);
  }
  return out;
}

/**
 * A thread whose record says it runs while the runs list has ended its run: its exchange closes a moment after its run,
 * once its work is captured and its report handed on (the drive of 11-01: most of a second) — its record is read again
 * at the next poll, its word standing meanwhile (the review of 11-01: the list's word dropped a team's worker for that
 * moment). Never one Filament runs the check of (`progress.check`, TG2-D45): a check has no clock, so its record is
 * read as its runs move, or every half a minute, as any thread's is. @param {any} t @param {readonly RunRow[]} runs
 */
export const behindItsRun = (t, runs) => t?.status === "running" && !t.progress?.check && !!t.runId && runs.some((r) => r.id === t.runId && r.endedAt != null);

/**
 * Whether a thread has a row under Needs you (`nowRows`): one you started, or one that started by itself, or a past
 * team's worker (its lead gone), that asks you or whose changes wait for your Apply. @param {any} r
 */
const threadNeedsYou = (r) => !isGuest(r) && needsYou(r) && (r.origin === "owner" || r.origin === "command" || r.origin === "self" || !!r.team);

/**
 * The chats Now reads on though no sub-agent's run of theirs is in the runs list now (the owner's of 10-28): one with a
 * thread that needs you, or whose agent failed and you have not seen it — each stays under Needs you until it is
 * answered, applied or opened.
 * @param {ReadonlyMap<string, readonly any[]>} threads @param {(r: any) => boolean} seen
 */
export function chainsThatNeed(threads, seen) {
  return [...threads].filter(([, list]) => list.some((r) => threadNeedsYou(r) || (agentFailure(r) && !seen(r)))).map(([c]) => c);
}

/**
 * Each item's read, `n` at a time, all of them before it ends (the owner's of 10-28): a browser holds six connections to
 * a host, which the runs list and the turns' folds share with every chat's threads read at once.
 * @template T @param {readonly T[]} items @param {(item: T) => Promise<unknown>} read @param {number} n
 */
export async function readInTurns(items, read, n) {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await read(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.max(0, Math.min(n, items.length)) }, lane));
}

/**
 * A chat as Now names it: its title, its project, where it works beside it and what that place holds not on main yet
 * (`NowRow`'s `where` and `apart`), whose agents started it where another machine's did (`from`), its newest activity,
 * and what its newest turn ran on (`ranOn`). `threadOf`: the chat it stands under as a thread (core/threads.js) — the
 * one whose agent started it, or, that one archived, the nearest above it (labels.js `threadParent`); `startedBy`: the
 * one whose agent started it; `ofWords`: its byline naming that one (labels.js `threadOfWords`); `threads`: the chats
 * that stand under it so, as the chats' list links them (labels.js `threadsNested`). `there`: a thread on another
 * machine's state there (app/remote-threads.js `StandIn`), which runs no turn here: a question of it waits for you
 * there, or a turn of it works there.
 * @typedef {{ title: string, project: string, when: number, unread: boolean, where?: PlaceWords | null, apart?: PlaceWords | null, from?: string, ranOn?: RanOn | null,
 *   threadOf?: string, startedBy?: string, ofWords?: string, threads?: readonly string[], there?: { state: string, machine: { name: string } } | null }} ChatFacts
 */

/**
 * Now's three groups.
 * @param {{ runs: readonly RunRow[], folds: ReadonlyMap<string, RunFold>, threads: ReadonlyMap<string, readonly any[]>,
 *   chats: (chain: string) => ChatFacts | null, unread: ReadonlySet<string>, holders: ReadonlyMap<string, any>,
 *   commands?: ReadonlyMap<string, readonly import("./commands.js").CommandRow[]>, seen?: (r: any) => boolean, now: number,
 *   comeBacks?: ReadonlyMap<string, import("./come-back.js").ComeBack>, idleWakes?: ReadonlyMap<string, import("./come-back.js").IdleWake>,
 *   wakesAgain?: ReadonlyMap<string, import("./come-back.js").WakeAgain>, stretches?: ReadonlyMap<string, Stretch>,
 *   flows?: ReadonlyMap<string, readonly FlowAtWork[]>, apps?: readonly AppRun[],
 *   asked?: ReadonlyMap<string, { line: string, at: number, working?: boolean }>,
 *   compacting?: ReadonlyMap<string, { at: number }>, there?: ReadonlyMap<string, { state: string, machine: { name: string } }> }} o
 *   `chats`: a chain's title, project and newest activity; `unread`: the chains finished since you looked; `holders`:
 *   who holds each session's turn (another tab's turn shows as working); `commands`: the commands each chat's agents
 *   run in the background (HarnessV4_Background_Plan E38-D1) — a working row counts them, and a chat whose turn ended
 *   stays under Working while one runs, its turn's end said first where it is unread; `seen`: whether a thread's
 *   failure was seen (lib/failures-seen.js) — none is, left out; `comeBacks`: each chat's come-back while it waits (the Designer's of 10-27) — a chat whose turn ended stays under
 *   Working until it comes, as it does for a command, its row saying when; `idleWakes`: each chat's check-in on its agent
 *   idle while its command runs (app/sessions/idle-wake.js, the owner's of 11-08), its row saying when; `wakesAgain`:
 *   each chat whose woken turn failed while Filament waits to try it again (app/sessions/wake.js) — its failure's row,
 *   or its row at work for something else, saying when; nothing it keeps at work; `stretches`: each chat's work stretch while
 *   it goes on (the owner's of 11-03) — its turn's row and its row between turns count their age from its start, and
 *   between turns it stays under Working, its row saying what keeps it as the server counts it; `flows`: each chat's flows at work (the
 *   owner's of 10-28) — a chat whose turn ended stays under Working while one runs, its line on the row, and one that asks
 *   you (your review, a gate, a box that failed) is a row of its own under Needs, which opens the chat; `apps`: the
 *   Spaces' buttons running now (the owner's of 10-29) — an app's build, a dashboard's roll back —, each a row of its own
 *   under Working, which opens its tab; `asked`: each chat whose message a card stopped before it was sent, the card's
 *   question and when it stopped — the chat needs you, whatever its newest run says (the page's own: no other knows) —;
 *   or, `working`, the page at work for that message — room made for it, or the message gone again, its answer on its
 *   way —, in its words, under Working where neither a run nor a holder says more; `compacting`: each chat whose
 *   compaction is written between its turns, and when it began (0: asked, its start not said yet) — under Working while
 *   it is, saying so (the owner's of 11-21); `there`: each thread on another machine whose stand-in here has a row of its
 *   own (the remote threads plan's rt3a), which runs no turn here — under Working while it works there, under Needs you
 *   while a question of it waits there that no row of that machine's says here (sidebar.js `standInsNow`).
 * @returns {{ needs: NowRow[], works: NowRow[], done: NowRow[] }}
 */
export function nowRows(o) {
  /** @type {NowRow[]} */
  const needs = [];
  /** @type {NowRow[]} */
  const works = [];
  /** @type {NowRow[]} */
  const done = [];
  const facts = (/** @type {string} */ chain) => o.chats(chain) || { title: "a chat", project: "", when: 0, unread: false };
  /**
   * A row of the chat's. A thread's — a sub-agent's, which may work in a copy of its own — says no place: where the chat
   * works and what it holds apart are its chat's row's, and whose thread the chat is (`threadOf`); what it runs on is its
   * own (`ranOn`, given with it).
   * @param {string} chain @param {Partial<NowRow>} r @returns {NowRow}
   */
  const row = (chain, r) => ({ key: `chat:${chain}`, chain, thread: null, group: "works", title: facts(chain).title, project: facts(chain).project, where: (!r.thread && facts(chain).where) || null, apart: (!r.thread && facts(chain).apart) || null, from: (!r.thread && facts(chain).from) || "", ...(!r.thread && facts(chain).threadOf ? { threadOf: facts(chain).threadOf } : {}), fact: "", tone: "", icon: "messageSquare", tile: "model", model: "", at: 0, under: [], ranOn: facts(chain).ranOn || null, ...r });

  // Each chat's threads, by what they need: one that asks you gets a row — yours, a self-started one's, a past team's
  // worker's, its lead gone —; the agents at work for it, the main agent's and yours, are lines under its row; one whose
  // failure you have not seen needs you.
  /** @type {Map<string, any[]>} */
  const crews = new Map();
  // Each chat's flows at work (the owner's of 10-28): one that asks you needs you; the rest keep it at work.
  /** @param {string} chain */
  const flowsGoing = (chain) => (o.flows?.get(chain) || []).filter((x) => !x.asks);
  for (const [chain, list] of o.flows || []) {
    for (const x of list) if (x.asks) needs.push(row(chain, { key: `flow:${x.id}`, group: "needs", fact: x.line, tone: "asks", tile: "needs", icon: "waypoints", ranOn: null, at: Number(x.at) || o.now }));
  }
  for (const [chain, list] of o.threads) {
    /** The agents at work for it. @type {any[]} */
    const agents = [];
    /** A thread's row under Needs you. @param {any} r */
    const needsRow = (r) => {
      const w = sideRow(r, o.now);
      return row(chain, { key: `thread:${r.id}`, thread: String(r.id), title: `${w.name} · for ${facts(chain).title}`, agent: w.name, icon: rowIcon(r), model: String(r.model || ""), ranOn: subagentOn(r), group: "needs", fact: w.fact, tone: "asks", tile: "needs", at: askedAt(r) });
    };
    for (const r of list) {
      if (isGuest(r)) continue;
      const yours = r.origin === "owner" || r.origin === "command";
      const mine = yours || (r.origin === "self" && needsYou(r));
      if (r.status === "running" && !r.team && (r.origin === "agent" || (yours && !needsYou(r)))) agents.push(r);
      const failed = agentFailure(r);
      if (failed && !o.seen?.(r)) {
        const w = sideRow(r, o.now);
        needs.push(row(chain, { key: `thread:${r.id}`, thread: String(r.id), title: `${w.name} · for ${facts(chain).title}`, agent: w.name, icon: rowIcon(r), model: String(r.model || ""), ranOn: subagentOn(r), group: "needs", fact: failed, tone: "error", tile: "agent", at: Number(r.exchanges?.at(-1)?.endedAt) || Number(r.startedAt) || 0 }));
      }
      if (needsYou(r) && (mine || r.team)) needs.push(needsRow(r));
    }
    crews.set(chain, agents);
  }

  // Each chat's newest turn. One over says nothing of its own (`over`) where it was read, or where the page is at work on
  // a message sent since: what the chat does now stands — a turn the server holds for it before the list has its run,
  // the page making room for its message or sending it again (the drive of 11-01: a chat with a turn finished before
  // read "finished" all the while its Compact and send made room; the review of 11-01: unread, too).
  const seen = new Set();
  const over = new Set();
  // A message a card stopped before it was sent waits for your answer, in the card's words: nothing ran, so nothing
  // finished (the owner's of 11-01: the chat stood under Done, "finished", though nothing was sent).
  for (const [chain, a] of o.asked || []) {
    if (a.working) continue;
    seen.add(chain);
    needs.push(row(chain, { group: "needs", fact: askLine({ kind: "card", id: null, question: a.line, at: a.at }), tone: "asks", tile: "needs", icon: "hand", at: a.at }));
  }
  for (const r of o.runs) {
    const chain = String(r.meta?.chain || "");
    if (!isTurn(r) || !chain || seen.has(chain) || over.has(chain)) continue;
    if (!goes(r) && r.status !== "paused" && (!o.unread.has(chain) || o.asked?.get(chain)?.working === true)) {
      over.add(chain);
      continue;
    }
    seen.add(chain);
    const f = o.folds.get(r.id) || null;
    const model = modelOf(r);
    // A turn that goes runs on what its run was sent to, which the chat's newest finished turn may not have.
    const on = runOn(r) || facts(chain).ranOn || null;
    if (r.status === "paused" || (goes(r) && f?.ask)) {
      needs.push(row(chain, { group: "needs", fact: f?.ask ? askLine(f.ask) : "waits for your yes", tone: "asks", tile: "needs", icon: "hand", model, ranOn: on, at: f?.ask?.at || Number(r.endedAt) || r.startedAt }));
    } else if (goes(r)) {
      works.push(row(chain, {
        fact: [foldLine(f), atWorkWords(crews.get(chain)?.length || 0), commandsCount(o.commands?.get(chain)), flowsFact(flowsGoing(chain)), unansweredOf(r, f) ? unansweredWords(unansweredOf(r, f)) : ""].filter(Boolean).join(" · "),
        model,
        ranOn: on,
        // From its work stretch's start where the turn goes on with one: the turns before it and the waits between count.
        at: o.stretches?.get(chain)?.since || r.startedAt,
      }));
    } else if (o.unread.has(chain)) {
      const failed = r.status === "error" || r.status === "failed";
      // A chat's failure in the words an agent's is said in, and kept as it goes on to Done once seen (stayRow) — and,
      // where its turn was Filament's and Filament tries it again, when.
      const again = o.wakesAgain?.get(chain) || null;
      if (failed) needs.push(row(chain, { group: "needs", fact: [failedWords(r), again ? wakeAgainFact(again, o.now) : ""].filter(Boolean).join(" · "), tone: "error", icon: "circleAlert", model, at: Number(r.endedAt) || r.startedAt }));
      else done.push(row(chain, { group: "done", fact: [r.status === "stopped" || r.status === "aborted" ? "stopped" : "finished", unansweredOf(r, f) ? unansweredWords(unansweredOf(r, f)) : ""].filter(Boolean).join(" · "), icon: "check", tile: "done", model, at: Number(r.endedAt) || r.startedAt }));
    }
  }
  // Another tab's turn or a worktree move. Filing a chat briefly holds the lock without starting work.
  for (const [chain, holder] of o.holders) {
    if (holder?.projectMove || seen.has(chain)) continue;
    seen.add(chain);
    works.push(row(chain, { fact: workingWords(holder), at: o.stretches?.get(chain)?.since || Number(holder?.since) || o.now }));
  }
  // The page at work for a message a card stopped — room made for it, or the message gone again — where nothing above
  // says so: the server holds no turn while room is made, nor before it hears the message (the review of 11-01: the chat
  // read "asks" all the while its Compact and send made room).
  for (const [chain, a] of o.asked || []) {
    if (!a.working || seen.has(chain)) continue;
    seen.add(chain);
    works.push(row(chain, { fact: a.line, at: a.at }));
  }
  // Finished since you looked, where no run in the list says more.
  for (const chain of o.unread) {
    if (seen.has(chain)) continue;
    const c = o.chats(chain);
    if (c) done.push(row(chain, { group: "done", fact: "finished", icon: "check", tile: "done", at: c.when }));
  }
  // A chat whose turn is over while agents work on for it (the Designer's answers of 10-26 and 10-27), a
  // command of its agents runs (E38-D1) or the come-back its agent set waits (the Designer's of 10-27): under Working,
  // not Done — its end first where you have not read it, then what works, its lines under it ("at work": one you started
  // after its turn was never "still" at it), then when it comes back; the terminal's tile where commands keep it there,
  // the timer's where its come-back alone does, and how long until it in the age's slot. One that needs you stays there;
  // one at work counted them above.
  // A chat whose work stretch goes on between its turns (the owner's of 11-03) stays too, its end not said — its agent
  // waits, it has not finished —, what keeps it in its place as the server counts it (`waitWords`), its age from the
  // stretch's start.
  const busy = new Set([
    ...[...(o.commands || [])].filter(([, l]) => l?.length).map(([c]) => c),
    ...[...crews].filter(([, c]) => c.length).map(([c]) => c),
    ...(o.comeBacks?.keys() || []),
    ...(o.idleWakes?.keys() || []),
    ...[...(o.flows || [])].filter(([c]) => flowsGoing(c).length).map(([c]) => c),
    ...(o.stretches?.keys() || []),
  ]);
  for (const chain of busy) {
    const list = o.commands?.get(chain) || [];
    const agents = crews.get(chain) || [];
    const back = o.comeBacks?.get(chain) || null;
    const idle = o.idleWakes?.get(chain) || null;
    const again = o.wakesAgain?.get(chain) || null;
    const flowing = flowsGoing(chain);
    const stretch = o.stretches?.get(chain) || null;
    const since = stretch?.since || 0;
    const key = `chat:${chain}`;
    if (needs.some((r) => r.key === key) || works.some((r) => r.key === key)) continue;
    const at = done.findIndex((r) => r.key === key);
    const ended = at >= 0 ? done.splice(at, 1)[0] : null;
    const newestRun = o.runs.find((r) => isTurn(r) && String(r.meta?.chain || "") === chain);
    const working = atWorkWords(agents.length);
    const alone = !since && !working && !list.length && !flowing.length;
    /** Its fact while its stretch goes on, what the stretch waits for said as `waited` says it. @param {string} waited */
    const stretchFact = (waited) => [waited, idle ? idleWakeFact(idle) : "", again ? wakeAgainFact(again, o.now) : "", flowsFact(flowing), back ? comeBackFact(back) : ""].filter(Boolean).join(" · ");
    const waits = since ? stretch?.waits || null : null;
    const threadsOn = Number(waits?.threads) || 0;
    works.push(row(chain, {
      fact: since
        ? stretchFact(waitWords(waits, list))
        : [ended?.fact || "", working ? `${working} at work` : "", list.length ? commandsFact(list) : "", idle ? idleWakeFact(idle) : "", again ? wakeAgainFact(again, o.now) : "", flowsFact(flowing), back ? comeBackFact(back) : ""].filter(Boolean).join(" · "),
      ...(waits && threadsOn ? { waitsOn: { threads: threadsOn, fact: stretchFact(waitWords({ ...waits, threads: 0 }, list, "")) } } : {}),
      ...(working || (since && !list.length && !flowing.length) ? {} : { icon: list.length ? "terminal" : flowing.length ? "waypoints" : "timer" }),
      model: newestRun ? modelOf(newestRun) : "",
      at: since || (alone ? ended?.at || o.chats(chain)?.when || o.now : Math.min(...list.map((c) => Number(c.startedAt) || o.now), ...agents.map((a) => Number(a.startedAt) || o.now), ...flowing.map((x) => Number(x.at) || o.now))),
      ...(alone && back ? { due: back } : {}),
    }));
  }
  // A chat whose compaction is written between its turns — its Compact, /autofit — (the owner's of 11-21: "when open a
  // chat and compact this, then it should move from project to Working section"): under Working while it is, saying so,
  // first on a row at work for it already, and out of Done, whose end it no longer is. One that needs you stays there.
  for (const [chain, c] of o.compacting || []) {
    const key = `chat:${chain}`;
    if (needs.some((r) => r.key === key)) continue;
    const at = works.find((r) => r.key === key);
    if (at) {
      at.fact = ["compacting", at.fact].filter(Boolean).join(" · ");
      continue;
    }
    const ended = done.findIndex((r) => r.key === key);
    if (ended >= 0) done.splice(ended, 1);
    const newestRun = o.runs.find((r) => isTurn(r) && String(r.meta?.chain || "") === chain);
    works.push(row(chain, { fact: "compacting", model: newestRun ? modelOf(newestRun) : "", at: Number(c?.at) || o.now }));
  }
  // A thread on another machine (the remote threads plan's rt3a): no run of it is here, so its stand-in's state there
  // says where it stands, as a thread here's turn would — and its lead's group with it.
  for (const [chain, t] of o.there || []) {
    const key = `chat:${chain}`;
    if (needs.some((r) => r.key === key) || works.some((r) => r.key === key)) continue;
    const ended = done.findIndex((r) => r.key === key);
    if (ended >= 0) done.splice(ended, 1);
    const at = facts(chain).when || o.now;
    if (t.state === "asks") needs.push(row(chain, { group: "needs", fact: thereFact(t), tone: "asks", tile: "needs", icon: "hand", at }));
    else if (t.state === "works") works.push(row(chain, { fact: thereFact(t), at }));
  }
  // What works for a chat, as lines under its row wherever it stands, in the order they started, so a new one comes in
  // at the foot: the agents at work, yours marked.
  for (const r of [...needs, ...works]) {
    if (r.thread) continue;
    const agents = crews.get(r.chain) || [];
    if (!agents.length) continue;
    r.under = [...agents].sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0)).map((a) => ({ key: `thread:${a.id}`, thread: String(a.id), name: agentName(a), at: Number(a.exchanges?.at(-1)?.startedAt ?? a.startedAt) || 0, ranOn: subagentOn(a), ...(a.origin === "agent" ? {} : { yours: true }) }));
  }
  for (const x of o.apps || []) {
    works.push({
      key: `app:${x.name}`, chain: "", thread: null, group: "works", title: String(x.title || x.name), project: String(x.projectName || ""),
      fact: `“${x.label}” is running${x.by ? ` · pressed by ${x.by}` : ""}`, tone: "", icon: "play", tile: "agent", model: "",
      at: Number(x.startedAt) || o.now, under: [], space: { project: String(x.project), name: String(x.name) },
    });
  }
  const newest = (/** @type {NowRow} */ a, /** @type {NowRow} */ b) => b.at - a.at;
  return { needs: needs.sort(newest), works: works.sort(newest), done: done.sort(newest) };
}

/** A count in a row's words: "1 agent", "2 agents", "" for none. @param {number} n @param {string} one @param {string} many */
const counted = (n, one, many) => (n > 0 ? `${n} ${n === 1 ? one : many}` : "");

/**
 * What a chat's agent waits for between the turns of its work stretch, as its row says it: what the server counts keeping
 * it (`Stretch`'s `waits`) — its agents, the threads its agent started, its
 * coding agent's own tasks, its task graph's checks Filament runs (the owner's of 11-06) — and the commands the page
 * holds, the same ones the server counts: "waiting for 2 agents, 2 threads and 1 command: npm test". `none` where none is
 * said — "working": the turn its agent is woken with on its way.
 * @param {Stretch["waits"]} w @param {readonly import("./commands.js").CommandRow[]} list @param {string} [none]
 */
export function waitWords(w, list, none = "working") {
  const what = [counted(Number(w?.agents) || 0, "agent", "agents"), counted(Number(w?.threads) || 0, "thread", "threads"), counted(Number(w?.tasks) || 0, "task", "tasks"), counted(Number(w?.checks) || 0, "check", "checks"), commandsWaited(list)].filter(Boolean);
  if (!what.length) return none;
  return `waiting for ${what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what.at(-1)}` : what[0]}`;
}

/**
 * A chat's flows at work, as its row says them: the one's own line ("Flow · step 1 of 3"), else how many.
 * @param {readonly FlowAtWork[]} list
 */
const flowsFact = (list) => (list.length === 1 ? list[0].line : list.length ? `${list.length} workflows at work` : "");

/** When a thread began to need you: its question's time, else its newest exchange's end. @param {any} r */
const askedAt = (r) => Number(r.progress?.asking?.at) || Number(r.exchanges?.at(-1)?.endedAt) || Number(r.startedAt) || 0;

/** An agent at work under its chat, the main agent's or yours: its name, what it was asked. @param {any} r */
function agentName(r) {
  const who = String(r.card?.name || "agent");
  const what = oneLine(r.exchanges?.at(-1)?.description || r.description);
  return what && what !== who ? `${who} · ${what}` : who;
}

/** Whose agents' failures need you: the main agent's, and those you asked yourself — in Start…, or by a command. */
const FAILS_FOR_YOU = Object.freeze(new Set(["agent", "owner", "command"]));

/**
 * Where an agent ended in a way that needs you (the Designer's answer of 10-26; yours too since 10-26): failed, or cut
 * off, never by a stop — the person's, the main agent's, or its turn's, which cut it with `stoppedBy` — and never at a
 * budget, where it stopped as told. Said with its failure's own short words. A past team's worker's was its lead's, a graph
 * task's its graph's, which sends it back, and one that started by itself is left to its next start. Null where it
 * needs nothing.
 * @param {any} r @returns {string | null}
 */
export function agentFailure(r) {
  if (!FAILS_FOR_YOU.has(r?.origin) || r.team || r.task || (r.status !== "failed" && r.status !== "aborted")) return null;
  const out = r.exchanges?.at(-1)?.outcome || null;
  if (out?.stoppedBy) return null;
  const cut = r.status === "aborted" || !!r.cut;
  const said = r.cut ? "Filament restarted before it finished" : oneLine(out?.failure?.said || "");
  return `${cut ? "cut off" : "failed"}${said ? `: ${said}` : ""}`;
}

/** A row's age, in one word: 2m, 3h, 4d. @param {number} at @param {number} now */
export const ageOf = (at, now) => (at > 0 ? sessionAge(new Date(Math.min(at, now)).toISOString()) : "");

/**
 * How Now folds when nothing runs and nothing waits: one line — "Nothing running · 2 finished today" — the count of
 * those that finished today, else of all that finished since you looked.
 * @param {readonly NowRow[]} done @param {number} now
 */
export function quietWords(done, now) {
  const d = new Date(now);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const n = done.filter((r) => r.at >= today).length;
  return ["Nothing running", n ? `${n} finished today` : done.length ? `${done.length} finished` : ""].filter(Boolean).join(" · ");
}

/** How many Done rows show before the rest fold under Earlier. */
export const DONE_SHOWN = 3;

/** How long a chat stays in the left bar's Now once nothing works or waits for it, before it goes home to its project. */
export const QUIET_MS = 60_000;

/**
 * Which chats stand in the left bar's Now (the Designer's of 10-27, on the owner's words: "two same things showing at
 * the same time is not a good design"): a chat stands in Now while Now has a row of its own for it, and in its project
 * otherwise — one row, so one selection. One whose row went stays a quiet minute, so a reply within it never moves it,
 * and the chat open stays until it is left. While `held` — the pointer on the bar — none comes or goes, though one
 * that went quiet starts its minute. Folded, Now holds none: every chat stays home.
 * @param {ReadonlyMap<string, number>} placed  chain → when its row went (0 while Now has one; -Infinity: home at once)
 * @param {ReadonlySet<string>} wanted  the chats Now has a row of their own for
 * @param {{ now: number, current: string | null, open: boolean, held: boolean, quietMs?: number }} o
 * @returns {Map<string, number>}
 */
export function placeChats(placed, wanted, o) {
  /** @type {Map<string, number>} */
  const next = new Map();
  if (!o.open) return next;
  const quiet = o.quietMs ?? QUIET_MS;
  for (const [chain, went] of placed) {
    if (wanted.has(chain)) {
      next.set(chain, 0);
      continue;
    }
    const since = went || o.now;
    if (o.held || chain === o.current || o.now - since < quiet) next.set(chain, since);
  }
  if (!o.held) for (const chain of wanted) if (!next.has(chain)) next.set(chain, 0);
  return next;
}

/**
 * Who holds each chat's turn as Now reads it: the server's word — and, for a chat a send of this page waits in, its
 * answer on its way (state.js `atWork` reads it as at work), the holder read last for it while the server's word is
 * gone. The server lets go of a chat as a card stops its message, and the page hears that before it hears the card: in
 * between, Now drew the open chat under Done, "finished" (the drive of 11-01). `kept` holds, from one read to the next,
 * the holder of each chat sent in; a chat no send waits in is let go of.
 * @param {ReadonlyMap<string, any>} holders @param {Iterable<string>} sending @param {Map<string, any>} kept
 * @returns {ReadonlyMap<string, any>}
 */
export function holdersWhileSent(holders, sending, kept) {
  const waits = new Set(sending);
  for (const chain of [...kept.keys()]) if (!waits.has(chain)) kept.delete(chain);
  /** @type {Map<string, any> | null} */
  let out = null;
  for (const chain of waits) {
    const held = holders.get(chain);
    if (held) kept.set(chain, held);
    else if (kept.has(chain)) (out ||= new Map(holders)).set(chain, kept.get(chain));
  }
  return out || holders;
}

/** A chat's failed turn in a word and its error's first line: "failed: the connection was reset". @param {any} r */
const failedWords = (r) => {
  const said = oneLine(r?.summary?.error || "");
  return `failed${said ? `: ${said}` : ""}`;
};

/**
 * A thread on another machine's state there in its row's words, naming that machine: "asks you on Mac", "working on
 * Mac", "finished on Mac"; its machine away, out of reach or its chat archived there, so. The left bar's second line and
 * hover card say it too (sidebar.js `twoLine`, `cardOf`). @param {{ state: string, machine: { name: string } }} t
 */
export const thereFact = (t) => {
  const on = t.machine.name;
  return t.state === "asks" ? `asks you on ${on}` : t.state === "works" ? `working on ${on}` : t.state === "away" ? `${on} does not answer now` : t.state === "ended" ? `out of reach on ${on}` : t.state === "archived" ? `archived on ${on}` : `finished on ${on}`;
};

/**
 * A chat that stands in the left bar's Now with nothing at work or waiting for it — in its quiet minute, or open —
 * under Done: its last turn's end in a word, seen already. A failure keeps its words and its alert, in the error's
 * tone, on Done's tile (the Designer's of 10-27, on the Hunter's find: the chat open on screen failed under a check).
 * One whose newest turn goes is at work, under Working (the review of 11-01: it read "finished"). A thread on another
 * machine (`ChatFacts`' `there`) stands as its state there says — under Needs you where a question of it waits there,
 * under Working where it works —, its fact naming that machine (`thereFact`).
 * @param {string} chain @param {number} since  when its row went
 * @param {{ runs: readonly RunRow[], chats: (chain: string) => ChatFacts | null }} o
 * @returns {NowRow}
 */
export function stayRow(chain, since, o) {
  const facts = o.chats(chain) || { title: "a chat", project: "", when: 0, unread: false };
  const last = o.runs.find((r) => isTurn(r) && String(r.meta?.chain || "") === chain) || null;
  const status = String(last?.status || "");
  const there = facts.there || null;
  const asks = there?.state === "asks";
  const working = !asks && ((!!last && goes(last)) || there?.state === "works");
  const failed = !working && !asks && (status === "error" || status === "failed");
  const fact = there ? thereFact(there) : working ? "working" : status === "stopped" || status === "aborted" ? "stopped" : failed ? failedWords(last) : "finished";
  const at = Number.isFinite(since) && since > 0 ? since : Number(last?.endedAt) || facts.when;
  return { key: `chat:${chain}`, chain, thread: null, group: asks ? "needs" : working ? "works" : "done", title: facts.title, project: facts.project, where: facts.where || null, apart: facts.apart || null, from: facts.from || "", ...(facts.threadOf ? { threadOf: facts.threadOf } : {}), fact, tone: asks ? "asks" : failed ? "error" : "", icon: asks ? "hand" : working ? "messageSquare" : failed ? "circleAlert" : "check", tile: asks ? "needs" : working ? "model" : "done", model: modelOf(last), at, under: [], stay: true, ranOn: facts.ranOn || null };
}

/** Now's groups, highest first (the owner's design of 11-30, "Left bar, limits and threads": Needs you > Working > Done). */
const RANKED = /** @type {const} */ (["needs", "works", "done"]);
/** A row's place among them. @param {NowRow} r */
const rankOf = (r) => RANKED.indexOf(r.group);

/**
 * The chat at the head of a chat's group in Now: the chat whose agent started it as a thread (`ChatFacts`' `threadOf`),
 * and so up while Now knows each, as the chats' list nests them (labels.js `threadsNested`); itself for a chat that is
 * no thread, or one whose links loop.
 * @param {string} chain @param {(chain: string) => ChatFacts | null} chats
 */
export function leadOf(chain, chats) {
  const seen = new Set([chain]);
  let at = chain;
  for (let up = chats(chain)?.threadOf || ""; up; ) {
    const f = chats(up);
    if (!f) break;
    if (seen.has(up)) return chain;
    seen.add(up);
    at = up;
    up = f.threadOf || "";
  }
  return at;
}

/**
 * The threads in a lead's group (`leadOf`): those its agent started, and theirs in turn, that Now knows, each before its
 * own.
 * @param {string} lead @param {(chain: string) => ChatFacts | null} chats @returns {string[]}
 */
export function threadsLed(lead, chats) {
  /** @type {string[]} */
  const out = [];
  const seen = new Set([lead]);
  /** @param {string} chain */
  const walk = (chain) => {
    for (const t of chats(chain)?.threads || []) {
      if (seen.has(t)) continue;
      seen.add(t);
      if (!chats(t) || leadOf(t, chats) !== lead) continue;
      out.push(t);
      walk(t);
    }
  };
  walk(lead);
  return out;
}

/** An agent's row of a thread's (`thread`) as a line under the thread in its lead's group, in its row's words. @param {NowRow} r @returns {NowLine} */
const agentLine = (r) => ({ key: r.key, thread: String(r.thread), name: r.agent || r.title, at: r.at, ...(r.ranOn ? { ranOn: r.ranOn } : {}), fact: r.fact, tone: r.tone });

/**
 * Whether a thread's line in its lead's group (`withThreads`) finished and was seen, so its lead's finished line holds it
 * where its own threads are settled too (labels.js `finishedWords`; the owner's of 12-02): nothing of it at work or
 * waiting for you, and no failure — a row `made` for it, which stays seen (`stayRow`), not one finished since you
 * looked —, and no agent of it that asks you or failed under it.
 * @param {NowRow} t
 */
export const threadSettled = (t) => t.group === "done" && !!t.stay && t.tone !== "error" && !t.under.length;

/** When a row stands among its group's rows, newest first: a lead's group at its newest, the lead or a thread. @param {NowRow} r */
export const groupAt = (r) => Math.max(r.at, ...(r.threads || []).map((t) => t.at));

/**
 * A thread in its lead's group as `withThreads` places it: its row, where it stands by itself (`rank`) and where it puts
 * its group (`puts`), its own threads (`kids`); with them, where it stands among its siblings (`best`, `newest`), and
 * whether it and all of them finished and were seen (`settled`).
 * @typedef {{ row: NowRow, rank: number, puts: number, kids: ThreadNode[], best: number, newest: number, settled: boolean }} ThreadNode
 */

/**
 * The chat a thread stands under in its lead's group: the nearest above it (`ChatFacts`' `threadOf`) the group holds —
 * the lead, or a thread of it.
 * @param {string} chain @param {string} lead @param {ReadonlyMap<string, unknown>} held @param {(chain: string) => ChatFacts | null} chats
 */
function standsIn(chain, lead, held, chats) {
  const seen = new Set([chain]);
  for (let up = chats(chain)?.threadOf || ""; up && !seen.has(up); up = chats(up)?.threadOf || "") {
    if (up === lead || held.has(up)) return up;
    seen.add(up);
  }
  return lead;
}

/**
 * Now's rows with each lead and its threads one group (the owner's design of 11-30, "Left bar, limits and threads",
 * screen 8): the lead's row, its threads in it (`threads`) — each its chat's own row, its agents at work under it, then
 * its agents' that ask you or failed, in their rows' words (`NowLine`'s `fact`) —, each thread's own threads right after
 * it a second step in, and theirs at that step too, saying whose they are (`ofWords`), as the project tree draws them
 * (labels.js `threadPlaces`). Siblings at each step stand those that need you first, then those at work, then the rest,
 * newest first, each by itself and its own threads: a thread whose own needs you rises with it. Those finished and seen
 * (`threadSettled`) go behind the lead's finished line (`behind`), each with its own; a thread with one of its own that
 * has not stays a line above it. The group stands under the highest of its rows — Needs you, Working, Done — at its
 * newest (`groupAt`); a lead or a thread with nothing going of its own is a row `made` for it, which puts the group
 * nowhere. A thread is never a row of its own; a lead's own agents' rows and its flows' stand as they did. The lead's
 * line counts all its threads first: "3 threads working" where every one works. A lead whose work stretch waits on
 * threads between its turns (`NowRow`'s `waitsOn`) says how many after the count, and nothing more of them — "4 threads
 * · waits on 2", then what else it waits for ("· waiting for 1 command") —, its age its stretch's.
 * @param {{ needs: NowRow[], works: NowRow[], done: NowRow[] }} g
 * @param {{ chats: (chain: string) => ChatFacts | null, made: (chain: string) => NowRow }} o
 * @returns {{ needs: NowRow[], works: NowRow[], done: NowRow[] }}
 */
export function withThreads(g, o) {
  const all = [...g.needs, ...g.works, ...g.done];
  /** Per-pass memoization of `o.chats(chain)` so nested thread walks never recompute `chatFacts` repeatedly. @type {Map<string, ChatFacts | null>} */
  const factCache = new Map();
  /** @param {string} chain */
  const chats = (chain) => {
    if (factCache.has(chain)) return factCache.get(chain) ?? null;
    const f = o.chats(chain);
    factCache.set(chain, f);
    return f;
  };
  /** @type {Map<string, string>} */
  const leads = new Map();
  /** @param {string} chain */
  const lead = (chain) => {
    let l = leads.get(chain);
    if (l === undefined) leads.set(chain, (l = leadOf(chain, chats)));
    return l;
  };
  /** Whether a row is its group's: a thread's any, a lead's its chat's own. @param {NowRow} r @param {string} l */
  const ofGroup = (r, l) => r.chain !== l || r.key === `chat:${l}`;
  // The groups Now holds: a thread's row brings its lead's, a lead's own row its threads.
  /** @type {Map<string, Set<string>>} */
  const groups = new Map();
  for (const r of all) {
    if (!r.chain || r.space) continue;
    const l = lead(r.chain);
    if (!ofGroup(r, l)) continue;
    let members = groups.get(l);
    if (!members) groups.set(l, (members = new Set(threadsLed(l, chats))));
    if (r.chain !== l) members.add(r.chain);
  }
  for (const [l, members] of groups) if (!members.size) groups.delete(l);
  if (!groups.size) return g;
  /** Each chat's rows in a group. @type {Map<string, NowRow[]>} */
  const rowsOf = new Map();
  /** @type {Set<NowRow>} */
  const taken = new Set();
  for (const r of all) {
    if (!r.chain || r.space || !groups.has(lead(r.chain)) || !ofGroup(r, lead(r.chain))) continue;
    let bucket = rowsOf.get(r.chain);
    if (!bucket) rowsOf.set(r.chain, (bucket = []));
    bucket.push(r);
    taken.add(r);
  }
  /** @type {{ needs: NowRow[], works: NowRow[], done: NowRow[] }} */
  const out = { needs: g.needs.filter((r) => !taken.has(r)), works: g.works.filter((r) => !taken.has(r)), done: g.done.filter((r) => !taken.has(r)) };
  for (const [l, members] of groups) {
    const own = rowsOf.get(l)?.[0] || null;
    // Each thread by its own row — its chat's, else its flow's that asks you —, its agents' that ask you or failed as
    // lines under it; where it stands by itself, and where it puts its group (made: nowhere).
    /** @type {Map<string, ThreadNode>} */
    const nodes = new Map([...members].map((chain) => {
      const mine = rowsOf.get(chain) || [];
      const line = mine.filter((r) => !r.thread).sort((a, b) => rankOf(a) - rankOf(b) || Number(b.key === `chat:${chain}`) - Number(a.key === `chat:${chain}`))[0] || null;
      const asks = mine.filter((r) => !!r.thread);
      const made = line || o.made(chain);
      const row = { ...made, under: [...made.under, ...asks.map(agentLine)] };
      const asking = asks.length ? 0 : Infinity;
      return [chain, { row, rank: Math.min(rankOf(row), asking), puts: Math.min(line ? rankOf(line) : Infinity, asking), kids: [], best: Infinity, newest: 0, settled: false }];
    }));
    // Each under the chat it stands under in the group; then siblings in their order at each step, each by itself and its
    // own threads.
    /** @type {ThreadNode[]} */
    const top = [];
    for (const [chain, t] of nodes) {
      const up = standsIn(chain, l, nodes, chats);
      (up === l ? top : /** @type {ThreadNode} */ (nodes.get(up)).kids).push(t);
    }
    /** @param {ThreadNode} a @param {ThreadNode} b */
    const order = (a, b) => a.best - b.best || b.newest - a.newest;
    /** @param {ThreadNode} t */
    const weigh = (t) => {
      for (const k of t.kids) weigh(k);
      t.kids.sort(order);
      t.best = Math.min(t.rank, ...t.kids.map((k) => k.best));
      t.newest = Math.max(t.row.at, ...t.kids.map((k) => k.newest));
      t.settled = threadSettled(t.row) && t.kids.every((k) => k.settled);
    };
    for (const t of top) weigh(t);
    top.sort(order);
    // As drawn: those that stand as lines, each before its own — at the first step under the lead, at the second under its
    // thread there, however far down it stands —, and those behind the finished line, each finished branch from the first
    // step again. Where it is drawn under another chat than the one that started it, its byline says whose it is.
    /** @type {NowRow[]} */
    const lines = [];
    /** @type {NowRow[]} */
    const behind = [];
    /** @param {ThreadNode[]} list @param {number} depth @param {string} col  the chat its step hangs from @param {NowRow[]} into */
    const lay = (list, depth, col, into) => {
      for (const t of list) {
        if (into === lines && t.settled) {
          lay([t], 1, l, behind);
          continue;
        }
        const chain = t.row.chain;
        const f = chats(chain);
        const by = f?.startedBy || f?.threadOf || "";
        const ofWords = by !== col ? f?.ofWords || threadOfWords({ threadOf: by }, [{ id: by, title: chats(by)?.title || null }]) : "";
        into.push({ ...t.row, stepIn: Math.min(depth, THREAD_STEPS), ...(ofWords ? { ofWords } : {}), ...(into === behind ? { behind: true } : {}) });
        lay(t.kids, depth + 1, depth < THREAD_STEPS ? chain : col, into);
      }
    };
    lay(top, 1, l, lines);
    const threads = [...nodes.values()];
    const head = own || o.made(l);
    const stands = RANKED[Math.min(own ? rankOf(own) : Infinity, ...threads.map((t) => t.puts))] || head.group;
    const n = threads.length;
    const on = own?.waitsOn || null;
    const count = `${n} thread${n === 1 ? "" : "s"}${!on && threads.every((t) => t.row.group === "works") ? " working" : ""}`;
    // A lead made for its group says its threads, and a failure of its own.
    const fact = [count, on ? `waits on ${on.threads}` : "", on ? on.fact : own || head.tone === "error" ? head.fact : ""];
    out[stands].push({ ...head, group: stands, fact: fact.filter(Boolean).join(" · "), threads: [...lines, ...behind] });
  }
  for (const k of RANKED) out[k].sort((a, b) => groupAt(b) - groupAt(a));
  return out;
}

/** What a row shows, for its signature: a lead's threads' too, each where it is drawn. @param {NowRow} r @returns {unknown[]} */
const rowKey = (r) => [r.key, r.group, r.title, r.project, r.where?.text || "", r.where?.title || "", r.apart?.text || "", r.apart?.title || "", r.from || "", r.fact, r.tone, r.tile, r.model, r.icon, onKey(r.ranOn), r.under.map((u) => [u.name, onKey(u.ranOn), u.fact || "", u.tone || ""]), r.stay ? 1 : 0, r.stepIn || 0, r.ofWords || "", r.behind ? 1 : 0, (r.threads || []).map(rowKey)];

/**
 * What a row is for its signature: a draw is skipped while nothing a row shows moved.
 * @param {{ needs: NowRow[], works: NowRow[], done: NowRow[] }} g
 */
export const nowKey = (g) => JSON.stringify([g.needs, g.works, g.done].map((rows) => rows.map(rowKey)));
