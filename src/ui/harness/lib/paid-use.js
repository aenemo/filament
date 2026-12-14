// @ts-check
import { maskEmail, paymentExpiry, whenWords, whoOf } from "../../lib/accounts.js";
import { api } from "./api.js";
import { dialog } from "./ui.js";

/** @typedef {import("../../lib/accounts.js").AgentRow} AgentRow */

/** @param {AgentRow} row @param {typeof dialog} open @returns {Promise<number>} */
function duration(row, open) {
  const who = whoOf(row);
  const identity = who?.organization || (who?.email && maskEmail(who.email));
  const name = [...new Set([row.agentName, row.label, row.upstream, identity].filter(Boolean))].join(" · ");
  const kind = row.priority?.payment.billing === "metered" ? "metered API calls" : "extra usage, including charges beyond available credits";
  return new Promise((resolve) => {
    const choose = (/** @type {number} */ minutes) => { resolve(minutes * 60_000); d.close(); };
    const d = open({
      title: "Allow automatic paid use?",
      cls: "acl-sheet acl-consent",
      description: `${name}\n\nAllow ${kind} without a spending cap for all chats using this order. Approval ends at expiry, on restart or when you revoke it. Work already sent may still cost money.`,
      actions: [
        { label: "Cancel", variant: "outline", onClick: () => choose(0) },
        { label: "Allow 15 minutes", onClick: () => choose(15) },
        { label: "Allow one hour", variant: "outline", onClick: () => choose(60) },
      ],
      onClose: () => resolve(0),
    });
  });
}

/** @param {AgentRow} row @param {boolean} revoke
 * @param {{ api?: typeof api, dialog?: typeof dialog, clock?: () => number }} io */
export async function changePaidUse(row, revoke, io) {
  const p = row.priority?.payment;
  if (!p || (!revoke && (!p.review || !["extra", "metered"].includes(p.billing || "")))) return;
  const durationMs = revoke ? 0 : await duration(row, io.dialog || dialog);
  if (!revoke && !durationMs) return;
  const { payment } = await (io.api || api)(`/agent-accounts/${encodeURIComponent(row.upstream)}/payment`, revoke
    ? { method: "DELETE" }
    : { method: "POST", body: { billing: p.billing, review: p.review, durationMs, uncapped: true } });
  const now = (io.clock || Date.now)();
  if (revoke ? payment?.until !== null : !Number.isSafeInteger(payment?.until) || payment.until <= 0)
    throw new Error("Couldn’t confirm paid use. Check Accounts & limits.");
  const note = revoke ? "Payment approval revoked. Work already sent may still cost money." : `Paid use approved until ${whenWords(Number(paymentExpiry(payment, now)), now)}.`;
  return { payment, note: `${row.label} · ${note}` };
}
