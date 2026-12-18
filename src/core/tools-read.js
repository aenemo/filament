// @ts-check
// What a coding agent's session read of its tools as it opened (the lead's replies to lt_d54ddc90 and lt_a9458d1c): each
// tool by its server and name, with what a call made its way relies on of its input schema (`callShape`). An agent that
// keeps the definitions it first read (catalogues.js `agentToolsAnew` false: Claude Code, as the parity probe's
// `toolsMove` saw) goes on with them after they change, so a tool gone since, or one whose input lost what such a call
// sends — a property removed or retyped, one newly required, a value no longer taken, an alternative gone, a bound held
// tighter — is called as it no longer is. New tools, words alone, input that only grew and the same schema written
// otherwise change nothing such a call meets, and a change undone is none. Pure.
import { shortHash } from "./hash.js";

/**
 * How a call made a tool's way meets a value of its input: its type or types (`t`), the values it takes where it names
 * them (`v`), the bounds it holds the value to (`c`), and its alternatives (`a`: `anyOf`, `oneOf`), each a shape of its
 * own.
 * @typedef {{ t: string, v?: string[], c?: Record<string, any>, a?: CallShape[] }} Kind
 */
/**
 * What a call made a tool's way relies on of its input schema: the input's own kind (`k`), each property's by its path
 * (`a.b`, an array's items `a[]`), and the paths it requires. The same schema written otherwise — its keys, its lists of
 * types, values and alternatives in another order — is the same shape.
 * @typedef {{ k: Kind, p: Record<string, Kind>, r: string[] }} CallShape
 */
/** Each server's tools by name, each its call shape. @typedef {Record<string, Record<string, CallShape>>} ToolsRead */
/** What moved since a session first read its tools: each `server/tool`. @typedef {{ gone: string[], changed: string[], added: string[] }} ToolsMoved */

/** How deep a schema's properties are read: past it, a property's own kind stands for what is under it. */
const DEPTH = 6;
/** Keys of a schema that are words or notes, which no call relies on. */
const WORDS = new Set(["description", "title", "examples", "$comment", "default", "deprecated", "readOnly", "writeOnly", "$schema", "$id", "$anchor"]);
/** Bounds a value may not pass above: one as high or higher, or none, takes all it took. */
const UPPER = new Set(["maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties", "maxContains"]);
/** Bounds a value may not pass below: one as low or lower, or none, takes all it took. */
const LOWER = new Set(["minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties", "minContains"]);
/** The other keywords that hold a value to something: each takes all it took where it is gone or the same. */
const HOLDS = new Set(["multipleOf", "pattern", "format", "uniqueItems", "contains", "prefixItems", "additionalItems", "unevaluatedItems", "dependentRequired", "dependencies", "propertyNames", "additionalProperties", "patternProperties", "unevaluatedProperties", "dependentSchemas", "not", "if", "then", "else", "contentEncoding", "contentMediaType", "contentSchema"]);
/** A keyword's value that holds a value to nothing, as the keyword gone does. */
const FREE = new Map([["uniqueItems", false], ["additionalItems", true], ["additionalProperties", true], ["unevaluatedItems", true], ["unevaluatedProperties", true]]);
/** Keys whose value names its entries (properties and the like): a name is kept, whatever words it reads as. */
const NAMED = new Set(["properties", "patternProperties", "dependentSchemas", "$defs", "definitions"]);
/** Keys whose list is a set: its order says nothing. */
const SETS = new Set(["required", "type", "anyOf", "oneOf", "allOf"]);
/** Keys whose value is data, never a schema: read as it is. */
const DATA = new Set(["enum", "const", "dependentRequired", "dependencies"]);

/** @param {any} x @returns {x is Record<string, any>} */
const isMap = (x) => !!x && typeof x === "object" && !Array.isArray(x);
/** A value with its objects' keys in order. @param {any} x @returns {any} */
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : isMap(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
/** A value as JSON, the same for the same value however its keys were written. @param {any} x */
const stable = (x) => JSON.stringify(sorted(x));
/** A list in the order of its entries' JSON. @template T @param {T[]} list @returns {T[]} */
const inOrder = (list) => list.map((x) => /** @type {[string, T]} */ ([stable(x), x])).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, x]) => x);

/**
 * A schema as a call meets it: without its words, its keys in order, and its sets (types, values, what it requires,
 * its alternatives) in order. @param {any} s @returns {any}
 */
const canonical = (s) => {
  if (Array.isArray(s)) return s.map(canonical);
  if (!isMap(s)) return s;
  /** @type {Record<string, any>} */
  const out = {};
  for (const k of Object.keys(s).sort()) {
    if (WORDS.has(k)) continue;
    const v = s[k];
    out[k] =
      k === "enum" && Array.isArray(v)
        ? inOrder(v.map(sorted))
        : DATA.has(k)
          ? sorted(v)
          : NAMED.has(k) && isMap(v)
            ? Object.fromEntries(Object.keys(v).sort().map((n) => [n, canonical(v[n])]))
            : SETS.has(k) && Array.isArray(v)
              ? inOrder(v.map(canonical))
              : canonical(v);
  }
  return out;
};

/** @param {Record<string, any>} o */
const keysInOrder = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/**
 * What a call made a tool's way relies on of its input schema (`CallShape`): its own kind and its properties', those an
 * `allOf` adds and those a local `$ref` names (`#/$defs/…`, `#/definitions/…`) among them.
 * @param {any} schema @returns {CallShape}
 */
export function callShape(schema) {
  /** A schema with the local reference it is followed. @param {any} s */
  const resolved = (s) => {
    for (let i = 0; i < DEPTH && isMap(s) && typeof s.$ref === "string"; i++) {
      const m = /^#\/(\$defs|definitions)\/(.+)$/.exec(s.$ref);
      const at = m ? schema?.[m[1]]?.[m[2].replace(/~1/g, "/").replace(/~0/g, "~")] : undefined;
      if (!isMap(at)) break;
      s = at;
    }
    return s;
  };
  /**
   * A value's kind (`Kind`): its alternatives each read as a shape of its own, as deep as the schema is read; past it,
   * held as they are written.
   * @param {any} s @param {number} depth @returns {Kind}
   */
  const kindOf = (s, depth) => {
    if (s === false) return { t: "", c: { not: {} } };
    if (!isMap(s)) return { t: "" };
    const types = Array.isArray(s.type) ? s.type.map(String) : s.type != null ? [String(s.type)] : [];
    if (s.nullable === true && types.length) types.push("null");
    const t = [...new Set(types)].sort().join("|");
    const values = Array.isArray(s.enum) ? s.enum : "const" in s ? [s.const] : null;
    /** @type {Record<string, any>} */
    const c = {};
    for (const [k, v] of Object.entries(s))
      if (k === "items" ? !isMap(v) : (UPPER.has(k) || LOWER.has(k) || HOLDS.has(k)) && !(FREE.has(k) && FREE.get(k) === v)) c[k] = canonical(v);
    // What an `allOf` holds besides the properties and requirements read under it: held as it is written.
    const rest = (Array.isArray(s.allOf) ? s.allOf : []).map((part) => {
      const r = resolved(part);
      return canonical(isMap(r) ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== "properties" && k !== "required")) : r);
    });
    if (rest.some((x) => !isMap(x) || Object.keys(x).length)) c.allOf = inOrder(rest);
    const [alt, also] = Array.isArray(s.anyOf) ? ["anyOf", Array.isArray(s.oneOf) ? "oneOf" : null] : Array.isArray(s.oneOf) ? ["oneOf", null] : [null, null];
    if (also) c[also] = canonical(s[also]);
    const a = alt && depth < DEPTH ? inOrder(s[alt].map((/** @type {any} */ x) => shapeAt(x, depth + 1))) : null;
    if (alt && !a) c[alt] = canonical(s[alt]);
    return { t, ...(values ? { v: values.map(stable).sort() } : {}), ...(Object.keys(c).length ? { c: keysInOrder(c) } : {}), ...(a ? { a } : {}) };
  };
  /** The shape of a schema read from `depth`. @param {any} schemaAt @param {number} depth @returns {CallShape} */
  const shapeAt = (schemaAt, depth) => {
    /** @type {Record<string, Kind>} */
    const p = {};
    /** @type {string[]} */
    const r = [];
    /** An object's properties and what it requires, under `at`. @param {any} s @param {string} at @param {number} d */
    const walk = (s, at, d) => {
      s = resolved(s);
      if (!isMap(s) || d > DEPTH) return;
      for (const part of Array.isArray(s.allOf) ? s.allOf : []) walk(part, at, d + 1);
      for (const name of Array.isArray(s.required) ? s.required : []) r.push(at + String(name));
      const props = isMap(s.properties) ? s.properties : {};
      for (const [name, v] of Object.entries(props)) value(v, at + name, d + 1);
    };
    /** A value at `path`: its kind, what is under it, and an array's items (`path[]`). @param {any} v @param {string} path @param {number} d */
    const value = (v, path, d) => {
      v = resolved(v);
      p[path] = kindOf(v, d);
      if (d > DEPTH || !isMap(v)) return;
      walk(v, `${path}.`, d);
      if (isMap(v.items)) value(v.items, `${path}[]`, d + 1);
    };
    const root = resolved(schemaAt);
    walk(root, "", depth);
    return { k: kindOf(root, depth), p: keysInOrder(p), r: [...new Set(r)].sort() };
  };
  return shapeAt(schema, 0);
}

/** @param {any} k @returns {k is Kind} */
const isKind = (k) => isMap(k) && typeof k.t === "string";
/** @param {any} x @returns {x is CallShape} */
const isShape = (x) => isMap(x) && isKind(x.k) && isMap(x.p) && Array.isArray(x.r);

/**
 * Whether a value of the type a session read (`was`) is still taken as the type is now (`is`): the same, none named now,
 * or more types (`integer` within `number`).
 * @param {string} was @param {string} is
 */
const typeKept = (was, is) => {
  if (was === is || is === "") return true;
  if (was === "") return false;
  const now = new Set(is.split("|"));
  return was.split("|").every((t) => now.has(t) || (t === "integer" && now.has("number")));
};

/** Whether each value taken still is: none named now, or all named then among those now. @param {string[]} [was] @param {string[]} [is] */
const valuesKept = (was = [], is = []) => !is.length || (was.length > 0 && was.every((v) => is.includes(v)));

/**
 * Whether the bounds a value is held to now (`is`) take all those it was held to took (`was`): each one there then too,
 * and as loose — as high or higher, as low or lower, a multiple of what it was a multiple of — or the same.
 * @param {Record<string, any>} [was] @param {Record<string, any>} [is]
 */
const boundsKept = (was = {}, is = {}) =>
  Object.entries(is).every(([k, v]) => {
    if (!Object.hasOwn(was, k)) return false;
    const w = was[k];
    if (typeof v === "number" && typeof w === "number") {
      if (UPPER.has(k)) return v >= w;
      if (LOWER.has(k)) return v <= w;
      if (k === "multipleOf") return v > 0 && Number.isInteger(w / v);
    }
    return stable(v) === stable(w);
  });

/**
 * A kind's alternatives, each the shape of one, its type the kind's where it names none; one with none is its own
 * alternative. @param {Kind} k @returns {CallShape[]}
 */
const alternatives = (k) =>
  k.a ? k.a.map((s) => (s.k.t || !k.t ? s : { ...s, k: { ...s.k, t: k.t } })) : [{ k: { t: k.t, ...(k.v ? { v: k.v } : {}), ...(k.c ? { c: k.c } : {}) }, p: {}, r: [] }];

/**
 * Whether a value of the kind a session read (`was`) is still taken as the kind is now (`is`): its values and bounds,
 * and each of its alternatives taken by one of the kind's now.
 * @param {Kind} was @param {Kind} is
 */
const kindKept = (was, is) => {
  if (!isKind(was) || !isKind(is) || !valuesKept(was.v, is.v) || !boundsKept(was.c, is.c)) return false;
  if (!was.a && !is.a) return typeKept(was.t, is.t);
  const now = alternatives(is);
  return alternatives(was).every((w) => now.some((i) => !callLost(w, i)));
};

/**
 * Whether a call made by the shape a session read (`was`) may fail against the tool as it is (`is`): its input or a
 * property no longer taken as it was (`kindKept`), a property gone, or a path required that was not, where such a call
 * could send what holds it (the input itself, or a property the session read).
 * @param {CallShape} was @param {CallShape} is
 */
export function callLost(was, is) {
  if (!isShape(was) || !isShape(is)) return true;
  if (!kindKept(was.k, is.k)) return true;
  for (const [path, kind] of Object.entries(was.p)) {
    const now = is.p[path];
    if (!now || !kindKept(kind, now)) return true;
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
 * What moved since a session first read its tools (`moved`) that the person has not taken: `taken` is its tools as they
 * stood when the person chose to go on with what the session first read (a card's Send as it is), which covers each
 * tool gone then or read then as it reads now. A tool moved since, or moved then otherwise, is not taken. What the
 * session holds is what it first read all the same.
 * @param {ToolsMoved} moved @param {ToolsRead | null | undefined} taken @param {ToolsRead} now @returns {ToolsMoved}
 */
export function notTaken(moved, taken, now) {
  if (!taken) return moved;
  const then = flat(taken);
  const is = flat(now);
  return {
    gone: moved.gone.filter((k) => then.has(k)),
    changed: moved.changed.filter((k) => !then.has(k) || stable(then.get(k)) !== stable(is.get(k))),
    added: moved.added,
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

/**
 * The stale part of what moved (`moved`) as one key: the tools gone, and those that take their input otherwise with how
 * they take it now (`now`), in the order the session first read them. The same key is the same change: tools new since,
 * or listed now in another order, move none of it; another tool gone, or one changed again, does.
 * @param {ToolsMoved} moved @param {ToolsRead} now
 */
export function staleChange(moved, now) {
  const is = flat(now);
  return shortHash(stable({ gone: moved.gone, changed: moved.changed.map((k) => [k, is.get(k)]) }));
}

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
