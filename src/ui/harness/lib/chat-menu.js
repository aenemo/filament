// @ts-check
// A chat's menu, one for its row in the left bar (right-click, sidebar.js) and its name in the header (header.js): the
// owner's of 12-19 — the two listed different items, in different orders. Each side hands the actions it does them
// with; the items, their order and their words are these. No DOM.
import { WORDS } from "./words.js";

/**
 * The chat the menu is for.
 * @typedef {object} MenuChat
 * @property {boolean} has  it has a session (an unborn chat's menu is all off but its folder's path)
 * @property {boolean} pinned
 * @property {boolean} archived
 * @property {boolean} thread  a thread of another chat (core/threads.js): it can be detached from its lead
 * @property {boolean} live  a turn of it runs
 * @property {boolean} viewOnly  a view-only device's page, which writes nothing: its paths and ids to copy, and Reload
 */

/**
 * What each item does, as the side that draws the menu does it. One the side cannot do here is left out of the list
 * `missing` says, and stands off with its why.
 * @typedef {object} MenuActs
 * @property {(pinned: boolean) => void} pin
 * @property {() => void} rename
 * @property {() => void} archive
 * @property {() => void} unarchive
 * @property {() => void} [markUnread]
 * @property {() => void} [detach]
 * @property {() => void} copyPath
 * @property {() => void} copyChatPath
 * @property {() => void} copyId
 * @property {() => void} fork
 * @property {{ why: string | null, run: () => void }} [child]  New child thread…: why it makes none here, or null
 * @property {() => void} [loadInto]
 * @property {any[]} [moves]  Move to project… and its Undo (move-project.js `items`)
 * @property {() => void} [worktree]
 * @property {{ can: true | "project" | "make" | "deleted", run: () => void }} [watch]
 * @property {() => void} reload
 * @property {{ n: number, show: () => void }} [hidden]  the agents' cards hidden in the chat (E37)
 * @property {() => void} [remove]
 */

/** Why an item the side cannot do here stands off. */
const NOT_LISTED = "once the left bar lists this chat";

/**
 * Watch this chat…: the ask for a watcher of it put in its box, for the person to send — the chat's own agent proposes
 * the watcher, which lives in its project's Space. In a project with none yet the press makes it first, and says so (by
 * need, 11-12); a chat of no project says why not, and so does one whose project's deleted Space waits: a Space made then
 * would stand in Bring back's way.
 * @param {MenuChat} c @param {MenuActs["watch"]} w
 */
function watchItem(c, w) {
  const can = w?.can || "project";
  return {
    label: "Watch this chat…", icon: "eye", disabled: !c.has || (can !== true && can !== "make") || !w,
    desc: !c.has ? ""
      : can === true ? "the ask in the box, for you to send: its agent proposes the watcher, and you switch it on from its card under the call"
      : can === "make" ? "the ask in the box, for you to send: its agent proposes the watcher, and you switch it on from its card under the call. This makes the project's Space, where a watcher lives"
      : can === "deleted" ? "once this project's deleted Space is back, or a new one made (the project's ⋯ in the left bar): a watcher lives in one"
      : "not here: this chat is of no project, and a watcher lives in a project's Space",
    onClick: () => w?.run(),
  };
}

/**
 * Move to a worktree…: the menu's, and the header's place card's. @param {boolean} has @param {boolean} live
 * @param {(() => void) | undefined} act
 */
export const worktreeItem = (has, live, act) => ({
  label: "Move to a worktree…", icon: "gitFork", disabled: !has || live || !act,
  desc: live ? "not while a turn runs" : "this chat and its own uncommitted files", onClick: () => act?.(),
});

/**
 * The chat's menu items, in one order wherever it opens: what the chat is (Pin, Rename…, Archive, Mark as unread,
 * Detach), its paths to copy, what makes or moves a chat (Fork…, New child thread…, Load into a new chat, Move to
 * project…, Move to a worktree…, Watch this chat…, Reload session, the hidden cards), and Delete chat… last.
 * @param {MenuChat} c @param {MenuActs} a @returns {any[]}
 */
export function chatMenuItems(c, a) {
  const copies = [
    { label: "Copy path", icon: "copy", onClick: () => a.copyPath() },
    { label: WORDS.copyChatPath, icon: "copy", disabled: !c.has, onClick: () => a.copyChatPath() },
    { label: "Copy session ID", icon: "copy", disabled: !c.has, onClick: () => a.copyId() },
  ];
  const reload = { label: "Reload session", icon: "refreshCw", disabled: !c.has, onClick: () => a.reload() };
  if (c.viewOnly) return [...copies, { type: "separator" }, reload];
  /** An item the side does with `act`, off where it has none. @param {object} item @param {(() => void) | undefined} act */
  const by = (item, act) => (act ? { ...item, disabled: !c.has, onClick: act } : { ...item, disabled: true, desc: c.has ? NOT_LISTED : "" });
  return [
    { label: c.pinned ? "Unpin" : "Pin", icon: "pin", disabled: !c.has, onClick: () => a.pin(!c.pinned) },
    { label: "Rename…", icon: "pencil", disabled: !c.has, onClick: () => a.rename() },
    c.archived
      ? { label: "Unarchive", icon: "archive", disabled: !c.has, onClick: () => a.unarchive() }
      : { label: "Archive", icon: "archive", disabled: !c.has, onClick: () => a.archive() },
    // Unread, it waits under Now's Done until it is opened.
    by({ label: "Mark as unread", icon: "circle" }, a.markUnread),
    // A thread becomes a chat of its own (the owner's design of 11-30, screen 8): letters with its lead stop.
    ...(c.thread ? [by({ label: "Detach from its lead", icon: "unlink" }, a.detach)] : []),
    { type: "separator" },
    ...copies,
    { type: "separator" },
    { label: "Fork…", icon: "trending", disabled: !c.has, desc: "a second chat from a turn; this one stays", onClick: () => a.fork() },
    // The owner's of 12-19: an empty thread of this chat, in its folder; the person writes its first message.
    a.child
      ? { label: "New child thread…", icon: "plus", disabled: !c.has || !!a.child.why, desc: a.child.why || "an empty thread of this chat, in its folder; you write its first message", onClick: () => a.child?.run() }
      : by({ label: "New child thread…", icon: "plus" }, undefined),
    // The older "continue": a fresh chat that receives this session as memory material on its first request.
    by({ label: "Load into a new chat", icon: "messageCirclePlus" }, a.loadInto),
    ...(a.moves ?? [{ label: "Move to project…", icon: "folder", disabled: true, desc: c.has ? NOT_LISTED : "" }]),
    worktreeItem(c.has, c.live, a.worktree),
    watchItem(c, a.watch),
    reload,
    ...(c.has && a.hidden?.n
      ? [{ label: `Show ${a.hidden.n} hidden agent card${a.hidden.n === 1 ? "" : "s"}`, icon: "eye", desc: "the cards you hid come back where they were", onClick: () => a.hidden?.show() }]
      : []),
    { type: "separator" },
    { ...by({ label: "Delete chat…", icon: "trash2" }, a.remove), variant: "destructive" },
  ];
}
