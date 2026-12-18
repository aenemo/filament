// @ts-check
// What a coding agent's session read of its tools as it opened (the lead's replies to lt_d54ddc90 and lt_a9458d1c): each
// tool by its server and name, with what a call made its way relies on of its input schema (`callShape`). An agent that
// keeps the definitions it first read (catalogues.js `agentToolsAnew` false: Claude Code, as the parity probe's
// `toolsMove` saw) goes on with them after they change, so a tool gone since, or one whose input lost what such a call
// sends — a property removed or retyped, one newly required, a value no longer taken — is called as it no longer is.
// New tools, words alone, and input that only grew change nothing such a call meets, and a change undone is none. Pure.
import { shortHash } from "./hash.js";

/**
 * What a call made a tool's way relies on of its input schema: each property by its path (`a.b`, an array's items
 * `a[]`), its type, and the values it takes where it names them (`enum`, `const`); and the paths it requires.
 * @typedef {{ p: Record<string, string[]>, r: string[] }} CallShape
 */
/** Each server's tools by name, each its call shape. @typedef {Record<string, Record<string, CallShape>>} ToolsRead */
/** What moved since a session first read its tools: each `server/tool`. @typedef {{ gone: string[], changed: string[], added: string[] }} ToolsMoved */

/** How deep a schema's properties are read: past it, a property's own type stands for what is under it. */
const DEPTH = 6;
/** Keys of a schema that are words, which no call relies on. */
const WORDS = new Set(["description", "title", "examples", "$comment"]);

/**
 * A schema with its words left out, for the alternatives a type is read as: a property of that name is kept.
 * @param {any} s @returns {any}
 */
const unworded = (s) =>
  Array.isArray(s)
    ? s.map(unworded)
    : s && typeof s === "object"
      ? Object.fromEntries(Object.entries(s).filter(([k]) => !WORDS.has(k)).map(([k, v]) => [k, k === "properties" && v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, unworded(x)])) : unworded(v)]))
      : s;

/**
 * A property's type as a call meets it: its type or types, or its alternatives (`anyOf`, `oneOf`), each by its schema
 * without words; and the values it takes where it names them. @param {any} s @returns {string[]}
 */
const typeOf = (s) => {
  const alt = Array.isArray(s?.anyOf) ? s.anyOf : Array.isArray(s?.oneOf) ? s.oneOf : null;
  const type = alt ? `alt:${alt.map((a) => shortHash(JSON.stringify(unworded(a)))).sort().join(",")}` : Array.isArray(s?.type) ? [...s.type].map(String).sort().join("|") : String(s?.type ?? "");
  const values = Array.isArray(s?.enum) ? s.enum : s && typeof s === "object" && "const" in s ? [s.const] : null;
  return values ? [type, ...values.map((v) => JSON.stringify(v)).sort()] : [type];
};

/**
 * Whether a value of the type a session read (`was`) is still taken as the type is now (`is`): the same, none named now,
 * more types (`integer` within `number`), or more alternatives.
 * @param {string} was @param {string} is
 */
const typeKept = (was, is) => {
  if (was === is || is === "") return true;
  const alts = was.startsWith("alt:");
  if (alts || is.startsWith("alt:")) {
    if (!alts || !is.startsWith("alt:")) return false;
    const now = new Set(is.slice(4).split(","));
    return was.slice(4).split(",").every((h) => now.has(h));
  }
  if (was === "") return false;
  const now = new Set(is.split("|"));
  return was.split("|").every((t) => now.has(t) || (t === "integer" && now.has("number")));
};

/**
 * What a call made a tool's way relies on of its input schema (`CallShape`): its properties, those an `allOf` adds and
 * those a local `$ref` names (`#/$defs/…`, `#/definitions/…`) among them.
 * @param {any} schema @returns {CallShape}
 */
export function callShape(schema) {
  /** @type {Record<string, string[]>} */
  const p = {};
  /** @type {string[]} */
  const r = [];
  /** A schema with the local reference it is followed. @param {any} s */
  const resolved = (s) => {
    for (let i = 0; i < DEPTH && s && typeof s === "object" && typeof s.$ref === "string"; i++) {
      const m = /^#\/(\$defs|definitions)\/(.+)$/.exec(s.$ref);
      const at = m ? schema?.[m[1]]?.[m[2].replace(/~1/g, "/").replace(/~0/g, "~")] : undefined;
      if (!at || typeof at !== "object") break;
      s = at;
    }
    return s;
  };
  /** An object's properties and what it requires, under `at`. @param {any} s @param {string} at @param {number} depth */
  const walk = (s, at, depth) => {
    s = resolved(s);
    if (!s || typeof s !== "object" || depth > DEPTH) return;
    for (const part of Array.isArray(s.allOf) ? s.allOf : []) walk(part, at, depth + 1);
    for (const name of Array.isArray(s.required) ? s.required : []) r.push(at + String(name));
    const props = s.properties && typeof s.properties === "object" ? s.properties : {};
    for (const [name, v] of Object.entries(props)) value(v, at + name, depth + 1);
  };
  /** A value at `path`: its type, what is under it, and an array's items (`path[]`). @param {any} v @param {string} path @param {number} depth */
  const value = (v, path, depth) => {
    v = resolved(v);
    p[path] = typeOf(v);
    if (depth > DEPTH || !v || typeof v !== "object") return;
    walk(v, `${path}.`, depth);
    if (v.items && typeof v.items === "object" && !Array.isArray(v.items)) value(v.items, `${path}[]`, depth + 1);
  };
  walk(schema, "", 0);
  return { p, r: [...new Set(r)].sort() };
}

/** @param {any} x @returns {x is CallShape} */
const isShape = (x) => !!x && typeof x === "object" && !!x.p && typeof x.p === "object" && Array.isArray(x.r);

/**
 * Whether a call made by the shape a session read (`was`) may fail against the tool as it is (`is`): a property gone or
 * retyped, a value it took no longer taken (values named where it named none), or a path required that was not, where
 * such a call could send what holds it (the input itself, or a property the session read).
 * @param {CallShape} was @param {CallShape} is
 */
export function callLost(was, is) {
  if (!isShape(was) || !isShape(is)) return true;
  for (const [path, [type, ...values]] of Object.entries(was.p)) {
    const now = is.p[path];
    if (!now || !typeKept(type, now[0])) return true;
    const taken = now.slice(1);
    if (taken.length && (!values.length || values.some((v) => !taken.includes(v)))) return true;
  }
  const under = (/** @type {string} */ path) => path.slice(0, Math.max(0, path.lastIndexOf(".")));
  return is.r.some((path) => !was.r.includes(path) && (under(path) === "" || under(path) in was.p));
}

/**
 * What a session reads of its servers' tools, each server's as it is listed to it.
 * @param {readonly { server: string, tools: readonly any[] }[]} servers @returns {ToolsRead}
 */
export function toolsRead(servers) {
  /** @type {ToolsRead} */
  const read = {};
  for (const s of servers) {
    const tools = (read[s.server] ||= {});
    for (const t of s.tools) if (t && typeof t.name === "string" && t.name) tools[t.name] = callShape(t.inputSchema ?? t.input_schema ?? null);
  }
  return read;
}

/** @param {ToolsRead} read @returns {Map<string, CallShape>} */
const flat = (read) => new Map(Object.entries(read || {}).flatMap(([server, tools]) => Object.entries(tools || {}).map(([name, s]) => [`${server}/${name}`, s])));

/**
 * What moved between what a session first read (`first`) and what it would read now (`now`): tools gone, tools whose
 * input lost what a call made the first way relies on (`callLost`), and tools new. A server that does not answer now
 * (`unknown`) moved nothing: what it serves is not known.
 * @param {ToolsRead} first @param {ToolsRead} now @param {readonly string[]} [unknown] @returns {ToolsMoved}
 */
export function toolsMoved(first, now, unknown = []) {
  const was = flat(Object.fromEntries(Object.entries(first || {}).filter(([server]) => !unknown.includes(server))));
  const is = flat(now);
  return {
    gone: [...was.keys()].filter((k) => !is.has(k)),
    changed: [...was.keys()].filter((k) => is.has(k) && callLost(/** @type {CallShape} */ (was.get(k)), /** @type {CallShape} */ (is.get(k)))),
    added: [...is.keys()].filter((k) => !was.has(k)),
  };
}

/**
 * What a session that goes on holds of its tools: those it first read as it read them, and those new since as they are
 * now, which it reads as it opens again. @param {ToolsRead} first @param {ToolsRead} now @returns {ToolsRead}
 */
export function withAdded(first, now) {
  /** @type {ToolsRead} */
  const held = {};
  for (const [server, tools] of Object.entries(now || {})) held[server] = { ...tools, ...(first?.[server] || {}) };
  for (const [server, tools] of Object.entries(first || {})) if (!(server in held)) held[server] = { ...tools };
  return held;
}

/** Whether a session that keeps the definitions it first read would call a tool as it no longer is. @param {ToolsMoved} m */
export const staleMaking = (m) => m.gone.length + m.changed.length > 0;

/** @param {string[]} names */
const listed = (names) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));
/** Tools by their server, in words: Filament's own by their names. @param {string[]} keys */
const byServer = (keys) => {
  /** @type {Map<string, string[]>} */
  const of = new Map();
  for (const k of keys) {
    const at = k.indexOf("/");
    const server = k.slice(0, at);
    of.set(server, [...(of.get(server) || []), k.slice(at + 1)]);
  }
  return [...of].map(([server, names]) => `${server === "filament" ? "Filament's" : `${server}'s`} ${listed(names)}`);
};

/**
 * What a move did to the tools a session first read, in the person's words: those gone and those that take their input
 * otherwise. @param {ToolsMoved} m
 */
export function movedWords(m) {
  return [
    ...(m.gone.length ? [`${byServer(m.gone).join("; ")} ${m.gone.length === 1 ? "is" : "are"} gone`] : []),
    ...(m.changed.length ? [`${byServer(m.changed).join("; ")} ${m.changed.length === 1 ? "takes its" : "take their"} input otherwise`] : []),
  ].join(", and ");
}
