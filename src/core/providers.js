// @ts-check
// The provider catalogue (HarnessV3-Providers D2, P1): the providers "Add a provider" knows, as pure data. Each entry
// knows its addresses (one per plan or region), how it is billed there, its type, the prefix its models are asked
// for under, where its key comes from, and the capability hints its model rows start with. What makes "paste a key"
// enough — Z.AI's /v4 base, Gemini's full endpoint, DashScope's workspace host — lives here, so nobody learns it the
// hard way. Every address was checked against the provider's own documentation on 2026-10-01 (HarnessV3 §17).
// The dashboard reads it through GET /api/providers; the probe (POST /api/providers/probe) reads it here.

/**
 * @typedef {{ id: string, label: string, baseUrl: string, billing: "metered" | "plan", modelsPath?: string,
 *   keyUrl?: string, note?: string }} ProviderPlan
 * @typedef {{ id: string, label: string, placeholder?: string, hint?: string }} ProviderField
 * @typedef {{
 *   id: string, name: string, type: "openai-compatible" | "anthropic-compatible" | "openai" | "anthropic",
 *   plans: ProviderPlan[], prefix: string, blurb: string, keyless?: boolean, keyUrl?: string, docsUrl?: string,
 *   fields?: ProviderField[], hints?: Record<string, Record<string, any>>, otherKinds?: string, pickNone?: boolean,
 *   route?: { discoverPrefixes?: string[] }, keyVars?: string[], wireApi?: "responses",
 *   maxTokensField?: "max_completion_tokens", hourCache?: boolean, messagesBases?: string[], instructionsInInput?: boolean
 * }} Provider
 *   `keyVars`: the variables the provider's own tools and SDKs read its key from, which a coding agent's key way may name
 *   (GLM Agent's `Z_AI_API_KEY`): the agent's sign-in offers the key Filament keeps for the provider in a pasted one's
 *   place (app/agent-logins.js `heldKeys`).
 *   `wireApi`: the endpoint an upstream of the provider's own is asked on first under `wireApi = auto` (`autoWireApiAt`);
 *   none says Chat Completions. `maxTokensField`: the field a request translated to its Chat Completions asks its length
 *   with under `openaiMaxTokensField = auto` (`autoMaxTokensFieldAt`); none says `max_tokens`.
 *   `instructionsInInput`: a request translated to its Responses carries the chat's system text as developer messages
 *   where they stand in `input`, never as top-level `instructions` (`instructionsInInputAt`); none keeps `instructions`.
 */

/** Model ids that are not chat models: embeddings, rerankers, speech, images, moderation. A catalogue entry may say
 *  its own (`otherKinds`); this is everyone else's. */
export const OTHER_KINDS = "(embed|embedding|rerank|tts|whisper|speech|image|dall-e|moderation)";

/** A plan's address may carry a `{field}` the Connect step asks for (DashScope's workspace). */
const WORKSPACE = /** @type {ProviderField} */ ({ id: "workspace", label: "Workspace ID", placeholder: "ws-…", hint: "Model Studio → your workspace's details" });

/** @type {readonly Provider[]} */
export const PROVIDERS = deepFreeze([
  {
    id: "zai", name: "Z.AI (GLM)", type: "openai-compatible", prefix: "zai",
    keyVars: ["Z_AI_API_KEY", "ZAI_API_KEY", "ZHIPUAI_API_KEY"],
    blurb: "GLM models from Zhipu. The coding plan is a subscription; the API bills per token.",
    keyUrl: "https://z.ai/manage-apikey/apikey-list", docsUrl: "https://docs.z.ai/devpack/quick-start",
    plans: [
      { id: "coding", label: "Coding plan", baseUrl: "https://api.z.ai/api/coding/paas/v4", billing: "plan" },
      { id: "api", label: "API", baseUrl: "https://api.z.ai/api/paas/v4", billing: "metered" },
      { id: "china", label: "China (BigModel)", baseUrl: "https://open.bigmodel.cn/api/paas/v4", billing: "metered", keyUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys" },
    ],
  },
  {
    id: "kimi", name: "Kimi (Moonshot)", type: "openai-compatible", prefix: "kimi",
    keyVars: ["MOONSHOT_API_KEY", "KIMI_API_KEY"],
    blurb: "Kimi models. Kimi Code is a subscription; the Moonshot platform bills per token.",
    keyUrl: "https://www.kimi.com/code", docsUrl: "https://platform.kimi.ai",
    plans: [
      { id: "code", label: "Kimi Code plan", baseUrl: "https://api.kimi.com/coding/v1", billing: "plan" },
      { id: "global", label: "Moonshot global", baseUrl: "https://api.moonshot.ai/v1", billing: "metered", keyUrl: "https://platform.kimi.ai/console/api-keys" },
      { id: "china", label: "Moonshot China", baseUrl: "https://api.moonshot.cn/v1", billing: "metered", keyUrl: "https://platform.kimi.com/console/api-keys" },
    ],
  },
  {
    id: "xai", name: "xAI (Grok)", type: "openai-compatible", prefix: "xai",
    keyVars: ["XAI_API_KEY"],
    blurb: "Grok models, billed per token. States what each reply cost.",
    keyUrl: "https://console.x.ai", docsUrl: "https://docs.x.ai",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.x.ai/v1", billing: "metered" }],
    // Priority processing is xAI's fast mode, asked for with a request field (the tune sheet's fastParams); whether a
    // model has it is still the operator's to switch on.
    hints: { "grok-": { fastParams: { service_tier: "priority" } } },
  },
  {
    id: "nvidia", name: "NVIDIA NIM", type: "openai-compatible", prefix: "nvidia",
    keyVars: ["NVIDIA_API_KEY"],
    blurb: "Open models hosted by NVIDIA.",
    keyUrl: "https://build.nvidia.com/settings/api-keys", docsUrl: "https://docs.api.nvidia.com",
    plans: [{ id: "api", label: "API", baseUrl: "https://integrate.api.nvidia.com/v1", billing: "metered" }],
  },
  {
    id: "neuralwatt", name: "Neuralwatt", type: "openai-compatible", prefix: "neuralwatt",
    blurb: "Open models hosted by Neuralwatt.",
    keyUrl: "https://portal.neuralwatt.com",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.neuralwatt.com/v1", billing: "metered" }],
  },
  {
    id: "deepseek", name: "DeepSeek", type: "openai-compatible", prefix: "deepseek",
    keyVars: ["DEEPSEEK_API_KEY"],
    blurb: "DeepSeek's own models, billed per token.",
    keyUrl: "https://platform.deepseek.com/api_keys", docsUrl: "https://api-docs.deepseek.com",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.deepseek.com", billing: "metered" }],
  },
  {
    id: "openrouter", name: "OpenRouter", type: "openai-compatible", prefix: "openrouter",
    keyVars: ["OPENROUTER_API_KEY"],
    blurb: "Hundreds of models from many providers behind one key.",
    keyUrl: "https://openrouter.ai/settings/keys", docsUrl: "https://openrouter.ai/docs",
    plans: [{ id: "api", label: "API", baseUrl: "https://openrouter.ai/api/v1", billing: "metered" }],
    pickNone: true,
  },
  {
    id: "groq", name: "Groq", type: "openai-compatible", prefix: "groq",
    keyVars: ["GROQ_API_KEY"],
    blurb: "Open models on Groq's fast inference hardware.",
    keyUrl: "https://console.groq.com/keys", docsUrl: "https://console.groq.com/docs",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.groq.com/openai/v1", billing: "metered" }],
  },
  {
    id: "minimax", name: "MiniMax", type: "openai-compatible", prefix: "minimax",
    keyVars: ["MINIMAX_API_KEY"],
    blurb: "MiniMax's own models.",
    keyUrl: "https://platform.minimax.io/console/access", docsUrl: "https://platform.minimax.io/docs",
    plans: [
      { id: "global", label: "Global", baseUrl: "https://api.minimax.io/v1", billing: "metered" },
      { id: "china", label: "China", baseUrl: "https://api.minimax.cn/v1", billing: "metered" },
    ],
  },
  {
    id: "mistral", name: "Mistral", type: "openai-compatible", prefix: "mistral",
    keyVars: ["MISTRAL_API_KEY"],
    blurb: "Mistral's own models, billed per token.",
    keyUrl: "https://console.mistral.ai/api-keys", docsUrl: "https://docs.mistral.ai",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.mistral.ai/v1", billing: "metered" }],
  },
  {
    id: "together", name: "Together", type: "openai-compatible", prefix: "together",
    keyVars: ["TOGETHER_API_KEY"],
    blurb: "Open models hosted by Together AI.",
    keyUrl: "https://api.together.ai/settings/api-keys", docsUrl: "https://docs.together.ai",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.together.ai/v1", billing: "metered" }],
  },
  {
    id: "fireworks", name: "Fireworks", type: "openai-compatible", prefix: "fireworks",
    keyVars: ["FIREWORKS_API_KEY"],
    blurb: "Open models hosted by Fireworks AI.",
    keyUrl: "https://app.fireworks.ai/account/api-keys", docsUrl: "https://docs.fireworks.ai",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.fireworks.ai/inference/v1", billing: "metered" }],
  },
  {
    id: "gemini", name: "Google Gemini", type: "openai-compatible", prefix: "gemini",
    keyVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    blurb: "Gemini models through Google's OpenAI-compatible endpoint.",
    keyUrl: "https://aistudio.google.com/apikey", docsUrl: "https://ai.google.dev/gemini-api/docs/openai",
    // Google's compatible base is …/v1beta/openai/: without a /vN at its end Filament would append /v1/chat/completions,
    // so the address is the full endpoint and the list is named in full.
    plans: [{
      id: "api", label: "API", billing: "metered",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      modelsPath: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    }],
    // A listing that spells its ids models/gemini-… is also advertised by the bare name, which the endpoint takes.
    route: { discoverPrefixes: ["models"] },
  },
  {
    id: "dashscope", name: "Qwen (Alibaba Model Studio)", type: "openai-compatible", prefix: "qwen",
    keyVars: ["DASHSCOPE_API_KEY"],
    blurb: "Qwen models on Alibaba Cloud Model Studio (DashScope).",
    keyUrl: "https://modelstudio.console.alibabacloud.com", docsUrl: "https://www.alibabacloud.com/help/en/model-studio",
    fields: [WORKSPACE],
    plans: [
      { id: "singapore", label: "Singapore", baseUrl: "https://{workspace}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1", billing: "metered" },
      { id: "us", label: "US (Virginia)", baseUrl: "https://dashscope-us.aliyuncs.com/compatible-mode/v1", billing: "metered" },
      { id: "hongkong", label: "Hong Kong", baseUrl: "https://{workspace}.cn-hongkong.maas.aliyuncs.com/compatible-mode/v1", billing: "metered" },
      { id: "tokyo", label: "Tokyo", baseUrl: "https://{workspace}.ap-northeast-1.maas.aliyuncs.com/compatible-mode/v1", billing: "metered" },
    ],
  },
  {
    id: "openai", name: "OpenAI", type: "openai", prefix: "openai",
    keyVars: ["OPENAI_API_KEY"],
    blurb: "GPT models with your own OpenAI API key.",
    keyUrl: "https://platform.openai.com/api-keys", docsUrl: "https://platform.openai.com/docs",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.openai.com", billing: "metered" }],
    // OpenAI's current models refuse function tools beside `reasoning_effort` on Chat Completions, and `max_tokens`
    // there; on Responses they take both, and every older model too. Its Chat Completions takes
    // `max_completion_tokens` for every model.
    wireApi: "responses",
    maxTokensField: "max_completion_tokens",
    // Its models from GPT-6.2 on append top-level `instructions` after the input, past every cache breakpoint, and bill
    // them uncached on every request; a developer message at the start of `input` is cached with the prefix (its prompt
    // caching guide).
    instructionsInInput: true,
  },
  {
    id: "anthropic", name: "Anthropic", type: "anthropic", prefix: "anthropic",
    hourCache: true,
    // Extra Messages endpoints for a configured upstream. The platform's own path matters here.
    messagesBases: [
      "https://aws-external-anthropic.{region}.api.aws",
      "https://bedrock-runtime.{region}.amazonaws.com/anthropic",
      "https://bedrock-mantle.{region}.api.aws/anthropic",
      "https://{resource}.services.ai.azure.com/anthropic",
    ],
    keyVars: ["ANTHROPIC_API_KEY"],
    blurb: "Claude with your own Anthropic API key. Its model list states each model's reasoning and thinking.",
    keyUrl: "https://platform.claude.com/settings/keys", docsUrl: "https://docs.claude.com",
    plans: [{ id: "api", label: "API", baseUrl: "https://api.anthropic.com", billing: "metered" }],
  },
  {
    id: "ollama", name: "Ollama", type: "openai-compatible", prefix: "ollama", keyless: true,
    blurb: "Models running on this machine through Ollama. No key.",
    docsUrl: "https://ollama.com/download",
    plans: [{ id: "local", label: "This machine", baseUrl: "http://localhost:11434/v1", billing: "plan" }],
  },
  {
    id: "lmstudio", name: "LM Studio", type: "openai-compatible", prefix: "lmstudio", keyless: true,
    blurb: "Models running on this machine through LM Studio's server. No key.",
    docsUrl: "https://lmstudio.ai",
    plans: [{ id: "local", label: "This machine", baseUrl: "http://localhost:1234/v1", billing: "plan" }],
  },
]);

/** @template T @param {T} v @returns {T} */
function deepFreeze(v) {
  if (v && typeof v === "object") {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

/**
 * An address of one's own, each the API it speaks: Add a provider's first options (the owner's of 12-05: users could not
 * find them), before the catalogue's. ui/lib/providers.js `CUSTOM` is the pages' copy, held to this by
 * test/provider-order.test.js. `example`: an address of its kind, said where it is typed.
 */
export const COMPATIBLE = deepFreeze([
  { type: "openai-compatible", name: "OpenAI Compatible", example: "http://localhost:11434/v1", blurb: "Any server with /v1/chat/completions or /v1/responses: a gateway, a router, a local server." },
  { type: "anthropic-compatible", name: "Anthropic Compatible", example: "https://gateway.example.com", blurb: "A gateway, proxy or local router that speaks the Anthropic Messages API." },
]);

/**
 * The word an address of one's own is named by, for its prefix: its host's name ("local" on this machine or a bare
 * address); "" for no address. ui/lib/providers.js `hostWord` is the pages' copy (test/providers.test.js).
 * @param {string} url
 */
export function hostWord(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "localhost" || /^[\d.]+$/.test(host) || host.includes(":")) return "local";
    const parts = host.split(".").filter((x) => !["api", "www", "integrate", "inference", "gateway"].includes(x));
    return (parts.length >= 2 ? parts[parts.length - 2] : parts[0] || "").replace(/[^a-z0-9_-]/g, "") || "provider";
  } catch {
    return "";
  }
}

/** The providers Add a provider lists first, in this order (the owner's of 12-05); the rest follow by name. */
export const LEAD_PROVIDERS = Object.freeze(["openai", "anthropic", "gemini"]);

/**
 * Providers in the order Add a provider lists them: the leads (`LEAD_PROVIDERS`), then the rest by name. The catalogue
 * keeps its own order, which its lookups read. @template {{ id: string, name: string }} T @param {readonly T[]} list
 * @returns {T[]}
 */
export function inAddOrder(list) {
  const lead = (/** @type {T} */ p) => ((i) => (i < 0 ? LEAD_PROVIDERS.length : i))(LEAD_PROVIDERS.indexOf(p.id));
  return [...list].sort((a, b) => lead(a) - lead(b) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

/** The providers whose key a coding agent reads from the variable `name` (`keyVars`). @param {string} name @returns {Provider[]} */
export function providersOfKeyVar(name) {
  return PROVIDERS.filter((p) => p.keyVars?.includes(name));
}

/** @param {string} id @returns {Provider | null} */
export function providerById(id) {
  return PROVIDERS.find((p) => p.id === id) || null;
}

/** The plan asked for, or the provider's first (its default). @param {Provider | null} provider @param {string} [planId] */
export function planOf(provider, planId) {
  if (!provider) return null;
  return provider.plans.find((p) => p.id === planId) || provider.plans[0];
}

/** The `{field}` names a plan's address asks for. @param {string} url @returns {string[]} */
export function placeholdersOf(url) {
  return [...String(url || "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
}

/**
 * A plan's address with its fields filled in, or null while one is missing. A value is one host label or path
 * segment: anything that could move the request elsewhere (a dot, a slash, a colon) is refused.
 * @param {string} url @param {Record<string, string>} [fields]
 */
export function fillBaseUrl(url, fields = {}) {
  let bad = false;
  const out = String(url || "").replace(/\{(\w+)\}/g, (_, k) => {
    const v = String(fields?.[k] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(v)) bad = true;
    return v;
  });
  return bad ? null : out;
}

const norm = (/** @type {string} */ u) => String(u || "").trim().replace(/\/+$/, "").toLowerCase();
const rxOf = (/** @type {string} */ tpl) => new RegExp(`^${norm(tpl).split(/\{\w+\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[a-z0-9-]+")}$`);

/**
 * The catalogue entry and plan an upstream's address belongs to (the card's badge and plan picker), or null for an
 * address the catalogue does not know — that one stays "Custom". A trailing slash and letter case do not matter; a
 * plan's `{workspace}` matches any one host label.
 * @param {string} url
 * @returns {{ provider: Provider, plan: ProviderPlan } | null}
 */
export function providerForBaseUrl(url) {
  const want = norm(url);
  if (!want) return null;
  for (const provider of PROVIDERS)
    for (const plan of provider.plans) if (rxOf(plan.baseUrl).test(want)) return { provider, plan };
  return null;
}

/** An address's scheme and host, its port with it, as `norm` writes it: "" where it reads as none. @param {string} url */
const originOf = (url) => /^[a-z][a-z0-9+.-]*:\/\/[^/?#]+/.exec(norm(url))?.[0] ?? "";

/**
 * Whether what is sent to an address goes where a catalogue plan's goes: the same scheme and host, whatever path it
 * adds (a key sent to `https://api.openai.com/v1` goes to OpenAI's). A plan's `{workspace}` matches any one host label.
 * @param {string} url
 */
export function catalogueOrigin(url) {
  const want = originOf(url);
  return !!want && PROVIDERS.some((provider) => provider.plans.some((plan) => rxOf(originOf(plan.baseUrl)).test(want)));
}

/**
 * The catalogue entry an upstream is the provider's own of, or null: that entry's type, sending to one of its plans'
 * hosts whatever path follows (`https://api.openai.com/v1` is OpenAI's as the bare host is). The same type at another
 * address (a gateway, a proxy) is none: what the provider takes, it may not.
 * @param {string} type  the upstream's type
 * @param {string} baseUrl  where its requests go: its type's own address where it names none (routing.js `upstreamBaseUrl`)
 */
function ownEntryAt(type, baseUrl) {
  const at = originOf(baseUrl);
  if (!at) return null;
  const base = norm(baseUrl).replace(/\/v1(?:\/messages)?$/, "");
  return PROVIDERS.find(provider => provider.type === type && (
    provider.plans.some(plan => rxOf(originOf(plan.baseUrl)).test(at)) ||
    provider.messagesBases?.some(url => rxOf(url).test(base))
  )) || null;
}

/**
 * Whether a request translated to an upstream's Responses carries the chat's system text in `input`, as developer
 * messages, rather than as top-level `instructions`: its provider's own say (`instructionsInInput`), else not.
 * @param {string} type @param {string} baseUrl  as `ownEntryAt`'s
 */
export function instructionsInInputAt(type, baseUrl) {
  return !!ownEntryAt(type, baseUrl)?.instructionsInInput;
}

/** @param {string} type @param {string} baseUrl */
export function autoHourCacheAt(type, baseUrl) {
  return !!ownEntryAt(type, baseUrl)?.hourCache;
}

/**
 * The OpenAI-style endpoint an upstream on `wireApi = auto` is asked on first: its provider's own (`wireApi`), else
 * Chat Completions, the endpoint every OpenAI-compatible server offers.
 * @param {string} type @param {string} baseUrl  as `ownEntryAt`'s
 * @returns {"responses" | "chat-completions"}
 */
export function autoWireApiAt(type, baseUrl) {
  return ownEntryAt(type, baseUrl)?.wireApi || "chat-completions";
}

/**
 * The field a request translated to an upstream's Chat Completions asks its length with under
 * `openaiMaxTokensField = auto`: its provider's own (`maxTokensField`), else `max_tokens`, which every OpenAI-compatible
 * server understands.
 * @param {string} type @param {string} baseUrl  as `ownEntryAt`'s
 * @returns {"max_tokens" | "max_completion_tokens"}
 */
export function autoMaxTokensFieldAt(type, baseUrl) {
  return ownEntryAt(type, baseUrl)?.maxTokensField || "max_tokens";
}

/** Whether a listed id is not a chat model (set apart as "Other models"). @param {Provider | null} provider @param {string} id */
export function isOtherModel(provider, id) {
  return new RegExp(provider?.otherKinds || OTHER_KINDS, "i").test(String(id || ""));
}

/**
 * A provider's prefix route (HarnessV3-Providers D1): its first enabled route shaped `P/*` → `{1}` — derived, never
 * flagged. A route that carries failover, rule overrides or a fixed format is the operator's own work and stays an
 * ordinary route, and so does one kept off the list for an old agent's names (`listed: false`). The pages' copy
 * (ui/lib/providers.js) is pinned against this one by test/providers.test.js.
 * @param {any} cfg @param {string} upstreamId
 */
export function prefixRouteOf(cfg, upstreamId) {
  return (cfg?.routes || []).find((/** @type {any} */ r) =>
    r.upstream === upstreamId && r.enabled !== false && r.listed !== false && /^[^*]+\/\*$/.test(String(r.match || "")) && !String(r.match).startsWith("re:") &&
    r.upstreamModel === "{1}" && !(r.fallbacks || []).length && !Object.keys(r.rules || {}).length && (!r.format || r.format === "auto")) || null;
}

/**
 * Why a prefix cannot be a new provider's, in words, or "" when it can: an id's letters, not an upstream's id already,
 * and no route already catching names that start with it (the new route would take them from it).
 * @param {any} cfg @param {string} prefix
 */
export function prefixProblem(cfg, prefix) {
  const p = String(prefix || "").trim();
  if (!p) return "Type a prefix: the word your tools put before each model name.";
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(p)) return "A prefix is letters, digits, dashes or underscores, starting with a letter or digit.";
  const lower = p.toLowerCase();
  const up = (cfg?.upstreams || []).find((/** @type {any} */ u) => String(u.id).toLowerCase() === lower);
  if (up) return `${p} is already the id of ${up.name || up.id}: pick another prefix.`;
  const r = (cfg?.routes || []).find((/** @type {any} */ x) => String(x.match || "").toLowerCase().startsWith(`${lower}/`));
  if (r) return `The route ${r.match} already catches names starting with ${p}/: pick another prefix.`;
  return "";
}

/** A free prefix near the one wanted: the entry's own, else with -2, -3… @param {any} cfg @param {string} want */
export function freePrefix(cfg, want) {
  if (!want) return "";
  for (let n = 1; n < 50; n++) {
    const p = n === 1 ? want : `${want}-${n}`;
    if (!prefixProblem(cfg, p)) return p;
  }
  return want;
}

/** A provider's name as names are told apart: its words, case and spacing aside. @param {unknown} name */
const nameKey = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The name an upstream goes by: its own, else its id. @param {any} u */
const goesBy = (u) => String(u?.name ?? "").trim() || String(u?.id ?? "");

/**
 * Why a name cannot be a provider's, in words, or "" when it can: another upstream (any but `self`, the one named) goes
 * by it already, case and spacing aside — the model picker tells its sources apart by their names. An upstream with no
 * name goes by its id. The pages' copy (ui/lib/providers.js) is pinned against this one by test/providers.test.js.
 * @param {any} cfg @param {string} name @param {string} [self]
 */
export function nameProblem(cfg, name, self = "") {
  const key = nameKey(name);
  if (!key) return "Type a name: what the model picker calls it.";
  const other = (cfg?.upstreams || []).find((/** @type {any} */ u) => u.id !== self && nameKey(goesBy(u)) === key);
  return other ? `${String(name).trim()} is already the name of ${other.id}: the model picker would show both alike.` : "";
}

/**
 * A free name near the one wanted: it, else with 2, 3…, as far as it takes: each upstream holds one name, so one of the
 * first (upstreams + 1) is free.
 * @param {any} cfg @param {string} want @param {string} [self]
 */
export function freeName(cfg, want, self = "") {
  const w = String(want ?? "").trim();
  if (!w) return "";
  for (let n = 1; n <= (cfg?.upstreams?.length || 0) + 1; n++) {
    const x = n === 1 ? w : `${w} ${n}`;
    if (!nameProblem(cfg, x, self)) return x;
  }
  return w;
}

/**
 * Each upstream's name as the model picker shows it, by its id: its own name (else its id), and where another goes by
 * the same name, its id beside it, so no two sources read alike.
 * @param {any[] | undefined} upstreams @returns {Map<string, string>}
 */
export function sourceNames(upstreams) {
  const list = (upstreams || []).filter((u) => u?.id);
  /** @type {Map<string, number>} */
  const count = new Map();
  for (const u of list) count.set(nameKey(goesBy(u)), (count.get(nameKey(goesBy(u))) || 0) + 1);
  return new Map(list.map((u) => [String(u.id), (count.get(nameKey(goesBy(u))) || 0) > 1 ? `${goesBy(u)} (${u.id})` : goesBy(u)]));
}
