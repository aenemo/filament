// @ts-check
// The Agents tab (HarnessV4_Tasks E15 step 5; U12, the owner's words of 10-18: "rename the Side to Sub Agents as
// this is what those essentialy are … team workers also go there"; U13-D5, 10-20: the Sub Agents and Teams tabs made
// one; the plan's p8: Teams became orchestrators, a model the chat runs on): every agent that works for the session, in
// one place, and each flow beside the chat — a row with its boxes at work under it, among the agents by when it began,
// whose pane is the flow's (`io.teams`, the host's) —, the Flows row and your agent's own work at the list's foot, and
// a line under the list the Threads pane, where the chat has threads (chats of their own). On the left the session's agents by what they need of you (U12-D3) — Needs you, Working, Done, the older done
// under Earlier — each a row (the owner's of 12-04, design artifact agents-tab-redrawn-bryh): what it was asked and
// how long it has run or took, its card's glyph (U12-D4) with its state in the corner, whose model it runs on, a tag of
// who started it where your agent did not (U12-D2), the one fact that matters now — while it works, the call it is in —
// and its cost; with none yet, what a new thread is. The gear beside the list's title opens this chat's own settings for its agents over Library's (the
// owner's of 11-05; proposal_ux §4.7): whom the main agent may ask — the row the Agents pane held —, Who runs on what,
// and the seat (U12-D5; the owner's 10-25): Agents run on, this chat's list in force on a chip tagged with whose it is,
// a line that says whose it is, Use the default where it is the chat's own, and a meter of its agents at work. The
// sheet is the chat's it opened on: the view
// leaving, or another chat shown, closes it. On the right,
// Threads or Watch all: Threads is the open one's thread, the part a thread's pane beside the chat draws too
// (panes/thread.js, subagent-viewer.js): what it was shown, each question and its work as it streams, the changes it
// made with Apply, and its own box — one of a coding agent's own is a thread to read, with no box (AG-153); one that
// failed offers Retry, its question asked again in that same thread (the owner's word of 10-24) — or, on
// Start…, the launcher (U12-D6; U13 W3, regrouped): the quick starts as tiles — Catch me up, Review my last change,
// Try it in a copy — chosen and never sent: Catch me up's puts its question in the box, and Send asks it (the owner's
// word of 10-18: a press starts nothing); Who, the saved agents the @ chip offers as cards (the owner's of 12-04, design
// artifact agents-tab-redrawn-bryh), a card picked the chip's pick; the box, who gets the words an @ chip in it whose
// menu lists the saved agents (an agent runs at its card's level, OA1); under the box an agent's chips (U12-D7)
// — its model, its effort, what it sees with each size, what it may do (only lower), where its answer goes, More —
// Enhance, pictures and files, Enter. The main agent's
// composer is not here (AG-100), nor any bar of the main agent's: its Stop there stopped the main agent when the owner
// meant an agent's thread (the owner's word of 10-29) — the chat has its own Stop. Watch all
// (side-watch.js) is every agent at work at once, a tile each. Nothing a thread says reaches the main agent unless you
// send it. The view
// is built when it first shows and painted in place after: the list's rows are drawn again on a pulse, the thread only
// when another opens, the box never under the cursor.
import { h, morphChildren, placeChildren, setHtml } from "../../lib/dom.js";
import { ICONS } from "../lib/icons.js";
import { menu, pageViewOnly, sheet } from "../lib/ui.js";
import { keepingFocus } from "../lib/keep-focus.js";
import { guestConversation, retryStrip, subagentConversation } from "../subagent-viewer.js";
import { guestOf } from "../lib/guest-thread.js";
import { createModelSelect } from "../composer/model.js";
import { createAttachments, pdfRefused } from "../composer/attachments.js";
import { createPoolChip } from "../widgets/pool.js";
import { createRunsOn } from "../widgets/runs-on.js";
import { answersKey, workerAskBlock } from "../conversation/decisions.js";
import { yourAsk } from "../lib/agent-words.js";
import { prettyModel } from "../lib/families.js";
import { cardIcon } from "../lib/agent-cards.js";
import { fmt } from "../../lib/format.js";
import { WORDS } from "../lib/words.js";
import { comboOf } from "../shortcuts.js";
import { group, segmented } from "../widgets/kit.js";
import { mayAskRow, chatParallelRow } from "../widgets/may-ask.js";
import { createWatchAll } from "./side-watch.js";
import { FLOW_HOME, flowOfItem } from "../lib/flow.js";
import { AGENTS_LABEL, AGENTS_PAGE } from "../../lib/agents-page.js";
import { WORK_ITEM } from "../lib/agent-work.js";
import { markFailureSeen } from "../lib/failures-seen.js";
import {
  ASK_START, BTW_STOPPED, DONE_SHOWN, NO_SESSION_YET, answerKey, cardGroups, chosen, draftOn, effortChoices, enhanceWords, exchangeKey, guestRow, isGuest, isTeamItem, launchBody, lineParts, lineStop, listSum, mayChoices,
  noPatchWhy, quickStarts, rowBadge, rowIcon, rowLook, seatsFoot, seatsFrom, seatsLine, seesChoices, shortcutsOf, sideBadge, sideGroups, sideRow, stateBadge, unopened, watchRows, whoTag, withTeams,
  dropOf,
} from "../lib/side.js";
import { guestOn, makerMark, makerNamed, makerOf, onKey, subagentOn } from "../lib/makers.js";

/** @typedef {typeof h} Mk */
/** @typedef {import("../lib/side.js").SideDraft} SideDraft */
/** @typedef {{ text: string, model: string, effort?: string | null, upstream?: string, usage?: { input: number, output: number, cacheRead: number, cacheWrite: number } | null }} SideAnswer */
/** @typedef {{ id: string, question: string, stop: AbortController | null, answer: SideAnswer | null, unread?: boolean }} SideQuestion */
/**
 * The flows' part of the tab — the host's (U13-D5, HarnessV4_Flow_Plan F5): `el` the pane a flow's row shows, `items`
 * the flows beside the chat as rows, `paint` that pane for a row's id, `flows` whether the list's foot offers the Flows
 * row: a flow drawn by hand or from a saved one. `work`: the row of your agent's own work, drawn as a flow
 * (HarnessV4_OneAgent_Plan L47): its words, its steps as bars and its state; null while it sent none.
 * @typedef {{ el: any, items: () => import("../lib/side.js").TeamItem[], paint: (chat: any, id: string) => void, flows?: () => boolean,
 *   work?: () => import("../lib/agent-work.js").WorkRow | null }} TeamsPart
 */
/**
 * A thread drawn in the tab. `followUp`: its box takes the keys — null for a thread with no box of its own.
 * @typedef {{ id: string, chain: string, conv: { head: any, body: any, foot: any, mount: (scrolls: any) => void, close: () => void },
 *   followUp: (() => void) | null, askKey: string | null }} Shown
 */

/**
 * What the Agents tab reads and does — the host's.
 * @typedef {{
 *   rows: () => import("../lib/subagents.js").SubagentRow[],
 *   own: () => import("../lib/subagents.js").GuestRow[],
 *   chainId: () => string,
 *   cards: () => import("../lib/agent-cards.js").AgentCard[],
 *   starts: () => import("../lib/subagents.js").StartRow[],
 *   workerChoices?: () => import("../lib/subagents.js").WorkerChoice[],
 *   reviewWorker?: (id: string) => void,
 *   confirmResend?: () => Promise<boolean>,
 *   workerResult?: (chain: string, id: string) => Promise<{ state: string, agent?: string } | null>,
 *   facts: () => import("../lib/side.js").SideFacts,
 *   readSizes: (patches: boolean) => void,
 *   models: () => any[],
 *   families?: () => any[],
 *   accounts?: () => any[],
 *   pool: () => { rows: unknown, source: string, main: string, most?: number | null, meta?: { tag: string, name: string } | null } | null,
 *   poolFacts?: import("../widgets/pool.js").PoolChipIO["facts"],
 *   setPool: (rows: import("../lib/pool.js").PoolRow[] | null) => void,
 *   whoRuns?: () => import("../widgets/runs-on.js").RunsOnIO | null,
 *   priceOf: (model: string) => string,
 *   fallsToMain: () => boolean,
 *   launch: (body: ReturnType<typeof launchBody> | { start: string, prompt: string, images?: any[] }) => Promise<import("../lib/subagents.js").SubagentRow | { choice: import("../lib/subagents.js").WorkerChoice }>,
 *   btw: (chain: string, body: { prompt: string, images?: any[] }, signal: AbortSignal) => Promise<SideAnswer>,
 *   questionsChanged?: () => void,
 *   enhance: (prompt: string, o: { readOnly?: boolean, view?: string }) => Promise<import("../lib/subagents.js").Enhanced>,
 *   retry?: (id: string) => Promise<import("../lib/subagents.js").SubagentRow>,
 *   cache: () => import("../lib/subagents.js").CacheState,
 *   modelProblem: (model: string) => Promise<string | null>,
 *   answer: (id: string, a: import("../conversation/decisions.js").WorkerAnswer) => Promise<boolean>,
 *   always: (id: string, offer: import("../lib/labels.js").Offer, ask: number | null) => Promise<boolean>,
 *   mainDoor: import("../subagent-viewer.js").MainDoor,
 *   beside: () => string[],
 *   openBeside?: (id: string) => void,
 *   opened?: (row: import("../lib/subagents.js").SubagentRow) => void,
 *   stop?: (id: string) => void,
 *   remove?: (d: import("../lib/side.js").ThreadDrop) => Promise<boolean>,
 *   mayAsk?: () => import("../widgets/may-ask.js").MayAsk | null,
 *   chatParallel?: () => { off: () => void } | null,
 *   agentsOwn?: () => boolean,
 *   resetAgents?: () => void,
 *   openLibrary?: () => void,
 *   held: import("../lib/held-asks.js").HeldAsks | null,
 *   toast: (msg: string, kind?: string) => void,
 *   offered: { seen: () => boolean, mark: () => void },
 *   teams?: TeamsPart,
 *   chatThreads?: () => { words: string, title: string } | null,
 *   openChatThreads?: () => void,
 *   now?: () => number,
 * }} SideIO  `rows`: the open session's agents; `own`: its coding agents' own agents, rows to read; `cards`, `starts`:
 *   your saved agents and the starts' rows;
 *   `families`, `accounts`: the catalogue's families and the coding agents' accounts, which the model picker shows as
 *   the chat's does — prices, levels, a plan's room; `facts`: what the session says of a thread about to start, and
 *   `readSizes` asks the host to read the sizes it
 *   shows (with the two changes' where `patches`); `pool`: the session's seats for sub-agents — the setting's value, its
 *   layer and the main agent's model — or null where there is no session; `poolFacts`: what its rows lend now, for its
 *   editor; `setPool`: the list as its editor left it, or null to clear the session's own; `whoRuns`: Who runs on what's
 *   reading of the session, null where there is none (each of its calls reads the open chat anew); `priceOf`: a model's price
 *   in a line, "" where nobody states one;
 *   `fallsToMain`: no seat is set for sub-agents, so one whose card names none runs on the main agent's;
 *   `launch`: the launch route; `modelProblem`: why a model could not run an agent now, or null; `answer`/`always`: a
 *   thread's waiting call answered; `beside`: the threads in front in the panes
 *   beside the chat; `openBeside`: a thread put there; `opened`: a finished agent's thread in sight, here or beside the
 *   chat; `stop`: one of Filament's agents stopped; `remove`: a row deleted, the person asked first (the
 *   owner's ask of 10-23) — whether it went; `held`: the words held for agents still at work; `offered`: whether the offer to pick a cheaper model
 *   was used before, kept by the page; `mayAsk`: the gear's row of whom the agent may use, as the page reads and writes
 *   it — null where the chat has none yet; `agentsOwn`: whether anything the gear sets is this chat's own;
 *   `resetAgents`: all of it dropped at once, Library's holding again; `openLibrary`: Library › Agents, where the
 *   defaults are; `teams`: the flows' rows and their pane; `chatThreads`: the line on the
 *   threads the open chat started, chats of their own (lib/threads-pane.js `threadsLine`), null while it has none;
 *   `openChatThreads`: their Threads pane opened beside the chat
 */

/** The launcher's name, on the list's button that opens it, its heading and the narrow list's menu. */
const TITLE = "New agent";
const LEAD = "Ask an agent. Your agent keeps working, and hears nothing unless you send it.";
const FORK_MODEL = "A live copy runs on your agent's model: the cache it reads is that model's";
const FORK_EFFORT = "A live copy thinks as your agent's request it copies: the cache it reads is that request's";
/** Each start's glyph on its tile (services/subagent-starts.js), else its card's. @type {Readonly<Record<string, string>>} */
const START_ICONS = Object.freeze({ ask: "messageCircle", job: "hammer", review: "eye", catchup: "history" });
/** The @ menu's group's colour. */
const GROUP_TONES = Object.freeze({ agents: "var(--color-sys-blue)" });
/** The new thread, where a chat's open thread is kept. */
const NEW = "";
/** The list with nothing in it yet. */
// The lead line over the box says your agent hears nothing unless you send it: said once (the Designer's review of 10-24).
export const NO_THREADS = `Nobody works for this chat yet. ${TITLE} asks an agent or gives one a job.`;
/** The Flows row's line (HarnessV4_Flow_Plan F5). */
const FLOWS_ROW = "Your agents in steps: draw one by hand or from a saved one";
/** The name of the row of your agent's own work, drawn as a flow (HarnessV4_OneAgent_Plan L47). */
export const WORK_ROW = "Your agent's work";
/** Past this many steps, a flow's bars stand closer: each step keeps its own bar however long the flow. */
const DENSE_BARS = 24;
/** What the list is, its title's tooltip. */
export const LIST_LINE = "The agents you or your agent asked, and those on their own.";
/** What Watch all is, over its tiles: its title, and what a press there does. */
const WATCH_TITLE = "Every agent at work";
const WATCH_NOTE = "Live. A tile opens its thread; nothing here launches an agent.";
/**
 * The list's foot's last part (U12-D5; the owner's 10-25: it bore Library's box's name, "Models for agents", over this
 * chat's list, and the two read as one box showing different models): what this chat's agents run on, by its own name.
 */
export const SEATS_NAME = WORDS.chatSeats;
/** Its editor's head, opened from the corner or the narrow bar. */
const SEATS_EDITOR = WORDS.chatSeatsEditor;
/** What its Use the default does: the chat's own list dropped, its agents on its model (a list is a chat's own alone). */
const SEATS_BACK = "Drop this chat's own list: its agents then run on its model, as its main agent does";
/** What its count counts. */
const SEATS_USE = "This chat's agents at work on these models, and the room for more now where a model has a limit across your chats";
/**
 * The gear's sheet (the owner's of 11-05: the list's foot, a corner of settings, moved behind a gear): this chat's own
 * settings for its agents, over Library's — whom its agent may use, who runs on what, what everyone else runs on.
 */
export const GEAR_TITLE = "Agents in this chat";
/** What the sheet is, under its title: overrides for this chat alone, over Library's. */
export const GEAR_LINE = `Overrides for this chat only. Every agent starts as ${AGENTS_PAGE} sets it; a change here holds in this chat alone, and Use the default on its row takes it back.`;
/** The gear's tooltip. */
const GEAR_TIP = "This chat's agent settings: whom your agent may use, and what its agents run on";

/**
 * @param {SideIO} io
 * @param {{ h?: Mk, menu?: typeof menu, conversation?: typeof subagentConversation, guest?: typeof guestConversation,
 *   modelSelect?: typeof createModelSelect, attachments?: typeof createAttachments, poolChip?: typeof createPoolChip,
 *   runsOn?: typeof createRunsOn, place?: (parent: any, wanted: any[]) => void, drawIn?: (parent: any, nodes: any[]) => void,
 *   sheet?: typeof sheet }} [o]  the tests' seams:
 *   the page's `h`, the menu, the gear's sheet, the thread part and the one for a coding agent's own agent, the model picker, the
 *   attachments and the lists' chips (each draws with the page's own document), how a waiting call's answers are put in
 *   their row, and how a part drawn again at each pulse goes into its place — in place (dom.js `morphChildren`), the
 *   elements under a resting pointer the ones that stood (the owner's of 11-01: buttons blinking, clicks lost)
 * @returns {{ el: any, paint: (chat: any) => void, open: (id: string, o?: { followUp?: boolean }) => void,
 *   fresh: (tag?: string) => void, begin: (start: string) => void, ask: (chat: any, question: string, files?: any[], show?: () => void) => Promise<string | null>,
 *   openGear: () => void,
 *   badge: (chat: any) => import("./tabs.js").Badge | null, seen: (chat: any, id: string, exchange: number) => void,
 *   workerEnded: (chat: any, id: string, agent?: string) => void, refreshWorker: (chat: any) => Promise<void>,
 *   pane: (chat: any) => string, aim: (chat: any, id: string) => void, close: () => void }}
 */
export function createSideView(io, o = {}) {
  const mk = o.h || h;
  const openMenu = o.menu || menu;
  const place = o.place || placeChildren;
  const drawIn = o.drawIn || morphChildren;
  const conversation = o.conversation || subagentConversation;
  const guest = o.guest || guestConversation;
  const poolChip = o.poolChip || createPoolChip;
  const now = io.now || Date.now;
  /** @type {any} the chat on screen */
  let chat = null;
  /** The thread drawn now. @type {Shown | null} */
  let shown = null;
  /** The thread's part says Loading while the agents' list is not the chat's yet (`paintThread`). */
  let holding = false;
  let questionNumber = 0;
  let questionShown = "";
  /** The chat whose draft the new thread's box holds. @type {any} */
  let boxFor = null;
  let launching = false;
  let enhancing = false;
  /** Enter was pressed against the chips' stop: it is drawn stronger until the draft moves. */
  let pressed = false;
  /** Why the thread's model could not run an agent now, by model; undefined while it is asked. @type {Map<string, string | null | undefined>} */
  const problems = new Map();

  const el = mk("div", { class: "sd" });
  /** The view's parts, built when it first shows. @type {any} */
  let ui = null;
  /** @param {string} name @param {string} [cls] */
  const glyph = (name, cls = "sd-ic") => mk("span", { class: cls, html: /** @type {any} */ (ICONS)[name] || ICONS.bot });

  /**
   * What a chat keeps of its Sub Agents tab: the open thread (`NEW`: the new thread's box), the new thread's draft and
   * its words, the question a tile put in the box while it stands as put (`filled`), a start asked for before the
   * starts were read (`begin`), the brief Enhance wrote and what it replaced, which answers were opened, whether its
   * older done threads are unfolded, and how the agents show: one thread, or Watch all.
   * @param {any} c
   * @returns {{ open: string, draft: SideDraft | null, text: string, filled: string | null, begin: string | null,
   *   before: { text: string, how: string, read: number } | null, title: string | null, files: any[],
   *   questions?: SideQuestion[], watch: { live: Set<string>, opened: Set<string> }, earlier: boolean, mode: "threads" | "watch" }}
   */
  const stateOf = (c) => (c.side ||= { open: NEW, draft: null, text: "", filled: null, begin: null, before: null, title: null, files: [], watch: { live: new Set(), opened: new Set() }, earlier: false, mode: "threads", ...c.sideQuestions });

  const shortcuts = () => shortcutsOf(io.starts(), io.cards());
  /** The chat's draft: on the first start that takes your words until the person chooses. @param {ReturnType<typeof stateOf>} st @returns {SideDraft} */
  const draftOf = (st) => {
    if (st.draft && io.cards().some((c) => c.tag === st.draft?.tag)) return st.draft;
    const first = shortcuts().find((s) => !s.task);
    const draft = first ? draftOn(first.id, first.tag) : draftOn(null, (io.cards().find((c) => c.always) || io.cards()[0])?.tag || "");
    // Kept only once the starts are read: until then the next paint looks again.
    if (first) st.draft = draft;
    return draft;
  };
  /** The draft resolved against its card and start, or null while the cards are not read. @param {ReturnType<typeof stateOf>} st */
  const resolved = (st) => {
    const draft = draftOf(st);
    const card = io.cards().find((c) => c.tag === draft.tag);
    if (!card) return null;
    const start = draft.start ? io.starts().find((s) => s.id === draft.start) || null : null;
    return chosen(draft, card, start, io.facts());
  };
  /** A choice made on a chip: the draft takes it, and the box paints. @param {Partial<SideDraft>} change */
  const choose = (change) => {
    const st = stateOf(chat);
    st.draft = { ...draftOf(st), ...change };
    pressed = false;
    paintFresh();
  };

  // ---- the parts ------------------------------------------------------------------------------------------------------
  const build = () => {
    /** A chip under the box: its glyph, its words, the menu it opens. @param {string} cls @param {string} title @param {string} icon @param {(anchor: any) => void} open */
    const part = (cls, title, icon, open) => {
      const words = mk("span", { class: "sd-part-words" });
      const ic = glyph(icon, "sd-part-ic");
      const b = mk("button", { class: `sd-part ${cls}`, type: "button", title, "aria-haspopup": "menu", onclick: () => open(b) }, ic, words, mk("span", { class: "sd-caret", html: ICONS.chevronDown }));
      return { el: b, words, ic };
    };
    const models = (o.modelSelect || createModelSelect)({
      onChange: (name) => choose({ model: name }),
      onUseDefault: () => choose({ model: "" }),
      defaultDesc: "The card's model, else the default models for sub-agents",
    });
    // Its sends hand an agent pictures and text files: a PDF goes with a message to the chat.
    const atts = (o.attachments || createAttachments)({ onReject: (msg) => io.toast(msg, "err") }, { pdfs: false });
    const task = mk("textarea", { class: "sd-task", rows: "2", "aria-label": "Your words for the agent" });
    const enhanceWord = mk("span", {}, "Enhance");
    const enhance = mk("button", { class: "sd-enhance", type: "button", onclick: () => void enhanceNow() }, mk("span", { class: "sd-enhance-ic", html: ICONS.sparkles }), enhanceWord);
    const send = mk("button", { class: "sd-send", type: "button", title: "Send (Enter)", "aria-label": "Send", html: ICONS.arrowUp, onclick: () => void launch() });
    const attach = mk("button", { class: "sd-attach", type: "button", title: "Add pictures or files", "aria-label": "Add pictures or files", html: ICONS.paperclip, onclick: () => atts.input.click?.() });
    task.addEventListener("input", () => {
      stateOf(chat).text = task.value;
      pressed = false;
      syncBox();
    });
    task.addEventListener("keydown", (/** @type {any} */ e) => {
      // An input method's Enter ends its word (Chinese, Japanese): it never sends (HC-117).
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        void launch();
      }
    });
    // A screenshot pasted or a file dropped goes with the words, as on a message that starts with a tag.
    task.addEventListener("paste", (/** @type {any} */ e) => {
      const files = [...(e.clipboardData?.files || [])].filter((f) => String(f.type).startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      void atts.add(files);
    });
    // The agent the words go to (U12-D6): an @ chip at the box's head, its menu every saved agent by what it is for.
    const agentIc = glyph("bot", "sd-agent-ic");
    const agentName = mk("span", { class: "sd-agent-name" });
    const agent = mk("button", { class: "sd-agent", type: "button", title: "Who gets your words", "aria-haspopup": "menu", onclick: () => openCards(agent) },
      agentIc, mk("span", { class: "sd-agent-at" }, "@"), agentName, mk("span", { class: "sd-caret", html: ICONS.chevronDown }));
    const box = mk("div", { class: "sd-box" }, mk("div", { class: "sd-box-head" }, agent), atts.el, task,
      mk("div", { class: "sd-box-bar" }, attach, atts.input, mk("span", { class: "sd-box-gap" }), enhance, send));
    box.addEventListener("dragover", (/** @type {any} */ e) => e.preventDefault());
    box.addEventListener("drop", (/** @type {any} */ e) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.length) void atts.add(e.dataTransfer.files);
    });

    const sees = part("is-sees", "What it sees of this session", "eye", openSees);
    const may = part("is-may", "What it may do", "lock", openMay);
    const answer = part("is-answer", "Where its answer goes", "cornerDownLeft", openAnswer);
    const effort = part("is-effort", "How hard it thinks", "gauge", openEffort);
    const more = part("is-more", "More choices for this thread", "slidersHorizontal", openMore);
    // Runs on · Effort · Sees · May · Answer to (U13 W3), then More.
    const chips = mk("div", { class: "sd-chips", role: "group", "aria-label": "What the next message does" }, mk("span", { class: "sd-model" }, models.el), effort.el, sees.el, may.el, answer.el, more.el);
    const shorts = mk("div", { class: "sd-shortcuts", role: "radiogroup", "aria-label": "Quick starts" });
    // Who (the owner's of 12-04, design artifact agents-tab-redrawn-bryh): the saved agents the @ chip offers, a card
    // each, and the way to where they are saved.
    const whoCards = mk("div", { class: "sd-who-cards", role: "radiogroup", "aria-label": "Who gets your words" });
    const whoLib = io.openLibrary ? mk("button", { class: "sd-link sd-who-lib", type: "button", onclick: () => io.openLibrary?.() }) : null;
    const notes = mk("div", { class: "sd-notes", role: "status", "aria-live": "polite" });
    const enhanced = mk("div", { class: "sd-enhanced hidden" });
    const leadEl = mk("p", { class: "sd-lead" }, LEAD);
    // Its quick starts, its Who and its box start a thread: a view-only device's page has none (harness.css `data-writes`).
    const freshEl = mk("div", { class: "sd-fresh" },
      mk("div", { class: "sd-fresh-top" }, mk("div", { class: "sd-hello" }, mk("h2", { class: "sd-title" }, TITLE), leadEl),
        mk("div", { class: "sd-quick", "data-writes": "" }, mk("span", { class: "sd-cap" }, "Quick starts"), shorts),
        mk("div", { class: "sd-who", "data-writes": "" }, mk("div", { class: "sd-cap-row" }, mk("span", { class: "sd-cap" }, "Who"), whoLib), whoCards)),
      mk("div", { class: "sd-fresh-foot", "data-writes": "" }, notes, enhanced, box, chips));

    const groups = mk("div", { class: "sd-groups" });
    const newKbd = comboOf("subagent");
    const newBtn = mk("button", { class: "sd-new", type: "button", "data-writes": "", title: "Ask an agent: choose who, how and what — nothing goes until Send", onclick: () => fresh() },
      mk("span", { class: "sd-new-ic", html: ICONS.plus }), TITLE, newKbd ? mk("kbd", { class: "sd-new-kbd" }, newKbd) : null);
    /** The gear: this chat's agent settings in a sheet (`openGear`), marked where any is the chat's own. @param {string} cls */
    const gearOf = (cls) => mk("button", { class: `sd-gear ${cls}`, type: "button", title: GEAR_TIP, "aria-label": GEAR_TITLE, "aria-haspopup": "dialog", onclick: () => openGear() },
      mk("span", { class: "sd-gear-ic", html: ICONS.settings }));
    const gear = gearOf("is-head");
    const barGear = gearOf("is-bar");
    // List or Tiles (side-watch.js: every agent at work at once), by their glyphs: in the list's head, and in the bar
    // where the tab is too narrow for the list (side.css).
    const modesOf = () => segmented(mk, {
      options: [
        { id: "threads", label: "List", icon: "list", title: "List: one agent's thread: what it was asked, its work as it streams, its answer" },
        { id: "watch", label: "Tiles", icon: "layoutGrid", title: "Tiles: every agent at work for this chat, live, a tile each" },
      ],
      value: () => stateOf(chat).mode,
      onChange: (id) => setMode(id === "watch" ? "watch" : "threads"),
      ariaLabel: "How the agents show",
    });
    const modes = modesOf();
    const barModes = modesOf();
    // Its head (the owner's of 12-04, design artifact agents-tab-redrawn-bryh): its name, what its parts count beside it
    // (lib/side.js `listSum`), who it is in the name's tooltip; List or Tiles and the gear at its end.
    const listTitle = mk("h2", { class: "sd-list-title", title: LIST_LINE }, "Agents");
    const listSumEl = mk("span", { class: "sd-list-sum" });
    const listHead = mk("div", { class: "sd-list-head" }, listTitle, listSumEl, mk("span", { class: "sd-list-gap" }), modes.el, gear);
    // Its foot: the gear's seat in a line that opens it (lib/side.js `seatsFoot`), what its agents run on and how many
    // are at work of the room it has.
    const footMarks = mk("span", { class: "sd-list-foot-mk" });
    const footWhose = mk("b", {});
    const footFill = mk("span", { class: "sd-meter-fill" });
    const footMeter = mk("span", { class: "sd-meter", "aria-hidden": "true" }, footFill);
    const footCount = mk("span", { class: "sd-list-foot-n" });
    const listFoot = mk("button", { class: "sd-list-foot hidden", type: "button", "aria-haspopup": "dialog", onclick: () => openGear() },
      footMarks, mk("span", { class: "sd-list-foot-words" }, "Run on ", footWhose), mk("span", { class: "sd-list-gap" }), footMeter, footCount);
    // A flow's row shows its pane here, moved in once (U13-D5).
    const teamBox = mk("div", { class: "vw-team sd-team hidden", role: "region", "aria-label": "The workflow" });
    // Narrow, the list is a menu in the thread's head (views.css folds the column away), and the side list's chip
    // stands beside it.
    const threadsWords = mk("span", { class: "sd-threads-words" }, TITLE);
    const threads = mk("button", { class: "sd-threads", type: "button", title: "Everyone working for this chat", "aria-haspopup": "menu", onclick: () => openThreads(threads) }, mk("span", { class: "sd-threads-ic", html: ICONS.listTree }), threadsWords, mk("span", { class: "sd-caret", html: ICONS.chevronDown }));
    const threadHead = mk("div", { class: "sd-head" });
    const scroll = mk("div", { class: "sd-scroll" });
    const asks = mk("div", { class: "sd-asks hidden" });
    const footSlot = mk("div", { class: "sd-foot" });
    const threadEl = mk("div", { class: "sd-conv" }, threadHead, scroll, asks, footSlot);

    // The seat (U12-D5; the owner's 10-25): what this chat's agents run on — its list in force, under a name of its own,
    // its chip's tag and a line saying whose list it is, Use the default where it is the chat's own, and how many are at
    // work. Its chip opens the list's editor as the model picker's does; it stands in the gear's sheet.
    const sideIO = {
      rows: () => io.pool()?.rows,
      source: () => io.pool()?.source || "default",
      main: () => io.pool()?.main || "",
      models: () => io.models(),
      families: () => io.families?.() || [],
      accounts: () => io.accounts?.() || [],
      facts: io.poolFacts,
      // A row that says no effort thinks as the main agent does (the owner's word of 11-05).
      inherit: () => ({ level: io.facts().defaultEffort || "model", desc: "The main agent's effort, as this chat sets it" }),
      label: SEATS_EDITOR,
      tag: () => seatsFrom(io.pool()?.source || "default", io.pool()?.meta?.name || "").tag,
      defaultWords: SEATS_BACK,
      onChange: (/** @type {any} */ rows) => io.setPool(rows),
      onUseDefault: () => io.setPool(null),
    };
    const pool = poolChip(sideIO);
    const seatBack = mk("span", { class: "sd-seat-back" });
    const seatFrom = mk("p", { class: "sd-seat-from" });
    const seatCount = mk("span", { class: "sd-seat-count" });
    const seatFill = mk("span", { class: "sd-meter-fill" });
    const seatMeter = mk("div", { class: "sd-meter", role: "meter", "aria-label": "This chat's agents at work, of the room it has", "aria-valuemin": "0", "aria-valuemax": "100" }, seatFill);
    // The gear's sheet (proposal_ux §4.7; the owner's of 11-05): whom the main agent may ask, Who runs on what (each
    // agent's models in this chat), then the seat.
    const footRows = mk("div", { class: "sd-foot-rows" });
    const runsSlot = mk("div", { class: "sd-runs-on hidden" });
    const seats = mk("div", { class: "sd-seats", role: "group", "aria-label": "Who your agent may use, and what this chat's agents run on" },
      footRows,
      runsSlot,
      mk("div", { class: "sd-seat", role: "group", "aria-label": SEATS_NAME },
        mk("div", { class: "sd-seat-head" }, mk("span", { class: "sd-seat-name" }, SEATS_NAME), seatBack),
        pool.el,
        seatFrom,
        mk("div", { class: "sd-seat-use", title: SEATS_USE }, seatMeter, seatCount)));
    const watchLine = mk("span", { class: "sd-bar-line" }, mk("b", { class: "sd-bar-title" }, WATCH_TITLE), mk("span", { class: "sd-bar-note" }, WATCH_NOTE));
    const watch = createWatchAll({ open: (id) => open(id), ...(io.openBeside ? { beside: io.openBeside } : {}), ...(io.stop ? { stop: io.stop } : {}) }, { h: mk, ...(o.place ? { place: o.place } : {}), ...(o.drawIn ? { drawIn: o.drawIn } : {}) });
    // The open thread in a pane beside the chat, its own tab there (panes/thread.js): at the right of the thread's head,
    // beside its own buttons (the owner's of 12-04, design artifact agents-tab-redrawn-bryh).
    const besideBtn = mk("button", { class: "zc-btn zc-btn-v-outline zc-btn-s-icon-md sd-beside", type: "button", "aria-label": "Open beside", title: "Open beside: this thread in a pane beside the chat, where the chat stays in sight", onclick: () => {
      const id = stateOf(chat).open;
      if (id) io.openBeside?.(id);
    } }, mk("span", { class: "zc-btn-ic", html: ICONS.panelRight }));
    const bar = mk("div", { class: "sd-bar" }, barModes.el, watchLine, mk("span", { class: "sd-bar-gap" }), threads, barGear);
    const pane = mk("section", { class: "sd-thread", "aria-label": "The thread" }, bar, freshEl, threadEl, teamBox, watch.el);
    el.replaceChildren(mk("div", { class: "sd-main" }, mk("aside", { class: "sd-list", "aria-label": "Everyone working for this chat" }, listHead, newBtn, groups, listFoot), pane));
    // The sheet's foot: back to Library's for all of it, and where Library's are set.
    const gearReset = mk("button", { class: "inst-btn sd-gear-reset", type: "button", title: "Drop everything this chat sets for its agents: Library's settings hold again", onclick: () => io.resetAgents?.() }, "Reset all for this chat");
    const gearLibrary = mk("button", { class: "inst-btn sd-gear-lib", type: "button", title: `The defaults every chat starts from: ${AGENTS_PAGE}`, onclick: () => { ui.sheet?.close(); io.openLibrary?.(); } }, "Edit defaults in Library");
    const gearDone = mk("button", { class: "inst-btn is-primary sd-gear-done", type: "button", onclick: () => ui.sheet?.close() }, "Done");
    const gearFoot = mk("div", { class: "sd-gear-foot" }, gearReset, ...(io.openLibrary ? [gearLibrary] : []), mk("span", { class: "sd-gear-gap" }), gearDone);
    ui = {
      models, atts, task, enhance, enhanceWord, send, agent, agentIc, agentName, chips, sees, may, answer, effort, more, shorts, whoCards, whoLib, notes, enhanced, freshEl, leadEl, listTitle, listSumEl, groups, newBtn,
      threadsWords, threadEl, threadHead, scroll, asks, footSlot, pane, pool, seats, seatBack, seatFrom, seatCount, seatFill, seatMeter, seatsKey: "",
      listFoot, footMarks, footWhose, footMeter, footFill, footCount,
      gear, barGear, gearFoot, gearReset, sheet: /** @type {{ close: () => void } | null} */ (null), sheetFor: "",
      footRows, footKey: "", runsSlot, runs: /** @type {{ el: HTMLElement, paint: () => void } | null} */ (null), modes, barModes, watchLine, watch, besideBtn, teamBox, teamIn: false, pane_: "",
    };
  };

  /**
   * The gear's sheet (the owner's of 11-05): what was the list's foot — whom the agent may use, Who runs on what, the
   * seat — over what it is, overrides for this chat alone, with the way to Library's defaults and back to them all.
   */
  function openGear() {
    if (ui.sheet || !chat?.chainId) return;
    ui.footKey = "";
    ui.seatsKey = "";
    ui.sheetFor = String(chat.chainId);
    ui.sheet = (o.sheet || sheet)({
      label: GEAR_TITLE,
      class: "sd-gear-sheet",
      head: mk("div", { class: "sd-gear-head" }, mk("b", { class: "sd-gear-title" }, GEAR_TITLE), mk("p", { class: "sd-gear-line" }, GEAR_LINE)),
      body: ui.seats,
      foot: ui.gearFoot,
      onClose: () => {
        ui.sheet = null;
        ui.sheetFor = "";
      },
    });
    paintSeats();
  }

  // ---- the chips' menus ---------------------------------------------------------------------------------------------------
  /** @param {any} anchor */
  function openSees(anchor) {
    const c = resolved(stateOf(chat));
    if (!c) return;
    io.readSizes(true);
    const s = seesChoices(c, io.facts());
    const since = mk("input", { class: "sd-since-in", type: "text", value: s.since, placeholder: "v1.2, a commit, a branch", "aria-label": "Everything since this commit, tag or branch" });
    const take = () => {
      const ref = String(since.value || "").trim();
      choose({ changes: ref ? `since:${ref}` : null });
      m.close();
    };
    since.addEventListener("keydown", (/** @type {any} */ e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); take(); }
    });
    const m = openMenu([
      { type: "label", label: "What it sees of this session" },
      ...s.views.map((v) => ({ type: "radio", label: v.name, desc: v.off || v.line, checked: v.on, disabled: !!v.off, onClick: () => choose({ view: v.id }) })),
      ...(s.running ? [{ type: "check", label: "And the turn running now", desc: s.running.line, checked: s.running.on, onClick: () => choose({ running: !s.running?.on }) }] : []),
      { type: "separator" },
      { type: "label", label: "A change, as a patch" },
      ...s.changes.map((x) => ({ type: "radio", label: x.name, desc: x.line, checked: x.on, onClick: () => choose({ changes: x.id || null }) })),
      { type: "node", node: mk("div", { class: `sd-since${s.since ? " is-on" : ""}` }, mk("span", { class: "sd-since-label" }, "Everything since"), since, mk("button", { class: "sd-since-go", type: "button", onclick: take }, "Use")) },
    ], { anchor, width: 380 });
  }
  /** @param {any} anchor */
  function openMay(anchor) {
    const c = resolved(stateOf(chat));
    if (!c) return;
    const m = mayChoices(c);
    openMenu([
      { type: "label", label: "What it may do" },
      ...m.choices.map((x) => ({ type: "radio", label: x.name, desc: x.line, checked: x.on, onClick: () => choose(x.id === "folder" ? { folder: true } : { may: x.id, folder: false }) })),
      ...(m.note ? [{ type: "separator" }, { type: "label", label: m.note }] : []),
    ], { anchor, width: 340 });
  }
  /** @param {any} anchor */
  function openAnswer(anchor) {
    const c = resolved(stateOf(chat));
    if (!c) return;
    openMenu([
      { type: "label", label: "Where its answer goes" },
      { type: "radio", label: "Stays with you", desc: "Send it to your agent from under the answer, when you want", checked: !c.deliver, onClick: () => choose({ deliver: false, pause: false, inform: false }) },
      { type: "radio", label: "Goes to your agent when done", desc: "Its next step reads it, else its next turn", checked: c.deliver, onClick: () => choose({ deliver: true }) },
    ], { anchor, width: 340 });
  }
  /** How hard it thinks (U12-D7): the session's default, the model's own, each level. @param {any} anchor */
  function openEffort(anchor) {
    const c = resolved(stateOf(chat));
    if (!c || c.fork) return;
    openMenu([
      { type: "label", label: "How hard it thinks" },
      ...effortChoices(c, io.facts()).map((x) => ({ type: "radio", label: x.name, ...(x.line ? { desc: x.line } : {}), checked: x.on, onClick: () => choose({ effort: x.id }) })),
      { type: "separator" },
      { type: "label", label: "A model that takes fewer levels thinks at its highest below this one; the thread says which" },
    ], { anchor, width: 340 });
  }
  /** @param {any} anchor */
  function openMore(anchor) {
    const st = stateOf(chat);
    const c = resolved(st);
    if (!c) return;
    const f = io.facts();
    const needs = "Only for an answer that goes to your agent";
    openMenu([
      { type: "check", label: "Your agent waits for it", desc: !c.deliver ? needs : f.turnRuns ? "The running turn holds its next step until this answers" : "No turn runs now, so there is nothing to hold", checked: c.pause, disabled: !c.deliver || !f.turnRuns, onClick: () => choose({ pause: !c.pause }) },
      { type: "check", label: "Tell your agent it began", desc: c.deliver ? "It hears the task at once, and leaves that work to this one" : needs, checked: c.inform, disabled: !c.deliver, onClick: () => choose({ inform: !c.inform }) },
    ], { anchor, align: "end", width: 340 });
  }
  /**
   * Who gets the words (U12-D6; one kind of agent, HarnessV4_OneAgent_Plan OA1): the agents, one list (the owner's word
   * of 10-24). The box's @ chip.
   * @param {any} anchor
   */
  function openCards(anchor) {
    const draft = draftOf(stateOf(chat));
    const by = new Map(cardGroups(io.cards()).map((g) => [g.id, g]));
    /** @param {"agents"} id */
    const section = (id) => {
      const g = by.get(id);
      if (!g) return [];
      return [{ type: "label", label: g.title },
        // The agent already chosen stays on its start: picked again, nothing changes.
        ...g.cards.map((c) => ({ type: "radio", label: c.name, desc: c.goodFor, icon: cardIcon(c), tone: GROUP_TONES[id], checked: draft.tag === c.tag, onClick: () => { if (draft.tag !== c.tag) pick(null, c.tag); } }))];
    };
    openMenu(section("agents"), { anchor, width: 360 });
  }
  /** The session's agents by what they need of you, the coding agents' own among them, and the flows (U13-D5). */
  const groups = () => withTeams(sideGroups(io.rows(), io.own()), io.teams?.items() || [], (r) => String(r.id));
  /**
   * A row's words: one of the coding agents' own says its calls and its time, any other its cost.
   * @param {import("../lib/subagents.js").SubagentRow | import("../lib/subagents.js").GuestRow} r @param {number} t
   */
  const wordsOf = (r, t) => (isGuest(r) ? guestRow(r, t) : sideRow(r, t));

  /**
   * The line on the threads this chat started (the owner's of 12-02): they are chats of their own, each with its
   * transcript, folder and branch, listed in the Threads pane, which the line opens. Null while it has none, or where
   * nothing opens that pane.
   */
  const chatThreadsLine = () => (io.openChatThreads ? io.chatThreads?.() || null : null);
  const waiting = () => (io.workerChoices?.() || []).filter((c) => c.chainId === chat?.chainId);
  /** @param {import("../lib/subagents.js").WorkerChoice} c */
  const status = (c) => c.state === "paused" ? "Paused" : c.state === "checking" ? "Checking account…" : "Waiting for you";

  /** The list as a menu, where the window has no room for the column; the line on the chat's threads at its foot. @param {any} anchor */
  function openThreads(anchor) {
    const st = stateOf(chat);
    const t = now();
    const work = io.teams?.work?.() || null;
    const started = chatThreadsLine();
    openMenu([
      { label: TITLE, icon: "plus", onClick: () => fresh() },
      ...waiting().map((c) => ({ label: c.description, icon: "lock", desc: status(c), onClick: () => io.reviewWorker?.(c.id) })),
      ...(st.questions || []).map((q) => ({ type: "radio", label: q.question, icon: "messagesSquare", desc: q.answer?.model || "Asking…", checked: st.open === q.id, onClick: () => open(q.id) })),
      ...groups().flatMap((g) => [{ type: "label", label: g.title },
        ...g.entries.map((e) => {
          if ("item" in e) {
            const x = e.item;
            return { type: "radio", label: `${x.name}: ${x.task}`, icon: x.look.icon, desc: [x.tag, x.fact].join(" · "), checked: st.open === x.id, onClick: () => open(x.id) };
          }
          const r = e.row;
          const w = wordsOf(r, t);
          return { type: "radio", label: `${w.name}: ${w.task}`, icon: rowIcon(r), desc: [whoTag(r), w.fact, w.where, w.right].filter(Boolean).join(" · "), checked: st.open === r.id, onClick: () => open(r.id) };
        })]),
      ...(io.teams?.flows?.() ? [{ type: "separator" }, { type: "radio", label: "Workflows", icon: "waypoints", desc: FLOWS_ROW, checked: st.open === FLOW_HOME, onClick: () => open(FLOW_HOME) }] : []),
      ...(work ? [{ type: "radio", label: WORK_ROW, icon: "waypoints", desc: work.words, checked: st.open === WORK_ITEM, onClick: () => open(WORK_ITEM) }] : []),
      ...(started ? [{ type: "separator" }, { label: started.words, icon: "messagesSquare", desc: started.title, onClick: () => io.openChatThreads?.() }] : []),
    ], { anchor, width: 360 });
  }
  /**
   * A start or a card chosen for the chat's new thread: the draft follows it. A start that brings its own question puts
   * it in the box, as words of yours to send or change — never over words you wrote; the question a tile put there and
   * you left as it was goes with the next choice.
   * @param {ReturnType<typeof stateOf>} st @param {string | null} start @param {string} tag
   */
  const choosing = (st, start, tag) => {
    st.draft = draftOn(start, tag);
    const task = start ? shortcuts().find((s) => s.id === start)?.task || "" : "";
    if (st.text.trim() && st.text !== st.filled) return;
    st.text = task;
    st.filled = task || null;
    if (boxFor === chat && ui) ui.task.value = task;
  };
  /** A tile or a card chosen in the tab: the draft begins again on it, and the cursor is in the box. @param {string | null} start @param {string} tag */
  const pick = (start, tag) => {
    choosing(stateOf(chat), start, tag);
    pressed = false;
    paintFresh();
    ui?.task.focus?.();
  };
  // ---- the new thread ---------------------------------------------------------------------------------------------------
  const followsChat = () => !!chat?.chainId && chat.chainId === io.chainId();
  const syncBox = () => {
    const st = stateOf(chat);
    const c = resolved(st);
    const empty = !String(ui.task.value || "").trim();
    const stop = c ? lineStop(c, io.facts()) : "";
    const ready = followsChat();
    const disabled = !ready || empty || launching || enhancing;
    ui.send.toggleAttribute("disabled", disabled || !c || !!stop);
    ui.send.setAttribute("title", ready ? "Send (Enter)" : "Opening chat…");
    ui.enhance.toggleAttribute("disabled", disabled);
    ui.enhance.classList.toggle("busy", enhancing);
    ui.enhanceWord.replaceChildren(enhancing ? "Enhancing" : "Enhance");
    ui.enhance.setAttribute("title", ready ? enhanceWords(io.cache()) : "Opening chat…");
    ui.task.readOnly = enhancing || launching;
  };

  /** The notes over the box: why it does not go yet, a model that cannot run it, the price where none was chosen. */
  const paintNotes = () => {
    const st = stateOf(chat);
    const c = resolved(st);
    /** @type {any[]} */
    const out = [];
    if (c) {
      const stop = lineStop(c, io.facts());
      if (stop) out.push(mk("p", { class: `sd-note is-stop${pressed ? " is-pressed" : ""}`, "data-key": "stop" }, stop));
      const problem = c.model ? problems.get(c.model) : null;
      if (c.model && !problems.has(c.model)) {
        const model = c.model;
        problems.set(model, undefined);
        io.modelProblem(model).then((p) => problems.set(model, p), () => problems.set(model, null)).then(() => { if (chat && ui && stateOf(chat).open === NEW) paintNotes(); });
      }
      if (problem) out.push(mk("p", { class: "sd-note is-warn", "data-key": "problem" }, `${prettyModel(c.model)} cannot run it now: ${problem}`));
      // No model is set for agents on the side, and neither the card nor the person names one: the main agent's runs it.
      const price = !c.picked && !c.fork && io.fallsToMain() && !io.cards().find((x) => x.tag === c.tag)?.model ? io.priceOf(c.model) : "";
      if (price)
        out.push(mk("p", { class: "sd-note", "data-key": "price" }, `It runs on your agent's model, ${prettyModel(c.model)} (${price.replace(/^[A-Z]/, (ch) => ch.toLowerCase())}).`,
          ...(io.offered.seen() ? [] : [" ", mk("button", { class: "sd-link", type: "button", onclick: () => { io.offered.mark(); ui.models.open?.(); paintNotes(); } }, "Pick another for this thread")])));
      const gap = noPatchWhy(c, io.facts());
      if (gap) {
        const other = gap.other;
        out.push(mk("p", { class: "sd-note is-warn", "data-key": "gap" }, gap.words,
          ...(other ? [" ", mk("button", { class: "sd-link", type: "button", onclick: () => choose({ changes: other.id }) }, other.name)] : [])));
      }
      if (c.folder) out.push(mk("p", { class: "sd-note is-warn", "data-key": "folder" }, "It works in the session's folder, where your agent works: nothing waits for Apply. ",
        mk("button", { class: "sd-link", type: "button", onclick: () => choose({ may: "read", folder: false }) }, "Read only instead")));
    }
    drawIn(ui.notes, out);
  };

  const paintEnhanced = () => {
    const st = stateOf(chat);
    const b = st.before;
    ui.enhanced.classList.toggle("hidden", !b);
    if (!b) return void drawIn(ui.enhanced, []);
    drawIn(ui.enhanced, [
      mk("span", { class: "sd-enhanced-ic", html: ICONS.sparkles }),
      mk("span", { class: "sd-enhanced-words" },
        ...(st.title ? [mk("b", {}, st.title), " "] : []),
        b.how === "fork" ? `Rewritten by the main agent from what it knows${b.read ? `, ${fmt.k(b.read)} tokens read from its cache` : ""}; nothing joined its conversation.` : "Rewritten from this session, folded: the main agent's cache was cold."),
      mk("button", { class: "sd-link", type: "button", onclick: () => {
        ui.task.value = st.text = b.text;
        st.before = null;
        st.title = null;
        paintEnhanced();
        syncBox();
      } }, "Undo")]);
  };

  /**
   * A card of Who: its glyph on a tile, its name, what it is for (the whole on hover), a tick where it is the one chosen.
   * @param {string} key @param {string} icon @param {string} name @param {string} line @param {boolean} on @param {() => void} onclick
   */
  const whoCard = (key, icon, name, line, on, onclick) =>
    mk("button", { class: `sd-who-card${on ? " is-on" : ""}`, type: "button", role: "radio", "aria-checked": on ? "true" : "false", "data-key": key, ...(line ? { title: `${name}: ${line}` } : {}), onclick },
      glyph(icon, "sd-who-ic"),
      mk("span", { class: "sd-who-name" }, name),
      line ? mk("span", { class: "sd-who-desc" }, line) : null,
      mk("span", { class: "sd-who-check", "aria-hidden": "true", html: ICONS.check }));

  /**
   * The new thread's pane, in place: the tiles, Who's cards, the @ chip, the chips' words, the notes; the box keeps what
   * is typed. Painted at each pulse of the chat's agents: its tiles, its cards, its ways and its notes' links drawn in
   * place (`drawIn`).
   */
  function paintFresh() {
    if (!ui || !chat) return;
    const st = stateOf(chat);
    if (boxFor !== chat) {
      // The box is one, and each chat's draft its own: the one it held is put by, this chat's taken out.
      if (boxFor) stateOf(boxFor).files = ui.atts.list();
      boxFor = chat;
      ui.task.value = st.text;
      ui.atts.restore(st.files);
      pressed = false;
      // The chips' sizes at once; the two changes', which git is read for, behind them — there when the menu opens.
      io.readSizes(false);
      io.readSizes(true);
    }
    // A start asked for before the starts were read is chosen once they are (`begin`).
    const asked = st.begin ? shortcuts().find((s) => s.id === st.begin) : null;
    if (asked) {
      st.begin = null;
      choosing(st, asked.id, asked.tag);
    }
    const draft = draftOf(st);
    const f = io.facts();
    // The quick starts (U13 W3): a tile chosen again lets go, and Start… is back on asking.
    const asking = shortcuts().find((s) => s.id === ASK_START) || null;
    keepingFocus(ui.shorts, () => drawIn(ui.shorts,
      quickStarts(shortcuts()).map((s) => {
        const on = draft.start === s.id;
        return mk("button", {
          class: `sd-short${on ? " is-on" : ""}`, type: "button", role: "radio", "aria-checked": on ? "true" : "false", "data-key": s.id,
          ...(s.task ? { title: `${s.name}: its question goes in the box, to send or change` } : {}),
          onclick: () => (on ? pick(asking?.id ?? null, asking?.tag ?? s.tag) : pick(s.id, s.tag)),
        },
          glyph(START_ICONS[s.id] || cardIcon(io.cards().find((c) => c.tag === s.tag)), "sd-short-ic"),
          mk("span", { class: "sd-short-text" }, mk("span", { class: "sd-short-name" }, s.name), mk("span", { class: "sd-short-sub" }, s.sub)));
      })));
    // Who: every saved agent, as the @ chip lists them; a card picked is the chip's pick, the one chosen ringed and
    // ticked.
    keepingFocus(ui.whoCards, () => drawIn(ui.whoCards,
      cardGroups(io.cards()).flatMap((g) => g.cards).map((c) => whoCard(`agent ${c.tag}`, cardIcon(c), c.name, c.goodFor, draft.tag === c.tag, () => { if (draft.tag !== c.tag) pick(null, c.tag); }))));
    if (ui.whoLib) {
      ui.whoLib.replaceChildren(`${AGENTS_LABEL} in Library`);
      ui.whoLib.setAttribute("title", `Where they are saved and changed: ${AGENTS_PAGE}`);
    }
    const c = resolved(st);
    if (c) {
      const w = lineParts(c, f);
      const card = io.cards().find((x) => x.tag === c.tag);
      setHtml(ui.agentIc, /** @type {any} */ (ICONS)[cardIcon(card)] || ICONS.bot);
      ui.agentName.replaceChildren(w.who);
      ui.task.setAttribute("placeholder", `Tell ${c.name} what you need`);
      // One kind of agent (OA1): it may do what its card's level lets it, the May chip lowering it.
      ui.sees.words.replaceChildren(w.sees);
      ui.may.words.replaceChildren(w.may);
      ui.may.el.setAttribute("title", "What it may do: only lower than its card");
      setHtml(ui.may.ic, c.level === "read" && !c.folder ? ICONS.lock : ICONS.pencil);
      ui.answer.words.replaceChildren(w.answer);
      ui.effort.words.replaceChildren(w.effort);
      ui.effort.el.toggleAttribute("disabled", c.fork);
      ui.effort.el.setAttribute("title", c.fork ? FORK_EFFORT : "How hard it thinks");
      ui.effort.el.classList.toggle("is-default", !c.effortPicked);
      ui.more.words.replaceChildren(w.more);
      ui.models.setModels(io.models());
      // The picker the chat's box has, whole: each model's price and levels, a plan's room on its coding agent's tab.
      ui.models.setFamilies?.(io.families?.() || []);
      ui.models.setAccounts?.(io.accounts?.() || []);
      ui.models.setLocked(c.fork ? FORK_MODEL : null);
      ui.models.set(c.model);
      ui.models.setNote(c.fork ? "your agent's" : c.picked ? null : "the card's, else a default model");
    }
    paintNotes();
    paintEnhanced();
    syncBox();
  }

  async function enhanceNow() {
    const st = stateOf(chat);
    const mine = chat;
    const text = String(ui.task.value || "").trim();
    const c = resolved(st);
    if (!text || launching || enhancing || !c || !followsChat()) return;
    enhancing = true;
    syncBox();
    try {
      const out = await io.enhance(text, { readOnly: c.level === "read", view: c.view });
      const to = stateOf(mine);
      to.before = { text, how: out.how, read: Number(out.usage?.cacheRead) || 0 };
      to.title = out.title;
      to.text = out.text;
      if (chat === mine) ui.task.value = out.text;
    } catch (e) {
      io.toast(`Enhance failed: ${/** @type {any} */ (e)?.message || e}`, "err");
    } finally {
      enhancing = false;
      if (chat === mine) paintFresh();
    }
  }

  /** @type {WeakMap<object, { id: string, text: string, draft: string, files: any[], checking?: boolean, missing?: boolean }>} */
  const held = new WeakMap();
  /** @param {any} mine */
  function pendingDraft(mine) {
    const request = held.get(mine);
    if (!request) return null;
    const st = stateOf(mine);
    const files = boxFor === mine ? ui.atts.list() : st.files;
    return st.text === request.text && JSON.stringify(st.draft) === request.draft &&
      files.length === request.files.length && request.files.every((f, i) => f === files[i]) ? request.id : null;
  }

  /** @param {any} mine @param {string} id */
  function sent(mine, id) {
    const to = stateOf(mine);
    held.delete(mine);
    to.text = "";
    to.filled = null;
    to.before = null;
    to.title = null;
    to.files = [];
    const start = to.draft?.start ?? null;
    to.draft = start && shortcuts().find((s) => s.id === start)?.task ? null : draftOn(start, draftOf(to).tag);
    if (to.open === NEW) to.open = id;
    if (boxFor === mine) {
      ui.task.value = "";
      ui.atts.clear();
    }
  }

  /** @param {any} mine @param {string} id @param {string} [agent] */
  function workerEnded(mine, id, agent) {
    if (held.get(mine)?.id !== id) return;
    if (agent && pendingDraft(mine) === id) {
      sent(mine, agent);
      if (chat === mine) paint(chat);
    } else held.delete(mine);
  }

  /** @param {any} mine @param {boolean} [resend] */
  async function refreshWorker(mine, resend = false) {
    const request = held.get(mine);
    if (!request || request.checking || (request.missing && !resend) || !io.workerResult || mine.chainId !== io.chainId() ||
        io.workerChoices?.().some((c) => c.id === request.id)) return;
    request.checking = true;
    try {
      const result = await io.workerResult(mine.chainId, request.id);
      if (held.get(mine) !== request) return;
      if (!result) {
        request.missing = true;
        const unchanged = () => chat === mine && mine.chainId === io.chainId() && held.get(mine) === request &&
          pendingDraft(mine) === request.id && !waiting().some((w) => w.id === request.id);
        if (resend && unchanged() && await io.confirmResend?.() && unchanged()) {
          held.delete(mine);
          void launch();
        }
        return;
      }
      request.missing = false;
      if (["started", "cancelled", "expired", "failed"].includes(result.state))
        workerEnded(mine, request.id, result.agent);
    } catch {
      if (chat === mine && held.get(mine) === request) io.toast("Couldn't check the worker. Your draft is here. Try again when connected.", "err");
    } finally {
      request.checking = false;
    }
  }

  /** The words go: one agent, asked by its card's tag; its thread opens. A refusal leaves the box as it was. */
  async function launch() {
    const st = stateOf(chat);
    const mine = chat;
    const text = String(ui.task.value || "").trim();
    const c = resolved(st);
    if (!text || launching || enhancing || !c || !followsChat()) return;
    if (lineStop(c, io.facts())) {
      pressed = true;
      return paintNotes();
    }
    const pending = pendingDraft(mine);
    if (pending) return waiting().some((w) => w.id === pending) ? io.reviewWorker?.(pending) : refreshWorker(mine, true);
    const draft = JSON.stringify(st.draft);
    const words = st.text;
    launching = true;
    syncBox();
    const files = ui.atts.list();
    const texts = files.filter((/** @type {any} */ a) => a.kind !== "image").map((/** @type {any} */ a) => `\n\nFile: ${a.name}\n\`\`\`\n${a.text}\n\`\`\``).join("");
    const images = files.filter((/** @type {any} */ a) => a.kind === "image").map((/** @type {any} */ a) => ({ name: String(a.name || "picture"), mediaType: String(a.type || "image/png"), data: a.data }));
    try {
      const row = await io.launch(launchBody(c, `${text}${texts}`, { title: st.title, images }));
      if ("choice" in row) {
        held.set(mine, { id: row.choice.id, text: words, draft, files });
        if (chat === mine) io.reviewWorker?.(row.choice.id);
        return;
      }
      sent(mine, row.id);
      if (row.shares) io.toast(`It works in the session's folder: no copy could be made (${row.shares}).`);
    } catch (e) {
      io.toast(`Not sent: ${/** @type {any} */ (e)?.message || e}`, "err");
    } finally {
      launching = false;
      if (chat === mine) paint(chat);
    }
  }

  // ---- the list, the seats, the thread -------------------------------------------------------------------------------
  /**
   * The list's rows, kept across paints by what each stands for (the owner's word of 10-22: a row under the pointer
   * blinked four or five times a second, as each pulse drew the list anew and the hovered row was a new one). A row keeps
   * its element while it stands in the list: its attributes are set in place, its insides drawn again only when what
   * they show moved — in place, each part of it under the pointer the element it was (the owner's of 11-01: a running
   * agent's row moved its clock every second) —, and the list's children are placed, never all replaced.
   * @type {Map<string, { el: any, at: Record<string, string | null>, look: string, go: (() => void) | null, drops: (() => import("../lib/side.js").ThreadDrop | null) | null }>}
   */
  const kept = new Map();
  /** What this paint of the list drew: the rest is let go after it, so a row that comes back is drawn anew. */
  const drawn = new Set();
  /**
   * One node of the list, kept.
   * @param {string} key  what it stands for, one in the list
   * @param {string} tag
   * @param {Record<string, string | null>} at  its attributes, the same names at every paint (null: it has none)
   * @param {(() => void) | null} go  what a press does
   * @param {unknown[]} look  what its insides show
   * @param {() => any[]} kids  its insides, drawn when `look` moved
   * @param {(() => import("../lib/side.js").ThreadDrop | null) | null} [drops]  what deleting it is, for a right-click or
   *   the Delete key (the owner's ask of 10-23)
   */
  const keepNode = (key, tag, at, go, look, kids, drops = null) => {
    const k = `${tag} ${key}`;
    drawn.add(k);
    let slot = kept.get(k);
    if (!slot) {
      /** @type {{ el: any, at: Record<string, string | null>, look: string, go: (() => void) | null, drops: (() => import("../lib/side.js").ThreadDrop | null) | null }} */
      const made = { el: mk(tag, {}), at: {}, look: "", go, drops };
      made.el.addEventListener("click", () => made.go?.());
      made.el.addEventListener("contextmenu", (/** @type {any} */ e) => {
        const d = made.drops?.();
        // Its one item writes: a view-only device's page opens no menu for it (lib/ui.js `menu`).
        if (!d || pageViewOnly()) return;
        e.preventDefault();
        openMenu([{ label: d.label, icon: "trash2", variant: "destructive", writes: true, ...(d.busy ? { disabled: true, desc: d.busy } : {}), onClick: () => void drop(d) }], { anchor: made.el });
      });
      made.el.addEventListener("keydown", (/** @type {any} */ e) => {
        // A view-only device's page deletes nothing, as its menu lists no Delete (lib/ui.js `menu`).
        if (e.key !== "Delete" || pageViewOnly()) return;
        const d = made.drops?.();
        if (!d) return;
        e.preventDefault();
        if (d.busy) io.toast(d.busy);
        else void drop(d);
      });
      kept.set(k, made);
      slot = made;
    }
    slot.go = go;
    slot.drops = drops;
    for (const [name, v] of Object.entries(at)) {
      if (slot.at[name] === v) continue;
      if (v == null) slot.el.removeAttribute(name);
      else slot.el.setAttribute(name, v);
    }
    slot.at = at;
    const shows = JSON.stringify(look);
    if (shows !== slot.look) {
      slot.look = shows;
      drawIn(slot.el, kids().filter((x) => x != null));
    }
    return slot.el;
  };
  const letGoUndrawn = () => {
    for (const k of kept.keys()) if (!drawn.has(k)) kept.delete(k);
  };
  /**
   * A row deleted, the person asked first (the host's `remove`): where it was open, the tab goes back to Start….
   * @param {import("../lib/side.js").ThreadDrop} d
   */
  const drop = async (d) => {
    const c = chat;
    if (!c || !io.remove || !(await io.remove(d))) return;
    const st = stateOf(c);
    if (st.open === d.at) st.open = NEW;
    if (ui && chat === c) paint(c);
  };

  const paintList = () => {
    const st = stateOf(chat);
    const t = now();
    ui.newBtn.classList.toggle("is-on", st.open === NEW);
    const all = groups();
    const sum = listSum(all);
    ui.listSumEl.replaceChildren(...(sum ? [sum] : []));
    drawn.clear();
    /**
     * A row's state in its glyph's corner (lib/side.js `rowBadge`, `stateBadge`), as the open thread's head wears it. Its
     * fact says it in words.
     * @param {ReturnType<typeof rowBadge>} b
     */
    const badgeEl = (b) => stateBadge(mk, b);
    /**
     * An agent's row (the owner's of 12-04, design artifact agents-tab-redrawn-bryh): its role's glyph with its state in
     * the corner; what it works on and how long it has run or took; under it whose model it runs on, who started it
     * where your agent did not, its fact in its state's colour and what it spent (lib/side.js `rowLook`). Done, it
     * stands quiet.
     * @param {any} r
     */
    const rowEl = (r) => {
      const w = rowLook(r, t);
      const on = st.open === r.id;
      const icon = rowIcon(r);
      const ranOn = isGuest(r) ? guestOn(r) : subagentOn(r);
      const maker = makerOf(ranOn);
      const badge = rowBadge(w.tone);
      // An answer of yours not opened yet: the sidebar's unread dot, until its thread opens (`unopened`).
      const unread = !isGuest(r) && unopened(r, st.watch);
      return keepNode(`row ${r.id}`, "button", { class: `sd-row${w.done ? " is-done" : ""}${on ? " is-on" : ""}${unread ? " is-unread" : ""}`, type: "button", "data-id": r.id, "aria-current": on ? "true" : "false", title: `${w.name}: ${w.title}${unread ? " — its answer is not opened yet" : ""}` }, () => open(r.id),
        [icon, w.name, badge, w.title, w.time, unread, makerNamed(maker) ? onKey(ranOn) : "", w.tag, w.tagTone, w.tone, w.fact, w.code, w.where, w.figures],
        () => [
          mk("span", { class: "sd-av", role: "img", "aria-label": w.name, html: /** @type {any} */ (ICONS)[icon] || ICONS.bot }, badgeEl(badge)),
          mk("span", { class: "sd-row-text" },
            mk("span", { class: "sd-row-top" }, mk("span", { class: "sd-row-task" }, w.title), w.time ? mk("span", { class: "sd-row-time" }, w.time) : null,
              unread ? mk("span", { class: "sd-unread", role: "img", "aria-label": "not opened yet" }) : null),
            mk("span", { class: "sd-row-meta" },
              makerNamed(maker) ? makerMark(mk, maker, { small: true }) : null,
              w.tag ? mk("span", { class: `sd-row-tag${w.tagTone ? ` is-${w.tagTone}` : ""}` }, w.tag) : null,
              mk("span", { class: `sd-row-fact is-${w.tone}` }, mk("span", { class: "sd-row-fact-words" }, w.fact, w.code ? [" ", mk("code", {}, w.code)] : null)),
              w.where ? mk("span", { class: "sd-row-where" }, w.where) : null,
              w.figures ? mk("span", { class: "sd-row-right" }, w.figures) : null)),
        ],
        () => dropOf({ kind: "agent", row: r }));
    };
    /**
     * A flow's steps under its row (the owner's of 12-04, design artifact agents-tab-redrawn-bryh), a bar each in its
     * state's colour (lib/flow.js `stepBar`); a long flow's bars stand closer, each step still its own.
     * @param {readonly string[] | undefined} bars
     */
    const barsEl = (bars) => (bars?.length ? mk("span", { class: `sd-bars${bars.length > DENSE_BARS ? " is-dense" : ""}`, "aria-hidden": "true" }, ...bars.map((b) => mk("i", { class: `is-${b}` }))) : null);
    /**
     * A flow's row (HarnessV4_Flow_Plan F5), as an agent's: its glyph in its colour with its state in the corner, its tag
     * for its name, its state, its steps' bars under it; its boxes at work under it.
     * @param {import("../lib/side.js").TeamItem} x
     */
    const teamEl = (x) => {
      const on = st.open === x.id;
      const look = x.look;
      const badge = rowBadge(x.tone);
      return [
        keepNode(`team ${x.id}`, "button", { class: `sd-row sd-team-row is-${x.way}${x.group === "done" ? " is-done" : ""}${on ? " is-on" : ""}`, type: "button", "data-id": x.id, "aria-current": on ? "true" : "false", title: `${x.name}: ${x.task}` }, () => open(x.id),
          [look.tone, look.icon, badge, x.name, x.way, x.tag, x.task, x.tone, x.fact, x.bars || []],
          () => [
            mk("span", { class: `sd-av is-team t-${look.tone}`, role: "img", "aria-label": x.name, html: /** @type {any} */ (ICONS)[look.icon] || ICONS.users }, badgeEl(badge)),
            mk("span", { class: "sd-row-text" },
              mk("span", { class: "sd-row-top" }, mk("span", { class: "sd-row-task" }, x.task || x.name)),
              mk("span", { class: "sd-row-meta" },
                mk("span", { class: `sd-row-tag is-${x.way}` }, x.tag),
                mk("span", { class: `sd-row-fact is-${x.tone}` }, mk("span", { class: "sd-row-fact-words" }, x.fact))),
              barsEl(x.bars)),
          ],
          () => dropOf({ kind: "item", item: x })),
        ...x.crew.map((c) => keepNode(`crew ${x.id} ${c.id}`, "button", { class: `sd-row sd-crew-row${st.open === c.id ? " is-on" : ""}`, type: "button", "data-id": c.id, title: c.thread ? `${c.name}: its thread` : `${c.name}: its workflow` }, () => open(c.thread ? c.id : x.id),
          [look.tone, c.icon, c.name, c.tone, c.fact],
          () => [
            mk("span", { class: `sd-av is-crew t-${look.tone}`, html: /** @type {any} */ (ICONS)[c.icon] || ICONS.bot }),
            mk("span", { class: "sd-crew-name" }, c.name),
            mk("span", { class: `sd-row-fact is-${c.tone}` }, c.fact),
          ])),
      ];
    };
    /**
     * A row at the list's foot, as an agent's: its glyph on its tile, with its state in the corner where it has one, its
     * name, and under it what it is or how it stands; a flow's steps' bars under that.
     * @param {{ key: string, id: string, cls?: string, icon: string, name: string, words: string, tone?: string, title?: string,
     *   badge?: ReturnType<typeof rowBadge>, bars?: readonly string[] }} f
     */
    const footEl = (f) =>
      keepNode(f.key, "button", { class: `sd-row sd-teams-row${f.cls ? ` ${f.cls}` : ""}${st.open === f.id ? " is-on" : ""}`, type: "button", "data-id": f.id, "aria-current": st.open === f.id ? "true" : "false", title: f.title || null }, () => open(f.id),
        [f.name, f.words, f.tone || "", f.badge || "", f.bars || []],
        () => [
          mk("span", { class: "sd-av", role: "img", "aria-label": f.name, html: /** @type {any} */ (ICONS)[f.icon] }, f.badge ? badgeEl(f.badge) : null),
          mk("span", { class: "sd-row-text" },
            mk("span", { class: "sd-row-top" }, mk("span", { class: "sd-row-task" }, f.name)),
            mk("span", { class: "sd-row-meta" }, mk("span", { class: `sd-row-fact${f.tone ? ` is-${f.tone}` : ""}` }, f.words)),
            barsEl(f.bars)),
        ]);
    // The Flows row (HarnessV4_Flow_Plan F5, F6): a flow drawn by hand or from a saved one, and the saved flows.
    const flowsEl = io.teams?.flows?.() ? footEl({ key: "flows", id: FLOW_HOME, cls: "sd-flows-row", icon: "waypoints", name: "Workflows", words: FLOWS_ROW }) : null;
    // Your agent's own work, drawn as a flow (HarnessV4_OneAgent_Plan L47): first at the foot, while it sent any, its
    // state in its glyph's corner and its steps' bars under it.
    const work = io.teams?.work?.() || null;
    const workEl = work
      ? footEl({ key: "work", id: WORK_ITEM, cls: "sd-work-row", icon: "waypoints", name: WORK_ROW, words: work.words, tone: work.tone, title: `${WORK_ROW}: ${work.words}`, badge: rowBadge(work.tone), bars: work.bars })
      : null;
    const feetTitle = workEl || flowsEl ? "Workflows" : "";
    // Under a head of their own, as a part's (the owner's of 12-04): what your agent sent in steps, and the flows.
    const feetHead = feetTitle ? keepNode("head feet", "div", { class: "sd-group is-feet", role: "heading", "aria-level": "3" }, null, [feetTitle], () => [mk("span", { class: "sd-group-title" }, feetTitle)]) : null;
    const feet = [...(feetHead ? [feetHead] : []), ...(workEl ? [workEl] : []), ...(flowsEl ? [flowsEl] : [])];
    const requests = waiting().map((c) => keepNode(c.id, "button", { class: "sd-row sd-worker-choice", type: "button", title: c.description },
      () => io.reviewWorker?.(c.id), [c.description, c.state, c.account], () => [
        mk("span", { class: "sd-av", html: ICONS.lock }),
        mk("span", { class: "sd-row-text" },
          mk("span", { class: "sd-row-task" }, c.description),
          mk("span", { class: "sd-row-meta" }, mk("span", { class: "sd-row-fact" }, status(c)), " · ", c.account)),
      ]));
    const questions = (st.questions || []).map((q) => {
      const on = st.open === q.id;
      const label = q.answer?.model || "Asking…";
      return keepNode(q.id, "button", { class: `sd-row${on ? " is-on" : ""}${q.unread ? " is-unread" : ""}`, type: "button", "aria-current": on ? "true" : "false", title: q.question },
        () => open(q.id), [q.question, label, q.unread], () => [
          mk("span", { class: "sd-av", html: ICONS.messagesSquare }),
          mk("span", { class: "sd-row-text" },
            mk("span", { class: "sd-row-top" }, mk("span", { class: "sd-row-task" }, q.question),
              q.unread ? mk("span", { class: "sd-unread", role: "img", "aria-label": "not opened yet" }) : null),
            mk("span", { class: "sd-row-meta" }, mk("span", { class: "sd-row-fact" }, `Side question · ${label}`))),
        ]);
    });
    const prompts = [...requests, ...questions];
    const footWords = () => st.questions?.some((q) => q.id === st.open) ? "Side question" : (st.open === FLOW_HOME ? "Workflows" : st.open === WORK_ITEM ? WORK_ROW : "");
    // The threads this chat started, in a quiet line that opens their pane: no row, as each is a chat of its own.
    const started = chatThreadsLine();
    const startedEl = started
      ? keepNode("chat threads", "button", { class: "sd-chat-threads", type: "button", title: started.title }, () => io.openChatThreads?.(), [started.words], () => [
          mk("span", { class: "sd-chat-threads-ic", html: ICONS.messagesSquare }),
          mk("span", { class: "sd-chat-threads-words" }, started.words),
        ])
      : null;
    if (!all.some((g) => g.entries.length)) {
      // With nobody at work here, it stands under the list's words, before the rows at its foot.
      place(ui.groups, [...(prompts.length ? prompts : [mk("p", { class: "sd-none" }, NO_THREADS)]), ...(startedEl ? [startedEl] : []), ...feet]);
      letGoUndrawn();
      ui.threadsWords.replaceChildren(footWords() || TITLE);
      return;
    }
    keepingFocus(ui.groups, () => place(ui.groups, [...prompts, ...all.flatMap((g) => {
      // Past the newest done — agents and flows alike, by when each began — the rest fold under Earlier, unfolded while
      // the open thread, or a line of a flow's box among them, is there.
      const older = g.id === "done" ? g.entries.length - DONE_SHOWN : 0;
      const opens = (/** @type {(typeof g.entries)[number]} */ e) => ("item" in e ? e.item.id === st.open || e.item.crew.some((c) => c.id === st.open) : e.row.id === st.open);
      const holdsOpen = older > 0 && g.entries.slice(DONE_SHOWN).some(opens);
      const fold = older > 0 && !st.earlier && !holdsOpen;
      const entries = fold ? g.entries.slice(0, DONE_SHOWN) : g.entries;
      const toggle = older > 0 && !holdsOpen
        ? keepNode("earlier", "button", { class: "sd-earlier", type: "button", "aria-expanded": fold ? "false" : "true" }, () => { st.earlier = !st.earlier; paintList(); }, [fold, older],
          () => [fold ? `Earlier · ${older}` : "Fewer", mk("span", { class: "sd-caret", html: fold ? ICONS.chevronDown : ICONS.chevronUp })])
        : null;
      const n = g.entries.length;
      return [
        keepNode(`head ${g.id}`, "div", { class: `sd-group is-${g.id}`, role: "heading", "aria-level": "3" }, null, [g.title, n],
          () => [mk("span", { class: "sd-group-title" }, g.title), mk("span", { class: "sd-group-n" }, String(n))]),
        ...entries.flatMap((e) => ("item" in e ? teamEl(e.item) : [rowEl(e.row)])),
        ...(toggle ? [toggle] : []),
      ];
    }), ...feet, ...(startedEl ? [startedEl] : [])]));
    letGoUndrawn();
    const openItem = isTeamItem(st.open) ? all.flatMap((g) => g.items).find((x) => x.id === st.open) : null;
    const openRow = st.open && !openItem ? [...io.rows(), ...io.own()].find((r) => r.id === st.open) : null;
    ui.threadsWords.replaceChildren(openItem ? openItem.name : footWords() || (openRow ? wordsOf(openRow, t).name : st.open ? "Agent" : TITLE));
  };

  /**
   * The list's foot row (proposal_ux §4.7): whom the main agent may ask, with the menu that changes it for this chat —
   * drawn again only when what it says moves, so an open menu's anchor stays —, and under it, while the chat's own
   * Parallelize tasks is on (the card's Always accept in this chat), that row with its way back.
   */
  const paintFootRows = () => {
    const a = io.mayAsk?.() || null;
    const par = a ? io.chatParallel?.() || null : null;
    // The chat in the key: a row drawn for one chat never stands, with its writes, in another's (the review of 9355b6724).
    const key = JSON.stringify(a && [chat?.chainId || null, a.tags, a.sub, a.own, a.off, a.cards.map((c) => [c.tag, c.name]), !!par]);
    if (key === ui.footKey) return;
    ui.footKey = key;
    ui.footRows.classList.toggle("hidden", !a);
    keepingFocus(ui.footRows, () => ui.footRows.replaceChildren(...(a ? [group(mk, mayAskRow(mk, a, openMenu), par ? chatParallelRow(mk, par) : null)] : [])));
  };

  /**
   * The seat under the list (U12-D5; the owner's 10-25), drawn again only when it changes: its chip, whose list it is —
   * with Use the default where it is the chat's own — and how many of this chat's agents are at work on it, with its
   * meter where its models have a limit. No session, no seat.
   */
  const paintSeats = () => {
    paintFootRows();
    // Who runs on what, while the sheet shows: made once the open chat's settings are read — its io reads the open chat
    // at each call —, unfolded, as it is what the sheet is for. Closed, it builds nothing.
    const r = ui.sheet ? io.whoRuns?.() || null : null;
    if (r && !ui.runs) {
      ui.runs = (o.runsOn || createRunsOn)(r, { h: mk, poolChip, open: true });
      ui.runsSlot.replaceChildren(ui.runs.el);
    }
    ui.runsSlot.classList.toggle("hidden", !r);
    if (r) ui.runs?.paint();
    const p = io.pool();
    const any = !!p || !ui.footRows.classList.contains("hidden");
    ui.seats.classList.toggle("hidden", !any);
    // No session, nothing to set: no gear.
    const own = any && !!io.agentsOwn?.();
    for (const g of [ui.gear, ui.barGear]) {
      g.classList.toggle("hidden", !any);
      g.classList.toggle("is-own", own);
      g.setAttribute("title", own ? `${GEAR_TIP}. Some are this chat's own` : GEAR_TIP);
    }
    ui.gearReset.classList.toggle("hidden", !own || !io.resetAgents);
    if (!any && ui.sheet) ui.sheet.close();
    ui.listFoot.classList.toggle("hidden", !p);
    if (!p) return;
    const f = io.facts();
    const metaName = p.meta?.name || "";
    const key = JSON.stringify([p.rows ?? null, p.source, p.main, metaName, f.seats ?? null]);
    if (key === ui.seatsKey) return;
    ui.seatsKey = key;
    const from = seatsFrom(p.source, metaName);
    const backTip = metaName ? `Drop this chat's all-workers override: ${metaName}'s worker settings hold again` : SEATS_BACK;
    drawIn(ui.seatBack, from.own
      ? [mk("button", { class: "inst-link sd-seat-default", type: "button", title: backTip, onclick: () => io.setPool(null) }, "Use the default")]
      : []);
    drawIn(ui.seatFrom, [from.lead, from.tail].filter((x) => x !== ""));
    const line = seatsLine(f.seats);
    const share = Math.round((line?.share || 0) * 100);
    ui.seatCount.replaceChildren(line?.words || "");
    ui.seatMeter.classList.toggle("hidden", line?.share == null);
    ui.seatMeter.classList.toggle("is-full", !!line?.full);
    ui.seatFill.setAttribute("style", `width:${share}%`);
    ui.seatMeter.setAttribute("aria-valuenow", String(share));
    ui.pool.paint();
    const foot = seatsFoot(p, f.seats);
    if (!foot) return;
    ui.listFoot.setAttribute("title", `${foot.title}. ${GEAR_TITLE} sets it`);
    ui.footMarks.replaceChildren(...foot.makers.map((m) => makerMark(mk, m, { small: true, tip: false })));
    ui.footWhose.replaceChildren(foot.whose);
    ui.footMeter.classList.toggle("hidden", foot.share == null);
    ui.footMeter.classList.toggle("is-full", foot.full);
    ui.footFill.setAttribute("style", `width:${Math.round((foot.share || 0) * 100)}%`);
    ui.footCount.replaceChildren(foot.count);
  };

  const letGo = () => {
    questionShown = "";
    shown?.conv.close();
    shown = null;
  };

  /**
   * A thread's part: one of a coding agent's own is read from its turn's run, and has no box; any other is the
   * conversation Filament holds.
   * @param {string} chain @param {string} id
   * @returns {Pick<Shown, "conv" | "followUp">}
   */
  const threadOf = (chain, id) => {
    if (guestOf(id)) return { conv: guest({ id, toast: io.toast }), followUp: null };
    const conv = conversation({ chainId: chain, id, toast: io.toast, main: io.mainDoor, held: io.held, onAskSelf: (tag) => fresh(tag) });
    return { conv, followUp: () => conv.focusFollowUp() };
  };

  /**
   * A finished agent's thread in sight, here or in front beside the chat: its answer opened, so its row's dot goes and
   * the tab counts it no more, and its cards in the chat leave it (app.js `cardClosed.openedThread`). Told at each paint
   * it is in sight: a card leaves once, so a card brought back stays.
   * @param {{ opened: Set<string> }} watch @param {import("../lib/subagents.js").SubagentRow} row
   */
  const openedNow = (watch, row) => {
    watch.opened.add(answerKey(row));
    io.opened?.(row);
  };

  /** The open thread's part, mounted once for it; the flows' pane for a flow's row; the new thread's pane otherwise. */
  const paintThread = () => {
    const st = stateOf(chat);
    const chain = io.chainId();
    const team = isTeamItem(st.open) && !!io.teams;
    ui.teamBox.classList.toggle("hidden", !team);
    if (team && io.teams) {
      ui.freshEl.classList.add("hidden");
      ui.threadEl.classList.add("hidden");
      letGo();
      if (!ui.teamIn) {
        ui.teamBox.replaceChildren(io.teams.el);
        ui.teamIn = true;
      }
      io.teams.paint(chat, st.open);
      return;
    }
    const isNew = st.open === NEW;
    ui.freshEl.classList.toggle("hidden", !isNew);
    ui.threadEl.classList.toggle("hidden", isNew);
    if (isNew) {
      letGo();
      return paintFresh();
    }
    const q = st.questions?.find((item) => item.id === st.open);
    if (q) {
      if (q.unread) {
        q.unread = false;
        io.questionsChanged?.();
      }
      const key = q.id + (q.answer ? " done" : "");
      if (questionShown === key) return;
      letGo();
      holding = false;
      questionShown = key;
      const a = q.answer;
      const usage = a?.usage;
      const facts = a ? [a.upstream, a.model, a.effort].filter(Boolean).join(" · ") : "Asking…";
      ui.threadHead.replaceChildren(mk("div", { class: "sd-btw-head", role: "status" }, "Side question · " + facts),
        ...(a ? [] : [mk("button", { class: "inst-btn", type: "button", onclick: () => q.stop?.abort() }, "Stop")]));
      ui.scroll.replaceChildren(mk("div", { class: "sd-btw" },
        mk("div", { class: "sd-btw-question" }, q.question),
        a ? mk("div", { class: "sd-btw-answer" }, a.text) : null,
        usage ? mk("div", { class: "sd-btw-usage" }, [
          `${fmt.k(usage.input)} in`, `${fmt.k(usage.output)} out`, usage.cacheRead > 0 && `${fmt.k(usage.cacheRead)} read from cache`,
          usage.cacheWrite > 0 && `${fmt.k(usage.cacheWrite)} written to cache`,
        ].filter(Boolean).join(" · ")) : null));
      ui.scroll.scrollTop = 0;
      ui.footSlot.replaceChildren();
      ui.asks.classList.add("hidden");
      ui.asks.replaceChildren();
      return;
    }
    // The agents' list not the chat's yet — the chat still opening, or the list still the chat left's (app.js
    // `selectChat` draws the views before `refreshStatus` gives the list the chat's chain) —: no thread of Filament's is
    // made, which would read its agent under another chain and say it gone (a Now row's open). It says Loading, as a
    // thread's own first state does, and the list's change paints it once the chain lands. A coding agent's own needs none.
    const own = String(chat?.chainId || "");
    if ((!own || chain !== own) && !guestOf(st.open)) {
      letGo();
      if (!holding) {
        ui.threadHead.replaceChildren();
        ui.scroll.replaceChildren(mk("div", { class: "sav-loading gradient" }, "Loading"));
        ui.footSlot.replaceChildren();
        ui.asks.classList.add("hidden");
        ui.asks.replaceChildren();
        holding = true;
      }
      return;
    }
    if (!shown || shown.id !== st.open || shown.chain !== chain) {
      letGo();
      holding = false;
      const { conv, followUp } = threadOf(chain, st.open);
      ui.threadHead.replaceChildren(conv.head, ui.besideBtn);
      ui.scroll.replaceChildren(conv.body);
      ui.footSlot.replaceChildren(conv.foot);
      // Its strip is painted whole at its first paint, even when it shows none: the strip of the thread shown before
      // — a failed one's Retry… — never stands over it (HarnessV4_AgentTools_Plan AT-D10).
      shown = { id: st.open, chain, conv, followUp, askKey: null };
      conv.mount(ui.scroll);
    }
    // A call of its agent that waits for you is answered here: the dock, which asks elsewhere, is not in this tab.
    const row = io.rows().find((r) => r.id === st.open) || null;
    const asking = row?.status === "running" ? yourAsk(row.progress) : null;
    const failed = !asking && row && (row.status === "failed" || row.status === "aborted") ? row : null;
    const key = asking ? answersKey(asking) : failed ? `failed:${failed.id}:${failed.exchanges.length}` : "";
    if (key !== shown.askKey) {
      shown.askKey = key;
      ui.asks.classList.toggle("hidden", !asking && !failed);
      if (failed) {
        ui.asks.replaceChildren(retryStrip(mk, failed, { onRetry: () => retry(failed) }));
      } else if (!asking || !row) ui.asks.replaceChildren();
      else ui.asks.replaceChildren(workerAskBlock(mk, { id: row.id, name: row.card?.name || "It", asking, answer: io.answer, always: io.always, ...(o.place ? { place: o.place } : {}) }));
    }
    if (row && row.status !== "running") openedNow(st.watch, row);
    // Opened here, where its Retry is, a failure is seen: Now's row for it goes (lib/failures-seen.js).
    if (failed) markFailureSeen(failed);
  };

  function paint(/** @type {any} */ c) {
    // The gear's sheet is the chat's it opened on: another chat shown closes it, which would write to that one.
    if (ui?.sheet && String(c?.chainId || "") !== ui.sheetFor) ui.sheet.close();
    chat = c;
    if (!chat?.chainId) return;
    if (!ui) build();
    const st = stateOf(chat);
    // A team's pane an older chat kept, or an address named (Teams became orchestrators: the plan's p8), is the new
    // thread's, in List and in Tiles: the flows' rows alone are the part's.
    if (isTeamItem(st.open) && st.open !== FLOW_HOME && st.open !== WORK_ITEM && flowOfItem(st.open) === null) st.open = NEW;
    watchRows(io.rows(), st.watch);
    paintSeats();
    paintMode();
    paintList();
  }

  /** Threads or Watch all: the one shown painted, the other let go. */
  function paintMode() {
    const st = stateOf(chat);
    const all = st.mode === "watch";
    ui.modes.paint();
    ui.barModes.paint();
    ui.watchLine.classList.toggle("hidden", !all);
    ui.besideBtn.classList.toggle("hidden", all || st.open === NEW || isTeamItem(st.open) || st.questions?.some((q) => q.id === st.open) || !io.openBeside);
    ui.watch.el.classList.toggle("hidden", !all);
    if (all) {
      ui.freshEl.classList.add("hidden");
      ui.threadEl.classList.add("hidden");
      ui.teamBox.classList.add("hidden");
      letGo();
      ui.watch.paint(io.rows(), io.own(), now());
    } else paintThread();
  }

  /** @param {"threads" | "watch"} mode */
  function setMode(mode) {
    if (!chat?.chainId) return;
    const st = stateOf(chat);
    if (st.mode === mode) return;
    st.mode = mode;
    if (ui) paint(chat);
  }

  /** The threads whose Retry is on its way: a second press sends nothing more. @type {Set<string>} */
  const retrying = new Set();
  /**
   * A failed thread asked again (the owner's word of 10-24: Retry goes on with the thread that failed, never a new
   * one): its question once more, on the same agent, as the thread's next exchange — from where its conversation
   * stands.
   * @param {import("../lib/subagents.js").SubagentRow} r
   */
  function retry(r) {
    if (!io.retry || retrying.has(r.id)) return;
    retrying.add(r.id);
    io.retry(r.id).then(
      () => paint(chat),
      (/** @type {any} */ e) => io.toast(String(e?.message || e), "err"),
    ).finally(() => retrying.delete(r.id));
  }

  /** @param {string} id @param {{ followUp?: boolean }} [o2] */
  function open(id, o2 = {}) {
    if (!chat?.chainId) return;
    stateOf(chat).open = id;
    stateOf(chat).mode = "threads";
    if (!ui) return;
    paint(chat);
    if (o2.followUp) shown?.followUp?.();
  }

  /**
   * /btw goes straight to the original chat. Keep answers here for this view's lifetime, outside its worker list.
   * @param {any} c  the chat the words were typed in
   * @param {string} question
   * @param {any[]} [files]  what was attached: pictures go as pictures, any other file as its text
   * @param {() => void} [show]  open the tab once, while the request is pending
   * @returns {Promise<string | null>}  why it cannot start or got no answer (`BTW_STOPPED` where the person stopped it),
   *   or null on success
   */
  async function ask(c, question, files = [], show) {
    if (!c?.chainId) return NO_SESSION_YET;
    const pdf = files.find((/** @type {any} */ a) => a.kind === "pdf");
    if (pdf) return pdfRefused(pdf.name);
    const texts = files.filter((/** @type {any} */ a) => a.kind !== "image").map((/** @type {any} */ a) => `\n\nFile: ${a.name}\n\`\`\`\n${a.text}\n\`\`\``).join("");
    const images = files.filter((/** @type {any} */ a) => a.kind === "image").map((/** @type {any} */ a) => ({ name: String(a.name || "picture"), mediaType: String(a.type || "image/png"), data: a.data }));
    const chain = c.chainId;
    const st = stateOf(c);
    const before = { open: st.open, mode: st.mode };
    const stop = new AbortController();
    /** @type {SideQuestion} */
    const q = { id: `btw:${++questionNumber}`, question, stop, answer: null };
    (st.questions ||= []).unshift(q);
    st.open = q.id;
    st.mode = "threads";
    show?.();
    if (ui && chat === c) paint(c);
    try {
      const answer = await io.btw(chain, { prompt: `${question}${texts}`, ...(images.length ? { images } : {}) }, stop.signal);
      if (stop.signal.aborted) return BTW_STOPPED;
      if (!answer?.text?.trim()) return "No answer arrived for the side question.";
      q.answer = answer;
      q.unread = true;
      return null;
    } catch (e) {
      if (stop.signal.aborted) return BTW_STOPPED;
      throw e;
    } finally {
      q.stop = null;
      if (!q.answer) {
        st.questions = st.questions.filter((a) => a !== q);
        if (st.open === q.id) {
          st.open = before.open.startsWith("btw:") && !st.questions.some((a) => a.id === before.open) ? NEW : before.open;
          st.mode = before.mode;
        }
      }
      if (ui && chat === c && chain === c.chainId) paint(c);
      if (q.unread) io.questionsChanged?.();
    }
  }

  /** The new thread's box; with a `tag`, it begins on that card. @param {string} [tag] */
  function fresh(tag) {
    if (!chat?.chainId) return;
    const st = stateOf(chat);
    st.open = NEW;
    st.mode = "threads";
    if (tag) st.draft = draftOn(null, tag);
    if (!ui) return;
    paint(chat);
    ui.task.focus?.();
  }

  /**
   * A new thread on a start, its tile chosen — Catch me up's, from the quiet line over the chat's box and the command
   * center: its question stands in the box, and nothing goes until Send. Before the starts are read, it is chosen once
   * they are.
   * @param {string} start
   */
  function begin(start) {
    if (!chat?.chainId) return;
    const st = stateOf(chat);
    st.open = NEW;
    st.mode = "threads";
    st.begin = start;
    if (!ui) return;
    paint(chat);
    ui.task.focus?.();
  }

  return {
    el,
    paint,
    open,
    fresh,
    begin,
    ask,
    workerEnded,
    refreshWorker,
    /** Open this chat's Agents in this chat gear sheet (e.g. from the model picker's Workers… button). */
    openGear() {
      if (!chat?.chainId) return;
      if (!ui) build();
      openGear();
    },
    /** What the tab says while another view shows; an answer shown beside the chat is opened too. @param {any} c */
    badge(c) {
      if (!c?.chainId) return null;
      const st = stateOf(c);
      const rows = io.rows();
      watchRows(rows, st.watch);
      for (const id of io.beside()) {
        const there = rows.find((r) => r.id === id);
        if (there && there.status !== "running") openedNow(st.watch, there);
      }
      return sideBadge(rows, st.watch, st.questions?.filter((q) => q.unread).length);
    },
    /**
     * An answer seen in the chat, its thread never opened: its card there hidden (the owner's of 11-01). Opened, as its
     * thread's showing makes it — its row's dot goes, and the tab counts it no more.
     * @param {any} c @param {string} id @param {number} exchange
     */
    seen(c, id, exchange) {
      if (c?.chainId) stateOf(c).watch.opened.add(exchangeKey(id, exchange));
    },
    /** What the pane shows for a chat: a thread's id, a flow's row's, or "" for the new thread. @param {any} c */
    pane: (c) => (c?.chainId ? stateOf(c).open : ""),
    /** A chat's pane aimed at a row before the tab shows: it paints there when it does. @param {any} c @param {string} id */
    aim(c, id) {
      if (!c?.chainId) return;
      stateOf(c).open = id;
      stateOf(c).mode = "threads";
    },
    /** The view left the screen: the thread it followed is let go, and drawn again when it comes back; the gear's sheet closes. */
    close() {
      ui?.sheet?.close();
      letGo();
      if (boxFor && ui) stateOf(boxFor).files = ui.atts.list();
      boxFor = null;
      chat = null;
    },
  };
}
