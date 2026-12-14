// @ts-check
import { h } from "../../lib/dom.js";
import { accountState, fullestOf, maskEmail, paymentExpiry, percentWords, whenWords, whoOf, windowName } from "../../lib/accounts.js";
import { api } from "./api.js";
import { changePaidUse } from "./paid-use.js";
import { ICONS } from "./icons.js";
import { routeFor } from "./router.js";
import { dialog } from "./ui.js";

/** @typedef {import("../../lib/accounts.js").AgentRow} AgentRow */
/** @typedef {import("../../lib/accounts.js").AccountOrder} AccountOrder */
/** @typedef {import("../composer/model.js").AccountChoice} AccountChoice */

/** @param {AgentRow} row @param {AccountChoice} choice @param {AccountOrder | null} was @param {typeof api} [call] */
export function previewAccounts(row, choice, was, call = api) {
  const { session, model, effort, codexSpeed } = choice;
  return call(`/account-priorities/${encodeURIComponent(row.agent)}/preview`, {
    method: "POST", body: session ? { session, model, was } : { model, effort, codexSpeed, was },
  });
}

/** @param {AgentRow[]} group @param {any} result */
export function accountSummary(group, result) {
  const label = (/** @type {string} */ id) => group.find((r) => r.upstream === id)?.label || id;
  return [
    result.current && `Current · ${label(result.current)}`,
    result.chosen ? `Next turn · ${label(result.chosen.upstream)}` : "No eligible account",
    result.backup && `Backup · ${label(result.backup)}`,
  ].filter(Boolean).join("   ");
}

/** @param {AgentRow} row @param {number} now @param {boolean} showApproval */
function details(row, now, showApproval) {
  const identity = whoOf(row);
  const state = accountState(row);
  if (state !== "in") return { off: "Off", signing: "Signing in", out: "Signed out", unknown: "Sign-in unverified" }[state];
  const payment = row.priority?.payment;
  const plan = fullestOf(row.account);
  const billing = payment?.billing;
  const until = paymentExpiry(payment, now);
  return [identity?.organization || (identity?.email && maskEmail(identity.email)),
    billing === "plan" ? "Included plan" : billing === "metered" ? "Metered API" : billing === "extra" ? "Extra usage" : "Billing unverified",
    showApproval && (until && until > now ? `Approved until ${whenWords(until, now)}` : payment?.review ? "Needs approval" : ""),
    plan && plan.usedPercent != null && `${percentWords(plan)} of ${windowName(plan)} used`,
    plan?.resetsAt && plan.resetsAt > now && `resets ${whenWords(plan.resetsAt, now)}`,
  ].filter(Boolean).join(" · ");
}

/** @param {AgentRow[]} group @param {{ h?: typeof h, api?: typeof api, dialog?: typeof dialog,
 * toast?: (msg: string) => void, clock?: () => number, choice?: AccountChoice, preview?: Promise<any>, onClose?: () => void }} [io] */
export function accountOrderDialog(group, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const { choice } = io;
  const first = group[0];
  const { agent, agentName, priority } = first;
  if (!priority) return;
  const active = choice?.automatic === agent;
  let was = priority.policy;
  const order = [...(was?.order || [])];
  const label = (/** @type {string} */ id) => group.find((r) => r.upstream === id)?.label || id;
  const list = m("div", { class: "acl-quiets", role: "list", "aria-label": "Account order" });
  const status = m("div", { class: "acl-quiet acl-announcement", role: "status", "aria-atomic": "true" });
  const error = m("p", { class: "cag-error", role: "alert" });
  const result = m("div", { class: "acl-result", role: "status" });
  const paid = m("div", { class: "acl-paid" });
  const clock = io.clock || Date.now;
  let saving = false;
  let closed = false;
  let generation = 0;
  const check = (/** @type {string} */ cls, value = false) => {
    const el = /** @type {HTMLInputElement} */ (m("input", { type: "checkbox", class: cls }));
    el.checked = value;
    return el;
  };
  const back = check("acl-return", was?.returnToPrimary);
  const stop = check("acl-stop", was?.onPaymentDenied === "stop");
  const block = check("acl-block-paid", was?.blockPaid || was?.monthlyLimitCents != null);
  const recovery = check("mp-recovery", choice?.recovery);
  const dirty = () => order.length !== (was?.order.length || 0) || order.some((id, i) => id !== was?.order[i]) ||
    back.checked !== !!was?.returnToPrimary || stop.checked !== (was?.onPaymentDenied === "stop") ||
    block.checked !== (!!was?.blockPaid || was?.monthlyLimitCents != null);
  const notice = m("p", { class: "acl-quiet" });
  const describeBlock = () => notice.replaceChildren((was?.monthlyLimitCents != null && block.checked
    ? "Your previous spending limit blocks all automatic paid use. " : "") +
    "Turning this off still requires separate approval for each paying account. There is no guaranteed spending cap.");

  /** @param {Promise<any>} [pending] */
  async function preview(pending) {
    if (!choice) return false;
    const ticket = ++generation;
    if (dirty() || !was) {
      result.replaceChildren(dirty() ? "Save the order to check the next turn." : "Include accounts and save an order to use Automatic.");
      return false;
    }
    result.replaceChildren("Checking accounts…");
    try {
      const out = await (pending || previewAccounts(first, choice, was, call));
      if (closed || ticket !== generation) return false;
      if (choice.session && out.active !== active) throw new Error("The chat’s account setting changed. Open the picker again.");
      result.replaceChildren(
        m("div", { class: "acl-rank" },
          out.current && out.current !== out.chosen?.upstream ? m("span", {}, `Current · ${label(out.current)}`) : null,
          m("strong", {}, out.chosen ? `${active ? "Next turn" : "Automatic would use"} · ${label(out.chosen.upstream)}` : "No eligible account"),
          out.backup ? m("span", {}, `Backup · ${label(out.backup)}`) : null),
        ...(out.rows || []).filter((/** @type {any} */ r) => r.reason).map((/** @type {any} */ r) =>
          m("div", { class: "acl-quiet" }, `${label(r.upstream)} · ${r.reason}${r.stop ? " · Stops here" : ""}`)),
        ...(!out.chosen && out.rows?.length ? [m("div", {}, "You can save this choice. A turn needs an eligible account before it can start.")] : []),
        ...(!out.rows?.length && out.error ? [m("div", {}, out.error)] : []));
      return !!out.chosen || !!out.rows?.length;
    } catch (/** @type {any} */ e) {
      if (!closed && ticket === generation) result.replaceChildren(String(e?.message || e));
      return false;
    }
  }

  const button = (/** @type {string} */ text, /** @type {() => void} */ onclick, disabled = false) =>
    m("button", { class: "zc-btn zc-btn-v-outline zc-btn-s-sm", type: "button", onclick, ...(disabled && { disabled: "" }) }, text);
  const editor = m("fieldset", { class: "acl-editor" });
  const recheck = button("Check again", () => { if (!saving) void preview(); });
  const saveOrder = button("Save order", () => void save());
  let lastPayment = "";
  function drawPayment() {
    if (!choice) return false;
    const now = clock();
    const canApprove = !dirty();
    const rows = (was?.order || []).flatMap((id) => {
      const row = group.find((r) => r.upstream === id);
      const p = row?.priority?.payment;
      if (!row || !p) return [];
      const until = paymentExpiry(p, now);
      const active = !!until && until > now;
      return active || (p.review && canApprove) ? [{ row, p, active, until }] : [];
    });
    const key = JSON.stringify(rows.map(({ row, p }) => [row.upstream, row.label, p.billing, p.until, p.review]));
    if (key === lastPayment) return false;
    lastPayment = key;
    const focused = paid.contains(document.activeElement) ? document.activeElement?.getAttribute("data-account") : null;
    /** @type {HTMLElement | undefined} */
    let target;
    paid.replaceChildren(...rows.map(({ row, p, active, until }) => {
      const act = button(active ? "Revoke" : "Allow paid use…", () => void submit(async () => {
        const changed = await changePaidUse(row, active, io);
        if (!changed || closed) return;
        status.replaceChildren(active ? changed.note : `${row.label} · Payment approval updated.`);
        group = group.map((r) => r.upstream === row.upstream && r.priority && r.priority.payment.until === p.until && r.priority.payment.review === p.review
          ? { ...r, priority: { ...r.priority, payment: changed.payment } } : r);
        if (drawPayment()) void preview();
      }));
      act.classList.add("acl-paid-action");
      act.setAttribute("aria-label", `${act.textContent} · ${row.label}`);
      act.setAttribute("data-account", row.upstream);
      act.setAttribute("data-writes", "");
      if (focused === row.upstream) target = act;
      const note = active ? `Approved until ${whenWords(Number(until), now)}` : p.billing === "extra" ? "Extra usage" : "Metered API";
      return m("div", { class: "acl-save-order" }, m("span", {}, `${row.label} · ${note}`), act);
    }));
    if (focused) (target || recheck).focus();
    return true;
  }

  function update() {
    describeBlock();
    if (!choice) return;
    saveOrder.toggleAttribute("disabled", !dirty());
    drawPayment();
    void preview();
  }
  for (const el of [back, stop, block]) el.addEventListener("change", update);

  /** @type {{ id: string, start: number } | null} */
  let lifted = null;
  let dragged = "";
  function cancelLift() {
    if (!lifted) return;
    const { id, start } = lifted;
    lifted = null;
    move(id, start);
  }
  function move(/** @type {string} */ id, /** @type {number} */ to) {
    if (to < 0 || to >= order.length || saving) return;
    order.splice(order.indexOf(id), 1);
    order.splice(to, 0, id);
    draw(id);
    status.replaceChildren(`${label(id)} moved to position ${to + 1} of ${order.length}.`);
    update();
  }
  function draw(focus = "") {
    const ids = [...order, ...group.map((r) => r.upstream).filter((id) => !order.includes(id))];
    const controls = new Map();
    list.replaceChildren(...ids.map((id, i) => {
      const row = group.find((r) => r.upstream === id);
      const name = label(id);
      const selected = i < order.length;
      const picked = lifted?.id === id;
      const toggle = () => {
        lifted = picked ? null : { id, start: i };
        status.replaceChildren(picked ? `${name} placed at ${i + 1} of ${order.length}.` : `${name} picked up. Move with the arrow keys. Escape cancels.`);
        draw(id);
      };
      const key = (/** @type {KeyboardEvent} */ e) => {
        if (e.key === "Escape" && picked) cancelLift();
        else if (e.key === " " || e.key === "Enter") { if (!e.repeat) toggle(); }
        else if ((picked || e.altKey) && ["ArrowUp", "ArrowDown"].includes(e.key)) move(id, i + (e.key === "ArrowUp" ? -1 : 1));
        else return;
        e.preventDefault();
        e.stopPropagation();
      };
      const grip = selected ? m("button", { type: "button", class: "cag-icon acl-grip", draggable: "true",
        "aria-label": `Reorder ${name}, position ${i + 1} of ${order.length}`, "aria-pressed": String(picked),
        onclick: toggle, onkeydown: key,
        ondragstart: (/** @type {DragEvent} */ e) => { dragged = id; e.dataTransfer?.setData("text/plain", name); },
        ondragend: () => { dragged = ""; } },
        m("span", { class: "cag-glyph", "aria-hidden": "true", html: ICONS.gripVertical })) : null;
      const include = button(selected ? "Remove" : "Include", () => {
        lifted = null;
        if (selected) order.splice(i, 1);
        else order.push(id);
        draw(id);
        status.replaceChildren(`${name} ${selected ? "removed from" : "added to"} the order.`);
        update();
      }, !selected && !!row?.off);
      include.setAttribute("aria-label", `${selected ? "Remove" : "Include"} ${name}`);
      controls.set(id, grip || include);
      const arrow = (/** @type {number} */ n) => {
        const title = `Move ${name} ${n < 0 ? "up" : "down"}`;
        return m("button", { type: "button", class: "cag-icon", "aria-label": title, title,
          ...(i + n < 0 || i + n >= order.length ? { disabled: "" } : {}),
          onclick: () => { lifted = null; move(id, i + n); } },
          m("span", { class: "cag-glyph", "aria-hidden": "true", html: n < 0 ? ICONS.arrowUp : ICONS.arrowDown }));
      };
      return m("div", { class: "acl-qr" + (picked ? " acl-picked" : ""), role: "listitem",
        ondragover: (/** @type {DragEvent} */ e) => { if (selected && dragged) e.preventDefault(); },
        ondrop: (/** @type {DragEvent} */ e) => {
          if (!selected || !dragged) return;
          e.preventDefault();
          lifted = null;
          move(dragged, i);
          dragged = "";
        } },
        grip, m("div", { class: "acl-who" },
          m("div", { class: "acl-name" }, selected ? `${i + 1}. ${name}` : name),
          m("div", { class: "acl-quiet" }, row ? details(row, clock(), !choice) : "Unavailable")),
        m("div", { class: "acl-row-actions" }, selected ? arrow(-1) : null, selected ? arrow(1) : null, include));
    }));
    controls.get(focus)?.focus();
  }

  async function submit(/** @type {() => Promise<void>} */ fn) {
    if (saving) return;
    saving = true;
    editor.setAttribute("disabled", "");
    paid.setAttribute("aria-disabled", "true");
    recheck.setAttribute("aria-disabled", "true");
    recovery.disabled = true;
    error.replaceChildren();
    try {
      await fn();
    } catch (/** @type {any} */ e) {
      error.replaceChildren(String(e?.message || e));
      error.scrollIntoView({ block: "nearest" });
    } finally {
      saving = false;
      editor.removeAttribute("disabled");
      paid.removeAttribute("aria-disabled");
      recheck.removeAttribute("aria-disabled");
      recovery.disabled = false;
    }
  }
  const save = (disable = false) => submit(async () => {
    if (!disable && !order.length) throw new Error("Include at least one account.");
    const policy = disable ? null : {
      order: [...order], returnToPrimary: back.checked, onPaymentDenied: stop.checked ? "stop" : "skip",
      ...(block.checked && was?.monthlyLimitCents != null ? { monthlyLimitCents: was.monthlyLimitCents } : { blockPaid: block.checked }),
    };
    const saved = await call(`/account-priorities/${encodeURIComponent(agent)}`, { method: "PUT", body: { was, policy } });
    if (!choice) {
      d.close(true);
      io.toast?.(disable ? "Account order disabled. Pick an account in chats using this order." : "Order saved. Choose Automatic in the chat’s model picker to use it.");
      return;
    }
    was = saved.policy;
    lifted = null;
    status.replaceChildren("Order saved for all chats using Automatic.");
    draw();
    update();
  });
  const set = (/** @type {boolean} */ use) => submit(async () => {
    if (!choice) return;
    if (dirty()) throw new Error("Save the order first, or cancel to discard your edits.");
    if (use && !await preview()) {
      result.scrollIntoView({ block: "nearest" });
      return;
    }
    if (closed) return;
    if (await choice.save(use ? agent : null, use && recovery.checked, was) === false)
      throw new Error("The chat setting wasn’t saved. Check the current chat and try again.");
    d.close(true);
  });

  const link = (/** @type {string} */ section, /** @type {string} */ text) =>
    m("a", { href: routeFor("settings", { section }), onclick: () => d.close() }, text);
  const prerequisites = m("div", { class: "acl-requirements" },
    m("div", {}, m("span", {}, priority.failover ? "Backups on for this machine" : "Backups off. Only the model’s own account can run."),
      link("providers", "Backups")),
    m("div", {}, m("span", {}, priority.askHandoff ? "Ask before sharing chat history" : "A switch can share chat history without asking."),
      link("experimental", "Handoff settings")));
  editor.append(m("legend", {}, "Account order"),
    m("p", { class: "acl-quiet" }, "Drag or use the arrows. Press Space to pick up or drop, or Alt + ↑ / ↓ to move."),
    list, status,
    m("label", {}, back, " Return to the first account when its plan has room again"),
    m("label", {}, stop, " Stop instead of skipping an account without payment approval"),
    m("label", {}, block, " Block automatic paid use for this order"), notice);
  if (choice) editor.append(m("div", { class: "acl-save-order" }, saveOrder,
    m("a", { href: routeFor("library", { page: "accounts" }), onclick: () => d.close() }, "Manage paid use")));
  const d = (io.dialog || dialog)({
    title: choice ? `${agentName} accounts` : `${agentName} account order`, cls: "acl-sheet",
    description: "The first account is primary. All chats on Automatic share this order.",
    guard: () => {
      if (saving) return false;
      if (lifted) { cancelLift(); return false; }
      return true;
    },
    onClose: () => { closed = true; io.onClose?.(); },
    body: m("div", { class: "acl-order" },
      choice ? m("section", { class: "acl-preview" },
        m("div", { class: "acl-save-order" }, m("strong", {}, active ? "Automatic" : `Manual · ${first.label}`),
          recheck),
        m("p", { class: "acl-quiet" }, `${choice.model} · Same model and effort on Automatic`), result, paid) : null,
      prerequisites, editor,
      choice ? m("div", { class: "acl-chat-rule" },
        m("strong", {}, "This chat only"),
        m("label", {}, recovery, " Continue in one new turn after a plan limit interrupts work"),
        m("p", { class: "acl-quiet" }, "If Filament can’t verify what finished, it pauses for you. The current turn keeps its account.")) : null,
      error),
    actions: [
      { label: "Cancel", variant: "outline", onClick: () => { if (!saving) d.close(true); } },
      ...(choice ? [
        ...(active ? [{ label: "Use manual", variant: "outline", onClick: () => void set(false) }] : []),
        { label: active ? "Save automatic" : "Use automatic", onClick: () => void set(true) },
      ] : [
        ...(was ? [{ label: "Disable", variant: "outline", onClick: () => void save(true) }] : []),
        { label: "Save order", onClick: () => void save() },
      ]),
    ],
  });
  draw();
  describeBlock();
  saveOrder.toggleAttribute("disabled", true);
  if (!choice) return;
  drawPayment();
  void preview(io.preview);
  return (/** @type {AgentRow[]} */ rows) => {
    if (closed) return;
    group = rows.filter((r) => r.agent === agent && r.priority);
    if (drawPayment()) void preview();
  };
}
