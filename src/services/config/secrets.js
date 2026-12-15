// @ts-check
// Encryption at rest for secrets inside config.json (API keys, tokens, inbound keys). AES-256-GCM with a random
// key kept in `secret.key` next to the config. Copying config.json alone to another machine leaves the secrets
// unreadable, which is the point; copy secret.key along with it to move an installation.
import { tryRemoveFileSync } from "../../files/remove-tree.js";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { writeFileSync, mkdirSync, chmodSync, constants as fsConstants, copyFileSync, linkSync } from "node:fs";
import { join } from "node:path";
import { keptReads } from "../kept-reads.js";
import { SECRET_HEADER_RE, keyShapesMasked } from "../../core/redact.js";
import { ownModelsUrl, upstreamBaseUrl } from "../../core/routing.js";

const PREFIX = "enc:v1:";
// Where secrets live in a config. Besides the obvious fields, free-form maps can hold credentials: the agent's
// environment (`CURSOR_API_KEY`, `OPENAI_API_KEY` …) and custom outbound headers (`Authorization`, `x-api-key`) — an
// upstream's own extra headers and every rules layer's `headers.set`. Entries whose NAME looks like a credential, or
// whose value has a key's own shape, are treated as secrets: sealed on disk, masked in the UI. A
// program's arguments and a server's address can hold one too, by a flag's or a query parameter's name, or within a
// text (`serverSlots`, `argSlots`).
// A header's rule is core's `SECRET_HEADER_RE`, which the record's masking reads too.
export const SECRET_ENV_RE = /key|token|secret|password|passwd|credential|auth/i;
/** The fields of a language server's entry (`lsp.servers`) that are free-form, and so can hold a credential. */
const LSP_SECRET_FIELDS = Object.freeze(["initializationOptions", "settings"]);
/**
 * The credential slots of one language server's entry (`lsp.servers`): each string its options and settings hold, at
 * any depth, under a name that reads as a credential (`SECRET_ENV_RE`) or within one (`auth: { bearer }`, a list of
 * keys). The one rule of what of a language server is sealed at rest, shown as the placeholder and put back from the
 * kept value. Each slot is the object or list that holds the string, its key there, and its way from the entry, a step
 * a key.
 * @param {unknown} e @returns {[any, string | number, (string | number)[]][]}
 */
export function lspSecretSlots(e) {
  /** @type {[any, string | number, (string | number)[]][]} */
  const out = [];
  /** @param {any} held @param {string | number} k @param {(string | number)[]} way @param {boolean} under */
  const walk = (held, k, way, under) => {
    const v = held[k];
    if (typeof v === "string") {
      if (under) out.push([held, k, way]);
    } else if (Array.isArray(v)) v.forEach((_, i) => walk(v, i, [...way, i], under));
    else if (v && typeof v === "object") for (const n of Object.keys(v)) walk(v, n, [...way, n], under || SECRET_ENV_RE.test(n));
  };
  if (e && typeof e === "object" && !Array.isArray(e)) for (const field of LSP_SECRET_FIELDS) if (Object.hasOwn(e, field)) walk(e, field, [field], false);
  return out;
}
/**
 * Whether a credential's place holds one: text, or a number written in its place, which its readers send as its text
 * (adapters/agents/chat-servers.js `mapOf`, a header's `String`, a process's environment) and `sealConfig` seals so.
 * @param {unknown} v @returns {v is string | number}
 */
export const holdsCredential = (v) => (typeof v === "string" && v !== "") || (typeof v === "number" && Number.isFinite(v));
/** What a page, an answer or a card shows in a credential's place, and what sent back in it keeps the credential. */
export const SECRET_PLACEHOLDER = "__SECRET__";
/**
 * Whether a value in a credential's place is of a shape no credential is written in — a list, an object, true —, though
 * its readers send it as its text (`String`: an agent's process, a header, chat-servers.js `mapOf`): `credentialsAsText`
 * makes it that text as a hand-written file is read, and a save is refused it in words (`oddCredentials`).
 * @param {unknown} v
 */
const isOdd = (v) => v != null && typeof v !== "string" && !(typeof v === "number" && Number.isFinite(v));
/**
 * Whether a value at a place that can hold a credential is one by what it holds, whatever its name: a key's own shape
 * (core/redact.js `keyShapesMasked`) — in a list too, as its readers send it —, or a value sealed or a placeholder
 * there — what a stored config holds there once sealed, and a page's sends back —, or nothing: a sealed value this
 * secret.key cannot open is opened as "", and its place is kept for it (`keepUnreadable`), though nothing empty is
 * sealed, shown masked or sent. @param {unknown} v
 */
const heldByValue = (v) => {
  if (v === "") return true;
  const text = typeof v === "string" ? v : Array.isArray(v) ? String(v) : null;
  return text !== null && (isSealed(text) || text.includes(SECRET_PLACEHOLDER) || keyShapesMasked(text, SECRET_PLACEHOLDER) !== text);
};
/**
 * The credential slots of an environment's or a headers' place, which may be a map (`{ NAME: value }`) or ACP's own list
 * (`[{ name, value }]`, its EnvVariable and HttpHeader, as an agent is given them: adapters/agents/chat-servers.js
 * `mapOf`): each value whose name reads as a credential by `re` (`SECRET_ENV_RE` a variable's, `SECRET_HEADER_RE` a
 * header's), or that is one by what it holds (`heldByValue`: `MY_PAT=ghp_…`), at `<at>.<name>` in either form, so one
 * written in the other keeps its place; a second item by one name in the list `#2`, so two never share a secret. Every
 * such place is read in both forms, whichever its readers take: one written in a form none of them takes reaches
 * nobody, yet holds the person's credential all the same — and so is a list of pairs (`[["Authorization", "Bearer
 * …"]]`), which none takes, and which `odd`, where given, is told of. Each slot is the whole value (`within` false).
 * @param {unknown} held @param {string} at @param {RegExp} re @param {string[]} [odd]
 * @returns {[any, string | number, string, boolean][]}
 */
function pairSlots(held, at, re, odd) {
  /** @type {[any, string | number, string, boolean][]} */
  const out = [];
  if (Array.isArray(held)) {
    /** @type {Map<string, number>} */
    const names = new Map();
    for (const e of held) {
      const pair = Array.isArray(e) && e.length === 2 && typeof e[0] === "string";
      const name = pair ? e[0] : e && typeof e === "object" && typeof e.name === "string" ? e.name : null;
      if (name === null) continue;
      if (pair && odd && !odd.includes(at)) odd.push(at);
      const n = (names.get(name) || 0) + 1;
      names.set(name, n);
      const k = pair ? 1 : "value";
      if (re.test(name) || heldByValue(e[k])) out.push([e, k, `${at}.${name}${n > 1 ? `#${n}` : ""}`, false]);
    }
  } else if (held && typeof held === "object") for (const k of Object.keys(held)) if (re.test(k) || heldByValue(held[k])) out.push([held, k, `${at}.${k}`, false]);
  return out;
}

/** An address: its scheme and `//`. */
const URL_START = /^[a-z][a-z0-9+.-]*:\/\//i;
/** An address's password (`https://user:…@host`): what is before it, it, and the `@` after it. */
const URL_PASSWORD = /^([a-z][a-z0-9+.-]*:\/\/[^/?#@:]*:)([^/?#@]+)(@)/i;
/** An argument `name=value` (`API_KEY=…`, `--api-key=…`): what is before its value, its name, and its value. */
const NAMED_ARG = /^(-{0,2}([A-Za-z_][\w.-]*)=)([\s\S]+)$/;
/** An argument `Name: value` (`--header "Authorization: Bearer …"`): what is before its value, its name, and its value. */
const HEADER_ARG = /^(([A-Za-z][\w-]*):[ \t]*)(\S[\s\S]*)$/;
/**
 * A value that only names where a credential is kept, which Filament or a plugin fills in as the program starts
 * (`${user_config.token}`, `Bearer ${GITHUB_TOKEN}`): no credential, and shown as written — it says where the value
 * comes from.
 */
const REFERENCE = /^(?:(?:Bearer|Basic|Token)\s+)?\$\{[^{}]+\}$/i;
/** A flag alone (`--api-key`), whose value is the argument after it: its name. */
const FLAG_ARG = /^-{1,2}([A-Za-z][\w.-]*)$/;
/** A query parameter's name as written, read as it means. @param {string} name */
const paramName = (name) => {
  try {
    return decodeURIComponent(name.replace(/\+/g, " "));
  } catch {
    return name;
  }
};

/**
 * A text of a server's or an agent's — its address, an argument — with each credential within it as `mark`, the rest
 * as written: an address's password, and each query parameter's value whose name reads as a credential's
 * (`SECRET_ENV_RE`: `?api_key=…`); the value of an argument `name=value` whose name does, or `Name: value` whose name
 * reads as a header's (`SECRET_HEADER_RE`); and every credential its own shape gives away (core/redact.js
 * `keyShapesMasked`). The text itself where it holds none, or only a reference to one (`REFERENCE`).
 * @param {string} text @param {string} [mark]
 */
export function credentialsMasked(text, mark = SECRET_PLACEHOLDER) {
  let s = String(text);
  if (URL_START.test(s)) {
    s = s.replace(URL_PASSWORD, (all, head, password, at) => (REFERENCE.test(password) ? all : head + mark + at));
    const q = s.indexOf("?");
    if (q >= 0) {
      const hash = s.indexOf("#", q);
      const end = hash < 0 ? s.length : hash;
      const query = s.slice(q, end).replace(/([?&])([^=&#]+)=([^&#]+)/g, (all, sep, name, value) => (SECRET_ENV_RE.test(paramName(name)) && !REFERENCE.test(value) ? `${sep}${name}=${mark}` : all));
      s = s.slice(0, q) + query + s.slice(end);
    }
  } else {
    const named = NAMED_ARG.exec(s);
    const header = named ? null : HEADER_ARG.exec(s);
    if (named && SECRET_ENV_RE.test(named[2]) && !REFERENCE.test(named[3])) s = named[1] + mark;
    else if (header && SECRET_HEADER_RE.test(header[2]) && !REFERENCE.test(header[3])) s = header[1] + mark;
  }
  return keyShapesMasked(s, mark);
}

/**
 * The credential slots of a program's arguments: the one after a flag whose name reads as a credential's (`--api-key
 * sk-…`), the whole of it, unless it is only a reference to one (`REFERENCE`); one with a credential within it
 * (`credentialsMasked`), within; one sealed, holding the
 * placeholder or empty (`heldByValue`), at either — what a stored list opens, a page's puts back and an unreadable one
 * keeps. Each its index, and whether it is within.
 * @param {unknown} args @returns {[number, boolean][]}
 */
export function argSlots(args) {
  /** @type {[number, boolean][]} */
  const out = [];
  if (!Array.isArray(args)) return out;
  args.forEach((a, i) => {
    if (typeof a !== "string") return;
    const flag = i > 0 && typeof args[i - 1] === "string" ? FLAG_ARG.exec(args[i - 1]) : null;
    if (flag && SECRET_ENV_RE.test(flag[1]) && !a.startsWith("-") && !REFERENCE.test(a)) out.push([i, false]);
    else if (heldByValue(a) || credentialsMasked(a) !== a) out.push([i, true]);
  });
  return out;
}

/** A place under `at`, or the place itself where `at` is none. @param {string} at @param {string} way */
const under = (at, way) => (at ? `${at}.${way}` : way);

/**
 * The credential slots of one MCP server's entry (`plugins.mcp`, an agent's `acp.mcpServers`), each at `<at>.<its
 * way>`: its env's and its headers' (`pairSlots`), each argument that is one or holds one (`argSlots`: `args.<i>`), and
 * its address where it holds one (`url`: a query's key, a password). The one rule of what of a server is sealed at
 * rest, shown as the placeholder and put back from the kept value. Each slot is what holds the value, its key there, its
 * place, and whether its credential is within a text that stays readable around it (`credentialsMasked`) or is the
 * whole value. `odd`, where given, is told each place of its env or headers written in a form no reader takes
 * (`pairSlots`). @param {unknown} e @param {string} [at] @param {string[]} [odd]
 * @returns {[any, string | number, string, boolean][]}
 */
export function serverSlots(e, at = "", odd = undefined) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return [];
  const s = /** @type {Record<string, any>} */ (e);
  /** @type {[any, string | number, string, boolean][]} */
  const out = [...pairSlots(s.env, under(at, "env"), SECRET_ENV_RE, odd), ...pairSlots(s.headers, under(at, "headers"), SECRET_HEADER_RE, odd)];
  for (const [i, within] of argSlots(s.args)) out.push([s.args, i, under(at, `args.${i}`), within]);
  const url = s.url;
  if (typeof url === "string" && (heldByValue(url) || credentialsMasked(url) !== url)) out.push([s, "url", under(at, "url"), true]);
  return out;
}

/**
 * How a kept credential is shown: within a text, the text with each credential as the placeholder
 * (`credentialsMasked`); else, or sealed, the placeholder. @param {unknown} kept @param {boolean} within
 */
export const shownCredential = (kept, within) => (within && !isSealed(kept) ? credentialsMasked(String(kept)) : SECRET_PLACEHOLDER);

/**
 * What a value sent back to a credential's place stands for: the kept value, where it is that value as it was shown
 * (`shownCredential`) — the placeholder, or a text with the credentials within it as the placeholder and the rest as it
 * was —; null where it stands for nothing kept (a text changed around a placeholder: its credential is typed again).
 * @param {string} sent @param {unknown} kept @param {boolean} within
 */
export function keptFor(sent, kept, within) {
  if (!holdsCredential(kept) || (typeof kept === "string" && kept.includes(SECRET_PLACEHOLDER))) return null;
  return sent === SECRET_PLACEHOLDER || sent === shownCredential(kept, within) ? kept : null;
}

/**
 * The flag a program's argument is the value of — the one before it, where the argument is a credential's whole
 * (`argSlots`: `--api-key sk-…`) —, else null: what, beside its place, tells such an argument as shown (the placeholder
 * alone) from another. @param {unknown} held @param {unknown} k @param {boolean | undefined} within
 */
export const flagOf = (held, k, within) =>
  !within && Array.isArray(held) && typeof k === "number" && k > 0 && typeof held[k - 1] === "string" && FLAG_ARG.test(held[k - 1]) ? held[k - 1] : null;

/** @typedef {Map<string, { v: unknown, within: boolean, flag: string | null }>} KeptSlots each kept credential by its place */
/**
 * The credentials slots hold (`secretSlots`, `serverSlots`), by place, for `keptAt` to find what a value sent back
 * stands for. @param {[any, any, string, boolean?][]} slots @returns {KeptSlots}
 */
export const keptSlots = (slots) => new Map(slots.map(([held, k, where, within]) => [where, { v: held?.[k], within: !!within, flag: flagOf(held, k, within) }]));

/** A program's argument's place, and the list's place before its index. */
const ARG_PLACE = /^((?:.*\.)?args\.)\d+$/;
/**
 * What a value sent back to a credential's place stands for (`keptFor`) among `kept`: the credential kept at the same
 * place, a flag's value after the same flag; else, for a program's argument — a list the person may have moved around
 * it —, the one credential its list keeps that it is as shown, after the same flag where it is a flag's value. Null
 * where nothing, or more than one value, stands behind it.
 * @param {KeptSlots} kept @param {string} where @param {string} sent
 * @param {string | null} flag  the flag the sent argument is the value of (`flagOf`)
 */
export function keptAt(kept, where, sent, flag) {
  const here = kept.get(where);
  const same = here && here.flag === flag ? keptFor(sent, here.v, here.within) : null;
  const list = ARG_PLACE.exec(where)?.[1];
  if (same !== null || !list) return same;
  const found = new Set();
  for (const [at, k] of kept)
    if (at.startsWith(list) && /^\d+$/.test(at.slice(list.length)) && k.flag === flag && shownCredential(k.v, k.within) === sent) {
      const v = keptFor(sent, k.v, k.within);
      if (v !== null) found.add(v);
    }
  return found.size === 1 ? [...found][0] : null;
}
/**
 * Each slot's place names its upstream by its id — or by `idOf`: a page's draft names an upstream it renamed by the id
 * it was read under (mergeSecrets) — and its route by its match, a second route with the same match `#2`, so a route
 * added above another, or moved, never takes that one's secrets. Every place of an environment or of headers is read by
 * one rule (`pairSlots`), a map or ACP's list alike, and an MCP server's and an agent's arguments by another
 * (`serverSlots`, `argSlots`). Each slot: what holds the value, its key there, its place, and whether its credential is
 * within a text (`within`, as `credentialsMasked` shows it) rather than the whole value. `odd`, where given, is told
 * each place of an environment or of headers written in a form no reader takes (`pairSlots`).
 * @param {any} c @param {{ idOf?: (u: any) => string, odd?: string[] }} [o] @returns {[any, any, string, boolean?][]}
 */
export function secretSlots(c, { idOf = (u) => u.id, odd = undefined } = {}) {
  /** @type {[any, any, string, boolean?][]} */
  const out = [];
  const headerSlots = (owner, where) => out.push(...pairSlots(owner?.rules?.headers?.set, `${where}.rules.headers.set`, SECRET_HEADER_RE, odd));
  for (const u of c.upstreams || []) {
    const id = idOf(u);
    out.push([u, "apiKey", `upstreams.${id}.apiKey`]);
    if (u.qoder)
      out.push(
        [u.qoder, "accessToken", `upstreams.${id}.qoder.accessToken`],
        [u.qoder, "refreshToken", `upstreams.${id}.qoder.refreshToken`],
      );
    out.push(...pairSlots(u.acp?.env, `upstreams.${id}.acp.env`, SECRET_ENV_RE, odd));
    // The agent's own program's arguments, by the one rule a server's are read by (`argSlots`).
    for (const [i, within] of argSlots(u.acp?.args)) out.push([u.acp.args, i, `upstreams.${id}.acp.args.${i}`, within]);
    // The MCP servers a coding agent connects to (`acp.mcpServers`): each one's credentials (`serverSlots`), by its name
    // — its command where it has none, as the agent's session names it; a second one by the same name `#2`, so two
    // never share a secret.
    /** @type {Map<string, number>} */
    const names = new Map();
    for (const m of Array.isArray(u.acp?.mcpServers) ? u.acp.mcpServers : []) {
      const name = m && typeof m === "object" ? String(m.name || m.command || "") : "";
      if (!name) continue;
      const n = (names.get(name) || 0) + 1;
      names.set(name, n);
      out.push(...serverSlots(m, `upstreams.${id}.acp.mcpServers.${name}${n > 1 ? `#${n}` : ""}`, odd));
    }
    out.push(...pairSlots(u.headers, `upstreams.${id}.headers`, SECRET_HEADER_RE, odd));
    headerSlots(u, `upstreams.${id}`);
  }
  if (c.server) out.push([c.server, "adminToken", "server.adminToken"]);
  if (c.agentLoop?.web && typeof c.agentLoop.web === "object") out.push([c.agentLoop.web, "searchApiKey", "agentLoop.web.searchApiKey"]);
  out.push(...pairSlots(c.rules?.headers?.set, "rules.headers.set", SECRET_HEADER_RE, odd));
  /** @type {Map<string, number>} */
  const matches = new Map();
  for (const r of c.routes || []) {
    const match = String(r?.match ?? "");
    const n = (matches.get(match) || 0) + 1;
    matches.set(match, n);
    headerSlots(r, `routes.${match}${n > 1 ? `#${n}` : ""}`);
  }
  // Your MCP servers for all chats (`sessions.defaults`, nested or dotted): each one's credentials (`serverSlots`) by its
  // name. A whole Save stores the map as written, so a name can come twice — in one list, or once in each spelling —
  // though the settings' reader takes no list that names one twice, and one spelling of the two; the second is `#2`, so
  // two never share a secret.
  const defaults = c.sessions?.defaults;
  /** @type {Map<string, number>} */
  const named = new Map();
  for (const list of [defaults?.plugins?.mcp, defaults?.["plugins.mcp"]])
    for (const m of Array.isArray(list) ? list : []) {
      if (!m || typeof m !== "object" || typeof m.name !== "string") continue;
      const n = (named.get(m.name) || 0) + 1;
      named.set(m.name, n);
      out.push(...serverSlots(m, `sessions.defaults.plugins.mcp.${m.name}${n > 1 ? `#${n}` : ""}`, odd));
    }
  // Your language servers for all chats likewise (`lsp.servers`): what each one's options and settings hold under a
  // credential's name (`lspSecretSlots`), by its name and its way there.
  /** @type {Map<string, number>} */
  const servers = new Map();
  for (const list of [defaults?.lsp?.servers, defaults?.["lsp.servers"]])
    for (const e of Array.isArray(list) ? list : []) {
      if (!e || typeof e !== "object" || typeof e.name !== "string") continue;
      const n = (servers.get(e.name) || 0) + 1;
      servers.set(e.name, n);
      for (const [held, k, way] of lspSecretSlots(e)) out.push([held, k, `sessions.defaults.lsp.servers.${e.name}${n > 1 ? `#${n}` : ""}.${way.join(".")}`]);
    }
  return out;
}

/**
 * A config with each credential written in a shape no credential is written in (`isOdd`: `["sk-…"]`, an object) as
 * the text its readers send of it — `String`, what an agent's process, a header and an MCP server have been given —,
 * which `sealConfig` then seals: what a file written by hand holds, read so. The config itself where it holds none.
 * @param {any} cfg
 */
export function credentialsAsText(cfg) {
  const inbound = (/** @type {any} */ c) => (Array.isArray(c?.server?.inboundKeys) ? c.server.inboundKeys : []);
  if (!secretSlots(cfg).some(([held, k]) => isOdd(held?.[k])) && !inbound(cfg).some(isOdd)) return cfg;
  const c = structuredClone(cfg);
  for (const [held, k] of secretSlots(c)) if (isOdd(held?.[k])) held[k] = String(held[k]);
  if (inbound(c).some(isOdd)) c.server.inboundKeys = inbound(c).map((/** @type {unknown} */ k) => (isOdd(k) ? String(k) : k));
  return c;
}

/**
 * What a save is refused for, in words, where a credential is written in a shape no reader takes as written: a value
 * that is a list, an object or true (`isOdd`), and an environment or headers written as a list of pairs, which no
 * reader takes (`pairSlots`). Never the value itself. @param {any} cfg @returns {string[]}
 */
export function oddCredentials(cfg) {
  /** @type {string[]} */
  const pairs = [];
  const shape = (/** @type {unknown} */ v) => (Array.isArray(v) ? "a list" : typeof v === "object" ? "an object" : `a ${typeof v} (${String(v)})`);
  const values = secretSlots(cfg, { odd: pairs })
    .filter(([held, k]) => isOdd(held?.[k]))
    .map(([held, k, where]) => `${where} holds ${shape(held[k])} where a credential goes: write the credential as text`);
  const keys = (Array.isArray(cfg?.server?.inboundKeys) ? cfg.server.inboundKeys : [])
    .flatMap((/** @type {unknown} */ k, /** @type {number} */ i) => (isOdd(k) ? [`server.inboundKeys[${i}] holds ${shape(k)} where a key goes: write the key as text`] : []));
  return [...pairs.map((at) => `${at} is written as ["name", "value"] pairs, which nothing reads: write it as { "Name": "value" }`), ...values, ...keys];
}

/**
 * An address as a key's move is told by it: its scheme, host and port, in lower case — a path on the same host is the
 * same address —; one that is no URL, its own text. @param {unknown} url
 */
const hostOf = (url) => {
  const text = String(url ?? "").trim();
  try {
    const u = new URL(text);
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return text.toLowerCase();
  }
};
/**
 * The addresses an upstream sends what it holds to: where its requests go (core/routing.js `upstreamBaseUrl`: its own
 * address, else its kind's) — for a Qoder account with its region, whose hosts differ — and where its models are read
 * from when that is an address of its own (core/routing.js `ownModelsUrl`).
 * @param {any} u @returns {string[]}
 */
const sentTo = (u) => {
  const models = ownModelsUrl(u);
  return [`${hostOf(upstreamBaseUrl(u))}${u?.qoder ? ` ${String(u.qoder.region || "")}` : ""}`, ...(models ? [hostOf(models)] : [])];
};
/**
 * Every credential a config's upstreams hold that Filament sends for them — an upstream's key, its sign-in's tokens, a
 * header that carries one (`secretSlots`; a coding agent's environment is its program's, never sent) — with each
 * address it is sent to (`sentTo`). By the credential itself, never its upstream's id: one a renamed or a new upstream
 * takes with it is the same one. The config's weigher reads it for a key whose address moves (session-settings.js
 * `keysMove`; s-rows, 11-12). @param {any} cfg @returns {Map<string, Set<string>>}
 */
export function keysSentTo(cfg) {
  /** @type {Map<string, Set<string>>} */
  const out = new Map();
  for (const u of Array.isArray(cfg?.upstreams) ? cfg.upstreams : []) {
    if (!u || typeof u !== "object") continue;
    const to = sentTo(u);
    for (const [held, k, where] of secretSlots({ upstreams: [u] }, { idOf: () => "" })) {
      if (!holdsCredential(held?.[k]) || where.startsWith("upstreams..acp.")) continue;
      const key = String(held[k]);
      const at = out.get(key) || new Set();
      for (const a of to) at.add(a);
      out.set(key, at);
    }
  }
  return out;
}

/** The decoded 32-byte key buffers, kept while each `secret.key` stands (services/kept-reads.js): a value opened at every model round decodes its key once. */
const keptKeys = keptReads((text) => {
  const key = Buffer.from(text.trim(), "base64");
  return key.length === 32 ? key : null;
});

export function loadKey(dataDir, { create = true } = {}) {
  const file = join(dataDir, "secret.key");
  let exists = false;
  /** @type {Buffer | null} */
  let decoded = null;
  try {
    decoded = keptKeys.read(file);
    exists = true;
  } catch (/** @type {any} */ e) {
    if (e?.code !== "ENOENT" && e?.code !== "ENOTDIR") throw e;
  }
  if (exists) {
    if (decoded) return decoded;
    // Never replace an unreadable key: every stored secret was encrypted with it, and a fresh key would silently turn
    // them all into empty strings and mint a new inbound key nobody knows.
    throw new Error(
      `${file} exists but is not a valid key (expected 32 base64 bytes). Restore it from a backup or, to start over, delete it together with the encrypted values in config.json. Filament will not overwrite it.`,
    );
  }
  if (!create) return null;
  mkdirSync(dataDir, { recursive: true });
  const key = randomBytes(32);
  // Whole or not at all: on the disk beside its name, then named. A key a crash cut short would open none of the
  // secrets sealed with it, and is never replaced (x92) — nor is one another Filament starting on this folder named
  // meanwhile, which this one goes on with instead.
  const tmp = `${file}.${process.pid}.tmp`;
  let named = true;
  try {
    writeFileSync(tmp, key.toString("base64") + "\n", { mode: 0o600, flush: true });
    try {
      chmodSync(tmp, 0o600);
    } catch {}
    // A hard link never replaces a file: one standing there already is the key named first.
    try {
      linkSync(tmp, file);
    } catch (/** @type {any} */ e) {
      if (e?.code === "EEXIST") named = false;
      else if (LINKLESS.has(e?.code)) named = copiedOnce(tmp, file);
      else throw e;
    }
  } finally {
    // The temp name may still share the named key's inode. Only unlink it.
    tryRemoveFileSync(tmp);
  }
  return named ? key : /** @type {Buffer} */ (loadKey(dataDir, { create: false }));
}

/** The codes a volume refuses a hard link with (FAT's, a share's): a file is copied into place there instead. */
const LINKLESS = new Set(["EPERM", "ENOTSUP", "EXDEV", "EINVAL", "ENOSYS"]);

/** `from` copied to `to` where no file stands there yet; false where one did. @param {string} from @param {string} to */
function copiedOnce(from, to) {
  try {
    copyFileSync(from, to, fsConstants.COPYFILE_EXCL);
    return true;
  } catch (/** @type {any} */ e) {
    if (e?.code === "EEXIST") return false;
    throw e;
  }
}
export const isSealed = (v) => typeof v === "string" && v.startsWith(PREFIX);
export function seal(plain, key) {
  if (typeof plain !== "string" || !plain || isSealed(plain)) return plain;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const tag = c.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, ct]).toString("base64");
}
export function open(sealed, key) {
  if (!isSealed(sealed)) return sealed;
  const buf = Buffer.from(sealed.slice(PREFIX.length), "base64");
  const iv = buf.subarray(0, 12),
    tag = buf.subarray(12, 28),
    ct = buf.subarray(28);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}
// Returns a copy with every secret field sealed (inbound keys too), a number written in a secret's place as its text
// (`holdsCredential`). Idempotent.
export function sealConfig(cfg, key) {
  const c = structuredClone(cfg);
  for (const [obj, k] of secretSlots(c))
    if (obj && holdsCredential(obj[k])) obj[k] = seal(String(obj[k]), key);
  if (Array.isArray(c.server?.inboundKeys))
    c.server.inboundKeys = c.server.inboundKeys.map((k) => seal(holdsCredential(k) ? String(k) : k, key));
  return c;
}
// A config about to be written, with each sealed value of the one stored on disk that `key` cannot open kept as it is
// stored, where the new one holds nothing in its place: a secret.key missing or another's opens such a value as "", and
// a save must not write that "" over it — each stays sealed until one is entered in its place, and opens again once its
// own key is back. Inbound keys likewise, after the ones in use. A secret the new config no longer has a place for (an
// upstream removed) goes with it, and so does one at a place in `forget` — a Remove, the person's own act. Returns `cfg`
// itself when nothing is kept.
/** @param {any} cfg @param {any} stored @param {Buffer | null} key @param {{ forget?: string[] }} [o] */
export function keepUnreadable(cfg, stored, key, { forget = [] } = {}) {
  if (!stored || typeof stored !== "object") return cfg;
  const unreadable = (v) => {
    if (!isSealed(v)) return false;
    if (!key) return true;
    try {
      open(v, key);
      return false;
    } catch {
      return true;
    }
  };
  const kept = new Map();
  for (const [obj, k, where] of secretSlots(stored)) if (obj && unreadable(obj[k]) && !forget.includes(where)) kept.set(where, obj[k]);
  const lostKeys = (Array.isArray(stored.server?.inboundKeys) ? stored.server.inboundKeys : []).filter(unreadable);
  if (!kept.size && !lostKeys.length) return cfg;
  const c = structuredClone(cfg);
  for (const [obj, k, where] of secretSlots(c)) if (obj && kept.has(where) && (obj[k] == null || obj[k] === "")) obj[k] = kept.get(where);
  if (lostKeys.length && c.server) c.server.inboundKeys = [...(Array.isArray(c.server.inboundKeys) ? c.server.inboundKeys : []), ...lostKeys];
  return c;
}
/**
 * The places of `unreadable` a configuration still holds empty. One a value is entered in, or whose upstream goes, drops
 * out: a save writes the value there, or nothing. An inbound key's stays, kept after the keys in use (keepUnreadable).
 * @param {any} cfg @param {string[]} unreadable
 */
export function stillUnreadable(cfg, unreadable) {
  if (!unreadable.length) return unreadable;
  const empty = new Set(secretSlots(cfg).filter(([o, k]) => o?.[k] == null || o[k] === "").map(([, , where]) => where));
  return unreadable.filter((where) => where.startsWith("inboundKeys[") || empty.has(where));
}
// Returns a copy with secrets decrypted; unreadable values (wrong key) become "" and are listed in `problems`, and
// their places in `unreadable` (an inbound key's as `inboundKeys[i]`).
export function openConfig(cfg, key) {
  const c = structuredClone(cfg);
  const problems = [];
  /** @type {string[]} */
  const unreadable = [];
  const tryOpen = (v, where) => {
    if (!isSealed(v)) return v;
    if (!key) {
      problems.push(`${where}: encrypted but no secret.key`);
      unreadable.push(where);
      return "";
    }
    try {
      return open(v, key);
    } catch {
      problems.push(`${where}: could not decrypt (wrong secret.key?)`);
      unreadable.push(where);
      return "";
    }
  };
  for (const [obj, k, where] of secretSlots(c))
    if (obj && typeof obj[k] === "string") obj[k] = tryOpen(obj[k], where);
  if (Array.isArray(c.server?.inboundKeys))
    c.server.inboundKeys = c.server.inboundKeys
      .map((k, i) => tryOpen(k, `inboundKeys[${i}]`))
      .filter(Boolean);
  return { config: c, problems, unreadable };
}
