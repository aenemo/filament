// @ts-check
import { isDeepStrictEqual } from "node:util";
import { sessionWindowFor } from "../../core/model-families.js";
import { sha256 } from "../../core/hash.js";
import { flatten, KNOBS, LOOP_TOOL_NAMES, resolveChainSettings } from "../session-settings.js";

const digest = value => sha256(JSON.stringify(value));
const paths = Object.keys(KNOBS).filter(path => KNOBS[path].prompt && path !== "loop.tools").sort();

/** @param {any} own @param {Record<string, any>} [effective] */
export function promptChoice(own, effective) {
  const flat = flatten(own);
  const settings = paths.filter(path => path !== "model.window" && Object.hasOwn(flat, path));
  const tools = Object.fromEntries(LOOP_TOOL_NAMES.filter(name => typeof flat["loop.tools"]?.[name] === "boolean").map(name => [name, flat["loop.tools"][name]]));
  return { settings: digest(settings.map(path => [path, flat[path]])), tools, window: flat["model.window"] ?? null,
    ...(effective && { values: promptValues(effective) }) };
}

export function parallelSetting(own, cfg, metaParallel) {
  return own == null ? metaParallel || cfg?.experimental?.parallelizeTasks === true : own === true;
}

// A held prompt can predate a change to the defaults. Compare with the values that produced it.
function promptValues(flat) {
  return Object.fromEntries(paths.map(path => [path, digest(flat[path] ?? null)]));
}

// Record only chat edits. A later change to a project or global default must not become a chat edit.
export function writePromptSettings(archive, cfg, id, layer, fork = false) {
  const { loopPrefix: pin, metaParallel } = archive.metaOf?.(id, ["loopPrefix", "metaParallel"]) || {};
  const write = () => archive.setChainSettings(id, layer);
  if (!pin) return write();
  const own = flatten(archive.chainSettings(id));
  const next = flatten(layer);
  const touched = paths.filter(path => !isDeepStrictEqual(own[path], next[path]));
  if (!touched.length) return write();
  const before = resolveChainSettings(archive, cfg, id);
  const parallel = metaParallel?.head === pin.head && metaParallel?.on === true;
  const value = (flat, path) => {
    if (path === "subagents.parallelize") return digest(parallelSetting(flat[path], cfg, parallel));
    if (path === "model.window") {
      const model = String(flat["model.name"] || archive.chainHead(id)?.model || "").replace(/^agent\//, "");
      return digest(sessionWindowFor(cfg, model, flat[path]).tokens);
    }
    return digest(flat[path] ?? null);
  };
  return archive.transaction(() => {
    if (!write()) return false;
    const after = resolveChainSettings(archive, cfg, id);
    if (!before || !after) return true;
    const edits = { ...pin.written?.edits };
    for (const path of touched) {
      // Retain the latest value even on a return. An outstanding request can still change the baseline.
      const from = edits[path]?.from ?? value(before.flat, path);
      const to = value(after.flat, path);
      edits[path] = { from, to, event: fork && path === "subagents.parallelize" ? "fork settings" : "settings" };
    }
    archive.mergeMeta(id, { loopPrefix: { ...pin, written: { choice: promptChoice(after.layers.session), edits } } });
    return true;
  });
}

function settingsEdit(pin, choice) {
  if (pin.choice?.settings === choice.settings && pin.choice?.window === choice.window) return "";
  const written = pin.written;
  if (!written || written.choice.settings !== choice.settings || written.choice.window !== choice.window) return "settings";
  let event = "";
  for (const [path, edit] of Object.entries(written.edits)) {
    if (edit.to === (pin.values?.[path] ?? edit.from)) continue;
    if (edit.event === "settings") return "settings";
    event = edit.event;
  }
  return event;
}

// Only a switch for the affected tool can release a held tool change.
/** @param {any} pin @param {ReturnType<typeof promptChoice>} choice
 * @param {() => { held: readonly any[], current: readonly any[] } | null} [tools] */
export function promptEdit(pin, choice, tools) {
  const event = settingsEdit(pin, choice);
  if (event || !tools) return event;
  const switches = LOOP_TOOL_NAMES.filter(name => pin.choice?.tools?.[name] !== choice.tools[name]);
  if (!switches.length) return "";
  const lists = tools();
  if (!lists) return "prefix missing";
  return switches.some(name => lists.held.some(t => t.name === name) !== lists.current.some(t => t.name === name)) ? "settings" : "";
}
