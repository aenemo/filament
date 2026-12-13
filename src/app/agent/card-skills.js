// @ts-check
// The skills an agent's card carries (services/agent-cards.js `skills`, the owner's words of 12-11: "i attach skills to
// that agent … that are always available to them when those agents are invoked", with "a switch … on each skill asking
// load on demand vs load full in prompt"): read from the Library once where the agent starts, and said in its own
// instructions — a sub-agent's system prompt on Filament's loop, its role on a coding agent, a fork's instruction, an
// orchestrator's block at its chat's turn start — never the chat's system prompt, whose cache an orchestrator's switch
// would otherwise drop. A Full skill comes whole, cut as a load cuts one (`capped`); an On demand one is named with what
// it is for, loaded with the skill tool when the work needs it — whole as well where the agent has no skill tool. A
// name the Library no longer holds is said missing, never an error.
import { join, resolve } from "node:path";
import { capped, readSkill } from "./skills.js";

/**
 * A skill of the card as read where the agent starts: its name, what it is for, its folder, and its text as a load
 * gives it — kept as read, so what the agent was given stays the same bytes while it runs.
 * @typedef {{ name: string, description: string, folder: string, text: string }} CardSkillRead
 */

/**
 * A card's skills as read: the Full ones and the On demand ones, in the card's order, and the names the Library no
 * longer holds.
 * @typedef {{ full: CardSkillRead[], demand: CardSkillRead[], missing: string[] }} CardSkills
 */

/**
 * The Library's skill of a name, without case, as app/skill-store.js lists one — its name as listed and its folder —
 * or null. The list is read once, at the first name asked: one finder serves one read of a card's skills, so a card of
 * many costs one walk of the Library, not one a skill.
 * @param {{ list: () => readonly { name: string, path: string, previous?: string }[] } | null | undefined} store
 * @returns {(name: string) => { name: string, path: string, alias?: string } | null}
 */
export const libraryFinder = (store) => {
  /** @type {Map<string, { name: string, path: string, alias?: string }> | null} */
  let byName = null;
  return (name) => {
    if (!store) return null;
    if (!byName) {
      byName = new Map();
      for (const s of store.list()) {
        byName.set(s.name.toLowerCase(), s);
        if (s.previous) byName.set(s.previous.toLowerCase(), { name: s.previous, path: s.path, alias: s.name });
      }
    }
    return byName.get(String(name).toLowerCase()) ?? null;
  };
};

/**
 * A card's skills read from the Library (`find`), or null where it carries none.
 * @param {readonly { name: string, load: string }[] | null | undefined} entries  the card's `skills`
 * @param {(name: string) => { name: string, path: string, alias?: string } | null} find
 * @returns {CardSkills | null}
 */
export function readCardSkills(entries, find) {
  if (!Array.isArray(entries) || !entries.length) return null;
  /** @type {CardSkills} */
  const out = { full: [], demand: [], missing: [] };
  for (const e of entries) {
    const at = find(e.name);
    const s = at ? readSkill(join(at.path, "SKILL.md"), resolve(at.path), "", "skill", at.name, at.alias) : "missing";
    if (typeof s === "string") {
      out.missing.push(e.name);
      continue;
    }
    (e.load === "demand" ? out.demand : out.full).push({ name: s.name, description: s.description, folder: s.folder, text: capped(s) });
  }
  return out;
}

/**
 * A card's skills in the words the agent reads, after its card's own: each Full one whole, with its folder; each On
 * demand one a line, to load before the work it fits — whole too where the agent has no skill tool (`tool`), so none is
 * out of reach; and those missing, named. "" for none. `coder`: the agent is a coding agent, whose own Skill tool loads
 * its own folders' skills, not Filament's. `name`: whose card it is.
 * @param {CardSkills | null | undefined} set @param {{ name: string, tool: boolean, coder?: boolean }} o
 * @returns {string}
 */
export function cardSkillsText(set, { name, tool, coder = false }) {
  if (!set || (!set.full.length && !set.demand.length && !set.missing.length)) return "";
  const loader = coder ? "Filament's `skill` tool (not your own Skill tool)" : "the skill tool";
  const whole = tool ? set.full : [...set.full, ...set.demand];
  const listed = tool ? set.demand : [];
  const parts = [`# Your skills\nThe skills on your card as ${name}, from the person's Library: they come with you wherever you run, whoever started you.`];
  if (whole.length)
    parts.push(
      `${whole.length === 1 ? "This one is" : "These are"} given whole: follow ${whole.length === 1 ? "it" : "them"} in your work, and don't load ${whole.length === 1 ? "it" : "them"} again. The files a skill names are in its folder${tool ? `: read them with your own tools, or list, read and find in them with ${loader}` : ""}.`,
      ...whole.map((s) => `## ${s.name}${s.description ? `: ${s.description}` : ""}\nIts folder: ${s.folder}\n\n${s.text}`),
    );
  if (listed.length) parts.push(`Load ${listed.length === 1 ? "this one" : "each of these"} with ${loader}, by its name, before the work it fits, and follow it:\n${listed.map((s) => `- ${s.name}${s.description ? `: ${s.description}` : ""}`).join("\n")}`);
  if (set.missing.length) parts.push(`Not in the Library now, so not given: ${set.missing.join(", ")}. Work without ${set.missing.length === 1 ? "it" : "them"}.`);
  return parts.join("\n\n");
}
