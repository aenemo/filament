// @ts-check
// The left bar (proposal_ux §3.2, §4.1): the top bar (Hide, the Settings gear), New chat and Search (→ the command
// center), Your Space once a Space is extended (HarnessV4_Space_Plan S5b: its count the chats' that need you and every
// project's kept rows), then the one scroll region (the owner's of 11-01): Now (now-list.js: what needs you, what works,
// what finished, every project; D7) — under the rest while "Now on top" is off —, Pinned while something is, and
// Projects (the archive's chats grouped by memory project, or by time) under a header with Add project and the
// filter menu (Group by, Sort by, Now on top, Show archived, Rounds and agents, Expand or collapse all: V6) — and the
// Library at the foot (Agents, Skills, Memory, Plugins & Connectors, Artifacts, each with its count: V4; and
// Accounts & limits, with a bar per account and how many can run now in place of a count: the owner's of 12-02), which
// folds as Now does (the owner's word of 10-26). One chat, one place (the Designer's of 10-27, on the owner's words:
// "two same things showing at the same time is not a good design"): a chat Now has a row of its own for stands there and
// not under its project or Pinned, and a pinned chat stands under Pinned alone — so it is selected in one place. It
// rises into Now when its work starts and goes home after its quiet minute, never while the pointer is on the bar, each
// move drawn as a flight (bar-flight.js); folded, Now leaves every chat home, a folded project's head marking one of
// its own at work. Each project's folder takes its chip's colour, the chip a row in Now names it by. A chat row
// carries every state (an error dot, an unread dot, a running spinner, the orange dot of a chat that waits for you, the
// pin on hover, the context menu); wide — the bar dragged past 300 px, or a window 2200 px or wider — each row gets a
// second line, where it works and what it does. A team on the side of a chat stands under its row, "↳ BugHunters" with
// a "side" tag and its state (HarnessV4_Tasks U13-D5). Hidden (Ctrl+B), the bar leaves its rail: New chat, Search, Now with
// its count (pointing at it lists Now; a press opens the row picked), Projects, the Library's six and Settings. A chat
// that has no archive row yet — its first turn is streaming — is drawn as a local row under its project from what the
// developer typed, so a chat is visible from its first message; the archive's row replaces it when the record lands.
// Live marks come from the /api/events fan-out (each run's move, `run-moved`; a run's chain mapped once from the runs list).
import { h, morph, morphChildren, placeChildren, same, setHtml, standing } from "../lib/dom.js";
import { api } from "./lib/api.js";
import { onBus } from "./lib/bus.js";
import { pageShown, whenPageShown } from "./lib/page-shown.js";
import { atWork, deskHidden, listedProjectName, onConfigMoved, setDeskHidden, state } from "./state.js";
import { thereLine, thereRowWords, thereState } from "./lib/threads-pane.js";
import { sessionAge, rowMoment, timelineBucket, workingWords, fromAgentsWords, threadsNested, threadParent, threadOfWords, THREAD_STEPS, threadsBelow, pinnedRows, threadPlaces, threadsFolded, threadsFinished, finishedWords, firstMessageName, whereLine, apartMark, placeSaid, localProject, chipProject, branchWords, placeName, sideChatsUnder, projectCountWords } from "./lib/labels.js";
import { ICONS, glyphOf, icon } from "./lib/icons.js";
import { menu, confirmDialog, dialog, tooltip, popover, toast, hoverCard } from "./lib/ui.js";
import { copyText } from "./lib/clipboard.js";
import { chatMenuItems } from "./lib/chat-menu.js";
import { routeFor } from "./lib/router.js";
import { chatCard, chatCardFacts } from "./lib/chat-card.js";
import { chipTone, createNow } from "./now-list.js";
import { awayWords, deskGroups, deskListKey, deskMarks, deskProjects, deskRoute, deskShows, ownKeysOf, readDesk } from "./lib/desk.js";
import { createDeskInbox } from "./desk-inbox.js";
import { createDeskWork } from "./desk-work.js";
import { holdersWhileSent, thereFact } from "./lib/now.js";
import { wakeAgainFact, wakeAgainTitle } from "./lib/come-back.js";
import { makerMark, makerOf, runOn } from "./lib/makers.js";
import { accountName, cap, limitsGlance, whenWords } from "../lib/accounts.js";
import { barsSvg } from "./widgets/kit.js";
import { barHold, notePlaces, playMoves } from "./bar-flight.js";
import { WORDS } from "./lib/words.js";
import { agentsCount } from "./lib/agent-cards.js";
import { AGENTS_LABEL } from "../lib/agents-page.js";
import { needYouWords, yourCount } from "./lib/your-space.js";
import { deleteOwnSpace, newSpaceSheet } from "./space/new-space.js";
import { ROUTINES, WATCHERS } from "./space/dashboards.js";
import { tabOf } from "./lib/space-dashboards.js";
import { backWords, lanePlaces } from "./lib/space-view.js";
import { gitMovedFor } from "./lib/git-moved.js";
import { updateNotice } from "./lib/update-notice.js";
import { starNotice } from "./lib/star-notice.js";
import { communityNotice } from "./lib/community-notice.js";
import { ideNotice } from "./lib/ide-notice.js";
import { tourNotice } from "./lib/tour-notice.js";
import { movedNotice } from "./lib/moved-notice.js";
import { comboOf } from "./shortcuts.js";
import { archiveChat } from "./archive-chat.js";
import { createProjectMoves } from "./move-project.js";
import { newChildThread } from "./child-thread.js";
import { childProblem, dropProblem, tiedOf } from "./lib/thread-drop.js";
import { threadsBackWords } from "./lib/thread-archive.js";
import { HOST, confirmHostProject } from "./lib/host-profile.js";

const ORG_KEY = "harness.organize";
const INTERNAL_KEY = "harness.sidebar.internal";
const SORT_KEY = "harness.sidebar.sort";
const NOW_TOP_KEY = "harness.sidebar.nowTop";
/** Whether the Library at the foot is open: "0" folded (the owner's word of 10-26), anything else open. */
const LIB_OPEN_KEY = "harness.sidebar.libraryOpen";
/**
 * The leads whose threads stand open under them, by chat (a JSON list, the newest LEADS_KEPT): any other lead stands
 * folded (the owner's design of 11-30, "Left bar, limits and threads", screen 8).
 */
const LEADS_OPEN_KEY = "harness.sidebar.leadsOpen";
const LEADS_KEPT = 500;
/**
 * The leads whose finished line stands open, its threads finished and seen drawn under it, by chat (a JSON list, the
 * newest LEADS_KEPT), in the list and in Now alike: any other lead's stands folded (the owner's of 12-02).
 */
const FINISHED_OPEN_KEY = "harness.sidebar.finishedOpen";
/** What a non-interactive row is, in a word, for its badge. */
const KIND_LABEL = { tick: "round", subagent: "agent" };
/**
 * The Library's six (proposal_ux §4.1, §4.15; Plugins, HarnessV4_SpacesPlugins_Plan B5, and Connectors, the
 * Designer's of 10-26, one row since the owner's of 11-09; Accounts & limits, the owner's design of 12-01): each
 * page's name, glyph and what it holds.
 */
const LIBRARY = /** @type {const} */ ([
  { id: "agents", label: AGENTS_LABEL, icon: "atSign", tip: "Your orchestrators and worker agents, and the models each runs on by default" },
  { id: "skills", label: "Skills", icon: "wandSparkles", tip: "What every agent knows how to do" },
  { id: "memory", label: "Memory", icon: "brain", tip: "What Filament knows" },
  { id: "plugins", label: "Plugins & Connectors", icon: "puzzle", tip: "Your connectors (MCP servers) and Claude Code's and Codex's plugins: the tools your chats reach" },
  { id: "artifacts", label: "Artifacts", icon: "shapes", tip: "The pages your agents made" },
  { id: "accounts", label: "Accounts & limits", icon: "gauge", tip: "How much of each coding agent's plan is left, when it resets, and what is spending it" },
]);
/** How many of its chats' marks a folded project's head shows before saying how many more (the owner's answer of 12-01). */
const STACK_MARKS = 3;
/** How long the Library's counts stand before a look at the bar reads them again. */
const LIBRARY_FRESH_MS = 120_000;

/** How long a press on the list may hold its redraw. */
const PRESS_HOLD_MS = 3000;
/** How long a pointer resting on the bar holds its moves between Now and the projects. */
const REST_MS = 10_000;
/** How long a name the side model gave a chat takes to write itself in on its row (harness.css `.sess-title.is-named`). */
export const NAMED_MS = 900;
/** How long the page holds such a name over a list read asked before it came: longer than any read takes. */
const NAMED_HOLD_MS = 60_000;

/**
 * A Space's apps and dashboards as rows under it (the owner's idea of 10-29), each as its tab said it — "Pulse · draft",
 * paused, a red dot where a source it reads fails or a script it runs waits for your Keep, its tip their words.
 * @param {any[]} list  `GET /api/spaces`'s apps of one Space @param {number} now
 */
export const appRowsOf = (list, now) =>
  list.map((d) => {
    const t = tabOf(d, now);
    return { key: String(d.name), label: t.label, tip: t.tip, cls: [t.draft ? "is-draft" : "", t.paused ? "is-paused" : ""].filter(Boolean).join(" "), dot: t.fault || t.held, dotSays: t.fault ? "couldn't read" : "waits for your Keep", ic: d.type === "app" ? ICONS.appWindow : ICONS.layoutDashboard };
  });

/**
 * Plugins & Connectors' count: the plugins installed, and the connectors of all chats that are no plugin's — a plugin's
 * come with it, so each thing counts once (the owner's of 11-09); a switch left for a server that is gone (`orphan`) is
 * no connector. Null where a list was not read.
 * @param {any} plugins  `GET /api/plugins/installed` @param {any} connectors  `GET /api/mcp-servers?scope=all`
 * @returns {number | null}
 */
export const pluginsCount = (plugins, connectors) =>
  plugins && connectors
    ? (Array.isArray(plugins.plugins) ? plugins.plugins.length : 0) + (Array.isArray(connectors.servers) ? connectors.servers.filter((/** @type {any} */ s) => s && !s.plugin && !s.orphan).length : 0)
    : null;

/** The empty left bar of a view-only device's page (p4-view-ui): it starts nothing, so it offers no folder nor Space. */
export const VIEW_ONLY_BAR_WORDS = "This device is view-only: it reads this Filament's chats, and starts none.";

/**
 * @param {HTMLElement} host
 * @param {{ onNew: () => void, onOpen: (session: any) => void, onSelectChat: (id: string) => void,
 *   onChanged: () => void, onReveal?: () => void,
 *   onProjectMove?: (r: any) => void, movePending?: (id: string) => boolean,
 *   onAddProject?: () => void, onRename?: (s: any, title: string) => void, onToast?: (msg: string, kind?: string) => void,
 *   onForkSession?: (s: any) => void, onLoadSession?: (s: any) => void, onSearch?: () => void, onSettings: () => void,
 *   onLibrary?: (page: "agents" | "skills" | "memory" | "artifacts" | "plugins" | "accounts") => void, onSpace?: (project: string, tab?: string) => void,
 *   limits?: { rows: () => import("../lib/accounts.js").AgentRow[], listen: (fn: () => void) => () => void },
 *   onSpacePlaces?: (project: string) => void,
 *   onYourSpace?: () => void,
 *   onOpenThread?: (session: any, thread: string) => void, onOpenFolder?: () => void,
 *   askedChats?: () => ReadonlyMap<string, { line: string, at: number, working?: boolean }>,
 *   compactingChats?: () => ReadonlyMap<string, { at: number }>,
 *   onHide: () => void, onProjectGone?: (cwd: string) => void, onDeleted?: (id: string) => void, onAtWork?: () => void, onNow?: () => void, onCount?: (needs: number, works: number) => void,
 *   onCommands?: () => void, onComeBacks?: () => void, onSpaces?: () => void, viewOnly?: () => boolean,
 *   openActs?: (id: string) => Partial<import("./lib/chat-menu.js").MenuActs> | null,
 *   openThere?: (machine: { id: string, name: string, flags: readonly string[] }, route: string) => void,
 *   tour?: { shows: () => boolean, open: () => void, letGo: () => unknown },
 *   moved?: { kind: import("./lib/moved-notice.js").MovedKind, lines: () => string[], open: () => void, letGo: () => unknown }[] }} cb
 *   `askedChats`: the
 *   page's chats whose message a card stopped, each with its card's question, which Now lists as needing you — or at
 *   work, room made for that message or the message gone again; `compactingChats`: the chats whose compaction is
 *   written between their turns, and when it began, which Now lists under Working; `onDeleted`: a chat
 *   deleted here, gone from the archive; `onAtWork`: who is at work moved — a run began or ended, a turn's holder came
 *   or went (state.js `atWork`); `onNow`: what the bar knows of a chat moved — a row of Now (it waits for you, works or
 *   rests), or where it works as git read it (`chatNow` reads both); `onCount`: how many of Now's rows need you and how
 *   many work, as the rail's badge says them; `onCommands`: the five-second read set the running
 *   commands right (E38-D4);
 *   `onComeBacks`: it set the chats' come-backs right (the Designer's of 10-27), or their tries again at a failed woken
 *   turn, read or heard; `onSpaces`: which projects have a Space,
 *   and the Spaces of your own, moved (`spaceFor`); `viewOnly`: the page is a view-only device's, which starts nothing
 *   — no project added, no folder opened, no Space made (p4-view-ui); `openThere`: another machine's chat opened —
 *   shown in place beside the bar (lib/desk-guest.js), else on its machine's whole page; `limits`: the coding agents'
 *   accounts, whose bars and count Accounts & limits' row shows (the app's accounts keeper); `tour`: the card that asks
 *   to open the welcome tour (lib/tour-notice.js), drawn again as the configuration moves; `moved`: the cards that each say
 *   what an update's move moved (lib/moved-notice.js: Teams to orchestrators), drawn
 *   again the same way
 * @param {HTMLElement | null} [rail]  the rail the hidden bar leaves (shell.js); its buttons are drawn here
 */
export function createSidebar(host, cb, rail = null) {
  let organizeBy = "workspace";
  let showArchived = false;
  let showInternal = false;
  let nowOnTop = true;
  let sortBy = "updated";
  /** @type {Set<string>} projects archived from the tree; their sessions stay out unless "Archived" is on */
  let archivedProjects = new Set();
  try {
    // "machine" groups by machine first, where the desktop app keeps another (the remote desk of 11-22).
    const org = localStorage.getItem(ORG_KEY);
    organizeBy = org === "grouped" || org === "machine" ? org : "workspace";
    showInternal = localStorage.getItem(INTERNAL_KEY) === "1";
    sortBy = localStorage.getItem(SORT_KEY) === "created" ? "created" : "updated";
    nowOnTop = localStorage.getItem(NOW_TOP_KEY) !== "0";
  } catch {}
  /** @param {string} key @param {string} value */
  const keep = (key, value) => { try { localStorage.setItem(key, value); } catch {} };

  let query = "";
  // Drawn in place (dom.js `morphChildren`; the owner's of 11-01: buttons blinking under a resting pointer, presses
  // lost): a part drawn again is the element that stood, keyed by `data-key`, its words and handlers the newest draw's.
  // So what holds an element of the list finds the one that stands, never one a draw made.
  const list = h("div", { class: "sess-list" });
  /** @type {Map<string, HTMLDetailsElement>} project id → its <details> as it stands, for expand/collapse all */
  const projectEls = new Map();
  /** A project's expand state the developer set by hand — a draw (a run's mark that moved, a list read) rebuilds the
   * list; without this the groups snapped back to their default open/closed each time. */
  const openState = new Map();
  /** The leads whose threads stand open under them (`LEADS_OPEN_KEY`), kept across reloads. @type {Set<string>} */
  let leadsOpen = new Set();
  try {
    const opened = JSON.parse(localStorage.getItem(LEADS_OPEN_KEY) || "[]");
    leadsOpen = new Set(Array.isArray(opened) ? opened.map(String) : []);
  } catch {}
  /** The leads whose finished line stands open (`FINISHED_OPEN_KEY`), kept across reloads as their fold is. @type {Set<string>} */
  let finishedOpen = new Set();
  try {
    const opened = JSON.parse(localStorage.getItem(FINISHED_OPEN_KEY) || "[]");
    finishedOpen = new Set(Array.isArray(opened) ? opened.map(String) : []);
  } catch {}
  /**
   * What a project's parts that show who is at work in it draw again, by project — its folded head's mark, its Space
   * row's count —, from the last draw's facts into the parts that stand: a turn that begins or ends draws those and its
   * chat's rows, not the bar (`patchChats`). @type {Map<string, (() => void)[]>}
   */
  const atWorkParts = new Map();
  /** How many times the bar was drawn whole: a patch that set off a whole draw has nothing left to do. */
  let draws = 0;
  /**
   * What each chat that waits for you was drawn waiting on (`now.factOf`), by chat: a question that changes while the
   * run stays paused moves nothing the list hears, and the tick draws that chat's rows again (`paintAges`).
   * @type {Map<string, string>}
   */
  const factsSaid = new Map();
  // Now's place in the bar's one scroll region: over the projects, or under them while "Now on top" is off (the owner's of
  // 11-01: a slot of its own, at most 45% of the bar, filled with a chat's dozen agents at work, and the projects under it
  // had a strip of their own to scroll in).
  const nowTop = h("div", { class: "now-slot" });
  const nowBottom = h("div", { class: "now-slot is-foot" });
  // A press on the list or on Now holds their redraw until the press ends (the performance Hunter's find of 10-25, Now's
  // rows the Hunter's of 10-27): the list is drawn anew whole, a chat's rows anew as its turn begins or ends, Now each
  // time its round line moves on, and a row replaced while a pointer is down on it lost its click. Held a few seconds at
  // most, for a release the page never hears. Moves wait while the pointer is on the bar or a menu it opened (the Designer's of 10-27): a
  // pointer that rests REST_MS lets them go, and leaving plays them at once (bar-flight.js barHold).
  let drawHeld = false;
  /** Now's own draw that came during a press, drawn once it ends. @type {(() => void) | null} */
  let nowHeld = null;
  const hold = barHold(host, [list, nowTop, nowBottom], {
    rest: REST_MS,
    press: PRESS_HOLD_MS,
    onLeave: () => now.refresh(),
    // After the release's click, which reaches the row it pressed.
    onRelease: () => {
      if (drawHeld || nowHeld) setTimeout(() => { if (drawHeld) draw(); else if (nowHeld) paintNow(nowHeld); }, 0);
    },
  });
  /** Why the list's last load failed, said in its place until a load succeeds; null if it did. @type {string | null} */
  let loadFailed = null;
  /** The chats' list has been read once: until then nothing is known to be missing, so no draw says the bar is empty. */
  let listRead = false;
  /**
   * The one project the bar keeps to inside an IDE whose window holds it (lib/host-profile.js): its chats alone in the
   * list, in Now and in a search; no other project's group, no Space of your own, no Add project. As the server places
   * the IDE's folder and knows its project (lib/host-profile.js `confirmHostProject`: a worktree's folder stands in its
   * main folder's), read once with the list's first read — again with the next where it failed. Undefined until read;
   * null for every project — no IDE's, or a folder the server places in no project it knows.
   * @type {import("./lib/host-profile.js").HostProject | null | undefined}
   */
  let scope = HOST.project ? undefined : null;
  const readScope = () => (scope !== undefined ? Promise.resolve() : confirmHostProject(api).then((p) => { scope = p; }));
  /** A read of the sessions list kept to the bar's one project, where it keeps to one. @param {string} path */
  const inScopeRead = (path) => (scope ? `${path}&project=${encodeURIComponent(scope.id)}` : path);
  /**
   * Whether the list shows a chat's row: every one, or kept to one project, that project's — and a chat of this page's
   * no project holds yet (a new chat's first turn), which the server places in it as it is sent; one of another
   * project's a link opened stands in Now alone. @param {any} s
   */
  const rowInScope = (s) => !scope || String(s.project || "") === scope.id || (!!s.local && !projectIds().has(String(s.project || "")));
  /**
   * Whether Now lists a row: every one, or where the bar keeps to one project, its chats' and its Space's — a chat of
   * this page's too, which it started or opened; before the project is read, this page's alone.
   * @param {import("./lib/now.js").NowRow} r
   */
  const inScope = (r) => {
    if (scope === null) return true;
    if (r.space) return !!scope && String(r.space.project) === scope.id;
    const s = scope ? sessionsIndex().get(r.chain) || listedWhole.get(r.chain) : null;
    return s ? String(s.project || "") === scope?.id : !!chatByChain(r.chain);
  };
  /** The teams' chats on the side of a chat (HarnessV4_Tasks U13-D5), as the sessions list answers `kind=team`: each
   * stands under its chat's row. @type {any[]} */
  let sideChats = [];
  /** The list of the person's chats as last read whole — no search, not the Archived view —, by id: Now names a chat by it. @type {Map<string, any>} */
  let listedWhole = new Map();
  /** The reads of the list asked, whole or of a few chats (`loadEnded`), numbered in the order they were asked. */
  let asks = 0;
  /** The newest read of the whole list's number: a read of a few chats asked before it is older. */
  let wholeAsk = 0;
  /** The list holds the whole list's chats, not a search's or the Archived view's: a chat read alone may go into it. */
  let listIsWhole = false;
  /** @typedef {{ ask: number, row: any, side: boolean }} Merged  a chat read alone: its read's number, and the row it
   *  put in the list (a team's on a chat's side), null where it put none */
  /** The chats read alone and put in the list (`loadEnded`), or held for the whole read on its way. @type {Map<string, Merged>} */
  const mergedAt = new Map();
  /** A list with each chat read put in its place, those new to it in theirs, newest first as the whole list orders them.
   * @param {any[]} list @param {Map<string, any>} fresh */
  const putRead = (list, fresh) => {
    if (!fresh.size) return list;
    const held = new Set(list.map((s) => String(s.id)));
    return [...list.map((s) => fresh.get(String(s.id)) || s), ...[...fresh].filter(([c]) => !held.has(c)).map(([, s]) => s)]
      .sort((a, b) => (Number(b.lastAt) || 0) - (Number(a.lastAt) || 0));
  };
  /** Each chat's teams on its side, as the last draw read them. @type {ReturnType<typeof sideChatsUnder>} */
  let under = new Map();
  /**
   * Each chat's threads drawn under its row (labels.js `threadsNested`), as the last draw placed them: a lead's those that
   * stand, then those behind its finished line (`threadsFinished`). @type {Map<string, any[]>}
   */
  let threadsUnder = new Map();
  /** Where each thread drawn under a chat stands (labels.js `threadPlaces`): its lead, its step in, whether it stands deeper. @type {ReturnType<typeof threadPlaces>} */
  let threadAt = new Map();
  /**
   * Each lead's threads finished and seen, behind its finished line, as the last draw split them (labels.js
   * `threadsFinished`); none for a lead with none. @type {Map<string, { lines: any[], heads: any[], behind: any[] }>}
   */
  let finishedOf = new Map();
  /** The chats the last draw stood under Pinned (labels.js `pinnedRows`): each pinned chat and its threads, in no project. @type {Set<string>} */
  let pinnedApart = new Set();
  /**
   * A thread finished and seen, which its lead's finished line holds (the owner's of 12-02): nothing at work in it,
   * nothing waiting for you, its last run not failed, and nothing it finished since you looked — the marks its row wears
   * otherwise (`rowFacts`). @param {any} t
   */
  const settledThread = (t) => {
    const id = String(t.id);
    return !state.pausedChains.has(id) && !state.holders.get(id) && !atWork(id, chatFor(t)) && !state.erroredChains?.has(id) && !state.unreadChains.has(id) && !t.unread;
  };
  /**
   * A list's chats as the bar draws them: each thread under the chat that started it where the list holds it — a lead's
   * finished and seen behind its finished line (`threadsFinished`) —, kept for that chat's rows (`rowsOf`) and for its
   * row's patch (`sessionRow`); the rows that stand in the list come back.
   * @param {any[]} rows
   */
  const nestThreads = (rows) => {
    const { top, under: nested } = threadsNested(rows);
    /** @type {Map<string, any[]>} */
    const drawn = new Map();
    for (const s of top) {
      const id = String(s.id);
      if (!nested.has(id)) continue;
      const done = threadsFinished(id, nested, settledThread);
      drawn.set(id, [...done.lines, ...done.heads]);
      for (const [from, list] of done.under) drawn.set(from, list);
      if (done.behind.length) finishedOf.set(id, done);
    }
    for (const [from, list] of drawn) threadsUnder.set(from, list);
    for (const [id, at] of threadPlaces(top, drawn)) threadAt.set(id, at);
    return top;
  };
  /**
   * A chat's row, with the teams on its side under it — but one whose lead asks you, which stands in Now — and its
   * threads: a lead's folded into its row until opened (`leadsOpen`), then each a step in, joined to it by a line; a
   * thread's a second step in, and theirs at that step too (the owner's design of 11-30, screen 8). An opened lead's
   * threads finished and seen fold into one line after the rest (`finishedRows`).
   * @param {any} s @param {{ timeline?: boolean }} [o] @returns {HTMLElement[]}
   */
  const rowsOf = (s, o = {}) => {
    const id = String(s.id);
    const threads = threadsUnder.get(id) || [];
    const step = threadAt.get(id)?.step || 0;
    const done = (!step && finishedOf.get(id)) || null;
    return [
      sessionRow(s, o),
      ...(under.get(id) || []).filter((x) => !now.stands(String(x.s.id))).map(sideRow),
      ...(!threads.length || (!step && !leadsOpen.has(id))
        ? []
        : step >= THREAD_STEPS
          ? threads.flatMap((t) => rowsOf(t, o))
          : [h("div", { class: `row-threads${step ? " is-step2" : ""}`, "data-key": `threads:${id}`, role: "group", "aria-label": `Threads of ${labelOf(s, chatFor(s))}` },
            ...(done ? [...done.lines.flatMap((t) => rowsOf(t, o)), ...finishedRows(id, done, o)] : threads.flatMap((t) => rowsOf(t, o))))]),
    ];
  };
  /** A lead's threads opened or folded by hand, kept across reloads; the bar drawn again. @param {string} id */
  function foldLead(id) {
    if (!leadsOpen.delete(id)) leadsOpen.add(id);
    keep(LEADS_OPEN_KEY, JSON.stringify([...leadsOpen].slice(-LEADS_KEPT)));
    draw();
  }
  /**
   * A lead's finished line opened or folded by hand, here or in Now, kept across reloads as its fold is; the bar drawn
   * again, Now with it. @param {string} id
   */
  function foldFinished(id) {
    if (!finishedOpen.delete(id)) finishedOpen.add(id);
    keep(FINISHED_OPEN_KEY, JSON.stringify([...finishedOpen].slice(-LEADS_KEPT)));
    draw();
  }
  /**
   * An opened lead's finished line (the owner's of 12-02): its threads finished and seen folded into one line after the
   * rest, "12 finished" (labels.js `finishedWords`), a check where a thread's mark stands; a press on it, or on its
   * chevron, opens them under it — each finished branch as its threads stand, a step in, the first saying whose where
   * another than the lead started it — and folds them again; → and ← too, as on the lead's row.
   * @param {string} id  the lead's @param {{ heads: any[], behind: any[] }} done @param {{ timeline?: boolean }} o
   * @returns {HTMLElement[]}
   */
  function finishedRows(id, done, o) {
    const open = finishedOpen.has(id);
    const said = finishedWords(done.behind.length);
    const press = () => foldFinished(id);
    const chevron = h("button", {
      class: "ghost icon row-fold",
      type: "button",
      title: open ? "Fold its finished threads" : "Show its finished threads",
      "aria-expanded": open ? "true" : "false",
      html: open ? ICONS.chevronDown : ICONS.chevronRight,
      onclick: (/** @type {Event} */ e) => {
        e.stopPropagation();
        press();
      },
      // Its own press, not the line's.
      onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); },
    });
    const line = h("div", {
      class: "sess-row is-thread row-done",
      role: "button",
      tabindex: "0",
      "aria-expanded": open ? "true" : "false",
      "data-key": `finished:${id}`,
      "data-flip": `finished:${id}`,
      "data-lead": id,
      onclick: press,
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(); }
        else if (e.target === e.currentTarget && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          if (open === (e.key === "ArrowLeft")) {
            e.preventDefault();
            press();
          }
        }
      },
    },
    h("span", { class: "row-lead", html: ICONS.check }),
    h("span", { class: "sess-main" }, h("span", { class: "row-title-line" }, h("span", { class: "sess-title" }, said))),
    chevron);
    return [line, ...(open ? done.heads.flatMap((t) => rowsOf(t, o)) : [])];
  }
  /** A chat of the list by its chain; null for one it does not hold (a team's on the side). @param {string} chain */
  const sessionOf = (chain) => (state.sessions || []).find((x) => x.id === chain) || null;

  /** Set while the bar draws: a move Now hears of meanwhile is this draw's to draw. */
  let drawing = false;
  /** Set while the page's first read of the runs places what already works: still, as the page only just opened. */
  let still = false;
  let runsRead = false;
  /** Whether the bar's moves are drawn: not before the runs were first read, nor while they are. */
  const moving = () => runsRead && !still;
  /** The key of the bar's part that holds the focus, so it is focused again once the bar is drawn anew: it moves with its row. */
  const focusedKey = () => {
    const a = typeof document === "undefined" ? null : document.activeElement;
    return a && host.contains(a) ? a.closest?.("[data-flip]")?.getAttribute("data-flip") || null : null;
  };
  /** @param {string | null} key */
  const refocus = (key) => {
    if (key) /** @type {HTMLElement | null} */ (host.querySelector(`[data-flip="${CSS.escape(key)}"]`))?.focus({ preventScroll: true });
  };

  // --- Now (now-list.js) ---
  /** The chats a send of this page waits in, its answer on its way (state.js `atWork`). */
  const sendingChains = () => [...state.chats.values()].filter((c) => c.live && c.chainId).map((c) => String(c.chainId));
  /** The holder Now read last for each of them, while the server's word is gone (lib/now.js `holdersWhileSent`). @type {Map<string, any>} */
  const keptHolders = new Map();
  /**
   * The chats the side model just named, and when (Settings › Experimental): their rows write the name in, and a list
   * read asked before the name came keeps it (`load`). @type {Map<string, { title: string, at: number }>}
   */
  const justNamed = new Map();
  /**
   * How far a name the side model just gave a chat has written itself in, in ms, for a row that shows it: null once it
   * is written, and for another title.
   * @param {string} chain @param {string} title @returns {number | null}
   */
  const namedSince = (chain, title) => {
    const n = justNamed.get(String(chain));
    if (!n) return null;
    const since = Date.now() - n.at;
    if (since >= NAMED_HOLD_MS) justNamed.delete(String(chain));
    return since < NAMED_MS && n.title === title ? since : null;
  };
  /** The desk's inbox — another machine's asks answered under its row in Needs you (desk-inbox.js) —, made with the desk below. @type {ReturnType<typeof createDeskInbox> | null} */
  let inbox = null;
  /**
   * Run on's chats whose changes wait on their machine, and Bring back (desk-work.js): where the app tells this page the
   * desk, as the inbox is. A mark that moves draws Now's cards, and the rows under the projects where they are listed.
   */
  const work = typeof (/** @type {any} */ (globalThis).filamentMachines?.onDesk) === "function"
    ? createDeskWork({
      api,
      toast,
      dialog,
      onChange: () => {
        // What waits to come back keeps a machine left out's chat in the bar (`keptThere`): its asks and its rows move too.
        syncInbox();
        now.refresh();
        if (deskListed() || deskDrawn) draw();
      },
    })
    : null;
  /** Another machine's chat shown in place beside the bar (lib/desk-guest.js): its row is the mark, no chat of this computer's. @type {{ machine: string, chain: string | null } | null} */
  let guestAt = null;
  const moves = createProjectMoves({
    allowed: () => !HOST.project && !cb.viewOnly?.() && !showArchived,
    session: (id) => sessionOf(id) || listedWhole.get(id),
    spaces: () => new Set(ownSpaces.map((s) => s.project)),
    menu: chatMenu,
    pending: (id) => !!(cb.movePending?.(id) || chatByChain(id)?.queue?.items?.length),
    // A chat dragged onto another becomes its thread (the owner's of 12-19), the row under it saying why not.
    threadable: (s) => !!s && !tiedOf(s),
    leadProblem: (s, lead) => dropProblem(state.sessions || [], s, lead),
    attach: (s, lead) => void attachChat(s, lead),
    moved: (r, submitted) => {
      const row = sessionOf(r.id) || listedWhole.get(r.id);
      const apply = row && row === submitted && row.project === r.from;
      if (apply) {
        const filed = { ...row, project: r.to, projectName: r.name, cwd: r.cwd, projectMove: r.undo, previousProject: r.undo ? r.from : null };
        state.sessions = state.sessions.map((s) => s.id === r.id ? filed : s);
        listedWhole.set(r.id, filed);
        mergedAt.set(r.id, { ask: ++asks, row: filed, side: false });
        askedAlone.delete(r.id);
      }
      // The change feed can have drawn the destination already while the dialog still held focus.
      if (apply || row?.project === r.to) {
        if (!row.pinned && !pinnedApart.has(r.id) && !now.stands(r.id)) openState.set(r.to, true);
        draw();
        if (document.activeElement === document.body) refocus(`chat:${r.id}`);
      }
      cb.onProjectMove?.(r);
      // A newly created destination needs its project row too. Supersede any list from before it existed.
      if (!projectIds().has(r.to)) void load(query);
      else chatsMoved([r.id]);
    },
  });
  let reviewRequest = 0;
  /** @param {string} ref */
  async function reviewMove(ref) {
    const [id] = ref.split("/");
    const request = ++reviewRequest;
    if (!HOST.project && !cb.viewOnly?.() && !showArchived && !sessionOf(id) && !listedWhole.has(id)) {
      const result = await api(`/memory/sessions?kind=interactive,fork&ids=${encodeURIComponent(id)}`).catch(() => null);
      if (request !== reviewRequest) return;
      const row = result?.sessions?.find((/** @type {any} */ s) => s.id === id);
      if (row && !sessionOf(id) && !listedWhole.has(id)) listedWhole.set(id, row);
    }
    moves.review(ref);
  }
  const now = createNow({
    moveRow: moves.row,
    chats: chatFacts,
    ...(scope === null ? {} : { shows: inScope }),
    unread: () => new Set([...state.unreadChains, ...(state.sessions || []).filter((s) => s.unread).map((s) => String(s.id))]),
    holders: () => holdersWhileSent(state.holders, sendingChains(), keptHolders),
    commands: () => state.commands,
    comeBacks: () => state.comeBacks,
    idleWakes: () => state.idleWakes,
    wakesAgain: () => state.wakesAgain,
    stretches: () => state.stretches,
    flows: () => state.flows,
    apps: () => state.appRuns,
    asked: () => cb.askedChats?.() || new Map(),
    compacting: () => cb.compactingChats?.() || new Map(),
    there: () => standInsNow(),
    onOpen: (r) => { railPop?.close(); openRow(r); },
    onSeen: (chains) => { for (const c of chains) markSeen(c); now.refresh(); draw(); },
    onCount: (needs, works) => {
      paintRailNow(needs, works);
      paintYourRow();
      cb.onCount?.(needs, works);
    },
    onRows: () => cb.onNow?.(),
    current: () => (state.currentId ? state.chats.get(state.currentId)?.chainId || null : null),
    // No chat's row marked while a Space is on screen: its row in the bar is the mark (`atSpace`); another machine's
    // chat shown in place is marked by its row (`showingThere`).
    marked: () => (spaceAt ? null : guestAt ? `m:${guestAt.machine}/chat:${guestAt.chain}` : (state.currentId ? state.chats.get(state.currentId)?.chainId || null : null)),
    // This Now decides where the bar's chats stand: here or under their project, never both.
    place: true,
    // The feed's threads' progress reaches it (`progressHeard`, the bus below): what a thread asks moves its row.
    hearsProgress: true,
    held: () => hold.held(),
    onMoved: () => { if (!drawing) draw(); },
    paint: (fn) => paintNow(fn),
    // A chat's row in Now is its row: the same menu and Delete as under its project.
    onMenu: (r, anchor) => { const s = sessionOf(r.chain); if (s) chatMenu(s, anchor); },
    onDelete: (r) => { const s = sessionOf(r.chain); if (s) void deleteChat(s); },
    // The other machines' rows among its own, while the bar lists every machine's (the remote desk of 11-22).
    more: () => deskNow(),
    onOpenMore: (r) => { railPop?.close(); openThere(r); },
    onSeenMore: (rows) => { seenThere(rows); now.refresh(); },
    // Under another machine's row: its waiting asks, and what its Run on chat changed there that waits to come back.
    askCards: (r, mk, w) => [...(inbox?.cardsOf(r, mk, w) || []), ...(work?.cardsOf(r, mk) || [])],
    asksKey: () => `${inbox?.key() || ""}|${work?.key() || ""}`,
    named: namedSince,
    // A chat's row in Now has the card its row under Projects has (`cardOf`).
    card: (el, r) => hoverCard(el, { build: () => cardOf(sessionOf(r.chain)), beside: cardBeside }),
    // A lead's finished line stands open or folded in Now as in the list, kept with it (`foldFinished`).
    finished: { open: (lead) => finishedOpen.has(lead), fold: (lead) => foldFinished(lead) },
  });

  // --- the desk (the remote desk of 11-22): every other machine's chats beside this computer's, in the desktop app ---
  // The app tells this computer's page alone what its watch found on each machine kept (lib/desk.js reads it); in a
  // browser, and on another machine's page, there is none, and the bar is as it was.
  /** The desk as the app last told it; null until it does. @type {import("./lib/desk.js").Desk | null} */
  let desk = null;
  /**
   * The machines whose chats the bar leaves out: the data folder's (state.js `deskHidden`), which the filter menu's
   * Machines — This computer's alone is every machine left out —, a machine's ⋯ in the app's machines menu, its card in
   * Settings › Remote access and `filament desk` move. One truth, so each of them says the same.
   */
  const hiddenMachines = () => deskHidden();
  /**
   * A machine left out's chat that stands all the same: a Run on chat whose changes wait to come back here — this
   * computer's own work, whose Bring back stands nowhere but under its row (desk-work.js). @type {import("./lib/desk.js").DeskKept}
   */
  const keptThere = (machine, chain) => !!work?.waiting(machine, chain);
  /**
   * Other machines' chats a stand-in here shows — a thread on that machine of a chat here, under its lead with its
   * state there (the remote threads plan's rt3a) —, which the desk lists no more beside it: read once a drawing, from
   * the chats as the bar knows them now. @returns {import("./lib/desk.js").DeskStandIns}
   */
  const standIns = () => {
    const at = new Set();
    for (const s of state.sessions || []) if (s.there) at.add(`${String(s.there.machine?.id || "").toLowerCase()}\n${s.there.chat}`);
    return (machine, chain) => at.has(`${String(machine).toLowerCase()}\n${chain}`);
  };
  /** The machines left out as the bar last drew them: drawn again where the configuration moved them since. */
  let hiddenDrawn = "";
  /** The inbox, Now and the list drawn with the machines left out as they stand now. */
  function hiddenMoved() {
    hiddenDrawn = [...hiddenMachines()].sort().join(" ");
    syncInbox();
    now.refresh();
    draw();
  }
  // The page's copy of the configuration moved (state.js): read again as another window, the app's machines menu,
  // Settings › Remote access or `filament desk` moved them, or moved by the page's own write, this bar's among them.
  onConfigMoved(() => {
    if ([...hiddenMachines()].sort().join(" ") !== hiddenDrawn) hiddenMoved();
  });
  /** The welcome tour's card, where the page hands its ways (`cb.tour`): drawn again as the configuration moves. */
  const tourCard = cb.tour ? tourNotice(cb.tour) : null;
  if (tourCard) onConfigMoved(tourCard.paint);
  /** What each update's move moved, said once (`cb.moved`, a card a kind): drawn again as the configuration moves. */
  const movedCards = (cb.moved || []).map((moved) => movedNotice(moved));
  for (const card of movedCards) onConfigMoved(card.paint);
  /**
   * Machines' chats left out of the bar or listed: the bar drawn at once as the page's copy moves (`onConfigMoved`),
   * kept for the data folder, and said where it was not kept — the bar then as the configuration has it.
   * @param {readonly { id: string, name: string }[]} list @param {boolean} hide
   */
  async function hideMachines(list, hide) {
    const got = await setDeskHidden(Object.fromEntries(list.map((m) => [m.id, hide])));
    if (!got.ok) toast(`${list.length === 1 ? `${list[0].name}'s chats` : "Their chats"} ${hide ? "stay in" : "stay out of"} the left bar: ${got.error}`, "err");
  }
  /**
   * Another machine's Done rows cleared or opened here, each at the moment it stood at: gone at once, where its machine's
   * list says it next a moment later. @type {Map<string, number>}
   */
  const clearedThere = new Map();
  /**
   * Whether the bar lists any of the other machines' chats now: the app keeps one, listed, or left out with a chat that
   * stands all the same (`keptThere`).
   */
  const deskOn = () => {
    const hidden = hiddenMachines();
    return !!desk?.machines.some((m) => deskShows(m, hidden, keptThere));
  };
  /** Whether the projects' list holds theirs: by project or by machine, not by time nor in the Archived view. */
  const deskListed = () => deskOn() && organizeBy !== "grouped" && !showArchived;
  /** What the list last drew of the desk (lib/desk.js `deskListKey`), "" for none. */
  let deskDrawn = "";
  /** What it would draw of it now. */
  const deskListNow = () => (deskListed() ? deskListKey(desk, now.theirsShown(), deskMarks(deskNow()), hiddenMachines(), keptThere, standIns()) : "");
  /** The other machines' Now as the bar draws it: those left out and the Done rows cleared here gone. @returns {import("./lib/desk.js").DeskGroups | null} */
  function deskNow() {
    if (!desk || !deskOn()) return null;
    // Cleared ones let go once their machine's list says them no more, a machine left out too (the review of s1b).
    const every = deskGroups(desk).done;
    for (const [key, at] of clearedThere) if (!every.some((r) => r.key === key && r.at === at)) clearedThere.delete(key);
    const g = deskGroups(desk, hiddenMachines(), keptThere, standIns());
    return { ...g, done: g.done.filter((r) => !clearedThere.has(r.key)) };
  }
  /**
   * The threads on another machine whose stand-ins here have a row of their own in Now (lib/now.js `nowRows`' `there`):
   * at work there; asking there where no row of that machine's says it here — no desk, or that machine left out —, as
   * the row that does carries its asks to answer here (desk-inbox.js).
   * @returns {Map<string, { state: string, machine: { name: string } }>}
   */
  function standInsNow() {
    const asking = new Set((deskNow()?.needs || []).map((r) => `${String(r.machine.id).toLowerCase()}\n${r.there.chain}`));
    const out = new Map();
    for (const s of state.sessions || []) {
      const t = s.there;
      if (t?.state === "works" || (t?.state === "asks" && !asking.has(`${String(t.machine?.id || "").toLowerCase()}\n${t.chat}`))) out.set(String(s.id), t);
    }
    return out;
  }
  /**
   * Another machine's row opened: that machine's page in the window, at its chat (the app's `openOn`), which marks it
   * seen there as it opens it. @param {import("./lib/desk.js").DeskRow} r
   */
  function openThere(r) {
    if (r.group === "done") clearedThere.set(r.key, r.at);
    openOnMachine(r.machine, deskRoute(r.there));
    now.refresh();
  }
  /**
   * Another machine's chat opened at an address of its harness: shown in place beside the bar where the page can
   * (`cb.openThere`), else on its machine's whole page (the app's `openOn`). @param {{ id: string, name: string }} m @param {string} route
   */
  function openOnMachine(m, route) {
    // Its id as the app keeps it, in lower case (desktop/lib/machines.js `idOf`): a sub-agent's machine says its own as
    // that Filament said it.
    const id = String(m.id || "").toLowerCase();
    const flags = desk?.machines.find((x) => x.id === id)?.flags || [];
    if (cb.openThere) return cb.openThere({ id, name: m.name, flags }, route);
    void (/** @type {any} */ (globalThis).filamentApp?.openOn?.(id, route))?.catch?.(() => {});
  }
  /** Another machine's Done cleared: each marked seen there, through the app (harness-preload.cjs `seen`). @param {import("./lib/desk.js").DeskRow[]} rows */
  function seenThere(rows) {
    /** @type {Map<string, string[]>} */
    const by = new Map();
    for (const r of rows) {
      clearedThere.set(r.key, r.at);
      by.set(r.machine.id, [...(by.get(r.machine.id) || []), r.there.chain]);
    }
    const bridge = /** @type {any} */ (globalThis).filamentMachines;
    for (const [id, chains] of by) void bridge?.seen?.(id, chains)?.catch?.(() => {});
  }
  /** The inbox told which of the other machines' chats need you, as the bar shows them. */
  const syncInbox = () => inbox?.sync(deskNow()?.needs || [], (id) => desk?.machines.find((m) => m.id === id)?.flags || []);
  {
    const bridge = /** @type {any} */ (globalThis).filamentMachines;
    if (typeof bridge?.onDesk === "function") {
      inbox = createDeskInbox({
        bridge,
        onChange: () => now.refresh(),
        // An answered card's focus goes to its row, as Now draws it.
        focusIn: () => /** @type {any} */ (document.activeElement)?.closest?.(".desk-ask")?.getAttribute("data-key") || null,
        focusRow: (r) => /** @type {HTMLElement | null} */ (now.el.querySelector(`.now-row[data-key="${CSS.escape(r.key)}"]`))?.focus(),
      });
      bridge.onDesk((/** @type {unknown} */ d) => {
        desk = readDesk(d);
        syncInbox();
        now.refresh();
        work?.sync(desk);
        // Their chats stand under the projects too: the list drawn again where what it shows of them moved — not at each
        // word their agents say, which Now alone draws (the review of s1b).
        if (deskDrawn !== deskListNow()) draw();
      });
    }
  }

  /**
   * Now's own draws — its round line moving on — move its rows, and the list's under it, from where they stood; one
   * that comes while a press holds the bar waits for the release.
   * @param {() => void} fn
   */
  function paintNow(fn) {
    if (!drawing && hold.pressing()) {
      nowHeld = fn;
      return;
    }
    nowHeld = null;
    if (drawing) { fn(); return; }
    const key = focusedKey();
    // Out of sight nothing flies (`draw`).
    const before = moving() && pageShown() ? notePlaces(host) : new Map();
    fn();
    refocus(key);
    playMoves(host, fly, before, { homeOf });
    // Now folded or Earlier pressed moves which of the other machines' chats stand in it, and so under the projects.
    if (deskDrawn !== deskListNow()) draw();
  }

  /**
   * The whole list's threads by the chat each stands under (labels.js `threadParent`: its starter, or that one archived,
   * the nearest chat above it that is not), as last indexed, and the list they are of.
   */
  let threadsIndexed = { of: /** @type {Map<string, any> | null} */ (null), by: /** @type {Map<string, string[]>} */ (new Map()) };
  /** The list's chat a thread stands under, as Projects nests it. @param {any} s */
  const standsUnder = (s) => threadParent(s, (id) => listedWhole.has(id));
  /** The threads that stand under a chat, as the list last read whole links them: Now's groups. @param {string} chain */
  /** Lazy O(1) index of `state.sessions` by id, rebuilt only when `state.sessions` array identity changes. @type {{ of: any[] | null, by: Map<string, any> }} */
  let sessionsIndexed = { of: null, by: new Map() };
  const sessionsIndex = () => {
    const listNow = state.sessions || [];
    if (sessionsIndexed.of !== listNow) {
      /** @type {Map<string, any>} */
      const by = new Map();
      for (const s of listNow) if (s?.id != null) by.set(String(s.id), s);
      sessionsIndexed = { of: listNow, by };
    }
    return sessionsIndexed.by;
  };
  /** Find an open chat on this page by its session `chainId`. @param {string} chain */
  const chatByChain = (chain) => {
    for (const c of state.chats.values()) if (c.chainId === chain) return c;
    return null;
  };

  const threadsStarted = (chain) => {
    if (threadsIndexed.of !== listedWhole) {
      /** @type {Map<string, string[]>} */
      const by = new Map();
      for (const s of listedWhole.values()) {
        const up = standsUnder(s);
        if (up) {
          let kids = by.get(up);
          if (!kids) by.set(up, (kids = []));
          kids.push(String(s.id));
        }
      }
      threadsIndexed = { of: listedWhole, by };
    }
    return threadsIndexed.by.get(chain) || [];
  };

  /** A chat as Now names it: its title, its project, its newest activity, and the threads it is of and started. @param {string} chain */
  function chatFacts(chain) {
    // While a search or the Archived view lists others, a chat at work stands in Now as the whole list last named it.
    const idx = sessionsIndex();
    const s = idx.get(chain) || listedWhole.get(chain) || null;
    const c = chatByChain(chain);
    if (!s && !c) return null;
    // The page's chat's name before what was typed: a chat the side model names in its first turn is in no list of the
    // server's until that turn ends (the owner's report of 11-07), as its row under Projects and the header read it.
    const title = s?.title || c?.title || (c && c.kind !== "open" ? typedTitle(c) : "") || s?.preview || (c ? typedTitle(c) : "") || "untitled";
    // Its project as the bar groups it, never its worktree's folder's name (`chipProject`).
    const project = s?.project && s.project === state.outsideProject?.id ? "No Project" : chipProject(s, c, state.sessions || [], state.projects || []);
    // A thread on another machine's stand-in (`there`): where it runs and its state there, which Now's rows say (lib/now.js
    // `thereFact`), and none of the folder its lead works in, which its record keeps.
    const there = s?.there || null;
    // Where it works beside its project and what that place holds not on main yet, as its row under Projects says them.
    const { where, apart } = there ? { where: null, apart: null } : placeMarks(s || { cwd: c?.cwd || null, places: [] });
    // A fork is named as its row under the project names it, so the row reads the same in either place.
    // Whose agents started it, where another machine's did: a working one stands under Now alone (the s-ui hunt's).
    const from = fromAgentsWords(s);
    // What its newest turn ran on, as its row under Projects has it: a chat no list names yet, the model it names.
    const ranOn = s?.ranOn || (c?.model ? { model: String(c.model) } : null);
    // Its lead and its threads (core/threads.js), as the list nests them under Projects: Now draws them as one group, a
    // thread drawn under another chat than its own saying whose it is, as its row under Projects says it.
    const up = s ? standsUnder(s) : null;
    return { title: `${s?.fork || s?.kind === "fork" ? "⑂ " : ""}${title}`, project, where, apart, ...(from ? { from } : {}), when: rowMoment(s), unread: !!s?.unread || state.unreadChains.has(chain), ranOn,
      ...(up ? { threadOf: up, startedBy: String(s?.threadOf || ""), ofWords: threadOfWords(s, idx) } : {}), threads: threadsStarted(chain), ...(there ? { there } : {}) };
  }

  /** A row of Now opened: its chat, and a thread's thread in Sub Agents. @param {import("./lib/now.js").NowRow} r */
  function openRow(r) {
    // A Space's button running: its Space, at its dashboard's or app's page.
    if (r.space) {
      cb.onSpace?.(r.space.project, r.space.name);
      return;
    }
    const s = sessionsIndex().get(r.chain) || { id: r.chain, title: r.title, cwd: "" };
    markSeen(r.chain);
    if (r.thread) { cb.onOpenThread?.(s, r.thread); return; }
    const chat = chatByChain(r.chain);
    if (chat) cb.onSelectChat(chat.id); else cb.onOpen(s);
  }

  /** Chats cleared from unread via `markSeen` since the last draw/patch, so `drawOpen()` knows to check them (e.g. thread fold). @type {Set<string>} */
  const seenDirty = new Set();
  /** A chat seen: its unread dot goes, here and on the session. @param {string} chain */
  function markSeen(chain) {
    if (state.unreadChains.delete(chain)) seenDirty.add(chain);
    const s = sessionsIndex().get(chain);
    // The dot lives on the session's unread flag; clearing only the local mark let the next poll resurrect it.
    if (s?.unread) {
      s.unread = false;
      seenDirty.add(chain);
      // A chat's mark takes nothing over (lib/api.js `taking`): seeing a chat is no act of writing it.
      api(`/sessions/${encodeURIComponent(chain)}/settings`, { method: "PATCH", body: { patch: { display: { unread: false } } }, take: false }).catch(() => {});
    }
  }

  // --- the filter menu (V6): grouping, sorting, Now's place, what the list holds, expand or collapse ---
  /** Its button, drawn with the Projects head: one the head held, moved into each draw, left the head under the pointer. */
  const filterBtn = () => {
    const b = h("button", {
      class: "ghost icon row-act lb-act-btn", type: "button", "aria-label": "Filter and sort", html: ICONS.listFilter,
      onclick: (/** @type {MouseEvent} */ e) => {
        e.stopPropagation();
        filterMenu(/** @type {HTMLElement} */ (e.currentTarget));
      },
    });
    tooltip(b, { title: "Group, sort and filter" });
    return b;
  };
  /**
   * The filter menu's Machines, where the app keeps another machine (the remote desk of 11-22): This computer's chats
   * alone — every machine the app keeps left out, so one added after is listed, as every machine is by default — or
   * every machine's, and each other machine's in or out of the list; all of it the data folder's (`hideMachines`).
   */
  const machinesItems = () => {
    if (!desk?.machines.length) return [];
    const machines = desk.machines;
    const hidden = hiddenMachines();
    const none = machines.every((m) => hidden.has(m.id));
    return [
      { type: "separator" },
      { type: "label", label: "Machines" },
      { type: "radio", label: desk.here.name, checked: none, onClick: () => { if (!none) void hideMachines(machines, true); } },
      { type: "radio", label: "All machines", checked: !none, onClick: () => { if (none) void hideMachines(machines, false); } },
      ...machines.map((m) => {
        const out = hidden.has(m.id);
        return { type: "check", label: m.name, inset: true, checked: !out, onClick: () => void hideMachines([m], !out) };
      }),
    ];
  };
  /** @param {HTMLElement} anchor  the button pressed */
  const filterMenu = (anchor) => {
    const anyClosed = [...projectEls.values()].some((d) => !d.open);
    menu([
      { type: "label", label: "Group by" },
      { type: "radio", label: "Project", checked: organizeBy === "workspace" || (organizeBy === "machine" && !deskOn()), onClick: () => { organizeBy = "workspace"; keep(ORG_KEY, organizeBy); draw(); } },
      ...(deskOn() ? [{ type: "radio", label: "Machine", checked: organizeBy === "machine", onClick: () => { organizeBy = "machine"; keep(ORG_KEY, organizeBy); draw(); } }] : []),
      { type: "radio", label: "Time", checked: organizeBy === "grouped", onClick: () => { organizeBy = "grouped"; keep(ORG_KEY, organizeBy); draw(); } },
      { type: "separator" },
      { type: "label", label: "Sort by" },
      { type: "radio", label: "Updated", checked: sortBy === "updated", onClick: () => { sortBy = "updated"; keep(SORT_KEY, sortBy); draw(); } },
      { type: "radio", label: "Created", checked: sortBy === "created", onClick: () => { sortBy = "created"; keep(SORT_KEY, sortBy); draw(); } },
      { type: "separator" },
      { type: "switch", label: "Now on top", checked: nowOnTop, onClick: () => { nowOnTop = !nowOnTop; keep(NOW_TOP_KEY, nowOnTop ? "1" : "0"); draw(); } },
      { type: "switch", label: "Show archived", checked: showArchived, onClick: () => { showArchived = !showArchived; load(query); } },
      { type: "switch", label: "Rounds and agents", checked: showInternal, onClick: () => { showInternal = !showInternal; keep(INTERNAL_KEY, showInternal ? "1" : "0"); load(query); } },
      ...machinesItems(),
      ...(organizeBy !== "grouped" && projectEls.size
        ? [{ type: "separator" }, {
          label: anyClosed ? "Expand all" : "Collapse all", icon: anyClosed ? "maximize2" : "minimize2",
          onClick: () => { for (const [id, d] of projectEls) { d.open = anyClosed; openState.set(id, anyClosed); } },
        }]
        : []),
    ], { anchor, side: "bottom", align: "end", width: 220 });
  };

  const scrollRegion = h("div", { class: "sess-scroll", ondragover: moves.over, ondrop: moves.over, ondragleave: moves.leave },
    moves.strip, nowTop, list, nowBottom);
  /** The layer the bar's moves fly on, over both lists (bar-flight.js). */
  const fly = h("div", { class: "lb-fly", "aria-hidden": "true" });
  // The top fade reads as a smudge when the list rests at its top — it switches on with the first scroll.
  scrollRegion.addEventListener("scroll", () => {
    scrollRegion.classList.toggle("scrolled", scrollRegion.scrollTop > 0);
  }, { passive: true });

  // The top bar lines up with the conversation's header: Hide sidebar on the left (the collapsed rail brings it
  // back), Settings on the right, and between them the chat's crumb — project › chat — while the bar shows (the owner's
  // of 11-01): the shell moves it here from the header, and back as the bar hides.
  const crumbSlot = h("div", { class: "sess-top-crumb" });
  const hideBtn = h("button", { class: "ghost icon sess-top-btn", type: "button", "aria-label": "Hide sidebar", html: ICONS.panelLeftClose, onclick: () => cb.onHide() });
  tooltip(hideBtn, { title: "Hide sidebar", kbd: "Ctrl+B" });
  const gearBtn = h("button", { class: "ghost icon sess-top-btn", type: "button", "aria-label": "Settings", html: ICONS.settings, onclick: () => cb.onSettings() });
  tooltip(gearBtn, { title: "Settings", kbd: "Ctrl+," });

  // --- the Library (V4): the five kinds of kept things, each with its count ---
  /** @type {Record<string, HTMLElement>} */
  const libCount = {};
  /** @type {Record<string, HTMLElement>} */
  const libRow = {};
  /** @type {Record<string, HTMLElement>} */
  const libName = {};
  /** How many accounts can run now, whose plan is spent and until when, and who is signed out, as Accounts & limits' row
   *  says it in its tooltip (`paintLimits`). */
  let limitsSaid = "";
  const libRows = LIBRARY.map((it) => {
    libCount[it.id] = h("span", { class: it.id === "accounts" ? "lib-count lib-limits" : "lib-count" });
    libName[it.id] = h("span", { class: "lib-label" }, it.label);
    const row = h("button", { class: "lib-row", type: "button", onclick: () => cb.onLibrary?.(it.id) },
      h("span", { class: "lib-ic", html: /** @type {any} */ (ICONS)[it.icon] }), libName[it.id], libCount[it.id]);
    tooltip(row, { title: () => (it.id === "accounts" && limitsSaid ? `${it.tip}. ${limitsSaid}.` : it.tip) });
    libRow[it.id] = row;
    return row;
  });
  /** The project whose Space is open, for its row's mark, and the app, dashboard or Routines it shows ("": its Board),
   *  for that row's instead; null on any other page. */
  let spaceAt = /** @type {string | null} */ (null);
  let spaceTab = "";
  /** @param {string | null} id @param {string | null} [tab] */
  function atSpace(id, tab = null) {
    const t = id && tab && tab !== "overview" ? tab : "";
    if (spaceAt === id && spaceTab === t) return;
    const was = spaceAt;
    spaceAt = id;
    spaceTab = t;
    // A Space on screen is the bar's one mark (the Designer's walk of 10-29: after Make Space, Home life's Board row was
    // marked inside its folded group while a chat of recipes stayed marked): its group opens, as if pressed — a fold by
    // hand after stays —, and the chat behind it is unmarked until it is left, which draws the rows again.
    if (id) openState.set(id, true);
    if (!was !== !id) {
      now.refresh();
      return void draw();
    }
    const det = id ? projectEls.get(id) : null;
    if (det && !det.open) det.open = true;
    for (const el of list.querySelectorAll(".space-row")) el.classList.toggle("current", el.getAttribute("data-space") === id && !t);
    for (const el of list.querySelectorAll(".space-app-row")) el.classList.toggle("current", el.getAttribute("data-space") === id && el.getAttribute("data-tab") === t);
  }

  /**
   * The Library's page open now, marked on its row and the rail's button; null where none is.
   * @param {string | null} page
   */
  function atLibrary(page) {
    libPage = LIBRARY.some((it) => it.id === page) ? page : null;
    for (const it of LIBRARY) {
      const on = it.id === page;
      for (const el of [libRow[it.id], railLib[it.id]]) {
        if (!el) continue;
        el.classList.toggle("on", on);
        if (on) el.setAttribute("aria-current", "page");
        else el.removeAttribute("aria-current");
      }
    }
    paintLibrary();
  }
  // The Library folds as Now does (the Designer's of 10-26): open at first, its state kept, and never opened by itself —
  // folded, its head alone carries the mark of the Library page open.
  let libOpen = true;
  try { libOpen = localStorage.getItem(LIB_OPEN_KEY) !== "0"; } catch {}
  /** The Library's page open now, for the folded head's mark. @type {string | null} */
  let libPage = null;
  const libChev = h("span", { class: "now-chev" });
  const libHead = h("button", {
    class: "lb-sec now-head lib-head",
    type: "button",
    onclick: () => {
      libOpen = !libOpen;
      try { localStorage.setItem(LIB_OPEN_KEY, libOpen ? "1" : "0"); } catch {}
      paintLibrary();
    },
  }, h("span", { class: "lb-sec-name" }, "Library"), h("span", { class: "grow" }), libChev);
  const library = h("nav", { class: "lb-foot", "aria-label": "Library" });
  function paintLibrary() {
    libHead.setAttribute("aria-expanded", String(libOpen));
    libHead.setAttribute("title", libOpen ? "Fold Library" : "Show Library");
    setHtml(libChev, libOpen ? ICONS.chevronDown : ICONS.chevronRight);
    const lit = !libOpen && libPage !== null;
    libHead.classList.toggle("on", lit);
    if (lit) libHead.setAttribute("aria-current", "page");
    else libHead.removeAttribute("aria-current");
    // Its head and rows are kept, so only what comes or goes moves: one put back with the rest lost the pointer's hover.
    placeChildren(library, [libHead, ...(libOpen ? libRows : [])]);
  }
  paintLibrary();

  // --- Your Space (HarnessV4_Space_Plan S5b): a first row once a Space keeps a dashboard or holds a row of its own
  // (S5-D6, SG-D0) — its count the chats' that need you and every project's open rows; a press opens it. Now under it
  // stays the chats' alone, so the bar never floods with outside rows. ---
  /** Each project's open rows in Needs you, and whether Your Space shows, as `/api/spaces` last said. */
  /** @type {Record<string, number>} */
  let spaceNeeds = {};
  let extended = false;
  let atYours = false;
  const yourCountEl = h("span", { class: "ys-row-count" });
  const yourRow = h("button", { class: "sess-search-row ys-row", type: "button", hidden: "", onclick: () => cb.onYourSpace?.() },
    h("span", { class: "sess-search-ic ys-row-ic", html: ICONS.house }),
    h("span", { class: "sess-search ys-row-label" }, "Home"),
    yourCountEl);
  tooltip(yourRow, { title: "What needs you from every project, and the dashboards you show there" });
  /** How many need you, across the chats and every project's kept rows. */
  const yourNeeds = () => yourCount(now.needs, spaceNeeds);
  function paintYourRow() {
    yourRow.hidden = !extended || !cb.onYourSpace;
    const n = yourNeeds();
    yourCountEl.textContent = needYouWords(n);
    yourRow.classList.toggle("has-needs", n > 0);
    yourRow.classList.toggle("current", atYours);
    if (atYours) yourRow.setAttribute("aria-current", "page");
    else yourRow.removeAttribute("aria-current");
    yourRow.setAttribute("aria-label", n ? `Home, ${needYouWords(n)}` : "Home");
  }
  /** Your Space open now, marked on its row. @param {boolean} on */
  function atYourSpace(on) {
    atYours = on;
    paintYourRow();
  }

  host.append(
    h("div", { class: "sess-top" }, hideBtn, crumbSlot, gearBtn),
    h("div", { class: "sess-head" },
      h("button", { class: "sess-new", type: "button", title: WORDS.newChat, "aria-label": WORDS.newChat, onclick: () => cb.onNew() },
        h("span", { class: "sess-new-ic", html: ICONS.messageCirclePlus }),
        h("span", { class: "sess-new-label" }, WORDS.newChat),
        h("span", { class: "sess-new-hint" }, comboOf("new-task"))),
      h("button", { class: "sess-search-row", type: "button", "aria-label": WORDS.search, onclick: () => cb.onSearch?.() },
        h("span", { class: "sess-search-ic", html: ICONS.search }),
        h("span", { class: "sess-search" }, WORDS.search),
        h("span", { class: "sess-new-hint" }, "Ctrl+K")),
      yourRow),
    scrollRegion,
    // An IDE here asking to press as the app's window does, in the app's window alone (lib/ide-notice.js): first, as
    // the person may be waiting on it there.
    ideNotice({ api, hear: onBus }).el,
    // The desktop app's update, where it offers one (lib/update-notice.js): above the Library, out of the chats' way.
    updateNotice().el,
    // What each update's move moved, until its Don't show again (lib/moved-notice.js).
    ...movedCards.map((card) => card.el),
    // The welcome tour, asked until Don't show again (lib/tour-notice.js).
    ...(tourCard ? [tourCard.el] : []),
    // Filament's Discord, asked until Join or Don't show again (lib/community-notice.js).
    communityNotice({ api, viewOnly: () => !!cb.viewOnly?.() }).el,
    // A star on GitHub, asked once after a few hours of use (lib/star-notice.js).
    starNotice({ api, viewOnly: () => !!cb.viewOnly?.() }).el,
    library,
    fly,
  );

  /** When the Library's counts were read; a look at the bar after LIBRARY_FRESH_MS reads them again. */
  let libraryAt = 0;
  /** A Library row's count, on its row and the rail's button: blank where its list was not read. @param {string} id @param {number | null} v */
  const paintCount = (id, v) => {
    const it = LIBRARY.find((x) => x.id === id);
    if (!it) return;
    libCount[id].textContent = v == null ? "" : v.toLocaleString("en-US");
    railLib[id]?.setAttribute("aria-label", v == null ? it.label : `${it.label}, ${v}`);
  };
  /** The reads of Plugins & Connectors' count asked: an answer to one asked before the last is let go. */
  let pluginsAsked = 0;
  /** Plugins & Connectors' count, read and drawn (`pluginsCount`): with the others, and again when the feed says one moved. */
  async function readPluginsCount() {
    const mine = ++pluginsAsked;
    const [plugins, connectors] = await Promise.all([
      api("/plugins/installed").catch(() => null),
      // The connectors' rows its page opens on: all chats', yours and the plugins' on everywhere (the Designer's of 10-26).
      api("/mcp-servers?scope=all").catch(() => null),
    ]);
    if (mine === pluginsAsked) paintCount("plugins", pluginsCount(plugins, connectors));
  }
  /** The reads of the agents' count asked: an answer to one asked before the last is let go. */
  let agentsAsked = 0;
  /** The agents' count, read and drawn with the others. */
  async function readAgentsCount() {
    const mine = ++agentsAsked;
    const agents = await api("/agents").catch(() => null);
    if (mine === agentsAsked) paintCount("agents", agentsCount(agents));
  }
  /** The reads of the skills' count asked: an answer to one asked before the last is let go. */
  let skillsAsked = 0;
  /** The skills' count, read and drawn with the others, and again when the feed says the list moved. */
  async function readSkillsCount() {
    const mine = ++skillsAsked;
    const skills = await api("/skills?place=all").catch(() => null);
    if (mine === skillsAsked) paintCount("skills", skills ? (Array.isArray(skills.skills) ? skills.skills.length : 0) : null);
  }
  /** The reads of the memories' count asked: an answer to one asked before the last is let go. */
  let memoryAsked = 0;
  /** The memories' count — the claims of every scope —, read and drawn with the others, and again when the feed says they moved. */
  async function readMemoryCount() {
    const mine = ++memoryAsked;
    const scopes = await api("/memory/claims/scopes").catch(() => null);
    if (mine === memoryAsked) paintCount("memory", scopes ? (scopes.scopes || []).reduce((/** @type {number} */ t, /** @type {any} */ s) => t + (Number(s.claims) || 0), 0) : null);
  }
  /** The reads of the artifacts' count asked: an answer to one asked before the last is let go. */
  let artifactsAsked = 0;
  /** The artifacts' count, read and drawn with the others, and again when the feed says one was kept or went. */
  async function readArtifactsCount() {
    const mine = ++artifactsAsked;
    const artifacts = await api("/artifacts").catch(() => null);
    if (mine === artifactsAsked) paintCount("artifacts", artifacts ? (Array.isArray(artifacts.artifacts) ? artifacts.artifacts.length : 0) : null);
  }
  /** A count the feed said moved, read once a burst of its words is over (memory writes claims a page at a time). */
  const countSoon = (() => {
    /** @type {Map<() => Promise<void>, ReturnType<typeof setTimeout>>} */
    const timers = new Map();
    return (/** @type {() => Promise<void>} */ read) => {
      if (timers.has(read)) return;
      timers.set(read, setTimeout(() => { timers.delete(read); void read(); }, 750));
    };
  })();
  /** The Library's counts: each list's length, read once the chats are in and again when stale. A list that cannot be
   * read leaves its count blank, never a guess. */
  function readLibrary() {
    if (Date.now() - libraryAt < LIBRARY_FRESH_MS) return;
    libraryAt = Date.now();
    void readPluginsCount();
    void readAgentsCount();
    void readSkillsCount();
    void readMemoryCount();
    void readArtifactsCount();
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void readLibrary(); });

  // --- the rail: what the hidden bar leaves (§3.2) ---
  /** @type {Record<string, HTMLElement>} */
  const railLib = {};
  const railBadge = h("span", { class: "rail-badge hidden" });
  const railNow = h("button", { class: "ghost icon collapsed-mark rail-now", type: "button", "aria-label": "Now", html: ICONS.inbox }, railBadge);
  /** @type {{ el: HTMLElement, close: () => void } | null} */
  let railPop = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let railLeave;
  /** Now's rows beside the rail: pointing at Now shows them; a row pressed opens what it names. */
  function showRailNow() {
    clearTimeout(railLeave);
    if (railPop?.el.isConnected) return;
    const body = h("div", { class: "now now-pop-body" });
    now.fill(body);
    // Your Space's row on top, as the bar has it (S5b).
    const n = yourNeeds();
    const yours = extended && cb.onYourSpace
      ? h("button", { class: `ys-row ys-pop-row${n ? " has-needs" : ""}`, type: "button", onclick: () => { railPop?.close(); cb.onYourSpace?.(); } },
          h("span", { class: "ys-row-ic", html: ICONS.house }), h("span", { class: "ys-row-label" }, "Home"), h("span", { class: "ys-row-count" }, needYouWords(n)))
      : null;
    const card = h("div", { class: "now-pop" },
      ...(yours ? [yours] : []),
      h("div", { class: "now-pop-head" }, h("span", { class: "now-pop-ic", html: ICONS.inbox }), "Now", h("span", { class: "grow" }), h("span", { class: "now-pop-note" }, "every project")),
      body.childNodes.length ? body : h("div", { class: "now-pop-empty" }, "Nothing running, and nothing waits for you"));
    railPop = popover(railNow, card, { side: "right", width: 300, label: "Now", onClose: () => { railPop = null; } });
    railPop.el.addEventListener("pointerenter", () => clearTimeout(railLeave));
    railPop.el.addEventListener("pointerleave", leaveRailNow);
  }
  function leaveRailNow() {
    clearTimeout(railLeave);
    railLeave = setTimeout(() => railPop?.close(), 260);
  }
  /** The rail's Now: its count of what needs you, orange; a dot while something only works. @param {number} needs @param {number} works */
  function paintRailNow(needs, works) {
    railBadge.textContent = needs ? String(needs) : "";
    railBadge.classList.toggle("hidden", !needs && !works);
    railBadge.classList.toggle("is-dot", !needs && works > 0);
    railNow.classList.toggle("has-needs", needs > 0);
    railNow.setAttribute("aria-label", needs ? `Now, ${needs} need${needs === 1 ? "s" : ""} you` : works ? `Now, ${works} working` : "Now");
  }
  if (rail) {
    railNow.addEventListener("pointerenter", showRailNow);
    railNow.addEventListener("pointerleave", leaveRailNow);
    railNow.addEventListener("click", () => (railPop?.el.isConnected ? railPop.close() : showRailNow()));
    /** @param {string | (() => string)} label @param {string} glyph @param {() => void} run @param {string} [kbd] @param {string} [cls] */
    const btn = (label, glyph, run, kbd = "", cls = "") => {
      const b = h("button", { class: `ghost icon collapsed-mark${cls ? ` ${cls}` : ""}`, type: "button", "aria-label": typeof label === "function" ? label() : label, html: /** @type {any} */ (ICONS)[glyph], onclick: run });
      tooltip(b, kbd ? { title: label, kbd } : { title: label });
      return b;
    };
    for (const it of LIBRARY) railLib[it.id] = btn(() => it.label, it.icon, () => cb.onLibrary?.(it.id));
    rail.append(h("div", { class: "rail-btns" },
      // New chat's key as the registry has it: Ctrl+N in the desktop app, another in a browser tab (the owner's of 11-09).
      btn(WORDS.newChat, "messageCirclePlus", () => cb.onNew(), comboOf("new-task"), "rail-new"),
      btn(WORDS.search, "search", () => cb.onSearch?.(), "Ctrl+K"),
      railNow,
      btn("Projects", "folder", () => cb.onReveal?.(), "Ctrl+B"),
      h("span", { class: "grow" }),
      ...LIBRARY.map((it) => railLib[it.id]),
      btn("Settings", "settings", () => cb.onSettings(), "Ctrl+,")));
  }

  /** What Accounts & limits' row shows now: a read that changes nothing draws nothing. */
  let limitsShown = "";
  /**
   * Accounts & limits' row (ui-limits; the owner's of 12-02, where the fullest window alone read one spent account's
   * 100 % in red beside accounts with room): a bar per account, filled to its fullest window, red once spent, amber
   * near its limit, an outline where nobody is signed in or its program isn't on this computer; and how many accounts
   * a turn can run on now of those on ("3/4"), red where none can, amber where each that can is near its limit. Its
   * tooltip says that count, how many bars it draws where there are more accounts than `LIMIT_BARS`, whose plan is
   * spent and until when, who is signed out, and whose program isn't here; blank
   * where no account has said how it stands. Drawn on each read
   * of the accounts.
   */
  const paintLimits = () => {
    const g = limitsGlance(cb.limits?.rows() || []);
    const t = Date.now();
    limitsSaid = !g.on ? "" : [
      `${g.ready} of ${g.on} account${g.on === 1 ? "" : "s"} can run now`,
      ...(g.bars.length < g.on ? [`its bars show the ${g.bars.length} nearest their limit`] : []),
      ...g.spent.map((s) => `${accountName(s.row)} is spent${s.freeAt != null && s.freeAt > t ? ` until ${whenWords(s.freeAt, t)}` : ""}`),
      ...g.out.map((r) => `nobody is signed in to ${accountName(r)}`),
      ...g.gone.map((r) => `${accountName(r)}'s program isn't on this computer`),
    ].join(". ");
    const bars = g.bars.map((b) => ({ f: b.share, hollow: b.out || b.gone, color: b.out || b.gone ? "var(--color-foreground-subtle)" : b.tone === "error" ? "var(--color-sys-red)" : b.tone === "warn" ? "var(--color-sys-orange)" : "var(--color-foreground-subtle)" }));
    const figure = g.on ? `${g.ready}/${g.on}` : "";
    const key = JSON.stringify([bars, figure, g.tone, limitsSaid]);
    if (key === limitsShown) return;
    limitsShown = key;
    const slot = libCount.accounts;
    slot.classList.toggle("is-warn", g.tone === "warn");
    slot.classList.toggle("is-error", g.tone === "error");
    slot.replaceChildren(...(g.on ? [h("span", { class: "lib-bars", html: barsSvg({ bars, bar: 3, height: 12, gap: 2, track: "color-mix(in srgb, var(--color-foreground) 14%, transparent)" }) }), figure] : []));
    // Read aloud in words, not as "3/4": the row's and the rail's names say the count as the tooltip does.
    const named = ["Accounts & limits", limitsSaid].filter(Boolean).join(", ");
    for (const el of [libRow.accounts, railLib.accounts]) el?.setAttribute("aria-label", named);
  };
  cb.limits?.listen(paintLimits);
  paintLimits();

  // --- data ---
  // The tree is the archive's projects (every folder named, with or without chats yet) joined with the sessions
  // grouped under them. The developer's own chats and forks by default; ticks and imported sub-agent transcripts on
  // request (they stay one click away for the inspectors). The Archived view is everything archived:
  // the archived sessions plus the archived projects with all of theirs. Out of sight, a read waits for the page to show
  // again, and is read once then (lib/page-shown.js): each turn's end anywhere asked for it, in a page kept hidden all
  // day. The page's first read never waits: its start waits on it.
  async function load(q = "") {
    if (listRead && !pageShown()) return void whenPageShown("the left bar's list", () => load(q));
    const kinds = showInternal ? "interactive,fork,tick,subagent" : "interactive,fork";
    const base = `/memory/sessions?limit=200&kind=${kinds}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
    const askedAt = Date.now();
    const ask = ++asks;
    wholeAsk = ask;
    query = q;
    /** The chats read alone since this read was asked (`loadEnded`): their rows here may be older than the ones drawn. */
    let late = /** @type {[string, Merged][]} */ ([]);
    try {
      await readScope();
      const [r, p, sides] = await Promise.all([
        api(inScopeRead(`${base}${showArchived ? "&archived=only" : ""}`)),
        // In the desktop app, each with its repository's remote, which another machine's chats stand with it by (the
        // remote desk of 11-22).
        api(typeof (/** @type {any} */ (globalThis).filamentMachines?.onDesk) === "function" ? "/memory/projects?remotes=1" : "/memory/projects").catch(() => null),
        // A search or the Archived view lists the chats alone; a team's chats stand under theirs in the list of all.
        q || showArchived ? null : api(inScopeRead("/memory/sessions?limit=100&kind=team")).catch(() => null),
      ]);
      if (ask !== wholeAsk) return;
      state.sessions = r.sessions || [];
      // A name the side model gave after this read was asked: the read may hold the name before it, which never stands.
      for (const s of state.sessions) {
        const n = justNamed.get(String(s.id));
        if (n && n.at >= askedAt) s.title = n.title;
      }
      listIsWhole = !q && !showArchived;
      if (listIsWhole) late = [...mergedAt].filter(([, m]) => m.ask > ask);
      mergedAt.clear();
      notShown.clear();
      sideChats = sides?.sessions || [];
      // Those stand as they were read, not taken back for a moment (a row flown out and in again), and are read once more
      // below: which of the two reads the server answered first, nobody here knows.
      const rowsOf = (/** @type {boolean} */ side) => new Map(late.filter(([, m]) => m.row && m.side === side).map(([c, m]) => [c, m.row]));
      state.sessions = putRead(state.sessions, rowsOf(false));
      sideChats = putRead(sideChats, rowsOf(true));
      if (listIsWhole) listedWhole = new Map(state.sessions.map((s) => [String(s.id), s]));
      state.sessionsLoadedAt = Date.now();
      if (p) {
        const all = /** @type {any[]} */ (p.projects || []);
        state.outsideProject = all.find((x) => x.outside) || null;
        state.projects = all.filter((x) => !x.archived);
        archivedProjects = new Set(all.filter((x) => x.archived).map((x) => String(x.id)));
      }
      if (showArchived && archivedProjects.size && !scope) {
        const seen = new Set(state.sessions.map((s) => s.id));
        const more = await Promise.all([...archivedProjects].map((id) => api(`${base}&archived=all&project=${encodeURIComponent(id)}`).catch(() => null)));
        if (ask !== wholeAsk) return;
        for (const m of more) for (const s of m?.sessions || []) if (!seen.has(s.id)) { seen.add(s.id); state.sessions.push(s); }
      }
      const archivedNow = listIsWhole ? await readOpenArchived(state.sessions, kinds) : new Map();
      if (ask !== wholeAsk) return;
      openArchived = archivedNow;
    } catch (e) {
      if (ask !== wholeAsk) return;
      loadFailed = `the sessions list failed: ${String(/** @type {any} */ (e)?.message || e)}`;
      draw();
      return;
    }
    listRead = true;
    loadFailed = null;
    draw();
    cb.onChanged();
    readWhere();
    now.refresh();
    void readLibrary();
    for (const [c] of late) loadSoon(c);
  }

  // --- where each chat works (HarnessV4_Git_Plan GWC-36, GWC-62) ---
  // One light read per folder (`/git/where`, GW-D20), kept a minute: the rows draw without it and gain their line when
  // it lands. A read that fails leaves its folders unknown for that minute.
  const WHERE_FRESH_MS = 60_000;
  /** The folders one read asks at most: the server takes 100, and the address stays short. */
  const WHERE_PER_READ = 40;
  /** Each folder's read, and whether it was read `apart` (what it holds apart from its base). @type {Map<string, { at: number, info: any, apart: boolean }>} */
  const whereCache = new Map();
  let whereAsking = false;
  /** Asked again while a read was on its way — the list and the Spaces land apart —: what it names is read after it. */
  let whereAgain = false;
  /** A worktree was removed or put back since the last read began: every folder is read again. */
  let whereStale = false;
  /** The folders the feed said moved (`git-moved`) since the last read began: each read again, answered at once. @type {Set<string>} */
  const whereMoved = new Set();
  /** A folder's light read, or null while unknown. @param {string} folder */
  const whereOf = (folder) => whereCache.get(folder)?.info || null;
  /**
   * Where a chat works and what its place holds not on main yet, as its rows say them (the owner's of 10-31: "i might
   * forget if a thread has unapplied work into main branch"): `whereLine`'s place — led by the chat's own folder
   * wherever it wears the mark, a main folder off its base too, so the mark stands beside its own branch —, and the
   * mark (`apartMark`); each null where none.
   * @param {{ cwd?: string | null, places?: string[] }} row
   */
  function placeMarks(row) {
    const apart = apartMark(row.cwd ? whereOf(row.cwd) : null);
    return { where: whereLine(row, whereOf, { lead: !!apart }), apart };
  }
  /**
   * A folder the rows read moved (`git-moved`, lib/git-moved.js): the server read it again behind the answer the rows
   * were given, and it differs. Read again now — answered at once —, after the read on its way where one is.
   * @param {any} msg
   */
  function whereHeard(msg) {
    let hit = false;
    for (const [f, e] of whereCache)
      if (gitMovedFor(msg, e.apart ? "apart" : "light", [f])) {
        whereMoved.add(f);
        hit = true;
      }
    if (hit) readWhere();
  }
  /** A worktree removed or put back (GW-D38): every folder read again now, each row's line kept until its answer. */
  function placesMoved() {
    whereStale = true;
    readWhere();
  }
  /**
   * Reads the folders the rows name — and the chats of this page the archive does not list yet, which Now names — that
   * are unknown or a minute old; draws again, Now too, when what the rows say of one changed (`placeSaid`). A chat's own
   * folder is read `apart` — a worktree, or a branch off the base, whole: the rows' mark of work not on main yet —; a
   * place its agents only wrote in is named by its branch, and read lightly (the review's find of 10-31: each folder
   * read whole is several git processes more, every minute, in every window).
   */
  async function readWhere() {
    if (whereAsking) {
      whereAgain = true;
      return;
    }
    whereAgain = false;
    if (whereStale) {
      whereStale = false;
      for (const e of whereCache.values()) e.at = -Infinity;
    }
    const t = Date.now();
    const own = new Set([...(state.sessions || []).map((s) => s.cwd), ...[...state.chats.values()].map((c) => c.cwd)].filter(Boolean));
    // And each Space's project's folder, read lightly: its row counts its lanes from its repository's main folder
    // (`spaceRows`), a chat in it or none.
    const spaced = [...ownSpaces.map((o) => o.folder), ...(state.projects || []).filter((p) => hasSpace(p.id)).map((p) => p.cwd)];
    const named = new Set([...own, ...(state.sessions || []).flatMap((s) => s.places || []), ...spaced].filter(Boolean));
    const due = [...named].filter((f) => {
      const e = whereCache.get(f);
      return !e || !(t - e.at < WHERE_FRESH_MS) || (own.has(f) && !e.apart) || whereMoved.has(f);
    });
    whereMoved.clear();
    if (!due.length) return;
    whereAsking = true;
    let changed = false;
    try {
      for (const apart of [true, false]) {
        const folders = due.filter((f) => own.has(f) === apart);
        for (let i = 0; i < folders.length; i += WHERE_PER_READ) {
          const part = folders.slice(i, i + WHERE_PER_READ);
          /** @type {Record<string, any>} */
          let places = {};
          try {
            places = (await api(`/git/where?${apart ? "apart=1&" : ""}${part.map((f) => `cwd=${encodeURIComponent(f)}`).join("&")}`))?.places || {};
          } catch {} // unknown for a minute, drawn without the line
          for (const f of part) {
            const info = places[f] || null;
            if (placeSaid(whereOf(f)) !== placeSaid(info)) changed = true;
            whereCache.set(f, { at: Date.now(), info, apart });
          }
        }
      }
    } finally {
      whereAsking = false;
    }
    if (changed) {
      draw();
      now.refresh();
      cb.onNow?.();
    }
    if (whereStale || whereMoved.size || whereAgain) readWhere();
  }

  /**
   * A turn of a chat not on screen finished: its row takes the unread dot, the session's unread flag too, so a reload
   * keeps it. @param {string} chain
   */
  function markFinished(chain) {
    const cur = [...state.chats.values()].find((c) => c.chainId === chain);
    if (cur && cur.id === state.currentId) return;
    state.unreadChains.add(chain);
    api(`/sessions/${encodeURIComponent(chain)}/settings`, { method: "PATCH", body: { patch: { display: { unread: true } } }, take: false }).catch(() => {});
  }
  /** The chats whose turn ended while their work stretch went on: their dot waits for its end (`stretchesLeft`). @type {Set<string>} */
  const finishedLater = new Set();
  /**
   * The chats whose work stretch the feed or a read said over: one whose turn ended in it, and runs no turn now, takes
   * its dot, as it finished. @param {Iterable<string>} had  the chats with a stretch before
   */
  function stretchesLeft(had) {
    let marked = false;
    for (const chain of had) {
      if (state.stretches.has(chain) || !finishedLater.delete(chain) || state.runningChains.has(chain)) continue;
      markFinished(chain);
      marked = true;
    }
    if (marked) draw();
  }

  /**
   * The runs list drives the live marks and Now; the run→chain map is built once per run. Out of sight, it waits for the
   * page to show again, and is read once then (lib/page-shown.js): the page's tick and each burst of the feed's asked.
   */
  async function loadRuns() {
    if (!pageShown()) return void whenPageShown("the runs list", loadRuns);
    try {
      const r = await api("/runs?limit=50");
      const runs = r.runs || [];
      // A run names its session in its own meta (agent turns, sub-agents, a replay-compare's fork): read off the
      // list this poll already has, never a record per run. Fetching each run's full record every 5 s held the
      // browser's connections (BUG-14/15/19): a steer typed mid-turn reached the server 30–60 s late, a sub-agent
      // window stayed on "Loading…".
      // Kept for the runs this list names alone: one past the newest 50 is never read again.
      const listed = new Set(runs.map((/** @type {any} */ run) => run.id));
      for (const id of state.runChains.keys()) if (!listed.has(id)) state.runChains.delete(id);
      for (const run of runs) {
        // One listed before its start said its chat (events that came first) is read again until it does.
        if (state.runChains.get(run.id) != null) continue;
        state.runChains.set(run.id, run.kind === "replay-compare" ? run.meta?.fork || run.meta?.source || null : run.meta?.chain ? String(run.meta.chain) : null);
      }
      const running = new Set();
      const paused = new Set();
      /** @type {Set<string>} the chains whose newest run ended failed (the list is newest-first) */
      const errored = new Set();
      /** @type {Set<string>} the chains whose newest run was stopped, or cut off by a restart */
      const stopped = new Set();
      const seen = new Set();
      for (const run of runs) {
        const chain = state.runChains.get(run.id);
        // A second look or a check (S3b, S5d) answers where it was asked, never in its chat: no working mark there, and
        // no unread dot once it ends (seen live: a check left its chat a dot that opened on nothing new). Nor a fork that
        // weighs the person's message aside (`weighs`): what it makes of it is under their message.
        if (!chain || seen.has(chain) || run.meta?.second || run.meta?.weighs) continue;
        seen.add(chain); // the newest run per chain is its latest word
        if (run.status === "running") running.add(chain);
        if (run.status === "paused") { paused.add(chain); running.add(chain); }
        if (run.status === "error") errored.add(chain);
        if (run.status === "stopped" || run.status === "aborted") stopped.add(chain);
      }
      const was = new Set([...state.runningChains, ...state.pausedChains]);
      for (const chain of was) {
        if (running.has(chain) || paused.has(chain)) continue;
        // A turn of a chat whose work stretch goes on has not finished it (the owner's of 11-03): its dot waits for the
        // stretch's end.
        if (state.stretches.has(chain)) finishedLater.add(chain);
        else markFinished(chain);
      }
      const wasMarks = new Set([...state.runningChains, ...state.pausedChains, ...state.erroredChains, ...[...state.stoppedChains].map((c) => `stopped:${c}`)]);
      const nowMarks = new Set([...running, ...paused, ...errored, ...[...stopped].map((c) => `stopped:${c}`)]);
      state.runningChains = running;
      state.pausedChains = paused;
      state.erroredChains = errored;
      state.stoppedChains = stopped;
      state.runs = runs;
      // The poll redraws only when a mark actually moved: a quiet poll rebuilt the whole list — and reset every group's
      // expand state — every 5 s. The row ages are said again in place (`paintAges`).
      const same = wasMarks.size === nowMarks.size && [...nowMarks].every((x) => wasMarks.has(x));
      if (!same) draw();
      if (!same) cb.onAtWork?.();
      // The first read places what already works without a flight: nothing moved, the page only just opened.
      still = !runsRead;
      void now.update(runs);
      still = false;
      runsRead = true;
    } catch {}
  }

  // The events fan-out flips the marks the moment a run comes or goes — the feed says each run's move (`run-moved`,
  // services/runs.js `sayMoved`) —, and the `turns` topic (Facade D11) says who holds each harness chat's turn, so the
  // sidebar spins for any tab's turn at once.
  /** @type {any} */
  let runsTimer = null;
  // Runs that come and go together ask for the runs list once, a moment after the first.
  const loadRunsSoon = () => {
    if (runsTimer) return;
    runsTimer = setTimeout(() => { runsTimer = null; loadRuns(); }, 750);
  };
  /**
   * A run's move on the feed: one the list holds not, or holds as another kind or in another state — it began, ended,
   * waits on you —, reads the list again; a turn it holds as it stands moved where it stands, which Now reads of that
   * turn alone (`now.runMoved`). Nothing else reads the list but the page's tick.
   * @param {any} msg
   */
  function runMoved(msg) {
    const id = String(msg.id || "");
    const row = (state.runs || []).find((/** @type {any} */ r) => r.id === id);
    if (!row || row.status !== msg.status || row.kind !== msg.kind) return void loadRunsSoon();
    void now.runMoved(id, Number(msg.events) || 0);
  }
  // A turn let go anywhere reads its chat again a moment later, with the others let go meanwhile: a chat another tab
  // started, or ran a turn in beside this page, shows without a reload (HarnessV3-FixRound decision 29). So does a chat
  // whose settings moved — renamed, pinned, archived, marked read — and one the list moved otherwise (`sessions-moved`:
  // deleted, moved, forked); a change that names no chat — a project's, an import —, or the feed come back after a gap
  // it said nothing of, reads the whole list.
  /** @type {any} */
  let listTimer = null;
  /** The chats moved since the read that waits was set. @type {Set<string>} */
  const ended = new Set();
  /** The read that waits is of the whole list. */
  let wholeOwed = false;
  /** @param {string} chain */
  const loadSoon = (chain) => {
    ended.add(chain);
    if (listTimer) return;
    listTimer = setTimeout(readEnded, 750);
  };
  const loadWholeSoon = () => {
    wholeOwed = true;
    if (listTimer) return;
    listTimer = setTimeout(readEnded, 750);
  };
  /** The server reads a hundred chats at most at once (http/admin/memory.js). */
  const READ_ALONE_MOST = 100;
  /**
   * The chats open in this tab that the whole list leaves out as archived, by id, as the server has them: their rows
   * say so and offer Unarchive (X6: drawn as a new chat's row, it offered Archive again, which had nothing left to do).
   * @type {Map<string, any>}
   */
  let openArchived = new Map();
  /**
   * Those chats read alone: each open in this tab with turns of its own whose row the list `sessions` does not hold.
   * @param {any[]} sessions @param {string} kinds @returns {Promise<Map<string, any>>}
   */
  async function readOpenArchived(sessions, kinds) {
    const listed = new Set(sessions.map((s) => String(s.id)));
    const open = [...new Set([...state.chats.values()].filter((c) => c.chainId && hasOwnTurns(c) && !listed.has(String(c.chainId))).map((c) => String(c.chainId)))].slice(0, READ_ALONE_MOST);
    if (!open.length) return new Map();
    const got = await api(inScopeRead(`/memory/sessions?kind=${kinds}&archived=all&ids=${open.map(encodeURIComponent).join(",")}`)).catch(() => null);
    return new Map((got?.sessions || []).filter((/** @type {any} */ s) => s.archived).map((/** @type {any} */ s) => [String(s.id), s]));
  }
  /** The chats waiting to be read, read now: whole where a read of the whole list is owed, which holds them. */
  const readEnded = () => {
    clearTimeout(listTimer);
    listTimer = null;
    const chains = [...ended];
    ended.clear();
    if (wholeOwed) {
      wholeOwed = false;
      void load(query);
      return;
    }
    for (let i = 0; i < chains.length; i += READ_ALONE_MOST) void loadEnded(chains.slice(i, i + READ_ALONE_MOST));
  };
  /**
   * A turn of this page's ended: its chat read now, with the others waiting, its row where it stands as the reply does.
   * A chat not on record yet is read with the whole list.
   * @param {(string | null | undefined)[]} chains
   */
  const chatsMoved = (chains) => {
    const named = chains.filter(Boolean).map(String);
    if (!named.length) wholeOwed = true;
    for (const c of named) ended.add(c);
    readEnded();
  };
  /** The chats a read alone found nothing of the bar's to show (a kind it does not show, archived, not on record yet):
   * a turn's start there reads nothing; its end still reads. A whole read starts it anew. @type {Set<string>} */
  const notShown = new Set();
  /** A turn began in a chat the bar holds no row of — one another page or an agent started —: read, its row comes now,
   * not at its turn's end. @param {string} chain */
  const turnBegan = (chain) => {
    if (query || showArchived || notShown.has(chain) || listedWhole.has(chain) || sideChats.some((s) => String(s.id) === chain)) return;
    for (const c of state.chats.values()) if (c.chainId === chain) return;
    loadSoon(chain);
  };
  /** The number of each chat's newest read alone (`loadEnded`): an answer to an older read is let go. @type {Map<string, number>} */
  const askedAlone = new Map();
  /**
   * The chats whose turns began or ended, read again alone — every kind the bar shows, the teams on a chat's side, the
   * archived too — and each put where it stands: a row the list holds takes its newest name, words, places and time, a
   * chat new to it in a project it knows comes in, a team's goes under its chat; one of a kind the bar does not show is
   * nothing to it. The bar is drawn once (the performance pass of 11-30: each turn's end anywhere read every chat,
   * every project and every team's chat again). The list is read whole where a read of them cannot say it all: a search
   * or the Archived view shows, the last read failed, the list was never read, the page is out of sight (its read waits
   * for it), or one of them is gone or archived from the bar's rows, or of a project it does not know. A whole read
   * asked meanwhile holds them newer; a read of a chat asked again meanwhile is the newer one's to put.
   * @param {string[]} chains
   */
  async function loadEnded(chains) {
    if (loadFailed || query || showArchived || !listRead || !pageShown()) return load(query);
    const kinds = showInternal ? "interactive,fork,tick,subagent,team" : "interactive,fork,team";
    const askedAt = Date.now();
    const ask = ++asks;
    for (const c of chains) askedAlone.set(c, ask);
    /** @type {any[] | null} */
    let got = null;
    try {
      got = (await api(inScopeRead(`/memory/sessions?kind=${kinds}&archived=all&ids=${chains.map(encodeURIComponent).join(",")}`)))?.sessions || null;
    } catch {}
    const mine = chains.filter((c) => askedAlone.get(c) === ask);
    for (const c of mine) askedAlone.delete(c);
    if (wholeAsk > ask || !mine.length) return;
    if (loadFailed || query || showArchived) return load(query);
    // A search's chats or the Archived view's stand while the whole list is on its way, asked before these: they are
    // read again as it lands (`late`).
    if (!listIsWhole) {
      for (const c of mine) mergedAt.set(c, { ask, row: null, side: false });
      return;
    }
    if (!got) return load(query);
    const read = new Map(got.map((s) => [String(s.id), s]));
    const sides = new Set(sideChats.map((s) => String(s.id)));
    const known = (/** @type {any} */ p) => !p || projectIds().has(String(p)) || archivedProjects.has(String(p));
    /** @type {Map<string, any>} */
    const rows = new Map();
    /** @type {Map<string, any>} */
    const teams = new Map();
    for (const c of mine) {
      const s = read.get(c);
      if (!s || s.archived) {
        if (listedWhole.has(c) || sides.has(c)) return load(query);
        notShown.add(c);
        continue;
      }
      if (s.kind === "team") teams.set(c, s);
      else if (known(s.project)) rows.set(c, s);
      else return load(query);
    }
    if (!rows.size && !teams.size) return;
    for (const [c, s] of rows) {
      const n = justNamed.get(c);
      if (n && n.at >= askedAt) s.title = n.title;
    }
    state.sessions = putRead(state.sessions || [], rows);
    listedWhole = new Map(state.sessions.map((s) => [String(s.id), s]));
    sideChats = putRead(sideChats, teams);
    for (const [c, s] of rows) mergedAt.set(c, { ask, row: s, side: false });
    for (const [c, s] of teams) mergedAt.set(c, { ask, row: s, side: true });
    state.sessionsLoadedAt = Date.now();
    draw();
    cb.onChanged();
    readWhere();
    now.refresh();
    void readLibrary();
  }
  /** The projects the list holds, by id. */
  const projectIds = () => new Set((state.projects || []).map((/** @type {any} */ p) => String(p.id)));
  /** Each project's open tasks on its Space's board (`GET /api/spaces`), which its Space row counts: a project it names
   *  has a Space (10-29: one the person made), the others none, and no row. @type {Record<string, number>} */
  let spaceOpen = {};
  /** The projects whose deleted Space Bring back may still have, and when each was deleted. @type {Record<string, number>} */
  let spaceBack = {};
  /** A folder as the bar compares it: either slash, no slash at its end, any case. @param {unknown} p */
  const folderKey = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  /** Whether a project has a Space. @param {string} id */
  const hasSpace = (id) => Object.prototype.hasOwnProperty.call(spaceOpen, id);
  /** Whether a project has no Space and a deleted one that waits for Bring back: nothing added makes one over it. @param {string} id */
  const spaceWaits = (id) => !hasSpace(id) && !!spaceBack[id];
  /** The Spaces of your own, oldest first, as `GET /api/spaces` last said (HarnessV4_SpacesPlugins_Plan A6): each is a
   *  group of the bar's Spaces section, not of Projects. @type {{ project: string, name: string, folder: string }[]} */
  let ownSpaces = [];
  /** Each Space's apps and dashboards, as their tabs had them, and whether it has Routines and a run of them failed, and
   *  Watchers the same: rows under its Space's (the owner's idea of 10-29). @type {Record<string, any[]>} */
  let spaceApps = {};
  /** @type {Record<string, { failed: boolean }>} */
  let spaceRoutines = {};
  /** @type {Record<string, { failed: boolean }>} */
  let spaceWatchers = {};
  /** @type {any} */
  let spacesTimer = null;
  /** The counts asked again at the moment they change by themselves (a row put off comes back). @type {any} */
  let nextTimer = null;
  const loadSpaces = async () => {
    try {
      const r = await api("/spaces");
      // Your Space's row: whether it shows, and every project's open rows it counts (S5b).
      spaceNeeds = r?.needs && typeof r.needs === "object" ? r.needs : {};
      extended = r?.extended === true;
      paintYourRow();
      // No event comes when a row's moment passes: the server said when, and the row asks then (found by the Hunter on
      // S5a: the count stayed as it was).
      clearTimeout(nextTimer);
      const soon = Number(r?.next) || 0;
      nextTimer = soon ? setTimeout(() => void loadSpaces(), Math.min(Math.max(1000, soon - Date.now() + 500), 2 ** 31 - 1)) : null;
      const own = Array.isArray(r?.own) ? r.own : [];
      const ownMoved = JSON.stringify(own) !== JSON.stringify(ownSpaces);
      ownSpaces = own;
      spaceBack = r?.back && typeof r.back === "object" ? r.back : {};
      const next = r?.open && typeof r.open === "object" ? r.open : {};
      const apps = r?.apps && typeof r.apps === "object" ? r.apps : {};
      const routines = r?.routines && typeof r.routines === "object" ? r.routines : {};
      const watchers = r?.watchers && typeof r.watchers === "object" ? r.watchers : {};
      // What their rows say, not when each source last read: a dashboard reading draws nothing again.
      const said = (/** @type {Record<string, any[]>} */ a, /** @type {any} */ rt, /** @type {any} */ wt) => JSON.stringify([Object.entries(a).map(([id, l]) => [id, appRowsOf(l, Date.now())]), rt, wt]);
      const appsMoved = said(apps, routines, watchers) !== said(spaceApps, spaceRoutines, spaceWatchers);
      spaceApps = apps;
      spaceRoutines = routines;
      spaceWatchers = watchers;
      if (!ownMoved && !appsMoved && JSON.stringify(next) === JSON.stringify(spaceOpen)) return;
      spaceOpen = next;
      draw();
      cb.onSpaces?.();
      // A Space made or named since the folders were read: its row counts its lanes from its project's folder's read.
      void readWhere();
    } catch {}
  };
  // A Space's change asks for the counts once, a moment after a burst of them.
  const loadSpacesSoon = () => {
    if (spacesTimer) return;
    spacesTimer = setTimeout(() => { spacesTimer = null; void loadSpaces(); }, 750);
  };
  void loadSpaces();
  /**
   * When the feed said each chat's holder, while a holders read asked before then is on its way (`holdersAsked`, the
   * times those reads were asked): that read's word on the chat is older than the feed's (`loadHolders`).
   * @type {Map<string, number>}
   */
  const holderHeard = new Map();
  /** When the feed said each chat's work stretch, while a holders read asked before then is on its way: as `holderHeard`. @type {Map<string, number>} */
  const stretchHeard = new Map();
  /** When the feed said each chat's try again at a failed woken turn, as `holderHeard`. @type {Map<string, number>} */
  const wakeAgainHeard = new Map();
  /** @type {number[]} */
  const holdersAsked = [];
  /** The events feed's first hello is the page's start, whose read the list has; each after it, a gap it said nothing of. */
  let feedHeard = false;
  onBus((msg) => {
    // A chat named by the side model: its row's title written in where it stands, nothing else drawn. The page's chat
    // takes it here too, whichever of the page's handlers hears it first: in its first turn it is in no list yet.
    if (msg?.type === "named" && msg.chainId && msg.title) {
      const chain = String(msg.chainId);
      for (const c of state.chats.values()) if (c.chainId === chain) c.title = String(msg.title);
      const s = (state.sessions || []).find((/** @type {any} */ x) => x.id === chain);
      if (s) s.title = String(msg.title);
      justNamed.set(chain, { title: String(msg.title), at: Date.now() });
      patchChats([chain]);
    }
    // A version published or an artifact deleted may be a Space's app: its row comes, moves or goes.
    if (msg?.type === "space" || (msg?.type === "artifact" && (msg.v || msg.change === "deleted"))) loadSpacesSoon();
    if (msg?.type === "run-moved") runMoved(msg);
    if (msg?.type === "turn") {
      if (holdersAsked.length) holderHeard.set(String(msg.chainId), Date.now());
      if (msg.holder) state.holders.set(msg.chainId, msg.holder);
      else state.holders.delete(msg.chainId);
      patchChats([msg.chainId]);
      cb.onAtWork?.();
      if (msg.chainId && !msg.holder) loadSoon(String(msg.chainId));
      else if (msg.chainId) turnBegan(String(msg.chainId));
    }
    if (msg?.type === "settings" && msg.chainId) loadSoon(String(msg.chainId));
    // A thread on another machine moved there — its state, its machine away or back, its work come onto its branch or
    // refused (the `turns` topic's `there`, app/remote-threads.js `standIn`): its stand-in's row holds it whole now, and
    // its row and Now draw it, with no read.
    if (msg?.type === "there" && msg.chainId) {
      const chain = String(msg.chainId);
      for (const s of [(state.sessions || []).find((x) => x.id === chain), listedWhole.get(chain)]) if (s) s.there = msg.there || null;
      patchChats([chain]);
      now.refresh();
    }
    if (msg?.type === "sessions-moved") {
      if (Array.isArray(msg.chainIds)) for (const c of msg.chainIds) loadSoon(String(c));
      else loadWholeSoon();
    }
    if (msg?.type === "hello") {
      if (feedHeard) loadWholeSoon();
      feedHeard = true;
      // What runs now, read as the feed opens: a run that came or went before it, or in a gap it said nothing of, is
      // said by no move of its own.
      loadRunsSoon();
    }
    // A flow moved — started, a step on, asking, ended (the owner's of 10-28): the flows at work read again, once a burst.
    if (msg?.type === "flow") flowsSoon();
    // Your connectors or a plugin's places saved in the config, or a plugin installed or uninstalled (http/admin/plugins.js),
    // from this page, another or an agent: Plugins & Connectors counts again, not two minutes later.
    if (msg?.type === "config-changed" || msg?.type === "plugins-changed") void readPluginsCount();
    // A skill added, made, updated or removed (app/skill-store.js), from this page, the command line or a crafter chat:
    // Skills counts again.
    if (msg?.type === "skills-changed") void readSkillsCount();
    // Memory's claims kept, changed or let go (services/memory `onClaims`), or its feed begun again: Memory counts again,
    // once a burst. An artifact published or deleted (services/artifacts.js) — not renamed, pinned or its page's own
    // data —: Artifacts counts again.
    if (msg?.type === "claims") countSoon(readMemoryCount);
    if (msg?.type === "artifact" && (!msg.change || msg.change === "deleted")) countSoon(readArtifactsCount);
    if (msg?.type === "git-moved") whereHeard(msg);
    // A thread's record moved, which the runs list may never show — a check Filament ran ended (the review of 11-01):
    // Now reads that chat's threads at its next poll.
    if (msg?.type === "subagent" && msg.chainId) now.threadsMoved(String(msg.chainId));
    // A thread's progress that moves what it asks (or what it holds) moves its row too; its round alone moves none.
    now.progressHeard(msg);
    // A chat's running commands, the whole list (HarnessV4_Background_Plan E38-D4): Now keeps the chat under Working.
    if (msg?.type === "commands" && msg.chainId) {
      if (Array.isArray(msg.commands) && msg.commands.length) state.commands.set(String(msg.chainId), msg.commands);
      else state.commands.delete(String(msg.chainId));
      now.refresh();
    }
    // A chat's work stretch begun, gone on with a turn or past its end, or ended (the owner's of 11-03): Now's time for
    // the chat counts from its start, and the chat stays under Working while it goes on, saying what keeps it. A holders
    // read asked before this word keeps it (`stretchHeard`).
    if (msg?.type === "stretch" && msg.chainId) {
      const chain = String(msg.chainId);
      if (holdersAsked.length) stretchHeard.set(chain, Date.now());
      const had = state.stretches.has(chain);
      if (Number(msg.since) > 0) state.stretches.set(chain, { since: Number(msg.since), waits: msg.waits || null });
      else state.stretches.delete(chain);
      if (had) stretchesLeft([chain]);
      now.refresh();
    }
    // A chat's woken turn that failed, and when Filament tries it again (app/sessions/wake.js), or that wait's end — the
    // try begun, a message of yours, its Stop: its row in Now and under Projects says it.
    if (msg?.type === "wake-again" && msg.chainId) wakeAgainSaid(String(msg.chainId), msg.wakeAgain);
  });

  /**
   * A chat's try again at its failed woken turn as the feed says it, or its end — or as the page's own Don't try again
   * ends it, once its stop landed —: kept, its rows drawn again where it moved, and the open chat's status. A holders
   * read asked before this word keeps it (`wakeAgainHeard`). @param {string} chain @param {any} w  null: none waits
   */
  function wakeAgainSaid(chain, w) {
    if (holdersAsked.length) wakeAgainHeard.set(chain, Date.now());
    const was = state.wakesAgain.get(chain)?.at || 0;
    const at = Number(w?.at) || 0;
    if (at) state.wakesAgain.set(chain, { at });
    else state.wakesAgain.delete(chain);
    if (at === was) return;
    patchChats([chain]);
    cb.onComeBacks?.();
  }

  /**
   * Every chat's come-back as the holders read says them (the Designer's of 10-27): a set, a Cancel or a time that came
   * which the feed dropped is set right here, and Now and the open chat's status drawn again where one moved.
   * @param {any[]} list  the read's `comeBacks`: `{ chainId, comeBack }` each
   */
  function syncComeBacks(list) {
    const was = JSON.stringify([...state.comeBacks].sort());
    state.comeBacks = new Map(list.filter((x) => x?.chainId && x.comeBack).map((x) => [String(x.chainId), x.comeBack]));
    if (JSON.stringify([...state.comeBacks].sort()) === was) return;
    now.refresh();
    cb.onComeBacks?.();
  }

  /**
   * Every chat's check-in on its agent idle while its command runs (app/sessions/idle-wake.js), as the holders read says
   * them: one the feed's word missed is set right here, as a come-back is.
   * @param {any[]} list  the read's `idleWakes`: `{ chainId, idleWake }` each
   */
  function syncIdleWakes(list) {
    const was = JSON.stringify([...state.idleWakes].sort());
    state.idleWakes = new Map(list.filter((x) => x?.chainId && x.idleWake).map((x) => [String(x.chainId), x.idleWake]));
    if (JSON.stringify([...state.idleWakes].sort()) === was) return;
    now.refresh();
    cb.onComeBacks?.();
  }

  /**
   * Every chat's try again at its failed woken turn as the holders read says them: one the feed's word missed is set
   * right here — not one the feed said after the read was asked, which keeps the feed's (`wakeAgainHeard`) —, its rows
   * drawn again where it moved, and the open chat's status.
   * @param {any[]} list  the read's `wakesAgain`: `{ chainId, wakeAgain }` each @param {number} asked  when it was asked
   */
  function syncWakesAgain(list, asked) {
    const fresh = (/** @type {string} */ chain) => (wakeAgainHeard.get(chain) || 0) >= asked;
    /** @type {Map<string, import("./lib/come-back.js").WakeAgain>} */
    const next = new Map();
    for (const x of list) if (x?.chainId && Number(x.wakeAgain?.at) > 0 && !fresh(String(x.chainId))) next.set(String(x.chainId), { at: Number(x.wakeAgain.at) });
    for (const [chain, w] of state.wakesAgain) if (fresh(chain)) next.set(chain, w);
    const moved = [...new Set([...state.wakesAgain.keys(), ...next.keys()])].filter((chain) => state.wakesAgain.get(chain)?.at !== next.get(chain)?.at);
    state.wakesAgain = next;
    if (!moved.length) return;
    patchChats(moved);
    cb.onComeBacks?.();
  }

  /**
   * Every chat's flows at work as the holders read says them (the owner's of 10-28): a chat stays under Working while
   * one runs, and one that asks you needs you. Now, and who is at work, drawn again where one moved.
   * @param {any[]} list  the read's `flows`: FlowAtWork each
   */
  function syncFlows(list) {
    const was = JSON.stringify([...state.flows].sort());
    /** @type {Map<string, import("./lib/now.js").FlowAtWork[]>} */
    const next = new Map();
    for (const x of list) if (x?.chainId && x.id) {
      const k = String(x.chainId);
      let arr = next.get(k);
      if (!arr) next.set(k, (arr = []));
      arr.push(x);
    }
    state.flows = next;
    if (JSON.stringify([...state.flows].sort()) === was) return;
    now.refresh();
    draw();
    cb.onAtWork?.();
  }
  /** A flow's word read once a burst of them is over: the holders read says every chat's flows at work. */
  let flowsTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null);
  const flowsSoon = () => {
    if (flowsTimer) return;
    flowsTimer = setTimeout(() => { flowsTimer = null; void loadHolders(); }, 300);
  };

  /**
   * The resync (D11): the stream drops events on a congested socket, so the tick reads GET /api/sessions/holders.
   * The events make the spinner immediate; the tick makes it right after a dropped event.
   * A chat whose holder the feed said after the read was asked keeps the feed's word (`holderHeard`): the read's is
   * older, and would undo a take or a release just heard. Resolves with the route's answer, which also lists the
   * compactions running now (HarnessV4_Tasks U3-5); null when the read failed.
   */
  async function loadHolders() {
    const asked = Date.now();
    holdersAsked.push(asked);
    try {
      const r = await api("/sessions/holders");
      const rows = r?.holders || [];
      const newer = (/** @type {string} */ chain) => (holderHeard.get(String(chain)) || 0) >= asked;
      const seen = new Set(rows.map((/** @type {any} */ h) => h.chainId));
      /** The chats whose holder came, went or changed. @type {Set<string>} */
      const moved = new Set();
      for (const chain of [...state.holders.keys()]) {
        if (!seen.has(chain) && !newer(chain)) { state.holders.delete(chain); moved.add(chain); }
      }
      for (const h of rows) {
        if (newer(h.chainId)) continue;
        const prev = state.holders.get(h.chainId) || null;
        if (!prev || prev.window !== h.window || prev.projectMove !== h.projectMove) moved.add(h.chainId);
        // Its phase too (what the turn does before its request goes): the open chat's live turn is set right by it where
        // the feed dropped the word that ended one (app.js `resyncHolder`).
        state.holders.set(h.chainId, { window: h.window, ...(h.projectMove ? { projectMove: true } : {}), client: h.client, label: h.label, since: h.since, own: h.own || null, phase: h.phase || null });
      }
      if (moved.size) {
        patchChats(moved);
        cb.onAtWork?.();
      }
      // The commands running in the background, each chat's (HarnessV4_Background_Plan E38-D4): a start or an end the
      // feed dropped is set right here.
      if (Array.isArray(r?.commands)) {
        const was = JSON.stringify([...state.commands].map(([c, l]) => [c, l.map((x) => x.id)]).sort());
        state.commands = new Map(r.commands.filter((/** @type {any} */ x) => x?.chainId && x.commands?.length).map((/** @type {any} */ x) => [String(x.chainId), x.commands]));
        const is = JSON.stringify([...state.commands].map(([c, l]) => [c, l.map((x) => x.id)]).sort());
        if (is !== was) {
          now.refresh();
          cb.onCommands?.();
        }
      }
      // And each chat's come-back while it waits (the Designer's of 10-27).
      if (Array.isArray(r?.comeBacks)) syncComeBacks(r.comeBacks);
      // …and each chat's check-in on its idle agent (the owner's of 11-08).
      if (Array.isArray(r?.idleWakes)) syncIdleWakes(r.idleWakes);
      // …and each chat's try again at its failed woken turn.
      if (Array.isArray(r?.wakesAgain)) syncWakesAgain(r.wakesAgain, asked);
      // And each chat's work stretch going on (the owner's of 11-03): one the feed's word missed — not one whose word the
      // feed said after this read was asked, which keeps the feed's (`stretchHeard`).
      if (Array.isArray(r?.stretches)) {
        const was = JSON.stringify([...state.stretches].sort());
        const had = [...state.stretches.keys()];
        const fresh = (/** @type {string} */ chain) => (stretchHeard.get(chain) || 0) >= asked;
        /** @type {Map<string, import("./lib/now.js").Stretch>} */
        const next = new Map();
        for (const x of r.stretches) if (x?.chainId && Number(x.since) > 0 && !fresh(String(x.chainId))) next.set(String(x.chainId), { since: Number(x.since), waits: x.waits || null });
        for (const [chain, s] of state.stretches) if (fresh(chain)) next.set(chain, s);
        state.stretches = next;
        stretchesLeft(had);
        if (JSON.stringify([...state.stretches].sort()) !== was) now.refresh();
      }
      // And each chat's flows at work (the owner's of 10-28).
      if (Array.isArray(r?.flows)) syncFlows(r.flows);
      // And the Spaces' buttons running (the owner's of 10-29): Now's own rows.
      if (Array.isArray(r?.appRuns)) {
        const was = JSON.stringify(state.appRuns);
        state.appRuns = r.appRuns.filter((/** @type {any} */ x) => x?.project && x.name);
        if (JSON.stringify(state.appRuns) !== was) now.refresh();
      }
      return r;
    } catch {
      return null;
    } finally {
      // What the feed said before every read still on its way was asked outranks none of them.
      holdersAsked.splice(holdersAsked.indexOf(asked), 1);
      const oldest = holdersAsked.length ? Math.min(...holdersAsked) : Infinity;
      for (const [chain, at] of holderHeard) if (at < oldest) holderHeard.delete(chain);
      for (const [chain, at] of stretchHeard) if (at < oldest) stretchHeard.delete(chain);
      for (const [chain, at] of wakeAgainHeard) if (at < oldest) wakeAgainHeard.delete(chain);
    }
  }

  // --- rows ---

  /** The first thing the developer typed in a chat — the row's title until the archive names it. @param {any} c */
  const typedTitle = (c) => firstMessageName(c.turns, (/** @type {any} */ t) => !t.past).slice(0, 48);

  /** Whether a chat of this tab has turns of its own, which its row in the bar stands for. @param {any} c */
  const hasOwnTurns = (c) => c.turns.some((/** @type {any} */ t) => !t.past);
  /**
   * Chats of this tab that have a turn but no archive row yet (the first turn is still streaming, or the archive is
   * catching up): drawn as rows from what the developer typed, never invented, under their project (`localProject`). One
   * the list leaves out as archived is drawn as the server has it (`openArchived`).
   * @param {any[]} sessions
   */
  function localRows(sessions) {
    const known = new Set(sessions.map((s) => s.id));
    const rows = [];
    for (const c of state.chats.values()) {
      if (!hasOwnTurns(c)) continue;
      if (c.chainId && known.has(c.chainId)) continue;
      const archived = c.chainId ? openArchived.get(String(c.chainId)) : null;
      if (archived) {
        rows.push(archived);
        continue;
      }
      const at = new Date(c.createdAt || Date.now()).toISOString();
      rows.push({ id: c.chainId || `local:${c.id}`, title: c.forkedFrom ? `fork @ turn ${c.forkedFrom.atTurn}` : c.title || typedTitle(c) || (c.kind === "open" ? "opened session" : c.load ? "new chat with a loaded session" : "new chat"),
        ...localProject(c, sessions), cwd: c.cwd || null,
        when: at, created: at, turns: c.turns.length, local: c });
    }
    return rows;
  }

  /**
   * A row's second line on a wide bar (§3.2): where it works — the place when not its repository's main folder, else
   * its branch — and what it does now, in the words Now uses; the two apart, so the place's mark stands beside it. A thread
   * on another machine's stand-in (`s.there`): the branch its work comes back onto here, and its state there naming that
   * machine (lib/now.js `thereFact`), never its lead's folder, which its record keeps.
   * @param {any} s @param {{ busy: boolean, paused: boolean, failed: boolean, unread: boolean, again: string }} st @param {any} where
   *   `busy`: a turn runs, the open chat's among them; `again`: when Filament tries its failed woken turn again, in Now's
   *   words, read or not.
   * @returns {{ place: string, rest: string }}
   */
  function twoLine(s, st, where) {
    if (s.there) return { place: s.there.branch || "", rest: thereFact(s.there) };
    const place = where ? where.text : s.cwd ? branchWords(whereOf(s.cwd)) : "";
    const doing = st.paused ? now.factOf(s.id) || "waits for you" : st.busy ? "working" : [st.failed ? "failed" : st.unread ? "finished · unread" : "idle", st.again].filter(Boolean).join(" · ");
    return { place, rest: doing };
  }

  /** A row's age, said again in place as time goes (`paintAges`): the moment it counts from rides the element. @param {any} when */
  function ageEl(when) {
    return h("span", { class: "sess-age", "data-when": when ? String(when) : null }, sessionAge(when));
  }

  /**
   * The rows' ages said again where they stand: time alone moved them, and the bar is not drawn anew for it. A chat that
   * waits for you on something else now than its rows say has those rows drawn again.
   */
  function paintAges() {
    for (const el of list.querySelectorAll(".sess-age")) {
      const when = el.getAttribute("data-when");
      if (!when) continue;
      const words = sessionAge(when);
      if (el.textContent !== words) el.textContent = words;
    }
    const moved = [...factsSaid].filter(([id, said]) => state.pausedChains.has(id) && (now.factOf(id) || "") !== said).map(([id]) => id);
    if (moved.length) patchChats(moved);
  }

  /**
   * Each chat's row as the bar last drew it, by chat: what it was drawn from (`rowFacts`, as said) and the element that
   * stands for it. A row whose facts are as they were stands as it is at the bar's next draw, never made again (dom.js
   * `same`; the performance pass of 11-30: each whole draw — every chat switch, every read of the list — made every row
   * anew, 15-25 elements and their icons each). @type {Map<string, { said: string, el: HTMLElement }>}
   */
  const rowsDrawn = new Map();
  /** The rows the draw going on made anew, kept as drawn once they stand (`keepRows`). @type {{ id: string, said: string, el: HTMLElement }[]} */
  let rowsMade = [];
  /** The chats a whole draw of the bar drew rows of, while it draws; null between draws. @type {Set<string> | null} */
  let rowsSeen = null;
  /** Each chat as its row's newest draw had it: the row's handlers act on the chat as it is when pressed. @type {Map<string, any>} */
  const rowSessions = new Map();

  /**
   * A chat's row: the one that stands where what it is drawn from is as it was, else drawn anew from that.
   * @param {any} s @param {{ timeline?: boolean }} [o]
   */
  function sessionRow(s, o = {}) {
    const id = String(s.id);
    rowSessions.set(id, s);
    rowsSeen?.add(id);
    const f = rowFacts(s, o);
    const said = JSON.stringify(f);
    const had = rowsDrawn.get(id);
    if (had && had.said === said && list.contains(had.el)) return same(had.el);
    const el = rowFrom(f);
    rowsMade.push({ id, said, el });
    return el;
  }

  /**
   * The rows the draw made anew kept, each as the element that stands for it now the draw is done (dom.js `standing`);
   * after a whole draw of the bar, those of chats it no longer draws let go.
   */
  function keepRows() {
    for (const r of rowsMade) rowsDrawn.set(r.id, { said: r.said, el: standing(r.el) });
    rowsMade = [];
    if (!rowsSeen) return;
    for (const id of [...rowsDrawn.keys()]) if (!rowsSeen.has(id)) rowsDrawn.delete(id);
    for (const id of [...rowSessions.keys()]) if (!rowsSeen.has(id)) rowSessions.delete(id);
    rowsSeen = null;
  }

  /**
   * What a chat's turn runs or ran on, whose maker's mark leads its row (ui-marks): its turn at work's, as its run says
   * (`live`: one runs or waits for you), else its newest finished turn's, else the model it names.
   * @param {any} s @param {any} chat @param {boolean} live
   */
  function ranOnNow(s, chat, live) {
    const turnRun = live ? (state.runs || []).find((/** @type {any} */ r) => (r.kind === "agent-turn" || r.kind === "coding-agent") && r.meta?.chain === s.id && r.endedAt == null) : null;
    return (turnRun && runOn(turnRun)) || s.ranOn || (chat?.model ? { model: String(chat.model) } : null);
  }

  /**
   * A chat's name: the archive's label (title, else the first message) names an opened session; only a chat that started
   * here and has no row yet is labelled by what was typed into it. @param {any} s @param {any} chat
   */
  function labelOf(s, chat) {
    return s.title || (chat && chat.kind !== "open" ? typedTitle(chat) : "") || s.preview || (chat ? typedTitle(chat) : "") || "untitled";
  }

  /**
   * A chat's hover card (lib/chat-card.js; the owner's design of 12-01 and answers), as the chat stands when the pointer
   * has rested on its row, in Now or under its project: what its turn ran on and what ran it — the coding agent its
   * account is of (the Library's accounts, `cb.limits`), else the upstream's name —, that account, where it works and
   * what its place holds apart, who started it, what it does now (`state`: said by its row's own words, a team on the
   * side's) and what it ended with. Null for a chat the list no longer has.
   * @param {any} s @param {import("./lib/chat-card.js").CardState | null} [state0]
   */
  function cardOf(s, state0 = null) {
    if (!s) return null;
    const chat = chatFor(s);
    const busy = atWork(s.id, chat);
    const paused = state.pausedChains.has(s.id);
    const holder = state.holders.get(s.id) || null;
    const on = ranOnNow(s, chat, busy || paused);
    const upstream = on?.upstream ? String(on.upstream) : "";
    const account = upstream ? (cb.limits?.rows() || []).find((r) => r.upstream === upstream) || null : null;
    const runner = account?.agentName || (state.config?.upstreams || []).find((/** @type {any} */ u) => u.id === upstream)?.name || "";
    // A thread on another machine's stand-in (`s.there`): where it runs and what keeps it from being followed
    // (lib/threads-pane.js `thereLine`), the branch its work comes back onto here, and its state there — none of its lead's
    // folder, which its record keeps, nor a turn here, which it never runs.
    const there = s.there || null;
    const { where, apart } = there
      ? { where: { text: `${thereLine(there)}${there.branch ? ` · its work comes back onto ${there.branch}` : ""}`, title: "" }, apart: null }
      : placeMarks(s);
    const fact = paused ? now.factOf(s.id) || "" : "";
    const again = state.wakesAgain.get(String(s.id));
    // In its mark's words, as its tooltip said them ("asks: Which file?"), a sentence's start.
    /** @type {import("./lib/chat-card.js").CardState | null} */
    const said = state0 || (there
      ? { words: cap(thereFact(there)), tone: there.state === "asks" ? "needs" : there.state === "works" ? "run" : "" }
      : paused
        ? { words: fact ? cap(fact) : "Waits for you", tone: "needs" }
        : busy || holder
          ? { words: holder ? cap(workingWords(holder)) : "Working", tone: "run" }
          : state.erroredChains?.has(s.id)
            // And when Filament tries it again, where the run that failed was its own, and what a message of yours does to it.
            ? { words: `The last run failed${again ? `. ${wakeAgainTitle(again)}` : ""}`, tone: "err" }
            : state.unreadChains.has(s.id) || s.unread
              ? { words: "Finished since you looked", tone: "unr" }
              : KIND_LABEL[/** @type {keyof typeof KIND_LABEL} */ (s.kind)]
                ? { words: `A ${KIND_LABEL[/** @type {keyof typeof KIND_LABEL} */ (s.kind)]}'s transcript, not one of your chats`, tone: "" }
                : null);
    const facts = chatCardFacts({
      name: `${s.fork || s.kind === "fork" ? "⑂ " : ""}${labelOf(s, chat)}`,
      project: placeName(String(listedProjectName(s) || s.cwd || "")),
      at: Number(s.lastAt) || null,
      turns: Number(s.turns) || 0,
      on,
      runner,
      account,
      where,
      apart,
      from: fromAgentsWords(s) || threadOfWords(s, sessionsIndex()),
      state: said,
      last: typeof s.state === "string" ? s.state : null,
    }, Date.now());
    return chatCard(h, facts);
  }

  /** Where a row's card stands beside: the popover it is drawn in (the rail's Now), else the bar. @param {Element} row */
  function cardBeside(row) {
    return row.closest(".zc-popover") || host;
  }

  /**
   * Everything a chat's row is drawn from, as words and marks — `rowFrom` reads nothing else: the chat as the list and the
   * page know it, where it works, who is at work in it, whether it is the one shown.
   * @param {any} s @param {{ timeline?: boolean }} o
   */
  function rowFacts(s, o) {
    const chat = s.local || chatByChain(s.id);
    // Not while a Space is on screen, nor another machine's chat shown in place: their row is the mark (`atSpace`, `showingThere`).
    const current = !spaceAt && !guestAt && !!chat && chat.id === state.currentId;
    // The spinner serves any holder (Facade D11): a run of this page's own, or another tab's turn, a coding agent's
    // own, a chat's move — whose words ("Claude Code is working on its own") are the server's, from the `turns` topic
    // or the holders tick.
    const holder = state.holders.get(s.id) || null;
    // A thread on another machine's stand-in (the remote threads plan's rt3a) runs no turn here: its state there marks it
    // — a question of it waiting for you there, a turn of it at work there —, shown or not, as no page here shows them.
    const there = s.there || null;
    const thereAsks = there?.state === "asks";
    const thereWorks = there?.state === "works";
    const busy = atWork(s.id, chat);
    const running = busy && !current;
    const paused = state.pausedChains.has(s.id);
    const unread = state.unreadChains.has(s.id) || s.unread;
    const failed = state.erroredChains?.has(s.id);
    const wakeAgain = state.wakesAgain.get(String(s.id));
    const again = wakeAgain ? wakeAgainFact(wakeAgain) : "";
    if (paused) factsSaid.set(String(s.id), now.factOf(s.id) || "");
    else factsSaid.delete(String(s.id));
    // Its maker's mark leads it (ui-marks): whose model its turn at work runs on, as its run says, else its newest
    // finished turn ran on — a chat no turn has said so of yet, the model it names. At work, it turns in its ring; else
    // one badge: it waits for you (Now's orange, proposal_ux §4.1, what on in its hover), its last run failed, or it
    // finished since you looked.
    const waits = (paused && !current) || thereAsks;
    const works = !waits && ((!!holder && !current) || running || thereWorks);
    /** @type {import("./lib/makers.js").Badge | null} */
    const badge = waits ? "needs" : works ? null : failed ? "err" : unread ? "unr" : null;
    const mark = {
      on: ranOnNow(s, chat, busy || paused),
      run: works,
      badge,
      // Its label's words (its card says them to the eye: `cardOf`).
      title: thereAsks
        ? `It asks you on ${there?.machine.name}`
        : waits
          ? now.factOf(s.id) || ""
          : thereWorks
            ? `Working on ${there?.machine.name}`
            : works && holder
              ? workingWords(holder)
              : [badge === "err" ? "the last run failed" : "", works ? "" : again].filter(Boolean).join(" · "),
    };
    const label = labelOf(s, chat);
    // A thread (core/threads.js) under the chat that started it stands a step in, two at most (`nestThreads`); further
    // down, or apart from that chat, its byline names it.
    const at = threadAt.get(String(s.id)) || null;
    const step = at?.step || 0;
    // Where it works, and the mark of what its place holds not on main yet (`placeMarks`), beside it in either width of
    // the bar — beside the title it cut the title short. A stand-in's folder is its lead's, which says nothing of it.
    const { where, apart } = there ? { where: null, apart: null } : placeMarks(s);
    return {
      id: String(s.id),
      current,
      // Its second line in Now's orange: it waits for you, here or on its machine.
      paused: paused || thereAsks,
      mark,
      pinned: !!s.pinned,
      // No Pin on a view-only device's page: it writes the chat's settings.
      pin: !cb.viewOnly?.(),
      movable: moves.draggable(s),
      label,
      step,
      threadOf: step && !at?.deep ? "" : threadOfWords(s, sessionsIndex()),
      threads: foldOf(s),
      // Named by the side model a moment ago: the name writes itself in. A draw meanwhile keeps the row, its writing going
      // on; no delay is set on it, which would set the writing ahead.
      named: namedSince(String(s.id), label) != null,
      fork: !!(s.fork || s.kind === "fork"),
      kind: KIND_LABEL[s.kind] || "",
      archived: !!s.archived,
      // A chat another machine's agents started here (the remote-agents plan's s-ui): whose, on a line under its name —
      // beside it, the words cut a narrow bar's title to its first letters, as the place's mark once did.
      from: fromAgentsWords(s) || "",
      // A thread on another machine: where it runs, on a line under its name (lib/threads-pane.js `thereRowWords`).
      there: there ? thereRowWords(there) : "",
      where,
      apart,
      two: twoLine(s, { busy, paused, failed: !!failed, unread: !!unread, again }, where),
      timeline: !!o.timeline,
      proj: listedProjectName(s) || s.cwd || "",
      when: s.when ?? null,
    };
  }

  /**
   * A lead's fold as its row shows it (the owner's design of 11-30, "Left bar, limits and threads", screen 8): whether its
   * threads stand open under it, and how many; folded, its marks of them — each thread's maker's mark, in its ring at
   * work, its badge where it waits for you or failed (`threadsFolded`). Null for a row with no threads under it, and for a
   * thread, whose own stand open with its lead's.
   * @param {any} s
   */
  function foldOf(s) {
    const id = String(s.id);
    if (threadAt.has(id) || !threadsUnder.get(id)?.length) return null;
    const threads = threadsBelow(id, threadsUnder);
    const open = leadsOpen.has(id);
    const { shown, said } = threadsFolded(open ? [] : threads.map((t) => {
      const chat = chatFor(t);
      // A thread on another machine by its state there (`rowFacts`).
      const paused = state.pausedChains.has(t.id) || t.there?.state === "asks";
      const run = !paused && (!!state.holders.get(t.id) || atWork(t.id, chat) || t.there?.state === "works");
      /** @type {"needs" | "err" | null} */
      const badge = paused ? "needs" : !run && state.erroredChains?.has(t.id) ? "err" : null;
      return { on: ranOnNow(t, chat, run || paused), run, badge };
    }), STACK_MARKS);
    return { open, n: threads.length, marks: shown, said: open ? "" : said };
  }

  /** A chat's row, drawn from what `rowFacts` says of it alone. @param {ReturnType<typeof rowFacts>} f */
  function rowFrom(f) {
    /** The chat as the bar has it now: a row kept from an earlier draw acts on the newest (`rowSessions`). */
    const sOf = () => rowSessions.get(f.id) || null;
    // Its card says what each part of it would have in a tooltip (`cardOf`): the parts say it to a reader alone.
    const lead = makerMark(h, makerOf(f.mark.on), { run: f.mark.run, badge: f.mark.badge, title: f.mark.title, tip: false });
    // Its Pin at its end, in its age's place, under the pointer: the lead is its mark's.
    const pin = h("button", {
      class: `ghost icon row-act pin ${f.pinned ? "on" : ""}`,
      type: "button",
      title: f.pinned ? "Unpin chat" : "Pin chat",
      html: ICONS.pin,
      onclick: async (/** @type {Event} */ e) => {
        e.stopPropagation();
        const s = sOf();
        if (!s) return;
        try {
          // What the button offered, and the chat as the server's answer has it (`markIn`).
          s.pinned = markIn(await api(`/sessions/${encodeURIComponent(s.id)}/settings`, { method: "PATCH", body: { patch: { display: { pinned: !f.pinned } } } }), "display.pinned");
          load(query);
        } catch (err) {
          cb.onToast?.(String(/** @type {any} */ (err)?.message || err), "err");
        }
      },
    });
    const leadSlot = h("span", { class: "row-lead" }, lead);
    const title = h("span", { class: `sess-title${f.named ? " is-named" : ""}` }, f.fork ? "⑂ " : "", f.label);
    const { where, apart, two } = f;
    const mark = () => (apart ? h("span", { class: "row-apart" }, apart.text) : null);
    const twoText = [two.place, two.rest].filter(Boolean).join(" · ");
    const body = h("span", { class: "sess-main" },
      h("span", { class: "row-title-line" }, title,
        f.kind ? h("span", { class: "row-archived" }, f.kind) : null,
        f.archived ? h("span", { class: "row-archived" }, "archived") : null),
      f.from
        ? h("span", { class: "row-from" },
          h("span", { class: "row-where-ic", html: icon("bot") }), h("span", { class: "row-where-text" }, f.from))
        : null,
      f.threadOf
        ? h("span", { class: "row-from row-thread" },
          h("span", { class: "row-where-ic", html: ICONS.messagesSquare }), h("span", { class: "row-where-text" }, f.threadOf))
        : null,
      f.there
        ? h("span", { class: "row-from row-there" },
          h("span", { class: "row-where-ic", html: ICONS.monitor }), h("span", { class: "row-where-text" }, f.there))
        : null,
      where
        ? h("span", { class: "row-where" },
          h("span", { class: "row-where-ic", html: icon("gitBranch") }), h("span", { class: "row-where-text" }, where.text), mark())
        : null,
      // Wide (§3.2): every row's second line, where it works and what it does; the bar's width shows or hides it.
      twoText && !f.timeline
        ? h("span", { class: `row-two${f.paused ? " needs" : ""}` },
          two.place, mark(), two.place && two.rest ? ` · ${two.rest}` : two.rest)
        : null,
      f.timeline
        ? h("span", { class: "row-sub" }, h("span", { class: "row-proj" }, f.proj), ageEl(f.when))
        : null);
    // A lead with threads (`foldOf`): folded, its threads' marks and how many; its chevron in its age's place, which
    // opens or folds them.
    const fold = f.threads;
    const age = f.timeline || fold ? null : ageEl(f.when);
    const marks = fold && !fold.open
      ? h("span", { class: "row-stack", role: "img", "aria-label": fold.said },
        ...fold.marks.map((m) => makerMark(h, makerOf(m.on), { small: true, run: m.run, badge: m.badge, tip: false })),
        h("span", { class: "row-stack-n" }, String(fold.n)))
      : null;
    const chevron = fold
      ? h("button", {
        class: "ghost icon row-fold",
        type: "button",
        title: fold.open ? "Fold its threads" : `Show its ${fold.n === 1 ? "thread" : `${fold.n} threads`}`,
        "aria-expanded": fold.open ? "true" : "false",
        html: fold.open ? ICONS.chevronDown : ICONS.chevronRight,
        onclick: (/** @type {Event} */ e) => {
          e.stopPropagation();
          foldLead(f.id);
        },
        // Its own press, not the row's.
        onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); },
      })
      : null;

    const move = f.movable ? moves.row(f.id) : null;
    const row = h("div", {
      ...move?.attrs,
      class: `sess-row ${f.pinned ? "pinned" : ""} ${f.current ? "current" : ""} ${f.timeline ? "tl" : ""} ${where ? "where" : ""} ${f.from || f.threadOf || f.there ? "from" : ""} ${twoText && !f.timeline ? "has-two" : ""}${f.step ? " is-thread" : ""}${fold ? " is-lead" : ""}${f.mark.badge === "unr" ? " unr" : ""}`,
      role: "button",
      tabindex: "0",
      // Its key in either place, so a move between Now and here is drawn as one (bar-flight.js), and a draw keeps it.
      "data-key": `chat:${f.id}`,
      "data-flip": `chat:${f.id}`,
      "data-chain": f.id,
      onclick: () => {
        markSeen(f.id);
        const s = sOf();
        const chat = s ? chatFor(s) : null;
        if (chat) cb.onSelectChat(chat.id);
        else if (s) cb.onOpen(s);
      },
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); /** @type {HTMLElement} */ (e.currentTarget).click(); }
        else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const s = sOf();
          if (s) chatMenu(s, /** @type {HTMLElement} */ (e.currentTarget));
        }
        // A lead's threads open on → and fold on ←, as a tree's branch does, beside its chevron (the owner's of 12-02).
        else if (fold && e.target === e.currentTarget && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          if (fold.open === (e.key === "ArrowLeft")) {
            e.preventDefault();
            foldLead(f.id);
          }
        }
        else if (e.key === "Delete" && !cb.viewOnly?.()) {
          e.preventDefault();
          const s = sOf();
          if (s) void deleteChat(s);
        }
      },
      // Its menu on the row that stands.
      oncontextmenu: (/** @type {MouseEvent} */ e) => {
        e.preventDefault();
        const s = sOf();
        if (s) chatMenu(s, /** @type {HTMLElement} */ (e.currentTarget));
      },
    }, leadSlot, body, marks, age, f.pin ? pin : null, chevron, move?.button);
    hoverCard(row, { build: () => cardOf(sOf()), beside: cardBeside });
    return row;
  }

  /**
   * A team on the side of the chat above, a line under its row (HarnessV4_Tasks U13-D5; mock-v3-agents): "↳ BugHunters",
   * a "side" tag, its state; pressed, the team's own chat opens.
   * @param {{ s: any, name: string, state: string, words: string }} x
   */
  function sideRow(x) {
    const s = x.s;
    const chat = chatByChain(s.id);
    const current = !spaceAt && !guestAt && !!chat && chat.id === state.currentId;
    // Its lead's maker's mark, as a chat's row wears its own: at work, its ring; else its lead asks you, its last turn
    // failed, or it finished.
    const lead = makerMark(h, makerOf(s.ranOn), x.state === "works"
      ? { run: true, tip: false }
      : x.state === "asks"
        ? { badge: "needs", title: "its lead asks you", tip: false }
        : x.state === "stopped"
          ? { badge: "err", title: "its last turn failed", tip: false }
          : { badge: "done", tip: false });
    // Its card says the team's state in its own words (`cardOf`).
    /** @type {import("./lib/chat-card.js").CardState} */
    const said = { words: `${x.name}, on the side of the chat above: ${x.words}`, tone: x.state === "works" ? "run" : x.state === "asks" ? "needs" : x.state === "stopped" ? "err" : "" };
    const row = h("div", {
      class: `sess-row sess-side is-${x.state}${current ? " current" : ""}`,
      role: "button",
      tabindex: "0",
      "data-key": `side:${s.id}`,
      "data-flip": `side:${s.id}`,
      onclick: () => {
        markSeen(s.id);
        if (chat) cb.onSelectChat(chat.id); else cb.onOpen(s);
      },
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); /** @type {HTMLElement} */ (e.currentTarget).click(); }
      },
      oncontextmenu: (/** @type {MouseEvent} */ e) => {
        e.preventDefault();
        chatMenu(s, /** @type {HTMLElement} */ (e.currentTarget));
      },
    },
    h("span", { class: "row-lead" }, lead),
    h("span", { class: "sess-main" }, h("span", { class: "row-title-line" }, h("span", { class: "sess-title" }, `↳ ${x.name}`), h("span", { class: "row-side" }, "side"))),
    h("span", { class: "sess-age" }, x.words));
    hoverCard(row, { build: () => cardOf(sessionOf(String(s.id)) || s, said), beside: cardBeside });
    return row;
  }

  /**
   * What only the list does for a chat (lib/chat-menu.js): its row's menu's, and the header's for the chat shown
   * (`listActs`). @param {any} s
   */
  function rowActs(s) {
    return {
      thread: !!s.threadOf,
      markUnread: () => void api(`/sessions/${encodeURIComponent(s.id)}/settings`, { method: "PATCH", body: { patch: { display: { unread: true } } } }).then((/** @type {any} */ r) => {
        s.unread = markIn(r, "display.unread");
        if (s.unread) state.unreadChains.add(s.id);
        now.refresh(true);
        draw();
      }).catch((e) => cb.onToast?.(errOf(e), "err")),
      ...(s.threadOf ? { detach: () => void detachThread(s) } : {}),
      loadInto: () => cb.onLoadSession?.(s),
      child: { why: childProblem(state.sessions || [], s), run: () => newChildThread(s, (id) => childMade(s, id)) },
      moves: moves.items(s),
      remove: () => void deleteChat(s),
    };
  }

  /**
   * A row's menu (right-click): the chat's one menu, its name's in the header the same (lib/chat-menu.js); what needs the
   * chat shown, the page opens it for first (`openActs`). @param {any} s @param {HTMLElement} anchor
   */
  function chatMenu(s, anchor) {
    const id = String(s.id);
    menu(chatMenuItems(
      { has: true, pinned: !!s.pinned, archived: !!s.archived, thread: !!s.threadOf, live: atWork(id, chatFor(s)), viewOnly: !!cb.viewOnly?.() },
      {
        reload: () => cb.onOpen(s),
        ...cb.openActs?.(id),
        ...rowActs(s),
        pin: (pinning) => void api(`/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { display: { pinned: pinning } } } }).then((/** @type {any} */ r) => { s.pinned = markIn(r, "display.pinned"); load(query); }).catch((e) => cb.onToast?.(errOf(e), "err")),
        rename: () => void renameChat(s),
        // Archive asks first where the chat has threads, whether they go with it (archive-chat.js); Unarchive brings back
        // the threads its Archive all archived with it, and says so (`threadsBack`), and each folder git did not make again
        // (`foldersNotMade`).
        archive: () => void archiveChat({ id, name: labelOf(s, chatFor(s)) }, (text, kind) => cb.onToast?.(text, kind)).then((done) => { if (done) load(query); }),
        unarchive: () => void api(`/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { display: { archived: false } } } }).then((/** @type {any} */ r) => {
          const back = threadsBackWords(labelOf(s, chatFor(s)), Array.isArray(r?.threadsBack) ? r.threadsBack.length : 0, Array.isArray(r?.foldersNotMade) ? r.foldersNotMade : []);
          if (back) cb.onToast?.(back);
          load(query);
        }).catch((e) => cb.onToast?.(errOf(e), "err")),
        copyPath: () => void copyText(s.cwd || "", { what: "the path" }),
        copyChatPath: () => void copyText(`${location.origin}${location.pathname}${routeFor("task", { id })}`, { what: "the chat path" }),
        copyId: () => void copyText(id, { what: "the session ID" }),
        fork: () => cb.onForkSession?.(s),
      },
    ), { anchor, side: "bottom", align: "start" });
  }

  /** @param {any} e */
  const errOf = (e) => String(/** @type {any} */ (e)?.message || e);
  /** A chat's mark (`display.pinned`, `display.unread`) as a write of its settings answers: never the page's own guess (X10). @param {any} r @param {string} path */
  const markIn = (r, path) => r?.flat?.[path] === true;

  /**
   * A thread detached from its lead (POST /sessions/:id/detach): a chat of its own, in its folder still. Both rows are
   * read again, here and on every page the server tells. @param {any} s
   */
  async function detachThread(s) {
    try {
      await api(`/sessions/${encodeURIComponent(s.id)}/detach`, { method: "POST" });
      cb.onToast?.(`${labelOf(s, chatFor(s))} is a chat of its own now`);
      load(query);
    } catch (e) {
      cb.onToast?.(errOf(e), "err");
    }
  }

  /**
   * A chat made a thread of the one it was dropped on: in one project at once, from another by the move's preview with
   * its lead named (move-project.js `moveUnder`). Its lead's threads open, to show it there. @param {any} s @param {any} lead
   */
  async function attachChat(s, lead) {
    if (s.project !== lead.project) return moves.moveUnder(s, lead);
    try {
      await api(`/sessions/${encodeURIComponent(s.id)}/attach`, { method: "POST", body: { lead: String(lead.id) } });
      cb.onToast?.(`${labelOf(s, chatFor(s))} is a thread of ${labelOf(lead, chatFor(lead))} now`);
      if (!leadsOpen.has(String(lead.id))) foldLead(String(lead.id));
      load(query);
    } catch (e) {
      cb.onToast?.(errOf(e), "err");
    }
  }

  /**
   * A thread made by New child thread…: the list read again, its lead's threads open, and the thread opened for its
   * first message. @param {any} lead @param {string} id
   */
  async function childMade(lead, id) {
    if (!leadsOpen.has(String(lead.id))) foldLead(String(lead.id));
    await load(query);
    cb.onOpen(sessionOf(id) || { id, title: "", cwd: lead.cwd, project: lead.project, threadOf: String(lead.id) });
  }

  /** @param {any} s */
  async function deleteChat(s) {
    const yes = await confirmDialog({ title: "Delete this chat?", description: "The session and its archive leave with it; this cannot be undone.", confirmLabel: "Delete", destructive: true });
    if (!yes) return;
    try {
      await api(`/memory/sessions/${encodeURIComponent(s.id)}/delete`, { method: "POST" });
      cb.onDeleted?.(String(s.id));
      cb.onToast?.("Chat deleted");
      load(query);
    } catch (e) {
      cb.onToast?.(String(/** @type {any} */ (e)?.message || e), "err");
    }
  }

  /** @param {any} s */
  async function renameChat(s) {
    const input = h("input", { class: "zc-input", type: "text", value: s.title || "", placeholder: "the chat's name" });
    const commit = async () => {
      const title = input.value.trim();
      if (!title || title === (s.title || "")) { d.close(); return; }
      try {
        await api(`/sessions/${encodeURIComponent(s.id)}/settings`, { method: "PATCH", body: { patch: { display: { title } } } });
        d.close();
        load(query);
      } catch (e) {
        cb.onToast?.(String(/** @type {any} */ (e)?.message || e), "err");
      }
    };
    const d = dialog({
      title: "Rename chat",
      body: h("div", { class: "flex flex-col gap-2" }, input),
      actions: [
        { label: "Cancel", variant: "outline", onClick: () => d.close() },
        { label: "Rename", onClick: () => commit() },
      ],
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commit(); }
    });
    input.focus();
  }

  /**
   * Sessions grouped by their memory project. A project is the archive's record (its id, its dossier, its learned
   * items, its settings) under the one folder rule — a folder named with "Add project" is a project before any chat
   * lands under it, so the archive's project rows seed the groups and the sessions fill them. Sessions that named no
   * folder land under the archive's "none" project.
   * @param {any[]} sessions
   */
  function projectGroups(sessions) {
    const byProject = new Map();
    // Kept to one project (`scope`), its group alone, there before its first chat is.
    if (scope) byProject.set(scope.id, { id: scope.id, name: scope.name, cwd: scope.cwd, lastSeen: 0, rows: [] });
    for (const p of state.projects || []) {
      if (!p?.id || p.id === "none" || (scope && p.id !== scope.id)) continue;
      byProject.set(p.id, { id: p.id, name: p.outside ? "No Project" : p.name || p.cwd || p.id, cwd: p.cwd || "", lastSeen: p.last_seen || 0, rows: [] });
    }
    for (const s of sessions) {
      // Kept to one project, every chat the list shows stands in its group (`rowInScope`).
      const key = scope ? scope.id : s.project || "none";
      if (!byProject.has(key)) byProject.set(key, { id: key, name: listedProjectName(s) || s.cwd || "(no folder)", cwd: s.cwd || "", lastSeen: 0, rows: [] });
      byProject.get(key).rows.push(s);
    }
    const groups = [...byProject.values()];
    for (const g of groups) g.rows.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || byTime(a, b));
    // Newest activity first; a project with no chats yet sorts by when it was named.
    const stamp = (g) => (g.rows[0] ? Date.parse(String((sortBy === "created" ? g.rows[0].created : g.rows[0].when) || g.rows[0].when || "")) || 0 : Number(g.lastSeen) || 0);
    groups.sort((a, b) => stamp(b) - stamp(a));
    return groups;
  }

  /** Newest first by the chosen stamp. @param {any} a @param {any} b */
  const byTime = (a, b) => String((sortBy === "created" ? b.created : b.when) || b.when || "").localeCompare(String((sortBy === "created" ? a.created : a.when) || a.when || ""));

  /** The Projects header: its name, Add project and the filter menu. */
  const projectsHeader = () => {
    const addBtn = h("button", {
      class: "ghost icon row-act lb-act-btn",
      type: "button",
      "aria-label": "Add project",
      html: ICONS.plus,
      onclick: (/** @type {Event} */ e) => {
        e.stopPropagation();
        cb.onAddProject?.();
      },
    });
    tooltip(addBtn, { title: "Add project" });
    // Kept to one project (`scope`), its chats' head: the IDE's window holds the project, and adds none.
    return h("div", { class: "projects-head lb-sec", "data-key": "head:projects", "data-flip": "head:projects" },
      h("span", { class: "projects-title lb-sec-name" }, organizeBy === "grouped" || scope ? WORDS.chats : "Projects"), cb.viewOnly?.() || scope ? null : addBtn, filterBtn());
  };

  /** Pinned's head, a section of the bar like the others. */
  const pinnedHeader = () => h("div", { class: "lb-sec pinned-head", "data-key": "head:pinned", "data-flip": "head:pinned" }, h("span", { class: "lb-sec-name" }, "Pinned"));

  /** The Spaces head (A6): between Pinned and Projects, its + New Space…. */
  const spacesHeader = () => {
    const addBtn = h("button", {
      class: "ghost icon row-act lb-act-btn",
      type: "button",
      "aria-label": "New Space…",
      html: ICONS.plus,
      onclick: (/** @type {Event} */ e) => {
        e.stopPropagation();
        openNewSpace();
      },
    });
    tooltip(addBtn, { title: "New Space…: a Space of your own, belonging to no project" });
    // A view-only device's page makes no Space (p4-view-ui).
    return h("div", { class: "projects-head lb-sec spaces-head", "data-key": "head:spaces", "data-flip": "head:spaces" }, h("span", { class: "projects-title lb-sec-name" }, "Spaces"), cb.viewOnly?.() ? null : addBtn);
  };

  /** New Space…: its sheet; once made, the bar reads it and its Space opens. */
  function openNewSpace() {
    newSpaceSheet({
      onDone: (row) => {
        cb.onToast?.(`${row.name} is made: its files go in ${row.folder}`);
        void loadSpaces();
        load(query);
        cb.onSpace?.(row.project);
      },
    });
  }

  /** A Space of your own's name and reach, changed on its sheet. @param {{ project: string }} o */
  async function changeOwnSpace(o) {
    try {
      const all = await api("/spaces/own");
      const space = (all?.spaces || []).find((/** @type {any} */ x) => x.project === o.project);
      if (!space) throw new Error("That Space is gone.");
      newSpaceSheet({ space, onDone: (row) => { cb.onToast?.(`${row.name} is changed`); void loadSpaces(); load(query); } });
    } catch (e) {
      cb.onToast?.(errOf(e), "err");
    }
  }

  /**
   * A project's group in the bar — or a Space of your own's, under Spaces (A6): its name, its count of chats, its ⋯; open,
   * its Space row first, then its chats.
   * @param {{ id: string, name: string, cwd: string, rows: any[] }} g @param {boolean} open  open where nothing was set by hand
   * @param {{ project: string, name: string, folder: string } | null} [own]
   */
  function groupEl(g, open, own = null) {
    const body = h("div", { class: "sess-group-body" });
    const leaf = own ? own.name : (g.name || "").split(/[\\/]/).pop() || g.name;
    // Its folder in its chip's colour: the chip a row of it shows in Now, named as Now names it.
    const named = placeName(String((g.rows[0] && listedProjectName(g.rows[0])) || g.rows[0]?.cwd || g.name || ""));
    const remembered = openState.get(g.id);
    // Its chats at home: not one that stands in Now, nor one under Pinned — a pinned chat and its threads. Its count is those, what
    // it opens to, and its tooltip says where the rest stand (the Designer's of 10-27, on the Hunter's find).
    const home = g.rows.filter((s) => !pinnedApart.has(String(s.id)) && !now.stands(String(s.id)));
    const inNow = g.rows.filter((s) => now.stands(String(s.id))).length;
    // The other machines' chats of its repository (the remote desk of 11-22) stand with its own, counted with them.
    const theirs = own ? [] : deskJoined.get(String(g.id)) || [];
    const counted = projectCountWords(home.length + theirs.length, inNow, g.rows.length - home.length - inNow);
    /** Its folder's glyph, open or folded. @param {boolean} opened */
    const folderIc = (opened) => (own ? ICONS.layoutGrid : opened ? ICONS.folderOpen : ICONS.folder);
    /** Its head, its mark as who is at work in it stands now. @param {boolean} opened */
    const summaryOf = (opened) => {
      const mark = foldedMark(home);
      return h("summary", {
        "data-flip": `project:${g.id}`,
        "data-move-to": own ? null : g.id,
        "aria-label": [leaf, ...(own ? [] : counted.split(" · ")), ...(mark ? [String(mark.getAttribute("title"))] : [])].join(", "),
        // Right-click: its ⋯'s menu (10-29: Make a Space is there).
        oncontextmenu: (/** @type {MouseEvent} */ e) => {
          if (own) return;
          e.preventDefault();
          projectMenu(g, /** @type {HTMLElement} */ (e.currentTarget));
        },
      },
        h("span", { class: `${own ? "proj-ic own-space-ic" : "proj-ic"} c-${chipTone(named)}`, html: folderIc(opened) }),
        h("span", { class: "proj" }, leaf),
        mark,
        backCount(theirs),
        own ? null : h("span", { class: "proj-count", "data-key": "count", title: counted }, String(home.length + theirs.length)),
        own ? ownSpaceMenuBtn(own) : projectMenuBtn(g));
    };
    const opened = !!(remembered ?? open);
    const det = h("details", {
      class: `sess-group${own ? " own-space" : ""}`, "data-key": `project:${g.id}`, "data-project": g.id, ...(opened ? { open: "" } : {}),
      ontoggle: (/** @type {Event} */ e) => {
        const d = /** @type {HTMLDetailsElement} */ (e.currentTarget);
        openState.set(g.id, d.open);
        const ic = d.querySelector(".proj-ic");
        if (ic) setHtml(/** @type {HTMLElement} */ (ic), folderIc(d.open));
      },
    }, summaryOf(opened), body);
    // A Space of your own's first row is its Board: the group's head is the Space (the Designer's redesign of 10-29). Its
    // rows are its Board and its apps alone — never its chats (the owner's of 11-05): one at work or waiting on you stands
    // in Now, and the rest are found by search and on the Space's page.
    body.replaceChildren(...keptSpaceRows(g, own, "", !!own), ...(own ? [] : nestThreads(home).flatMap((s) => rowsOf(s))));
    // The other machines' chats of its repository after its own (the remote desk of 11-22).
    body.append(...theirs.map(deskChatRow));
    // Who is at work in it moved and no chat came or went: its folded head's mark again, on the head that stands.
    partOf(g.id, () => {
      const live = projectEls.get(g.id);
      const summary = live?.querySelector(":scope > summary");
      if (live && summary) morph(summary, summaryOf(live.open));
    });
    return det;
  }

  /** One of a project's parts that show who is at work in it (`atWorkParts`). @param {string} id @param {() => void} paint */
  function partOf(id, paint) {
    let arr = atWorkParts.get(id);
    if (!arr) atWorkParts.set(id, (arr = []));
    arr.push(paint);
  }

  /**
   * A project's Space row (`spaceRows`), kept with its project's parts: its count of chats working is drawn again as a
   * turn begins or ends (`patchChats`).
   * @param {{ id: string, rows: any[] }} g @param {{ project: string, name: string, folder: string } | null} [own]
   * @param {string} [name] @param {boolean} [board]  a Space of your own's Board, in its group
   */
  function keptSpaceRows(g, own = null, name = "", board = false) {
    const rows = spaceRows(g, own, name, board);
    const key = rows[0]?.getAttribute("data-key");
    if (key) partOf(g.id, () => {
      const live = [...list.querySelectorAll(".space-row")].find((x) => x.getAttribute("data-key") === key);
      const next = spaceRows(g, own, name, board)[0];
      if (live && next) morph(live, next);
    });
    return rows;
  }

  /**
   * Who is at work in these chats moved — a turn began or ended, here or in another window — and none of them came to
   * Now or went home: their rows are drawn again where they stand, with their projects' marks and Space rows, and nothing
   * else. The bar was drawn anew whole for each, every row of it measured twice for its moves. A chat that comes or goes
   * is a move, which Now has the bar draw whole (`onMoved`); a press holds the patch as it holds a draw.
   * @param {Iterable<string>} chains
   */
  function patchChats(chains) {
    const was = draws;
    // The chat open may work now: Now marks its row too, and says when a chat came or went.
    now.refresh();
    if (draws !== was || drawHeld || loadFailed) return;
    if (hold.pressing()) {
      drawHeld = true;
      return;
    }
    const drawn = new Set(chains);
    // A thread's lead marks it while folded, where it has no row of its own (`foldOf`).
    for (const chain of [...drawn]) {
      const lead = threadAt.get(chain)?.lead;
      if (lead) drawn.add(lead);
    }
    // A thread that came out from behind its lead's finished line, or went behind it, stands elsewhere now: the bar is
    // drawn whole, as for a chat that came or went.
    if ([...drawn].some(finishedMoved)) {
      draw();
      return;
    }
    const key = focusedKey();
    const shown = shownSessions();
    for (const chain of drawn) {
      const s = shown.find((x) => x.id === chain);
      if (!s) continue;
      for (const row of list.querySelectorAll(".sess-row")) if (row.getAttribute("data-chain") === chain) morph(row, sessionRow(s, { timeline: row.classList.contains("tl") }));
      for (const paint of atWorkParts.get(String(s.project || "none")) || []) paint();
    }
    keepRows();
    refocus(key);
  }

  /**
   * Whether a lead's threads finished and seen are other than its last draw put behind its finished line
   * (`threadsFinished`): one of them began, waits for you or failed, or one was seen. False for a chat that leads no
   * threads in the list. @param {string} lead
   */
  function finishedMoved(lead) {
    if (threadAt.has(lead) || !threadsUnder.has(lead)) return false;
    const was = new Set((finishedOf.get(lead)?.behind || []).map((t) => String(t.id)));
    const is = threadsBelow(lead, threadsUnder).filter(settledThread);
    return is.length !== was.size || is.some((t) => !was.has(String(t.id)));
  }

  /**
   * The chats the list shows: this tab's that have no row yet, and the archive's, its archived projects' kept out but in
   * the Archived view; kept to one project (`scope`), that project's alone.
   */
  function shownSessions() {
    const all = state.sessions || [];
    return [...localRows(all), ...all.filter((s) => showArchived || !archivedProjects.has(String(s.project || "")))].filter(rowInScope);
  }

  /** A chat's own chat on this page, or the local row's. @param {any} s */
  const chatFor = (s) => s.local || chatByChain(s.id);

  /**
   * A folded project's marks for its chats at home that wait for you or work — Now folded, or a move waiting for the
   * pointer —, shown only while the project is folded (the owner's design of 12-01 and answer): each chat's maker's mark
   * as its row wears it, the ones that wait for you first with their badge, then those at work in their ring; past
   * STACK_MARKS, how many more. A pinned chat stands under Pinned, and marks it there.
   * @param {any[]} home  the project's chats at home
   */
  function foldedMark(home) {
    const waits = home.filter((s) => state.pausedChains.has(s.id));
    const works = home.filter((s) => !state.pausedChains.has(s.id) && atWork(s.id, chatFor(s)));
    const all = [...waits, ...works];
    if (!all.length) return null;
    const said = [waits.length ? `${waits.length === 1 ? "A chat" : `${waits.length} chats`} in it ${waits.length === 1 ? "waits" : "wait"} for you` : "", works.length ? `${works.length} working in it` : ""].filter(Boolean).join(" · ");
    const more = all.length - STACK_MARKS;
    return h("span", { class: "proj-live proj-stack", role: "img", "aria-label": said, title: said },
      ...all.slice(0, STACK_MARKS).map((s) => makerMark(h, makerOf(ranOnNow(s, chatFor(s), true)), state.pausedChains.has(s.id) ? { small: true, badge: "needs", tip: false } : { small: true, run: true, tip: false })),
      more > 0 ? h("span", { class: "proj-stack-more" }, `+${more}`) : null);
  }

  /** What the last draw laid out by: a draw that changes it — the grouping, Now's place, the archive — draws still. */
  let laidOut = "";
  /** The open chat's row id at the last draw/patch, and the set of live-sending chains then, for incremental `drawOpen`. @type {string | null} */
  let lastOpenRowId = null;
  /** @type {Set<string>} */
  let lastSending = new Set();
  /** Current open chat's row id (its `chainId`, or `local:<id>` if it has turns but no session yet, else null). */
  const openRowIdNow = () => {
    const c = state.currentId ? state.chats.get(state.currentId) || null : null;
    if (!c) return null;
    if (c.chainId) return String(c.chainId);
    return c.turns?.some((/** @type {any} */ t) => !t.past) ? `local:${c.id}` : null;
  };
  const snapshotOpen = () => {
    lastOpenRowId = spaceAt || guestAt ? null : openRowIdNow();
    lastSending = new Set(sendingChains());
    seenDirty.clear();
  };

  /**
   * Incremental update when the open chat, its live turn, or a click's seen mark changes: patches only the affected
   * rows (previous open chat, new open chat, newly live/settled chains, newly seen chains) instead of rebuilding and
   * FLIP-measuring the entire sidebar. Falls back to `draw()` when structure/local rows/spaces/Now membership changed.
   */
  function drawOpen() {
    if (draws === 0 || loadFailed || drawHeld || !listRead || spaceAt || guestAt) {
      draw();
      return;
    }
    const nextOpen = openRowIdNow();
    const nowSending = new Set(sendingChains());
    /** @type {Set<string>} */
    const changed = new Set(seenDirty);
    seenDirty.clear();
    if (lastOpenRowId && lastOpenRowId !== nextOpen) changed.add(lastOpenRowId);
    if (nextOpen) changed.add(nextOpen);
    for (const ch of lastSending) if (!nowSending.has(ch)) changed.add(ch);
    for (const ch of nowSending) if (!lastSending.has(ch)) changed.add(ch);
    // If any local-only chat has turns (a brand-new chat that isn't in `rowsDrawn` or whose row disappeared), do a full draw.
    const curChat = state.currentId ? state.chats.get(state.currentId) || null : null;
    if (curChat && !curChat.chainId && curChat.turns?.some((/** @type {any} */ t) => !t.past) && !rowsDrawn.has(`local:${curChat.id}`)) {
      draw();
      return;
    }
    // A row drawn of a chat the bar shows no more (a new chat closed before its session was made), or a chat it shows
    // with no row yet: the bar is drawn whole, as for a chat that came or went.
    const shown = new Set(shownSessions().map((s) => String(s.id)));
    for (const ch of changed) {
      if (rowsDrawn.has(ch) ? !shown.has(ch) : !now.stands(ch)) {
        draw();
        return;
      }
    }
    lastOpenRowId = nextOpen;
    lastSending = nowSending;
    patchChats(changed);
  }

  /** The bar drawn anew, Now and the list together: each move between them is drawn as a flight (bar-flight.js). */
  function draw() {
    if (hold.pressing()) {
      drawHeld = true;
      return;
    }
    drawHeld = false;
    draws++;
    factsSaid.clear();
    snapshotOpen();
    const layout = `${organizeBy}|${nowOnTop}|${showArchived}`;
    // Out of sight nothing flies: a flight's lifted copies go as it ends, and a hidden page's animations wait for frames
    // that do not come — each draw in a window kept hidden left its copies standing (bar-flight.js).
    const before = moving() && pageShown() && layout === laidOut ? notePlaces(host) : new Map();
    laidOut = layout;
    const key = focusedKey();
    drawing = true;
    try {
      drawLists();
    } finally {
      drawing = false;
    }
    refocus(key);
    playMoves(host, fly, before, { homeOf });
  }

  /**
   * Where a chat with no row of its own in the list goes and comes from: its folded project's head, else its folded
   * lead's row, else its lead's finished line folded with it behind; null where none. @param {string} chain
   */
  function homeOf(chain) {
    const s = sessionOf(chain);
    const det = s ? projectEls.get(String(s.project || "none")) : null;
    if (det && !det.open) return det.querySelector("summary");
    const lead = threadAt.get(chain)?.lead;
    if (!lead) return null;
    if (!leadsOpen.has(lead)) return [...list.querySelectorAll(".sess-row")].find((r) => r.getAttribute("data-chain") === lead) || null;
    const behind = !finishedOpen.has(lead) && (finishedOf.get(lead)?.behind || []).some((t) => String(t.id) === chain);
    return behind ? [...list.querySelectorAll(".row-done")].find((r) => r.getAttribute("data-lead") === lead) || null : null;
  }

  function drawLists() {
    atWorkParts.clear();
    // Each row that stands as it was drawn stays as it is (`sessionRow`); those of chats no longer drawn are let go.
    rowsSeen = new Set();
    try {
      morphChildren(list, listNodes());
    } finally {
      keepRows();
    }
    // Each project's group as it stands: the parts a turn draws again, and expand or collapse all, act on it.
    projectEls.clear();
    for (const det of list.querySelectorAll("details.sess-group")) projectEls.set(String(det.getAttribute("data-project")), /** @type {HTMLDetailsElement} */ (det));
  }

  /** What the list holds: its heads, Pinned, the Spaces and each project's group, or by time — or why it is empty. */
  function listNodes() {
    // The chat open may have changed: Now marks its row too — and draws one a press held, which it may not see moved.
    now.refresh();
    if (nowHeld) paintNow(nowHeld);
    deskDrawn = deskListNow();
    // Now sits on top, or under the projects when the filter menu says so; never while no folder is open yet — but
    // where another machine's chats show (the review of s1b: a laptop that only drives a workstation listed none).
    const hasAny = !!((state.sessions || []).length || (state.projects || []).length || [...state.chats.values()].some((c) => c.cwd)) || deskOn();
    placeChildren(nowOnTop ? nowTop : nowBottom, hasAny ? [now.el] : []);
    placeChildren(nowOnTop ? nowBottom : nowTop, []);
    if (loadFailed) return [h("div", { class: "muted pad" }, loadFailed)];
    const sessions = shownSessions();
    const hasProjects = sessions.length || (state.projects || []).length || [...state.chats.values()].some((c) => c.cwd) || deskListed();
    // A draw before the list is read (the Spaces' read answered first): the bar holds nothing yet, rather than saying it
    // has nothing.
    if (!hasProjects && !listRead) return [];
    if (!hasProjects && cb.viewOnly?.())
      return [h("div", { class: "lb-empty" }, h("div", { class: "lb-empty-title" }, "No chats yet"), h("div", { class: "lb-empty-line" }, VIEW_ONLY_BAR_WORDS))];
    if (!hasProjects) {
      // Empty (§4.1): no project yet — open a folder to start; Now stays hidden.
      return [h("div", { class: "lb-empty" },
        h("div", { class: "lb-empty-title" }, "Open a folder to start"),
        h("button", { class: "lb-empty-btn", type: "button", onclick: () => cb.onOpenFolder?.() }, "Open folder…", h("span", { class: "sess-new-hint" }, "Ctrl+O")),
        // Or a Space of your own, which needs no project (A6).
        h("button", { class: "lb-empty-btn", type: "button", onclick: () => openNewSpace() }, "New Space…"))];
    }
    // By time, a project's Space stands under Spaces too, named for its project, its apps under it: it has no project's
    // group to stand in (found reviewing the left bar's apps, 10-29).
    const projectSpaces = () => {
      const ownIds = new Set(ownSpaces.map((o) => o.project));
      return projectGroups(sessions).filter((g) => !ownIds.has(g.id) && hasSpace(g.id)).flatMap((g) => keptSpaceRows(g, null, (g.name || "").split(/[\\/]/).pop() || g.name));
    };
    // Kept to one project (`scope`), no Space of your own stands in the bar: it belongs to no project.
    if (!sessions.length && organizeBy === "grouped") {
      return [...(scope ? [] : [spacesHeader(), ...ownSpaces.flatMap((o) => spaceRows({ id: o.project, rows: [] }, o))]), ...projectSpaces(), projectsHeader(), h("div", { class: "muted pad" }, query ? "No matching chats" : "No chats yet")];
    }
    // A chat that stands in Now is drawn there alone (the Designer's of 10-27).
    const home = (/** @type {any} */ s) => !now.stands(String(s.id));
    // A pinned chat stands under Pinned with its threads, whatever their project (the owner's of 12-19).
    const { pinned, apart } = pinnedRows(sessions.filter(home));
    pinnedApart = apart;
    // Each chat's row, with the teams on its side under it.
    under = sideChatsUnder(sideChats, { running: state.runningChains, paused: state.pausedChains, errored: state.erroredChains, stopped: state.stoppedChains });
    // And each thread under the chat that started it, in whichever list holds them both (`nestThreads`).
    threadsUnder = new Map();
    threadAt = new Map();
    finishedOf = new Map();
    if (organizeBy === "grouped") {
      const rest = sessions.filter((s) => !apart.has(String(s.id)) && home(s)).sort(byTime);
      const nodes = [];
      if (pinned.length) {
        nodes.push(pinnedHeader());
        nodes.push(...nestThreads(pinned).flatMap((s) => rowsOf(s, { timeline: true })));
      }
      // By time, a Space of your own is its Space's row alone: its chats stand in the timeline (A6).
      if (!scope) {
        nodes.push(spacesHeader());
        for (const o of ownSpaces) nodes.push(...keptSpaceRows({ id: o.project, rows: sessions.filter((s) => s.project === o.project) }, o));
      }
      nodes.push(...projectSpaces());
      nodes.push(projectsHeader());
      const order = ["Today", "Yesterday", "This week", "Last week", "This month", "Last month", "Older"];
      /** @type {Map<string, any[]>} */
      const buckets = new Map(order.map((k) => [k, /** @type {any[]} */ ([])]));
      for (const s of nestThreads(rest)) {
        const bucket = buckets.get(timelineBucket(s.when)) || buckets.get("Older") || [];
        bucket.push(s);
      }
      for (const k of order) {
        const rows = buckets.get(k) || [];
        if (!rows.length) continue;
        nodes.push(h("div", { class: "sess-group-label", "data-key": `when:${k}`, "data-flip": `when:${k}` }, k));
        nodes.push(...rows.flatMap((s) => rowsOf(s, { timeline: true })));
      }
      return nodes;
    }
    const everyGroup = projectGroups(sessions);
    // The Spaces of your own stand under Spaces, between Pinned and Projects (A6): one with no chat yet too.
    const ownIds = new Set(ownSpaces.map((o) => o.project));
    const groups = everyGroup.filter((g) => !ownIds.has(g.id));
    const nodes = [];
    if (pinned.length) {
      nodes.push(pinnedHeader());
      nodes.push(...nestThreads(pinned).flatMap((s) => rowsOf(s)));
    }
    if (!scope) {
      nodes.push(spacesHeader());
      ownSpaces.forEach((o, i) => {
        const g = everyGroup.find((x) => x.id === o.project) || { id: o.project, name: o.name, cwd: o.folder, lastSeen: 0, rows: [] };
        nodes.push(groupEl(g, i < 2 && g.rows.length > 0, o));
      });
    }
    nodes.push(projectsHeader());
    // The other machines' chats (the remote desk of 11-22): by project, those of a repository a project here has under it
    // and the rest in groups of their own after; by machine, each machine's under its name, This computer's first.
    deskJoined = new Map();
    deskMarked = deskMarks(deskNow());
    const byMachine = organizeBy === "machine" && deskListed();
    const theirs = deskListed() ? deskChatsHome() : null;
    if (theirs && !byMachine) deskJoined = theirs.joined;
    if (byMachine && desk) nodes.push(machineLabel(desk.here, ""));
    // The first two open where nothing was set by hand; a pinned chat stands under Pinned, and opens no project.
    for (const g of groups) nodes.push(groupEl(g, groups.indexOf(g) < 2));
    if (theirs && !byMachine) nodes.push(...theirs.apart.map((dg) => deskGroupEl(dg)));
    if (byMachine && desk) {
      const hidden = hiddenMachines();
      for (const m of desk.machines) {
        if (!deskShows(m, hidden, keptThere)) continue;
        nodes.push(machineLabel(m, awayWords(m)));
        const own = deskChatsHome(m.id);
        nodes.push(...own.apart.map((dg) => deskGroupEl(dg)));
        if (!own.apart.length) nodes.push(h("div", { class: "muted pad desk-none", "data-key": `desk-none:${m.id}` }, m.recent.length ? "Its chats stand in Now" : "No chats there yet"));
      }
    }
    return nodes;
  }

  // --- the other machines' chats under the projects (the remote desk of 11-22) ---
  /** Each project here's other machines' chats, by its id, as the last draw found them (`deskChatsHome`). @type {Map<string, import("./lib/desk.js").DeskChat[]>} */
  let deskJoined = new Map();
  /** Which of theirs wait on you or work, as the last draw found them (lib/desk.js `deskMarks`). @type {Map<string, "needs" | "works">} */
  let deskMarked = new Map();
  /**
   * The other machines' chats that stand under the projects: not one Now shows (one chat, one place — Now folded, or
   * past its Done's newest three, shows it not, and it stands here), a hidden machine's none but those that stand all
   * the same (`keptThere`). With `only`, that machine's alone, each of its projects apart; else those of a repository a
   * project here has stand under it (lib/desk.js `deskProjects`, by its `mergeKey`).
   * @param {string} [only] @returns {ReturnType<typeof deskProjects>}
   */
  function deskChatsHome(only) {
    const left = hiddenMachines();
    const hidden = only ? new Set((desk?.machines || []).map((m) => m.id).filter((id) => id !== only || left.has(id))) : left;
    /** @type {import("./lib/desk.js").DeskKept} */
    const kept = only ? (id, chain) => id === only && keptThere(id, chain) : keptThere;
    return deskProjects(desk, only ? new Map() : ownKeysOf(state.projects || []), hidden, { merge: !only, inNow: now.theirsShown(), kept, standIns: standIns() });
  }

  /**
   * A machine's head when the list is grouped by machine: its icon in its colour and its name, greyed with why while
   * it does not answer. @param {{ id: string, name: string, color: string, icon: string }} m @param {string} away
   */
  function machineLabel(m, away) {
    return h("div", { class: `sess-group-label desk-machine${away ? " is-away" : ""}`, "data-key": `machine:${m.id}`, "data-flip": `machine:${m.id}`, title: away || m.name },
      h("span", { class: `desk-machine-ic c-${m.color}`, html: glyphOf(m.icon) }), h("span", { class: "desk-machine-name" }, m.name));
  }

  /**
   * A project's mark that changes made by its chats on other machines wait to come back (desk-work.js): how many of
   * them, on its head, seen while it is folded — open, each row wears its own (`pill`), and CSS hides this.
   * @param {import("./lib/desk.js").DeskChat[]} chats
   */
  function backCount(chats) {
    const n = work ? chats.filter((c) => work.waiting(c.machine.id, c.there.chain)).length : 0;
    if (!n) return null;
    return h("span", { class: "desk-back-count", title: `${n === 1 ? "A chat" : `${n} chats`} of it on another machine ${n === 1 ? "has" : "have"} changes waiting to bring back` }, `↩ ${n}`);
  }

  /**
   * A project of the other machines' that has none here — a repository's on every machine as one, else one machine's —:
   * its folder in its chip's colour, its name, its machines' icons; its chats under it, each opening on its machine.
   * @param {ReturnType<typeof deskProjects>["apart"][number]} dg
   */
  function deskGroupEl(dg) {
    const id = `desk:${dg.key}`;
    const opened = !!(openState.get(id) ?? false);
    const leaf = dg.name.split(/[\\/]/).pop() || dg.name;
    const det = h("details", {
      class: "sess-group desk-group", "data-key": `project:${id}`, "data-project": id, ...(opened ? { open: "" } : {}),
      ontoggle: (/** @type {Event} */ e) => {
        const d = /** @type {HTMLDetailsElement} */ (e.currentTarget);
        openState.set(id, d.open);
        const ic = d.querySelector(".proj-ic");
        if (ic) setHtml(/** @type {HTMLElement} */ (ic), d.open ? ICONS.folderOpen : ICONS.folder);
      },
    },
      h("summary", { "data-flip": `project:${id}`, title: `${dg.name} — on ${dg.machines.map((m) => m.name).join(", ")}` },
        h("span", { class: `proj-ic c-${chipTone(leaf)}`, html: opened ? ICONS.folderOpen : ICONS.folder }),
        h("span", { class: "proj" }, leaf),
        h("span", { class: "desk-group-machines" }, ...dg.machines.map((m) => h("span", { class: `desk-machine-ic c-${m.color}`, html: glyphOf(m.icon), title: m.name }))),
        backCount(dg.chats),
        h("span", { class: "proj-count", "data-key": "count" }, String(dg.chats.length))),
      h("div", { class: "sess-group-body" }, ...dg.chats.map(deskChatRow)));
    return det;
  }

  /**
   * Another machine's chat under a project: its machine's icon in its colour and its name on its line — greyed while
   * that machine does not answer —, its unread dot, its age; pressed, it opens on its machine. Nothing of this computer's
   * acts on it: no menu, no pin, no Delete. @param {import("./lib/desk.js").DeskChat} c
   */
  function deskChatRow(c) {
    const away = awayWords(c.machine);
    const open = () => openOnMachine(c.machine, deskRoute(c.there));
    // Shown in place beside the bar: its row the mark.
    const current = !spaceAt && !!guestAt && c.key === `m:${guestAt.machine}/chat:${guestAt.chain}`;
    return h("div", {
      class: `sess-row from desk-row${away ? " is-away" : ""}${current ? " current" : ""}`,
      role: "button",
      tabindex: "0",
      "data-key": c.key,
      "data-flip": c.key,
      "data-machine": c.machine.id,
      ...(current ? { "aria-current": "page" } : {}),
      title: [c.title, `on ${c.machine.name}`, c.from ? `from ${c.from}` : "", away].filter(Boolean).join(" · "),
      onclick: open,
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
      },
    },
      // Its maker's mark as its row under its own machine's projects wears it: waiting on you, at work (Now folded), unread.
      h("span", { class: "row-lead" },
        makerMark(h, makerOf(c.ranOn), deskMarked.get(c.key) === "needs"
          ? { badge: "needs" }
          : deskMarked.get(c.key) === "works"
            ? { run: true }
            : c.unread
              ? { badge: "unr" }
              : {})),
      h("span", { class: "sess-main" },
        h("span", { class: "row-title-line" }, h("span", { class: "sess-title" }, c.title)),
        h("span", { class: `row-from desk-on c-${c.machine.color}` },
          h("span", { class: "row-where-ic", html: glyphOf(c.machine.icon) }), h("span", { class: "row-where-text" }, c.from ? `${c.machine.name} · from ${c.from}` : c.machine.name))),
      // A Run on chat's changes that wait to come back here: pressed, Bring back (desk-work.js).
      work?.pill(c.machine.id, c.there.chain) ?? null,
      ageEl(c.when ? new Date(c.when).toISOString() : ""));
  }

  /**
   * A project's Space row (proposal_ux §4.1, §4.14; mock-leftbar: "the projects, each with its Space"): first over
   * every project's chats — "5 tasks · 2 lanes · 1 working": the board's tasks neither done nor parked, its lanes as its
   * page counts them — its repository's main folder always, and each folder or worktree of it one of its chats works
   * in, the chat's folder or one its agents wrote in, as the rows' reads know them (`lanePlaces`) —;
   * pressed, its Space opens. The chats of no project have no Space, so no row; nor a project whose Space was not made
   * (10-29: none until the person makes one from its menu). `own`: a Space of your own, where its row
   * stands alone (the bar by time, A6): its name, its glyph and its ⋯, as its group has them by project (found by the
   * Hunter on A6: the row was the project's, with no menu). `name`: a project's Space by time, under Spaces, named for
   * its project (10-29); under its project it is "Space". `board`: a Space of your own's row in its group, its Board — the
   * group's head is the Space, with its ⋯ (the Designer's redesign of 10-29).
   * @param {{ id: string, rows: any[] }} g @param {{ project: string, name: string, folder: string } | null} [own]
   * @param {string} [name] @param {boolean} [board]
   */
  function spaceRows(g, own = null, name = "", board = false) {
    if (!g.id || g.id === "none" || !cb.onSpace || (!own && !hasSpace(g.id))) return [];
    // Its lanes, by its page's own rule (lib/space-view.js `lanePlaces`): none said until the project's folder is read,
    // nor where git reads no repository there, as its page says none.
    const at = whereOf(own?.folder || (state.projects || []).find((p) => p.id === g.id)?.cwd || /** @type {any} */ (g).cwd || "");
    const works = g.rows.filter((s) => !s.archived && !KIND_LABEL[s.kind]).flatMap((s) => [s.cwd, ...(s.places || [])]).map((f) => (f ? whereOf(f) : null)).filter((w) => w?.ok);
    const lanes = at?.ok ? lanePlaces(at.main, works) : [];
    const open = Number(spaceOpen[g.id]) || 0;
    const working = g.rows.filter((s) => state.runningChains.has(s.id) || state.holders.has(s.id)).length;
    const row = h("div", {
      class: `space-row${spaceAt === g.id && !spaceTab ? " current" : ""}`,
      role: "button",
      tabindex: "0",
      "data-space": g.id,
      "data-key": `space:${g.id}`,
      "data-flip": `space:${g.id}`,
      title: own ? (board ? `${own.name}'s Board: its tasks, who works there and what happened` : `${own.name}: its board, its routines and what happened`) : "The project's Space: its lanes, its board and its logbook",
      onclick: () => cb.onSpace?.(g.id),
      onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); cb.onSpace?.(g.id); } },
    },
    h("span", { class: "row-lead" }, h("span", { class: own ? "space-row-ic own-space-ic" : "space-row-ic", html: own && !board ? ICONS.layoutGrid : ICONS.squareKanban })),
    h("span", { class: "sess-main" }, h("span", { class: "row-title-line" }, h("span", { class: "sess-title" }, board ? "Board" : own ? own.name : name || "Space"))),
    h("span", { class: "space-row-facts" }, [open ? `${open} task${open === 1 ? "" : "s"}` : "", lanes.length ? `${lanes.length} lane${lanes.length === 1 ? "" : "s"}` : "", working ? `${working} working` : ""].filter(Boolean).join(" · ")),
    ...(own && !board ? [ownSpaceMenuBtn(own)] : []));
    // Under it, what the Space shows besides its Board (the owner's idea of 10-29: "every dashboard or App we create in
    // the Space is shown as a child of the Space in the left bar"): Routines, Watchers, then each app and dashboard as
    // its tab said it; a press opens its page.
    const routines = spaceRoutines[g.id];
    const watchers = spaceWatchers[g.id];
    const kids = [
      ...(routines ? [{ key: ROUTINES, label: "Routines", tip: routines.failed ? "What runs by itself: a run failed" : "What runs by itself, and what you run", cls: "", dot: !!routines.failed, dotSays: "a run failed", ic: ICONS.clock3 }] : []),
      ...(watchers ? [{ key: WATCHERS, label: "Watchers", tip: watchers.failed ? "What listens for events: a run failed" : "What listens for events, and whom each wakes", cls: "", dot: !!watchers.failed, dotSays: "a run failed", ic: ICONS.eye }] : []),
      ...appRowsOf(spaceApps[g.id] || [], Date.now()),
    ];
    return [row, ...kids.map((k) => {
      const go = () => cb.onSpace?.(g.id, k.key);
      return h("div", {
        class: `space-app-row${k.cls ? ` ${k.cls}` : ""}${spaceAt === g.id && spaceTab === k.key ? " current" : ""}`,
        role: "button",
        tabindex: "0",
        "data-space": g.id,
        "data-tab": k.key,
        // What the bar keeps focus and moves by, as it draws again.
        "data-key": `space-app:${g.id}:${k.key}`,
        "data-flip": `space-app:${g.id}:${k.key}`,
        title: k.tip,
        // Its name first, then the dot's words: "Deploys, couldn't read" (seen at S6's live look on the tabs).
        ...(k.dot ? { "aria-label": `${k.label}, ${k.dotSays}` } : {}),
        onclick: go,
        onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); go(); } },
      },
      h("span", { class: "row-lead" }, h("span", { class: "space-app-ic", html: k.ic })),
      h("span", { class: "sess-main" }, h("span", { class: "row-title-line" }, h("span", { class: "sess-title" }, k.label), ...(k.dot ? [h("span", { class: "sdb-dot", "aria-hidden": "true" })] : []))));
    })];
  }

  /**
   * A Space of your own's ⋯ (A6): open it, its name and reach, its folder's path, and Delete Space… — its own two-step
   * press, which says its folder stays. No Archive: a Space of your own is kept or deleted.
   * @param {{ project: string, name: string, folder: string }} o
   */
  function ownSpaceMenuBtn(o) {
    return h("button", { class: "ghost icon row-act", type: "button", title: "Space menu", html: ICONS.ellipsis, onclick: (/** @type {MouseEvent} */ e) => {
      e.stopPropagation();
      // On the button that stands, whichever draw made the handler.
      const b = /** @type {HTMLElement} */ (e.currentTarget);
      menu([
        cb.onSpace ? { label: "Open its Space", icon: "squareKanban", onClick: () => cb.onSpace?.(o.project) } : null,
        { label: "Name and what it reads…", icon: "pencil", onClick: () => void changeOwnSpace(o) },
        { label: "Copy path", icon: "copy", onClick: () => void copyText(o.folder, { what: "the path" }) },
        { type: "separator" },
        {
          label: "Delete Space…", icon: "trash2", variant: "destructive",
          onClick: async () => {
            try {
              if (!(await deleteOwnSpace(o, confirmDialog))) return;
              cb.onToast?.(`${o.name} deleted: its folder stays, with your files`);
              cb.onProjectGone?.(o.folder);
              void loadSpaces();
              load(query);
            } catch (e) { cb.onToast?.(errOf(e), "err"); }
          },
        },
      ], { anchor: b, side: "bottom", align: "end" });
    } });
  }

  /** @param {{ id: string, name: string, cwd?: string }} g */
  function projectMenuBtn(g) {
    return h("button", { class: "ghost icon row-act", type: "button", title: "project menu", html: ICONS.ellipsis, onclick: (/** @type {MouseEvent} */ e) => {
      e.stopPropagation();
      projectMenu(g, /** @type {HTMLElement} */ (e.currentTarget));
    } });
  }

  /**
   * A project's menu, from its ⋯ or a right-click on its row: its Space — Open, or where it has none (10-29: none until
   * the person makes one) Open its page, where the first thing added makes it (by need, 11-12), Make a Space and Bring
   * back; Delete Space… where it has one —, its folders and worktrees, its path, Archive and Delete.
   * @param {{ id: string, name: string, cwd?: string }} g @param {HTMLElement} anchor
   */
  function projectMenu(g, anchor) {
    const real = !!g.id && g.id !== "none";
    const has = real && hasSpace(g.id);
    const back = real && !has ? Number(spaceBack[g.id]) || 0 : 0;
    const name = (g.name || "").split(/[\\/]/).pop() || g.name || "this project";
    menu([
      has && cb.onSpace ? { label: "Open its Space", icon: "squareKanban", onClick: () => cb.onSpace?.(g.id) } : null,
      // Its page, with no Space: its lanes and folders, and where a Space is made by adding to it — or, while its
      // deleted one waits, brought back.
      real && !has && cb.onSpace ? { label: "Open its page", icon: "folder", desc: back ? "Its lanes and folders, and its deleted Space, to bring back or make anew" : "Its lanes and folders; the first thing you add there makes its Space", onClick: () => cb.onSpace?.(g.id) } : null,
      // What a Space is, where it is made (the Designer's walk of 10-29).
      real && !has && cb.onSpace ? { label: "Make a Space", icon: "squareKanban", desc: "A board of tasks, What happened, and the apps its chats make: every chat in it can see and change it", onClick: () => void makeSpace(g.id, name) } : null,
      back && cb.onSpace ? { label: "Bring back its Space", icon: "rotateCcw", onClick: () => void bringSpaceBack(g.id, name) } : null,
      real && cb.onSpacePlaces ? { label: "Folders and worktrees…", icon: "gitFork", onClick: () => cb.onSpacePlaces?.(g.id) } : null,
      g.cwd ? { label: "Copy path", icon: "copy", onClick: () => void copyText(String(g.cwd), { what: "the path" }) } : null,
      { type: "separator" },
      has ? { label: "Delete Space…", icon: "trash2", variant: "destructive", onClick: () => void deleteSpace(g.id, name) } : null,
      // Archive hides the project from the tree and keeps everything; Delete is the destructive second step. Archived,
      // nothing in it runs by itself (r-itself, 11-12): its chats take no turn Filament starts, its Space's routines
      // and watchers stand still, until Unarchive in Settings › Archived.
      real ? {
        label: "Archive project", icon: "archive",
        onClick: async () => {
          try {
            await api(`/memory/projects/${encodeURIComponent(g.id)}/archive`, { method: "POST", body: { archived: true } });
            cb.onToast?.("Project archived: its chats stay in the archive, and nothing in it runs by itself until you bring it back");
            load(query);
          } catch (e) { cb.onToast?.(errOf(e), "err"); }
        },
      } : null,
      real ? {
        label: "Delete project", icon: "trash2", variant: "destructive",
        onClick: async () => {
          // Its Space goes with it, said before the press (HarnessV4_SpacesPlugins_Plan A5): nothing when nobody used it.
          const goes = await api(`/space/${encodeURIComponent(g.id)}/goes`).then((/** @type {any} */ x) => String(x?.words || "")).catch(() => "");
          const description = ["Every session under it, their turns, learned items and its dossier go with it.", goes, "The folder and its files stay. This cannot be undone."].filter(Boolean).join(" ");
          const yes = await confirmDialog({ title: "Delete this project?", description, confirmLabel: "Delete", destructive: true });
          if (!yes) return;
          try {
            await api(`/memory/projects/${encodeURIComponent(g.id)}/delete`, { method: "POST" });
            // The folder stops being a place the next chat points at: the recents and the header chip forget it.
            if (g.cwd) cb.onProjectGone?.(g.cwd);
            cb.onToast?.("Project deleted");
            load(query);
          } catch (e) { cb.onToast?.(errOf(e), "err"); }
        },
      } : { type: "separator" },
    ], { anchor, side: "bottom", align: "end" });
  }

  /**
   * Make a Space (10-29): made — with its old board's tasks, where it had a Space before —, its row in the bar, opened.
   * @param {string} id @param {string} name
   */
  async function makeSpace(id, name) {
    try {
      const r = await api(`/space/${encodeURIComponent(id)}`, { method: "POST" });
      const n = Number(r?.tasks) || 0;
      cb.onToast?.(n ? `${name}'s Space is made: ${n} task${n === 1 ? "" : "s"} came back from its old board` : `${name}'s Space is made`);
      await loadSpaces();
      cb.onSpace?.(id);
    } catch (e) { cb.onToast?.(errOf(e), "err"); }
  }

  /**
   * Delete Space… (10-29): what it holds said first, and that Bring back has it for 30 days; the project and its chats
   * stay.
   * @param {string} id @param {string} name
   */
  async function deleteSpace(id, name) {
    const goes = await api(`/space/${encodeURIComponent(id)}/goes`).then((/** @type {any} */ x) => String(x?.words || "")).catch(() => "");
    const description = [
      goes.replace(/^Its Space goes too: /, "It holds "),
      "Its routines and kept dashboards stop, a button running in one too; the project and its chats stay, and its chats have no space tool from their next message.",
      "Bring it back as it was from the project's menu, for 30 days.",
    ].filter(Boolean).join(" ");
    const yes = await confirmDialog({ title: `Delete ${name}'s Space?`, description, confirmLabel: "Delete Space", destructive: true });
    if (!yes) return;
    try {
      await api(`/space/${encodeURIComponent(id)}`, { method: "DELETE" });
      toast(`${name}'s Space is deleted: Bring back has it for 30 days, in the project's menu`, "", { action: { label: "Undo", title: "Bring it back as it was", onClick: () => void bringSpaceBack(id, name, false) } });
      void loadSpaces();
    } catch (e) { cb.onToast?.(errOf(e), "err"); }
  }

  /**
   * Bring back its Space: as it was when it was deleted, opened — not by the delete's Undo, which stays where it was.
   * @param {string} id @param {string} name @param {boolean} [open]
   */
  async function bringSpaceBack(id, name, open = true) {
    try {
      const got = await api(`/space/${encodeURIComponent(id)}/back`, { method: "POST" });
      cb.onToast?.(backWords(`${name}'s Space is back`, got?.takenOut));
      await loadSpaces();
      if (open) cb.onSpace?.(id);
    } catch (e) { cb.onToast?.(errOf(e), "err"); }
  }

  /**
   * The previous or next chat in the bar (Ctrl+Shift+[ and ]): Now's and the list's, in the order they stand, from the
   * one marked — this computer's open chat, or another machine's shown in place. @param {number} dir
   */
  function cycleChat(dir) {
    // Another machine's chats too, in Now and under Projects, shown in place as they come — not its threads' rows, nor
    // one whose machine does not answer —, and a lead's thread chats in its group; a lead's finished line is no chat.
    const inNow = [...now.el.querySelectorAll('.now-row[data-chain], .now-thread[data-chain], .now-row.is-there[data-key*="/chat:"]:not(.is-away)')];
    const inList = [...list.querySelectorAll(".sess-row:not(.desk-row.is-away):not(.row-done)")];
    const rows = nowOnTop ? [...inNow, ...inList] : [...inList, ...inNow];
    if (!rows.length) return;
    const idx = rows.findIndex((r) => r.classList.contains("current") || r.classList.contains("is-current"));
    const next = rows[(idx + dir + rows.length) % rows.length];
    if (next) /** @type {HTMLElement} */ (next).click();
  }

  /** Alt+N: the newest thing that needs you, opened; false when nothing does. */
  function openNext() {
    const r = now.next();
    if (!r) return false;
    openRow(r);
    return true;
  }

  return {
    load, draw, drawOpen, loadRuns, loadHolders, cycleTask: cycleChat, placesMoved, openNext, atLibrary, atSpace, atYourSpace, paintAges,
    reviewMove,
    chatsMoved,
    /** The room in the top bar between Hide and Settings, where the chat's crumb stands while the bar shows. */
    crumbSlot,
    /** A chat Now has nothing left to show of — Not now gave its message back — home under its project at once. @param {string} chain */
    homeChat: (chain) => now.home(chain),
    /** Now's three groups as they stand, for Your Space's Today (S5b). */
    nowGroups: () => now.groups(),
    /** Now drawn again, alone: a chat's background commands started or ended as its transcript said (E38). */
    refreshNow: () => now.refresh(),
    wakeAgainSaid,
    /** A row of Now opened, as the bar opens it: its chat, or its thread. @param {import("./lib/now.js").NowRow} r */
    openNow: (r) => openRow(r),
    /** The other machines whose chats the bar lists now (the remote desk): Ctrl+K searches them too. */
    deskMachines: () => {
      const hidden = hiddenMachines();
      return desk ? desk.machines.filter((m) => !hidden.has(m.id)) : [];
    },
    /**
     * Every other machine the desk tells, its chats listed in the bar or left out: Run on weighs the work on each and
     * names where a project is too, whatever the bar shows (app.js `runOnRunning`, `alsoOnMachines`).
     */
    deskEvery: () => desk?.machines || [],
    /**
     * Another machine's chat shown in place beside the bar, or none (lib/desk-guest.js): its row marked, this computer's
     * open chat's not. @param {{ machine: string, chain: string | null } | null} g
     */
    showingThere: (g) => {
      const was = JSON.stringify(guestAt);
      guestAt = g && g.machine ? { machine: g.machine, chain: g.chain } : null;
      if (JSON.stringify(guestAt) === was) return;
      now.refresh();
      draw();
    },
    /** Another machine's chat opened from outside the bar (Ctrl+K, a notification): as its row would. @param {{ id: string, name: string }} m @param {string} route */
    openOnMachine: (m, route) => openOnMachine(m, route),
    /** A Run on send started a chat there (app.js `runOnFirst`): its record read now, for Bring back (desk-work.js). */
    workStarted: () => void work?.reload(),
    /** Now's row of a chat, its own before its threads': what a Space's lane says of it. @param {string} chain */
    nowOf: (chain) => now.rowOf(chain),
    /**
     * Whether a chat is one the bar shows where it keeps to its host's one project (`scope`): that project's, or this
     * page's own before the project is read; every chat where it keeps to none. @param {string} chain
     */
    inScopeChat: (chain) => inScope(/** @type {any} */ ({ chain })),
    /**
     * A chat as the bar knows it now, for a lead's Threads pane (panes/threads-pane.js): its row as the list names it —
     * the whole list, while a search or the Archived view lists others —, what its turn runs or ran on (`ranOnNow`), what
     * it does as its mark says it — waits for you (its own pause, or a request of its agents' in Now's Needs you), works,
     * its last run failed, or rests done — and what it waits on you for in Now's words, its folder as read apart from its
     * base (null while unread), what each of its agents at work runs on (Now's lines under its row), the threads that
     * stand under it in the list (`threadsStarted`), its newest activity, and the chat whose agent started it with the
     * byline that names it (`threadOfWords`). A chat the list does not hold says what the page knows of it all the
     * same: its state, and its name where the page holds it.
     * @param {string} chain @returns {import("./lib/threads-pane.js").ChatNow}
     */
    chatNow: (chain) => {
      const s = (state.sessions || []).find((x) => x.id === chain) || listedWhole.get(chain) || null;
      const chat = s ? chatFor(s) : [...state.chats.values()].find((c) => c.chainId === chain) || null;
      const paused = state.pausedChains.has(chain);
      const fact = now.factOf(chain);
      const works = !!state.holders.get(chain) || atWork(chain, chat);
      const row = now.rowOf(chain);
      // A thread on another machine: its state there (lib/threads-pane.js `thereState`), as its row says it, else as its
      // page's chat holds it (app.js `thereHeard`) — never its lead's folder, which its record keeps, read as its own.
      const there = s?.there || chat?.remote || null;
      return {
        listed: !!s,
        archived: !!s?.archived,
        title: s ? labelOf(s, chat) : String(chat?.title || ""),
        on: s ? ranOnNow(s, chat, works || paused) : chat?.model ? { model: String(chat.model) } : null,
        state: there ? thereState(there.state) : paused || fact ? "needs" : works ? "works" : state.erroredChains?.has(chain) ? "failed" : "done",
        fact,
        cwd: String(s?.cwd || chat?.cwd || ""),
        place: s?.cwd ? whereOf(s.cwd) : null,
        agents: row && row.chain === chain ? row.under.filter((u) => !!u.thread).map((u) => u.ranOn || null) : [],
        threads: threadsStarted(chain),
        at: s ? rowMoment(s) : 0,
        threadOf: String(s?.threadOf || ""),
        ofWords: s ? threadOfWords(s, state.sessions || []) : "",
        there,
      };
    },
    /** The Spaces of your own as the bar lists them (E50): where work handed from one may go (A4). */
    ownSpaces: () => ownSpaces.map((o) => ({ project: String(o.project), name: String(o.name), folder: String(o.folder || "") })),
    /** Whether a project has a Space, as the bar last read it: the chat menu's Watch this chat… asks. */
    hasSpace,
    /**
     * What only the list does for chat `id` (lib/chat-menu.js): the header's chat menu's Mark as unread, Detach, Load into a
     * new chat, Move to project… and Delete chat…, as its row's menu does them; null where the list holds no such chat
     * or the page writes nothing. @param {string} id
     */
    listActs: (id) => {
      const s = sessionOf(id);
      return s && !cb.viewOnly?.() ? rowActs(s) : null;
    },
    /** Whether a project's deleted Space waits for Bring back, as the bar last read it: Watch this chat… is off then. */
    spaceWaits,
    /**
     * The Space a chat in this folder works in, as the bar knows it: a Space of your own's, or a project's that has one —
     * named as its group is —; null where none (the Designer's walk of 10-29: the Start said nothing of it).
     * @param {string} cwd @returns {{ name: string, own: boolean } | null}
     */
    spaceFor: (cwd) => {
      const at = folderKey(cwd);
      if (!at) return null;
      const own = ownSpaces.find((o) => folderKey(o.folder) === at);
      if (own) return { name: String(own.name), own: true };
      const p = (state.projects || []).find((x) => folderKey(x.cwd) === at);
      return p && hasSpace(String(p.id)) ? { name: String(p.name || "").split(/[\\/]/).pop() || String(p.name), own: false } : null;
    },
  };
}
