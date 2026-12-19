// @ts-check
// The chat settings Filament no longer has, each at its last default and with why it went. A stored layer keeps one
// unread (services/session-settings.js `readLayer` skips a path no knob names, and a write keeps the rest of a layer as
// it is); `settingsHash` counts each at that default, so every chat that never set it hashes as it did before it went;
// a write that names one is refused in its own words (`retiredWords`). Pure.

/** Why the settings Teams and their read-along had are gone. */
const TEAMS = "Teams became orchestrators: `model.meta` names the one a chat runs as (Library › Agents)";

/**
 * Each retired setting: `was` its last default, which the hash counts (null counts for nothing, as a knob at its
 * default of null does), and `why`, the words a write that names it is refused with.
 * @type {Readonly<Record<string, Readonly<{ was: unknown, why: string }>>>}
 */
export const RETIRED_KNOBS = Object.freeze({
  "engine.mode": Object.freeze({ was: "model", why: TEAMS }),
  "engine.team": Object.freeze({ was: null, why: TEAMS }),
  "engine.teamWorkers": Object.freeze({ was: null, why: TEAMS }),
  "engine.teamEffort": Object.freeze({ was: null, why: TEAMS }),
  "engine.supervise": Object.freeze({ was: true, why: TEAMS }),
  "engine.agentTeams.notifyWhenDone": Object.freeze({ was: null, why: TEAMS }),
  "engine.agentTeams.verifyFirst": Object.freeze({ was: null, why: TEAMS }),
  "engine.lookSeconds": Object.freeze({ was: 300, why: TEAMS }),
  "subagents.byTeam": Object.freeze({ was: null, why: TEAMS }),
  "subagents.teams": Object.freeze({ was: Object.freeze(["bughunters"]), why: TEAMS }),
  // The owner's of 12-07: "the instant fold should not keep last three turns as full. every tool call should just be
  // folded out".
  "context.compaction.keepWhole": Object.freeze({ was: 1, why: "Instant fold folds every finished turn, the newest too, and keeps none whole" }),
  "context.compaction.follow": Object.freeze({ was: true, why: "Filament no longer calls a model in the background to summarize its copy of a coding agent's chat" }),
  // The owner's of 12-19: one Fallback order for every chat, in place of each coding agent's own account order.
  "model.accountPriority": Object.freeze({ was: null, why: "A chat's Automatic is the Fallback order now: `model.fallbackOrder` true uses it" }),
});

/** The retired setting a path is, or is part of (`subagents.byTeam.builders.workers`), or null. @param {string} path */
export const retiredOf = (path) => Object.keys(RETIRED_KNOBS).find((r) => path === r || path.startsWith(`${r}.`)) ?? null;

/** Why a write that names a retired setting is refused, in words; null for a path that is none. @param {string} path */
export const retiredWords = (path) => {
  const r = retiredOf(path);
  return r ? `"${path}" is retired: ${RETIRED_KNOBS[r].why}` : null;
};
