// @ts-check
// What can be done with a coding agent's account (HarnessV3-ACP AC3-7), one set of acts for every page that shows one —
// Settings › Coding agents and the Library's Accounts & limits: its route asked (Turn off, Turn on, Cancel a sign-in,
// Sign out), Check now, one of a spent plan's reset credits, an account added (named, then signed in at once), renamed
// or removed, and its ⋯ menu. While an act runs its account is busy (`busy`: its buttons wait); while a menu of the
// page's is open the page stands as it is (`menusOn`), then draws what was read meanwhile — a card drawn anew under a
// menu took its ⋯ away, and the menu with it (the owner's of 11-05: every menu here closed a couple of seconds after
// it opened, at the accounts' next read). Built with an injected `h`, `api`, menu and dialogs, so it runs on the fake DOM.
import { h } from "../../lib/dom.js";
import { accountName, accountState, cap, whoOf } from "../../lib/accounts.js";
import { api } from "./api.js";
import { confirmDialog, dialog, menu } from "./ui.js";

/** @typedef {import("../../lib/accounts.js").AgentRow} AgentRow */
/** @typedef {import("../../lib/accounts.js").AccountKeeper} AccountKeeper */

/** @param {unknown} e */
const errText = (e) => String(/** @type {any} */ (e)?.message || e);

/**
 * @param {{ keeper: AccountKeeper, signIn: (upstream: string) => void, useResetCredit: (upstream: string) => Promise<unknown>,
 *   toast: (msg: string, kind?: string) => void, paint: () => void }} cb
 *   `signIn`: the sign-in sheet, for an account; `useResetCredit`: one of a Codex account's reset credits, once the
 *   person says so; `paint`: the page drawn again
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, confirm?: typeof confirmDialog, dialog?: typeof dialog, menu?: typeof menu }} [io]
 */
export function accountActs(cb, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const ask = io.confirm || confirmDialog;
  const openDialog = io.dialog || dialog;
  const menuOf = io.menu || menu;
  const { keeper, toast, paint } = cb;
  /** The accounts a person is acting on (a check, a sign-out…), by upstream: their buttons wait. @type {Set<string>} */
  const busy = new Set();
  /** The ⋯ buttons a menu of the page's stands on. @type {Set<HTMLElement>} */
  const menusOn = new Set();

  /** @param {any[]} items @param {{ anchor: HTMLElement, align?: "start" | "end", width?: number }} o */
  const openMenu = (items, o) => {
    // A second press on its ⋯ closes the menu there, and opens none.
    if (menusOn.has(o.anchor)) return void menuOf(items, o);
    menusOn.add(o.anchor);
    const letGo = () => {
      menusOn.delete(o.anchor);
      paint();
    };
    menuOf(items, { ...o, onClose: () => {
      // A press elsewhere closed it: the page holds until that press ends, so the button it began on is the one it
      // ends on.
      const ev = typeof window === "undefined" ? null : window.event;
      if (ev?.type !== "pointerdown") return letGo();
      const later = () => {
        window.removeEventListener("pointerup", later, true);
        window.removeEventListener("pointercancel", later, true);
        setTimeout(letGo, 0);
      };
      window.addEventListener("pointerup", later, true);
      window.addEventListener("pointercancel", later, true);
    } });
  };

  /** @param {AgentRow} r @param {string} cls @param {boolean} [explain] */
  const historyLine = (r, cls, explain = false) => {
    if (!r.workerHistory) return null;
    const profile = r.workerHistory === "blocked" && keeper.rows().find((a) => a.workerFor === r.upstream);
    if (profile) {
      const status = profile.off ? "Turn this profile on to use it." : profile.workerReady && profile.workerHistory === "separate" && accountState(profile) === "in"
        ? "New workers use this profile automatically." : "Sign in with the same Codex account to finish setup.";
      return m("div", { class: cls, title: status }, `Worker history · Private (${profile.label})${explain ? ". " + status : ""}`);
    }
    const hint = {
      blocked: "Set up private workers to keep them out of personal Recents. To allow sharing, open More.",
      separate: "Workers stay out of your personal Codex Recents.",
      shared: "Workers can appear in Recents for every chat on this account. Choose Block shared worker history in More to stop sharing.",
    }[r.workerHistory];
    return m("div", { class: cls, title: hint }, "Worker history · " + (r.workerHistory === "blocked" ? "Private by default" : cap(r.workerHistory)) + (explain ? ". " + hint : ""));
  };

  /** An act on an account, its buttons waiting while it runs. @param {AgentRow} r @param {() => Promise<void>} act */
  const holding = async (r, act) => {
    busy.add(r.upstream);
    paint();
    try {
      await act();
    } finally {
      busy.delete(r.upstream);
      paint();
    }
  };

  /**
   * Ask of an account through its route; the account as it then stands replaces the page's copy, a refusal is said.
   * @param {AgentRow} r @param {string} path @param {string} failed
   */
  const word = (r, path, failed) =>
    holding(r, async () => {
      try {
        const out = await call(`/agent-accounts/${encodeURIComponent(r.upstream)}${path}`, { method: "POST" });
        if (out?.agent) keeper.keep(out.agent);
      } catch (e) {
        toast(`${failed}: ${errText(e)}`, "err");
      }
    });

  /**
   * A name asked for on a dialog and handed to `submit`; the server's refusal stays on the dialog, under the field.
   * @param {{ title: string, description: string, value?: string, confirm: string, submit: (name: string) => Promise<void> }} x
   */
  const askName = (x) => {
    const input = /** @type {HTMLInputElement} */ (m("input", {
      class: "zc-input cag-name-input", type: "text", value: x.value || "", maxlength: "40", spellcheck: "false",
      placeholder: "Work", "aria-label": "The account's name",
    }));
    const error = m("p", { class: "cag-error", role: "alert" });
    let sending = false;
    const go = async () => {
      if (sending) return;
      const name = String(input.value || "").trim();
      if (!name) return void error.replaceChildren("Name the account.");
      sending = true;
      try {
        await x.submit(name);
        d.close();
      } catch (e) {
        error.replaceChildren(`${cap(errText(e))}.`);
      } finally {
        sending = false;
      }
    };
    input.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void go();
      }
    });
    const d = openDialog({
      title: x.title,
      description: x.description,
      body: m("div", { class: "cag-ask" }, input, error),
      actions: [{ label: "Cancel", variant: "outline", onClick: () => d.close() }, { label: x.confirm, onClick: () => void go() }],
    });
    input.focus();
  };

  /** @param {AgentRow} base */
  const privateWorkers = async (base) => {
    if (busy.has(base.upstream)) return;
    await holding(base, async () => {
      try {
        const { agent } = await call("/agent-accounts", { method: "POST", body: { from: base.upstream, workers: true } });
        if (agent?.workerFor !== base.upstream || agent.workerHistory !== "separate")
          throw new Error("Check the separate worker profile in Coding agents.");
        keeper.keep(agent);
        if (!agent.workerReady || accountState(agent) !== "in") cb.signIn(agent.upstream);
        else toast(`New Codex workers use ${agent.label}.`);
      } catch (e) {
        toast(`Couldn't set up private workers: ${errText(e)}`, "err");
      }
    });
  };

  /** @param {any} start @param {AgentRow[]} rows */
  const workerUpgrade = async (start, rows) => {
    if (!start?.codexWorkerUpgrade || start.viewer !== "local" || start.device || start.config?.ui?.welcome?.codexWorkersSeen !== false) return;
    const base = rows.find((r) => r.type === "codex" && !r.added && r.here !== false && accountState(r) === "in" &&
      (r.workerHistory === "blocked" || r.workerHistory === "shared") && !rows.some((p) => p.workerFor === r.upstream));
    if (!base) return;
    // Only the first window to record the notice opens it.
    const saved = await call("/config/fields", { method: "PATCH", body: { set: { "ui.welcome.codexWorkersSeen": true } } });
    if (!saved.changes?.length) return;
    const share = base.workerHistory === "shared";
    if (await ask({
      title: "Keep Codex workers out of Recents",
      description: "Filament can now keep new worker threads out of your personal Codex Recents. Sign in once more with the same account for a separate worker profile. Your chats, current sign-in and existing history stay as they are. " +
        (share ? "Setup turns off sharing for new workers. " : "") + "You can change this in Settings → Coding agents → Codex.",
      confirmLabel: "Set up private workers",
    })) await privateWorkers(base);
  };

  /** A new account of the agent `base` runs: named, then signed in at once. @param {AgentRow} base */
  const add = (base) =>
    askName({
      title: `Add a ${base.agentName} account`,
      description: base.style === "key"
        ? "Name it so you can tell it apart — Work, Personal. You sign it in next, on Cursor's page."
        : "Name it so you can tell it apart — Work, Personal. You sign it in next; it keeps a login of its own.",
      confirm: "Add and sign in",
      submit: async (name) => {
        const out = await call("/agent-accounts", { method: "POST", body: { from: base.upstream, name } });
        keeper.keep(out.agent);
        cb.signIn(out.agent.upstream);
      },
    });

  /** @param {AgentRow} r */
  const rename = (r) =>
    askName({
      title: `Rename ${accountName(r)}`,
      description: `The name tells it apart from ${r.agentName}'s other accounts.`,
      value: r.label,
      confirm: "Rename",
      submit: async (name) => {
        const out = await call(`/agent-accounts/${encodeURIComponent(r.upstream)}`, { method: "PATCH", body: { name } });
        keeper.keep(out.agent);
      },
    });

  /** @param {AgentRow} r */
  const remove = async (r) => {
    const yes = await ask({
      title: `Remove ${accountName(r)}?`,
      description: r.style === "key"
        ? "Filament forgets its key. The key stays valid at Cursor until it expires, or until you revoke it in Cursor's dashboard."
        : "Its sign-in on this computer goes with it.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!yes) return;
    await holding(r, async () => {
      try {
        await call(`/agent-accounts/${encodeURIComponent(r.upstream)}`, { method: "DELETE" });
      } catch (e) {
        toast(`Couldn't remove ${accountName(r)}: ${errText(e)}`, "err");
      }
    });
  };

  /** @param {AgentRow} r */
  const signOut = async (r) => {
    const yes = await ask({
      title: `Sign out of ${accountName(r)}?`,
      description: r.style === "key"
        ? "Filament forgets the key Cursor made for this account. The key stays valid at Cursor until it expires, or until you revoke it in Cursor's dashboard."
        : r.keyKept
          ? "Filament forgets the key it keeps for this account. Sign in takes one again."
          : r.added
            ? "Its sign-in goes from the folder Filament keeps for it. Sign in brings one back."
            : `This signs ${r.agentName} out on this computer — its own CLI too, wherever you use it.`,
      confirmLabel: "Sign out",
      destructive: true,
    });
    if (yes) await word(r, "/sign-out", "Couldn't sign out");
  };

  /** @param {AgentRow} r */
  const workerHistory = async (r) => {
    const share = r.workerHistory === "blocked";
    if (share && !await ask({
      title: `Share worker history on ${r.agentName} · ${r.label}?`,
      description: "This applies to every chat using this account. Codex saves workers for follow-ups and they can appear in Recents. Block sharing later in Settings › Coding agents. Existing threads stay in Recents.",
      confirmLabel: "Share worker history",
    })) return;
    await holding(r, async () => {
      try {
        const out = await call(`/agent-accounts/${encodeURIComponent(r.upstream)}`, { method: "PATCH", body: { shareWorkerHistory: share } });
        if (out?.agent) keeper.keep(out.agent);
      } catch (e) {
        toast(`Couldn't change worker history: ${errText(e)}`, "err");
      }
    });
  };

  /** One of a spent plan's reset credits, asked on the app's sheet. @param {AgentRow} r */
  const resetCredit = (r) => holding(r, async () => void (await cb.useResetCredit(r.upstream)));

  /** Check now. @param {AgentRow} r */
  const check = (r) => holding(r, () => keeper.check(r.upstream));

  /**
   * An account's ⋯ menu: Sign in again where someone is signed in and its agent signs in here, Turn off (the owner's
   * of 11-05: set aside without signing out — Filament stops using it, and its sign-in stays), and Rename and Remove for
   * an account added here. Where its agent's program is gone (`gone`), nothing that starts it.
   * @param {AgentRow} r @param {boolean} [gone]
   */
  const items = (r, gone = false) => {
    const state = accountState(r);
    // A key from outside the account holds who it runs as (HarnessV3-ACP AF1): no Sign in reaches it.
    const fixed = whoOf(r)?.held || null;
    return [
      state === "in" && r.ways.length > 0 && !gone && !fixed ? { label: "Sign in again…", desc: "As someone else, or afresh", onClick: () => cb.signIn(r.upstream) } : null,
      !gone && state !== "off" && state !== "signing" ? { label: "Turn off", icon: "circleSlash", desc: "Filament stops using it; its sign-in is kept", onClick: () => void word(r, "/off", `Couldn't turn ${accountName(r)} off`) } : null,
      r.added ? { label: "Rename…", onClick: () => rename(r) } : null,
      r.workerHistory === "blocked" ? { label: "Share worker history…", desc: "Allow workers in Codex Recents", onClick: () => workerHistory(r) } : null,
      r.workerHistory === "shared" ? { label: "Block shared worker history", desc: "Stop new worker turns here. Keep saved threads.", onClick: () => workerHistory(r) } : null,
      !gone && !r.off && !r.added && (r.workerHistory === "blocked" || r.workerHistory === "shared")
        ? { label: "Set up private workers…", desc: "Keep new workers out of Codex Recents", onClick: () => privateWorkers(r) } : null,
      r.added ? { label: "Remove…", variant: "destructive", onClick: () => void remove(r) } : null,
    ].filter(Boolean);
  };

  return { busy, menusOn, openMenu, word, add, rename, remove, signOut, resetCredit, check, workerHistory, privateWorkers, workerUpgrade, historyLine, items };
}
