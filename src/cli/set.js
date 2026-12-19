// @ts-check
// `filament set` and `filament settings show` (x81a): a chat's settings as its own `/set` and `/settings` say them —
// one chat's, a project's, or your defaults for every chat — through the routes Settings' pages write with
// (`PATCH /sessions/:id/settings`, `POST /projects/:id/settings`, `PATCH /defaults/settings`), so what lets an agent do
// more unasked is the person's press there while the desktop app runs (http/admin/press.js `asksLess`), as it is for
// the page. The model new chats start on is the data folder's `ui.newChatModel`: `set model.name <model> --defaults`
// keeps it there. A chat's model or effort changed while its turn runs is a switch that turn may follow (the owner's of
// 12-05: "i should be able to switch models and efforts in a running turn"): `--now` answers it as the page's card does,
// step (`POST /sessions/:id/switch`), with `--carry` for a move to another engine and `--side-model` for who writes a
// `--carry side` summary, this once.
import { isAbsolute, resolve } from "node:path";
import { CliError, EXIT } from "./client.js";
import { flagValue } from "./flows.js";
import { KNOBS, formatKnobText, knobByName, parseKnobText, scopeOf } from "../services/session-settings.js";
import { SWITCH_KNOBS, codexSpeedWords } from "../app/sessions/switch-runs-on.js";

export const SET_USAGE = "set <setting> <value> | set <setting> --unset — with --chat <id>, --project <folder | name | id> or --defaults; with --chat, --now [--carry <form> [--side-model <model>]] switches a turn running there at its next step";
export const SHOW_USAGE = "settings show --chat <id> | --project <folder | name | id> | --defaults [<setting or prefix>] [--all]";

/** Where a variable passed to commands has its value, as `GET /api/env-pass` names it (tools/passed-env.js `PassedFrom`). */
const ENV_FROM = Object.freeze({
  sealed: "pasted in Filament, sealed",
  filament: "Filament's own environment",
  user: "your user variables",
  system: "the system's variables",
  launchd: "launchd's environment",
});
/**
 * `filament settings env`: each variable passed to commands and where its value comes from, never a value; a list with
 * none says how to add one. @param {unknown} names @returns {string[]}
 */
export function envPassLines(names) {
  const list = Array.isArray(names) ? names : [];
  if (!list.length) return ["No variable is passed to commands beside what Filament passes by itself: add one in Settings › Agent loop › Variables passed to commands."];
  return list.map((n) => `${n?.name}: ${ENV_FROM[/** @type {keyof typeof ENV_FROM} */ (n?.from)] || (n?.pastes === false ? "not set — set it in your environment" : "not set — paste a value in Settings › Agent loop › Variables passed to commands, or set it in your environment")}`);
}

/** A chat's own words for its commands, as the command line says them. @param {string} s */
export const cliWords = (s) =>
  String(s)
    .replace(/\/unset (\S+)/g, "filament set $1 --unset")
    .replace(/\/set /g, "filament set ")
    .replace(/\/settings all lists every setting/g, "filament settings show --defaults --all lists every setting");

/**
 * The setting a typed name means, as a chat's `/set` reads it: the dotted name, or a unique ending of it.
 * @param {string} name @returns {string}
 */
export function settingOf(name) {
  const found = knobByName(name);
  if ("path" in found) return found.path;
  if ("candidates" in found && found.candidates.length) throw new CliError(`"${name}" names more than one setting: ${found.candidates.join(", ")} — say the whole dotted name`, EXIT.usage);
  const near = "suggestions" in found && found.suggestions.length ? ` Did you mean ${found.suggestions[0]}?` : "";
  throw new CliError(`no setting "${name}".${near} filament settings show --defaults --all lists every setting`, EXIT.usage);
}

/**
 * @typedef {{ kind: "chat" | "project" | "defaults", route: string, write: "patch" | "post", words: string, takes: string }} Place
 *   `words`: the place in a sentence; `takes`: when its change takes
 */

/**
 * The place `--chat`, `--project` or `--defaults` names: exactly one. A project is found by its id, its name (one alone
 * of that name), or a folder of it — this computer's path, or the other machine's, as Filament there knows it.
 * @param {any} client @param {Record<string, string | true>} flags @param {string} usage
 * @returns {Promise<Place>}
 */
export async function placeOf(client, flags, usage) {
  const chat = flagValue(flags, "chat");
  const project = flagValue(flags, "project");
  const defaults = flags.defaults === true;
  if ([!!chat, !!project, defaults].filter(Boolean).length !== 1 || flags.chat === true || flags.project === true)
    throw new CliError(`say where, once: --chat <id> (one chat), --project <folder | name | id> (a project's chats) or --defaults (every chat that has not chosen its own) — usage: filament ${usage}`, EXIT.usage);
  if (chat) return { kind: "chat", route: `/sessions/${encodeURIComponent(chat)}/settings`, write: "patch", words: `chat ${chat}`, takes: "Its next turn uses it." };
  if (defaults) return { kind: "defaults", route: "/defaults/settings", write: "patch", words: "your defaults", takes: "Every chat that has not chosen its own takes it from its next request." };
  const p = await projectOf(client, project);
  return { kind: "project", route: `/projects/${encodeURIComponent(p.id)}/settings`, write: "post", words: `the project ${p.name || p.id}`, takes: "Its chats that have not chosen their own take it from their next request." };
}

/**
 * A project by its id, its name, or a folder of it. @param {any} client @param {string} given
 * @returns {Promise<{ id: string, name: string }>}
 */
export async function projectOf(client, given) {
  /** @type {any[]} */
  const all = (await client.get("/memory/projects")).projects || [];
  const byId = all.find((p) => String(p.id) === given);
  if (byId) return { id: String(byId.id), name: String(byId.name || "") };
  const byName = all.filter((p) => String(p.name || "").toLowerCase() === given.toLowerCase());
  if (byName.length === 1) return { id: String(byName[0].id), name: String(byName[0].name || "") };
  if (byName.length > 1) throw new CliError(`${byName.length} projects are named "${given}": name one by its folder or its id (${byName.map((p) => p.id).join(", ")})`, EXIT.usage);
  // A folder: this computer's, resolved here; another machine's, as its path there.
  const folder = client.remote ? given : resolve(given);
  if (client.remote && !isAbsolute(given) && !/^[A-Za-z]:[\\/]/.test(given)) throw new CliError(`no project named "${given}" on ${client.remote.name}: name it by its id, its name, or its folder's whole path there`, EXIT.usage);
  /** @type {any} */
  const found = ((await client.post("/memory/projects/of", { paths: [folder] })).projects || [])[0];
  if (!found?.known) throw new CliError(`no project at ${folder}: filament settings show lists none there yet — a chat started in that folder makes it`, EXIT.usage);
  return { id: String(found.id), name: String(found.name || "") };
}

/** A value as a chat's `/settings` says it, or "not set" for none. @param {string} path @param {any} v */
const shown = (path, v) => (v === undefined ? "not set" : formatKnobText(path, v));

/**
 * `filament set`: one setting written to one place, or unset there. → the lines to say.
 * @param {any} client @param {{ words: string[], flags: Record<string, string | true> }} r
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runSet(client, r) {
  const [name, ...rest] = r.words;
  const unset = r.flags.unset === true;
  if (!name || (!unset && !rest.length) || (unset && rest.length)) throw new CliError(`usage: filament ${SET_USAGE}`, EXIT.usage);
  const path = settingOf(name);
  const now = r.flags.now === true;
  // A flag given with no value (`--carry "$UNSET"`) is refused before anything is written, never read as none given.
  const carry = flagValue(r.flags, "carry").trim();
  if ("carry" in r.flags && !carry) throw new CliError("--carry names what a move to another engine carries: --carry <form>", EXIT.usage);
  if (carry && !now) throw new CliError("--carry goes with --now: it says what the turn that goes on carries where a running turn moves to another engine", EXIT.usage);
  const sideModel = flagValue(r.flags, "side-model").trim();
  if ("side-model" in r.flags && !sideModel) throw new CliError("--side-model names the model that writes the summary: --side-model <model>", EXIT.usage);
  if (sideModel && carry !== "side") throw new CliError("--side-model goes with --carry side: it names the side model that writes that summary, this once", EXIT.usage);
  if (now && path === "model.codexSpeed") throw new CliError("Codex speed takes effect on the next turn. Omit --now to save it.", EXIT.usage);
  if (now && !SWITCH_KNOBS.includes(path)) throw new CliError(`--now switches a running turn's model or effort: ${SWITCH_KNOBS.filter((p) => p !== "model.codexSpeed").join(", ")}`, EXIT.usage);
  const place = await placeOf(client, r.flags, SET_USAGE);
  if (now && place.kind !== "chat") throw new CliError("--now switches the turn running in one chat: with --chat <id>", EXIT.usage);
  // A new chat's model is no chat's setting: the data folder's `ui.newChatModel`, which every device starts on.
  if (path === "model.name" && place.kind === "defaults") return newChatModel(client, unset ? "" : rest.join(" ").trim());
  if (scopeOf(path) === "session" && place.kind !== "chat")
    throw new CliError(`${path} belongs to one chat: set it with --chat <id>`, EXIT.usage);
  /** @type {any} */
  let change;
  if (unset) change = { unset: [path] };
  else {
    const parsed = parseKnobText(path, rest.join(" "));
    if ("error" in parsed) throw new CliError(cliWords(parsed.error), EXIT.usage);
    change = { patch: { [path]: parsed.value } };
  }
  // Without --now, a turn running in the chat goes on as it is and its next turn takes the change: said in the write
  // itself, so where Filament would take it at the turn's next step by itself (Settings › Experimental › Ask before a
  // handoff off), it waits all the same, no step coming between.
  if (place.kind === "chat" && SWITCH_KNOBS.includes(path) && !now) change.runningTurn = "next";
  /** @type {any} */
  const done = await client[place.write](place.route, change);
  /** @type {{ path: string, from: any, to: any }[]} */
  const changes = Array.isArray(done?.changes) ? done.changes : [];
  const c = changes.find((x) => x.path === path);
  const held = done?.flat && path in done.flat ? done.flat[path] : undefined;
  const lines = !c
    ? [unset ? `${path} is not set for ${place.words}; nothing was written.` : `${path} is already ${shown(path, change.patch[path])} for ${place.words}; nothing was written.`]
    : unset
      ? [`${path} is no longer set for ${place.words} (it was ${shown(path, c.from)})${held !== undefined ? `: it follows the layers below again, ${shown(path, held)}` : ""}.`, place.takes]
      : [`${path} is ${shown(path, c.to)} for ${place.words} (it was ${shown(path, c.from)}).`, place.takes];
  // A turn running in the chat: the switch it may follow, answered step with --now, else said.
  const sw = place.kind === "chat" && SWITCH_KNOBS.includes(path) ? await runningSwitch(client, String(flagValue(r.flags, "chat")), { now, carry: carry || null, sideModel: sideModel || null, path, wrote: done, said: lines[0] }) : null;
  return { lines: [...lines, ...(sw?.lines || [])], json: { place: place.kind, setting: path, changed: !!c, ...(c ? { from: c.from ?? null, to: c.to ?? null } : {}), ...(sw ? { switch: sw.json } : {}) } };
}

/**
 * The switch a chat's running turn may follow, after its model or effort was written: as the write's own answer says it
 * (`wrote.switch`, read with the write, so no other client's change comes between), else as `GET /sessions/:id/switch`
 * says it. With `now`, answered step as the page's card answers it, carrying `carry` where it moves to another engine
 * (a `side` summary written by `sideModel` where one is named)
 * (the server refuses a form that side does not take, in its words), and only where the change moves `path` alone (its
 * `set`): the change this command wrote, or the same value set again while it waits. One that also moves a setting this
 * command did not set is someone's to answer on the card, and is refused with `said`, the line of the write made; so is
 * one whose Filament does not say what it moves. A change made after the write is refused by the server (the answer's
 * `id`). Without `now`, said, with how --now would switch it. Nothing where no turn runs and --now was not asked, or the
 * change is none to the turn.
 * @param {any} client @param {string} chat
 * @param {{ now: boolean, carry: string | null, sideModel: string | null, path: string, wrote: any, said: string }} o
 * @returns {Promise<{ lines: string[], json: any } | null>}
 */
async function runningSwitch(client, chat, { now, carry, sideModel, path, wrote, said }) {
  const at = `/sessions/${encodeURIComponent(chat)}/switch`;
  const sw = (wrote && "switch" in wrote ? wrote.switch : (await client.get(at))?.switch) || null;
  const p = sw?.pending || null;
  // Between a turn that ended for a move and the turn Filament starts there, no turn runs: the chat's settings as they
  // stand are what that turn starts on.
  if (!sw?.on) return now ? { lines: ["No turn runs in this chat: its next turn uses it."], json: { running: false } } : null;
  if (!p) return now ? { lines: [`The turn running in this chat runs on ${sw.on.name} already: nothing to switch.`], json: { running: true, pending: null } } : null;
  const moves = p.kind === "engine";
  // Its engine follows no such change inside a turn: --now is refused in the server's words.
  if (!now && p.stays)
    return { lines: [`A turn runs in this chat on ${sw.on.name}: it goes on there (${p.stays}), and its next turn uses ${p.name}.`], json: { running: true, pending: p, answered: null } };
  // Taken at the turn's next step by Filament itself, no card asking (Settings › Experimental › Ask before a handoff
  // off): with --now there is nothing to answer, but a --carry, and without it the change waiting is more than this
  // command's own.
  if (p.asks === false && p.follows === true && !carry)
    return { lines: stepLines(p), json: { running: true, pending: p, answered: null } };
  // A step answered before that this write joined waits for that turn too (`waited`, the lead's X2): said, as the card says it.
  if (!now)
    return {
      lines: [`A turn runs in this chat on ${sw.on.name}: it goes on there, and its next turn uses ${p.name}${p.waited ? `; the ${moves ? "move" : "switch"} at its next step answered before waits for that turn too` : ""}. --now switches it at its next step${moves ? `: it ends there, and the next turn goes on on ${p.name} (--carry <form> says what it carries)` : ""}.`],
      json: { running: true, pending: p, answered: null },
    };
  const notNow = `${said} --now did not switch the running turn:`;
  if (!p.set || typeof p.set !== "object") throw new CliError(`${notNow} the Filament there does not say which settings the change waiting moves, so it is not answered blind: answer it on the chat's card.`, EXIT.failed);
  const others = Object.keys(p.set).filter((k) => k !== path);
  if (others.length) throw new CliError(`${notNow} the change waiting also moves ${others.join(", ")}, which this command did not set: answer it on the chat's card, or put ${others.join(" and ")} back to what the turn runs on first.`, EXIT.failed);
  /** @type {any} */
  const answered = await client.post(at, { when: "step", id: p.id, ...(carry ? { carry } : {}), ...(sideModel ? { sideModel } : {}) });
  const q = answered?.switch?.pending || p;
  return {
    lines: stepLines(q),
    json: { running: true, pending: q, answered: "step" },
  };
}

/**
 * What a change taken at the running turn's next step does: a move ends the turn there for the next to start on the
 * other side, with what it carries; any other goes on in it, a level saying what becomes of its cache
 * (core/effort-marks.js). @param {any} q  the change, as the switch says it
 */
function stepLines(q) {
  const cache = q.kind === "effort" ? (q.cache === "keeps" ? ", its cache kept" : ", its cache written once more") : "";
  const change = q.kind === "engine"
    ? `The running turn ends at its next step, and Filament starts the next turn on ${q.name}${q.carry ? `, carrying ${q.carry}${q.sideModel ? ` written by ${q.sideModel}` : ""}` : ""}.`
    : `The running turn takes ${q.name} at its next step${cache}.`;
  return ["Pending messages follow the switch. Check their delivery in the chat before resending.", ...(q.kind === "engine" ? ["The unanswered message and pictures continue on the new model. Only earlier turns can go in a summary."] : []), change];
}

/**
 * Whether the picker offers a model now: the catalogue's rows name it, or the catalogue could not be read (the model is
 * then taken at its word, as the page takes it before its list lands).
 * @param {any} client @param {string} model
 */
async function offeredNow(client, model) {
  /** @type {any[]} */
  const offered = (await client.get("/models?all=1").catch(() => null))?.models || [];
  return !offered.length || offered.some((m) => String(m?.id ?? m) === model);
}

/**
 * The model a new chat from the command line starts on where no --model names one: the data folder's `ui.newChatModel`
 * while the picker offers it, else none (Filament's own pick, as a chat started with no model has). → the model, and
 * the one chosen that is not offered now, for a line that says so.
 * @param {any} client @returns {Promise<{ model: string, notOffered: string }>}
 */
export async function newChatModelNow(client) {
  const chosen = String(client.state?.config?.ui?.newChatModel || "");
  if (!chosen) return { model: "", notOffered: "" };
  return (await offeredNow(client, chosen)) ? { model: chosen, notOffered: "" } : { model: "", notOffered: chosen };
}

/**
 * The model new chats start on, kept for the data folder; "" for the one each message box used last. A name the
 * catalogue does not offer is kept, and said: new chats take the one used last until it is offered.
 * @param {any} client @param {string} model
 */
async function newChatModel(client, model) {
  const was = String(client.state?.config?.ui?.newChatModel || "");
  /** @type {any} */
  const done = await client.patch("/config/fields", { set: { "ui.newChatModel": model } });
  const changed = Array.isArray(done?.changes) ? done.changes.length > 0 : was !== model;
  const there = !model || (await offeredNow(client, model));
  const json = { place: "defaults", setting: "ui.newChatModel", changed, from: was, to: model, offered: there };
  if (!model) return { lines: [changed ? `New chats start on the model each message box used last (it was ${was}).` : "New chats start on the model each message box used last already; nothing was written."], json };
  return {
    lines: [
      changed ? `New chats start on ${model}, on every device and from filament chat (it was ${was || "the one used last"}); a chat's own picker still changes it for that chat.` : `New chats start on ${model} already; nothing was written.`,
      ...(there ? [] : [`${model} is not offered now (filament models lists what is): new chats take the model used last until it is offered.`]),
    ],
    json,
  };
}

/**
 * Where a value comes from, in a few words, as each place's document names it. A chat's or a project's "global" is
 * your defaults or the console's own rules under them, as your defaults' document says (`under`); its "project" is its
 * project's or its Space's.
 * @param {string | undefined} s @param {string} [under]  the source your defaults' document gives the setting
 */
const fromWords = (s, under) =>
  s === "session"
    ? "this chat"
    : s === "project"
      ? "its project or its Space"
      : s === "global"
        ? under === "dashboard" ? "the console's rules" : "your defaults"
        : s === "yours"
          ? "your defaults"
          : s === "dashboard"
            ? "the console's rules"
            : "Filament's default";

/** What a chat's or a project's settings say comes from your defaults' layer, split as your defaults' document splits
 *  it: yours, or the console's rules. @param {any} client @param {Record<string, string>} sources @param {string} kind */
const underOf = async (client, sources, kind) =>
  kind !== "defaults" && Object.values(sources).includes("global") ? ((await client.get("/defaults/settings").catch(() => null))?.sources || {}) : {};

/**
 * `filament settings show`: what holds in one place, each value with where it comes from — what is not Filament's
 * default, every setting with `--all`, or those a name or prefix names.
 * @param {any} client @param {{ words: string[], flags: Record<string, string | true> }} r
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runShow(client, r) {
  const place = await placeOf(client, r.flags, SHOW_USAGE);
  const ask = String(r.words[0] || "").trim();
  const exact = ask ? knobByName(ask) : null;
  const speed = place.kind === "chat" && exact && "path" in exact && exact.path === "model.codexSpeed";
  /** @type {any} */
  const doc = await client.get(speed ? place.route + "?speed=1" : place.route);
  const flat = (place.kind === "project" ? doc?.resolved?.flat : doc?.flat) || {};
  const sources = (place.kind === "project" ? doc?.resolved?.sources : doc?.sources) || {};
  // A name that ends more than one setting (`learn`: memory.learn, privacy.learn) shows each; anything else not a
  // setting's name is a prefix.
  const several = exact && "candidates" in exact && exact.candidates.length ? exact.candidates : null;
  const prefix = ask && !(exact && "path" in exact) && !several ? ask.toLowerCase() : "";
  const all = r.flags.all === true;
  const under = await underOf(client, sources, place.kind);
  const rows = Object.keys(KNOBS)
    .filter((path) => path in flat)
    .filter((path) => (exact && "path" in exact ? path === exact.path : several ? several.includes(path) : prefix ? path.toLowerCase().startsWith(prefix) : all || (sources[path] && sources[path] !== "default")))
    .map((path) => ({ path, value: flat[path] ?? null, from: String(sources[path] || "default") }));
  // The model new chats start on is the data folder's, said with your defaults: alone where it is the one asked for.
  const startsOn = place.kind === "defaults" && (!ask || (exact && "path" in exact && exact.path === "model.name") || several?.includes("model.name"));
  const model = String(client.state?.config?.ui?.newChatModel || "");
  const startLine = `New chats start on ${model || "the model each message box used last"} (ui.newChatModel; filament set model.name <model> --defaults changes it).`;
  const head = place.kind === "defaults" && !ask && !all ? "Your defaults, where they are not Filament's own" : `${place.words[0].toUpperCase()}${place.words.slice(1)}${ask ? ` (${ask})` : all ? ", every setting" : ", where it is not Filament's default"}`;
  const lines = rows.length
    ? [`${head}:`, ...rows.map((x) => `  ${x.path} = ${shown(x.path, x.value)} · ${fromWords(x.from, under[x.path])}`), `Change one: filament ${place.kind === "chat" ? `set <setting> <value> --chat ${flagValue(r.flags, "chat")}` : place.kind === "project" ? `set <setting> <value> --project ${flagValue(r.flags, "project")}` : "set <setting> <value> --defaults"}`]
    : startsOn && ask
      ? []
      : [ask ? `No setting of ${place.words} is named ${ask}: filament ${SHOW_USAGE.replace(" [<setting or prefix>] [--all]", " --all")} lists them all.` : `Nothing is set for ${place.words}: it runs on Filament's defaults. --all lists every setting.`];
  if (startsOn) lines.push(startLine);
  if (speed && doc.codexSpeed) lines.push(codexSpeedWords(doc.codexSpeed));
  const settings = rows.map((x) => ({ ...x, from: x.from === "global" ? (under[x.path] === "dashboard" ? "dashboard" : "yours") : x.from }));
  return { lines, json: { place: place.kind, settings, ...(startsOn ? { newChatModel: model } : {}), ...(speed && doc.codexSpeed ? { codexSpeed: doc.codexSpeed } : {}) } };
}
