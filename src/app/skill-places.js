// @ts-check
// Where a skill is on (HarnessV4_Skills_Plan S1-6, the Designer's Library › Skills of 10-27: "Applies to" along the
// top, a switch per skill for the place picked): your defaults, a Space of your own (its projects too), a project or a
// chat's `skills.on`, each written through its layer's one writer, as a plugin's is (app/plugin-places.js). Turned on
// at a place, a skill is on in every chat there unless a narrower layer turns it off; turned off where a broader layer
// has it on, the place says so with `enabled: false`. Removed from Library › Skills, it is taken off your defaults,
// every project and every chat. Beneath your defaults, Filament turns on its own (`SKILLS_ON_SHIPPED`): a place turns
// one off as it turns off any skill, and where nothing does, it is on from Filament.
import { SKILLS_ON, SKILLS_ON_SHIPPED, mergeSkillsOn, skillOnProblem } from "../services/session-settings.js";
import { placeLayers } from "./plugin-places.js";

/** @param {number} status @param {string} message */
const refused = (status, message) => Object.assign(new Error(message), { status });
/**
 * @param {{ sessions: any, memory: any, config: { get: () => any }, ownName?: (projectId: string) => string | null }} deps
 *   as `placeLayers` takes them
 */
export function createSkillPlaces(deps) {
  const { placeOf, placesOf, layersOf, write, grid, forget } = placeLayers(deps, SKILLS_ON, "Skills");
  const aliases = () => deps.memory.skillAliases?.();
  /** @param {string} name */
  const keyOf = (name) => {
    const key = name.toLowerCase();
    return aliases()?.get(key) || key;
  };
  /** @param {any} e @param {string} name */
  const names = (e, name) => typeof e?.name === "string" && keyOf(e.name) === keyOf(name);
  const merge = (/** @type {unknown[]} */ lists) => mergeSkillsOn(lists, aliases());
  /** The grid's word for skills: each by its name without case, Filament's own beneath your defaults. */
  const byName = { keyOf: (/** @type {any} */ e) => (skillOnProblem(e) ? null : keyOf(e.name)), merge, base: [SKILLS_ON_SHIPPED] };

  const api = {
    /**
     * A skill turned on or off at a place: the place's own entry is what makes the difference from the layers beneath
     * it, and goes where it makes none; `on: null` takes the place's own word back, to what it inherits. → where it
     * stands at that place now.
     * @param {string} name @param {{ place: unknown, on: unknown }} o
     */
    turn(name, { place, on }) {
      if (on !== null && typeof on !== "boolean") throw refused(400, "say on: true, false, or null for what it inherits");
      const p = placeOf(place);
      const layers = [SKILLS_ON_SHIPPED, ...layersOf(p)];
      const own = layers.pop() || [];
      const beneath = merge(layers).find((x) => names(x, name));
      // Off beneath by a broader place's word: turning it on here needs an explicit yes.
      const off = !beneath && layers.flat().find((e) => names(e, name));
      const rest = own.filter((e) => !names(e, name));
      // Keep the stored name when switching by alias so the cached prompt stays stable.
      const prior = beneath?.name || off?.name || own.find((e) => names(e, name))?.name;
      const stored = prior && prior.toLowerCase() !== name.toLowerCase() ? prior : name;
      const entry = on === null ? null : on ? (beneath ? null : { name: stored, ...(off ? { enabled: true } : {}) }) : beneath ? { name: stored, enabled: false } : null;
      write(p, entry ? [...rest, entry] : rest);
      return api.at(name, p.place);
    },

    /**
     * Where a skill stands at a place: on or not, whether the place itself says so, and the place beneath that turns it
     * on where it is on from there (`from`).
     * @param {string} name @param {unknown} place
     */
    at(name, place) {
      return api.atPlace(place)(name);
    },

    /**
     * Where each skill stands at a place, its layers read once for every skill asked of it (Library › Skills' list):
     * → a reader that answers by a skill's name as `at` does.
     * @param {unknown} place
     */
    atPlace(place) {
      const p = placeOf(place);
      const layers = placesOf(p);
      const onNow = new Set(merge([SKILLS_ON_SHIPPED, ...layers.map((l) => l.list)]).map((x) => keyOf(x.name)));
      const own = layers.at(-1)?.list || [];
      return (/** @type {string} */ name) => {
        const on = onNow.has(keyOf(name));
        const here = own.some((e) => names(e, name));
        /** @type {string | null} */
        let from = null;
        if (on && !here)
          for (let i = layers.length - 2; i >= 0; i--) {
            const e = layers[i].list.find((x) => names(x, name));
            if (e && e.enabled !== false) {
              from = layers[i].place;
              break;
            }
          }
        if (on && !here && !from && SKILLS_ON_SHIPPED.some((e) => names(e, name))) from = "filament";
        return { place: p.place, label: p.label, on, here, from };
      };
    },

    /** The skills on at a place, by name, as its chats get them. @param {unknown} place */
    onAt(place) {
      return merge([SKILLS_ON_SHIPPED, ...layersOf(placeOf(place))]).map((x) => x.name);
    },

    /** The place a word names, with its label. @param {unknown} place */
    placeOf(place) {
      const p = placeOf(place);
      return { place: p.place, label: p.label, projectId: p.projectId, chainId: p.chainId };
    },

    /**
     * Where a skill stands at every place, each layer read once (`grid`), Filament's own beneath your defaults
     * (`from: "filament"`): the Where popover's.
     * @param {string} name
     * @returns {import("./plugin-places.js").Where}
     */
    where(name) {
      const key = keyOf(name);
      const g = grid({ ...byName, only: key });
      return { places: g.places, at: g.states[key], chats: g.chats[key] || { on: 0, off: 0 } };
    },

    /**
     * Where each skill is turned on or off — your defaults, each Space and each project whose own layer says so —, by
     * its name without case, each layer read once for every skill. A chat's own switch is the chat's to show. One
     * Filament turns on is on for all chats where your defaults say nothing of it.
     * @returns {Record<string, { place: string, label: string, kind: "all" | "space" | "project", on: boolean }[]>}
     */
    everywhere() {
      const g = grid(byName);
      /** @type {Record<string, { place: string, label: string, kind: "all" | "space" | "project", on: boolean }[]>} */
      const out = {};
      for (const [key, at] of Object.entries(g.states))
        for (const p of g.places) {
          const s = at[p.place];
          if (!s) continue;
          if (s.set !== null) (out[key] ||= []).push({ place: p.place, label: p.label, kind: p.kind, on: s.set });
          else if (p.kind === "all" && s.from === "filament" && s.on) (out[key] ||= []).push({ place: p.place, label: p.label, kind: p.kind, on: true });
        }
      return out;
    },

    /** A removed skill taken off your defaults, every project and every chat that names it. @param {string} name */
    forget(name) {
      // Removal may have freed this name for a shipped alias. Only forget the personal spelling.
      forget((e) => typeof e?.name === "string" && e.name.toLowerCase() === name.toLowerCase());
    },
  };
  return api;
}
