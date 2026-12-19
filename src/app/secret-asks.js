// @ts-check
// Where a secret an agent asks for goes (t-secret-card, agent/secret-tool.js), found by Filament before the card goes
// up, and what keeps it there: a provider's API key, tested before it is kept (a key the provider refuses is not kept);
// a coding agent's sign-in key, kept as its account's sign-in keeps one and checked as that checks it; an app's secret,
// sealed as its Secrets… sheet seals one; a variable a command needs, sealed the same way and passed to commands. The
// card says the place in Filament's words — a provider's by the host the key goes to, and an address the catalogue does
// not know says so — never in the agent's. What the person types goes to the keeper alone (services/runs.js `keep`), and
// the agent hears only how it went, in words of Filament's own, never a value nor an error's text, which could hold one.
// A chat asks one card at a time, and a place the person said Not now to is not asked again in the same turn. Another
// machine's agents' chats ask none: what Filament keeps is the person's.
import { fromSecretAsk } from "../adapters/agents/asks.js";
import { catalogueOrigin } from "../core/providers.js";
import { ownModelsUrl, upstreamBaseUrl } from "../core/routing.js";
import { isAgentUpstream } from "../core/schema.js";
import { agentTitle } from "../core/catalogues.js";
import { secretWantOf } from "./agent/secret-tool.js";
import { pastedNameRefusal } from "../core/app-secrets.js";
import { AGENT_OWN_VAR } from "../adapters/agents/agent-process.js";

/**
 * @typedef {import("../adapters/agents/asks.js").AskForm} AskForm
 * @typedef {import("../adapters/agents/asks.js").AskAnswer} AskAnswer
 * @typedef {import("../adapters/agents/asks.js").SecretAsk} SecretAsk
 * @typedef {import("../adapters/agents/asks.js").SecretKeeper} SecretKeeper
 * @typedef {import("./agent/secret-tool.js").SecretWant} SecretWant
 * @typedef {{ chain: string | null, turn: string | null, agent: string, own: string | null, fenced: boolean }} SecretAt
 *   where a call asks from: its chat, the turn it runs in (its run's id), the asking agent's name ("" for its upstream's),
 *   its own upstream (a coding agent's: its own sign-in is never asked for), and whether the chat is another machine's
 *   agents'
 * @typedef {{ ok: true, form: AskForm, keep: SecretKeeper, ended: (a: AskAnswer | null) => void } | { ok: false, error: string }} SecretCard
 *   a card ready to go up, its keeper, and what its answer ends — the chat's one card open
 */

/** The kinds of upstream that take an API key here. */
const API_TYPES = new Set(["openai-compatible", "anthropic-compatible", "openai", "anthropic"]);
/** The longest key a provider or an agent's sign-in takes. */
const KEY_CHARS = 4096;
/** How long a coding agent's sign-in with the key is waited on before the card settles as kept, still checked. */
const SIGN_IN_WAIT_MS = 90_000;
/** What a key that is not one word is told. */
const ONE_WORD = "a key is one word: no spaces or line breaks in it. Type it again, or press Not now";
/** What a keep is told where the card's wait ended while it worked: its agent was told nothing was kept. */
const WAIT_ENDED = "the card's wait ended before it was kept (the turn stopped, or ended): nothing was kept";

/** A URL's host, or the URL itself where it reads as none. @param {string} url */
const hostOf = (url) => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};
/** A URL's scheme and host, to tell two addresses' places apart. @param {string} url */
const originOf = (url) => {
  try {
    return new URL(url).origin.toLowerCase();
  } catch {
    return String(url).toLowerCase();
  }
};
/** An address as a card says it: its host, with its scheme where that is not https. @param {string} url */
const saidAt = (url) => {
  try {
    const x = new URL(url);
    return x.protocol === "https:" ? x.host : `${x.protocol}//${x.host}`;
  } catch {
    return url;
  }
};
/** Everything that says where a provider sends its key: its kind, its address, and where its models are listed. @param {any} u */
const reachOf = (u) => JSON.stringify([u.type, upstreamBaseUrl(u), ownModelsUrl(u)]);

/**
 * The places a secret goes, found for the agent that asks, and the cards that ask for them.
 * @param {{
 *   config: import("../core/ports.js").ConfigStore,
 *   providers: { change: (id: string, patch: any, base?: number | null) => unknown, tested: (id: string, r: any) => void },
 *   test: (u: any) => Promise<{ ok: boolean, status: number }>,
 *   logins: { signIn: (id: string, o: { way: string, key: string }) => Promise<any>, cancelSignIn: (id: string) => Promise<boolean>, endOf: (id: string, since: number, ms: number) => Promise<{ outcome: string } | null>, keyWays: (id: string) => Promise<{ way: string, name: string, label: string, variable: string | null }[]> } | null,
 *   apps?: { projectOf: (chain: string) => string | null } & Pick<import("../services/dashboard-runner.js").DashboardRunner, "secretsOf" | "setSecret"> | null,
 *   commands?: import("../services/app-secrets.js").CommandSecrets | null,
 *   signInWaitMs?: number,
 * }} deps  `test`: a provider's connection test of the upstream as given (upstream-test.js); `logins`: the coding agents'
 *   sign-ins (agent-logins.js); `apps`: the Space apps' secrets, and the project whose Space a chat's agent is offered
 *   (agent/space.js `spaceProjectOf`) — apart from the space tool, which has no way to them; `commands`: the values
 *   pasted for the variables passed to commands (`agentLoop.envPass`)
 */
export function createSecretAsks({ config, providers, test, logins, apps = null, commands = null, signInWaitMs = SIGN_IN_WAIT_MS }) {
  /** Most inactive chats kept in the per-chat secret-ask state map. */
  const CHATS_MAX = 512;
  /** Each chat's card open now, and the places the person said Not now to in a turn. @type {Map<string, { open: boolean, turn: string | null, declined: Set<string> }>} */
  const chats = new Map();
  /** @param {string} chain */
  const chatOf = (chain) => {
    let c = chats.get(chain);
    if (c) {
      chats.delete(chain);
      chats.set(chain, c);
      return c;
    }
    c = { open: false, turn: null, declined: new Set() };
    chats.set(chain, c);
    if (chats.size > CHATS_MAX) {
      for (const [k, v] of chats) {
        if (chats.size <= CHATS_MAX) break;
        if (k !== chain && !v.open) chats.delete(k);
      }
    }
    return c;
  };
  /** A place as one word, for what was declined. @param {SecretWant} w */
  const placeKey = (w) => `${w.for}\u0000${w.id}\u0000${w.name ?? ""}`;
  const upstreams = () => /** @type {any[]} */ (config.get().upstreams || []);

  /**
   * A provider's API key: an API provider of Settings › Providers. Its card names every host the key goes to — its
   * address, and where its models are listed where that is another — and says which the catalogue does not know. One
   * whose places moved since the card went up, or while its key was tested, is not kept: where it said is where it goes.
   * @param {SecretWant} w @returns {{ ok: true, secret: Omit<SecretAsk, "why">, keep: SecretKeeper } | { ok: false, error: string }}
   */
  const provider = (w) => {
    const u = upstreams().find((x) => x.id === w.id);
    const listed = upstreams().filter((x) => API_TYPES.has(x.type)).map((x) => x.id);
    if (!u) return { ok: false, error: `Not asked: Filament has no provider "${w.id}"${listed.length ? ` — its providers: ${listed.join(", ")}` : ""}.` };
    if (isAgentUpstream(u)) return { ok: false, error: `Not asked: ${w.id} is a coding agent — its sign-in key is asked for with for: "agent".` };
    if (!API_TYPES.has(u.type)) return { ok: false, error: `Not asked: ${u.name || u.id} takes no API key here (it signs in its own way, under Settings › Providers).` };
    const name = String(u.name || u.id);
    const base = upstreamBaseUrl(u);
    const host = hostOf(base);
    // Where its models are listed, where that is an address of another place: the key goes there with each listing.
    const models = ownModelsUrl(u);
    const also = models && originOf(models) !== originOf(base) ? models : "";
    const unknown = [base, also].filter((x) => x && !catalogueOrigin(x)).map(saidAt);
    const note = [
      also ? `Its models are listed from ${saidAt(also)}: the key goes there too.` : "",
      unknown.length ? `${unknown.join(" and ")} ${unknown.length > 1 ? "are not addresses" : "is not an address"} Filament's catalogue knows: the key goes there.` : "",
    ].filter(Boolean).join(" ");
    const reach = reachOf(u);
    /** @type {SecretKeeper} */
    const keep = async (value, signal) => {
      const key = value.trim();
      if (/\s/.test(key) || key.length > KEY_CHARS) return { kept: false, said: ONE_WORD };
      const now = upstreams().find((x) => x.id === w.id);
      if (!now) return { kept: false, said: `${name} is no longer among the providers: nothing was kept` };
      if (reachOf(now) !== reach) return { kept: false, said: `${name}'s address changed since this card went up: nothing was kept` };
      // Kept at the version it was tested at: a change of the provider's meanwhile refuses it (providers.js `change`).
      const version = config.version();
      const r = await test({ ...structuredClone(now), apiKey: key });
      if (signal.aborted) return { kept: false, said: WAIT_ENDED };
      if (r.status === 401 || r.status === 403) return { kept: false, said: `${host} refused this key (HTTP ${r.status}): nothing was kept. Check it, and type it again or press Not now` };
      try {
        providers.change(w.id, { apiKey: key }, version);
      } catch {
        return { kept: false, said: `${name} changed while its key was tested: nothing was kept. Type it again, or press Not now` };
      }
      providers.tested(w.id, r);
      if (r.ok) return { kept: true, works: true, said: `${name} answered with it` };
      return { kept: true, works: false, said: r.status ? `kept, though ${host} answered its test with HTTP ${r.status}` : `kept, though its test got no answer from ${host}` };
    };
    return {
      ok: true,
      secret: {
        for: "provider",
        id: w.id,
        name: null,
        label: `${name}'s API key`,
        host,
        note: note || null,
        replaces: typeof u.apiKey === "string" && !!u.apiKey,
      },
      keep,
    };
  };

  /**
   * A coding agent's sign-in key: one of its key ways, as its account's sign-in keeps one — never the asking agent's
   * own, whose process a new key starts again.
   * @param {SecretWant} w @param {SecretAt} at
   * @returns {Promise<{ ok: true, secret: Omit<SecretAsk, "why">, keep: SecretKeeper } | { ok: false, error: string }>}
   */
  const agent = async (w, at) => {
    const u = upstreams().find((x) => x.id === w.id && isAgentUpstream(x));
    if (!u) {
      const listed = upstreams().filter((x) => isAgentUpstream(x)).map((x) => x.id);
      return { ok: false, error: `Not asked: Filament has no coding agent "${w.id}"${listed.length ? ` — its coding agents: ${listed.join(", ")}` : ""}.` };
    }
    const title = agentTitle(u);
    if (at.own && at.own === w.id) return { ok: false, error: `Not asked: ${title} is the agent you run as, and a new key starts your process again: its sign-in is the person's to change, under Settings › Coding agents.` };
    if (!logins || u.enabled === false) return { ok: false, error: `Not asked: ${title} is switched off or cannot sign in here (Settings › Coding agents).` };
    const ways = await logins.keyWays(w.id);
    if (!ways.length) return { ok: false, error: `Not asked: ${title} names no way to sign in with a key here, or has not said yet: the person signs it in under Settings › Coding agents.` };
    const picked = w.name ? ways.find((x) => x.way === w.name || x.variable === w.name) : ways.length === 1 ? ways[0] : null;
    if (!picked) return { ok: false, error: `Not asked: name ${title}'s key way in name — ${ways.map((x) => `${x.way} (${x.name})`).join(", ")}.` };
    /** @type {SecretKeeper} */
    const keep = async (value, signal) => {
      const key = value.trim();
      if (/\s/.test(key) || key.length > KEY_CHARS) return { kept: false, said: ONE_WORD };
      /** @type {any} */
      let r;
      try {
        r = await logins.signIn(w.id, { way: picked.way, key });
      } catch (/** @type {any} */ e) {
        return { kept: false, said: e?.status === 409 ? `${title} is signing in already: let that sign-in end, then type it again` : `${title} could not start signing in with it: nothing was kept` };
      }
      if (!r || !("signIn" in r)) return { kept: false, said: `${title} did not take a key that way: nothing was kept` };
      // The card's wait ended meanwhile: the sign-in this started is cancelled, which puts back the key before it, and
      // its end says so below.
      const cancel = () => void logins.cancelSignIn(w.id).catch(() => false);
      if (signal.aborted) cancel();
      else signal.addEventListener("abort", cancel, { once: true });
      /** @type {{ outcome: string } | null} */
      let e;
      try {
        e = await logins.endOf(w.id, Number(r.signIn.at) || 0, signInWaitMs);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
      if (signal.aborted && (!e || e.outcome === "cancelled")) return { kept: false, said: WAIT_ENDED };
      if (!e) return { kept: true, works: null, said: `${title} is still checking it: Settings › Coding agents says how it ends` };
      if (e.outcome === "signed-in") return { kept: true, works: true, said: `${title} signed in with it` };
      if (e.outcome === "key-kept") return { kept: true, works: null, said: `${title} could not check it before its next turn` };
      return { kept: false, said: e.outcome === "cancelled" ? "the sign-in was cancelled: nothing was kept" : `${title} did not sign in with it: nothing was kept. Check it, and type it again or press Not now` };
    };
    const variable = picked.variable;
    return {
      ok: true,
      secret: {
        for: "agent",
        id: w.id,
        name: picked.way,
        label: `${title}'s ${picked.label || picked.name}`,
        host: null,
        note: variable ? `Kept sealed in ${title}'s environment as ${variable}: its own commands can read it, as they read every key it runs with.` : `Handed to ${title} to sign in with.`,
        replaces: !!variable && typeof u.acp?.env?.[variable] === "string" && !!u.acp.env[variable],
      },
      keep,
    };
  };

  /**
   * An app's secret: one the app names, in the Space of the chat's project, sealed as its Secrets… sheet seals one.
   * @param {SecretWant} w @param {SecretAt} at
   * @returns {{ ok: true, secret: Omit<SecretAsk, "why">, keep: SecretKeeper } | { ok: false, error: string }}
   */
  const app = (w, at) => {
    const runner = apps;
    const project = runner && at.chain ? runner.projectOf(at.chain) : null;
    if (!runner || !project) return { ok: false, error: "Not asked: this chat's project has no Space, so it has no apps whose secrets Filament keeps." };
    const all = runner.secretsOf(project, w.id);
    if (!all.ok) return { ok: false, error: `Not asked: ${all.error}.` };
    const names = all.secrets.map((s) => s.name);
    const s = w.name ? all.secrets.find((x) => x.name === w.name) : null;
    if (!s) return { ok: false, error: `Not asked: ${w.name ? `the app ${w.id} names no secret ${w.name}` : "name the secret in name"}${names.length ? ` — it names ${names.join(", ")}` : " — it names none"}.` };
    /** @type {SecretKeeper} */
    const keep = async (value) => {
      const out = runner.setSecret(project, w.id, s.name, value);
      if (!out.ok) return { kept: false, said: `${out.error}. Type it again, or press Not now` };
      return { kept: true, works: null, said: s.handed ? "its commands get it from their next run" : "its commands get it once the app's Keep names it" };
    };
    return {
      ok: true,
      secret: {
        for: "app",
        id: w.id,
        name: s.name,
        label: `the app ${w.id}'s secret ${s.name}`,
        host: null,
        note: "Its commands get it in their environment: an agent that changes the app could make them show it.",
        replaces: !!s.set,
      },
      keep,
    };
  };

  /**
   * A variable a command needs (tools/passed-env.js): its value sealed as an app's secret is (services/app-secrets.js
   * `createCommandSecrets`), its name added to Variables passed to commands. Every command Filament runs on this computer
   * gets it from its next on, and it is hidden where one prints it; a coding agent's own shell once its process starts
   * again, unless the agent signs in or routes by that name (agent-process.js `AGENT_OWN_VAR`), and what that shell prints
   * may reach the agent unhidden. A secret only: its value is hidden wherever it appears, in every chat.
   * @param {SecretWant} w @returns {{ ok: true, secret: Omit<SecretAsk, "why">, keep: SecretKeeper } | { ok: false, error: string }}
   */
  const command = (w) => {
    const store = commands;
    if (!store) return { ok: false, error: "Not asked: this Filament keeps no values for the variables passed to commands." };
    const refused = pastedNameRefusal(w.id);
    if (refused) return { ok: false, error: `Not asked: ${refused}.` };
    const name = w.id;
    const own = AGENT_OWN_VAR.test(name);
    /** @type {SecretKeeper} */
    const keep = async (value, signal) => {
      if (signal.aborted) return { kept: false, said: WAIT_ENDED };
      /** @type {{ ok: true, at: number } | { ok: false, error: string }} */
      let got;
      try {
        got = store.set(name, value);
      } catch {
        return { kept: false, said: "Filament could not write it to its data folder: nothing was kept. Type it again, or press Not now" };
      }
      if (!got.ok) return { kept: false, said: `${got.error}. Type it again, or press Not now` };
      return { kept: true, works: null, said: own ? "Filament's commands get it from their next one; no coding agent's own process does, as coding agents sign in by such a name" : "Filament's commands get it from their next one, and a coding agent's own shell once its process starts again" };
    };
    return {
      ok: true,
      secret: {
        for: "command",
        id: name,
        name: null,
        label: `${name}, for commands`,
        host: null,
        note: `Paste a secret only: every command Filament runs on this computer gets it, and it is hidden wherever it appears, in every chat (a command written to show it another way could). ${own ? "No coding agent's own process gets it: coding agents sign in by such a name." : "A coding agent's own shell gets it too once its process starts again, and what that shell prints may reach the agent unhidden."}`,
        replaces: Object.hasOwn(store.list(), name),
      },
      keep,
    };
  };

  return {
    /**
     * A card for the secret a call asks for, where its chat may ask one: refused in words where it is another machine's
     * agents' chat, where a card of the chat's is open, where the person said Not now to the place in this turn, or
     * where the place is none Filament keeps a secret in. `ended` takes the card's answer: the chat may ask again, and a
     * Not now is kept for the turn.
     * @param {any} input @param {SecretAt} at @returns {Promise<SecretCard>}
     */
    async card(input, at) {
      const v = secretWantOf(input);
      if (!v.ok) return v;
      if (!at.chain) return { ok: false, error: "Not asked: this call stands in no chat, so no card can ask the person." };
      if (at.fenced) return { ok: false, error: "Not asked: this chat was started by another machine's agents, and what Filament keeps here is the person's." };
      const chat = chatOf(at.chain);
      if (chat.turn !== at.turn) {
        chat.turn = at.turn;
        chat.declined.clear();
      }
      const key = placeKey(v.want);
      if (chat.declined.has(key)) return { ok: false, error: "Not asked: the person said Not now to this one in this turn. Go on without it, or say in your answer what it is for." };
      if (chat.open) return { ok: false, error: "Not asked: a card of yours asking for a secret is up already; one asks at a time." };
      chat.open = true;
      /** @type {{ ok: true, secret: Omit<SecretAsk, "why">, keep: SecretKeeper } | { ok: false, error: string }} */
      let p;
      try {
        p = v.want.for === "provider" ? provider(v.want) : v.want.for === "agent" ? await agent(v.want, at) : v.want.for === "command" ? command(v.want) : app(v.want, at);
      } catch (e) {
        chat.open = false;
        throw e;
      }
      if (!p.ok) {
        chat.open = false;
        return p;
      }
      // A coding agent is named as its card names it; the loop's agent is "The agent" (asks.js `fromSecretAsk`).
      const own = !at.agent && at.own ? upstreams().find((x) => x.id === at.own && isAgentUpstream(x)) : null;
      const form = fromSecretAsk({ agent: at.agent || (own ? agentTitle(own) : ""), secret: { ...p.secret, why: v.want.why } });
      const turn = at.turn;
      return {
        ok: true,
        form,
        keep: p.keep,
        ended: (a) => {
          chat.open = false;
          // Held for its turn alone: a call that names none holds it for nothing, never for every turn after.
          if (a?.outcome === "declined" && !a.reason && turn != null && chat.turn === turn) chat.declined.add(key);
        },
      };
    },
  };
}
/** @typedef {ReturnType<typeof createSecretAsks>} SecretAsks */

/**
 * What the agent hears of its card's answer: kept, and whether it works, in Filament's words; the person's Not now;
 * nobody to ask; or the turn's stop. `n`: the card's number, for a coding agent's call that waits on it again.
 * @param {AskForm} form @param {AskAnswer | null} a @param {number | null} [n]
 */
export function secretSaid(form, a, n = null) {
  const at = n ? ` (ask ${n})` : "";
  const label = form.secret?.label || "the secret";
  if (a?.outcome === "kept") {
    const said = a.kept?.said ? ` — ${a.kept.said}` : "";
    return `Kept${at}: ${label} is in place${said}. Its value is never shown to you; go on with the work that needed it.`;
  }
  if (a?.outcome === "declined" && a.reason) return `Not asked${at}: ${a.reason}. Tell the person what you need and where it goes; they can set it themselves.`;
  if (a?.outcome === "declined") return `The person said Not now${at}: nothing was kept, and ${label} is not asked for again this turn. Go on without it, or say in your answer what it is for.`;
  return `No answer${at}: the card was let go before the person answered (the turn stopped, or it ended), and nothing was kept.`;
}

/**
 * A call of the loop's secret, its card waiting in place (`put`) until it is answered.
 * @param {SecretAsks} asks @param {any} input @param {SecretAt} at
 * @param {(form: AskForm, keep: SecretKeeper) => Promise<AskAnswer | null>} put
 * @returns {Promise<{ ok: true, text: string } | { ok: false, error: string }>}
 */
export async function secretCall(asks, input, at, put) {
  const c = await asks.card(input, at);
  if (!c.ok) return c;
  /** @type {AskAnswer | null} */
  let a = null;
  try {
    a = await put(c.form, c.keep);
  } finally {
    c.ended(a);
  }
  return { ok: true, text: secretSaid(c.form, a) };
}
