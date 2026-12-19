// @ts-check
// Redact obvious secrets from anything we store. A leaf module on purpose: the op log (services/oplog.js) redacts at
// the sink, and the records, the memory import and the agent's tools import these from here too.
// The key list is a single source shared by the quoted-value pattern below and `redactUnterminatedSecretTail`, so the
// two cannot drift: that helper exists only to finish a match this pattern started but could not terminate.
import { truncateMarked } from "./text.js";

const SECRET_KEYS =
  "x-api-key|authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password";
// The value is read as JSON writes a string, to its closing quote: an escaped quote (\") or backslash (\\) inside it is
// part of it, so the value goes whole and the JSON around it still parses. Text that is not JSON and has no closing
// quote after an escaped one keeps the value cut at its first quote, as it was before.
const QUOTED_SECRET = new RegExp(`("(?:${SECRET_KEYS})"\\s*:\\s*")(?:(?:[^"\\\\]|\\\\[\\s\\S])+|[^"]+)"`, "gi");
// Same shape, but matching a value that runs to the END of the string with no closing quote: an escaped quote does
// not close it, and a backslash cut from what it escaped ends it.
const UNTERMINATED_QUOTED_SECRET = new RegExp(`("(?:${SECRET_KEYS})"\\s*:\\s*")(?:[^"\\\\]|\\\\[\\s\\S])*\\\\?$`, "i");

// Where a key's shape starts a key, never inside a word ("task-graph-runner", "disk-usage-monitor": words of the
// conversation, which were cut on disk as "task-grap…"): after no letter or digit, or after one that ends an escape —
// a newline or tab in JSON (\n, \t), \uXXXX, %XX, a terminal's code (ESC[32m, ESC[2K). The run files redact an event's
// JSON, where a key on a line of its own stands after the n of \n (the review of 11-16). Any backslash before the
// letter counts: JSON inside JSON (a tool's result that is JSON) writes a newline as \\n, the same characters as a
// backslash in a path before a folder's name, which a redactor of secrets cuts rather than leave a key whole.
const KEY_STARTS = String.raw`(?<=^|[^A-Za-z0-9]|\\(?:[nrtbf]|u[0-9A-Fa-f]{4})|%[0-9A-Fa-f]{2}|(?:\x1b|\\u001[bB])\[[0-9;?]*[A-Za-z])`;
/** @param {string} shape */
const keyShape = (shape) => new RegExp(KEY_STARTS + shape, "g");
const ANTHROPIC_OPENAI = keyShape(String.raw`(sk-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{8,}`);
const GOOGLE = keyShape(String.raw`(AIza)[0-9A-Za-z_-]{20,}`);
const GITHUB = keyShape(String.raw`(gh[pousr]_)[A-Za-z0-9]{20,}`);
const QODER = keyShape(String.raw`((?:pt|jt|dt)-)[A-Za-z0-9_-]{12,}`);

const BEARER_SECRET = /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi;
const BEARER_HINT = /bearer\s/i;

export function redactSecrets(value) {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  if (!s) return value;
  let red = s;
  if (red.includes("sk-")) red = red.replace(ANTHROPIC_OPENAI, "$1…");
  if (red.includes("AIza")) red = red.replace(GOOGLE, "$1…");
  if (red.includes("gh")) red = red.replace(GITHUB, "$1…");
  if (red.includes("t-")) red = red.replace(QODER, "$1…"); // Qoder tokens
  if (red.length >= 23 && BEARER_HINT.test(red)) red = red.replace(BEARER_SECRET, "$1[redacted]");
  if (red.includes('"') && red.includes(":")) red = red.replace(QUOTED_SECRET, '$1[redacted]"');
  return typeof value === "string" ? red : red === s ? value : JSON.parse(red);
}

/**
 * `text` with each credential its own shape gives away as `mark`, whole: a key's (the shapes `redactSecrets` keeps the
 * head of), a Bearer token, a quoted value under a credential's key. What a text a person wrote shows of the
 * credentials in it where the place they stand must stay readable — a server's address or argument, which a value
 * sent back with `mark` in the same place keeps (services/config/secrets.js `credentialsMasked`).
 * @param {string} text @param {string} mark
 */
export function keyShapesMasked(text, mark) {
  if (!text) return text;
  let s = text;
  if (s.includes("sk-")) s = s.replace(ANTHROPIC_OPENAI, () => mark);
  if (s.includes("AIza")) s = s.replace(GOOGLE, () => mark);
  if (s.includes("gh")) s = s.replace(GITHUB, () => mark);
  if (s.includes("t-")) s = s.replace(QODER, () => mark);
  if (s.length >= 23 && BEARER_HINT.test(s)) s = s.replace(BEARER_SECRET, (_, head) => head + mark);
  if (s.includes('"') && s.includes(":")) s = s.replace(QUOTED_SECRET, (_, head) => `${head}${mark}"`);
  return s;
}

// Finish a quoted-secret match whose closing quote never arrived, because the text was cut. Needed by callers that
// redact a bounded window of a larger body before truncating it: every other pattern above matches on a MINIMUM
// PREFIX, so it still fires when the token is cut mid-way, but this one needs its terminator — and a credential
// longer than the window under a recognized key would otherwise be stored raw.
export function redactUnterminatedSecretTail(s) {
  const str = typeof s === "string" ? s : String(s ?? "");
  return UNTERMINATED_QUOTED_SECRET.test(str) ? str.replace(UNTERMINATED_QUOTED_SECRET, "$1[redacted]") : str;
}

// Redact and cap a stored body without scanning bytes that are about to be thrown away.
//
// Only the first `maxStoredBodyBytes` (2 MB by default) are ever kept, but the old order — redact the WHOLE body, then
// truncate — ran the secret regex over everything that came in. Measured on the request path: 3.5 ms for a 2 MB body,
// 13.9 ms for 8 MB, 53.5 ms for 32 MB, all of it blocking the event loop of a proxy whose entire job is moving other
// people's bytes. With `storeBodies: full` that is paid on every single request.
//
// The window is `max + REDACT_MARGIN`, not exactly `max`. Why a margin is needed at all: five of the six patterns in
// `redactSecrets` match on a MINIMUM PREFIX (`sk-` + 4 + 8 more, say), so they still fire on a token cut mid-way — but
// only if enough of the token is inside the window to satisfy that minimum. With no margin, a key straddling the cap
// leaves a 5–14 character residue: too short to match, long enough to be a real fragment of a credential sitting in the
// log. The margin guarantees any secret overlapping the kept region is present in full, so it is redacted exactly as
// the old whole-body scan redacted it. The sixth pattern is the exception — it needs a closing QUOTE, not a length —
// so it is closed off separately by `redactUnterminatedSecretTail`; a margin alone would only move that hole deeper.
const REDACT_MARGIN = 8192;
export function redactAndCap(value, max) {
  if (typeof value !== "string") return truncateMarked(redactSecrets(value), max); // objects: the old path, which round-trips JSON
  if (value.length <= max) return redactSecrets(value);
  const red = redactSecrets(value.slice(0, max + REDACT_MARGIN));
  // Sealed BEFORE the marker is appended: a quoted secret whose value is longer than the whole margin has no closing
  // quote inside the window, so the pattern that needs a terminator never fires and its raw prefix would be stored.
  // Every other pattern matches on a minimum prefix and fires even when the token is cut, so this is the one hole —
  // and a fixed margin only moves it, which is why it is closed explicitly rather than by choosing a bigger number.
  const kept = redactUnterminatedSecretTail(red.length > max ? red.slice(0, max) : red);
  // The count is of the ORIGINAL body, so it says how much of the request was dropped, not how much the redactor
  // happened to shrink. Nothing parses this marker; replay refuses any truncated body outright.
  return `${kept}…[truncated ${value.length - kept.length} chars]`;
}

// A header whose NAME looks like a credential: the configuration seals its value on disk and masks it in the UI and the
// assistant (services/config/secrets.js), and the record masks it as sent.
export const SECRET_HEADER_RE = /authorization|api[-_]?key|token|secret|cookie|credential|passw/i;

// A header map with its credentials masked, for the record and the dry-run view. The header NAMES stay: which headers
// were sent is exactly what a shaping question needs to see; only the values of credential-named ones are secrets —
// the bearer's, and an extra header's such as `api-key`, `x-goog-api-key` or `cookie`.
export function redactHeaders(h) {
  const out = { ...h };
  for (const k of Object.keys(out)) if (SECRET_HEADER_RE.test(k)) out[k] = "[redacted]";
  return out;
}

/**
 * A call of any of Filament's tools or hands where the chat's settings could not be read: nothing says what to redact,
 * so nothing is run (k15, TL-16).
 */
export const SETTINGS_UNREAD = "Not run: Filament could not read this chat's settings now, so it cannot keep its secrets out of the answer.";

/** No hider: what `hiddenOf` is until `hiddenFrom` sets one. */
const NONE = () => null;
/** What hides the values Filament keeps sealed for commands, read at each call. @type {() => { any: boolean, text: (s: string) => string } | null} */
let hiddenOf = NONE;
/**
 * The values the person sealed for commands (tools/passed-env.js `sealedHider`) are hidden by what `fn` gives, in
 * every session's redaction: a coding agent's own shell has them in its environment. The composition root says where
 * (server.js). Answers how to take that back.
 * @param {() => { any: boolean, text: (s: string) => string } | null} fn @returns {() => void}
 */
export const hiddenFrom = (fn) => {
  hiddenOf = fn;
  return () => {
    if (hiddenOf === fn) hiddenOf = NONE;
  };
};
/** The hider now, where it hides anything. */
const hidingNow = () => {
  try {
    const h = hiddenOf();
    return h?.any ? h : null;
  } catch {
    return null;
  }
};

/**
 * A session's own redaction (`privacy.redact`, HarnessV2 §5.8): every pattern — a regular expression written as a
 * string — replaced with [redacted] wherever it matches, before a model reads the text; and first, each value sealed for
 * commands (`hiddenFrom`), as it is when the text is read. Built once per turn. A pattern that does not compile, or
 * that matches the empty string (it would match between every two characters), is left out; the document's validator
 * refuses both on the way in. Null where there is no pattern and no hider is set: every source takes a null redactor as
 * none. One with no pattern hides what is sealed when it is read, a value pasted mid-turn too, and tells by
 * `redactsNow` whether it hides anything now.
 * @param {unknown} patterns
 * @returns {((text: string) => string) | null}
 */
export function redactorOf(patterns) {
  /** @type {RegExp[]} */
  const compiled = [];
  for (const p of Array.isArray(patterns) ? patterns : []) {
    if (typeof p !== "string" || !p) continue;
    try {
      const re = new RegExp(p, "g");
      if (!re.test("")) compiled.push(re);
    } catch {}
  }
  if (!compiled.length && hiddenOf === NONE) return null;
  /** @param {string} text */
  const redact = (text) => {
    const h = hidingNow();
    return compiled.reduce((s, re) => s.replace(re, "[redacted]"), h ? h.text(String(text ?? "")) : String(text ?? ""));
  };
  return compiled.length ? redact : Object.assign(redact, { idle: () => !hidingNow() });
}

/**
 * Whether a redaction takes anything out now: what holds text back for one (a background shell's unfinished line, a
 * stream's piece) asks this, not whether there is one, so a chat with no pattern holds nothing back until a value is
 * sealed. @param {((text: string) => string) | null | undefined} redact @returns {redact is (text: string) => string}
 */
export function redactsNow(redact) {
  return !!redact && !(/** @type {{ idle?: () => boolean }} */ (redact).idle?.());
}

/**
 * A value with every string in it, at any depth, through a session's redaction — its keys and its shape as they were:
 * a tool's whole result as a coding agent's program holds it (k15, Claude's PostToolUse `tool_response`). Null where
 * nothing in it matched, so a caller sends no rewrite that only repeats it.
 * @param {unknown} value @param {(text: string) => string} redact @returns {unknown | null}
 */
export function redactedValue(value, redact) {
  /** @param {unknown} v @returns {unknown} */
  const walk = (v) => {
    if (typeof v === "string") return redact(v);
    if (Array.isArray(v)) {
      /** @type {unknown[] | null} */
      let out = null;
      for (let i = 0; i < v.length; i++) {
        const cur = v[i];
        const next = walk(cur);
        if (!out && !Object.is(next, cur)) out = v.slice(0, i);
        if (out) out.push(next);
      }
      return out || v;
    }
    if (v && typeof v === "object") {
      /** @type {Record<string, unknown> | null} */
      let out = null;
      const rec = /** @type {Record<string, unknown>} */ (v);
      const keys = Object.keys(rec);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const cur = rec[k];
        const next = walk(cur);
        if (!out && !Object.is(next, cur)) {
          out = {};
          for (let j = 0; j < i; j++) out[keys[j]] = rec[keys[j]];
        }
        if (out) out[k] = next;
      }
      return out || v;
    }
    return v;
  };
  const out = walk(value);
  return Object.is(out, value) ? null : out;
}

/** What of an MCP answer's part no model reads as words: its kind, a picture's, a sound's or a blob's bytes and their type, and its notes for the client. */
const PART_UNREAD = new Set(["type", "data", "blob", "mimeType", "annotations"]);

/**
 * An MCP tool's answer through a session's redaction (k15, TL-16), as the agent's model reads it: every word of each
 * part — its text, a resource's address and text, a link's address, name, title and description — and what it gives as
 * structured content; a part's kind, a picture's, a sound's and a blob's bytes and their type as they are. The answer
 * as it was where `redact` is none. @param {any} result @param {((text: string) => string) | null} redact
 */
export function redactedResult(result, redact) {
  if (!redact || !result || typeof result !== "object") return result;
  /** @param {unknown} v @returns {unknown} */
  const walk = (v) => {
    if (typeof v === "string") return redact(v);
    if (Array.isArray(v)) {
      /** @type {unknown[] | null} */
      let out = null;
      for (let i = 0; i < v.length; i++) {
        const cur = v[i];
        const next = walk(cur);
        if (!out && !Object.is(next, cur)) out = v.slice(0, i);
        if (out) out.push(next);
      }
      return out || v;
    }
    if (v && typeof v === "object") {
      /** @type {Record<string, unknown> | null} */
      let out = null;
      const rec = /** @type {Record<string, unknown>} */ (v);
      const keys = Object.keys(rec);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const cur = rec[k];
        const next = PART_UNREAD.has(k) ? cur : walk(cur);
        if (!out && !Object.is(next, cur)) {
          out = {};
          for (let j = 0; j < i; j++) out[keys[j]] = rec[keys[j]];
        }
        if (out) out[k] = next;
      }
      return out || v;
    }
    return v;
  };
  const hasContent = Array.isArray(result.content);
  const content = hasContent ? walk(result.content) : [];
  const structured = result.structuredContent == null ? null : redactedValue(result.structuredContent, redact);
  if (hasContent && content === result.content && structured == null) return result;
  return { ...result, content, ...(structured != null ? { structuredContent: structured } : {}) };
}
