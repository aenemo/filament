// @ts-check
// `filament library connectors`, `library skills`, `library plugins` and `library flows` (x81c): the MCP servers, skills
// and plugins of every chat, a project or one chat, where each stands at every place (the pages' Where), and the saved
// flows, read and changed through the routes Library › Skills, Library › Plugins & Connectors and the Agents tab write
// with, so what the person's press weighs there is weighed here too (http/admin/press.js): a connector added or switched
// on, a test that starts one, and a plugin switched on are refused from a shell while the desktop app runs. A
// connector's env and headers, which may hold keys, come on stdin alone, never as a flag a process list shows. A saved
// flow goes into a chat as a draft: its Start is the person's, on its card.
import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { CliError, EXIT } from "./client.js";
import { readAll } from "./ask.js";
import { flagValue } from "./flows.js";
import { bodyIn, listOf, need, sure, table } from "./library.js";
import { projectOf } from "./set.js";
import { clip, squash } from "../core/text.js";

const PLACE = "[--chat <id> | --project <folder | name | id>]";
export const CONNECTORS_USAGE = `library connectors [list | show <name> | where <name> | add <name> | edit <name> | on <name> | off <name> | inherit <name> | test <name> | remove <name> | tidy] ${PLACE}`;
export const SKILLS_USAGE = `library skills [list | show <name> | where <name> | on <name> | off <name> | inherit <name> | add | write <name> | update <name> | remove <name>] ${PLACE}`;
export const PLUGINS_USAGE = `library plugins [list | where <id> | on <id> | off <id> | inherit <id>] ${PLACE}`;
export const FLOWS_USAGE = "library workflows [list | show <key> | draft <key> --chat <id> <goal> | remove <key>]";

/** @typedef {{ scope: string, words: string, flag: string }} Place  `flag`: the flag that names it again, for a next command */

/**
 * The place `--chat` or `--project` names, else every chat (your defaults): `all`, `project:<id>` or `chat:<id>`, as the
 * routes take it.
 * @param {any} client @param {Record<string, string | true>} flags @returns {Promise<Place>}
 */
async function placeIn(client, flags) {
  const chat = flagValue(flags, "chat");
  const project = flagValue(flags, "project");
  if ((Object.hasOwn(flags, "chat") && !chat.trim()) || (Object.hasOwn(flags, "project") && !project.trim()) || (chat && project)) throw new CliError("say one place: --chat <id> (one chat) or --project <folder | name | id> (a project's chats); neither is every chat", EXIT.usage);
  if (chat) return { scope: `chat:${chat}`, words: `chat ${chat}`, flag: ` --chat ${chat}` };
  if (project) {
    const p = await projectOf(client, project);
    return { scope: `project:${p.id}`, words: `the project ${p.name || p.id}`, flag: ` --project ${p.id}` };
  }
  return { scope: "all", words: "every chat", flag: "" };
}

const enc = encodeURIComponent;
/** A line cut to a length, on one line. @param {unknown} s @param {number} n */
const oneLine = (s, n) => clip(String(s ?? ""), n);

// ── Where: one entry at every place ───────────────────────────────────────────────────────────────────────────────

/** The flag that names a place's scope again, for a next command. @param {unknown} scope */
const flagOf = (scope) => {
  const m = /^(project|chat):(.+)$/.exec(String(scope ?? ""));
  return m ? ` --${m[1]} ${m[2]}` : "";
};

/**
 * Where an entry stands at every place, as the pages' Where says it: a row a place (all chats, each Space, each
 * project), whether its chats get it there and why, and how many chats turn it on or off themselves. `cols` adds the
 * area's own columns; `why` says a row's reason where the area knows more than the place's word.
 * @param {any} w  a where route's answer: `{ places, at, chats }` (app/plugin-places.js `Where`)
 * @param {string} what  the entry, as the first line names it
 * @param {{ cols?: [string, (s: any) => string][], why?: (s: any, said: string) => string, one: string }} o
 *   `one`: the command that shows one chat's own word
 */
function whereLines(w, what, { cols = [], why = (_s, said) => said, one }) {
  /** @type {Map<string, any>} */
  const byKey = new Map((w.places || []).map((/** @type {any} */ p) => [p.place, p]));
  /** @param {any} p */
  const nameOf = (p) => (!p ? "?" : p.kind === "all" ? "all chats" : p.kind === "space" ? `the Space ${p.label}` : p.label);
  /** @param {any} p */
  const placeWords = (p) => `${nameOf(p)}${p.kind === "project" && p.space ? ` (in ${nameOf(byKey.get(p.space))})` : ""}${p.archived ? " (archived)" : ""}`;
  /** @param {any} s */
  const said = (s) =>
    s.set === true ? "turned on here" : s.set === false ? "turned off here" : s.from === "filament" ? "Filament turns it on" : s.from ? `follows ${byKey.has(s.from) ? nameOf(byKey.get(s.from)) : s.from}` : "nothing turns it on";
  const rows = (w.places || []).map((/** @type {any} */ p) => {
    const s = w.at?.[p.place] || { on: false, set: null, from: null };
    return [placeWords(p), s.on ? "on" : "off", ...cols.map(([, cell]) => cell(s)), why(s, said(s))];
  });
  const chats = w.chats || { on: 0, off: 0 };
  const n = (/** @type {number} */ k) => `${k} chat${k === 1 ? "" : "s"}`;
  return [
    `Where ${what} stands:`,
    table([["PLACE", "ON", ...cols.map(([head]) => head), "WHY"], ...rows]),
    chats.on || chats.off ? `${n(chats.on)} turn it on and ${n(chats.off)} off in their own settings: ${one}` : "No chat turns it on or off in its own settings.",
  ];
}

// ── Connectors (MCP servers) ──────────────────────────────────────────────────────────────────────────────────────

/** Where a connector's row comes from, in a few words. @param {any} s */
const fromOf = (s) =>
  s.from === "plugin" ? `plugin ${s.pluginTitle || s.plugin}` : s.from === "global" ? "all chats" : s.from === "space" ? `the Space ${s.spaceName || ""}`.trim() : s.from === "project" ? "the project" : s.from === "session" ? "this chat" : String(s.from || "");

/** Only this chat's own active request takes precedence over the last test. @param {any} s */
const recoveryOf = (s) => s.recoverable ? `${s.signIn?.state === "waiting" ? "Finish sign-in" : "Sign in"} as ${s.account} in this chat` : "";

/** The switch stays on while a connector waits for setup or its launcher. @param {any} s */
const selectedHere = (s) => !!(s?.on || s?.selected || s?.waits?.length);

/** @param {any} s */
function readinessOf(s) {
  if (s.pluginOff) return `plugin ${s.plugin} is off`;
  if (s.readiness?.blocked) return s.readiness.words;
  if (!selectedHere(s) && s.switchedAt === "plugin") return "off by default in its plugin";
  if (s.needsSetup) return "needs setup";
  if (selectedHere(s) && s.reach && (!s.test || s.reach.at > s.test.at))
    return s.reach.problem ? s.reach.problem : "reached";
  return !s.test && s.readiness?.kind === "unknown" ? s.readiness.words : "";
}

/** A connector's last test, or its sign-in, in a few words. @param {any} s */
const stateOf = (s) => recoveryOf(s) || readinessOf(s) || (s.waits?.length ? `waits for ${oneLine(s.waits, 40)}` : s.test ? (s.test.ok ? `answered: ${s.test.words}` : `failed: ${oneLine(s.test.words, 50)}`) : s.signIn?.state ? `sign-in: ${s.signIn.state}` : "");

/** The row a name names at the place, or a usage error naming the list. @param {any} list @param {string} name @param {Place} place */
function rowIn(list, name, place) {
  const s = (list.servers || []).find((/** @type {any} */ x) => x.name === name);
  if (!s) throw new CliError(`no connector named ${name} reaches ${place.words}: filament library connectors${place.flag} lists them`, EXIT.usage);
  return s;
}

/** The flags a connector's fields take, each with a value. */
const SERVER_FLAGS = ["command", "args", "cwd", "url", "type", "note", "tools-off", "startup-timeout", "tool-timeout"];
/** Each time limit's flag, and the field it sets (s6 g-client). */
const CLOCK_FLAGS = /** @type {const} */ ([["startup-timeout", "startupTimeoutSec"], ["tool-timeout", "toolTimeoutSec"]]);

/**
 * The server fields the flags give: `--command` (the program alone: a path with spaces stays one), `--args` (commas, or
 * a JSON list), `--cwd`, `--url`, `--type sse|http`, `--note` (`--note ""` takes the place's note away), `--tools-off`
 * (its tools no agent is given, commas or a JSON list; `""` gives them all again), `--startup-timeout` and
 * `--tool-timeout` in seconds (`""` takes one away: Filament's own). Env and headers are refused
 * here: stdin carries them. A flag typed with no value — `--args --stdio` reads as one — is a usage error, never a
 * field dropped unsaid.
 * @param {any} r
 */
function serverFields(r) {
  for (const k of ["env", "header", "headers"])
    if (r.flags[k] !== undefined) throw new CliError(`a connector's ${k === "env" ? "env" : "headers"} may hold keys, which a command line shows to every program here: hand them in on stdin with --json-stdin ({"env": {"NAME": "value"}}, {"headers": {"Authorization": "…"}})`, EXIT.usage);
  const bare = SERVER_FLAGS.find((k) => r.flags[k] === true);
  if (bare) throw new CliError(`--${bare} takes a value${bare === "args" ? ": one that starts with -- goes as --args=--stdio, or as a JSON list (--args '[\"--stdio\"]')" : ""}`, EXIT.usage);
  /** @type {Record<string, any>} */
  const out = {};
  const f = (/** @type {string} */ n) => flagValue(r.flags, n);
  if (f("command")) out.command = f("command").trim();
  if (f("args")) out.args = listOf(f("args"));
  if (f("cwd")) out.cwd = f("cwd");
  if (f("url")) out.url = f("url").trim();
  if (f("type")) {
    if (f("type") !== "sse" && f("type") !== "http") throw new CliError("--type takes sse or http", EXIT.usage);
    // http: no type, which an edit's merge drops from what it keeps.
    out.type = f("type") === "sse" ? "sse" : undefined;
  }
  if (typeof r.flags.note === "string") out.note = r.flags.note.trim();
  if (typeof r.flags["tools-off"] === "string") out.toolsOff = r.flags["tools-off"].trim() ? listOf(r.flags["tools-off"]) : null;
  for (const [flag, field] of CLOCK_FLAGS) {
    if (typeof r.flags[flag] !== "string") continue;
    const said = r.flags[flag].trim();
    if (!said) {
      out[field] = null;
      continue;
    }
    if (!(Number(said) > 0)) throw new CliError(`--${flag} takes a number of seconds above 0, or "" for Filament's own`, EXIT.usage);
    out[field] = Number(said);
  }
  return out;
}

/**
 * An env or headers map as an edit leaves it: the kept one's names (their values the placeholders the route puts
 * back), under those the body names; a name given null is taken out.
 * @param {any} kept @param {any} given
 */
const mergedMap = (kept, given) => {
  if (given === undefined) return kept;
  if (!given || typeof given !== "object" || Array.isArray(given)) return given;
  const out = { ...(kept && typeof kept === "object" ? kept : {}), ...given };
  for (const [k, v] of Object.entries(out)) if (v === null) delete out[k];
  return out;
};

/** A connector as --json says it: its env's and headers' values never, whatever their names. @param {any} s */
const withoutValues = (s) => {
  if (s?.signIn) {
    const { page, id, ...shown } = s.signIn;
    s = { ...s, signIn: shown };
  }
  if (!s?.spec) return s;
  const hide = (/** @type {any} */ m) => (m && typeof m === "object" ? Object.fromEntries(Object.keys(m).map((k) => [k, "(kept)"])) : m);
  return { ...s, spec: { ...s.spec, ...(s.spec.env ? { env: hide(s.spec.env) } : {}), ...(s.spec.headers ? { headers: hide(s.spec.headers) } : {}) } };
};

/** @param {any} list */
const connectorJson = ({ signInBack, ...list }) => ({ ...list, servers: (list.servers || []).map(withoutValues) });

/** What a connector says, line by line, its env's and headers' values never shown. @param {any} s */
function connectorLines(s) {
  const spec = s.spec || {};
  return [
    `${s.name} (${s.kind || "waiting"}, ${selectedHere(s) ? "on" : "off"}, from ${fromOf(s)})`,
    ...(spec.url ? [`  address: ${spec.url}${spec.type === "sse" ? " (SSE)" : ""}`] : spec.command ? [`  program: ${[spec.command, ...(spec.args || [])].join(" ")}`] : []),
    ...(spec.cwd ? [`  runs in: ${spec.cwd}`] : []),
    ...(spec.env && Object.keys(spec.env).length ? [`  env: ${Object.keys(spec.env).join(", ")} (values kept, not shown)`] : []),
    ...(spec.headers && Object.keys(spec.headers).length ? [`  headers: ${Object.keys(spec.headers).join(", ")} (values kept, not shown)`] : []),
    ...(s.note ? [`  note: ${s.note}`] : []),
    ...(Array.isArray(spec.toolsOff) && spec.toolsOff.length ? [`  tools off (no agent is given them): ${spec.toolsOff.join(", ")}`] : []),
    ...(spec.startupTimeoutSec || spec.toolTimeoutSec ? [`  time limits: ${[spec.startupTimeoutSec ? `${spec.startupTimeoutSec} s to start` : "", spec.toolTimeoutSec ? `${spec.toolTimeoutSec} s a call` : ""].filter(Boolean).join(", ")}`] : []),
    ...(s.account ? [`  signs in as: ${s.account}`] : []),
    ...(s.waits?.length ? [`  waits for: ${s.waits}`] : []),
    ...(readinessOf(s) ? [`  status: ${readinessOf(s)}`] : []),
    `  last test: ${s.test ? `${s.test.ok ? "answered" : "failed"}: ${s.test.words}` : "none yet"}`,
    ...(s.test?.tools?.length ? [`  tools: ${s.test.tools.map((/** @type {any} */ t) => t.name).join(", ")}`] : []),
    ...(s.recoverable ? [`  ${recoveryOf(s)}`] : s.signIn ? [`  sign-in: ${s.signIn.state || "asked"} (Library › Plugins & Connectors signs in)`] : []),
  ];
}

/** @param {any} client @param {any} r @param {Place} place */
async function eventGrants(client, r, place) {
  const [, action = "list", id] = r.words;
  const usage = "filament library connectors events [list | revoke <id> [--yes]] " + PLACE;
  if (action === "list" ? r.words.length > 2 : action !== "revoke" || !id || r.words.length !== 3)
    throw new CliError("usage: " + usage, EXIT.usage);
  /** @typedef {{ name: string, arguments: {chatId?: string}, refreshBefore: string, abandoned: number, lastHttpStatus?: number,
   * deliveryStatus: {lastError: string | null, lastDeliveryAt?: string | null} }} Subscription */
  /** @type {(Omit<import("../core/mcp-events.js").EventGrant, "webhook"> &
   * { webhook?: { origin: string, subscriptions?: Subscription[] } })[]} */
  const all = (await client.get("/mcp-events")).grants;
  const grants = all.filter((g) => place.scope === "all" || place.scope === "project:" + g.projectId ||
    (g.chatId && place.scope === "chat:" + g.chatId));
  if (action === "revoke") {
    if (!grants.some((g) => g.id === id)) throw new CliError("No matching event grant. Check the place and grant id.", EXIT.usage);
    if (!(await sure(r, `Revoke event access for ${id} and discard its history?`)))
      return { lines: ["Access unchanged."], json: { revoked: null } };
    const json = await client.del("/mcp-events/" + enc(id));
    return { lines: [`Revoked event access for ${id}.`], json };
  }
  const rows = grants.map((g) => [g.id, g.projectId, g.chatId || "project", g.events.join(", "), new Date(g.expiresAt).toISOString()]);
  const lines = [
    rows.length ? table([["GRANT", "PROJECT", "CHAT", "EVENTS", "EXPIRES"], ...rows]) : "No matching event grants.",
  ];
  for (const { id, webhook } of grants) {
    if (!webhook) continue;
    lines.push(`${id} · Webhook ${webhook.origin}`);
    if (!webhook.subscriptions?.length) lines.push("  No active subscriptions.");
    for (const sub of webhook.subscriptions || []) {
      const { lastError, lastDeliveryAt } = sub.deliveryStatus;
      const status = sub.lastHttpStatus ? (sub.lastHttpStatus < 400 ? "redirect blocked · " : "") + "HTTP " + sub.lastHttpStatus
        : lastError || (lastDeliveryAt ? "delivered " + lastDeliveryAt : "waiting for events");
      lines.push("  " + [sub.name, sub.arguments.chatId, status, sub.abandoned + " abandoned",
        "expires " + sub.refreshBefore].filter(Boolean).join(" · "));
    }
  }
  lines.push("Grant event access in Library › Plugins & Connectors.");
  return { lines, json: { grants } };
}

/**
 * `filament library connectors …`. → the lines to say, and the answer for --json.
 * @param {any} client @param {any} r  the command's run, its words after `connectors`
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runConnectors(client, r) {
  const [sub = "list", name] = r.words;
  const place = await placeIn(client, r.flags);
  if (sub === "events") return eventGrants(client, r, place);
  const route = `/mcp-servers/${enc(place.scope)}`;
  /** @type {any} */
  const list = await client.get(`/mcp-servers?scope=${enc(place.scope)}`);
  if (sub === "list") {
    const servers = list.servers || [];
    const rows = servers.map((/** @type {any} */ s) => [s.name, s.kind || "-", selectedHere(s) ? "on" : "off", fromOf(s), stateOf(s)]);
    // A list its chats cannot read is left out whole: tidy, at the place that holds it, takes out what they refuse.
    const unread = (list.unread || []).flatMap((/** @type {any} */ u) => [
      `  ${u.at}'s list is not read: ${(u.errors || []).join("; ")}`,
      ...(u.scope ? [`    filament library connectors tidy${flagOf(u.scope)} takes out what its chats cannot read`] : []),
    ]);
    return {
      lines: [
        ...(servers.length ? [`Connectors of ${list.label || place.words}:`, table([["NAME", "KIND", "ON", "FROM", "STATE"], ...rows])] : [`No connector reaches ${place.words}. filament library connectors add <name> --command <program> or --url <address> adds one.`]),
        ...(unread.length ? ["Not read:", ...unread] : []),
      ],
      json: connectorJson(list),
    };
  }
  if (sub === "tidy") {
    /** @type {any} */
    const done = await client.post(`${route}/tidy`, {});
    const dropped = done.dropped || [];
    return {
      lines: dropped.length ? [`Took out of the list for ${place.words} what its chats cannot read:`, ...dropped.map((/** @type {any} */ d) => `  ${d.name}: ${d.why}`)] : [`The list for ${place.words} is read whole: nothing to take out.`],
      json: connectorJson(done),
    };
  }
  const n = need(name, CONNECTORS_USAGE);
  if (sub === "where") {
    const plugin = (list.servers || []).find((/** @type {any} */ x) => x.name === n && x.from === "plugin")?.plugin;
    /** @type {any} */
    const w = await client.get(`/mcp-servers/where?name=${enc(n)}`);
    const known = plugin || Object.values(w.at || {}).some((/** @type {any} */ s) => s.on || s.set !== null || s.from || s.plugin) || w.chats?.on || w.chats?.off;
    if (!known) throw new CliError(`no connector named ${n} is kept at any place: filament library connectors lists them`, EXIT.usage);
    /** @param {any} s @param {string} said */
    const why = (s, said) =>
      [
        s.own ? (s.set ? "its own server here" : "its own server here, switched off")
          : s.plugin && s.set == null && !s.from ? `plugin default (${s.plugin})`
          : plugin && !s.plugin && !s.on && !s.from && s.set == null ? `plugin ${plugin} is off` : said,
        ...(s.pickedHere ? ["account picked here"] : []),
        ...(s.loadHere ? ["how its tools load set here"] : []),
        ...(s.noteHere ? ["a note here"] : []),
        ...(s.unread ? ["its list here is not read"] : []),
      ].join("; ");
    return { lines: whereLines(w, n, { why, one: `filament library connectors --chat <id> shows one` }), json: plugin ? { ...w, plugin } : w };
  }
  if (sub === "show") {
    const s = rowIn(list, n, place);
    return { lines: connectorLines(s), json: withoutValues(s) };
  }
  if (sub === "add") {
    if ((list.servers || []).some((/** @type {any} */ s) => s.name === n && s.own)) throw new CliError(`${list.label || place.words} has a connector named ${n} already: filament library connectors edit ${n}${place.flag} changes it`, EXIT.usage);
    const body = { ...(await bodyIn(r)), ...serverFields(r) };
    if (!("command" in body) && !("url" in body)) throw new CliError(`say what it runs: --command <program> [--args a,b] or --url <address> — usage: filament ${CONNECTORS_USAGE}`, EXIT.usage);
    /** @type {any} */
    const done = await client.put(`${route}/${enc(n)}`, body);
    const s = (done.servers || []).find((/** @type {any} */ x) => x.name === n);
    return { lines: [`Added ${n} for ${place.words}, ${s?.on === false ? "off" : "on"}: its chats get its tools from their next turn.`, `filament library connectors test ${n}${place.flag} connects to it and lists its tools.`], json: withoutValues(s) || { ok: true } };
  }
  if (sub === "edit") {
    const s = rowIn(list, n, place);
    const body = { ...(await bodyIn(r)), ...serverFields(r) };
    if (!Object.keys(body).length) throw new CliError("say what changes: --command, --args, --cwd, --url, --type, --note, --tools-off, --startup-timeout, --tool-timeout, or --json-stdin (env, headers, the whole entry)", EXIT.usage);
    // A note alone is the place's word on any connector that reaches it; the rest changes the place's own server.
    const noteOnly = Object.keys(body).length === 1 && "note" in body;
    if (!noteOnly && !s.own) throw new CliError(`${n} comes from ${fromOf(s)}: change it there, or switch it off here (filament library connectors off ${n}${place.flag})`, EXIT.usage);
    /** @type {Record<string, any>} */
    let entry = body;
    if (!noteOnly) {
      // The server as it stands, its keys as the placeholders the route puts back, under what the flags change: env and
      // headers by name (null takes one out), the rest by field. A new address drops the program's fields; a program
      // where it had an address drops the address's, its account with them (an account is a server's over HTTP).
      const { name: _n, ...spec } = /** @type {Record<string, any>} */ (s.spec || {});
      const toUrl = "url" in body && !spec.url;
      const toProgram = "command" in body && !!spec.url;
      const kept = toUrl ? { ...spec, command: undefined, args: undefined, cwd: undefined, env: undefined } : toProgram ? { ...spec, url: undefined, headers: undefined, type: undefined, account: undefined } : spec;
      const merged = { ...kept, ...body, env: mergedMap(kept.env, body.env), headers: mergedMap(kept.headers, body.headers) };
      entry = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined));
    }
    /** @type {any} */
    const done = await client.put(`${route}/${enc(n)}`, entry);
    return { lines: [`${n} changed for ${place.words}: ${Object.keys(body).join(", ")}.`], json: withoutValues((done.servers || []).find((/** @type {any} */ x) => x.name === n)) || { ok: true } };
  }
  if (sub === "on" || sub === "off") {
    const before = rowIn(list, n, place);
    if (before.pluginOff && sub === "on") throw new CliError(`${n}'s plugin ${before.plugin} is off. Turn it on first with filament library plugins on ${before.plugin}${place.flag}.`, EXIT.usage);
    /** @type {any} */
    const done = await client.put(`${route}/${enc(n)}`, { enabled: sub === "on", ...(before.plugin ? { owner: before.plugin } : {}) });
    const s = (done.servers || []).find((/** @type {any} */ x) => x.name === n);
    return { lines: [`${n} is ${selectedHere(s) ? "on" : "off"} for ${place.words}, from its chats' next turn.`], json: withoutValues(s) || { ok: true } };
  }
  // Its switch here taken back, what else the place says of it kept (an account, how its tools load, a note): the
  // page's Reset. One the place holds itself has nothing beneath to go back to (the route's 409, said here as usage).
  if (sub === "inherit") {
    const had = rowIn(list, n, place);
    if (had.own) throw new CliError(`${n} is kept for ${place.words} itself, with nothing beneath to go back to: switch it on or off (filament library connectors on|off ${n}${place.flag}), or remove it`, EXIT.usage);
    if (!had.switchedHere) return { lines: [`${place.words[0].toUpperCase()}${place.words.slice(1)} has no switch of its own on ${n}: it follows ${fromOf(had)}, ${selectedHere(had) ? "on" : "off"}.`], json: withoutValues(had) };
    /** @type {any} */
    const done = await client.put(`${route}/${enc(n)}`, { enabled: null });
    const s = (done.servers || []).find((/** @type {any} */ x) => x.name === n);
    return { lines: [`${n} follows ${s ? fromOf(s) : "the place beneath"} again for ${place.words}: ${selectedHere(s) ? "on" : "off"}, from its chats' next turn.`], json: withoutValues(s) || { ok: true } };
  }
  if (sub === "test") {
    const s = rowIn(list, n, place);
    const server = s.from === "plugin" ? { plugin: true, name: n, owner: s.plugin } : { ...(s.spec || {}), name: n };
    /** @type {any} */
    const got = await client.post("/mcp-servers/test", { scope: place.scope, server });
    if (!got?.ok) throw new CliError(`${n} did not answer: ${got?.words || "no answer"}${got?.output ? `\n${got.output}` : ""}`, EXIT.failed);
    return { lines: [`${n} answered: ${got.words}.`, ...((got.tools || []).length ? [`  ${got.tools.map((/** @type {any} */ t) => `${t.name}${t.readOnly ? " (reads)" : ""}`).join(", ")}`] : [])], json: got };
  }
  if (sub === "remove") {
    const s = rowIn(list, n, place);
    // One that comes from beneath, which this place switched or picked an account for: the place's whole word on it goes
    // (the page's Clear: its switch, account, loading and note; inherit takes back the switch alone), and the connector
    // follows the place beneath again.
    const ownWord = !s.own && (s.switchedHere || s.pickedHere || s.loadHere || s.noteAt === list.at);
    if (!s.own && !ownWord) throw new CliError(`${n} comes from ${fromOf(s)}: remove it there, or switch it off here (filament library connectors off ${n}${place.flag})`, EXIT.usage);
    if (!(await sure(r, ownWord ? `Clear what ${place.words} says of ${n} itself (its switch, account, loading and note)?` : `Remove the connector ${n} from ${place.words}?`))) return { lines: ["Nothing removed."], json: { removed: null } };
    /** @type {any} */
    const done = await client.del(`${route}/${enc(n)}`);
    if (ownWord) return { lines: [`${place.words[0].toUpperCase()}${place.words.slice(1)} has no word of its own on ${n} now: it follows ${fromOf(s)} again.`], json: { cleared: n } };
    return { lines: [`Removed ${n} from ${place.words}${done?.signedOut ? "; its sign-ins went with it" : ""}.`], json: { removed: n, signedOut: !!done?.signedOut } };
  }
  throw new CliError(`no library connectors command "${sub}" — filament help library`, EXIT.usage);
}

// ── Skills ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where a skill stands at a place, in a few words. @param {any} on  skill-places.js `at` */
const skillOn = (on) => (!on?.on ? "off" : on.here ? "on here" : on.from === "filament" ? "on (Filament's)" : on.from === "all" ? "on (all chats)" : on.from ? `on (from ${on.from})` : "on");

/**
 * `filament library skills …`. → the lines to say, and the answer for --json.
 * @param {any} client @param {any} r  the command's run, its words after `skills`
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runSkills(client, r) {
  const [sub = "list", name] = r.words;
  const place = await placeIn(client, r.flags);
  if (sub === "list") {
    /** @type {any} */
    const all = await client.get(`/skills?place=${enc(place.scope)}`);
    const rows = (all.skills || []).map((/** @type {any} */ s) => [s.name, skillOn(s.on), s.fromWords || s.kind || "", oneLine(s.description, 70)]);
    const plugins = (all.plugins || []).map((/** @type {any} */ p) => `  ${p.title || p.name} (${p.on ? "on" : "off"}): ${[...(p.skills || []), ...(p.commands || [])].join(", ")}`);
    return {
      lines: [`Skills at ${all.place?.label || place.words} (${all.count ?? "?"} of at most ${all.most ?? "?"} reach a chat there):`, table([["NAME", "HERE", "FROM", "WHAT IT IS FOR"], ...rows]), ...(plugins.length ? ["From plugins:", ...plugins] : [])],
      json: all,
    };
  }
  if (sub === "add") {
    const f = (/** @type {string} */ k) => flagValue(r.flags, k);
    /** @type {Record<string, any>} */
    let body;
    if (f("path")) {
      const paths = listOf(f("path")).map((p) => (client.remote ? p : resolve(p)));
      if (client.remote && paths.some((p) => !isAbsolute(p) && !/^[A-Za-z]:[\\/]/.test(p))) throw new CliError(`a folder on ${client.remote.name} is its whole path there`, EXIT.usage);
      body = { paths };
    } else if (f("git")) body = { git: f("git"), ...(f("ref") ? { ref: f("ref") } : {}) };
    else if (f("make")) body = { make: f("make"), ...(f("description") ? { description: f("description") } : {}) };
    else throw new CliError("say what to add: --path <folder> (a skill's folder, or a folder of them), --git <repository> [--ref <branch>], or --make <name> [--description <words>]", EXIT.usage);
    // Added off, as the page adds one: what reaches every chat's instructions is turned on by --on, or later by on.
    const on = r.flags.on === true;
    /** @type {any} */
    const done = await client.post("/skills", { ...body, place: place.scope, on });
    const added = (done.added || []).map((/** @type {any} */ s) => s.name);
    const stayedOff = new Set((done.off || []).map((/** @type {any} */ o) => o.name));
    const turned = on && done.place ? added.filter((/** @type {string} */ s) => !stayedOff.has(s)) : [];
    const off = (done.off || []).map((/** @type {any} */ o) => `  ${o.name} stays off: ${o.why}`);
    const skipped = (done.skipped || []).map((/** @type {any} */ s) => `  ${s.name || s.path || "one"} was not added: ${s.why || s.reason || ""}`);
    return {
      lines: [
        added.length ? `Added ${added.join(", ")}${turned.length ? `; on for ${place.words}: ${turned.join(", ")}` : `, off: filament library skills on <name>${place.flag} turns one on`}.` : "Nothing was added.",
        ...off,
        ...skipped,
        ...(f("make") && added.length ? [`Write its SKILL.md: filament library skills write ${added[0]} < SKILL.md`] : []),
      ],
      json: done,
    };
  }
  const n = need(name, SKILLS_USAGE);
  if (sub === "show") {
    /** @type {any} */
    const s = await client.get(`/skills/${enc(n)}`);
    const places = (s.places || []).map((/** @type {any} */ p) => `${p.label} ${p.on ? "on" : "off"}`).join(", ");
    return {
      lines: [`${s.name} (${s.fromWords || s.kind})${s.there === false ? " — its folder is gone" : ""}`, `  for: ${s.description || ""}`, `  folder: ${s.path}`, `  turned on or off: ${places || "nowhere of its own"}`, `  costs ${s.lineTokens ?? "?"} tokens a request where it is on`, ...((s.books || []).length ? [`  books: ${s.books.map((/** @type {any} */ b) => b.title || b.name).join(", ")}`] : [])],
      json: s,
    };
  }
  if (sub === "where") {
    /** @type {any} */
    const w = await client.get(`/skills/${enc(n)}/where`);
    return { lines: whereLines(w, n, { one: "filament library skills --chat <id> shows one" }), json: w };
  }
  if (sub === "on" || sub === "off" || sub === "inherit") {
    /** @type {any} */
    const done = await client.post(`/skills/${enc(n)}/on`, { place: place.scope, on: sub === "inherit" ? null : sub === "on" });
    return { lines: [`${n} is ${skillOn(done)} for ${done.label || place.words}, from its chats' next request.`], json: done };
  }
  if (sub === "write") {
    if (r.term.tty) throw new CliError(`filament library skills write ${n} reads the file's words from stdin: filament library skills write ${n} < SKILL.md`, EXIT.usage);
    const text = await readAll(r.term.input);
    if (!text.trim()) throw new CliError("stdin was empty: nothing to write", EXIT.usage);
    const file = flagValue(r.flags, "file") || "SKILL.md";
    // `--was <file>`: the text as it was read, kept in a file: written only over that — changed since, by the person on
    // its page or a crafter chat, it is refused and nothing is written (the review of 12-10).
    const wasAt = flagValue(r.flags, "was");
    /** @type {string | undefined} */
    let was;
    if (wasAt)
      try {
        was = readFileSync(resolve(wasAt), "utf8");
      } catch (e) {
        throw new CliError(`--was ${wasAt} could not be read: ${/** @type {any} */ (e)?.message || e}`, EXIT.usage);
      }
    /** @type {any} */
    const done = await client.put(`/skills/${enc(n)}/file`, { path: file, text, ...(was === undefined ? {} : { was }) });
    return { lines: [`Wrote ${file} of ${n} (${text.length} characters).`], json: done };
  }
  if (sub === "update") {
    /** @type {any} */
    const done = await client.post(`/skills/${enc(n)}/update`, {});
    return { lines: [done.changed === false ? `${n} is as its source has it.` : `${n} is updated${done.sha ? ` to ${String(done.sha).slice(0, 9)}` : ""}.`], json: done };
  }
  if (sub === "remove") {
    if (!(await sure(r, `Remove the skill ${n} from your skills, and every place that turns it on?`))) return { lines: ["Nothing removed."], json: { removed: null } };
    /** @type {any} */
    const done = await client.del(`/skills/${enc(n)}`);
    return { lines: [`Removed ${done.removed || n}.`], json: done };
  }
  throw new CliError(`no library skills command "${sub}" — filament help library`, EXIT.usage);
}

// ── Plugins ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `filament library plugins …`: the plugins installed, where each stands at every place, and each turned on or off at
 * a place or back to what it inherits there. Installing and uninstalling stay the page's (Library › Plugins &
 * Connectors).
 * @param {any} client @param {any} r  the command's run, its words after `plugins`
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runPlugins(client, r) {
  const [sub = "list", id] = r.words;
  const place = await placeIn(client, r.flags);
  if (sub === "list") {
    /** @type {any} */
    const all = await client.get("/plugins/installed");
    const plugins = all.plugins || [];
    if (place.scope !== "all") {
      // At one place: where each stands there, a chat's own switch too (the list's places are your defaults' and the
      // projects').
      /** @type {any[]} */
      const at = await Promise.all(plugins.map((/** @type {any} */ p) => client.get(`/plugins/installed/${enc(p.id)}/on?place=${enc(place.scope)}`).catch(() => null)));
      const rows = plugins.map((/** @type {any} */ p, /** @type {number} */ i) => [p.id, p.title || p.name, p.version || "", at[i] ? (at[i].on ? "on" : "off") : "?"]);
      return { lines: plugins.length ? [`Plugins at ${place.words}:`, table([["ID", "NAME", "VERSION", "HERE"], ...rows])] : ["No plugin is installed: Library › Plugins & Connectors installs them."], json: { ...all, at: plugins.map((/** @type {any} */ p, /** @type {number} */ i) => ({ id: p.id, ...(at[i] || {}) })) } };
    }
    const rows = plugins.map((/** @type {any} */ p) => [p.id, p.title || p.name, p.version || "", (p.on || []).filter((/** @type {any} */ x) => x.on).map((/** @type {any} */ x) => x.label).join(", ") || "nowhere"]);
    return { lines: plugins.length ? [table([["ID", "NAME", "VERSION", "ON IN"], ...rows])] : ["No plugin is installed: Library › Plugins & Connectors installs them."], json: all };
  }
  if (sub !== "where" && sub !== "on" && sub !== "off" && sub !== "inherit") throw new CliError(`no library plugins command "${sub}" — filament help library`, EXIT.usage);
  const p = need(id, PLUGINS_USAGE);
  if (sub === "where") {
    /** @type {any} */
    const w = await client.get(`/plugins/installed/${enc(p)}/where`);
    // Whether its hooks run at a place, for a plugin that has hooks Filament runs (`hooks`, their count), as the page's
    // Where speaks of them.
    /** @type {[string, (s: any) => string][]} */
    const cols = w.hooks === 0 ? [] : [["HOOKS", (s) => (!s.on ? "-" : s.hooks ? "run" : "off")]];
    return { lines: whereLines(w, p, { cols, one: "filament library plugins --chat <id> shows one" }), json: w };
  }
  /** @type {any} */
  const done = await client.post(`/plugins/installed/${enc(p)}/on`, { place: place.scope, on: sub === "inherit" ? null : sub === "on" });
  const state = done.on ? "on" : "off";
  return { lines: [`${p} is ${state} for ${done.label || place.words}${sub === "inherit" ? " now, as it inherits," : ","} from its chats' next turn.`], json: done };
}

// ── Saved flows ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A saved flow's boxes, counted. @param {any} f */
const boxesOf = (f) => (f.steps || []).reduce((/** @type {number} */ n, /** @type {any} */ s) => n + (s.boxes || []).length, 0);

/**
 * `filament library flows …`: the saved flows, one shown or removed, and one put into a chat as a draft with the
 * person's goal; its Start stays the person's, on its card.
 * @param {any} client @param {any} r  the command's run, its words after `flows`
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runFlows(client, r) {
  const [sub = "list", key, ...rest] = r.words;
  /** @type {any} */
  const all = await client.get("/flows/saved");
  /** @type {any[]} */
  const flows = all.flows || [];
  /** @param {string} k */
  const flowIn = (k) => {
    // An exact key is unambiguous. A personal name may predate a recipe with the same title.
    const named = flows.filter((x) => String(x.name).toLowerCase() === k.toLowerCase());
    const f = flows.find((x) => x.key === k) || named.find((x) => !x.shipped) || named[0];
    if (!f) throw new CliError(`no saved workflow ${k}: filament library workflows lists them`, EXIT.usage);
    return f;
  };
  if (sub === "list") {
    const rows = flows.map((f) => [f.key, f.name, String((f.steps || []).length), String(boxesOf(f)), f.shipped ? "Filament" : "yours"]);
    return { lines: [table([["KEY", "NAME", "STEPS", "BOXES", "WHOSE"], ...rows]), "Ask for a draft with /workflow in chat. Choose Save as a workflow… or Save a copy… on the card to reuse its steps."], json: all };
  }
  const f = flowIn(need(key, FLOWS_USAGE));
  if (sub === "show") {
    const lines = [`${f.name} (\`${f.key}\`, ${f.shipped ? "ships with Filament" : "yours"})`];
    if (f.requirements) lines.push(f.requirements);
    (f.steps || []).forEach((/** @type {any} */ s, /** @type {number} */ i) => {
      lines.push(`  ${i + 1}. ${s.why || "a step"}`);
      for (const b of s.boxes || []) {
        const who = b.kind === "review" ? "Your review" : `@${b.agent}`;
        const needs = b.needs?.length ? ` (needs ${b.needs.join(", ")})` : "";
        lines.push(`     ${b.id ? b.id + " · " : ""}${who}${b.model ? ` on ${b.model}` : ""}${b.gate ? ", a gate" : ""}${b.readOnly ? ", read-only" : ""}${needs}: ${squash(b.words)}`);
      }
    });
    return { lines, json: f };
  }
  if (sub === "draft") {
    const chat = flagValue(r.flags, "chat");
    if (!chat) throw new CliError(`a draft goes into a chat: filament library workflows draft ${f.key} --chat <id> <what it is to do>`, EXIT.usage);
    const goal = rest.join(" ").trim();
    if (!goal) throw new CliError(`say what it is to do: filament library workflows draft ${f.key} --chat ${chat} <goal>`, EXIT.usage);
    /** @type {any} */
    const done = await client.post(`/sessions/${enc(chat)}/flows`, { saved: f.key, goal });
    const lines = [`${f.name} waits in chat ${chat} as a draft${done.flow?.id ? ` (${done.flow.id})` : ""}: it starts on the person's Start, on its card there.`];
    if (done.flow?.problem) lines.push(`Before Start, edit the draft. ${done.flow.problem}`);
    return { lines, json: done.flow || done };
  }
  if (sub === "remove") {
    if (f.shipped) throw new CliError(`${f.name} ships with Filament and stays`, EXIT.usage);
    if (!(await sure(r, `Remove the saved workflow ${f.name}?`))) return { lines: ["Nothing removed."], json: { removed: null } };
    await client.del(`/flows/saved/${enc(f.key)}`);
    return { lines: [`Removed the saved workflow ${f.name}.`], json: { removed: f.key } };
  }
  throw new CliError(`no library workflows command "${sub}" — filament help library`, EXIT.usage);
}
