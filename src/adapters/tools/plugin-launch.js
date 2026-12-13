// @ts-check
// Plugin launcher checks use the same PATH, extensions and overrides as stdio. Never start a
// process to discover what a plugin needs, or put a filled path or an argument in a diagnosis.
import { accessSync, constants, lstatSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import { programFile, withEnv } from "./shell.js";

/** @typedef {{ kind: string, blocked: boolean, words: string }} Readiness */

/** @param {string} path */
function directory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} file */
function executable(file) {
  try {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
    if (process.platform !== "win32") accessSync(file, constants.X_OK);
    return true;
  } catch (e) {
    // Windows can start an app execution alias even when following it with stat is denied.
    if (process.platform === "win32" && /** @type {NodeJS.ErrnoException} */ (e).code === "EACCES") {
      try {
        return !lstatSync(file).isDirectory();
      } catch {
        return false;
      }
    }
    return false;
  }
}

/** Share lookups only within one pass. A new Test or turn sees an installation or repair immediately. */
export function launcherFiles() {
  /** @type {Map<string, boolean>} */
  const files = new Map();
  return (/** @type {string} */ file) => {
    if (!files.has(file)) files.set(file, executable(file));
    return !!files.get(file);
  };
}

/** Use the literal file name from the declaration, never an expanded setting or a command line.
 * @param {unknown} value */
export function launcherName(value) {
  const name = win32.basename(String(value || ""));
  return /^[\w.-][\w. -]{0,78}$/.test(name) ? name : "";
}

/**
 * Relative plugin folders start at the installed copy. A path to a program starts at that folder,
 * or at the copy when the plugin gives no folder. Leave bare commands on PATH. A catalogue preview
 * may have only a manifest, without the repository's programs or the place's setup values.
 * @param {Record<string, any>} original
 * @param {{ root?: string, env: Record<string, string | undefined>, shown?: Record<string, any>, desktop?: boolean,
 *   platform?: string, isFile?: (p: string) => boolean, isDir?: (p: string) => boolean, preview?: boolean,
 *   vars?: import("../../core/plugin-parts.js").FillVars }} o
 * @returns {{ spec: Record<string, any>, readiness?: Readiness }}
 */
export function pluginLaunch(original, { root = "", env, shown = original, desktop = false, vars,
  platform = process.platform, isFile = executable, isDir = directory, preview = false }) {
  const spec = { ...original };
  if (spec.url || !spec.command) return { spec };
  /** @param {string} kind @param {string} words @param {boolean} [blocked] */
  const result = (kind, words, blocked = true) => ({ spec, readiness: { kind, words, blocked } });
  if (desktop) return result("host", "Requires a connection supplied by Codex Desktop.");
  const win = platform === "win32";
  const path = win ? win32 : posix;
  /** Only a local source has a known root before install. @param {string} value */
  const forPreview = (value) => preview && root ? value.replace(/^\$\{(?:CLAUDE_)?PLUGIN_ROOT\}(?=[\\/]|$)/, ".") : value;
  const cmd = forPreview(String(spec.command));
  const dir = forPreview(String(spec.cwd || ""));
  const local = /[\\/]/.test(cmd);
  const unknown = () => result("unknown", "Launcher compatibility is unconfirmed. Use Test to check it.", false);
  if (preview && ([cmd, dir].some((s) => /\$\{|^[A-Za-z]:|^[/\\]/.test(s)) ||
      (!root && (local || dir)) || Object.keys(spec.env || {}).some((key) => /^path(ext)?$/i.test(key)))) return unknown();
  if (/\$\{CLAUDE_PROJECT_DIR\}/.test(cmd + dir)) return result("project", "Check this launcher from a project with a working folder.");
  if (/\$\{/.test(cmd + dir)) return result("setup", "A launcher path still needs a value in plugin settings.");
  if (!win && [cmd, dir].some((s) => /\\|^[A-Za-z]:/.test(s))) return result("platform", "This launcher uses a Windows path.");
  if (win && [cmd, dir].some((s) => /^[A-Za-z]:(?![\\/])/.test(s))) return result("folder", "The launcher needs a full drive path.");
  if (win && [cmd, dir].some((s) => /^[\\/]{2}/.test(s))) return unknown();
  if (dir && !path.isAbsolute(dir) && !root) return unknown();
  const cwd = dir ? path.resolve(root, dir) : root;
  if (dir) spec.cwd = cwd;
  if (local && !path.isAbsolute(cmd) && !cwd) return unknown();
  if (local) spec.command = path.resolve(cmd !== spec.command ? root : cwd, cmd);
  if (preview && [cwd, local ? spec.command : ""].some((p) => p && /^\.\.(?:[\\/]|$)/.test(path.relative(root, p)))) return unknown();
  if (dir && !isDir(cwd)) return result("folder", "The connector’s working folder is missing or inaccessible.");
  const effective = withEnv(env, spec.env, platform);
  if (!win && !local && effective.PATH?.split(":").some((p) => !path.isAbsolute(p))) {
    if (!dir || preview) return unknown();
    effective.PATH = effective.PATH.split(":").map((p) => path.resolve(cwd, p)).join(":");
  }
  const file = programFile(spec.command, { cwd, env: effective, platform, isFile });
  if (!file) {
    const name = launcherName(shown.command);
    return result("launcher", `${name || "The launcher"} ${local ? "is missing or cannot run here" : "was not found on PATH"}.`);
  }
  if (local) spec.command = file;
  // Only a required, explicitly referenced file or folder is a known dependency. A plain argument
  // could also name an output the server will create.
  for (const ask of vars?.asks || []) {
    if (!ask.required || (ask.type !== "file" && ask.type !== "directory")) continue;
    const marker = "${user_config." + ask.key + "}";
    if (![...(shown.args || []), ...Object.values(shown.env || {})].some((v) => String(v).includes(marker))) continue;
    const value = String(vars?.values?.[ask.key] ?? ask.default ?? "");
    if (!value || (!dir && !path.isAbsolute(value)) || (win && /^[\\/]{2}/.test(value))) continue;
    let input;
    try {
      input = statSync(path.resolve(cwd, value));
    } catch {
      // Missing and unreadable inputs have the same remedy. Keep the configured path private.
    }
    if (!(ask.type === "file" ? input?.isFile() : input?.isDirectory()))
      return result("input", `Check ${ask.title} in plugin settings. The required ${ask.type} is missing or inaccessible.`);
  }
  if (!spec.args?.length) return unknown();
  return { spec };
}
