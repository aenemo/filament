// @ts-check
import { h } from "../../lib/dom.js";
import { accountState, offered } from "../../lib/accounts.js";
import { ICONS } from "../lib/icons.js";
import { pickable, priceLine } from "../lib/families.js";

/** @typedef {import("../lib/subagents.js").WorkerChoice} Worker */
/** @typedef {import("../../lib/accounts.js").AgentRow} Account */
/** @typedef {import("../lib/families.js").Family} Family */
/** @typedef {{ model: string, account: string, upstream: string, history: string | null, version: string, chatChanged?: boolean }} Preview */
/** @typedef {{ accounts: () => Account[], families: () => Family[], add: (row: Account) => void, signIn: (id: string) => void, share: (row: Account) => Promise<void>, check: (row: Account) => Promise<void>, refresh: () => Promise<void>, call: (path: string, init?: any) => Promise<any>, toast: (text: string, kind?: string) => void, focus: () => void }} Actions */

/** @param {Worker} worker @param {Account[]} rows @param {Family[]} families */
function routes(worker, rows, families) {
  const accounts = new Map(rows.map((r) => [r.upstream, r]));
  const origin = accounts.get(worker.upstream);
  const privateRows = rows.filter((r) => r.type === "codex" && r.here !== false && !r.off && r.workerHistory === "separate" && r.workerFor === worker.upstream);
  const models = pickable(families).flatMap((f) => {
    const row = accounts.get(f.upstream);
    if (f.noTools || f.onMachine || row?.off || row?.workerHistory === "blocked") return [];
    if (f.codingAgent && (!row || !offered(rows, f.upstream))) return [];
    if (row?.type === "codex" && (!row.workerHistory || accountState(row) !== "in")) return [];
    return f.members.map(({ id }) => ({
      id, label: [row?.label || f.upstream, id].join(" · "), history: row?.workerHistory,
      upstream: f.upstream, price: priceLine(f),
    }));
  });
  const privateModels = models.filter((m) => privateRows.some((r) => r.upstream === m.upstream && r.workerReady));
  const same = privateModels.find((m) => m.id.slice(m.id.indexOf("/") + 1) === worker.model.slice(worker.model.indexOf("/") + 1));
  if (same) privateModels.unshift(...privateModels.splice(privateModels.indexOf(same), 1));
  const other = models.filter((m) => m.id !== worker.model && !privateModels.includes(m));
  return { origin, privateRows, privateModels, other };
}

/** @param {Actions} io */
export function createWorkerDock(io) {
  const el = h("div", { class: "worker-dock hidden" });
  /** @type {Map<string, ReturnType<typeof workerCard>>} */
  const cards = new Map();
  let open = "";
  /** @param {string} id */
  function show(id) {
    open = id;
    for (const [key, card] of cards) card.expand(key === id);
    cards.get(id)?.focus();
  }
  /** @param {Worker[]} rows */
  function paint(rows) {
    const ids = new Set(rows.map((c) => c.id));
    for (const [id, card] of cards) {
      if (ids.has(id)) continue;
      card.remove();
      cards.delete(id);
      if (id === open) open = "";
    }
    el.classList.toggle("hidden", !rows.length);
    for (const row of rows) {
      let card = cards.get(row.id);
      if (!card) {
        if (!open) open = row.id;
        card = workerCard(row, io, () => show(row.id), () => { open = ""; });
        cards.set(row.id, card);
        el.append(card.el);
      }
      card.update(row, open === row.id);
    }
  }
  return { el, paint, show };
}

/** @param {Worker} initial @param {Actions} io @param {() => void} reopen @param {() => void} folded */
function workerCard(initial, io, reopen, folded) {
  let worker = initial;
  const base = "/sessions/" + encodeURIComponent(worker.chainId) + "/worker-choices/" + encodeURIComponent(worker.id);
  const role = worker.kind.charAt(0).toUpperCase() + worker.kind.slice(1);
  let expanded = false;
  let removed = false;
  let busy = false;
  let generation = 0;
  let key = "";
  /** @type {Family[] | undefined} */
  let lastFamilies;
  let mode = "private";
  /** @type {Map<string, string>} */
  const picks = new Map();
  const el = h("section", { class: "worker-card", "aria-label": role + " history" });
  const summary = h("button", { class: "worker-reopen", type: "button", onclick: reopen });
  const title = h("strong", {}, role + " is waiting");
  const details = h("div", { class: "worker-task" }, worker.description, worker.writes ? " · Can edit" : "");
  const options = h("div", { role: "radiogroup", "aria-label": "Where should this worker run?" });
  const note = h("div", { class: "worker-note", role: "status" });
  const primary = h("button", { type: "button", class: "inst-btn is-primary", disabled: "" });
  const cancel = h("button", { type: "button", class: "inst-btn", onclick: () => void answer(null) }, "Cancel worker");
  const close = h("button", { type: "button", class: "worker-close", html: ICONS.x, "aria-label": "Collapse worker choices", onclick: fold });
  const body = h("div", { class: "worker-body" },
    h("div", { class: "worker-head" }, h("span", { class: "worker-lock", html: ICONS.lock, "aria-hidden": "true" }),
      h("div", {}, title, details), close),
    options, note, h("div", { class: "worker-actions" }, cancel, primary));
  body.classList.add("hidden");
  el.append(summary, body);
  body.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      fold();
    }
  });

  function fold() {
    folded();
    expand(false);
    summary.focus();
  }
  function focus() {
    (expanded ? options.querySelector("input:checked") || close : summary).focus();
  }
  /** @param {boolean} value */
  function expand(value) {
    if (expanded === value) return;
    expanded = value;
    body.classList.toggle("hidden", !expanded);
    summary.classList.toggle("hidden", expanded);
    draw();
  }
  /** @param {string} text @param {(() => void) | null} act */
  function action(text, act) {
    primary.textContent = text;
    primary.disabled = !act;
    primary.onclick = act;
  }
  /** @param {Preview | null} target */
  async function answer(target) {
    if (busy || removed || (target && worker.state !== "waiting")) return;
    busy = true;
    const focused = el.contains(document.activeElement);
    generation++;
    primary.disabled = cancel.disabled = true;
    note.textContent = target ? "Checking the account…" : "Cancelling…";
    try {
      const payload = target ? { answer: "start", model: target.model, version: target.version } : { answer: "cancel" };
      const { choice } = await io.call(base, { method: "POST", body: payload });
      if (!removed) {
        if (focused && (el.contains(document.activeElement) || document.activeElement === document.body)) io.focus();
        io.toast(target ? role + " started on " + choice.account + " · " + choice.model : role + " cancelled");
      }
    } catch (e) {
      if (!removed) {
        io.toast(String(e instanceof Error ? e.message : e), "err");
        const row = target?.history && io.accounts().find((r) => r.upstream === target.upstream);
        if (row && /** @type {any} */ (e)?.status === 409) await io.check(row);
      }
    } finally {
      await io.refresh();
      busy = false;
      if (!removed) draw();
    }
  }

  /** @param {{ id: string, price: string, upstream: string, history?: string }} model @param {number} ticket */
  async function preview({ id: name, price, upstream, history }, ticket) {
    note.textContent = "Checking " + name + "…";
    action("Checking…", null);
    try {
      const { target } = await io.call(base + "?model=" + encodeURIComponent(name));
      if (generation !== ticket) return;
      if (target.model !== name || !target.version || target.upstream !== upstream || target.history !== (history || null))
        throw new Error("The account changed. Check the profile again.");
      note.textContent = [target.chatChanged ? "The chat has newer messages. Review them before starting." : "", target.account, target.model, target.history === "shared" ? "Visible in Codex Recents" : "",
        price && price !== "Coding agent" ? price : "Account charges may apply"].filter(Boolean).join(" · ");
      action("Start " + role, () => { if (ticket === generation) void answer(target); });
    } catch (e) {
      if (generation !== ticket) return;
      note.textContent = String(e instanceof Error ? e.message : e);
      action("Check again", draw);
    }
  }

  function draw() {
    const ticket = ++generation;
    if (removed || !expanded) return;
    const { origin, privateRows, privateModels, other } = routes(worker, io.accounts(), io.families());
    const shared = origin?.workerHistory === "shared";
    const profile = privateRows.find((r) => !r.workerReady || accountState(r) !== "in");
    const pending = worker.state !== "waiting" || busy;
    cancel.disabled = busy;
    const focused = options.contains(document.activeElement);
    const selectFocused = document.activeElement?.tagName === "SELECT";
    const models = mode === "private" ? privateModels : mode === "other" ? other : [];
    const pick = models.find((m) => m.id === picks.get(mode)) || models[0];
    /** @param {string} value @param {string} heading @param {string} hint */
    const option = (value, heading, hint) => {
      const selected = mode === value;
      const input = h("input", { type: "radio", name: worker.id, value, checked: selected ? "" : null,
        disabled: pending ? "" : null, onchange: () => { mode = value; draw(); } });
      const label = h("label", { class: "worker-radio" }, input, h("span", {},
        h("strong", {}, heading), value === "private" ? h("small", {}, "Recommended") : null,
        h("span", { class: "worker-hint" }, hint)));
      const box = h("div", { class: "worker-option" + (selected ? " is-picked" : "") }, label);
      if (selected && models.length) {
        const select = h("select", { "aria-label": heading, disabled: pending ? "" : null },
          models.map((m) => h("option", { value: m.id }, m.label)));
        select.value = pick.id;
        select.onchange = () => { picks.set(value, select.value); draw(); };
        box.append(select);
      }
      return box;
    };
    options.replaceChildren(
      option("private", "Keep workers private", "Sign in once with the same account. New workers use a separate Codex profile outside your personal Recents."),
      option("share", worker.account === "Codex" ? "Use this Codex profile" : "Use " + worker.account + " in Codex", shared ? "Workers appear in this profile’s Recents." : "Sharing applies to this account across chats. You’ll confirm it separately."),
      option("other", "Use another model", "Only for this worker. Your chat model stays the same."));
    if (focused && !pending) (selectFocused && options.querySelector("select") || options.querySelector("input:checked"))?.focus();
    note.textContent = "";
    if (pending) {
      note.textContent = worker.state === "paused" ? "Resume the turn to choose a model." : "Checking the account…";
      action(worker.state === "paused" ? "Paused" : "Please wait…", null);
    } else if (mode === "share" && origin && accountState(origin) !== "in") {
      action(origin.signingIn ? "Resume sign-in" : "Sign in to " + origin.label, () => io.signIn(origin.upstream));
    } else if (mode === "share") {
      if (shared) void preview({ id: worker.model, upstream: worker.upstream, history: "shared", price: "" }, ticket);
      else if (origin?.workerHistory === "blocked") action("Review sharing…", () => void io.share(origin));
      else action("Account unavailable", null);
    } else if (pick) void preview(pick, ticket);
    else if (mode === "other") action("No other model available", null);
    else if (profile) {
      note.textContent = "Sign in to " + profile.label + " with the same Codex account, then return here to review the worker.";
      action(profile.signingIn ? "Resume sign-in" : "Sign in to " + profile.label, () => io.signIn(profile.upstream));
    } else if (privateRows.length) {
      note.textContent = "No worker model is available on the separate profile yet.";
      action("Check again", async () => {
        action("Checking…", null);
        await io.check(privateRows[0]);
        if (ticket === generation) draw();
      });
    } else if (origin) action("Set up private workers…", () => io.add(origin));
    else action("Account unavailable", null);
  }

  return {
    el, expand, focus,
    /** @param {Worker} next @param {boolean} visible */
    update(next, visible) {
      worker = next;
      const stamp = JSON.stringify([worker.state, io.accounts().map((r) => [r.upstream, r.label, r.off, r.workerHistory, r.workerFor, r.workerReady, r.here, accountState(r)])]);
      summary.textContent = role + " · " + worker.description + " · " + (worker.state === "paused" ? "Paused" : "Review account");
      if (stamp === key && visible === expanded && lastFamilies === io.families()) return;
      key = stamp;
      lastFamilies = io.families();
      if (expanded === visible) draw();
      else expand(visible);
    },
    remove() {
      removed = true;
      generation++;
      el.remove();
    },
  };
}
