// @ts-check
// A plugin on both in a coding agent's own settings and in Filament (plug-twice): the agent offers its skills and
// commands and starts its connectors itself, and runs its hooks where its settings let it, so what Filament would join of
// it (app/plugins.js `into`) is left out of that agent's chat — its hooks run once, its skills come through one loader
// (TL-13), its tools are listed once. Its program reads its plugins as a session of it opens and holds them until it
// opens again: the turn that opens one leaves out what it will read, a turn of a session open goes by what it read (the
// bridge's `pluginsHeld`), and the chat keeps that (`meta.agentPlugins`) for what reads its settings between turns — its
// print (agent/prefix.js `agentPrint`) and its skill tool (sessions/service.js `skillsOf`). Filament's lsp tool asks
// every language server still: the agent's own language tool is held back where Filament's hands are given. Claude
// Code's are read (acp/toolset.js `claudePluginsOn`); no other agent's plugins are read yet.
import { agentEnv, serverEnvOf } from "../adapters/agents/agent-process.js";
import { claudePluginsOn } from "../adapters/agents/acp/toolset.js";
import { agentKey, agentLaunchEnv } from "../core/catalogues.js";
import { safeEnv } from "../adapters/tools/hands.js";
import { findUpstream } from "../core/routing.js";
import { isAgentUpstream } from "../core/schema.js";
import { upstreamOfModel } from "./engine.js";

/** Discovery and Test use the chat's launcher search path. Keep the rest of the agent's environment private.
 * @param {any} cfg @param {string} [model] @param {Record<string, string | undefined>} [env] @param {string} [upstream] */
export function pluginSearchEnv(cfg, model = "", env = process.env, upstream = "") {
  const base = safeEnv({ env });
  const id = cfg && (upstream || (model && upstreamOfModel(cfg, model.replace(/^agent\//, ""))));
  const up = id && findUpstream(cfg, id);
  if (!isAgentUpstream(up)) return base;
  const search = process.platform === "win32" ? /^path(ext)?$/i : /^PATH$/;
  const launch = serverEnvOf(up, agentEnv(agentLaunchEnv(up), up.acp?.envRemove).env);
  if (!launch) return base;
  for (const k of Object.keys(base)) if (search.test(k)) delete base[k];
  for (const [k, v] of Object.entries(launch)) if (search.test(k)) base[k] = v;
  return base;
}

/** What of the chat's plugins an agent's own program runs itself (core/plugins.js). @typedef {import("../core/plugins.js").OwnPlugins} OwnPlugins */

/** @type {OwnPlugins} */
const NONE = Object.freeze({ ids: /** @type {string[]} */ ([]), hooks: true });

/** Whether Filament reads which plugins `upstream`'s own program runs. @param {any} upstream */
export const readsOwnPlugins = (upstream) => !!upstream && agentKey(upstream) === "claude-code";

/**
 * The plugins `upstream`'s own program has on where a session of it opens in `cwd`, read where its process reads them
 * (an added account's folder among them); none for an agent whose plugins Filament does not read. `fenced`: its session
 * opens without the person's own settings (another machine's agents' chat without Full control). `env`: the agent's
 * already-built launch environment, when the caller computed it once.
 * @param {any} upstream @param {{ cwd?: string, fenced?: boolean, env?: Record<string, string | undefined> }} [o]
 * @returns {OwnPlugins}
 */
export function agentOwnPlugins(upstream, { cwd = "", fenced = false, env } = {}) {
  if (!readsOwnPlugins(upstream)) return NONE;
  try {
    const { on, hooks } = claudePluginsOn({ cwd: cwd || null, env: env ?? agentEnv(agentLaunchEnv(upstream), upstream.acp?.envRemove).env, user: !fenced });
    return { ids: on, hooks };
  } catch {
    return NONE;
  }
}

/**
 * What a chat kept of its agent's own plugins (`meta.agentPlugins`), where it is that agent's and whole; else null.
 * @param {unknown} kept @param {string} agent  the upstream's id
 * @returns {OwnPlugins | null}
 */
export function ownPluginsOf(kept, agent) {
  const k = /** @type {any} */ (kept);
  return k && typeof k === "object" && k.agent === agent && Array.isArray(k.ids) && typeof k.hooks === "boolean" ? { ids: k.ids.map(String), hooks: k.hooks } : null;
}

/** Whether two reads say the same. @param {OwnPlugins | null} a @param {OwnPlugins | null} b */
export const samePlugins = (a, b) => !!a && !!b && a.hooks === b.hooks && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i]);

/**
 * `doc` with nothing joined of the plugins `own` names that are on here: their connectors and language servers (each
 * carries its plugin's id), their skills, commands and prompt lines (each its plugin's name, which no two plugins of a
 * chat's skills share), and their hooks where the agent runs them. → the document — the one given where none of them is
 * on here — and those left out.
 * @param {any} doc @param {OwnPlugins} own
 * @returns {{ doc: any, left: string[] }}
 */
export function withoutPlugins(doc, own) {
  const on = new Set((Array.isArray(doc?.plugins?.on) ? doc.plugins.on : []).map((/** @type {any} */ p) => p?.id));
  const left = own.ids.filter((id) => on.has(id));
  if (!left.length) return { doc, left };
  const gone = new Set(left);
  const names = new Set(left.map((id) => id.split("@")[0]));
  /** @param {unknown} list @param {(x: any) => boolean} keep */
  const kept = (list, keep) => (Array.isArray(list) ? list.filter(keep) : list);
  return {
    doc: {
      ...doc,
      plugins: {
        ...doc.plugins,
        ...(Array.isArray(doc.plugins.mcp) ? { mcp: kept(doc.plugins.mcp, (m) => !gone.has(m?.plugin)) } : {}),
        ...(Array.isArray(doc.plugins.blocked) ? { blocked: kept(doc.plugins.blocked, (m) => !gone.has(m?.plugin)) } : {}),
      },
      ...(own.hooks && Array.isArray(doc.hooks) ? { hooks: kept(doc.hooks, (h) => !gone.has(h?.plugin)) } : {}),
      ...(doc.lsp && Array.isArray(doc.lsp.plugins) ? { lsp: { ...doc.lsp, plugins: kept(doc.lsp.plugins, (s) => !gone.has(s?.plugin)) } } : {}),
      ...(doc.skills && typeof doc.skills === "object"
        ? { skills: { ...doc.skills, ...(Array.isArray(doc.skills.plugins) ? { plugins: kept(doc.skills.plugins, (s) => !names.has(s?.plugin)) } : {}), ...(Array.isArray(doc.skills.pluginsOn) ? { pluginsOn: kept(doc.skills.pluginsOn, (p) => !names.has(p?.name)) } : {}) } }
        : {}),
    },
    left,
  };
}

/**
 * What the record says of a plugin left to Claude Code, the program whose settings have it on. `hooks`: whether it runs
 * the plugin's hooks too. @param {string} id @param {boolean} hooks
 */
export const leftWords = (id, hooks) =>
  hooks
    ? `the plugin ${id} is on in Claude Code's own settings too, which runs its hooks, skills and connectors itself: Filament joins none of it in this chat`
    : `the plugin ${id} is on in Claude Code's own settings too, which offers its skills and starts its connectors itself but runs no plugin's hooks (its settings turn them off): Filament runs its hooks alone in this chat`;
