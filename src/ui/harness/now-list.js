// @ts-check
// Now, in the left bar (proposal_ux §4.1, D7): Needs you, Working and Done across every project, on top of the
// projects. Its rows are lib/now.js's; this file reads what they need beside the runs list the sidebar already polls —
// each followed turn's newest events (GET /api/runs/:id/events, from the event it read last) and the threads of the
// chats whose agents run (GET /api/sessions/:id/subagents), and of a chat whose agent's failure you have not seen, its
// run gone from the list or not — only while the page is in view, a read at a time per run, and only where the runs
// list says a run moved since, or the feed that a turn moved where it stands (`runMoved`).
// It draws again only when a row's words (`nowKey`) or its age moved, the chat open changed, or a minute passed. A
// row names what to open — the chat, the thread, or the chat whose card asks — and a press opens it, a team's worker
// under its lead its own thread: nothing here answers, starts or sends. The row of the chat open now is marked.
// The left bar's own Now (`place`) decides where its chats stand — here while Now has a row of their own for them, in
// their project otherwise, never both (the Designer's of 10-27, `placeChats`): a chat whose row went stays a quiet
// minute under Done, the chat open until it is left, and while the pointer is on the bar (`held`) none comes or goes;
// the bar draws its list again when one did (`onMoved`). Its chat rows carry the chat's menu and Delete, as its row
// under Projects does.
// When nothing runs and nothing waits, Now folds to one line ("Nothing running · 2 finished today"), the projects up
// under it. The rail's Now (sidebar.js) lists the same rows in a popover.
// A lead and the chats its agent started as threads are one group here (`withThreads`): the lead's row, each thread a
// line one step in under it, a thread's own threads a second step in and never deeper, each thread's agents at work
// one step further than it; the group stands under the highest of them, comes and goes as one, and counts once in
// Now's head and on the rail. Its threads finished and seen fold into one line after the rest, as an opened lead's do
// in the list (`threadLines`). What Now hands its other readers — Your Space, a Space's lanes, Accounts & limits, Alt+N
// — stays a row a chat.
import { h, morphChildren, on } from "../lib/dom.js";
import { api } from "./lib/api.js";
import { ICONS, glyphOf } from "./lib/icons.js";
import { awayWords } from "./lib/desk.js";
import { finishedWords } from "./lib/labels.js";
import { makerMark, makerNamed, makerOf, makerTile } from "./lib/makers.js";
import { DONE_SHOWN, FOLD_TAIL, QUIET_MS, ageOf, behindItsRun, blankFold, chainsThatNeed, chainsWithThreads, foldEvents, groupAt, leadOf, nowKey, nowRows, placeChats, quietWords, readInTurns, runsToFold, stayRow, threadsLed, withThreads } from "./lib/now.js";
import { failureSeen } from "./lib/failures-seen.js";
import { comeBackInShort } from "./lib/come-back.js";
import { readAgents } from "./lib/agents-since.js";
import { standingOf } from "./lib/subagents.js";

const OPEN_KEY = "harness.sidebar.nowOpen";
/** How often a chat's threads are read again while none of them runs (a waiting Apply, a question). */
const THREADS_QUIET_MS = 30_000;
/** How many chats' threads are read at once: the rest wait their turn (`readInTurns`). */
const THREAD_READS = 2;
/** How long a read the feed asks for waits for what moves with it (`readSoon`). */
const SOON_MS = 250;

/** The project chip's colours: one per project, the same on every row and in every window (Your Space's too). */
const CHIP_TONES = ["blue", "orange", "green", "purple", "teal", "pink", "indigo", "yellow"];
/** @param {string} name */
export const chipTone = (name) => {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return CHIP_TONES[n % CHIP_TONES.length];
};

/** No other machine's rows. @type {import("./lib/desk.js").DeskGroups} */
const NONE_MORE = { needs: [], works: [], done: [] };

/**
 * @typedef {import("./lib/now.js").NowRow} NowRow
 * @typedef {import("./lib/desk.js").DeskRow} DeskRow
 * @param {{ chats: (chain: string) => import("./lib/now.js").ChatFacts | null, unread: () => ReadonlySet<string>,
 *   holders: () => ReadonlyMap<string, any>, commands?: () => ReadonlyMap<string, readonly import("./lib/commands.js").CommandRow[]>,
 *   comeBacks?: () => ReadonlyMap<string, import("./lib/come-back.js").ComeBack>, idleWakes?: () => ReadonlyMap<string, import("./lib/come-back.js").IdleWake>,
 *   wakesAgain?: () => ReadonlyMap<string, import("./lib/come-back.js").WakeAgain>, stretches?: () => ReadonlyMap<string, import("./lib/now.js").Stretch>,
 *   flows?: () => ReadonlyMap<string, readonly import("./lib/now.js").FlowAtWork[]>,
 *   apps?: () => readonly import("./lib/now.js").AppRun[], asked?: () => ReadonlyMap<string, { line: string, at: number, working?: boolean }>,
 *   compacting?: () => ReadonlyMap<string, { at: number }>, there?: () => ReadonlyMap<string, { state: string, machine: { name: string } }>,
 *   onOpen: (row: NowRow) => void, onSeen: (chains: string[]) => void,
 *   onCount?: (needs: number, works: number) => void, onRows?: () => void, current?: () => string | null, marked?: () => string | null, seen?: (r: any) => boolean,
 *   call?: typeof api, h?: typeof h,
 *   drawIn?: (host: any, nodes: any[]) => void,
 *   place?: boolean, held?: () => number, onMoved?: () => void, paint?: (draw: () => void) => void,
 *   moveRow?: (chain: string) => { attrs: Record<string, any>, button: HTMLElement } | null,
 *   onMenu?: (row: NowRow, anchor: HTMLElement) => void, onDelete?: (row: NowRow) => void,
 *   named?: (chain: string, title: string) => number | null, card?: (el: HTMLElement, row: NowRow) => void,
 *   more?: () => import("./lib/desk.js").DeskGroups | null, onOpenMore?: (row: DeskRow) => void, onSeenMore?: (rows: DeskRow[]) => void,
 *   askCards?: (row: DeskRow, mk: any, w: { away: string, onOpen: () => void }) => any[], asksKey?: () => string,
 *   hearsProgress?: boolean, finished?: { open: (lead: string) => boolean, fold: (lead: string) => void },
 *   shows?: (row: NowRow) => boolean }} o
 *   `shows`: the rows it lists, every one where it names none (the left bar inside an IDE whose window holds one
 *   project: that project's, sidebar.js `inScope`);
 *   `hearsProgress`: its host hands it the feed's threads' progress (`progressHeard`), so a thread's run's newest event
 *   asks for no read of its threads (the left bar's; the tray's card reads at its ticks alone);
 *   `finished`: whether a lead's finished line stands open, and its press, kept by its host with the lead's line in its
 *   list (the left bar's, sidebar.js `foldFinished`), which draws this Now again — without it, a line opens in this
 *   Now alone until the page goes;
 *   `more`: the other machines' Now (the remote desk of 11-22, lib/desk.js `deskGroups`), drawn among its own rows, each
 *   with its machine's chip and greyed while that machine does not answer — never placed, never this Now's count to the
 *   rail —; `onOpenMore`: one of them pressed; `onSeenMore`: Done's Clear, theirs; `askCards`: the cards of one of
 *   theirs' waiting asks, under its row (desk-inbox.js), and `asksKey` what they would draw, in a word;
 *   `named`: how far a name the side model just gave a chat has written itself in, in ms — null once it is written
 *   (Settings › Experimental): its row's title writes it in, a draw meanwhile patching it in place; `card`: a chat's
 *   row given its hover card (the left bar's, lib/chat-card.js), which says what its parts' tooltips said — without
 *   it, the row's tooltip says them;
 *   `comeBacks`: each chat's come-back while it waits (lib/now.js), its row's age slot saying how long until it;
 *   `idleWakes`: each chat's check-in on its agent idle while its command runs (lib/now.js), its row's fact saying when;
 *   `wakesAgain`: each chat whose woken turn failed while Filament waits to try it again (lib/now.js), its row's fact
 *   saying when;
 *   `stretches`: each chat's work stretch while it goes on (lib/now.js), its row's age counted from its start;
 *   `asked`: the page's chats whose message a card stopped, each needing you in its card's words — or at work, the page
 *   making room for that message or sending it again (lib/now.js); `compacting`: the chats whose compaction is written
 *   between their turns, each under Working while it is (lib/now.js); `there`: the threads on another machine whose
 *   stand-ins here have rows of their own, by their state there (lib/now.js);
 *   `onSeen`: Clear's chains, marked seen; `onCount`: the rail's badge, when the counts move — the other machines' rows
 *   with this computer's, as Now's head counts them; `onRows`: what a row shows moved, drawn — a lead's Threads pane and
 *   its button read each thread's state from the rows (sidebar.js `chatNow`); `current`: the chain of
 *   the chat open now, which stays placed, and whose own row (not its threads') is marked — unless `marked` says
 *   another, or none (a Space on screen: the reviewer of 10-29); `seen`: whether a thread's failure was seen
 *   (lib/failures-seen.js, the page's own); `h`: what draws its
 *   elements (the page's, or a test's fake DOM; the tray's card draws the same rows, HarnessV3-Native NA3b); `drawIn`:
 *   how a draw goes into its host — in place (dom.js `morphChildren`, the page's: a row drawn again is the element
 *   that stood, so the pointer resting on it keeps its hover and a press on it lands; the owner's of 11-01), or a fake
 *   DOM's own.
 *   `place`: this is the left bar's Now, which decides where the bar's chats stand; `held`: until when moves wait (the
 *   pointer on the bar), 0 when none; `onMoved`: a chat came or went, so the bar draws its list again; `paint`: how its
 *   own draws are made — the bar's moves each row from where it stood (bar-flight.js); `onMenu`, `onDelete`: a chat
 *   row's right-click and its Delete key, the bar's own.
 */
export function createNow(o) {
  /** The chain whose row is marked: the page's, else the chat open. */
  const marked = () => (o.marked ? o.marked() : o.current?.() || null);
  const call = o.call || api;
  const mk = o.h || h;
  const drawIn = o.drawIn || morphChildren;
  const seen = o.seen || failureSeen;
  /** runId → its fold. @type {Map<string, import("./lib/now.js").RunFold>} */
  const folds = new Map();
  /** chain → its threads, as the list route last answered. @type {Map<string, any[]>} */
  const threads = new Map();
  /** chain → when its threads were read. @type {Map<string, number>} */
  const threadsAt = new Map();
  /** @type {import("./lib/now.js").RunRow[]} */
  let runs = [];
  /** A row a chat, as Now's other readers take them. @type {{ needs: NowRow[], works: NowRow[], done: NowRow[] }} */
  let groups = { needs: [], works: [], done: [] };
  /** The same with each lead's threads in its row (`withThreads`): what Now draws and counts. */
  let grouped = groups;
  /** What the bar's Now draws (`viewOf`): the groups whole, or what stands here. */
  let view = groups;
  /** The other machines' rows as last read (`o.more`). @type {import("./lib/desk.js").DeskGroups} */
  let more = NONE_MORE;
  /**
   * The chats that stand in the bar's Now: chain → when its row went (0 while Now has one) — a lead's group by its lead
   * (`leadOf`). @type {Map<string, number>}
   */
  let placed = new Map();
  /** The threads that stand here with their lead, which `placed` holds: thread → its lead. @type {Map<string, string>} */
  let placedWith = new Map();
  /** The next settle is the person's own press (Fold, Clear, Earlier): nothing waits for the pointer. */
  let forced = false;
  /** A chat the next settle starts without (`home`), so its going is a move the bar draws. @type {string | null} */
  let sentHome = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let settleTimer;
  let drawnKey = "";
  let drawnAt = 0;
  /** The counts the rail's badge was last told: needs, works. */
  let counted = [-1, -1];
  let reading = false;
  /** The quiet line pressed open: the Done rows under it. */
  let quietOpen = false;
  /** Earlier pressed open: every Done row. */
  let earlier = false;
  /** The leads whose finished line stands open in this Now alone, where its host keeps none (`o.finished`). @type {Set<string>} */
  const finishedHere = new Set();
  /** Whether a lead's finished line stands open (`threadLines`). @param {string} lead */
  const finishedOpen = (lead) => (o.finished ? o.finished.open(lead) : finishedHere.has(lead));
  /** A lead's finished line pressed: opened or folded — by its host, which draws this Now again —, and drawn. @param {string} lead */
  const foldFinished = (lead) => {
    if (o.finished) {
      o.finished.fold(lead);
      return;
    }
    if (!finishedHere.delete(lead)) finishedHere.add(lead);
    refresh();
  };
  let open = true;
  try { open = localStorage.getItem(OPEN_KEY) !== "0"; } catch {}

  const el = mk("section", { class: "now", "aria-label": "Now" });

  /**
   * Each followed turn's newest count of events the feed said (`runMoved`): a list read that set out before the move
   * and lands after it numbers the turn's newest lower, and is not taken for it. @type {Map<string, number>}
   */
  const eventsHeard = new Map();
  /** A turn's newest count of events: the list's, or the feed's where that is newer. @param {import("./lib/now.js").RunRow} r */
  const newestOf = (r) => Math.max(Number(r.events) || 0, eventsHeard.get(r.id) || 0);
  /** Fold a turn's events read since the last one, or its newest tail on a first read. @param {import("./lib/now.js").RunRow} r */
  async function readFold(r) {
    const had = folds.get(r.id);
    // A turn that waits on you says nothing more until it is answered: one read is enough.
    if (had && r.status === "paused") return;
    // Nothing since the event it read last, as the list or the feed numbers the run's newest: nothing to read.
    const newest = newestOf(r);
    if (had && had.n >= newest) return;
    const f = had || blankFold();
    const since = Math.max(f.n, newest - FOLD_TAIL);
    const page = await call(`/runs/${encodeURIComponent(r.id)}/events?since=${since}&limit=${FOLD_TAIL}`).catch(() => null);
    if (!page) return;
    foldEvents(f, Array.isArray(page.events) ? page.events : []);
    folds.set(r.id, f);
  }
  /** The followed turns whose fold is being read: run id → read again once it lands, as it moved meanwhile. @type {Map<string, boolean>} */
  const foldReads = new Map();
  /**
   * A followed turn's fold read on (`readFold`), a read at a time per turn: one asked while its read is on its way is read
   * again once that lands, as the runs list then says it. @param {string} id
   */
  async function foldOn(id) {
    if (foldReads.has(id)) return void foldReads.set(id, true);
    try {
      for (let again = true; again; ) {
        foldReads.set(id, false);
        const r = runs.find((x) => x.id === id);
        if (!r) break;
        await readFold(r);
        again = foldReads.get(id) === true;
      }
    } finally {
      foldReads.delete(id);
    }
  }

  /** A chat's threads. @param {string} chain */
  async function readThreads(chain) {
    const moved = threadRuns(chain);
    const heard = threadsHeard.get(chain) || 0;
    // As the rows that moved since this page's last read of the chat's list (`readAgents`).
    const r = await readAgents(chain, call).catch(() => null);
    threadsAt.set(chain, Date.now());
    if (r) {
      const list = Array.isArray(r.subagents) ? r.subagents : [];
      threads.set(chain, list);
      // One that ended asks nothing more, and no progress says so: where it stood goes with it (`progressHeard`).
      for (const t of list) if (t.status !== "running") threadStands.delete(`${chain}\n${t.id}`);
      // One read a moment before its record caught up with its run's end (`behindItsRun`), or before the feed's newest
      // word on its threads (`threadsMoved`), is read again at the next poll.
      if (list.some((t) => behindItsRun(t, runs)) || (threadsHeard.get(chain) || 0) !== heard) threadsSaw.delete(chain);
      else threadsSaw.set(chain, moved);
    }
  }

  /** chain → its threads' runs as the list said them at its threads' last read (`threadRuns`). @type {Map<string, string>} */
  const threadsSaw = new Map();
  /** chain → how often the feed said its threads moved (`threadsMoved`), so a read asked before its newest word knows it. @type {Map<string, number>} */
  const threadsHeard = new Map();
  /**
   * Where a chat's threads' runs stand in the runs list: each one's id, state and end, and its newest event where this
   * Now hears no feed — a thread's ask is an event of its run. One that hears the feed's progress (`hearsProgress`,
   * `progressHeard`) leaves the events out: a thread's every call is one, and Now draws none of them.
   * @param {string} chain
   */
  const threadRuns = (chain) =>
    runs.filter((r) => r.kind === "subagent" && String(r.meta?.chain || "") === chain).map((r) => `${r.id}:${r.status}:${r.endedAt ?? ""}${o.hearsProgress ? "" : `:${r.events ?? ""}`}`).join(",");
  /** chain + thread → where its progress said it stands (`standingOf`), for those that ask or hold their changes. @type {Map<string, string>} */
  const threadStands = new Map();
  /** Where a thread with nothing asked and nothing held stands. */
  const STANDS_FREE = standingOf(null);

  /**
   * Whether a chat's threads are due a read: each poll its threads' runs moved — one began, asked or ended, and the end of
   * the last that ran is a move too (the drive of 11-01: unread, Now said its agent at work for up to half a minute after
   * it answered) —, or the feed said one moved (`threadsMoved`: its record, what it asks); else every half a minute.
   * @param {string} chain
   */
  const threadsDue = (chain) => !threads.has(chain) || threadRuns(chain) !== threadsSaw.get(chain) || Date.now() - (threadsAt.get(chain) || 0) >= THREADS_QUIET_MS;

  /**
   * The runs list's newest answer: the rows from what is known, then the reads it calls for, then the rows again.
   * @param {import("./lib/now.js").RunRow[]} list
   */
  async function update(list) {
    runs = Array.isArray(list) ? list : [];
    refresh();
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (reading) return void (readOwed = true);
    reading = true;
    try {
      const follow = runsToFold(runs);
      for (const id of [...folds.keys()]) if (!follow.some((r) => r.id === id)) folds.delete(id);
      for (const id of [...eventsHeard.keys()]) if (!follow.some((r) => r.id === id)) eventsHeard.delete(id);
      // A chat whose thread needs you, or whose agent's failure you have not seen, is read on, its run gone from the list or not.
      const chains = [...new Set([...chainsWithThreads(runs), ...chainsThatNeed(threads, seen)])];
      for (const c of [...threads.keys()]) if (!chains.includes(c)) { threads.delete(c); threadsAt.delete(c); threadsSaw.delete(c); }
      for (const c of [...threadsHeard.keys()]) if (!chains.includes(c)) threadsHeard.delete(c);
      for (const k of [...threadStands.keys()]) if (!chains.includes(k.slice(0, k.indexOf("\n")))) threadStands.delete(k);
      await Promise.all([...follow.map((r) => foldOn(r.id)), readInTurns(chains.filter(threadsDue), readThreads, THREAD_READS)]);
    } finally {
      reading = false;
    }
    refresh();
    // What was asked while these reads were on their way is read now, from the list as it stands.
    if (readOwed) {
      readOwed = false;
      readSoon();
    }
  }
  /** A read asked while one was on its way (`update`): it is read once that lands. */
  let readOwed = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let soonTimer = null;
  /**
   * What the feed said moved read a moment from now, from the runs list as it stands — the threads of a chat whose thread
   * began, asked or ended (`threadsMoved`) —, without a read of the list: one read for what moves together.
   */
  const readSoon = () => {
    if (soonTimer) return;
    soonTimer = setTimeout(() => {
      soonTimer = null;
      void update(runs);
    }, SOON_MS);
  };

  /**
   * The rows again; drawn when one moved, or a minute on for the ages. The bar's own Now settles where its chats stand
   * first, and tells the bar when one came or went, which draws its list with this.
   * @param {boolean} [force]  the person's own press: nothing waits for the pointer
   */
  function refresh(force = false) {
    const all = nowRows({ runs, folds, threads, chats: o.chats, unread: o.unread(), holders: o.holders(), commands: o.commands?.() || new Map(), comeBacks: o.comeBacks?.() || new Map(), idleWakes: o.idleWakes?.() || new Map(), wakesAgain: o.wakesAgain?.() || new Map(), stretches: o.stretches?.() || new Map(), flows: o.flows?.() || new Map(), apps: o.apps?.() || [], asked: o.asked?.() || new Map(), compacting: o.compacting?.() || new Map(), there: o.there?.() || new Map(), seen, now: Date.now() });
    const shows = o.shows;
    groups = shows ? { needs: all.needs.filter((r) => shows(r)), works: all.works.filter((r) => shows(r)), done: all.done.filter((r) => shows(r)) } : all;
    grouped = withThreads(groups, { chats: o.chats, made: (c) => stayRow(c, 0, { runs, chats: o.chats }) });
    const pressed = force || forced;
    forced = false;
    if (o.place && settle(pressed)) o.onMoved?.();
    view = viewOf();
    more = o.more?.() || NONE_MORE;
    // A row's age as it reads: it moves with the clock, and with what it counts from — a chat's work stretch heard after
    // its row was drawn, as a page that loads afresh hears it. Another machine's rows, and whether it answers, too.
    const t = Date.now();
    const theirs = [...more.needs, ...more.works, ...more.done];
    const ages = [...view.needs, ...view.works, ...view.done, ...theirs].map((r) => (r.due ? "" : ageOf(r.at, t))).join(",");
    // Earlier pressed too: the other machines' Done past their newest three moves nothing else (the review of s1b).
    // What its head says too: folded, the bar's Now draws no row, and its head is read from every one (`headOf`).
    const said = headOf();
    // Which leads' finished lines stand open, its own or its host's press (`finishedOpen`).
    const opened = [...view.needs, ...view.works, ...view.done, ...grouped.needs, ...grouped.works, ...grouped.done].filter((r) => r.threads?.length && finishedOpen(r.chain)).map((r) => r.chain).join(",");
    const k = `${nowKey(view)}\0${nowKey(more)}\0${theirs.map((r) => `${r.machine.status}:${r.machine.name}:${r.machine.color}:${r.machine.icon}`).join(",")}\0${ages}\0${marked() || ""}\0${open}\0${earlier}\0${opened}\0${o.asksKey?.() ?? ""}\0${said.quiet ? `quiet:${quietWords(grouped.done, t)}:${grouped.done.length}` : `needs:${said.needing}`}`;
    if (k === drawnKey && Date.now() - drawnAt < 60_000) return;
    drawnKey = k;
    draw();
    o.onRows?.();
    // What needs you and what works anywhere, as Now's head counts it — a lead's group once —: the other machines' rows
    // too, and told as only theirs move (the hunt on s1b).
    const needs = grouped.needs.length + more.needs.length;
    const works = grouped.works.length + more.works.length;
    if (needs !== counted[0] || works !== counted[1]) {
      counted = [needs, works];
      o.onCount?.(needs, works);
    }
  }

  /**
   * The chats Now has a row of their own for: every one that needs you or works, and Done's newest three (all once
   * Earlier is pressed) — a lead's group by its lead, once.
   */
  function wantedOf() {
    const own = (/** @type {NowRow[]} */ rows) => rows.filter((r) => !r.thread && !r.space).map((r) => r.chain);
    const done = own(grouped.done);
    return new Set([...own(grouped.needs), ...own(grouped.works), ...(earlier ? done : done.slice(0, DONE_SHOWN))]);
  }

  /**
   * Where the bar's chats stand now (`placeChats`); true when one came or went. A lead and its threads stand as one, by
   * their lead (`leadOf`): its threads stand where it does, and the chat open keeps its whole group. The next look is set
   * for the first quiet minute that runs out, and for the end of a hold that keeps a move waiting.
   * @param {boolean} force
   */
  function settle(force) {
    const t = Date.now();
    const until = force ? 0 : Number(o.held?.()) || 0;
    const opened = o.current?.() || null;
    const current = opened && leadOf(opened, o.chats);
    const wanted = wantedOf();
    const home = sentHome && leadOf(sentHome, o.chats);
    sentHome = null;
    // A chat placed before it was known as a thread stands by its lead now, as long as the longest of them.
    /** @type {Map<string, number>} */
    const from = new Map();
    for (const [c, went] of placed) {
      const l = leadOf(c, o.chats);
      if (l === home) continue;
      const had = from.get(l);
      from.set(l, had === undefined ? went : had === 0 || went === 0 ? 0 : Math.max(had, went));
    }
    const next = placeChats(from, wanted, { now: t, current, open, held: until > t });
    // A chat gone from the bar (deleted, archived) stays nowhere.
    for (const [c, went] of next) if (went && !o.chats(c)) next.delete(c);
    /** @type {Map<string, string>} */
    const withLead = new Map();
    for (const l of next.keys()) for (const c of threadsLed(l, o.chats)) withLead.set(c, l);
    const moved = next.size !== placed.size || [...next.keys()].some((c) => !placed.has(c)) || withLead.size !== placedWith.size || [...withLead.keys()].some((c) => !placedWith.has(c));
    placed = next;
    placedWith = withLead;
    clearTimeout(settleTimer);
    const quiet = [...placed].filter(([c, went]) => went > 0 && c !== current).map(([, went]) => went + QUIET_MS);
    const waits = until > t && ([...wanted].some((c) => !placed.has(c)) || quiet.some((at) => at <= t));
    const due = [...(waits ? [until] : []), ...quiet].filter((at) => at > t);
    if (due.length) settleTimer = setTimeout(() => refresh(), Math.min(...due) - t + 50);
    return moved;
  }

  /**
   * What this Now draws: every group whole, or — the bar's own — a chat's row only where it stands here, with those that
   * stay a while (`stayRow`) under Done, newest first — or, at work, under Working. A lead that stays a while stays with
   * its threads, as one group.
   */
  function viewOf() {
    if (!o.place) return grouped;
    // A Space's button running is no chat's: it stands here alone.
    const here = (/** @type {NowRow} */ r) => !!r.thread || !!r.space || placed.has(r.chain);
    const rows = [...grouped.needs, ...grouped.works, ...grouped.done].filter((r) => !r.thread && !r.space);
    const rowed = new Set(rows.flatMap((r) => [r.chain, ...(r.threads || []).map((t) => t.chain)]));
    const stays = [...placed].filter(([c]) => !rowed.has(c)).map(([c, since]) => stayRow(c, since, { runs, chats: o.chats }));
    const stay = withThreads({ needs: [], works: stays.filter((r) => r.group === "works"), done: stays.filter((r) => r.group === "done") }, { chats: o.chats, made: (c) => stayRow(c, 0, { runs, chats: o.chats }) });
    const newest = (/** @type {NowRow} */ a, /** @type {NowRow} */ b) => groupAt(b) - groupAt(a);
    return {
      needs: grouped.needs.filter(here),
      works: [...grouped.works.filter(here), ...stay.works].sort(newest),
      done: [...grouped.done.filter(here), ...stay.done].sort(newest),
    };
  }

  /** Done's Clear: each marked seen — a lead's threads with it — and, the person's own press, home at once — but the chat open, which stays until it is left. */
  function clearDone() {
    if (o.place) {
      for (const r of grouped.done) if (placed.has(r.chain)) placed.set(r.chain, -Infinity);
      for (const [c, went] of placed) if (went) placed.set(c, -Infinity);
      forced = true;
    }
    o.onSeen(grouped.done.flatMap((r) => [r.chain, ...(r.threads || []).map((t) => t.chain)]));
    // Another machine's, seen there: each goes from here as its machine's list says it next.
    if (more.done.length) o.onSeenMore?.(more.done);
    // Where marking them seen drew nothing again, they go all the same.
    if (forced) refresh();
  }

  /** A row's title; one the side model just gave, writing itself in (`o.named`). @param {NowRow} r */
  const titleOf = (r) => {
    const since = r.thread || r.space ? null : o.named?.(r.chain, r.title) ?? null;
    return mk("span", { class: `now-title${since != null ? " is-named" : ""}` }, r.title);
  };
  /**
   * A row: its tile, its title, its project and its fact, its age; workers folded under a lead; in the bar's own Now,
   * another machine's asks' cards under its row (`bar`: the rail's popover is drawn once, and a card's press moves it).
   * @param {NowRow} r @param {number} now @param {boolean} placing @param {boolean} [bar]
   */
  function rowEl(r, now, placing, bar = false) {
    // Another machine's row (lib/desk.js): its machine's chip leads its line, it is greyed while that machine does not
    // answer, and a press opens it there — no menu, no Delete, no mark of this computer's.
    const there = /** @type {any} */ (r).machine ? /** @type {DeskRow} */ (r) : null;
    const away = there ? awayWords(there.machine) : "";
    // Whose model its chat or its agent runs on, its maker's tile (ui-marks; its group's head says what it needs); a row
    // about no chat's model, or one nothing names the model of, its glyph's.
    const maker = r.ranOn ? makerOf(r.ranOn) : null;
    // A chat's row with a hover card (`o.card`) wears no tooltip on its parts: the card says them.
    const carded = !!o.card && !there && !r.thread && !r.space && !!r.chain;
    const tile = maker && makerNamed(maker)
      ? makerTile(mk, maker, { tip: !carded })
      : mk("span", {
        class: `now-tile t-${r.tile}`,
        ...(r.tile === "model" ? { style: `--tile:${(maker || makerOf(r.model)).hue}` } : {}),
        html: /** @type {any} */ (ICONS)[r.icon] || ICONS.messageSquare,
      });
    const line = mk("span", { class: "now-line" },
      there
        ? mk("span", { class: `now-machine c-${there.machine.color}`, title: away || `On ${there.machine.name}` },
          mk("span", { class: "now-machine-ic", html: glyphOf(there.machine.icon) }), mk("span", { class: "now-machine-name" }, there.machine.name))
        : null,
      r.project ? mk("span", { class: `now-proj c-${chipTone(r.project)}` }, r.project) : null,
      mk("span", { class: `now-fact${r.tone ? ` ${r.tone}` : ""}` }, r.fact));
    // Where its chat works — a worktree's branch —, so chats of one project tell apart (the owner's of 10-31), and what
    // that place holds not on main yet, the mark its row under Projects wears too: a line of their own under the chip,
    // as a row under Projects has in a narrow bar — beside the chip they squeezed what the chat does out of the line.
    // Their hovers say the place whole. A chat another machine's agents started here says whose, first, as its row under
    // Projects does — at work, it stands here alone.
    const place = r.from || r.where || r.apart
      ? mk("span", { class: "now-line now-place" },
        r.from
          ? mk("span", { class: "now-where now-from", title: carded ? null : "Another machine's agents started this chat here" }, mk("span", { class: "now-where-ic", html: ICONS.bot }), mk("span", { class: "now-where-text" }, r.from))
          : null,
        r.where
          ? mk("span", { class: "now-where", title: carded ? null : r.where.title }, mk("span", { class: "now-where-ic", html: ICONS.gitBranch }), mk("span", { class: "now-where-text" }, r.where.text))
          : null,
        r.apart ? mk("span", { class: "now-apart", title: carded ? null : r.apart.title }, r.apart.text) : null)
      : null;
    const current = !r.thread && !!r.chain && r.chain === marked();
    // Finished since you looked, among those that stay seen (the bar's Done holds both).
    const unread = placing && r.group === "done" && !r.stay ? mk("span", { class: "now-unread", title: carded ? null : "Finished since you looked" }) : null;
    // Keyed (`data-key`) as the bar flies it: drawn again, a row is the element that stood, its handlers this draw's.
    const flip = there ? there.key : r.thread || r.space ? `now:${r.key}` : `chat:${r.chain}`;
    const go = () => (there ? o.onOpenMore?.(there) : o.onOpen(r));
    const move = there || r.thread || r.space ? null : o.moveRow?.(r.chain);
    const row = mk("div", {
      ...move?.attrs,
      class: `now-row is-${r.group}${current ? " is-current" : ""}${r.stay ? " is-stay" : ""}${there ? " is-there" : ""}${away ? " is-away" : ""}`,
      role: "button",
      tabindex: "0",
      "data-key": flip,
      "data-flip": flip,
      ...(there || r.thread || r.space ? {} : { "data-chain": r.chain }),
      ...(there ? { "data-machine": there.machine.id } : {}),
      ...(current ? { "aria-current": "page" } : {}),
      title: carded ? null : [r.title, there ? `on ${there.machine.name}` : "", r.project, r.from, r.where?.text, r.apart?.title, r.fact, away].filter(Boolean).join(" · "),
      onclick: go,
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); }
        else if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && o.onMenu && !there && !r.thread && !r.space) {
          e.preventDefault();
          o.onMenu(r, /** @type {HTMLElement} */ (e.currentTarget));
        }
        else if (e.key === "Delete" && o.onDelete && !there && !r.thread && !r.space) { e.preventDefault(); o.onDelete(r); }
      },
    }, tile,
      mk("span", { class: "now-text" }, titleOf(r), line, place),
      // A come-back's row says how long until it, where another row says how long since (the Designer's of 10-27).
      mk("span", { class: "now-age" }, unread, r.due ? comeBackInShort(r.due, now) : ageOf(r.at, now)), move?.button);
    if (carded) o.card?.(row, r);
    if (o.onMenu && !there && !r.thread && !r.space) {
      // The row the menu opens on is the one pressed: the element that stands, whichever draw made the handler.
      on(row, "contextmenu", (/** @type {MouseEvent} */ e) => {
        e.preventDefault();
        o.onMenu?.(r, /** @type {HTMLElement} */ (e.currentTarget || row));
      });
    }
    // Another machine's asks under its row in Needs you, answered here (desk-inbox.js), and its Bring back card there or
    // in Done (desk-work.js): the row and its cards one.
    const cards = there && bar && o.askCards ? o.askCards(there, mk, { away, onOpen: go }) : [];
    if (cards.length) return mk("div", { class: "now-crew now-asks", "data-key": `crew:${flip}` }, row, ...cards);
    // A lead's threads one step in, joined by a thin line, theirs a second step in, each with its agents one step further
    // (the owner's design of 11-30, screen 8), those finished and seen behind one line; its own agents first, under its
    // row as any chat's.
    const led = r.threads?.length
      ? mk("div", { class: "now-threads", "data-key": `threads:${flip}` }, ...threadLines(r, now))
      : null;
    if (!r.under.length && !led) return row;
    return mk("div", { class: "now-crew", "data-key": `crew:${flip}` }, row, ...r.under.map((u) => lineEl(u, r, now)), led);
  }

  /**
   * A line under a row: an agent at work for its chat — under a thread in its lead's group (`sub`), one step further in,
   * and there an agent of the thread's that asks you or failed says so in place of its age, in its tone.
   * @param {import("./lib/now.js").NowLine} u @param {NowRow} r  the row it is under @param {number} now @param {boolean} [sub]
   */
  function lineEl(u, r, now, sub = false) {
    /** Its own thread, in its chat. */
    const go = () => o.onOpen({ ...r, key: u.key, chain: r.chain, thread: u.thread, title: u.name, under: [] });
    const title = `Open its thread: ${u.name}${u.yours ? " — you started it" : ""}${u.fact ? ` · ${u.fact}` : ""}`;
    const badge = u.tone === "asks" ? "needs" : u.tone === "error" ? "err" : null;
    return mk("div", {
      class: `now-under${sub ? " is-sub" : ""}`, role: "button", tabindex: "0", "data-key": `line:${u.key}`, "data-flip": `line:${u.key}`, title, onclick: go,
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); }
      },
    },
      // An agent's maker's mark, turning in its ring while it works — one that asks you or failed wears its badge —; one
      // whose model is not known, a spinner.
      u.ranOn
        ? makerMark(mk, makerOf(u.ranOn), badge ? { small: true, badge } : { small: true, run: true })
        : mk("span", { class: "now-under-spin", html: ICONS.loader }),
      mk("span", { class: "now-under-name" }, u.name),
      // Between the name and the age, so a cut name never hides it (the Designer's answer of 10-27).
      u.yours ? mk("span", { class: "now-under-tag" }, "yours") : null,
      u.fact ? mk("span", { class: `now-fact${u.tone ? ` ${u.tone}` : ""}` }, u.fact) : mk("span", { class: "now-age" }, ageOf(u.at, now)));
  }

  /**
   * A thread's line in its lead's group (the owner's design of 11-30, screen 8): its maker's mark in its state — turning
   * while it works, its badge where it needs you, failed or is done —, its title, whose thread it is where it is drawn
   * under another chat than the one that started it ("Thread of …", as the project tree says it), and what it asks or
   * where it failed in its tone (orange where it needs you), else its age. A press opens its chat; the chat open now is
   * marked, and a chat's menu and Delete are its, as on its row.
   * @param {NowRow} t @param {number} now
   */
  function threadEl(t, now) {
    const current = t.chain === marked();
    const go = () => o.onOpen(t);
    const badge = t.tone === "error" ? "err" : t.group === "needs" ? "needs" : t.group === "done" ? "done" : null;
    const line = mk("div", {
      class: `now-under now-thread${current ? " is-current" : ""}${t.ofWords ? " has-of" : ""}`,
      role: "button",
      tabindex: "0",
      "data-key": `chat:${t.chain}`,
      "data-flip": `chat:${t.chain}`,
      "data-chain": t.chain,
      ...(current ? { "aria-current": "page" } : {}),
      title: [t.title, t.ofWords, t.fact].filter(Boolean).join(" · "),
      onclick: go,
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); }
        else if (e.key === "Delete" && o.onDelete) { e.preventDefault(); o.onDelete(t); }
      },
    },
      makerMark(mk, makerOf(t.ranOn), badge ? { small: true, badge } : { small: true, run: true }),
      mk("span", { class: "now-under-name" }, t.title),
      t.ofWords
        ? mk("span", { class: "now-where now-of" }, mk("span", { class: "now-where-ic", html: ICONS.messagesSquare }), mk("span", { class: "now-where-text" }, t.ofWords))
        : null,
      t.tone ? mk("span", { class: `now-fact ${t.tone}` }, t.fact) : mk("span", { class: "now-age" }, ageOf(t.at, now)));
    if (o.onMenu) {
      on(line, "contextmenu", (/** @type {MouseEvent} */ e) => {
        e.preventDefault();
        o.onMenu?.(t, /** @type {HTMLElement} */ (e.currentTarget || line));
      });
    }
    return line;
  }

  /**
   * A lead's threads in its group, each with its agents under it (the owner's of 12-02): those that stand as lines — at
   * work, waiting for you, failed, finished since you looked, or above one of their own that does —, then those finished
   * and seen folded into one line (lib/now.js `behind`), which opens them under it, as an opened lead's in the list
   * (sidebar.js `finishedRows`).
   * @param {NowRow} r @param {number} now
   */
  function threadLines(r, now) {
    const threads = r.threads || [];
    const behind = threads.filter((t) => t.behind);
    if (!behind.length) return stepped(threads, now);
    const opened = finishedOpen(r.chain);
    return [...stepped(threads.filter((t) => !t.behind), now), finishedEl(r.chain, behind.length, opened), ...(opened ? stepped(behind, now) : [])];
  }

  /**
   * Threads in the order they are drawn (lib/now.js `withThreads`), each at its step: one at the first step with its
   * agents under it, then those at the second step after it — its own, and theirs — in a group of their own, joined by
   * a thin line from its mark, as the project tree's second step is (sidebar.js `rowsOf`).
   * @param {NowRow[]} list @param {number} now @returns {HTMLElement[]}
   */
  function stepped(list, now) {
    const lineOf = (/** @type {NowRow} */ t) => [threadEl(t, now), ...t.under.map((u) => lineEl(u, t, now, true))];
    /** @type {HTMLElement[]} */
    const out = [];
    for (let i = 0; i < list.length; ) {
      const t = list[i++];
      const own = [];
      while (i < list.length && (list[i].stepIn || 1) > 1) own.push(list[i++]);
      out.push(...lineOf(t));
      if (own.length) out.push(mk("div", { class: "now-threads is-step2", "data-key": `threads:chat:${t.chain}` }, ...own.flatMap(lineOf)));
    }
    return out;
  }

  /**
   * A lead's finished line in its group: "12 finished" (labels.js `finishedWords`), a check where a thread's mark stands;
   * a press on it, or on its chevron, opens them under it and folds them again (`foldFinished`).
   * @param {string} lead @param {number} n @param {boolean} opened
   */
  function finishedEl(lead, n, opened) {
    const press = () => foldFinished(lead);
    return mk("div", {
      class: "now-under now-done",
      role: "button",
      tabindex: "0",
      "aria-expanded": String(opened),
      "data-key": `finished:${lead}`,
      "data-flip": `finished:${lead}`,
      onclick: press,
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(); }
      },
    },
      mk("span", { class: "now-done-ic", html: ICONS.check }),
      mk("span", { class: "now-under-name" }, finishedWords(n)),
      mk("button", {
        class: "now-done-fold",
        type: "button",
        title: opened ? "Fold its finished threads" : "Show its finished threads",
        "aria-expanded": String(opened),
        html: opened ? ICONS.chevronDown : ICONS.chevronRight,
        onclick: (/** @type {Event} */ e) => {
          e.stopPropagation();
          press();
        },
        // Its own press, not the line's.
        onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); },
      }));
  }

  /**
   * A group's head: its mark, its name, and Done's Clear where it would clear a row. @param {"needs" | "works" | "done"} g
   * @param {boolean} [clearable]
   */
  function groupHead(g, clearable = true) {
    const mark = g === "works" ? mk("span", { class: "now-gspin", html: ICONS.loader }) : mk("span", { class: `now-gdot ${g}` });
    const clear = g === "done" && clearable
      ? mk("button", { class: "now-clear", type: "button", title: "Mark them all seen", onclick: () => clearDone() }, "Clear")
      : null;
    return mk("div", { class: "now-group", "data-key": `group:${g}`, "data-flip": `group:${g}` }, mark, g === "needs" ? "Needs you" : g === "works" ? "Working" : "Done", clear);
  }

  /**
   * The groups' rows into `host`: Needs you, Working, Done — Done's newest three, the rest under Earlier. The bar's own
   * Now draws what stands in it: its Done whole, Earlier counting those still home.
   * @param {HTMLElement} host @param {{ bar?: boolean }} [w]  `bar`: the left bar's own Now
   */
  function fill(host, w = {}) {
    const placing = !!(w.bar && o.place);
    const g = w.bar ? view : grouped;
    const now = Date.now();
    /** Its own rows and the other machines' as one, newest first. @param {NowRow[]} own @param {NowRow[]} theirs */
    const both = (own, theirs) => (theirs.length ? [...own, ...theirs].sort((a, b) => b.at - a.at) : own);
    /** The other machines' Done: their newest three, all once Earlier is pressed. */
    const theirDone = earlier ? more.done : more.done.slice(0, DONE_SHOWN);
    const needs = both(g.needs, more.needs);
    const works = both(g.works, more.works);
    /** @type {HTMLElement[]} */
    const nodes = [];
    if (needs.length) nodes.push(groupHead("needs"), ...needs.map((r) => rowEl(r, now, placing, !!w.bar)));
    if (works.length) nodes.push(groupHead("works"), ...works.map((r) => rowEl(r, now, placing)));
    const shown = both(placing || earlier ? g.done : g.done.slice(0, DONE_SHOWN), theirDone);
    if (shown.length) {
      // The bar's Done row of the chat open stays until it is left (`clearDone`): a Clear that would move nothing is none.
      const opened = placing ? o.current?.() : null;
      const lead = opened ? leadOf(opened, o.chats) : null;
      const clearable = !lead || shown.some((r) => leadOf(r.chain, o.chats) !== lead);
      // Another machine's Done row carries its Bring back card too: its turn ended with changes waiting there.
      nodes.push(groupHead("done", clearable), ...shown.map((r) => rowEl(r, now, placing, !!w.bar)));
      const own = placing ? (earlier ? 0 : grouped.done.filter((r) => !r.thread && !placed.has(r.chain)).length) : earlier ? 0 : Math.max(0, g.done.length - DONE_SHOWN);
      const left = own + more.done.length - theirDone.length;
      if (left > 0) {
        nodes.push(mk("button", {
          class: "now-earlier", type: "button", "data-key": "now-earlier", "data-flip": "now-earlier",
          onclick: () => {
            earlier = true;
            if (o.place) refresh(true);
            else draw();
          },
        }, `Earlier (${left})`));
      }
    }
    drawIn(host, nodes);
  }

  /** Its rows drawn again, through the bar's `paint` where it has one. */
  function draw() {
    drawnAt = Date.now();
    if (o.paint) o.paint(paint);
    else paint();
  }

  /**
   * What Now's head says, read from every row whether Now shows it or not: whether it is quiet — nothing needs you or
   * works, here or on the other machines; the bar's Done shows by itself, so its Now is quiet only when it holds nothing
   * at all, another machine's rows none —, and how many need you, here and on the other machines: a lead's group once.
   */
  function headOf() {
    const theirs = more.needs.length + more.works.length + more.done.length;
    const quiet = o.place
      ? !grouped.needs.length && !grouped.works.length && !grouped.done.length && !view.done.length && !theirs
      : !grouped.needs.length && !grouped.works.length && !more.needs.length && !more.works.length;
    return { quiet, needing: grouped.needs.length + more.needs.length };
  }

  function paint() {
    const { quiet, needing } = headOf();
    const chevron = (/** @type {boolean} */ down) => mk("span", { class: "now-chev", html: down ? ICONS.chevronDown : ICONS.chevronRight });
    if (quiet) {
      const words = quietWords(grouped.done, Date.now());
      const head = mk("button", {
        class: "lb-sec now-head is-quiet",
        type: "button",
        "data-flip": "now-head",
        "aria-expanded": String(quietOpen),
        disabled: !grouped.done.length ? "" : undefined,
        onclick: () => { quietOpen = !quietOpen; draw(); },
      }, mk("span", { class: "lb-sec-name" }, "Now"), mk("span", { class: "now-quiet" }, words), grouped.done.length ? chevron(quietOpen) : null);
      const body = mk("div", { class: "now-body" });
      if (quietOpen) fill(body);
      drawIn(el, [head, body]);
      return;
    }
    const head = mk("button", {
      class: "lb-sec now-head",
      type: "button",
      "data-flip": "now-head",
      "aria-expanded": String(open),
      // Folded, the bar's chats all stay home, each its mark on its row.
      title: open ? (o.place ? "Fold Now: every chat stays in its project" : "Fold Now") : "Show Now",
      onclick: () => {
        open = !open;
        try { localStorage.setItem(OPEN_KEY, open ? "1" : "0"); } catch {}
        if (o.place) refresh(true);
        else draw();
      },
    }, mk("span", { class: "lb-sec-name" }, "Now"),
      needing ? mk("span", { class: "now-count", title: `${needing} need${needing === 1 ? "s" : ""} you` }, String(needing)) : null,
      mk("span", { class: "grow" }), chevron(open));
    const body = mk("div", { class: "now-body" });
    if (open) fill(body, { bar: true });
    drawIn(el, [head, body]);
  }

  return {
    el,
    update,
    refresh,
    /** The rows into another host: the rail's popover. @param {HTMLElement} host */
    fill: (host) => fill(host),
    /** The first row that needs you, for Alt+N; null when nothing does. */
    next: () => groups.needs[0] || null,
    /** A chat's own row — needs you, working, done — else one of its threads'; null where Now has none. @param {string} chain */
    rowOf: (chain) => {
      const all = [...groups.needs, ...groups.works, ...groups.done];
      return all.find((r) => r.chain === chain && !r.thread) || all.find((r) => r.chain === chain) || null;
    },
    /** What a chat waits on you for, in its Needs you row's words — its own before its threads'; "" when nothing. @param {string} chain */
    factOf: (chain) => (groups.needs.find((r) => r.chain === chain && !r.thread) || groups.needs.find((r) => r.chain === chain))?.fact || "",
    /** Whether a chat stands in the bar's Now — drawn here, a thread with its lead, and not in its project. @param {string} chain */
    stands: (chain) => !!o.place && (placed.has(chain) || placedWith.has(chain)),
    /**
     * A chat with nothing left to show here goes home to its project at once, open or not, with its lead's group: Not now
     * gave its message back, so nothing ran and nothing finished (the owner's of 11-01). One Now still has a row for
     * stays.
     * @param {string} chain
     */
    home(chain) {
      if (!o.place || !(placed.has(chain) || placedWith.has(chain))) return;
      sentHome = chain;
      forced = true;
      refresh();
    },
    /**
     * The feed said a chat's thread moved — its record changed, as when a check Filament ran ends, which the runs list
     * never shows (the review of 11-01: its agent read at work up to half a minute after) —: its threads are read in a
     * moment (`readSoon`), and a read on its way now is read again. @param {string} chain
     */
    threadsMoved(chain) {
      threadsHeard.set(chain, (threadsHeard.get(chain) || 0) + 1);
      threadsSaw.delete(chain);
      readSoon();
    },
    /**
     * A thread's progress on the feed (`subagent-progress`): where it moved where the thread stands — it asks you or its
     * lead, or that ended, its changes held or let go — its chat's threads are read in a moment (`threadsMoved`); its
     * live line alone, its round and its call, moves nothing here. @param {any} msg
     */
    progressHeard(msg) {
      if (msg?.type !== "subagent-progress" || !msg.chainId || !msg.id) return;
      const chain = String(msg.chainId);
      const key = `${chain}\n${msg.id}`;
      const stands = standingOf(msg.progress);
      if (stands === (threadStands.get(key) ?? STANDS_FREE)) return;
      if (stands === STANDS_FREE) threadStands.delete(key);
      else threadStands.set(key, stands);
      this.threadsMoved(chain);
    },
    /**
     * The feed said a turn the runs list holds moved where it stands (`run-moved`, services/runs.js `sayMoved`): its count
     * of events taken, and the turn's fold read on from the event it read last, if Now follows it — the list is not read
     * again for it. Out of sight, nothing is read: the list's read as the page shows again reads it.
     * @param {string} id @param {number} events
     */
    async runMoved(id, events) {
      const r = runs.find((x) => x.id === id);
      if (!r) return;
      if (events > (eventsHeard.get(id) || 0)) eventsHeard.set(id, events);
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (!runsToFold(runs).some((x) => x.id === id)) return;
      await foldOn(id);
      refresh();
    },
    get needs() { return groups.needs.length; },
    get works() { return groups.works.length; },
    /** Done's rows, for a quiet line of its own (`quietWords`). */
    get done() { return groups.done; },
    /** Its three groups as they stand: Your Space's Today reads them (S5b). */
    groups: () => groups,
    /**
     * The other machines' rows the bar's Now shows now, by key: none while it is folded, their Done's newest three until
     * Earlier is pressed — the rest stand in their projects (one chat, one place; the review of s1b).
     * @returns {Set<string>}
     */
    theirsShown: () => (open ? new Set([...more.needs, ...more.works, ...(earlier ? more.done : more.done.slice(0, DONE_SHOWN))].map((r) => r.key)) : new Set()),
  };
}
