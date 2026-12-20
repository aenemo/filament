// @ts-check
// The request planner: which upstream one candidate is and the shaped request it gets — routing, rules, translation,
// the Responses wire-API detour. Pure over the config handed in, so the dry-run can plan against a draft. The
// pipeline reaches it as deps.plan; the admin API's dry-run as deps.dryRun (dryRunWith below).
import {
  findRoute,
  findUpstream,
  offWhy,
  upstreamSupports,
  upstreamEndpoint,
  upstreamBaseUrl,
  autoWireApi,
  autoMaxTokensField,
  instructionsInInput,
  authHeaders,
  renderUpstreamModel,
  callRoom,
} from "../core/routing.js";
import { estimateBodyTokens } from "../core/tokens.js";
import {
  mergeRules,
  shapeAnthropic,
  shapeOpenAI,
  shapeHeaders,
  shapeResponses,
  applyFastParams,
  applyToolStream,
  sessionHeaderFor,
} from "../core/shaping.js";
import { upstreamSessionOf } from "../core/conversation.js";
import { capsAt, readModelName } from "../core/model-caps.js";
import { openaiToAnthropicRequest, anthropicToOpenaiRequest } from "../core/wire/translate.js";
import { chatToResponsesRequest } from "../core/wire/responses.js";
import { redactHeaders } from "../core/redact.js";

/**
 * The model name a candidate's upstream receives, before shaping: the route's template rendered with the requested
 * name. One answer for the plan and for what is remembered of a model (HarnessV3-AtHome AH-D1: one that refused tools).
 * @param {any} cfgX @param {any} candidate @param {any} route @param {any} requested
 * @param {any} [rules]  the rules in force at the candidate, merged here when not handed in
 */
export function upstreamModelOf(
  cfgX,
  candidate,
  route,
  requested,
  rules = mergeRules(cfgX.rules, findUpstream(cfgX, candidate.upstream)?.rules, route.rules),
) {
  const template = candidate.upstreamModel ?? route.upstreamModel;
  // effort.stripSuffix off for this route or upstream: forward the exact name the client sent (its own effort spelling)
  if (rules.effort?.stripSuffix === false && requested.original && requested.original !== requested.base) {
    const full = findRoute(cfgX, requested.original);
    if (full && full.match === route.match && full.upstream === route.upstream)
      return renderUpstreamModel(template, requested.original, full.captures || []);
  }
  return renderUpstreamModel(template, requested.base, route.captures || []);
}

/**
 * The cache lifetime a house call's chat chose for its turn (`x-filament-cache-ttl`, the chat's `model.cacheTtl`), as a
 * rules layer over the route's: the markers Filament adds ask for it. A client's request never carries the header (it
 * is house-only, services/house.js). Undefined where none is said.
 * @param {Record<string, string> | null | undefined} headers  lower-cased names
 */
export function cacheTtlLayer(headers) {
  const v = String(headers?.["x-filament-cache-ttl"] || "");
  return v === "5m" || v === "1h" ? { cache: { ttl: v } } : undefined;
}

/**
 * The field a request translated to OpenAI's format asks its length with: the one the rules name, else (`auto`, the
 * default) the one the upstream's provider takes (core/routing.js `autoMaxTokensField`).
 * @param {any} rules @param {any} upstream @returns {"max_tokens" | "max_completion_tokens"}
 */
const maxTokensFieldOf = (rules, upstream) => {
  const named = rules.translate?.openaiMaxTokensField;
  return named === "max_tokens" || named === "max_completion_tokens" ? named : autoMaxTokensField(upstream);
};

// Decide upstream + shaped request for one candidate. Pure enough to reuse for dry-run.
/**
 * @param {() => any} getConfig  the live config read (cfgX overrides it — a dry-run plans against a draft)
 * @param {(u: any, model?: string) => string | null} wireApiFor  the wire-API detection map's reader, for an upstream
 *   and the model sent there
 * @param {any} plan0  { format, body, inboundHeaders, candidate, route, requested, requestId, cfgX?, wire?, responsesBody? }
 *   `wire`: the endpoint this attempt goes to, null for the one `wireApiFor` says
 */
export function plan(
  getConfig,
  wireApiFor,
  {
    format,
    body,
    inboundHeaders,
    candidate,
    route,
    requested,
    requestId,
    cfgX = getConfig(),
    wire = null,
    responsesBody = null,
    cacheBefore = Infinity,
    previousTurn = -1,
    trackPositions = false,
  },
) {
  const upstream = findUpstream(cfgX, candidate.upstream);
  if (!upstream) return { error: offWhy(cfgX, candidate.upstream) || `upstream "${candidate.upstream}" not found or disabled` };
  const rules = mergeRules(cfgX.rules, upstream.rules, route.rules, cacheTtlLayer(inboundHeaders));
  const marker = inboundHeaders?.["x-filament-cache-turn"];
  const turnUser = typeof marker === "string" && /^\d+$/.test(marker) ? Number(marker) : -1;
  // Which wire format goes upstream: the route's explicit format, else the client's format if the upstream speaks
  // it, else the other one. A difference means translation (unless the translate rule says never).
  const other = format === "anthropic" ? "openai" : "anthropic";
  let upstreamFormat =
    route.format && route.format !== "auto"
      ? route.format
      : upstreamSupports(upstream, format)
        ? format
        : other;
  if (!upstreamSupports(upstream, upstreamFormat))
    return { error: `upstream "${upstream.id}" (${upstream.type}) does not speak ${upstreamFormat}` };
  let translated = null,
    working = body;
  // A tool round can add several entries in either translation.
  let positions = trackPositions && upstreamFormat !== format && format === "anthropic" ? /** @type {number[]} */ ([]) : undefined;
  if (upstreamFormat !== format) {
    if (rules.translate?.mode === "never")
      return {
        error: `route "${route.match}" needs ${upstreamFormat} format but the request is ${format}, and rules.translate.mode is "never"`,
      };
    translated =
      format === "openai"
        ? // An OpenAI client that sends no max_tokens asks for all the model can write: the most it can, in its window.
          openaiToAnthropicRequest(body, { defaultMaxTokens: callRoom(cfgX, requested.base, estimateBodyTokens(body, "request")) })
        : anthropicToOpenaiRequest(body, {
            positions, maxTokensField: maxTokensFieldOf(rules, upstream),
            includeUsage: rules.params?.openaiIncludeUsage !== false,
          });
    working = translated.body;
  }
  const upstreamModel = upstreamModelOf(cfgX, candidate, route, requested, rules);
  // OpenAI-style servers: the endpoint this attempt names (the detour), else the one its setting, what was detected of
  // it or of the model sent there, or its first on `auto` (OpenAI's own API: Responses) says.
  const openaiStyle =
    upstreamFormat === "openai" && (upstream.type === "openai" || upstream.type === "openai-compatible");
  const wireApi = openaiStyle ? wire || wireApiFor(upstream, upstreamModel || requested.base) : null;
  // What the model takes at this upstream (its row on the Upstreams page, its provider's listing, the rules, the
  // built-ins): the levels effort is clamped to, whether fast mode exists here and the fields that ask for it.
  const caps = capsAt(cfgX, upstream, upstreamModel || requested.base, rules);
  let shaped,
    passthrough = false;
  if (wireApi === "responses" && responsesBody && !translated) {
    // A Responses client and a Responses server: nothing to translate. Model name, effort and defaults still apply.
    shaped = shapeResponses({ body: responsesBody, rules, requested, upstreamModel, caps });
    passthrough = true;
    shaped.changes.push(
      "passthrough: OpenAI Responses in, OpenAI Responses out, nothing translated in between",
    );
  } else {
    shaped =
      upstreamFormat === "anthropic"
        ? shapeAnthropic({ body: working, rules, requested, upstreamModel, caps, turnUser, cacheBefore, previousTurn })
        : shapeOpenAI({ body: working, rules, requested, upstreamModel, caps });
    if (translated) shaped.changes = [...translated.notes, ...shaped.changes];
    // A call's input as the model writes it, where the server must be asked for it (Z.ai's `tool_stream`).
    if (openaiStyle && wireApi !== "responses") applyToolStream(shaped.body, upstreamBaseUrl(upstream), shaped.changes);
    if (wireApi === "responses") {
      const input = positions && [];
      shaped.body = chatToResponsesRequest(shaped.body, input, { inInput: instructionsInInput(upstream) });
      if (input) positions = positions?.map(i => input[i]);
      // The Responses shape carries only the fields it maps: fast mode's own fields are set again on it.
      if (shaped.fast && caps.fast.params) applyFastParams(shaped.body, caps.fast.params, "the model's row", []);
      const why =
        upstream.wireApi === "responses"
          ? "wireApi = responses on this upstream"
          : autoWireApi(upstream) === "responses"
            ? "wireApi = auto asks OpenAI's own API on Responses"
            : "this server turned a request away on /v1/chat/completions";
      shaped.changes.push(`wire API: sent to /v1/responses in the OpenAI Responses shape (${why}); the reply is converted back`);
    }
  }
  // The request's session, where its provider routes and caches by one (OpenCode Go's `x-opencode-session`, issue #2).
  const sessionName = sessionHeaderFor(upstreamBaseUrl(upstream));
  const session = sessionName ? { name: sessionName, ...upstreamSessionOf(inboundHeaders, responsesBody || body, sessionName) } : null;
  if (session) shaped.changes.push(`${session.name}: ${session.id} (${session.from})`);
  const headers = shapeHeaders({
    rules,
    inbound: inboundHeaders,
    format: upstreamFormat,
    upstreamHeaders: upstream.headers,
    auth: authHeaders(upstream, upstreamFormat),
    requestId,
    extraBetas: /** @type {any} */ (shaped).extraBetas || [],
    session,
  });
  return {
    upstream,
    rules,
    upstreamModel,
    shaped,
    headers,
    url: upstreamEndpoint(upstream, upstreamFormat, { wire: wireApi }),
    upstreamFormat,
    translated: !!translated,
    ...(positions && { positions }),
    wireApi,
    passthrough,
    caps,
  };
}

// Dry run against the live config or a draft.
/**
 * @param {() => any} getConfig
 * @param {(u: any, model?: string) => string | null} wireApiFor
 * @param {any} input  { body, headers?, format? }
 * @param {any} [cfgX]
 */
export function dryRunWith(getConfig, wireApiFor, input, cfgX = getConfig()) {
  const format =
    input.format ||
    (input.body.messages &&
    input.body.max_tokens != null &&
    !input.body.messages.some((m) => m.role === "system")
      ? "anthropic"
      : "openai");
  // The parse stage's reading: a provider's own suffixed id (`qwen3-max`, `kimi-k3-fast`) is its name, not a lane.
  const requested = readModelName(cfgX, input.body.model);
  const route = findRoute(cfgX, requested.base) || findRoute(cfgX, input.body.model);
  if (!route) return { ok: false, error: `no route matches model "${input.body.model}"`, requested };
  const p = /** @type {any} */ (
    plan(getConfig, wireApiFor, {
      format,
      body: input.body,
      inboundHeaders: Object.fromEntries(
        Object.entries(input.headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
      ),
      candidate: { upstream: route.upstream, upstreamModel: route.upstreamModel },
      route,
      requested,
      requestId: "dry-run",
      cfgX,
    })
  );
  if (p.error) return { ok: false, error: p.error, route: route.match, requested };
  return {
    ok: true,
    format,
    upstreamFormat: p.upstreamFormat,
    wireApi: p.wireApi || undefined,
    passthrough: p.passthrough || undefined,
    translated: p.translated,
    route: route.match,
    upstream: p.upstream.id,
    url: p.url,
    headers: redactHeaders(p.headers),
    body: p.shaped.body,
    changes: p.shaped.changes,
    effectiveRules: p.rules,
    // What the model takes there and who said so (its row, its provider's listing, the rules, the built-ins).
    caps: p.caps,
    requested,
  };
}
