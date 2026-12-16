// @ts-check
// The frame's header (proposal_ux §3.3, §4.2). On the left, the crumb: the project — the folder chip (its leaf, a
// worktree's mark, a hover card with the path and the place) › the chat's title,
// whose press opens the chat menu (pin, rename, archive, copy, reload, move to a worktree, fork) and whose double-click
// renames. The header reads where the chat works, and makes the one place chip — where the chat works, or where its agent
// works now while that is elsewhere; its card says the rest: the chat's folder and branch, where the agent is now, the
// other places its agents wrote in, Open Changes and Move to a worktree… — and that place's `+N −N`, all its branch
// holds that its base lacks, a press opening Changes; the two stand under the message box (`place`, the app mounts them:
// in the header they were easy to miss, the owner's of 10-30). The view tabs in the middle. On the right, over the
// panes: a running flow's line (views/flow.js), the pane buttons and the Layout button (the app mounts them:
// panes/pane-buttons.js), Open in — a menu of the editors (URL schemes, remembered) and the system's file manager — and
// Help (local docs). The status capsule stands under the message box (composer.js).
import { h, setHtml } from "../lib/dom.js";
import { api, apiShared, remotePage } from "./lib/api.js";
import { ICONS, icon } from "./lib/icons.js";
import { aheadWords, baseWords, branchWords, pathLike, placeName, uncommittedWords, worktreeWords } from "./lib/labels.js";
import { menu, popover, tooltip, diffCount, closeOverlaysFor } from "./lib/ui.js";
import { copyText } from "./lib/clipboard.js";
import { routeFor } from "./lib/router.js";
import { WORDS } from "./lib/words.js";
import { chooseEditor, chosenEditor, editorsHere, fileManagerName, openInEditor } from "./lib/editors.js";
import { HOST } from "./lib/host-profile.js";
import { gitMovedFor } from "./lib/git-moved.js";
import { machineChip } from "./lib/machine-chip.js";
import { makerMark } from "./lib/makers.js";
import { THREAD_TAG } from "./lib/thread-head.js";
import { openChatThere, opensThere } from "./lib/chat-open.js";
import { archiveChat } from "./archive-chat.js";
import { gaugeSvg, stateColor } from "./widgets/kit.js";

/** A mouse's single press on the title waits this long for a second one, which renames instead of opening the menu. */
const DOUBLE_PRESS_MS = 240;

/**
 * @param {{ onFork: () => void, onReload: () => void, onRenamed: (title: string) => void, onArchived: () => void,
 *   onToast: (msg: string, kind?: string) => void, getChat: () => any, onOpenChanges?: () => void, onPlace?: () => void,
 *   onMove?: () => void, closedCards?: () => number, onShowClosedCards?: () => void, platform?: () => string,
 *   onOpenFolder?: (path: string) => void, onWelcome?: () => void, viewOnly?: () => boolean,
 *   watchable?: () => true | "project" | "make" | "deleted", onWatch?: () => void, onRunModel?: () => void,
 *   onRunAccount?: () => void, threadsListed?: () => boolean, onShowThreads?: () => void,
 *   onBack?: () => void, onMore?: (anchor: HTMLElement) => void }} cb
 *   `onBack`, `onMore`: a narrow page's ← and ⋮ (shell.js width class), the page back a step and its views and panes;
 *   `onRunModel`, `onRunAccount`: a thread's model pill and account pill pressed, which open the box's own model picker
 *   and Account instrument; `threadsListed`: whether the Threads pane lists a thread of the chat shown, which the linked
 *   chats' chip's Show in the Threads pane opens (`onShowThreads`);
 *   `onOpenChanges`: the `+N −N`'s press and the place card's Open Changes; `onPlace`: where the chat shown works was
 *   read (`placeOf`); `onMove`: Move to a worktree…, the chat menu's and the place card's; `closedCards`: how many of
 *   the chat's agent cards the person hid, which `onShowClosedCards` brings back (E37); `platform`: the system Filament
 *   runs on, as `/api/state` says it, which names the file manager; `onOpenFolder`: the Open in menu's file manager item;
 *   `viewOnly`: the page is a view-only device's, whose chat menu copies and reloads alone; `watchable`: true where
 *   the chat shown is of a project that has a Space, which a watcher of it would live in; "make" where its project has
 *   none yet, which the press makes (by need, 11-12); "deleted" where its project's deleted Space waits, and "project"
 *   where the chat is of no project, neither of which the press can help; `onWatch`: Watch this chat…, the chat menu's
 */
export function createHeader(cb) {
  let chat = null;

  // --- the crumb: the project's folder chip and its hover card ---
  // Folder selection publishes to subscribers without making the breadcrumb a text field.
  const folderIn = Object.assign(new EventTarget(), { value: "" });
  const folderLeaf = h("span", { id: "folder-leaf", class: "ws-leaf" }, "No Project");
  const folderIc = h("span", { class: "ws-chip-ic", html: icon("folder") });
  const chip = h("span", { class: "ws-chip" }, folderIc, folderLeaf);
  /** @type {any} */
  let hoverCard = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let hoverTimer;
  const hideCard = () => {
    clearTimeout(hoverTimer);
    if (hoverCard) { hoverCard.close(); hoverCard = null; }
  };
  chip.addEventListener("pointerenter", () => {
    if (hoverCard) return;
    hoverTimer = setTimeout(async () => {
      const cwd = folderIn.value.trim();
      if (!cwd) return;
      const body = h("div", { class: "ws-card" }, h("div", { class: "ws-path" }, cwd));
      const card = (hoverCard = popover(chip, body, { side: "bottom", align: "start" }));
      const p = await refreshGit();
      if (hoverCard === card && p) body.append(placeRows(p, cwd, false));
    }, 300);
  });
  chip.addEventListener("pointerleave", hideCard);

  // --- the title: a press opens the chat menu, a double-click renames ---
  const titleEl = h("span", { id: "chat-title", class: "c-title" }, WORDS.newChat);
  const titleChev = h("span", { class: "c-title-chev", "aria-hidden": "true", html: icon("chevronDown") });
  const titleBtn = h("span", { class: "c-title-btn", role: "button", tabindex: "0", "aria-haspopup": "menu", "aria-label": "Chat menu" }, titleEl, titleChev);
  // A name cut at the header's width is said whole on the hover, before what a press does.
  tooltip(titleBtn, { title: () => (titleEl.scrollWidth > titleEl.clientWidth ? `${titleEl.textContent} · Chat menu — double-click to rename` : "Chat menu — double-click to rename") });
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let pressTimer;
  /** The chat menu as last opened: while it shows, a press on the name closes it. @type {{ el: HTMLElement } | null} */
  let titleMenu = null;
  titleBtn.addEventListener("click", (e) => {
    clearTimeout(pressTimer);
    if (e.detail > 1) return; // a double-click's second press: the rename's
    // The chevron, a key, and a press while the menu shows (it closes) act at once; a mouse's press on the name waits
    // out a double-click.
    if (e.detail === 1 && !titleChev.contains(/** @type {Node} */ (e.target)) && !titleMenu?.el.isConnected) pressTimer = setTimeout(chatMenu, DOUBLE_PRESS_MS);
    else chatMenu();
  });
  titleBtn.addEventListener("dblclick", () => {
    clearTimeout(pressTimer);
    rename();
  });
  titleBtn.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    chatMenu();
  });
  let editing = false;
  function rename() {
    // A double press on the title renames — never on a view-only device's page.
    if (editing || !chat?.chainId || cb.viewOnly?.()) return;
    editing = true;
    const input = h("input", { class: "c-title-edit zc-input", type: "text", value: chatTitleText(), placeholder: "the chat's name" });
    titleBtn.replaceWith(input);
    input.focus();
    input.select();
    let finished = false; // Chrome fires blur inside replaceWith while the input is focused — one done only
    /** @param {boolean} commit */
    const done = async (commit) => {
      if (finished) return;
      finished = true;
      const title = input.value.trim();
      editing = false;
      input.replaceWith(titleBtn);
      if (!commit || !title || title === chatTitleText()) return;
      try {
        await api(`/sessions/${encodeURIComponent(chat.chainId)}/settings`, { method: "PATCH", body: { patch: { display: { title } } } });
        cb.onRenamed(title);
      } catch (e) {
        cb.onToast(String(/** @type {any} */ (e)?.message || e), "err");
      }
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); done(true); }
      else if (e.key === "Escape") { e.preventDefault(); done(false); }
    });
    input.addEventListener("blur", () => done(true));
  }
  function chatTitleText() {
    return titleEl.textContent || "";
  }

  // --- the chat menu (proposal_ux V7: the chat's actions on its name) ---
  function chatMenu() {
    const c = chat;
    const has = !!c?.chainId;
    const isPinned = !!c?.pinned;
    const copies = [
      { label: "Copy path", icon: "copy", onClick: () => copyFolder() },
      { label: WORDS.copyChatPath, icon: "copy", disabled: !has, onClick: () => void copyText(`${location.origin}${location.pathname}${routeFor("task", { id: c.chainId })}`, { what: "the chat path" }) },
      { label: "Copy session ID", icon: "copy", disabled: !has, onClick: () => void copyText(c.chainId, { what: "the session ID" }) },
    ];
    const reload = { label: "Reload session", icon: "refreshCw", disabled: !has, onClick: () => cb.onReload() };
    // A view-only device's page writes nothing: no Pin, Rename, Archive, Move or Fork there.
    if (cb.viewOnly?.()) {
      titleMenu = menu([...copies, { type: "separator" }, reload], { anchor: titleBtn, side: "bottom", align: "start" });
      return;
    }
    titleMenu = menu([
      { label: isPinned ? "Unpin" : "Pin", icon: "pin", disabled: !has, onClick: () => { if (c === chat) void togglePinned(!isPinned); } },
      { label: "Rename", icon: "pencil", disabled: !has, onClick: () => rename() },
      { label: "Archive", icon: "archive", disabled: !has, onClick: () => archive() },
      { type: "separator" },
      ...copies,
      { type: "separator" },
      reload,
      moveItem(c),
      { label: "Fork…", icon: "trending", disabled: !has, desc: "a second chat from a turn; this one stays", onClick: () => cb.onFork() },
      watchItem(c),
      ...closedItem(),
    ], { anchor: titleBtn, side: "bottom", align: "start" });
  }
  /** The agents' cards hidden in this chat, back on it (E37): there only while some are hidden. */
  function closedItem() {
    const n = chat?.chainId ? cb.closedCards?.() ?? 0 : 0;
    return n && cb.onShowClosedCards
      ? [{ type: "separator" }, { label: `Show ${n} hidden agent card${n === 1 ? "" : "s"}`, icon: "eye", desc: "the cards you hid come back where they were", onClick: () => cb.onShowClosedCards?.() }]
      : [];
  }
  /** Move to a worktree…: the chat menu's and the place card's. @param {any} c */
  const moveItem = (c) => ({
    label: "Move to a worktree…", icon: "gitFork", disabled: !c?.chainId || !!c?.live || !cb.onMove,
    desc: c?.live ? "not while a turn runs" : "this chat and its own uncommitted files", onClick: () => cb.onMove?.(),
  });
  /**
   * Watch this chat…: the ask for a watcher of it put in its box, for the person to send — the chat's own agent
   * proposes the watcher, which lives in its project's Space. Its agent is given the space tool only where there is
   * one, so in a project with none yet the press makes it first, and says so (by need, 11-12). A chat of no project
   * says why not, and so does one whose project's deleted Space waits: a Space made then would stand in Bring back's
   * way. @param {any} c
   */
  const watchItem = (c) => {
    const can = cb.watchable?.() || "project";
    return {
      label: "Watch this chat…", icon: "eye", disabled: !c?.chainId || (can !== true && can !== "make") || !cb.onWatch,
      desc: !c?.chainId ? ""
        : can === true ? "the ask in the box, for you to send: its agent proposes the watcher, and you switch it on from its card under the call"
        : can === "make" ? "the ask in the box, for you to send: its agent proposes the watcher, and you switch it on from its card under the call. This makes the project's Space, where a watcher lives"
        : can === "deleted" ? "once this project's deleted Space is back, or a new one made (the project's ⋯ in the left bar): a watcher lives in one"
        : "not here: this chat is of no project, and a watcher lives in a project's Space",
      onClick: () => cb.onWatch?.(),
    };
  };
  /**
   * Pin or unpin the chat: `wanted`, what the press asked for — what the menu offered, else the opposite of what the
   * page shows —, sent as it is, and the chat drawn as the server's answer has it (X10: a press read against a state
   * that had moved wrote nothing, and the page said Pinned all the same). @param {boolean} [wanted]
   */
  async function togglePinned(wanted = !chat?.pinned) {
    if (!chat?.chainId || cb.viewOnly?.()) return;
    const selected = chat;
    const id = selected.chainId;
    try {
      const r = await api(`/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { display: { pinned: wanted } } } });
      const pinned = r?.flat?.["display.pinned"] === true;
      if (selected.chainId === id) {
        selected.pinned = pinned;
        selected.pinChangedAt = Date.now();
      }
      cb.onToast(pinned ? "Pinned" : "Unpinned");
    } catch (e) {
      cb.onToast(String(/** @type {any} */ (e)?.message || e), "err");
    }
  }

  /** Archive, asking first where the chat has threads whether they go with it (archive-chat.js). */
  async function archive() {
    if (!chat?.chainId) return;
    if (await archiveChat({ id: String(chat.chainId), name: chatTitleText() }, (text, kind) => cb.onToast(text, kind))) cb.onArchived();
  }

  // --- the place chip (proposal_ux M2: one chip for the branch, "now in" and "also") ---
  const placeIc = h("span", { class: "place-ic", html: icon("gitBranch") });
  const placeName_ = h("span", { class: "place-name" });
  const placeAhead = h("span", { class: "place-ahead" });
  const placeMore = h("span", { class: "place-more" });
  const placeChip = h("button", { class: "place-chip hidden", type: "button", "aria-haspopup": "dialog" }, placeIc, placeName_, placeAhead, placeMore);
  tooltip(placeChip, { title: () => placeTip() });
  /** @type {any} */
  let placeCard = null;
  placeChip.addEventListener("click", (e) => {
    e.stopPropagation();
    openPlaceCard();
  });

  /** Where the agent works now, as its running turn's newest `place` says. @type {{ place: string, home: boolean } | null} */
  let nowAt = null;
  /** Each place's `/git/place` answer, read once while the chat is shown: its branch and whether it is a worktree. @type {Map<string, Promise<any>>} */
  const nowReads = new Map();
  const nowRead = () => {
    const at = nowAt?.place;
    if (!at) return Promise.resolve(null);
    let p = nowReads.get(at);
    if (!p) nowReads.set(at, (p = api(`/git/place?cwd=${encodeURIComponent(at)}`).catch(() => null)));
    return p;
  };
  /** One place, however its slashes and case are spelled. @param {string} p */
  const placeKey = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  /** Where the agent works now, while that is not the chat's folder. */
  const away = () => (nowAt && !nowAt.home ? nowAt.place : null);
  /** The other places the chat shown's agents wrote in, the one the agent works in now left out (the chip names it). */
  const alsoNow = () => {
    const a = away();
    const p = drawn && drawn.chat === chat ? drawn.p : null;
    return (p?.also || []).filter((/** @type {any} */ x) => !a || placeKey(x.place || x.cwd) !== placeKey(a));
  };
  /** The chip's words on hover: the branch whole, which a long name's chip cuts short. */
  const placeTip = () => {
    const a = away();
    const n = alsoNow().length;
    const more = n ? ` · also wrote in ${n} other folder${n === 1 ? "" : "s"}` : "";
    const named = placeName_.textContent && placeName_.textContent !== "also" ? `: ${placeName_.textContent}` : "";
    return a ? `The agent works in ${placeName(a)} now${more}` : `Where this chat works${named}${more}`;
  };

  /**
   * The chip: while the agent works outside the chat's folder, that place (live, its branch once read); else the
   * folder's branch and how far from its base. "+N": the other places its agents wrote in. Hidden with nothing to say.
   */
  function drawPlaceChip() {
    const p = drawn && drawn.chat === chat ? drawn.p : null;
    const a = away();
    const n = alsoNow().length;
    const home = p?.ok ? branchWords(p) : "";
    placeChip.classList.toggle("hidden", !a && !home && !n);
    placeChip.classList.toggle("away", !!a);
    placeMore.textContent = n ? `+${n}` : "";
    if (a) {
      setHtml(placeIc, icon("folder"));
      placeName_.textContent = placeName(a);
      placeAhead.textContent = "";
      drawStats(null);
      const read = nowRead();
      void read.then((q) => {
        // A read the feed's word put aside (`gitMoved`) lands after the one asked in its place: only the newest draws.
        if (away() !== a || nowReads.get(a) !== read || !q?.ok) return;
        setHtml(placeIc, icon(q.worktree ? "gitFork" : "folder"));
        if (branchWords(q)) placeName_.textContent = branchWords(q);
        drawStats(q);
      });
      return;
    }
    setHtml(placeIc, icon(p?.ok && p.worktree ? "gitFork" : "gitBranch"));
    placeName_.textContent = home || (n ? "also" : "");
    placeAhead.textContent = p?.ok ? aheadWords(p) : "";
    drawStats(p);
  }

  /** The card: the chat's folder and branch, where the agent works now, the other places, and what to do from here. */
  async function openPlaceCard() {
    hideCard();
    const cwd = chat?.cwd || folderIn.value.trim();
    const body = h("div", { class: "ws-card place-card" });
    // Above the chip, from its left edge: it stands under the message box, near the window's foot.
    const card = (placeCard = popover(placeChip, body, { side: "top", align: "start", width: 320, label: "Where this chat works", onClose: () => { if (placeCard === card) placeCard = null; } }));
    /** @param {string} words @param {...any} kids */
    const section = (words, ...kids) => h("div", { class: "place-sec" }, h("div", { class: "place-sec-label" }, words), ...kids);
    const [p, q] = await Promise.all([refreshGit(), away() ? nowRead() : Promise.resolve(null)]);
    if (placeCard !== card) return;
    const a = away();
    const also = alsoNow();
    const m = moveItem(chat);
    const move = h("button", { class: "sm ghost", type: "button", "data-writes": "", title: m.desc, onclick: () => { card.close(); m.onClick(); } }, h("span", { html: icon("gitFork") }), m.label);
    if (m.disabled) move.setAttribute("disabled", "");
    /** @type {HTMLElement[]} */
    const parts = [section("Works in", h("div", { class: "ws-path" }, cwd || "no folder yet"), p ? placeRows(p, cwd, false) : null)];
    if (a) parts.push(section("Now in", q ? placeRows(q, cwd, true) : h("div", { class: "ws-path" }, h("b", {}, placeName(a)), h("span", { class: "ws-sub" }, pathLike(a, cwd)))));
    if (also.length) parts.push(section("Also wrote in", ...also.map((/** @type {any} */ x) => placeRows(x, cwd, true))));
    parts.push(h("div", { class: "place-acts" },
      h("button", { class: "sm ghost", type: "button", onclick: () => { card.close(); cb.onOpenChanges?.(); } }, h("span", { html: icon("fileDiff") }), "Open Changes"),
      move));
    body.replaceChildren(...parts);
    card.place?.();
  }

  /**
   * Where the agent works now, from its running turn (the aligned run's `place`); null when no turn runs or it has
   * worked in the chat's folder alone. Drawn when it moves.
   * @param {{ place: string, home: boolean } | null} now
   */
  function setNow(now) {
    const next = now?.place ? { place: String(now.place), home: now.home === true } : null;
    if (next?.place === nowAt?.place && next?.home === nowAt?.home) return;
    nowAt = next;
    drawPlaceChip();
  }

  // --- the place's `+N −N`: all its branch holds that its base lacks, committed or not, not one turn's (the owner's of
  // 11-08: "it should not show this per turn changes but as a whole changes in current working branch"); on its base,
  // what is uncommitted. A press opens Changes ---
  const stats = diffCount({});
  const statsBtn = h("button", { class: "c-diff", type: "button", onclick: () => cb.onOpenChanges?.() }, stats.el);
  /** The place the count is of, as last drawn: its `/git/place` answer. @type {any} */
  let statsOf = null;
  tooltip(statsBtn, { title: () => statsTip(statsOf) });
  /** The count's words on hover. @param {any} p */
  const statsTip = (p) => {
    const branch = p?.ok ? branchWords(p) : "";
    const files = Number(p?.sinceBase?.files) || 0;
    const n = files ? ` (${files} file${files === 1 ? "" : "s"})` : "";
    // No count read — git could not tell, or the branch shares no commit with its base —: none promised.
    if (!branch || !p.sinceBase) return "Open Changes";
    return p.base && !p.onBase
      ? `All ${branch} holds that ${p.base} lacks, committed or not${n} — open Changes`
      : `What is uncommitted on ${branch}${n} — open Changes`;
  };
  /** The count of a place read whole, or none. @param {any} p */
  function drawStats(p) {
    statsOf = p?.ok ? p : null;
    const s = statsOf?.sinceBase;
    stats.update(Number(s?.added) || 0, Number(s?.removed) || 0);
  }

  // --- Open in: a press opens its menu, never an editor at once (the owner's of 11-01: "this button on top bar should be
  // a dropdown and not open directly into VS code and add a fourth option there as well which would be open in explorer
  // or finder whatever the os platform is") — the editors (URL schemes; the one picked is remembered, and every open
  // button on the page follows it), the folder in the system's file manager, its path copied. On another machine's page
  // (the owner's remote Filament of 11-06) the editors that open its folder over SSH, none where the rail reached it by no
  // alias, and no file manager: that one would open on its screen. Inside an IDE that opens files (lib/host-profile.js)
  // there is none: the IDE holds the folder already ---
  const editorBtn = h("button", { class: `ghost icon hdr-editor${HOST.has("files") ? " hidden" : ""}`, type: "button", "aria-label": "Open in", "aria-haspopup": "menu", html: ICONS.code });
  tooltip(editorBtn, { title: "Open in…" });
  /** @param {Event} e */
  const openMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const editors = editorsHere();
    menu([
      ...(editors.length
        ? [
          { type: "label", label: "Open in" },
          ...editors.map((ed) => ({
            label: ed.label,
            type: "radio",
            checked: chosenEditor()?.id === ed.id,
            onClick: () => { chooseEditor(ed.id); openEditor(); },
          })),
          { type: "separator" },
        ]
        : []),
      ...(remotePage() ? [] : [{ label: `Open in ${fileManagerName(cb.platform?.())}`, icon: "folderOpen", onClick: () => openFolder() }]),
      { label: "Copy path", icon: "copy", onClick: () => copyFolder() },
    ], { anchor: editorBtn, side: "bottom", align: "end", width: 196 });
  };
  editorBtn.addEventListener("click", openMenu);
  editorBtn.addEventListener("contextmenu", openMenu);
  /** The chat's folder, or the one typed for a chat not started; "" where none is chosen yet. */
  const folderOf = () => chat?.cwd || folderIn.value.trim();
  const noFolder = () => cb.onToast("Choose the project folder first", "err");
  function openEditor() {
    if (!openInEditor(folderOf())) noFolder();
  }
  function openFolder() {
    const cwd = folderOf();
    if (!cwd) return void noFolder();
    cb.onOpenFolder?.(cwd);
  }
  /** Copy path, the chat menu's and this menu's: with no folder chosen, said as the rows beside it say it. */
  function copyFolder() {
    const cwd = folderOf();
    if (!cwd) return void noFolder();
    void copyText(cwd, { what: "the path" });
  }

  // --- Help ---
  const helpBtn = h("button", { class: "ghost icon hdr-help", type: "button", "aria-label": "Help", html: ICONS.circleHelp });
  helpBtn.onclick = (e) => {
    e.stopPropagation();
    menu([
      { label: "Product docs", icon: "fileText", onClick: () => window.open("/ui/index.html#docs", "_blank", "noopener") },
      { label: "Keyboard shortcuts", icon: "circleHelp", onClick: () => { location.hash = routeFor("settings", { section: "shortcuts" }); } },
      ...(cb.onWelcome ? [{ label: "Welcome tour", icon: "sparkles", onClick: () => cb.onWelcome?.() }] : []),
    ], { anchor: helpBtn, side: "bottom", align: "end" });
  };
  tooltip(helpBtn, { title: "Help" });

  // --- a narrow page's (shell.js width class): ← back a page — a pane to its chat, a view to Chat, compact the chat to
  // the chats —, and ⋮, which holds what the wide header shows as tabs and buttons. CSS shows them on a narrow page
  // alone; ← while there is a page to go back to (the root's `can-back`, the app's) ---
  const backBtn = h("button", { class: "ghost icon hdr-back", type: "button", "aria-label": "Back", html: ICONS.arrowLeft, onclick: () => cb.onBack?.() });
  tooltip(backBtn, { title: "Back" });
  const moreBtn = h("button", { class: "ghost icon hdr-more", type: "button", "aria-label": "Views and panes", "aria-haspopup": "menu", html: ICONS.ellipsis });
  moreBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    cb.onMore?.(moreBtn);
  });
  tooltip(moreBtn, { title: "Views and panes" });

  // --- the slots ---
  // A running flow's line (HarnessV4_Flow_Plan §4.8): the app mounts it here.
  const statusSlot = h("span", { class: "hdr-status" });
  // The pane buttons and the Layout button (panes/pane-buttons.js).
  const paneSlot = h("span", { class: "hdr-panes" });
  const layoutSlot = h("span", { class: "hdr-layout" });
  // The machine this page is, left of Changes, once another is kept beside this one (the desktop app's alone).
  const machine = machineChip({ tip: tooltip });
  // The session's view tabs (HarnessV3-Views VW-D1) take the middle; the app mounts them (views/host.js).
  const viewsSlot = h("div", { class: "view-tabs-slot" });

  // Another machine's agents started this chat: their mark, its words in its title (app.js `paintFromAgents`) — the
  // words themselves pushed the chat's name out of a narrow bar's crumb.
  const fromEl = h("span", { class: "c-from hidden", role: "img", html: icon("bot") });
  // A thread, or a chat whose agent started threads (core/threads.js): the linked chats' chip after the views — "Thread
  // of Build the login flow", "2 threads", counting what the Threads pane lists — which opens the way to each: the chat
  // that started this one ("Thread of Build the login flow on MacBook" for one on another machine, opened there), the
  // threads the pane lists, then those of its own that are archived, under their own label
  // (app.js `paintThreads`); and, while the pane lists one, Show in the Threads pane last. A chat whose threads are all
  // archived says nothing of them. In the crumb it cut the chat's name to its first letter, and beside the views, whose
  // box never gives up its width, it did the same: on its own it gives up its words before the title a letter.
  /** @type {import("./lib/threads-pane.js").ChipThreads} */
  let linked = { from: null, started: [], archived: [] };
  const threadWords = h("span", { class: "c-thread-words" });
  const threadEl = h("button", {
    class: "c-thread hidden", type: "button", "aria-haspopup": "menu",
    onclick: (/** @type {MouseEvent} */ e) => {
      e.stopPropagation();
      /** @param {string} id */
      const go = (id) => { location.hash = routeFor("task", { id }); };
      const from = linked.from;
      // Its lead on another machine opens there, where this page has a way (lib/chat-open.js); else it is named alone.
      const fromRow = from?.machine
        ? { label: from.title, icon: "messageCircle", desc: `On ${from.machine.name}`, disabled: !opensThere(from.machine), onClick: () => from.machine && void openChatThere(from.machine, from.id, from.title) }
        : from ? { label: from.title, icon: "messageCircle", onClick: () => go(from.id) } : null;
      menu([
        ...(fromRow ? [{ type: "label", label: "Thread of" }, fromRow] : []),
        ...(linked.from && linked.started.length ? [{ type: "separator" }] : []),
        ...(linked.started.length ? [{ type: "label", label: linked.started.length === 1 ? "Its thread" : "Its threads" }, ...linked.started.map((t) => ({ label: t.title, icon: "messagesSquare", ...(t.of ? { desc: t.of } : {}), onClick: () => go(t.id) }))] : []),
        ...(linked.started.length && linked.archived.length ? [{ type: "separator" }, { type: "label", label: "Archived" }, ...linked.archived.map((t) => ({ label: t.title, icon: "archive", onClick: () => go(t.id) }))] : []),
        ...(linked.started.length && cb.onShowThreads && cb.threadsListed?.() ? [{ type: "separator" }, { label: "Show in the Threads pane", icon: "panelRight", onClick: () => cb.onShowThreads?.() }] : []),
      ], { anchor: threadEl, side: "bottom", align: "start", width: 260 });
    },
  }, h("span", { class: "c-thread-ic", html: ICONS.messagesSquare }), threadWords, h("span", { class: "c-thread-chev", html: ICONS.chevronDown }));
  /** The chats linked to this one, as the sessions list names them and the Threads pane counts them. @param {typeof linked} o */
  const setThreads = (o) => {
    linked = o;
    const n = o.started.length;
    const many = n === 1 ? "1 thread" : `${n} threads`;
    const on = o.from?.machine ? ` on ${o.from.machine.name}` : "";
    const said = [o.from ? `Thread of ${o.from.title}${on}` : "", n ? many : ""].filter(Boolean).join(" · ");
    threadEl.classList.toggle("hidden", !said);
    threadWords.textContent = said;
    const tip = [o.from ? `A thread the agent of “${o.from.title}”${on} started` : "", n ? `${many} under this chat` : ""].filter(Boolean).join("; ");
    // Its name is its words, said while a narrow header hides them too; the tooltip says the rest.
    threadEl.setAttribute("aria-label", said);
    threadEl.title = tip ? `${tip}: open one` : "";
  };
  // A thread's own words (lib/thread-head.js; the owner's design of 12-01, screen 7): its tag after its name; at the
  // header's end the model it runs on and the plan window its account spends; its brief's card's foot — how it asks, its
  // branch, its letters —, which the timeline puts under the brief (`briefFoot`). None of it for a chat that is no thread.
  const threadTag = h("span", { class: "c-thread-tag hidden" }, THREAD_TAG);
  // Each pill pressed opens the box's own control for it (the owner's answer of 12-02): the model picker, the Account
  // instrument.
  const runModel = h("button", { class: "c-run-pill", type: "button", onclick: () => cb.onRunModel?.() });
  const runAccount = h("button", { class: "c-run-pill hidden", type: "button", onclick: () => cb.onRunAccount?.() });
  const runPills = h("span", { class: "c-run hidden" }, runModel, runAccount);
  const briefFoot = h("div", { class: "brief-foot hidden" });
  /** What the thread's parts say now: a paint that changes nothing draws nothing. */
  let headShown = "";
  /** @param {import("./lib/thread-head.js").ThreadHead | null} head */
  const setThreadHead = (head) => {
    const key = head ? JSON.stringify([head.maker.key, head.maker.letter, head.model, head.account, head.asks, head.branch, head.letters, head.there || ""]) : "";
    if (key === headShown) return;
    headShown = key;
    for (const el of [threadTag, briefFoot]) el.classList.toggle("hidden", !head);
    // A thread on another machine's model and account are that machine's: no pill of this page's says them.
    runPills.classList.toggle("hidden", !head || !!head.there);
    if (!head) {
      runModel.replaceChildren();
      runAccount.replaceChildren();
      briefFoot.replaceChildren();
      return;
    }
    runModel.replaceChildren(makerMark(h, head.maker, { tip: false }), h("span", { class: "c-run-words" }, head.model));
    runModel.title = `Runs on ${head.model}: change the model`;
    const a = head.account;
    runAccount.classList.toggle("hidden", !a);
    runAccount.classList.toggle("is-warn", a?.tone === "warn");
    runAccount.classList.toggle("is-error", a?.tone === "error");
    runAccount.replaceChildren(...(a
      ? [h("span", { class: "c-run-gauge", html: gaugeSvg({ width: 16, stroke: 2.5, f: a.share, color: stateColor(a.reads, "var(--color-foreground-subtle)") }) }),
        h("span", { class: "c-run-words" }, [a.name, a.glance].filter(Boolean).join(" · "))]
      : []));
    runAccount.title = a ? `Spends ${a.name}'s plan${a.glance ? `, its fullest window ${a.glance}` : ""}: see or switch the account` : "";
    /** @param {Parameters<typeof icon>[0]} ic @param {string} words */
    const fact = (ic, words) => (words ? [h("span", { class: "brief-fact" }, h("span", { class: "brief-fact-ic", html: icon(ic) }), words)] : []);
    briefFoot.replaceChildren(...fact("monitor", head.there || ""), ...fact("shieldCheck", head.asks), ...fact("gitBranch", head.branch), ...fact("mail", head.letters));
  };
  const crumb = h("div", { class: "c-crumb" }, chip, h("span", { class: "c-sep", "aria-hidden": "true" }, "›"), titleBtn, threadTag, fromEl);
  // The place chip and its branch's count, under the message box: the app mounts them in the composer's strip.
  const place = h("span", { class: "strip-place" }, placeChip, statsBtn);
  // One row (the owner's look at the design pass, 10-24: a row of the title's own left empty room over the tabs).
  const left = h("div", { class: "c-left" }, backBtn, crumb, h("div", { class: "c-mid" }, viewsSlot), threadEl, runPills);
  const el = h("header", { class: "c-bar" },
    left,
    h("div", { class: "c-right" }, statusSlot, h("span", { class: "c-sp" }), machine?.el ?? null, paneSlot, h("span", { class: "c-div", "aria-hidden": "true" }), layoutSlot, editorBtn, helpBtn, moreBtn));

  /**
   * One place's rows in a card: its folder (`named`, for another place), whose worktree it is, its branch and how far
   * from its base, what is uncommitted; or why it could not be read (GWC-55 to GWC-57).
   * @param {any} p  a `/git/place` answer @param {string} like  the chat's folder, for the slashes @param {boolean} named
   */
  const placeRows = (p, like, named) => {
    const where = p.place || p.cwd;
    const row = (/** @type {any[]} */ ...kids) => h("div", { class: "ws-row" }, ...kids);
    return h("div", { class: "ws-place" },
      named ? h("div", { class: "ws-path" }, h("b", {}, placeName(where)), h("span", { class: "ws-sub" }, pathLike(where, like))) : null,
      !p.ok ? row(p.error || "git could not read it") : null,
      p.ok && p.worktree ? row(worktreeWords(p, like)) : null,
      p.ok ? h("div", { class: "ws-branch" },
        h("span", { class: "ws-branch-ic", html: icon("gitBranch") }), branchWords(p),
        aheadWords(p) ? h("span", { class: "ws-ahead" }, aheadWords(p)) : null) : null,
      p.ok ? row(baseWords(p)) : null,
      p.ok && p.uncommitted ? row(uncommittedWords(p.uncommitted)) : null);
  };

  let gitSeq = 0;
  /** The newest answer drawn, and whose chat it was read for: the Changes pane's place heads read it. @type {{ chat: any, p: any } | null} */
  let drawn = null;
  /**
   * Where the chat works, from GET /api/git/place, once per chat or folder, at each turn's end (GWC-59) and as a card
   * opens. Answers what it drew; null with no folder. `since`: when the feed said the place moved — a read on its way
   * that began before is not the answer (`apiShared`).
   * @param {{ since?: number }} [o]
   */
  async function refreshGit({ since = 0 } = {}) {
    const cwd = chat?.cwd || folderIn.value.trim();
    const mine = ++gitSeq;
    const asked = chat;
    if (!cwd) {
      drawn = { chat: asked, p: null };
      drawPlace(null);
      return null;
    }
    const chain = chat?.chainId ? `&chain=${encodeURIComponent(chat.chainId)}` : "";
    /** @type {any} */
    let p;
    try {
      // The read on its way shared (`apiShared`): opening a chat set the header twice — as it was chosen, and once its
      // transcript came — and the status panel reads the same place, each a read of its own.
      p = await apiShared(`/git/place?cwd=${encodeURIComponent(cwd)}${chain}`, { since });
    } catch (e) {
      p = { ok: false, error: String(/** @type {any} */ (e)?.message || e), also: [] };
    }
    if (mine === gitSeq) {
      drawn = { chat: asked, p };
      drawPlace(p);
      cb.onPlace?.();
    }
    return p;
  }
  /** The folder chip's mark and the place chip, from a `/git/place` answer. @param {any} p */
  function drawPlace(p) {
    setHtml(folderIc, icon(p?.ok && p.worktree ? "gitFork" : "folder"));
    drawPlaceChip();
  }
  /**
   * A git mark moved (`git-moved`, lib/git-moved.js): the chat's place, or one of the others its agents wrote in, is
   * read again, and so is the place the agent works in now; each answered at once.
   * @param {any} msg
   */
  function gitMoved(msg) {
    const p = drawn && drawn.chat === chat ? drawn.p : null;
    const cwd = chat?.cwd || folderIn.value.trim();
    if (cwd && gitMovedFor(msg, "place", [cwd, ...(p?.also || []).flatMap((/** @type {any} */ x) => [x.cwd, x.place])])) void refreshGit({ since: Date.now() });
    const at = nowAt?.place;
    if (at && gitMovedFor(msg, "place", [at])) {
      nowReads.delete(at);
      drawPlaceChip();
    }
  }
  /** Where a chat works as the header last read it: its folder's place and the others; null for another chat. @param {any} c */
  const placeOf = (c) => (drawn && drawn.chat === c ? drawn.p : null);

  /** The folder of the chat shown as the header last set it: the same chat set again in it keeps the chip as it stands. */
  let shownCwd = "";
  /** The chat moved: title, stats, the chips. @param {any} c */
  function setChat(c) {
    const was = chat;
    const wasCwd = shownCwd;
    chat = c;
    shownCwd = String(c?.cwd || "");
    nowReads.clear();
    nowAt = null;
    placeCard?.close();
    setNow(c?.live?.turn?.aligned?.place || null);
    drawPlaceChip();
    // The chip says the folder of a chat shown anew, or of the chat shown where its folder changed — a move, the worktree
    // made for it, its folder read at last. The chat shown read again in the same folder keeps the chip as it stands: a
    // folder picked there is the one the person's next message opens a new chat in (app.js `readySession`), whatever
    // reads the chat meanwhile.
    if (c?.cwd && (c !== was || c.cwd !== wasCwd)) {
      folderIn.value = c.cwd;
      folderIn.dispatchEvent(new Event("input"));
    } else if (c && was && was !== c && was.cwd && folderIn.value.trim() === String(was.cwd).trim()) {
      // A chat whose folder is not known — an opened chat before its transcript comes, a session with none — never shows
      // the folder of the chat shown before: a send would read it as the folder chosen for this one (app.js
      // `readySession`). A folder picked in the chooser stays its own.
      folderIn.value = "";
      folderIn.dispatchEvent(new Event("input"));
    }
    refreshGit();
  }

  return {
    el, folderIn, folderLeaf, titleEl, fromEl, setThreads, setThreadHead, setChat, togglePinned, setNow, refreshGit, gitMoved, placeOf, hideCard,
    viewsSlot, statusSlot, paneSlot, layoutSlot, place, briefFoot,
    /**
     * Where the crumb stands (the owner's of 11-01: "when the side bar is open we move the git worktree related thing
     * and chat menu ... over there but when side bar is collapsed or hidden we show that exactly the way they currently
     * show ... when side bar is opened we move the tabs to the left as well ... on macbook laptop we have this notch and
     * dynamic island in the center that will get in the way"): `away`, the sidebar's top row while the sidebar shows,
     * the tabs then at the header's left (`.crumb-away`); null, its own place before them. The one crumb moves, never a
     * copy, and what was open on it closes.
     * @param {HTMLElement | null} away
     */
    crumbIn(away) {
      const at = away || left;
      if (crumb.parentNode === at) return;
      hideCard();
      closeOverlaysFor(titleBtn);
      if (away) away.append(crumb);
      else backBtn.after(crumb);
      el.classList.toggle("crumb-away", !!away);
    },
  };
}
