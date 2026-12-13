// @ts-check
// What each chat's agent was last given of its MCP servers (s6 g-ui), for the chat's MCP servers panel: each server
// reached or not, and of its tools how many the agent has in its own list, how many through Filament's lookup and how
// many no way. A coding agent's turns hear it at Filament's door (http/mcp-connector.js), the loop's as they offer the
// servers' tools (app/agent/turn.js). Kept in memory until Filament stops, as a server's test is.
import { randomUUID } from "node:crypto";
import { launcherName } from "../adapters/tools/plugin-launch.js";
import { redactSecrets } from "../core/redact.js";

/** @typedef {import("../core/ports.js").McpReach} McpReach */
/**
 * A server as the chat's agent was last given it (`McpReach`): `agent`, whose; `tools`, null where it was never
 * listed to it; `at`, when it was heard of.
 * @typedef {{ agent: string, tools: number | null, direct: number, door: number, left: number, problem: string | null, stale: boolean, at: number }} Reached
 */

/** The most chats kept, the one heard of longest ago let go first. */
const CHATS_MOST = 500;

/** A server the chat's agent could not reach. Keep the private identity and the expanded launch command off the page.
 * @param {McpReach} r @param {string} agent
 * @param {{ plugin?: string, launcher?: string, command?: string } | null} [source] null for the agent's own server */
export function unreachedNotice(r, agent, source = {}) {
  const program = source?.plugin ? launcherName(source.launcher) : launcherName(source?.command);
  const reason = !r.signIn && r.problem ? redactSecrets(r.problem) : "";
  return {
    type: "agent-notice",
    severity: "warning",
    title: r.signIn ? `${r.server} needs you to sign in` : r.stale
      ? `MCP server ${r.server} did not answer: ${agent} was given the tools it last listed, and each call of them says it is down`
      : `MCP server ${r.server} could not be reached: ${agent} has none of its tools`,
    ...(reason ? { description: program ? `${reason} · Launcher ${program}` : reason } : {}),
    ...(source && !r.signIn ? { connector: { server: r.server, ...(source.plugin ? { plugin: source.plugin } : {}) } } : {}),
  };
}

/** Connectors stopped before startup, excluding any whose name another server already took.
 * @param {any} plugins @param {readonly {name: string}[]} servers @param {(r: McpReach) => void} note */
export function noteBlocked(plugins, servers, note) {
  const blocked = new Map();
  if (!Array.isArray(plugins?.blocked)) return blocked;
  for (const b of plugins.blocked) {
    if (!b?.server || !b.plugin || !b.problem) continue;
    if (blocked.has(b.server) || servers.some((s) => s.name === b.server)) continue;
    blocked.set(b.server, b);
    note({ server: b.server, identity: `blocked:${b.plugin}`, problem: b.problem });
  }
  return blocked;
}

/** @param {{ now?: () => number }} [o] */
export function createMcpReach({ now = Date.now } = {}) {
  /**
   * Each chat's servers, and by server the agent its page said it down for since it last answered (`said`), oldest heard
   * of first. @type {Map<string, { servers: Map<string, Reached>, said: Map<string, string>, identities: Map<string, { key: string, challenge?: string, restored?: string }> }>}
   */
  const chats = new Map();
  return {
    /**
     * What a turn of the chat met of one of its servers, kept: the counts as they were where it names none, and the
     * same agent's. → whether it is down and the chat's page has not said so to this agent since it last answered —
     * whatever its words, which a server's own output may change at each try —, which the turn then says (`said`).
     * @param {string} chat @param {string} agent @param {McpReach} r @returns {{ down: boolean }}
     */
    note(chat, agent, r) {
      const c = chats.get(chat) ?? { servers: new Map(), said: new Map(), identities: new Map() };
      chats.delete(chat);
      chats.set(chat, c);
      for (const k of chats.keys()) {
        if (chats.size <= CHATS_MOST) break;
        chats.delete(k);
      }
      const was = c.servers.get(r.server);
      const problem = r.problem ? redactSecrets(r.problem) : null;
      const prior = c.identities.get(r.server);
      const same = prior?.key === r.identity && was?.agent === agent;
      const needs = !!(problem && r.signIn && r.identity);
      if (!same || needs !== !!prior?.challenge) c.said.delete(r.server);
      // Keep the spec fingerprint private. The page can refer only to this particular outage in this chat.
      if (r.identity) c.identities.set(r.server, { key: r.identity, ...(needs ? { challenge: (same && prior?.challenge) || randomUUID() } : {}) });
      else c.identities.delete(r.server);
      const kept = r.tools == null && same ? was : null;
      c.servers.set(r.server, {
        agent,
        tools: r.tools ?? kept?.tools ?? null,
        direct: r.tools != null ? (r.direct ?? 0) : (kept?.direct ?? 0),
        door: r.tools != null ? (r.door ?? 0) : (kept?.door ?? 0),
        left: r.tools != null ? (r.left ?? 0) : (kept?.left ?? 0),
        problem,
        stale: !!problem && !!r.stale,
        at: now(),
      });
      if (!problem) c.said.delete(r.server);
      return { down: !!problem && c.said.get(r.server) !== agent };
    },
    /**
     * A server the chat's page owes this agent a line for (`note`'s `down`), as it stands now — asked as the line is
     * shown, which may be well after it was met: null where it answered since, or the line was said.
     * @param {string} chat @param {string} server @param {string} agent @returns {McpReach | null}
     */
    owed(chat, server, agent) {
      const c = chats.get(chat);
      const r = c?.servers.get(server);
      return c && r?.problem && c.said.get(server) !== agent ? { server, problem: r.problem, stale: r.stale, ...(c.identities.get(server)?.challenge ? { signIn: true } : {}) } : null;
    },
    /**
     * The chat's page said the server down to this agent, where it showed the line (`unreachedNotice`): not again until
     * it answers. One that answered since is not marked. @param {string} chat @param {string} server @param {string} agent
     */
    said(chat, server, agent) {
      const c = chats.get(chat);
      if (c?.servers.get(server)?.problem) c.said.set(server, agent);
    },
    /** A successful Test ends this outage without claiming that the agent received a new tool list.
     * @param {string} chat @param {string} name @param {string} key @param {string} [plugin] */
    tested(chat, name, key, plugin) {
      const c = chats.get(chat);
      const prior = c?.identities.get(name);
      if (!c || !prior) return;
      if (prior.key !== key && prior.restored !== key && !(plugin && prior.key === `blocked:${plugin}`)) return;
      const r = c.servers.get(name);
      if (r?.problem) c.servers.set(name, { ...r, problem: null, stale: false, at: now() });
      c.said.delete(name);
      c.identities.set(name, { key });
    },
    /** Bind the chat's follow-up Test to the new grant. A later reach report supersedes it.
     * @param {string} chat @param {string} name @param {string} challenge @param {string} key */
    signedIn(chat, name, challenge, key) {
      const identity = chats.get(chat)?.identities.get(name);
      if (identity?.challenge === challenge) identity.restored = key;
    },
    /** @param {string} chat @param {string} name @param {unknown} challenge @param {string} key */
    restored(chat, name, challenge, key) {
      const identity = chats.get(chat)?.identities.get(name);
      return !!identity && identity.challenge === challenge && identity.restored === key;
    },
    /** Only the actual connection last heard from, never another account with the same server name.
     * @param {string} chat @param {string} name @param {string} key */
    matching(chat, name, key) {
      const c = chats.get(chat);
      const identity = c?.identities.get(name);
      if (!c || (identity && identity.key !== key)) return null;
      return { reach: c.servers.get(name), challenge: identity?.challenge };
    },
    /** The chat's servers as its agent was last given them, by name: none for a chat none was heard of. @param {string} chat */
    of(chat) {
      return /** @type {ReadonlyMap<string, Reached>} */ (chats.get(chat)?.servers ?? new Map());
    },
  };
}
