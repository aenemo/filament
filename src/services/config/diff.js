// @ts-check
// The config diff the audit trail stores: what changed between two configurations, leaf by leaf, with credentials
// masked by path, a language server's by the rule that seals them (never shown, but a change to one is visible in a
// review). Pure — no I/O, no config store.
// The composition root re-exports it for the tests that import it from server.js.
import { argSlots, credentialsMasked, lspSecretSlots, serverSlots } from "./secrets.js";

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

export function describeDiff(a, b) {
  const out = [];
  const walk = (x, y, path) => {
    if (JSON.stringify(x) === JSON.stringify(y)) return;
    // an added or removed subtree is reported leaf by leaf, so a credential inside it is still masked by its path
    if ((isObj(x) || isObj(y)) && (x == null || isObj(x)) && (y == null || isObj(y))) {
      for (const k of new Set([...Object.keys(x || {}), ...Object.keys(y || {})]))
        walk(x?.[k], y?.[k], path ? `${path}.${k}` : k);
      return;
    }
    out.push({ path, from: x, to: y });
  };
  // Every section but the two lists below, whatever its name: a section left off a hand-kept list was a change the
  // audit trail never showed.
  const sections = (c) => Object.fromEntries(Object.entries(c || {}).filter(([k]) => k !== "upstreams" && k !== "routes"));
  walk(sections(a), sections(b), "");
  // Upstreams by id, routes by match+upstream: added, removed, and every field that changed inside an existing one.
  const ua = new Map((a.upstreams || []).map((u) => [u.id, u])),
    ub = new Map((b.upstreams || []).map((u) => [u.id, u]));
  for (const [id, u] of ub) {
    if (!ua.has(id)) out.push({ path: `upstreams.${id}`, from: null, to: "added" });
    else walk(ua.get(id), u, `upstreams.${id}`);
  }
  for (const id of ua.keys())
    if (!ub.has(id)) out.push({ path: `upstreams.${id}`, from: "present", to: "removed" });
  const rk = (r) => `${r.match}->${r.upstream}`;
  const ra = new Map((a.routes || []).map((r) => [rk(r), r])),
    rb = new Map((b.routes || []).map((r) => [rk(r), r]));
  for (const [k, r] of rb) {
    if (!ra.has(k))
      out.push({ path: `routes.${r.match}`, from: null, to: `-> ${r.upstream} as ${r.upstreamModel}` });
    else walk(ra.get(k), r, `routes.${r.match}`);
  }
  for (const [k, r] of ra)
    if (!rb.has(k)) out.push({ path: `routes.${r.match}`, from: `-> ${r.upstream}`, to: "removed" });
  if (
    JSON.stringify((a.routes || []).map(rk)) !== JSON.stringify((b.routes || []).map(rk)) &&
    ra.size === rb.size &&
    [...ra.keys()].every((k) => rb.has(k))
  )
    out.push({ path: "routes", from: "order", to: (b.routes || []).map((r) => r.match).join(" › ") });
  // Secrets are never shown, but a change to them must still be visible in a review: mask instead of dropping.
  // A path holds a credential if ANY segment is credential-shaped, if it is inside a header map, or if it is inside an
  // `env` map. Segment-matching rather than one substring regex: the old pattern knew only `headers.set.` and so let
  // `upstreams.<id>.headers.Authorization` through — a Basic-auth blob landed verbatim in ops.jsonl, over SSE and on
  // screen, because redactSecrets recognises value SHAPES and a base64 blob or a raw hex PAT has none. Segment matching
  // also stops the over-masking a bare /token/ would cause (`rules.maxTokens` is a number, not a credential).
  const SECRET_SEGMENT =
    /^(\w*api[_-]?key|apikey|admintoken|inboundkeys|accesstoken|refreshtoken|tokens?|secrets?|password|passwd|credentials?|authorization|auth|cookie|bearer|privatekey|key)$/i;
  const isSecretPath = (path) => {
    const p = String(path || "").toLowerCase();
    if (/(^|\.)env(\.|$)/.test(p)) return true;
    if (/(^|\.)headers(\.|$)/.test(p)) return true;
    return p
      .split(/[.[]|\/|\]/)
      .filter(Boolean)
      .some((seg) => SECRET_SEGMENT.test(seg.replace(/\]$/, "")));
  };
  const MASK = "••••••";
  const mask = (v) =>
    v == null || v === "" ? v : Array.isArray(v) ? `[${v.length} secret value(s)]` : MASK;
  // A list is one leaf, and its path names no credential: each item is walked by the same rule, an item by its index,
  // so a credential an item holds — an MCP server's env in `sessions.defaults.plugins.mcp` or an agent's
  // `acp.mcpServers` — is masked before anything shows or cuts the list's text.
  // A language server's entry (`lsp.servers`, nested or dotted) keeps its credentials where no path names one: under a
  // credential's name, at any depth, in its options and settings. Each item is masked first by the rule that seals and
  // masks them everywhere else (secrets.js `lspSecretSlots`), in a copy, then walked like any other.
  const isLspList = (path) => /(^|\.)lsp\.servers$/.test(path);
  const lspMasked = (e) => {
    if (!lspSecretSlots(e).length) return e;
    const out = structuredClone(e);
    for (const [held, k] of lspSecretSlots(out)) held[k] = mask(held[k]);
    return out;
  };
  // An MCP server's entry (`plugins.mcp`, an agent's `acp.mcpServers`) and an agent's own arguments (`acp.args`) keep
  // theirs in an argument or an address too, by the rule that seals them (secrets.js `serverSlots`, `argSlots`): a
  // credential within a text masked where it stands, the rest of the text shown.
  const shownMasked = (v, within) => (within && typeof v === "string" && v ? credentialsMasked(v, MASK) : mask(v));
  const isServerList = (path) => /(^|\.)(plugins\.mcp|acp\.mcpServers)$/.test(path);
  const serverMasked = (e) => {
    if (!serverSlots(e).length) return e;
    const out = structuredClone(e);
    for (const [held, k, , within] of serverSlots(out)) held[k] = shownMasked(held[k], within);
    return out;
  };
  const argsMasked = (args) => {
    const out = [...args];
    for (const [i, within] of argSlots(args)) out[i] = shownMasked(out[i], within);
    return out;
  };
  /** A list's items, each masked first by its list's own rule. */
  const itemsMasked = (v, path) => (isLspList(path) ? v.map(lspMasked) : isServerList(path) ? v.map(serverMasked) : /(^|\.)acp\.args$/.test(path) ? argsMasked(v) : v);
  const maskedIn = (v, path) =>
    isObj(v)
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskedIn(x, `${path}.${k}`)]))
      : isSecretPath(path)
        ? mask(v)
        : Array.isArray(v)
          ? itemsMasked(v, path).map((x, i) => maskedIn(x, `${path}.${i}`))
          : v;
  return out
    .filter((d) => d.path)
    .map((d) => {
      if (isSecretPath(d.path)) return { ...d, from: mask(d.from), to: mask(d.to), secret: true };
      const from = maskedIn(d.from, d.path),
        to = maskedIn(d.to, d.path);
      // A list whose items differ in a credential alone reads the same masked on both sides: said as a secret's change.
      return JSON.stringify(from) === JSON.stringify(to) ? { ...d, from, to, secret: true } : { ...d, from, to };
    });
}
