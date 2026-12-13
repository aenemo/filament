// @ts-check
// A press on a tagged chat's link (chat-link.js), anywhere on the page — the box you type in, a bubble, a reply: the
// chat opens where it is kept; where it is not, a toast says so and the link greys (the owner's word of 11-02).
import { h } from "../../lib/dom.js";
import { api } from "./api.js";
import { ICONS } from "./icons.js";
import { routeFor } from "./router.js";
import { toast } from "./ui.js";
import { CHAT_GONE, CHAT_LINK_EL, CHAT_LINK_TITLE } from "./chat-link.js";

/**
 * A chat's link as an element, as `chatLinkHtml` draws it in a reply. @param {string} title @param {string} id
 * @param {Record<string, string>} [attrs]
 */
export const chatLinkEl = (title, id, attrs = {}) =>
  h("a", { class: "ref-chip is-chat", href: routeFor("task", { id }), "data-chat": id, title: CHAT_LINK_TITLE, ...attrs }, h("span", { class: "ref-ic", html: ICONS.messageCircle }), title);

/**
 * Open a tagged chat: where it is kept, its page; where it is not, the toast says so and its link (`el`) greys. A read
 * that fails another way opens the page, which says what it finds.
 * @param {string} id @param {Element | null} [el]
 * @param {{ read?: (path: string) => Promise<any>, say?: (msg: string, kind?: string) => void, go?: (hash: string) => void }} [o]
 */
export async function openTaggedChat(id, el = null, { read = api, say = toast, go = (hash) => void (location.hash = hash) } = {}) {
  if (el?.classList.contains("is-gone")) return void say(CHAT_GONE, "err");
  try {
    await read(`/memory/sessions/${encodeURIComponent(id)}?budget=200`);
  } catch (/** @type {any} */ err) {
    if (err?.status === 404) {
      el?.classList.add("is-gone");
      el?.setAttribute("aria-disabled", "true");
      el?.setAttribute("title", CHAT_GONE);
      return void say(CHAT_GONE, "err");
    }
  }
  go(routeFor("task", { id }));
}

/**
 * How this page opens a chat on another machine (app.js): true once it shows, false where the window shows no machine
 * of that id.
 * @typedef {(machine: import("./labels.js").ThereMachine, chat: string) => boolean | Promise<boolean>} ThereWay
 */
/** This page's `ThereWay`; null where it has none — a browser —: such a chat is named in words alone. @type {ThereWay | null} */
let thereWay = null;
/** This page's way to a chat on another machine (`thereWay`), set once as it loads. @param {ThereWay | null} way */
export const setThereWay = (way) => void (thereWay = way);
/** Whether a chat on `machine` opens from this page: it has a way, and knows that machine's id. @param {import("./labels.js").ThereMachine} machine */
export const opensThere = (machine) => !!thereWay && !!machine.id;

/**
 * A chat on another machine as an element — a thread's lead there (the remote threads plan's rt3b) —, never a link to a
 * chat of this machine's: pressed, it opens on that machine where this page has a way and knows the machine's id
 * (`openChatThere`); else its name, saying where it is. @param {string} title @param {string} chat
 * @param {import("./labels.js").ThereMachine} machine @param {string} [cls]  the element's own class beside a chat link's
 */
export function chatThereEl(title, chat, machine, cls = "") {
  const kids = [h("span", { class: "ref-ic", html: ICONS.messageCircle }), title];
  if (!opensThere(machine)) return h("span", { class: `ref-chip is-chat is-there is-off ${cls}`.trim(), title: `${title} is a chat on ${machine.name}: open it there` }, ...kids);
  return h("button", {
    class: `ref-chip is-chat is-there ${cls}`.trim(), type: "button", "data-there": chat, title: `Open ${title} on ${machine.name}, where it is`,
    onclick: (/** @type {MouseEvent} */ e) => { e.stopPropagation(); void openChatThere(machine, chat, title); },
  }, ...kids);
}

/**
 * Open a chat on another machine (`chatThereEl`, the header's chip): that machine shown at it where this page's way
 * can; where not, the toast says why. @param {import("./labels.js").ThereMachine} machine @param {string} chat
 * @param {string} title @param {{ say?: (msg: string, kind?: string) => void }} [o]
 */
export async function openChatThere(machine, chat, title, { say = toast } = {}) {
  if (!thereWay || !opensThere(machine)) return void say(`${title} is a chat on ${machine.name}: open it there`);
  const ok = await Promise.resolve(thereWay(machine, chat)).catch(() => false);
  if (ok === false) say(`${machine.name} is not in this window: ${title} did not open. Open it on ${machine.name}`, "err");
}

/**
 * Every chat link under `root` opens its chat on a press (`openTaggedChat`): one listener for the page, heard first, so
 * no row's own press handles it; a row that carries a chat's id of its own (Import's) is its own. A press with a
 * modifier, or another button, is left to the browser.
 * @param {{ addEventListener: (type: string, fn: (e: any) => void, capture?: boolean) => void }} root
 * @param {Parameters<typeof openTaggedChat>[2] & { reviewMove?: (ref: string) => void }} [o]
 */
export function chatLinks(root, o = {}) {
  root.addEventListener(
    "click",
    (e) => {
      if (e.button > 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const move = o.reviewMove && e.target?.closest?.("button[data-chat-move]");
      if (move) {
        e.preventDefault();
        e.stopPropagation?.();
        return o.reviewMove?.(move.getAttribute("data-chat-move"));
      }
      const el = e.target?.closest?.(CHAT_LINK_EL);
      if (!el) return;
      e.preventDefault();
      void openTaggedChat(String(el.getAttribute("data-chat")), el, o);
    },
    true,
  );
}
