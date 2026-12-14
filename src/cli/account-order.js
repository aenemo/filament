// @ts-check
import { CliError, EXIT } from "./client.js";

const usage = "filament agents order <agent> [set <connection>… | paid block|review | denied stop|skip | return on|off | disable] [--yes]";

/** @param {any} was @param {string} action @param {string[]} args @param {{id: string, off: boolean}[]} connections */
function change(was, action, args, connections) {
  if (action === "disable" && !args.length) return null;
  if (action === "set" && args.length) {
    if (new Set(args).size !== args.length || args.some((id) => !connections.some((row) => row.id === id)))
      throw new CliError("Use each listed connection ID at most once.", EXIT.usage);
    if (connections.some((row) => row.off && args.includes(row.id) && !was?.order.includes(row.id)))
      throw new CliError("Turn the connection on before including it in the order.", EXIT.usage);
    return { ...was, order: args };
  }
  if (args.length !== 1) throw new CliError(usage, EXIT.usage);
  if (!was) throw new CliError("Set an account order for this agent first.", EXIT.usage);
  const [value] = args;
  if (action === "return" && ["on", "off"].includes(value)) return { ...was, returnToPrimary: value === "on" };
  if (action === "denied" && ["stop", "skip"].includes(value)) return { ...was, onPaymentDenied: value };
  if (action === "paid" && ["block", "review"].includes(value)) {
    const { monthlyLimitCents, ...rest } = was;
    return { ...rest, blockPaid: value === "block" };
  }
  throw new CliError(usage, EXIT.usage);
}

/** @param {import("./flows.js").Ctx} ctx @param {string[]} words */
export async function accountOrder({ client, flags, out }, [agent, action, ...args]) {
  if (!agent) throw new CliError(usage, EXIT.usage);
  /** @type {{ agents: any[] }} */
  const { agents } = await client.get("/agent-accounts");
  const rows = agents.filter((row) => row.agent === agent && row.priority);
  if (!rows.length) throw new CliError("No account order available for this coding agent. Check filament agents list.");
  const connections = rows.map((r) => ({ id: r.upstream, off: !!r.off, billing: r.priority.payment?.billing || null }));
  const { policy: was, failover, askHandoff } = rows[0].priority;
  const next = action ? change(was, action, args, connections) : was;
  let policy = next;
  let desktop = false;
  let applied = false;
  if (action && flags.yes === true) {
    try {
      const saved = await client.put("/account-priorities/" + encodeURIComponent(agent), { was, policy });
      policy = saved.policy;
      applied = true;
    } catch (/** @type {any} */ e) {
      if (client.remote || e.status !== 403 || e.body?.press !== true) throw e;
      desktop = true;
    }
  }
  const needsPerson = !!action && !applied;
  const paidBlocked = policy?.blockPaid === true || policy?.monthlyLimitCents != null;
  const review = desktop ? "Review this change in Library › Accounts & limits in the desktop app."
    : needsPerson ? "Repeat with --yes to save this order." : "";
  if (flags.json === true) {
    out(JSON.stringify({ agent, connections, failover, askHandoff, policy, paidBlocked, applied, needsPerson,
      ...(needsPerson && { was, review }) }));
  } else {
    const state = needsPerson ? "Proposed" : applied ? "Saved" : "Current";
    out(`${state} for ${agent} · ${policy?.order.join(" → ") || "no order"}`);
    out(`Connections · ${connections.map((c) => c.id + (c.off ? " (off)" : "")).join(", ")}`);
    out(`Machine backups ${failover ? "on" : "off"} · ${askHandoff ? "ask before handoff" : "automatic handoff when safe"}`);
    if (policy) {
      out(`Return to primary ${policy.returnToPrimary ? "on" : "off"} · ${policy.onPaymentDenied || "skip"} when payment is denied`);
      out(paidBlocked ? "Automatic paid use is blocked." : "Paid use needs separate, time-limited approval for each account.");
    }
    if (action) out("This affects all chats using this order. Pinned chats keep their account. This does not approve payment.");
    if (review) out(review);
  }
  if (needsPerson) return EXIT.needsPerson;
}
