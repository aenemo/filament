// @ts-check
// Library › Accounts & limits (ui-limits; the owner's design of 11-30, left-bar-limits-and-threads screens 4 and 5): how
// much of each coding agent's plan is left, when it resets and what spends it now — every account at once, as each agent
// reports it (services/agent-accounts.js, the page's copy kept by app.js's accounts keeper).
// - A card for each account whose plan shows a window: its maker's tile, its name — "Claude Code · Work" where its
//   agent has more than one —, its plan, who it runs as (its organization, else its email masked) and what is on it now;
//   its fullest window as a tag; Check now and its ⋯ (lib/account-acts.js, as Settings › Coding agents has them); a bar
//   for each window with the tick where an even pace would be by now, its share, and when it resets (when it is back,
//   spent); under them one line: a spent plan's way on, extra usage covering it, a window its pace spends before its
//   reset, Codex's reset credits, Claude's extra usage.
// - Plans that don't report limits: every other account on, each saying why it shows no window, with Check now or Sign in.
// - Off: the accounts and the agents turned off, which Settings › Coding agents keeps.
// - Beside them: Spending now — Now's rows and their agents (lib/now.js), each under the account its turn runs on —, the
//   resets ahead across every account, and how a bar reads.
// - No account signed in: the agents whose plans report limits, each with what signs it in (views/welcome.js agentRowOf).
// As it opens, each signed-in account whose plan reports windows and was read more than STALE_MS ago is checked once,
// quietly (the owner's of 12-01); Check all asks every account. Built with an injected `h`, `api`, menu and dialogs, so
// it runs on the fake DOM.
import { h, morphChildren } from "../../lib/dom.js";
import { whenPageShown } from "../lib/page-shown.js";
import {
  accountState, checkWords, coveredWords, extraWords, fullestOf, glanceOf, hasRoom, maskEmail, notYetWords, othersOf,
  percentWords, planTag, reachedWords, readsAs, signedInUnnamed, spentWords, toneOf, untilWords, whenWords, whoOf, windowName,
} from "../../lib/accounts.js";
import { accountActs } from "../lib/account-acts.js";
import { api } from "../lib/api.js";
import { ICONS } from "../lib/icons.js";
import { makerMark, makerOf, makerTile } from "../lib/makers.js";
import { routeFor } from "../lib/router.js";
import { confirmDialog, dialog, menu } from "../lib/ui.js";
import { agentRowOf } from "../views/welcome.js";
import { ago } from "../widgets/kit.js";

/** @typedef {import("../../lib/accounts.js").AgentRow} AgentRow */
/** @typedef {import("../../lib/accounts.js").AccountView} AccountView */
/** @typedef {import("../../lib/accounts.js").WindowView} WindowView */
/** @typedef {import("../../lib/accounts.js").AccountKeeper} AccountKeeper */
/** @typedef {import("../lib/coding-agents.js").AgentsKeeper} AgentsKeeper */
/** @typedef {import("../lib/now.js").NowRow} NowRow */
/** @typedef {import("../lib/makers.js").RanOn} RanOn */
/**
 * One thing spending an account now: a chat at work or waiting for you, or an agent at work for one. `role`: a chat
 * another chat's agent started is a `thread` (lib/now.js `NowRow`'s `threadOf`); a chat whose agents work beside it, or
 * whose threads work or wait for you, is their `lead`; a sub-agent an `agent`; "" for a chat alone. `row`: the Now row
 * it opens.
 * @typedef {{ key: string, title: string, on: RanOn, run: boolean, waits: boolean, role: "lead" | "thread" | "agent" | "", row: NowRow }} Spender
 */

/** How long a reading stands before the page's opening checks it again. */
export const STALE_MS = 10 * 60_000;
/**
 * How often the page looks again while it shows at what spends each account: Now's rows move as the left bar learns of
 * them, a page opened first among them too, and are looked at as Your Space looks at them (space/your-space.js); a
 * look that finds nothing new draws nothing. Its resets' countdowns move each minute.
 */
const TICK_MS = 2_000;
const DAY = 86_400_000;
/** How many resets the side lists. */
const RESETS_SHOWN = 8;

/** The agents whose plans report windows, which a check reads (lib/accounts.js `checkWords`). @param {AgentRow} r */
const readsWindows = (r) => r.agent === "claude-code" || r.agent === "codex" || r.type === "codex" || r.agent === "antigravity-acp" || r.agent === "grok-build";

/** The agents an empty page offers to sign in to — the ones whose plans report limits —, with the plans each takes. */
const SIGN_INS = Object.freeze([
  { id: "claude-code", words: "Claude Pro, Max or Team, or an API key" },
  { id: "codex", words: "ChatGPT Plus, Pro or Business" },
  { id: "grok-build", words: "A Cursor or Grok account" },
  { id: "antigravity-acp", words: "A Google account" },
]);

/** Whether an agent has more than one account on. @param {AgentRow[]} rows @param {AgentRow} r */
const several = (rows, r) => rows.filter((x) => x.agent === r.agent && x.type === r.type && !x.off).length > 1;
/** An account where its agent is the page's context: its own name where its agent has several ("Work"), else its agent's. @param {AgentRow[]} rows @param {AgentRow} r */
export const shortName = (rows, r) => (several(rows, r) ? r.label : r.agentName);
/** An account by its agent and, where that agent has several, its own name: "Claude Code · Work". @param {AgentRow[]} rows @param {AgentRow} r */
export const cardName = (rows, r) => (several(rows, r) ? `${r.agentName} · ${r.label}` : r.agentName);

/**
 * Where an even pace through a window would be by now, 0..1: how much of its length has gone since it began — its
 * reset less its length. Null where its length or its reset isn't said, or it isn't under way.
 * @param {WindowView} w @param {number} now
 */
export function evenPace(w, now) {
  if (w.resetsAt == null || !w.windowMins) return null;
  const len = w.windowMins * 60_000;
  const f = (now - (w.resetsAt - len)) / len;
  return f > 0 && f < 1 ? f : null;
}

/**
 * When a window resets, as its bar says it: "Resets 3:40 PM · in 2 h 14 m" within the day, "Resets Thu 9:00 AM"
 * further off; "Back …" where it is spent (`readsAs`: one extra usage covers still resets). "" with no reset ahead.
 * @param {AccountView} a @param {WindowView} w @param {number} now
 */
export function resetLine(a, w, now) {
  if (w.resetsAt == null || w.resetsAt <= now) return "";
  const soon = w.resetsAt - now < DAY ? ` · in ${untilWords(w.resetsAt - now)}` : "";
  return `${readsAs(a, w) === "spent" ? "Back" : "Resets"} ${whenWords(w.resetsAt, now)}${soon}`;
}

/** Whether an account reads spent: a window spent that extra usage doesn't cover, or its plan stopped. @param {AccountView} a */
const spentNow = (a) => {
  const reads = readsAs(a, fullestOf(a));
  return reads === "spent" || (a.spent && reads !== "covered");
};

/**
 * The line under an account's bars, the one that matters most, or null: a spent plan — until when, why where Codex said
 * more, and the agent's other accounts a chat can switch to —; extra usage covering a spent window; the window its pace
 * runs out before its reset; Codex's reset credits; Claude's extra usage.
 * @param {AgentRow[]} rows @param {AgentRow} r @param {number} now
 * @returns {{ icon: string, tone: "" | "warn" | "error", text: string } | null}
 */
export function footOf(rows, r, now) {
  const a = r.account;
  if (!a) return null;
  if (spentNow(a)) {
    const until = a.freeAt != null && a.freeAt > now ? `Spent until ${whenWords(a.freeAt, now)}.` : "Spent.";
    const why = reachedWords(a.reached);
    const to = othersOf(rows, r).filter(hasRoom).map((x) => shortName(rows, x));
    const on = to.length ? ` A chat on this account can switch to ${to.join(" or ")} from its account pill.` : "";
    return { icon: "clock3", tone: "error", text: `${until}${why ? ` ${why}` : ""}${on}` };
  }
  const covered = coveredWords(a);
  if (covered) return { icon: "circleAlert", tone: "warn", text: covered };
  const paced = a.windows.filter((w) => w.state !== "reset" && w.pace != null && w.pace > now).sort((x, y) => Number(x.pace) - Number(y.pace))[0];
  if (paced?.pace != null) return { icon: "circleAlert", tone: "warn", text: `At this pace, its ${windowName(paced)} runs out around ${whenWords(paced.pace, now)}.` };
  const credits = a.resetCredits?.available || 0;
  if (credits > 0) {
    const ends = a.resetCredits?.nextExpiresAt;
    const expires = ends ? ` · ${credits === 1 ? "it expires" : "the first expires"} ${new Date(ends).toLocaleDateString([], { month: "short", day: "numeric" })}` : "";
    return { icon: "rotateCcw", tone: "", text: `${credits} reset credit${credits === 1 ? "" : "s"}, saved for when the plan is spent${expires}` };
  }
  if (a.extra && !a.extra.off && a.extra.enabled !== false) {
    const [word, line] = extraWords(a.extra, now);
    return { icon: "zap", tone: "", text: `Extra usage: ${word.toLowerCase()}${line ? ` · ${line}` : ""}` };
  }
  return null;
}

/**
 * What spends each account now, as Now's rows say it (lib/now.js): its chats at work or waiting for you, and the
 * agents at work for them, each under the upstream its turn runs on (`ranOn.upstream`) — one of `accounts`. A Space's
 * button and a chat that only stays are none of them.
 * @param {{ needs?: readonly NowRow[], works?: readonly NowRow[] } | null | undefined} groups @param {Set<string>} accounts
 * @returns {Map<string, Spender[]>}
 */
export function spendersOf(groups, accounts) {
  /** @type {Map<string, Spender[]>} */
  const out = new Map();
  /** @param {string | null | undefined} upstream @param {Spender} s */
  const put = (upstream, s) => {
    if (!upstream || !accounts.has(upstream)) return;
    const list = out.get(upstream) || [];
    list.push(s);
    out.set(upstream, list);
  };
  const going = [...(groups?.needs || []), ...(groups?.works || [])].filter((r) => !r.space && !r.stay);
  // The chats whose threads are at work or wait for you: each leads them, as one whose agents work beside it does.
  const leading = new Set(going.flatMap((r) => (!r.thread && r.threadOf ? [r.threadOf] : [])));
  for (const r of going) {
    const waits = r.group === "needs";
    const agents = (r.under || []).filter((l) => l.thread && l.ranOn);
    if (r.ranOn) put(r.ranOn.upstream, { key: r.key, title: r.title, on: r.ranOn, run: !waits, waits, role: r.thread ? "agent" : r.threadOf ? "thread" : agents.length || leading.has(r.chain) ? "lead" : "", row: r });
    for (const l of agents) put(l.ranOn?.upstream, { key: `${r.key}/${l.key}`, title: l.name, on: /** @type {RanOn} */ (l.ranOn), run: true, waits: false, role: "agent", row: r });
  }
  return out;
}

/**
 * What spends an account, counted — its threads, its other chats, its agents —: "1 thread and 1 chat on it now",
 * "3 chats and 2 agents on it now", "nothing on it now". @param {Spender[]} list
 */
export function spendWords(list) {
  const threads = list.filter((s) => s.role === "thread").length;
  const agents = list.filter((s) => s.role === "agent").length;
  const chats = list.length - threads - agents;
  const parts = [threads ? `${threads} thread${threads === 1 ? "" : "s"}` : "", chats ? `${chats} chat${chats === 1 ? "" : "s"}` : "", agents ? `${agents} agent${agents === 1 ? "" : "s"}` : ""].filter(Boolean);
  return parts.length ? `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]} on it now` : "nothing on it now";
}

/**
 * The resets ahead across every account on, soonest first: when, whose and which windows — an account's windows that
 * reset together said once —, and whether one of them is spent.
 * @param {AgentRow[]} rows @param {number} now
 * @returns {{ at: number, words: string, spent: boolean }[]}
 */
export function resetsAhead(rows, now) {
  /** @type {Map<string, { at: number, who: string, names: string[], spent: boolean }>} */
  const by = new Map();
  for (const r of rows) {
    const a = r.account;
    if (r.off || !a || accountState(r) !== "in") continue;
    for (const w of a.windows) {
      if (w.state === "reset" || w.resetsAt == null || w.resetsAt <= now) continue;
      const key = `${r.upstream}|${Math.round(w.resetsAt / 60_000)}`;
      const at = by.get(key) || { at: w.resetsAt, who: shortName(rows, r), names: [], spent: false };
      at.names.push(String(w.label).replace(/ · /g, " ").replace(/^(?:Weekly|Monthly|Daily)\b/, (s) => s.toLowerCase()));
      at.spent ||= readsAs(a, w) === "spent";
      by.set(key, at);
    }
  }
  return [...by.values()].sort((x, y) => x.at - y.at).slice(0, RESETS_SHOWN).map((x) => ({ at: x.at, words: `${x.who} · ${x.names.join(", ")}`, spent: x.spent }));
}

/** An account's fullest window in a tag: "Weekly Opus 81%", "5-hour spent"; why its plan stopped where no window says it. @param {AccountView} a */
function tagOf(a) {
  const w = fullestOf(a);
  if (!w) return a.spent ? { text: glanceOf(a).figure, tone: "error" } : null;
  const reads = readsAs(a, w);
  const name = String(w.label).replace(/ · /g, " ");
  return { text: reads === "spent" ? `${name} spent` : reads === "covered" ? `${name}: extra usage` : `${name} ${percentWords(w)}`, tone: toneOf(reads) };
}

/**
 * @param {HTMLElement} body
 * @param {{ accounts: AccountKeeper, agents: AgentsKeeper, signIn: (upstream: string) => void, install: (id: string) => void,
 *   useResetCredit: (upstream: string) => Promise<unknown>, check: (r: AgentRow, many: boolean) => Promise<unknown>,
 *   now: () => { needs?: readonly NowRow[], works?: readonly NowRow[] } | null, openNow: (r: NowRow) => void,
 *   onToast?: (msg: string, kind?: string) => void, viewOnly?: () => boolean, acts?: HTMLElement | null, clock?: () => number }} cb
 *   `check`: Check now — one asked alone says what it found, one of many (`many`) only a check that came to nothing;
 *   `now`: Now's groups (sidebar.js `nowGroups`); `openNow`: a row of Now opened; `acts`: the page's head, beside its title
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, confirm?: typeof confirmDialog, dialog?: typeof dialog,
 *   menu?: typeof menu, every?: (fn: () => void, ms: number) => () => void }} [io]
 */
export function renderAccounts(body, cb, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const toast = cb.onToast || (() => {});
  const clock = cb.clock || Date.now;
  const every = io.every || ((fn, ms) => {
    const t = setInterval(fn, ms);
    return () => clearInterval(t);
  });
  const keeper = cb.accounts;
  const shared = accountActs(
    { keeper, signIn: cb.signIn, useResetCredit: cb.useResetCredit, toast, paint: () => paint() },
    { h: m, api: call, confirm: io.confirm, dialog: io.dialog, menu: io.menu },
  );
  const { busy, menusOn, openMenu } = shared;
  /** The accounts this opening of the page checked as stale: each once. @type {Set<string>} */
  const freshened = new Set();

  // The page's acts — a check, a sign-in, an install, an account added, a menu of its acts, a reset credit — each ask the
  // server for a write, which a view-only device's page offers none of (harness.css `data-writes`).
  /** @param {string} variant @param {string} label @param {() => void} onClick @param {{ disabled?: boolean, icon?: string }} [x] */
  const btn = (variant, label, onClick, x = {}) =>
    m("button", { class: `zc-btn zc-btn-v-${variant} zc-btn-s-sm${x.icon ? " acl-btn" : ""}`, type: "button", "data-writes": "", ...(x.disabled ? { disabled: "" } : {}), onclick: onClick },
      x.icon ? m("span", { class: "acl-btn-ic", "aria-hidden": "true", html: ICONS[/** @type {keyof typeof ICONS} */ (x.icon)] || "" }) : null, label);
  /** @param {string} name @param {string} label @param {() => void} onClick @param {{ disabled?: boolean, cls?: string }} [x] */
  const iconBtn = (name, label, onClick, x = {}) =>
    m("button", { class: `cag-icon${x.cls ? ` ${x.cls}` : ""}`, type: "button", "data-writes": "", title: label, "aria-label": label, ...(x.disabled ? { disabled: "" } : {}), onclick: onClick },
      m("span", { class: "cag-glyph", "aria-hidden": "true", html: ICONS[/** @type {keyof typeof ICONS} */ (name)] || "" }));
  /** @param {string} name @param {string} [cls] */
  const glyph = (name, cls = "acl-ic") => m("span", { class: cls, "aria-hidden": "true", html: ICONS[/** @type {keyof typeof ICONS} */ (name)] || "" });

  /** Check now on an account, its buttons waiting meanwhile. @param {AgentRow} r @param {boolean} many */
  const checkOne = async (r, many) => {
    busy.add(r.upstream);
    paint();
    try {
      await cb.check(r, many);
    } finally {
      busy.delete(r.upstream);
      paint();
    }
  };
  /**
   * A stale account read again as the page opens, saying nothing (the owner's of 12-01): what it found shows on its
   * card, and a check that fails leaves the reading it had, its age said.
   * @param {AgentRow} r
   */
  const freshen = async (r) => {
    freshened.add(r.upstream);
    busy.add(r.upstream);
    try {
      const out = await call(`/agent-accounts/${encodeURIComponent(r.upstream)}/check`, { method: "POST" });
      if (out?.agent) keeper.keep(out.agent);
    } catch (e) {
      const agent = /** @type {any} */ (e)?.body?.agent;
      if (agent) keeper.keep(agent);
    } finally {
      busy.delete(r.upstream);
      paint();
    }
  };
  /** The accounts on whose plans report windows and whose reading is older than STALE_MS, each once an opening. @param {AgentRow[]} rows @param {number} t */
  const freshenStale = (rows, t) => {
    if (cb.viewOnly?.()) return;
    for (const r of rows) {
      if (freshened.has(r.upstream) || busy.has(r.upstream) || !readsWindows(r) || r.here === false || accountState(r) !== "in") continue;
      if (r.account?.at && t - r.account.at < STALE_MS) continue;
      void freshen(r);
    }
  };

  /** A window of an account's plan: its name, its bar with the even pace's tick, its share, its reset. @param {AccountView} a @param {WindowView} w @param {number} t */
  const winRow = (a, w, t) => {
    const reads = readsAs(a, w);
    const share = w.state === "spent" ? 100 : w.usedPercent == null ? 0 : Math.max(0, Math.min(100, Number(w.usedPercent)));
    const tick = reads === "spent" ? null : evenPace(w, t);
    const figure = w.state === "spent" && w.usedPercent == null ? "spent" : percentWords(w);
    const tone = toneOf(reads);
    return m("div", { class: `acl-win${tone ? ` is-${tone}` : ""}`, "data-window": w.id },
      m("span", { class: "acl-wl", title: w.label }, w.label),
      m("span", { class: "acl-wb", role: "img", "aria-label": `${figure} used${tick != null ? `; an even pace would be at ${Math.round(tick * 100)}%` : ""}` },
        m("span", { class: "acl-wf", style: `width:${share}%` }),
        tick != null ? m("span", { class: "acl-wp", style: `left:${Math.round(tick * 1000) / 10}%` }) : null),
      m("span", { class: "acl-wv" }, figure),
      m("span", { class: "acl-wr" }, resetLine(a, w, t)));
  };

  /** An account's ⋯ and Check now. @param {AgentRow} r */
  const accountButtons = (r) => {
    const held = busy.has(r.upstream);
    const items = shared.items(r, r.here === false);
    /** @type {HTMLElement | null} */
    const more = items.length ? iconBtn("ellipsis", "More", () => openMenu(items, { anchor: /** @type {HTMLElement} */ (more), align: "end", width: 220 }), { disabled: held }) : null;
    return [r.here === false ? null : iconBtn("refreshCw", held ? "Checking…" : checkWords(r), () => void checkOne(r, false), { disabled: held, cls: held ? "is-busy" : "" }), more];
  };

  /** Who an account runs as, in a few words: its organization, else its email masked; "Signed in" where it names nobody. @param {AgentRow} r */
  const whoWords = (r) => {
    const id = whoOf(r);
    return id?.organization || (id?.email ? maskEmail(id.email) : signedInUnnamed(r.account) ? "Signed in" : "");
  };
  /** @param {AgentRow[]} group */
  const editOrder = (group) => {
    const { agent, agentName } = group[0];
    const was = group[0].priority?.policy ?? null;
    const order = [...(was?.order || [])];
    const list = m("div", { class: "acl-quiets" });
    const error = m("p", { class: "cag-error", role: "alert" });
    const back = /** @type {HTMLInputElement} */ (m("input", { type: "checkbox", class: "acl-return" }));
    const stop = /** @type {HTMLInputElement} */ (m("input", { type: "checkbox", class: "acl-stop" }));
    back.checked = !!was?.returnToPrimary;
    stop.checked = was?.onPaymentDenied === "stop";
    const ceiling = /** @type {HTMLInputElement} */ (m("input", {
      type: "text", inputmode: "numeric", class: "zc-input acl-ceiling", value: String(was?.monthlyLimitCents ?? ""), placeholder: "No ceiling",
    }));
    const draw = () => {
      const names = [...order, ...group.map((r) => r.upstream).filter((id) => !order.includes(id))];
      list.replaceChildren(...names.map((id, i) => {
        const row = group.find((r) => r.upstream === id);
        const label = row?.label || id;
        const selected = i < order.length;
        const move = (/** @type {number} */ n) => {
          order.splice(i, 1);
          order.splice(i + n, 0, id);
          draw();
        };
        return m("div", { class: "acl-qr" },
          m("div", { class: "acl-who" },
            m("div", { class: "acl-name" }, selected ? `${i + 1}. ${label}` : label),
            m("div", { class: "acl-quiet" }, [id, row?.off ? "Off" : row ? whoWords(row) : "Unavailable"].filter(Boolean).join(" · "))),
          selected ? iconBtn("arrowUp", `Move ${label} up`, () => move(-1), { disabled: i === 0 }) : null,
          selected ? iconBtn("arrowDown", `Move ${label} down`, () => move(1), { disabled: i === order.length - 1 }) : null,
          btn("outline", selected ? "Remove" : "Include", () => {
            if (selected) order.splice(i, 1);
            else order.push(id);
            draw();
          }, { disabled: !selected && !!row?.off }));
      }));
    };
    draw();
    let saving = false;
    const save = async (disable = false) => {
      if (saving) return;
      if (!disable && !order.length) return error.replaceChildren("Include at least one account.");
      const raw = ceiling.value.trim();
      if (!disable && raw && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))))
        return error.replaceChildren("Enter a whole number of US cents, zero or more.");
      const policy = disable ? null : {
        order: [...order], returnToPrimary: back.checked, onPaymentDenied: stop.checked ? "stop" : "skip",
        ...(raw ? { monthlyLimitCents: Number(raw) } : {}),
      };
      saving = true;
      try {
        await call(`/account-priorities/${encodeURIComponent(agent)}`, { method: "PUT", body: { was, policy } });
        d.close(true);
        toast(disable ? "Account order disabled. Pick an account in chats using this order." : "Order saved. Choose Automatic in the chat’s model picker to use it.");
      } catch (/** @type {any} */ e) {
        error.replaceChildren(String(e?.message || e));
      } finally {
        saving = false;
      }
    };
    const d = (io.dialog || dialog)({
      title: `${agentName} account order`,
      description: "Include the accounts that Automatic may use. The first is primary. Changes apply to every chat using this order.",
      guard: () => !saving,
      body: m("div", { class: "cag-ask acl-order" }, list,
        m("label", {}, back, " Return to primary when a new reading confirms plan time is available"),
        m("label", {}, stop, " Stop instead of skipping an account without payment approval"),
        m("label", {}, "Monthly ceiling in US cents (optional)", ceiling),
        m("p", { class: "acl-quiet" }, "Any ceiling blocks automatic paid use because the agent cannot guarantee a cap. Leaving it blank still requires separate approval."),
        error),
      actions: [
        { label: "Cancel", variant: "outline", onClick: () => d.close() },
        ...(was ? [{ label: "Disable", variant: "outline", onClick: () => void save(true) }] : []),
        { label: "Save order", onClick: () => void save() },
      ],
    });
  };

  /** @param {AgentRow} row @param {boolean} revoke */
  const payment = async (row, revoke) => {
    const p = row.priority?.payment;
    if (!p || (!revoke && !p.review)) return;
    const name = [row.agentName, row.label, row.upstream, whoWords(row)].filter(Boolean).join(" · ");
    const kind = p.billing === "metered" ? "metered API calls" : "extra usage, including charges after any credits run out";
    if (!revoke && !await (io.confirm || confirmDialog)({
      title: "Allow automatic paid use?",
      description: `${name} can bill ${kind} without a spending cap. This applies to all chats using this order for one hour or until Filament restarts. Revoking stops new paid starts. Work already sent may still cost money.`,
      confirmLabel: "Allow for one hour",
    })) return;
    try {
      await call(`/agent-accounts/${encodeURIComponent(row.upstream)}/payment`, revoke ? { method: "DELETE" } : {
        method: "POST", body: { billing: p.billing, review: p.review, durationMs: 3_600_000, uncapped: true },
      });
      toast(revoke ? "Payment approval revoked." : "Paid use approved for one hour.");
    } catch (/** @type {any} */ e) {
      toast(String(e?.message || e), "err");
    }
  };

  /** @param {AgentRow} row @param {number} t */
  const billingRow = (row, t) => {
    const p = row.priority?.payment;
    if (!p) return null;
    const { credits, extra, until } = p;
    const active = !!until && until > t;
    const balance = credits?.unlimited ? "Unlimited credits" : credits?.balance != null ? `${credits.balance} credits` : credits?.has ? "Credits available" : "";
    const kind = p.billing === "plan" ? "Included plan" : p.billing === "metered" ? "Metered API" : p.billing === "extra" ? "Extra usage" : "Billing unverified";
    const note = active ? `Approved until ${whenWords(Number(until), t)}` : p.review ? "Needs payment approval" : p.billing === "plan" ? "" : p.reason;
    const detail = [kind, note, p.busy ? "Paid turn in progress" : ""].filter(Boolean).join(" · ");
    return m("div", { class: "acl-qr", "data-key": row.upstream },
      m("div", { class: "acl-who" },
        m("div", { class: "acl-name" }, row.label, row.off ? " (off)" : ""),
        m("p", { class: "acl-quiet" }, detail),
        credits && balance ? m("p", { class: "acl-quiet" }, `${balance} · ${credits.source} · ${ago(credits.at, t)}`) : null,
        extra && spentWords(extra) ? m("p", { class: "acl-quiet" }, `${spentWords(extra)} · ${extra.source} · ${ago(extra.at, t)}`) : null),
      active ? btn("outline", "Revoke", () => void payment(row, true)) :
        p.review ? btn("outline", "Allow paid use…", () => void payment(row, false)) : null);
  };

  /** @param {AgentRow[]} rows @param {number} t */
  const ordersOf = (rows, t) => {
    const agents = new Set(rows.filter((r) => r.priority && (r.priority.policy || !r.off)).map((r) => r.agent));
    if (!agents.size) return null;
    return m("section", { class: "acl-orders", "data-key": "orders" },
      m("h3", { class: "acl-h3" }, "Automatic account selection"),
      m("p", { class: "acl-quiet" }, "Set an order here, then choose Automatic in a chat’s model picker. A manual pick overrides the order."),
      ...[...agents].map((agent) => {
        const group = rows.filter((r) => r.agent === agent && r.priority);
        const first = group[0];
        const p = /** @type {NonNullable<AgentRow["priority"]>} */ (first.priority);
        const order = (p.policy?.order || []).map((id) => group.find((r) => r.upstream === id)).filter((r) => r != null);
        return m("div", { class: "acl-quiets", "data-key": agent },
          m("div", { class: "acl-qr" },
            m("div", { class: "acl-who" },
              m("div", { class: "acl-name" }, first.agentName),
              m("p", { class: "acl-quiet" }, order.length ? order.map((r) => r.label).join(" → ") : "No order set")),
            btn("secondary", p.policy ? "Edit order" : "Set order", () => editOrder(group))),
          ...order.map((r) => billingRow(r, t)));
      }),
      m("p", { class: "acl-quiet" },
        m("a", { href: routeFor("settings", { section: "providers" }) }, rows.find((r) => r.priority)?.priority?.failover ? "Backups on" : "Backups off"),
        " · ", m("a", { href: routeFor("settings", { section: "experimental" }) },
          rows.find((r) => r.priority)?.priority?.askHandoff ? "Ask before a handoff" : "Automatic handoff when history fits")));
  };

  /** An account's name and plan. @param {AgentRow[]} rows @param {AgentRow} r */
  const nameOf = (rows, r) => {
    const plan = planTag(whoOf(r));
    return m("div", { class: "acl-name" }, cardName(rows, r), plan ? m("span", { class: "acl-plan" }, plan) : null);
  };

  /** An account whose plan shows a window. @param {AgentRow[]} rows @param {AgentRow} r @param {Spender[]} spend @param {number} t */
  const card = (rows, r, spend, t) => {
    const a = /** @type {AccountView} */ (r.account);
    const tag = tagOf(a);
    const reads = readsAs(a, fullestOf(a));
    const tone = spentNow(a) ? " is-error" : reads === "warning" || reads === "covered" ? " is-warn" : "";
    const foot = footOf(rows, r, t);
    const credits = a.spent && (a.resetCredits?.available || 0) > 0 && r.here !== false;
    return m("section", { class: `acl-card${tone}`, "data-upstream": r.upstream },
      m("div", { class: "acl-head" },
        makerTile(m, makerOf({ model: "", agent: r.agent })),
        m("div", { class: "acl-who" }, nameOf(rows, r), m("div", { class: "acl-sub" }, [whoWords(r), spendWords(spend)].filter(Boolean).join(" · ")), shared.historyLine(r, "acl-sub")),
        tag ? m("span", { class: `acl-tag${tag.tone ? ` is-${tag.tone}` : ""}` }, tag.text) : null,
        ...accountButtons(r)),
      m("div", { class: "acl-wins" }, ...a.windows.filter((w) => w.state !== "reset").map((w) => winRow(a, w, t))),
      foot || credits
        ? m("div", { class: `acl-foot${foot?.tone ? ` is-${foot.tone}` : ""}` },
            foot ? glyph(foot.icon) : null,
            foot ? m("span", {}, foot.text) : null,
            credits ? btn("secondary", "Use a reset credit", () => void shared.resetCredit(r), { disabled: busy.has(r.upstream) }) : null)
        : null);
  };

  /** An account on that shows no window: why, and Check now or Sign in. @param {AgentRow[]} rows @param {AgentRow} r */
  const quietRow = (rows, r) => {
    const state = accountState(r);
    const a = r.account;
    const held = busy.has(r.upstream);
    const gone = r.here === false;
    const said = (/** @type {string} */ s) => (/[.!?]$/.test(s) ? s : `${s}.`);
    const words = gone
      ? "Its program isn't on this computer: Settings › Coding agents brings it back."
      : state === "signing"
        ? `Signing in · ${r.signingIn?.name || ""}`
        : state === "out"
          ? r.ways.length || !r.login ? "Nobody is signed in." : `Nobody is signed in. Run ${r.login} in a terminal, then Check now.`
          : state === "unknown"
            ? r.says === false ? "It doesn't say which account it runs on." : "Not heard from yet."
            : a?.noWindows
              ? said(a.noWindows)
              : signedInUnnamed(a) && r.says === false
                ? "Signed in. It doesn't say which account, or how much is left."
                : notYetWords(r);
    const act = gone
      ? null
      : state === "signing"
        ? btn("secondary", "Show", () => cb.signIn(r.upstream))
        : state === "out" && r.ways.length
          ? btn("default", "Sign in", () => cb.signIn(r.upstream), { disabled: held })
          : btn("secondary", held ? "Checking…" : "Check now", () => void checkOne(r, false), { disabled: held });
    const items = shared.items(r, gone);
    /** @type {HTMLElement | null} */
    const more = items.length ? iconBtn("ellipsis", "More", () => openMenu(items, { anchor: /** @type {HTMLElement} */ (more), align: "end", width: 220 }), { disabled: held }) : null;
    const who = state === "in" ? whoWords(r) : "";
    return m("div", { class: "acl-qr", "data-upstream": r.upstream },
      makerTile(m, makerOf({ model: "", agent: r.agent })),
      m("div", { class: "acl-who" }, nameOf(rows, r), m("div", { class: "acl-sub" }, who && !/^Signed in/.test(words) ? `${who} · ${words}` : words), shared.historyLine(r, "acl-sub")),
      act,
      more);
  };

  /** Spending now: each account's spenders under its name and plan, each opening its row of Now. @param {AgentRow[]} rows @param {Map<string, Spender[]>} spend */
  const spendingBox = (rows, spend) => {
    const groups = rows.filter((r) => spend.get(r.upstream)?.length).map((r) => {
      const plan = planTag(whoOf(r));
      return [
        m("div", { class: "acl-sba" }, plan ? `${shortName(rows, r)} · ${plan}` : shortName(rows, r)),
        ...(spend.get(r.upstream) || []).map((s) =>
          m("button", { class: "acl-sr", type: "button", onclick: () => cb.openNow(s.row), "data-key": s.key },
            makerMark(m, makerOf(s.on), { small: true, run: s.run, badge: s.waits ? "needs" : null }),
            m("span", { class: "acl-sr-t" }, s.title),
            s.role || s.waits ? m("span", { class: "acl-sr-k" }, [s.role, s.waits ? "waits" : ""].filter(Boolean).join(" · ")) : null)),
      ];
    });
    return m("div", { class: "acl-box" },
      m("div", { class: "acl-bh" }, glyph("activity"), "Spending now"),
      ...(groups.length ? groups.flat() : [m("p", { class: "acl-quiet" }, "Nothing is spending a plan now.")]));
  };

  /** The resets ahead. @param {AgentRow[]} rows @param {number} t */
  const resetsBox = (rows, t) => {
    const ahead = resetsAhead(rows, t);
    return m("div", { class: "acl-box" },
      m("div", { class: "acl-bh" }, glyph("clock3"), "Resets"),
      ahead.length
        ? m("div", { class: "acl-cal" }, ...ahead.flatMap((x) => [
            m("span", { class: "acl-cal-t" }, whenWords(x.at, t)),
            m("span", { class: "acl-cal-w" }, x.spent ? m("span", { class: "acl-dot", title: "Spent until then" }) : null, x.words),
          ]))
        : m("p", { class: "acl-quiet" }, "No reset ahead is known yet."));
  };

  /** How a bar reads, on a bar of its own. */
  const readingBox = () =>
    m("div", { class: "acl-box" },
      m("div", { class: "acl-bh" }, "Reading a bar"),
      m("span", { class: "acl-wb acl-sample", "aria-hidden": "true" }, m("span", { class: "acl-wf", style: "width:64%" }), m("span", { class: "acl-wp", style: "left:55%" })),
      m("p", { class: "acl-quiet" }, "The tick marks where an even pace would be by now. A fill past the tick means the window is being spent faster than it lasts. Bars turn amber from 80% and red when spent."));

  /** Nobody signed in to any account: the agents whose plans report limits, each with what signs it in. */
  const emptyState = () => {
    const entries = cb.agents.now()?.entries || [];
    const rows = keeper.rows();
    const signs = SIGN_INS.map((s) => {
      const e = entries.find((x) => x.id === s.id);
      if (!e) return null;
      const r = agentRowOf(e, rows);
      const act = r.act;
      const go = !act
        ? null
        : act.kind === "download"
          ? m("a", { class: "zc-btn zc-btn-v-secondary zc-btn-s-sm", href: act.url, target: "_blank", rel: "noopener" }, act.label)
          : btn(act.kind === "sign-in" ? "default" : "secondary", act.label, () => {
              if (act.kind === "sign-in") cb.signIn(String(act.upstream));
              else if (act.kind === "install") cb.install(e.id);
              else if (act.kind === "connect") void call(`/coding-agents/${encodeURIComponent(e.id)}/connect`, { method: "POST" }).then((l) => cb.agents.keep(l), (err) => toast(String(err?.message || err), "err"));
            });
      return m("div", { class: "acl-qr", "data-agent": e.id },
        makerTile(m, makerOf({ model: "", agent: e.id })),
        m("div", { class: "acl-who" }, m("div", { class: "acl-name" }, e.name || e.id), m("div", { class: "acl-sub" }, r.state === "signed-out" || r.state === "connected" ? s.words : `${s.words} · ${r.words}`)),
        go);
    }).filter(Boolean);
    return m("div", { class: "acl-empty" },
      m("div", { class: "acl-big", "aria-hidden": "true", html: ICONS.gauge }),
      m("h3", {}, "No coding agent is signed in"),
      m("p", { class: "acl-quiet" }, "Sign in to one and its plan shows here: how much is left, when it resets, and which chats are spending it."),
      signs.length ? m("div", { class: "acl-quiets" }, ...signs) : m("p", { class: "acl-quiet" }, entries.length ? "" : "Reading your coding agents…"),
      m("p", { class: "acl-off" }, "Chats on an API key cost money rather than plan time. What they cost is in ", m("a", { href: routeFor("settings", { section: "usage" }) }, "Settings › Usage stats"), "."));
  };

  // ---- the head's acts ----------------------------------------------------------------------------------------------
  const checkedAt = m("span", { class: "acl-checked" });
  const checkAll = btn("secondary", "Check all", () => {
    for (const r of keeper.rows()) if (!r.off && r.here !== false && !busy.has(r.upstream) && (accountState(r) === "in" || accountState(r) === "unknown")) void checkOne(r, true);
  }, { icon: "refreshCw" });
  /** Add account: an agent that keeps more than one account here, asked of where there are several. */
  const addBtn = btn("secondary", "Add account", () => {
    const bases = basesOf(keeper.rows());
    if (bases.length === 1) return shared.add(bases[0]);
    openMenu(bases.map((b) => ({ label: `${b.agentName} account…`, onClick: () => shared.add(b) })), { anchor: addBtn, align: "end", width: 240 });
  }, { icon: "plus" });
  /** One account of each agent that keeps several, its Default first: what a new account is added beside. @param {AgentRow[]} rows */
  const basesOf = (rows) => {
    /** @type {Map<string, AgentRow>} */
    const by = new Map();
    for (const r of rows) {
      if (r.off || (r.style !== "folder" && r.style !== "key")) continue;
      const k = `${r.agent}|${r.type}`;
      if (!by.has(k) || (by.get(k)?.added && !r.added)) by.set(k, r);
    }
    return [...by.values()];
  };
  const headActs = m("span", { class: "acl-acts" }, checkedAt, checkAll, addBtn);
  if (cb.acts) cb.acts.append(headActs);

  // ---- the page -----------------------------------------------------------------------------------------------------
  const root = m("div", { class: "acl" });
  /** What was painted last: a read that changes nothing here paints nothing. */
  let painted = "";
  function paint() {
    if (menusOn.size) return;
    const t = clock();
    const rows = keeper.rows();
    const on = rows.filter((r) => !r.off);
    // Before the key: a check it starts is drawn as under way at once.
    freshenStale(on, t);
    const spend = spendersOf(cb.now(), new Set(on.map((r) => r.upstream)));
    const offNames = [...new Set([
      ...rows.filter((r) => r.off).map((r) => cardName(rows, r)),
      ...(cb.agents.now()?.entries || []).filter((e) => e.state === "off").map((e) => String(e.name || e.id)),
    ])];
    const key = JSON.stringify([rows, [...busy], [...spend].map(([u, l]) => [u, l.map((s) => [s.key, s.title, s.run, s.waits, s.role, s.on])]), offNames, cb.agents.now()?.entries?.length ?? -1, Math.floor(t / 60_000)]);
    if (key === painted) return;
    painted = key;
    const signedIn = on.some((r) => accountState(r) === "in");
    headActs.hidden = !signedIn;
    const put = (/** @type {any[]} */ kids) => (io.h ? root.replaceChildren(...kids) : morphChildren(root, kids));
    if (!signedIn) {
      const orders = rows.some((r) => r.priority?.policy) && ordersOf(rows, t);
      put(orders ? [emptyState(), orders] : [emptyState()]);
      return;
    }
    const carded = on.filter((r) => accountState(r) === "in" && r.account && (r.account.windows.some((w) => w.state !== "reset") || r.account.spent));
    const quiet = on.filter((r) => !carded.includes(r));
    const ages = carded.map((r) => Number(r.account?.at) || 0).filter(Boolean);
    checkedAt.replaceChildren(carded.some((r) => busy.has(r.upstream)) ? "Checking…" : ages.length ? `Checked ${ago(Math.min(...ages), t)}` : "");
    checkAll.toggleAttribute?.("disabled", on.every((r) => busy.has(r.upstream)));
    addBtn.hidden = !basesOf(rows).length;
    put([
      m("div", { class: "acl-main", "data-key": "main" },
        ...carded.map((r) => card(rows, r, spend.get(r.upstream) || [], t)),
        quiet.length ? m("h3", { class: "acl-h3" }, "Plans that don't report limits") : null,
        quiet.length ? m("div", { class: "acl-quiets" }, ...quiet.map((r) => quietRow(rows, r))) : null,
        ordersOf(rows, t),
        offNames.length
          ? m("p", { class: "acl-off" }, `Off: ${offNames.join(", ")}. Their programs and switches stay in `, m("a", { href: routeFor("settings", { section: "agents" }) }, "Settings › Coding agents"), ".")
          : null),
      m("aside", { class: "acl-side", "data-key": "side" }, spendingBox(on, spend), resetsBox(on, t), readingBox()),
    ]);
  }

  body.replaceChildren(root);
  paint();
  // Each new read of the accounts or the agents is drawn while the page shows, and Now is looked at every TICK_MS; a
  // page left lets go of all three. While hidden, skips redundant ticks and repaints once on visibility restore.
  /** @type {(() => void)[]} */
  const offs = [];
  const paintKey = Symbol("accounts-paint");
  const drawn = () => {
    if (root.isConnected === false) return void offs.splice(0).forEach((off) => off());
    whenPageShown(paintKey, () => {
      if (root.isConnected !== false) paint();
    });
  };
  offs.push(keeper.listen(drawn), cb.agents.listen(drawn), every(drawn, TICK_MS));
  return { paint };
}
