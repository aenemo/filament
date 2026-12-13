// @ts-check
// The transcript keeps the warning. Only a live, trusted request for this chat can offer a browser action.
import { h } from "../../lib/dom.js";
import { api } from "../lib/api.js";
import { createMcpBrowser } from "../lib/mcp-list.js";

/** @typedef {{ name: string, host: string, account: string, id: string, state: string, plugin?: string }} Notice */
/** @typedef {{ id: string, url: string, host?: string }} Wait */

/**
 * @param {{ allowed: () => boolean, onManage: (target: {server: string, plugin?: string}) => void, onToast: (message: string, kind?: string) => void }} o
 * @param {NonNullable<Parameters<typeof createMcpBrowser>[1]> & { later?: (fn: () => void, ms: number) => any }} [io]
 */
export function createMcpRecovery(o, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const later = io.later || ((fn, ms) => setTimeout(fn, ms));
  const el = m("div", { class: "mcp-recovery", "data-writes": "", "aria-live": "polite" });
  const dismissed = new Set();
  const starting = new Set();
  const cancelling = new Set();
  /** Only the page that opened a browser can reopen or cancel it. @type {Map<string, Wait>} */
  const waits = new Map();
  /** @type {Notice[]} */
  let rows = [];
  let scope = "";
  let read = 0;
  /** @type {ReturnType<typeof createMcpBrowser>} */
  let browser;
  const visible = (/** @type {string} */ place) => !!place && place === scope && o.allowed();
  const active = (/** @type {Notice} */ row) => !dismissed.has(row.id) && rows.some((n) => n.id === row.id) && visible(scope);
  const error = (/** @type {unknown} */ e) => o.onToast(String(/** @type {any} */ (e)?.message || e), "err");
  const path = (/** @type {Wait} */ st) => `/mcp-servers/sign-in/${encodeURIComponent(st.id)}`;

  // Status is consumed once, including when the Library is also open. Test by warning, never by a new
  // selection of the same name. A cancelled, replaced or expired request has no matching grant.
  /** @param {string} place @param {Notice} row @param {Wait} st */
  function follow(place, row, st) {
    waits.set(row.id, st);
    const owns = () => waits.get(row.id) === st;
    let failures = 0;
    const look = async () => {
      if (!owns()) return;
      if (!o.allowed()) return void waits.delete(row.id);
      if (cancelling.has(row.id)) return void later(look, 2000);
      try {
        const result = await call(path(st));
        if (!owns()) return;
        failures = 0;
        if (result.status === "gone" && cancelling.has(row.id)) return void later(look, 2000);
        if (result.status === "waiting") return void later(look, 2000);
        waits.delete(row.id);
        if (!visible(place) || dismissed.has(row.id)) return;
        if (result.status === "failed") o.onToast(`${row.name} sign-in failed. ${result.words}`, "err");
        else if (result.status === "done" || result.status === "gone") {
          const server = { name: row.name, recovery: row.id };
          const tested = await call("/mcp-servers/test", { method: "POST", body: { scope: place, server } });
          if (!visible(place) || dismissed.has(row.id)) return;
          const count = tested.tools?.length || 0;
          if (!tested.ok) o.onToast(`Check ${row.name} in Connectors. ${tested.words}`, "err");
          else if (!count) o.onToast(`${row.name} signed in as ${row.account}. It listed no tools.`);
          else o.onToast(`${row.name} signed in as ${row.account}. ${count} tool${count === 1 ? "" : "s"} available from your next message.`);
        }
      } catch (e) {
        if (owns() && ++failures < 3) return void later(look, 2000);
        if (owns()) waits.delete(row.id);
        if (visible(place) && !dismissed.has(row.id)) error(e);
      }
      if (visible(place)) await refresh();
    };
    later(look, 2000);
    if (visible(place)) paint();
  }

  /** @param {Notice} row @param {Wait} st */
  async function cancel(row, st) {
    if (waits.get(row.id) !== st || cancelling.has(row.id)) return;
    cancelling.add(row.id);
    try {
      const result = await call(path(st), { method: "DELETE" });
      if (result.cancelled && waits.get(row.id) === st) {
        waits.delete(row.id);
        if (active(row)) o.onToast(`Cancelled sign-in to ${row.name}`);
      }
    } catch (e) {
      if (active(row)) error(e);
    } finally {
      cancelling.delete(row.id);
    }
    if (active(row)) await refresh();
  }

  /** @param {Notice} row */
  function card(row) {
    const st = waits.get(row.id);
    const waiting = st || row.state === "waiting";
    const busy = starting.has(row.id);
    const connector = { ...row, signIn: { host: row.host } };
    const button = (/** @type {string} */ words, /** @type {() => void} */ run) =>
      m("button", { type: "button", class: "catch-up-go", "data-writes": "", onclick: () => { if (active(row)) run(); } }, words);
    const start = async () => {
      if (starting.has(row.id) || waits.has(row.id)) return;
      starting.add(row.id);
      paint();
      try {
        await browser.signIn(connector, { recovery: row.id });
      } finally {
        starting.delete(row.id);
        if (active(row)) paint();
      }
    };
    const what = waiting ? "Waiting for sign-in" : busy ? "Starting sign-in" : row.state === "refused" ? "Sign-in refused" : "Sign in";
    return m("div", { class: "catch-up mcp-recovery-row" },
      m("span", {}, m("strong", {}, row.name), ` · ${what} as ${row.account} on ${row.host}`),
      st ? [
        button("Open it again", () => browser.openPage(st.url)),
        browser.pasteNeeded(st.url) ? button("Paste the address…", () => browser.pasteSheet(connector, st)) : null,
        button("Cancel", () => void cancel(row, st)),
      ] : waiting || busy ? null : button("Sign in", () => void start()),
      button("Connectors", () => o.onManage({ server: row.name, ...(row.plugin ? { plugin: row.plugin } : {}) })),
      button("Dismiss", () => {
        dismissed.add(row.id);
        if (dismissed.size > 500) dismissed.delete(dismissed.values().next().value);
        paint();
      }));
  }

  function paint() {
    el.replaceChildren(...(visible(scope) ? rows.filter((r) => !dismissed.has(r.id)).map(card) : []));
  }

  const watching = () => rows.some((r) => r.state === "waiting" && !waits.has(r.id) && !dismissed.has(r.id));
  async function refresh(failures = 0) {
    if (!visible(scope)) return;
    const turn = ++read;
    try {
      const got = await call(`/mcp-servers?scope=${encodeURIComponent(scope)}&recovery=1`);
      if (turn !== read || !visible(scope) || got.scope !== scope) return;
      rows = got.notices;
      // Another browser owns the one-time status. Follow only the chat's notices here.
      if (watching())
        later(() => { if (turn === read) void refresh(); }, 2000);
    } catch {
      if (turn !== read) return;
      if (watching() && failures < 2) {
        later(() => { if (turn === read) void refresh(failures + 1); }, 2000);
        return;
      }
      rows = [];
    }
    paint();
  }

  /** @param {string | null} chain */
  function setChain(chain) {
    const place = chain && o.allowed() ? `chat:${chain}` : "";
    if (place === scope) return;
    scope = place;
    read++;
    rows = [];
    paint();
    if (!scope) return;
    browser = createMcpBrowser({
      scope, active: (r) => visible(place) && active(r),
      label: () => "this chat", onToast: o.onToast, refresh,
      started: (row, st) => follow(place, row, st),
    }, io);
    void refresh();
  }

  return { el, setChain, refresh };
}
