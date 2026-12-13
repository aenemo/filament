// @ts-check
// A narrow page's navigation (shell.js width class, only where a host asks for it: the JetBrains panel, lib/host-profile.js;
// the owner's of 12-10): one page at a time — compact, the chats or a chat; on either narrow class, a pane over the
// chat, a view in its place — and the header's ← goes back a step, nearest first. Its ⋮ holds what the wide header
// shows as tabs and buttons: the chat's views and every pane. Menus, pickers and asks stay over the page as everywhere.
import { menu as openMenu } from "./ui.js";

/** The chat's views as the ⋮ names them: their id (views/host.js), words and glyph. */
const VIEW_ROWS = /** @type {const} */ ([["chat", "Chat", "messageSquare"], ["plan", "Plan", "listTodo"], ["side", "Agents", "users"], ["overview", "Overview", "layoutDashboard"]]);

/**
 * The shortcuts and Ctrl+K actions, by their ids (app.js), that show a part of the chat — a view, a pane, its find bar,
 * its message box's pickers, a question on the side, a fork —: asked from compact's chats page, the chat is the page
 * shown next, so what they showed is in sight (`asked`). A pane or a view that opens by itself (a plan's first graph, a
 * thread that needs you) moves no page.
 */
const CHAT_PARTS = new Set(["find", "view-chat", "view-overview", "view-plan", "view-side", "pane", "changes", "terminal", "subagent", "side-new", "catch-up", "model", "mode", "effort", "fork"]);

/** Whether a shortcut or a Ctrl+K action shows a part of the chat (`CHAT_PARTS`; a pane's own, opened or reopened). @param {string} id */
export const showsChat = (id) => CHAT_PARTS.has(id) || /^(?:pane|reopen|workflow-recipe)-/.test(id);

/**
 * @param {{ shell: { root: HTMLElement, widthClass: () => string, listUp: () => boolean, showList: (on: boolean) => void },
 *   rail: { shown: boolean, setOpen: (on: boolean) => void, openTab: (id: string) => void, panes: () => { id: string, label: string, icon: string }[] },
 *   views: { shows: (id: string) => boolean, show: (id: string) => void, offers?: (id: string) => boolean }, chat: () => any, menu?: typeof openMenu }} o
 *   `chat`: the chat shown; `menu`: the tests' seam; `views.offers`: whether the wide header shows a view's tab
 */
export function createNarrowNav(o) {
  const menu = o.menu || openMenu;
  /** What ← goes back from now: a pane over the chat, a view other than Chat, compact the chat itself; null for none. */
  const step = () => {
    const cls = o.shell.widthClass();
    if (cls === "expanded" || o.shell.listUp()) return null;
    if (o.rail.shown) return "pane";
    if (!o.views.shows("chat")) return "view";
    return cls === "compact" ? "chat" : null;
  };
  /** ← where there is a page to go back to. */
  const paint = () => o.shell.root.classList.toggle("can-back", step() !== null);
  /** Compact, a chat chosen — from the chats, Now, New chat, Ctrl+K — is the page shown next. */
  const toChat = () => {
    o.shell.showList(false);
    paint();
  };
  /**
   * The views the ⋮ lists: those whose tab the wide header shows — Plan once the chat has one — and Overview, whose tab
   * shows only while it is open (its button under the box opens it). @param {string} id
   */
  const offered = (id) => id === "chat" || id === "overview" || !o.views.offers || o.views.offers(id);
  return {
    step,
    paint,
    /** The header's ←: the pane closed, Chat shown, or compact the chats. */
    back() {
      const s = step();
      if (s === "pane") o.rail.setOpen(false);
      else if (s === "view") o.views.show("chat");
      else if (s === "chat") o.shell.showList(true);
      paint();
    },
    toChat,
    /** A shortcut or a Ctrl+K action run (`showsChat`): one that showed a part of the chat brings it from the chats. @param {string} id */
    asked(id) {
      if (o.shell.listUp() && showsChat(id)) toChat();
    },
    /**
     * The message box about to take words or the keys (app.js, the composer's `toBox`) — the IDE's Ask Filament, a
     * visual's Ask, a message taken back —: what lies over it on a narrow page goes, a pane over the chat and compact's
     * chats, so the words land in sight.
     */
    toBox() {
      const cls = o.shell.widthClass();
      if (cls === "expanded") return;
      if (o.rail.shown) o.rail.setOpen(false);
      if (cls === "compact" && o.shell.listUp()) o.shell.showList(false);
      paint();
    },
    /**
     * The header's ⋮: the chat's views — a chat with no session yet has its conversation alone —, then every pane; the
     * Plan once, as its view where that is listed: a pane is a page here, as a view is. @param {HTMLElement} anchor
     */
    menu(anchor) {
      const rows = o.chat()?.chainId ? VIEW_ROWS.filter(([id]) => offered(id)) : [];
      const views = rows.length
        ? [{ type: "label", label: "Views" }, ...rows.map(([id, label, icon]) => ({ type: "radio", label, icon, checked: !o.rail.shown && o.views.shows(id), onClick: () => { o.rail.setOpen(false); o.views.show(id); } })), { type: "separator" }]
        : [];
      const panes = o.rail.panes().filter((p) => p.id !== "plan" || !rows.some(([id]) => id === "plan"));
      menu([...views, { type: "label", label: "Panes" }, ...panes.map((p) => ({ label: p.label, icon: p.icon, onClick: () => o.rail.openTab(p.id) }))], { anchor, side: "bottom", align: "end", width: 220 });
    },
  };
}
